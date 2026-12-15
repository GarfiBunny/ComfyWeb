"""Probe the actual ComfyUI API, and optionally start one local instance."""

import json
import os
import socket
import subprocess
import threading
import time
import urllib.request
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urlsplit

import console_log as log
from node_setup import NODE_NAME, ensure_save_node, find_install, model_paths, remember_install

DEFAULT_URL = "http://127.0.0.1:8188"


def _api(url, path):
    try:
        with urllib.request.urlopen(url + path, timeout=2) as response:
            if response.status == 200:
                payload = json.loads(response.read(1024 * 1024))
                if isinstance(payload, dict):
                    return payload
    except (OSError, ValueError, HTTPException):
        pass
    return {}


def health(url):
    stats = _api(url, "/system_stats")
    online = isinstance(stats.get("system"), dict) and isinstance(stats.get("devices"), list)
    loaded = online and isinstance(_api(url, f"/object_info/{NODE_NAME}").get(NODE_NAME), dict)
    if not online:
        message = "未连接到 ComfyUI。请启动 ComfyUI 并检查 COMFYUI_URL，连接后会自动恢复。"
    elif not loaded:
        message = "未检测到 AppModeSaveImage。请确认节点已安装到正在运行的 ComfyUI 的 custom_nodes，随后重启 ComfyUI。"
    else:
        message = "AppModeSaveImage 已加载。"
    return {"ok": True, "comfy_ok": online, "save_node_ok": loaded, "save_node_message": message}


def _report(url, status):
    if not status["comfy_ok"]:
        log.warn(status["save_node_message"],
                 "ComfyUI is offline. Start it and check COMFYUI_URL. The web app will reconnect automatically.")
        return
    log.info(f"已连接 ComfyUI {url}", f"Connected to ComfyUI at {url}")
    if status["save_node_ok"]:
        log.info("保存节点 AppModeSaveImage 已加载。", "Output node AppModeSaveImage is loaded.")
    else:
        log.warn(status["save_node_message"],
                 "AppModeSaveImage is missing. Check the active ComfyUI custom_nodes folder and restart ComfyUI.")


def _watch_startup(process, url, log_path):
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        if process.poll() is not None:
            log.warn(f"ComfyUI 启动进程已退出（{process.returncode}）。请查看 {log_path} 或手动启动。",
                     f"ComfyUI exited with code {process.returncode}. Check {log_path} or start it manually.")
            return
        status = health(url)
        if status["comfy_ok"]:
            _report(url, status)
            return
        time.sleep(2)
    log.warn(f"等待 ComfyUI 超时，请检查 {url} 和 {log_path}。网页会继续检查连接。",
             f"ComfyUI timed out. Check {url} and {log_path}. The web app will keep checking.")


def _command(install, port):
    custom = os.environ.get("COMFYUI_PYTHON")
    candidates = [Path(custom).expanduser()] if custom else [
        install / env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        for env in (".venv", "venv")
    ] + [install.parent / name / "python.exe" for name in ("python_embeded", "python_embedded")]
    python = next((p for p in candidates if p.is_file()), None)
    if not python:
        return None
    portable = python.parent.name.lower() in ("python_embeded", "python_embedded")
    args = [str(python.absolute())]
    if portable:
        args.append("-s")
    args.extend([str(install / "main.py"), "--listen", "127.0.0.1", "--port", str(port), "--disable-auto-launch"])
    if portable:
        args.append("--windows-standalone-build")
    config = model_paths(install)
    if config:
        args.extend(["--extra-model-paths-config", str(config)])
    return args


def _start(install, url, port, data_dir):
    # An occupied port may be an unrelated server, or ComfyUI still starting.
    try:
        with socket.socket() as sock:
            if os.name == "nt":
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            sock.bind(("127.0.0.1", port))
    except OSError:
        log.warn(f"ComfyUI API 未就绪且端口 {port} 不可用，跳过自动启动。",
                 f"ComfyUI is not responding and port {port} is unavailable. Skipping automatic launch.")
        return None
    command = _command(install, port)
    if not command:
        log.warn("未找到 ComfyUI 的 Python 环境，请设置 COMFYUI_PYTHON 或手动启动 ComfyUI。",
                 "ComfyUI's Python environment was not found. Set COMFYUI_PYTHON or start ComfyUI manually.")
        return None
    log.info(f"正在启动 ComfyUI {url}，首次加载可能需要几分钟。",
             f"Starting ComfyUI at {url}. The first launch may take a few minutes.")
    log_path = data_dir / "logs" / "comfyui.log"
    try:
        # Third-party nodes write in their own languages. Preserve their original diagnostics.
        log_path.parent.mkdir(parents=True, exist_ok=True)
        if log_path.is_file() and log_path.stat().st_size >= 5 * 1024 * 1024:
            log_path.replace(log_path.with_suffix(".log.1"))
        with log_path.open("ab") as output:
            process = subprocess.Popen(command, cwd=install, stdout=output, stderr=subprocess.STDOUT,
                                       env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"})
    except OSError as exc:
        log.warn(f"启动 ComfyUI 失败，请手动启动。{exc}", f"Could not launch ComfyUI. Start it manually. {exc}")
        return None
    log.info(f"ComfyUI 原始日志保存在 {log_path}", f"ComfyUI log saved to {log_path}")
    threading.Thread(target=_watch_startup, args=(process, url, log_path), daemon=True).start()
    return process


def prepare_comfy(data_dir, url, *, auto_start=False):
    endpoint = urlsplit(url)
    if endpoint.scheme not in ("http", "https") or not endpoint.hostname or endpoint.query or endpoint.fragment:
        raise ValueError(log.text("COMFYUI_URL 应为 ComfyUI 根地址，例如 http://127.0.0.1:8188",
                                  "Set COMFYUI_URL to the ComfyUI base URL, e.g. http://127.0.0.1:8188"))
    port = endpoint.port or (443 if endpoint.scheme == "https" else 80)
    local = endpoint.hostname in ("localhost", "127.0.0.1")
    log.info(f"正在检查 ComfyUI {url}", f"Checking ComfyUI at {url}")
    status = health(url)
    if not status["comfy_ok"] and url == DEFAULT_URL and not os.environ.get("COMFYUI_URL"):
        fallback = "http://127.0.0.1:8000"
        other = health(fallback)
        if other["comfy_ok"]:
            url, status = fallback, other
    if not local or (status["save_node_ok"] and not os.environ.get("COMFYUI_DIR")):
        _report(url, status)
        return url, None

    install = find_install(data_dir)
    if not install:
        log.warn("未找到 ComfyUI 安装目录。请将包含 main.py 的文件夹拖到 start.bat 上，或设置 COMFYUI_DIR。",
                 "ComfyUI installation not found. Drop the folder containing main.py onto start.bat or set COMFYUI_DIR.")
        log.info("下载 ComfyUI 请访问 https://www.comfy.org/download", "Download ComfyUI at https://www.comfy.org/download")
    else:
        log.info(f"ComfyUI 安装目录 {install}", f"ComfyUI installation folder {install}")
        remember_install(data_dir, install)
        if not status["save_node_ok"]:
            ensure_save_node(install)
        if (auto_start and not status["comfy_ok"] and os.environ.get("APPMODE_AUTO_START") != "0"
                and endpoint.scheme == "http" and not endpoint.path):
            process = _start(install, url, port, data_dir)
            if process:
                return url, process
    _report(url, status)
    return url, None
