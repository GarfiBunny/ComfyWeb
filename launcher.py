"""Windows one-click entry point. Keep bootstrap files local to this checkout."""

import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from http.client import HTTPException
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))  # Windows embeddable Python ignores the script directory.

import console_log as log

WHEEL = "websocket_client-1.9.2-py3-none-any.whl"
WHEEL_URL = "https://files.pythonhosted.org/packages/d5/d2/cc4dc1271e464942db7ee278baae2daa99ee77cb2af744025c04da585a3e/" + WHEEL
WHEEL_SHA256 = "e1a673830a9c7bfa47b1cd3d5e4178f4c9651d80a4eab02c9c23a1c3ec6250ce"


def prepare_web():
    web = ROOT / "web"
    dist = web / "dist"
    index = dist / "index.html"
    if index.is_file():
        # Cache versions and fragments in asset URLs are not part of the local file name.
        refs = re.findall(r'(?:src|href)="/([^"?#]+)', index.read_text("utf-8"))
        if any(ref.endswith(".js") for ref in refs) and all((dist / ref).is_file() for ref in refs):
            return
    pnpm = shutil.which("pnpm")
    if not pnpm:
        raise RuntimeError(log.text(
            "缺少 web/dist 预构建文件。请重新下载完整仓库，或安装 Node.js 和 pnpm 8 后重试。",
            "Missing web/dist assets. Download the complete repository or install Node.js and pnpm 8 and retry.",
        ))
    log.info("web/dist 不完整，正在用 pnpm 恢复前端。", "Rebuilding missing web/dist files with pnpm.")
    args = [pnpm, "install", "--frozen-lockfile"]
    if os.environ.get("APPMODE_OFFLINE") == "1":
        args.append("--offline")
    build_log = ROOT / ".runtime" / "build.log"
    build_log.parent.mkdir(exist_ok=True)
    with build_log.open("wb") as output:
        for command in (args, [pnpm, "build"]):
            result = subprocess.run(command, cwd=web, stdout=output, stderr=subprocess.STDOUT)
            if result.returncode:
                raise RuntimeError(log.text(f"前端构建失败，请查看 {build_log}", f"Frontend build failed. See {build_log}"))


def prepare_importer():
    from ui_convert import _browser, ConvertError

    try:
        _browser()
    except ConvertError:
        log.warn("未找到浏览器。导入工作流需要 Edge、Chrome 或 Chromium，可设置 APPMODE_BROWSER。",
                 "Workflow import requires Edge, Chrome or Chromium. Install one or set APPMODE_BROWSER.")
    try:
        from websocket import create_connection
        if callable(create_connection):
            return
    except ImportError:
        pass
    wheel = ROOT / ".runtime" / WHEEL
    if not wheel.is_file() or hashlib.sha256(wheel.read_bytes()).hexdigest() != WHEEL_SHA256:
        if os.environ.get("APPMODE_OFFLINE") == "1":
            raise RuntimeError(log.text("离线模式下缺少 websocket-client。", "websocket-client is missing in offline mode."))
        log.info("正在从 PyPI 下载工作流导入依赖 websocket-client 到 .runtime。",
                 "Downloading websocket-client from PyPI to .runtime for workflow import.")
        with urllib.request.urlopen(WHEEL_URL, timeout=20) as response:
            data = response.read(1024 * 1024)
        if hashlib.sha256(data).hexdigest() != WHEEL_SHA256:
            raise RuntimeError(log.text("websocket-client 下载校验失败。", "websocket-client failed SHA-256 verification."))
        wheel.parent.mkdir(exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=wheel.parent, delete=False) as temp:
            temp.write(data)
        Path(temp.name).replace(wheel)
    # Pure Python wheel. Import directly without pip or changing ComfyUI's environment.
    sys.path.insert(0, str(wheel))
    for key in list(sys.modules):
        if key == "websocket" or key.startswith("websocket."):
            del sys.modules[key]
    from websocket import create_connection  # noqa: F401


def main():
    os.chdir(ROOT)
    print(f"[Comfy Web] Python {sys.version.split()[0]}")
    prepare_web()
    try:
        prepare_importer()
    except (OSError, HTTPException, RuntimeError, ImportError) as exc:
        log.warn(f"工作流导入暂不可用。请联网重试或安装 websocket-client。{exc}",
                 f"Workflow import unavailable. Retry online or install websocket-client. {exc}")
    import server

    server.main(launch=True)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        log.error(f"启动失败，{exc}", f"Startup failed. {exc}")
        sys.exit(1)
