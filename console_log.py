"""Console language for Comfy Web. Browser messages use their own UI text."""

import locale
import os
import sys
from functools import lru_cache


@lru_cache(maxsize=1)
def _system_language():
    if sys.platform == "win32":
        import ctypes

        # All Chinese Windows UI languages share the same primary language ID.
        language_id = ctypes.windll.kernel32.GetUserDefaultUILanguage()
        return "zh" if language_id & 0x3FF == 0x04 else "en"
    return locale.getlocale()[0] or "en"


def text(zh, en):
    language = os.environ.get("APPMODE_LANG") or _system_language()
    primary = language.lower().replace("_", "-").split("-", 1)[0]
    return zh if primary == "zh" else en


def info(zh, en):
    print("[Comfy Web]", text(zh, en))


def warn(zh, en):
    print("[Comfy Web]", text("[警告]", "[WARN]"), text(zh, en))


def error(zh, en):
    print("[Comfy Web]", text("[错误]", "[ERROR]"), text(zh, en))
