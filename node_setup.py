"""Locate a local ComfyUI installation and link the bundled output node."""

import json
import os
import sys
from pathlib import Path

import console_log as log

ROOT = Path(__file__).resolve().parent
NODE_NAME = "AppModeSaveImage"
TARGET = ROOT / "comfy_nodes" / NODE_NAME


def _read(path):
    try:
        return json.loads(path.read_text("utf-8-sig"))
    except (OSError, ValueError):
        return None


def _desktop_installs():
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return
    desktop = Path(appdata) / "Comfy Desktop"
    items = _read(desktop / "installations.json")
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get("installPath"), str):
            continue
        install = Path(item["installPath"]) / "ComfyUI"
        config = desktop / "instance-model-paths" / f"{Path(str(item.get('id'))).name}.yaml"
        yield install, config


def model_paths(install):
    """Reuse the matching Desktop instance's generated model paths when available."""
    for path, config in _desktop_installs():
        if path.resolve() == install and config.is_file():
            return config
    local = ROOT / "extra_model_paths.yaml"
    return local if local.is_file() else None


def _candidates(data_dir):
    saved = _read(data_dir / "node.json")
    if isinstance(saved, dict) and isinstance(saved.get("comfy_dir"), str) and saved["comfy_dir"]:
        yield Path(saved["comfy_dir"])

    exe = Path(sys.executable).resolve()
    if exe.parent.name.lower() in ("scripts", "bin") and exe.parent.parent.name.lower() in (".venv", "venv"):
        yield exe.parents[2]
    if exe.parent.name.lower() in ("python_embeded", "python_embedded"):
        yield exe.parent.parent / "ComfyUI"

    for root in (ROOT, ROOT.parent):
        yield root
        yield root / "ComfyUI"
        yield root / "ComfyUI_windows_portable" / "ComfyUI"
        yield root / "ComfyUI_windows_portable_nvidia" / "ComfyUI"
        yield root / "ComfyUI-Installs" / "ComfyUI" / "ComfyUI"
    for path, _ in _desktop_installs():
        yield path
    for root in (Path.home(), Path.home() / "Documents", Path.home() / "Desktop"):
        yield root / "ComfyUI"
        yield root / "ComfyUI_windows_portable" / "ComfyUI"


def find_install(data_dir):
    # An explicit path is authoritative. Never modify another installation on a typo.
    override = os.environ.get("COMFYUI_DIR")
    if override:
        base = Path(override).expanduser()
        candidates = (base, base / "ComfyUI")
    else:
        candidates = _candidates(data_dir)
    for path in candidates:
        if (path / "main.py").is_file() and (path / "custom_nodes").is_dir():
            return path.resolve()
    return None


def _link(link):
    if os.name == "nt":
        import _winapi

        # No command shell, quoting or administrator privileges required.
        _winapi.CreateJunction(str(TARGET), str(link))
    else:
        link.symlink_to(TARGET, target_is_directory=True)


def _ensure_link(link):
    if not (TARGET / "__init__.py").is_file():
        raise FileNotFoundError(log.text(f"缺少节点代码 {TARGET}", f"Missing node files at {TARGET}"))
    if not os.path.lexists(link):
        _link(link)
        return log.text("已创建 AppModeSaveImage 链接。", "Created the AppModeSaveImage link.")
    if (link / "__init__.py").is_file():
        return log.text("AppModeSaveImage 已存在，保留原安装。", "Keeping the existing AppModeSaveImage installation.")

    # Only replace an orphaned link pointing to this project's old node layout.
    # Never unlink a real directory, another node, or even a working old copy.
    try:
        target = Path(os.readlink(link))
    except OSError:
        target = None
    if not target or link.exists() or target.parts[-2:] != ("comfy_nodes", NODE_NAME):
        raise OSError(log.text(f"同名目录或链接无效，未改动，请检查 {link}",
                               f"Existing directory or link is invalid. Left it unchanged. Check {link}"))
    if link.is_symlink():
        link.unlink()
    else:
        link.rmdir()  # Windows junction, never recursive
    _link(link)
    return log.text("已修复指向旧项目目录的 AppModeSaveImage 失效链接。",
                    "Repaired the broken AppModeSaveImage link to the previous project location.")


def remember_install(data_dir, install):
    path = data_dir / "node.json"
    if _read(path) == {"comfy_dir": str(install)}:
        return
    try:
        data_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(
            json.dumps({"comfy_dir": str(install)}, ensure_ascii=False), "utf-8"
        )
    except OSError as exc:
        log.warn(f"无法记录 ComfyUI 目录。{exc}", f"Could not save the ComfyUI path. {exc}")


def ensure_save_node(install):
    if os.environ.get("APPMODE_AUTO_NODE") == "0":
        log.info("已关闭自动安装保存节点。", "Automatic output node installation is disabled.")
        return
    try:
        print("[Comfy Web]", _ensure_link(install / "custom_nodes" / NODE_NAME))
    except (OSError, RuntimeError, ImportError, AttributeError) as exc:
        log.warn(f"无法安装保存节点。{exc}。可手动复制 comfy_nodes/{NODE_NAME} 到 custom_nodes 后重启 ComfyUI。",
                 f"Could not install the output node. {exc}. Copy comfy_nodes/{NODE_NAME} to custom_nodes and restart ComfyUI.")
