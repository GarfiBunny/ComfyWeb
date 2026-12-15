"""Convert a ComfyUI UI workflow into the API prompt the backend executes.

The conversion is the same one the ComfyUI frontend performs for
Workflow -> Export (API). Doing it in Python would mean re-implementing widget,
subgraph and custom-node handling, so this module asks the local ComfyUI
frontend instead: it starts a throwaway headless browser, loads the graph, and
calls `app.graphToPrompt()`.

This is only used when an admin adds/updates a workflow. Generation itself does
not need a browser.
"""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

COMFY_WAIT = 45.0
PAGE_WAIT = 20.0


class ConvertError(Exception):
    pass


def _free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _browser_candidates():
    override = os.environ.get("APPMODE_BROWSER")
    if override:
        yield override
    for name in ("msedge", "chrome", "google-chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            yield found
    if sys.platform == "win32":
        for root in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LocalAppData")):
            if not root:
                continue
            for relative in (
                r"Microsoft\Edge\Application\msedge.exe",
                r"Google\Chrome\Application\chrome.exe",
            ):
                candidate = Path(root) / relative
                if candidate.is_file():
                    yield str(candidate)


def _browser():
    for candidate in _browser_candidates():
        if Path(candidate).is_file():
            return candidate
    raise ConvertError(
        "这台机器上找不到 Edge/Chrome，无法把完整工作流转换成执行格式。"
        "请安装浏览器，或设置 APPMODE_BROWSER 指向浏览器可执行文件。"
    )


def _wait_for_page(port, deadline, page_url="http://127.0.0.1:8188/"):
    import websocket  # websocket-client

    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=1) as response:
                targets = json.loads(response.read().decode("utf-8"))
            for target in targets:
                if target.get("type") == "page" and (target.get("url") or "").startswith(page_url):
                    ws = websocket.create_connection(
                        target["webSocketDebuggerUrl"], timeout=3
                    )
                    try:
                        href = _evaluate(ws, "location.href", timeout=2)
                    except Exception:
                        href = None
                    if isinstance(href, str) and href.startswith(page_url):
                        return ws
                    ws.close()
        except Exception:
            pass
        time.sleep(0.25)
    raise ConvertError("ComfyUI 页面没有在浏览器里加载出来，请确认 ComfyUI 正在运行。")


def _evaluate(ws, expression, timeout=60):
    ws.settimeout(timeout + 5)
    request_id = 1_000_000 + int(time.time() * 1000) % 1_000_000
    ws.send(
        json.dumps(
            {
                "id": request_id,
                "method": "Runtime.evaluate",
                "params": {
                    "expression": expression,
                    "awaitPromise": True,
                    "returnByValue": True,
                    "timeout": timeout * 1000,
                },
            }
        )
    )
    deadline = time.time() + timeout
    while time.time() < deadline:
        message = json.loads(ws.recv())
        if message.get("id") != request_id:
            continue
        result = message.get("result") or {}
        if "exceptionDetails" in result:
            detail = result["exceptionDetails"]
            text = (detail.get("exception") or {}).get("description") or detail.get("text")
            raise ConvertError(f"ComfyUI 前端转换失败：{text}")
        value = (result.get("result") or {}).get("value")
        return value
    raise ConvertError("ComfyUI 前端转换超时。")


def convert_ui_workflow(workflow, comfy_url="http://127.0.0.1:8188", timeout=45):
    """Return the API-format prompt for a full UI workflow dict."""
    if not isinstance(workflow, dict) or not isinstance(workflow.get("nodes"), list):
        raise ConvertError("这不是完整的 ComfyUI 工作流（缺少 nodes 画布）。")

    try:
        from websocket import create_connection  # noqa: F401
    except ImportError as exc:
        raise ConvertError("缺少 websocket-client，请联网后使用 start.bat 重启，或手动安装这个依赖。") from exc

    browser = _browser()
    port = _free_port()
    profile = tempfile.mkdtemp(prefix="appmode-cdp-")
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    process = subprocess.Popen(
        [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--window-size=1280,900",
            f"--user-data-dir={profile}",
            f"--remote-debugging-port={port}",
            f"{comfy_url.rstrip('/')}/",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )
    ws = None
    try:
        ws = _wait_for_page(port, time.time() + COMFY_WAIT, comfy_url.rstrip("/") + "/")
        ws.send(json.dumps({"id": 1, "method": "Runtime.enable"}))
        # Let the ComfyUI app boot. graphToPrompt depends on the node registry
        # that the frontend fetches from /object_info.
        expression = """
        (async () => {
          const deadline = Date.now() + %d;
          while (Date.now() < deadline) {
            if (window.app && window.app.graphToPrompt && window.app.loadGraphData) break;
            await new Promise(r => setTimeout(r, 150));
          }
          if (!(window.app && window.app.graphToPrompt)) {
            throw new Error('ComfyUI 前端没有初始化完成');
          }
          await window.app.loadGraphData(%s);
          await new Promise(r => setTimeout(r, 1200));
          const result = await window.app.graphToPrompt();
          return JSON.stringify((result && result.output) || null);
        })()
        """ % (PAGE_WAIT * 1000, json.dumps(workflow))
        raw = _evaluate(ws, expression, timeout=timeout)
        if not raw:
            raise ConvertError("ComfyUI 前端没有返回执行格式，请确认 ComfyUI 正在运行。")
        prompt = json.loads(raw)
        if not isinstance(prompt, dict) or not prompt:
            raise ConvertError("ComfyUI 前端返回的执行格式是空的。")
        for value in prompt.values():
            if not isinstance(value, dict) or "class_type" not in value:
                raise ConvertError("转换结果不是 API 格式。")
        return prompt
    finally:
        if ws is not None:
            try:
                ws.close()
            except Exception:
                pass
        try:
            process.terminate()
            process.wait(timeout=5)
        except Exception:
            try:
                process.kill()
            except Exception:
                pass
        shutil.rmtree(profile, ignore_errors=True)
