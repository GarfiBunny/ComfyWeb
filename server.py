"""Comfy Web: a tiny public front-end for ComfyUI AppMode workflows.

Admins upload normal ComfyUI workflow JSON. The server asks the local ComfyUI
frontend to turn that workflow into an API prompt, keeps the author's AppMode
fields, and exposes a small form. Visitors only ever see their own jobs.
"""

import copy
import hashlib
import json
import mimetypes
import os
import re
import secrets
import shutil
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import console_log as log
from appmodel import build_app_model
from appmode_import import build_config, build_fields, fetch_combo_options
from comfy_setup import DEFAULT_URL, health, prepare_comfy
from ui_convert import ConvertError, convert_ui_workflow

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web" / "dist"
DATA_DIR = Path(os.environ.get("APPMODE_DATA", BASE_DIR / "data")).expanduser().resolve()
COMFY_URL = os.environ.get("COMFYUI_URL", DEFAULT_URL).rstrip("/")
HOST = os.environ.get("APPMODE_HOST", "127.0.0.1")
PORT = int(os.environ.get("APPMODE_PORT", "8189"))

MAX_BODY = 24 * 1024 * 1024
TRASH_TTL_SECONDS = 24 * 3600
JOB_STALE_SECONDS = 6 * 3600
ALLOWED_FIELD_KEYS = (
    "key",
    "type",
    "label",
    "custom_label",
    "default",
    "help",
    "options",
    "tree",
    "positive_label",
    "negative_label",
    "previous_keys",
    "rows",
    "randomize",
    "required",
    "min",
    "max",
    "step",
    "conditions",
)

DEFAULT_SITE = {
    "brand": "Comfy Web",
    "brand_subtitle": "作品空间",
    "eyebrow": "COMFY WEB GALLERY",
    "title": "文生图 · 作品空间",
    "description": "选一个工作流，填几个词，就能生成作品。",
    "footer": "作品仅当前浏览器可见；所有作品默认长期保留，删除后可在回收站保留 24 小时。",
}

SITE_LIMITS = {
    "brand": 40,
    "brand_subtitle": 40,
    "eyebrow": 40,
    "title": 80,
    "description": 300,
    "footer": 200,
}

MIME_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".ico": "image/x-icon",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
}


class AppError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def now():
    return time.time()


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


LAYOUT_TARGETS = (
    "field",
    "label",
    "control",
    "help",
    "preview",
    "preview.positive",
    "preview.positive.label",
    "preview.positive.input",
    "preview.negative",
    "preview.negative.label",
    "preview.negative.input",
)
CONDITION_OPS = ("falsy", "truthy", "equals", "not_equals", "in", "not_in")
RULE_EFFECTS = ("show", "hide", "enable", "disable")
RULE_OTHERWISE = (*RULE_EFFECTS, "none")
FIELD_OVERRIDE_TYPES = ("text", "textarea", "select", "int", "float", "bool")


def normalize_layout(raw):
    """Keep the designer file stable while tolerating older or partial edits."""
    if not isinstance(raw, dict):
        return {"version": 2, "rows": [], "rules": [], "fields": {}, "defaults": {}}
    rows = []
    for row in raw.get("rows") or []:
        if not isinstance(row, list):
            continue
        keys = []
        for key in row:
            if isinstance(key, str) and key and key not in keys:
                keys.append(key)
        if keys:
            rows.append(keys)
    rules = []
    raw_rules = raw.get("rules") if isinstance(raw.get("rules"), list) else raw.get("conditions")
    for rule in raw_rules or []:
        if not isinstance(rule, dict) or not isinstance(rule.get("field"), str):
            continue
        targets = [target for target in rule.get("targets") or ["field"] if target in LAYOUT_TARGETS]
        when = []
        for condition in rule.get("when") or []:
            if not isinstance(condition, dict) or not isinstance(condition.get("field"), str):
                continue
            if condition.get("op") not in CONDITION_OPS:
                continue
            item = {"field": condition["field"], "op": condition["op"]}
            if "value" in condition:
                item["value"] = condition["value"]
            when.append(item)
        if not when:
            continue
        legacy = "effect" not in rule and "otherwise" not in rule
        effect = rule.get("effect") if rule.get("effect") in RULE_EFFECTS else "show"
        otherwise = rule.get("otherwise") if rule.get("otherwise") in RULE_OTHERWISE else ("hide" if legacy else "none")
        rules.append(
            {
                "field": rule["field"],
                "targets": targets or ["field"],
                "when": when,
                "effect": effect,
                "otherwise": otherwise,
            }
        )
    fields = {}
    for key, raw_field in (raw.get("fields") or {}).items():
        if not isinstance(key, str) or not isinstance(raw_field, dict):
            continue
        kind = raw_field.get("type")
        if kind not in FIELD_OVERRIDE_TYPES:
            continue
        override = {"type": kind}
        label = raw_field.get("label")
        if isinstance(label, str) and label.strip():
            override["label"] = label.strip()[:80]
        source = raw_field.get("source")
        if isinstance(source, str) and re.fullmatch(r"[A-Za-z0-9_-]+", source):
            override["source"] = source
        options = normalize_options(raw_field.get("options"))
        if options:
            override["options"] = options
        if kind in ("int", "float"):
            for name in ("min", "max"):
                if name not in raw_field:
                    continue
                value = raw_field.get(name)
                if value is None:
                    override[name] = None
                elif isinstance(value, (int, float)) and not isinstance(value, bool):
                    override[name] = value
        if kind == "select" and not (override.get("source") or override.get("options")):
            override["options"] = []
        fields[key] = override
    defaults = {}
    for key, value in (raw.get("defaults") or {}).items():
        if isinstance(key, str) and key and isinstance(value, (str, int, float, bool)):
            defaults[key] = value
    return {"version": 2, "rows": rows, "rules": rules, "fields": fields, "defaults": defaults}


def normalize_options(raw):
    """Options may be strings or {value,label} pairs."""
    options = []
    for item in raw or []:
        if isinstance(item, dict):
            value = item.get("value")
            if value is None:
                continue
            options.append({"value": str(value), "label": str(item.get("label") or value)})
        elif isinstance(item, (str, int, float)):
            options.append({"value": str(item), "label": str(item)})
    return options


UNSET = object()


def coerce_layout_default(field, value):
    """Coerce a designer default override into the widget's value type."""
    kind = field.get("type", "text")
    try:
        if kind in ("int", "seed"):
            if isinstance(value, bool):
                return UNSET
            return int(float(str(value)))
        if kind == "float":
            if isinstance(value, bool):
                return UNSET
            return float(str(value))
        if kind == "bool":
            if isinstance(value, bool):
                return value
            return str(value).strip().lower() in ("1", "true", "yes", "on")
        if kind == "select":
            text = str(value)
            values = [option["value"] for option in normalize_options(field.get("options"))]
            if values and text not in values:
                return UNSET
            return text
    except (TypeError, ValueError):
        return UNSET
    return str(value)[:4000]


def model_options(source):
    """File names from ComfyUI's /models/<folder>, used by field overrides."""
    if not re.fullmatch(r"[A-Za-z0-9_-]+", source or ""):
        return []
    try:
        with urllib.request.urlopen(f"{COMFY_URL}/models/{source}", timeout=10) as response:
            values = json.loads(response.read().decode("utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(values, list):
        return []
    return [value for value in values if isinstance(value, str)]


def tree_values(tree):
    """Leaf pointer values of a JSONComboSelector tree."""
    values = set()

    def walk(node):
        if not isinstance(node, dict):
            return
        if node.get("value") is not None:
            values.add(str(node["value"]))
        for child in node.get("children") or []:
            walk(child)

    if isinstance(tree, dict):
        walk(tree)
    return values


class Workflow:
    def __init__(self, folder, config, workflow, ui_workflow=None, layout=None):
        self.folder = Path(folder)
        self.config = config
        self.workflow = workflow
        self.ui_workflow = ui_workflow
        self.has_layout = layout is not None
        self.layout = normalize_layout(layout or {})
        self.id = str(config.get("id") or self.folder.name)
        self.title = str(config.get("title") or self.id)
        self.subtitle = str(config.get("subtitle") or "")
        self.fields = list(config.get("fields") or [])
        self.enabled = bool(config.get("enabled", True))
        self.created = float(config.get("created") or self.folder.stat().st_mtime)
        self.max_active_jobs = int(config.get("max_active_jobs") or 2)
        self.cooldown_seconds = max(0.0, float(config.get("cooldown_seconds") or 0))
        self.convert_preview = bool((config.get("output") or {}).get("convert_preview", True))
        self.node_titles = list((config.get("output") or {}).get("node_titles") or [])
        if not isinstance(workflow, dict) or isinstance(workflow.get("nodes"), list):
            raise ValueError(log.text(f"{self.id} 的 workflow.json 必须是 API 格式。",
                                      f"Workflow {self.id} requires an API-format workflow.json."))
        if not workflow or any(not isinstance(node, dict) for node in workflow.values()):
            raise ValueError(log.text(f"{self.id} 的 workflow.json 不是可执行的 API 工作流。",
                                      f"Invalid API workflow in {self.id}/workflow.json."))
        self.api = workflow
        self._effective_fields = None
        self.effective_error = ""

    @classmethod
    def load(cls, folder):
        folder = Path(folder)
        config = read_json(folder / "config.json")
        workflow = read_json(folder / (config.get("workflow") or "workflow.json"))
        ui_file = folder / (config.get("workflow_ui") or "workflow_ui.json")
        ui_workflow = read_json(ui_file) if ui_file.is_file() else None
        layout_file = folder / "layout.json"
        layout = read_json(layout_file) if layout_file.is_file() else None
        return cls(folder, config, workflow, ui_workflow, layout)

    def save(self):
        write_json(self.folder / "config.json", self.config)

    def effective_rules(self):
        if self.has_layout:
            return list(self.layout.get("rules") or self.layout.get("conditions") or [])
        raw = self.config.get("rules") or self.config.get("conditions")
        return list(raw) if isinstance(raw, list) else []

    def effective_conditions(self):
        return self.effective_rules()

    def public_layout(self):
        keys = {str(field.get("key") or "") for field in self.effective_fields()}
        rows = []
        for row in self.layout.get("rows") or []:
            kept = [key for key in row if key in keys]
            if kept:
                rows.append(kept)
        return {"rows": rows}

    def _layout_overrides(self):
        overrides = (self.layout.get("fields") or {}) if self.has_layout else {}
        result = {}
        for key, override in overrides.items():
            item = dict(override)
            if item.get("type") == "select" and item.get("source"):
                item["options"] = [
                    {"value": value, "label": value}
                    for value in model_options(item["source"])
                ]
            result[key] = item
        return result

    def admin_layout(self):
        fields = []
        for field in self.effective_fields():
            item = {key: field[key] for key in ALLOWED_FIELD_KEYS if key in field}
            item.pop("conditions", None)
            fields.append(item)
        rows = self.layout.get("rows") if self.has_layout else [[field["key"]] for field in fields]
        return {
            "workflow": self.admin_dict(),
            "fields": fields,
            "layout": {
                "rows": rows or [],
                "rules": self.effective_rules(),
                "conditions": self.effective_rules(),
                "fields": self._layout_overrides(),
                "defaults": dict(self.layout.get("defaults") or {}),
            },
        }

    def save_layout(self, payload):
        data = normalize_layout(payload)
        write_json(self.folder / "layout.json", data)
        self.layout = data
        self.has_layout = True
        return self.admin_layout()

    def effective_fields(self):
        """The fields shown to visitors.

        The App Mode linear order is the source of truth when the full UI
        workflow is available. Fields that only exist in the legacy config
        (for example a seed the author added by hand) are kept at the end so
        existing drafts and presets keep working.
        """
        if self._effective_fields is not None:
            return self._effective_fields
        if not self.ui_workflow:
            self._effective_fields = list(self.fields)
            return self._effective_fields

        try:
            model = build_app_model(self.folder.parent.parent, self.id)
        except (OSError, ValueError, KeyError) as exc:
            self.effective_error = str(exc)
            self._effective_fields = list(self.fields)
            return self._effective_fields

        legacy = {}
        for field in self.fields:
            key = field.get("key") or f"{field.get('node')}.{field.get('input')}"
            legacy[str(key)] = field

        fields = []
        seen = set()
        for item in model.get("fields") or []:
            key = str(item.get("id") or "")
            if not key:
                continue
            old = legacy.get(key, {})
            if item.get("kind") == "official":
                if old:
                    fields.append(old)
                    seen.add(key)
                continue
            field = {
                "key": key,
                "type": old.get("type") or item.get("kind") or "text",
                "label": item.get("label") or old.get("label") or key,
                "custom_label": bool(item.get("custom_label") or old.get("custom_label")),
                "node": item.get("node"),
                "input": item.get("input"),
                "default": item.get("default"),
                "help": item.get("help") or old.get("help") or "",
                "options": old.get("options") or item.get("options") or [],
                "tree": old.get("tree") or item.get("tree"),
                "positive_label": item.get("positiveLabel") or old.get("positive_label"),
                "negative_label": item.get("negativeLabel") or old.get("negative_label"),
                "previous_keys": old.get("previous_keys") or [],
                "required": bool(item.get("required") or old.get("required")),
                "randomize": bool(item.get("randomize") or old.get("randomize")),
                "conditions": item.get("conditions") or [],
            }
            for name in ("rows", "min", "max", "step"):
                if item.get(name) is not None:
                    field[name] = item[name]
                elif old.get(name) is not None:
                    field[name] = old[name]
            fields.append(field)
            seen.add(key)

        for field in self.fields:
            key = field.get("key") or f"{field.get('node')}.{field.get('input')}"
            if str(key) in seen:
                continue
            node = self.api.get(str(field.get("node")))
            if not isinstance(node, dict) or field.get("input") not in (node.get("inputs") or {}):
                continue
            fields.append(field)

        self._effective_fields = fields
        return self._effective_fields

    def summary(self):
        return {
            "id": self.id,
            "title": self.title,
            "subtitle": self.subtitle,
            "field_count": len(self.effective_fields()),
        }

    def admin_dict(self):
        data = self.summary()
        data.update(
            {
                "enabled": self.enabled,
                "created": self.created,
                "node_count": len(self.api),
                "fields": [{"label": field.get("label", ""), "type": field.get("type", "")} for field in self.effective_fields()],
            }
        )
        return data

    def public_config(self):
        overrides = (self.layout.get("fields") or {}) if self.has_layout else {}
        defaults = (self.layout.get("defaults") or {}) if self.has_layout else {}
        fields = []
        for field in self.effective_fields():
            key = str(field.get("key") or "")
            item = {name: field[name] for name in ALLOWED_FIELD_KEYS if name in field}
            if self.has_layout:
                item.pop("conditions", None)
            if "options" in item:
                item["options"] = normalize_options(field["options"])
            override = overrides.get(key)
            if override:
                item["type"] = override["type"]
                if override.get("label"):
                    item["label"] = override["label"]
                    item["custom_label"] = True
                if override["type"] in ("int", "float"):
                    item.pop("step", None)
                    for name in ("min", "max"):
                        if name not in override:
                            continue
                        value = override.get(name)
                        if value is None:
                            item.pop(name, None)
                        else:
                            item[name] = value
                else:
                    for name in ("min", "max", "step"):
                        item.pop(name, None)
                if override["type"] == "select":
                    options = normalize_options(override.get("options"))
                    if override.get("source"):
                        options = [{"value": value, "label": value} for value in model_options(override["source"])]
                    item["options"] = options
                    item.pop("tree", None)
                    values = [option["value"] for option in options]
                    if values and str(item.get("default")) not in values:
                        item["default"] = values[0]
                else:
                    item.pop("tree", None)
                    item.pop("options", None)
            if key in defaults:
                value = coerce_layout_default(item, defaults[key])
                if value is not UNSET:
                    item["default"] = value
            fields.append(item)
        return {
            "id": self.id,
            "title": self.title,
            "subtitle": self.subtitle,
            "fields": fields,
            "rules": self.effective_rules(),
            "conditions": self.effective_rules(),
            "layout": self.public_layout(),
        }

    def validate(self):
        fields = self.effective_fields()
        if not fields:
            raise ValueError(log.text("这个工作流没有可公开的参数。", "This workflow has no public inputs."))
        for field in fields:
            node_id = str(field.get("node", ""))
            name = field.get("input")
            if not node_id or not name:
                raise ValueError(log.text("字段格式不对。", "Invalid field format."))
            node = self.api.get(node_id)
            if not isinstance(node, dict) or name not in (node.get("inputs") or {}):
                raise ValueError(log.text(f"工作流里找不到 {node_id}.{name}。", f"Workflow input {node_id}.{name} is missing."))
        return self

    def coerce_values(self, payload):
        values = {}
        rules = self.effective_rules()
        raw = {}
        for field in self.effective_fields():
            key = field.get("key") or f"{field['node']}.{field['input']}"
            raw[key] = payload.get(key)
        for field in self.effective_fields():
            key = field.get("key") or f"{field['node']}.{field['input']}"
            if not _part_visible(field, "control", raw, rules):
                continue
            values[str(field["node"]) + "." + str(field["input"])] = coerce_value(field, payload.get(key))
        return values

    def build_prompt(self, values, sid, job_id, image_dir):
        prompt = copy.deepcopy(self.api)
        for key, value in values.items():
            node_id, name = key.split(".", 1)
            prompt[node_id]["inputs"][name] = value

        for key, node in list(prompt.items()):
            if node.get("class_type") not in ("PreviewImage", "SaveImage"):
                continue
            old = prompt[key]
            prompt[key] = {
                "class_type": "AppModeSaveImage",
                "inputs": {
                    "images": old.get("inputs", {}).get("images"),
                    "output_dir": str(image_dir),
                    "filename_prefix": "image",
                },
                "_meta": old.get("_meta") or {"title": "Comfy Web Save Image"},
            }
        return prompt


class Registry:
    def __init__(self, data_dir, comfy_url):
        self.data_dir = Path(data_dir)
        self.workflows_dir = self.data_dir / "workflows"
        self.comfy_url = comfy_url
        self.workflows = {}
        self.lock = threading.Lock()
        self.admin_token = ""
        self._load_token()
        self.site = self._load_site()
        self.workflows_dir.mkdir(parents=True, exist_ok=True)
        self.reload()

    def _load_site(self):
        path = self.data_dir / "site.json"
        site = dict(DEFAULT_SITE)
        if path.is_file():
            try:
                stored = read_json(path)
                for key in site:
                    if isinstance(stored.get(key), str):
                        site[key] = stored[key]
            except (OSError, ValueError):
                pass
        else:
            write_json(path, site)
        return site

    def public_site(self):
        return dict(self.site)

    def update_site(self, changes):
        site = dict(self.site)
        for key, limit in SITE_LIMITS.items():
            value = changes.get(key)
            if not isinstance(value, str):
                continue
            text = value.strip()
            if key in ("brand", "title") and not text:
                continue
            site[key] = text[:limit]
        with self.lock:
            self.site = site
        write_json(self.data_dir / "site.json", site)
        return self.public_site()

    def _load_token(self):
        path = self.data_dir / "admin.json"
        if path.is_file():
            try:
                self.admin_token = str(read_json(path).get("token") or "")
            except (OSError, ValueError):
                self.admin_token = ""
        if not self.admin_token:
            self.admin_token = secrets.token_urlsafe(18)
            write_json(path, {"token": self.admin_token})

    def reload(self):
        apps = {}
        for folder in sorted(self.workflows_dir.iterdir() if self.workflows_dir.is_dir() else []):
            if not folder.is_dir() or not (folder / "config.json").is_file():
                continue
            try:
                app = Workflow.load(folder).validate()
            except (OSError, ValueError) as exc:
                log.warn(f"已跳过工作流 {folder.name}。{exc}", f"Skipping workflow {folder.name}. {exc}")
                continue
            apps[app.id] = app
        with self.lock:
            self.workflows = apps

    def get(self, workflow_id):
        with self.lock:
            return self.workflows.get(workflow_id)

    def list_public(self):
        with self.lock:
            apps = [app for app in self.workflows.values() if app.enabled]
        return sorted(apps, key=lambda app: app.created)

    def list_admin(self):
        with self.lock:
            apps = list(self.workflows.values())
        return sorted(apps, key=lambda app: app.created)

    def _import_workflow(self, ui_workflow):
        if not isinstance(ui_workflow, dict) or not isinstance(ui_workflow.get("nodes"), list):
            raise AppError("这不是完整的 ComfyUI 工作流 JSON。")
        extra = ui_workflow.get("extra")
        linear = extra.get("linearData") if isinstance(extra, dict) else None
        inputs = linear.get("inputs") if isinstance(linear, dict) else None
        if not isinstance(inputs, list) or not inputs:
            raise AppError("这个工作流没有 AppMode 参数（extra.linearData）。请先在 ComfyUI 里用 AppMode 公开输入。")
        try:
            api = convert_ui_workflow(ui_workflow, self.comfy_url)
        except ConvertError as exc:
            raise AppError(str(exc), 502) from exc

        combo_options = fetch_combo_options(api, self.comfy_url)
        fields, notes, output_ids = build_fields(ui_workflow, api, combo_options)
        # Never guess which values an administrator intended to publish.
        if not fields:
            raise AppError("未识别到可用的 AppMode 输入，请检查已公开的参数并重新导出工作流。", 422)
        return api, fields, notes, output_ids

    def add(self, ui_workflow, title="", subtitle=""):
        api, fields, notes, output_ids = self._import_workflow(ui_workflow)

        wid = secrets.token_urlsafe(8).replace("-", "").replace("_", "")[:12]
        config = build_config(api, fields, title.strip() or "未命名工作流", subtitle.strip(), output_ids)
        config["id"] = wid
        config["enabled"] = True
        config["created"] = now()
        config["workflow_ui"] = "workflow_ui.json"
        folder = self.workflows_dir / wid
        workflow_file = folder / "workflow.json"
        write_json(workflow_file, api)
        write_json(folder / "workflow_ui.json", ui_workflow)
        write_json(folder / "config.json", config)
        try:
            app = Workflow.load(folder).validate()
        except ValueError as exc:
            shutil.rmtree(folder, ignore_errors=True)
            raise AppError(str(exc), 422) from exc
        with self.lock:
            self.workflows[wid] = app
        return app, notes

    def replace(self, workflow_id, ui_workflow, title="", subtitle=""):
        app = self.get(workflow_id)
        if not app:
            raise AppError("工作流不存在。", 404)
        api, fields, notes, output_ids = self._import_workflow(ui_workflow)

        old_fields = list(app.fields)
        used = set()
        for index, field in enumerate(fields):
            same = [
                old
                for old in old_fields
                if old.get("key") and old.get("key") not in used
                and old.get("type") == field.get("type")
            ]
            if field.get("key") in {old.get("key") for old in old_fields}:
                for old in old_fields:
                    if old.get("key") == field.get("key"):
                        old.update(field)
                        used.add(old.get("key"))
                        break
                continue
            choice = None
            same_input = [old for old in same if old.get("input") == field.get("input")]
            if len(same_input) == 1:
                choice = same_input[0]
            elif len(same_input) > 1:
                positional = old_fields[index] if index < len(old_fields) else None
                if positional in same_input and positional.get("key") not in used:
                    choice = positional
                else:
                    same_default = [
                        old for old in same_input if old.get("default") == field.get("default")
                    ]
                    choice = same_default[0] if len(same_default) == 1 else None
            elif len(same) == 1:
                choice = same[0]
            if choice is not None:
                field["previous_keys"] = [choice["key"]]
                used.add(choice["key"])

        config = build_config(
            api,
            fields,
            title.strip() or app.title,
            subtitle.strip() if isinstance(subtitle, str) else app.subtitle,
            output_ids,
        )
        config["id"] = app.id
        config["enabled"] = app.enabled
        config["created"] = app.created
        config["max_active_jobs"] = app.max_active_jobs
        config["cooldown_seconds"] = app.cooldown_seconds
        config["workflow"] = "workflow.json"
        config["workflow_ui"] = "workflow_ui.json"
        config.setdefault("output", {})["convert_preview"] = app.convert_preview
        try:
            Workflow(app.folder, config, api).validate()
        except ValueError as exc:
            raise AppError(str(exc), 422) from exc

        write_json(app.folder / "workflow.json", api)
        write_json(app.folder / "workflow_ui.json", ui_workflow)
        write_json(app.folder / "config.json", config)
        layout_file = app.folder / "layout.json"
        if layout_file.is_file():
            try:
                layout = read_json(layout_file)
                if layout.get("defaults"):
                    layout["defaults"] = {}
                    write_json(layout_file, layout)
                    notes.append("工作流已更新，默认值覆盖已恢复为工作流默认值。")
            except (OSError, ValueError):
                pass
        try:
            updated = Workflow.load(app.folder).validate()
        except (OSError, ValueError) as exc:
            raise AppError(str(exc), 422) from exc
        with self.lock:
            self.workflows[updated.id] = updated
        return updated, notes

    def update(self, workflow_id, changes):
        app = self.get(workflow_id)
        if not app:
            raise AppError("工作流不存在。", 404)
        if "enabled" in changes:
            app.enabled = bool(changes["enabled"])
            app.config["enabled"] = app.enabled
        if isinstance(changes.get("title"), str) and changes["title"].strip():
            app.title = changes["title"].strip()
            app.config["title"] = app.title
        if isinstance(changes.get("subtitle"), str):
            app.subtitle = changes["subtitle"].strip()
            app.config["subtitle"] = app.subtitle
        app.save()
        return app

    def delete(self, workflow_id):
        app = self.get(workflow_id)
        if not app:
            raise AppError("工作流不存在。", 404)
        with self.lock:
            self.workflows.pop(workflow_id, None)
        shutil.rmtree(app.folder, ignore_errors=True)


def _rule_targets(rule):
    targets = rule.get("targets")
    return targets if isinstance(targets, list) and targets else ["field"]


def _same_value(left, right):
    if isinstance(left, bool) or isinstance(right, bool):
        return bool(left) == bool(right)
    return str(left if left is not None else "") == str(right if right is not None else "")


def _truthy(value):
    if value is None:
        return False
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    return bool(value)


def _rule_triggered(rule, values):
    conditions = rule.get("when") or []
    if not isinstance(conditions, list):
        return None
    for condition in conditions:
        if not isinstance(condition, dict) or str(condition.get("field", "")) not in values:
            return None
    for condition in conditions:
        value = values[str(condition.get("field", ""))]
        op = condition.get("op")
        if op == "falsy":
            ok = not _truthy(value)
        elif op == "truthy":
            ok = _truthy(value)
        elif op == "equals":
            ok = _same_value(value, condition.get("value"))
        elif op == "not_equals":
            ok = not _same_value(value, condition.get("value"))
        else:
            expected = condition.get("value")
            items = expected if isinstance(expected, list) else []
            included = any(_same_value(value, item) for item in items)
            ok = included if op == "in" else not included
        if not ok:
            return False
    return True


def _apply_rule(state, rule, values):
    result = _rule_triggered(rule, values)
    if result is None:
        return
    effect = rule.get("effect") if result else rule.get("otherwise")
    if effect == "show":
        state["visible"] = True
    elif effect == "hide":
        state["visible"] = False
    elif effect == "enable":
        state["enabled"] = True
    elif effect == "disable":
        state["enabled"] = False


def _part_visible(field, part, values, rules):
    key = str(field.get("key") or f"{field.get('node')}.{field.get('input')}")
    own = []
    gate = []
    for rule in rules:
        if not isinstance(rule, dict) or str(rule.get("field", "")) != key:
            continue
        targets = _rule_targets(rule)
        if part in targets:
            own.append(rule)
        elif part == "control" and "field" in targets:
            gate.append(rule)

    state = {"visible": True, "enabled": True}
    for rule in own:
        _apply_rule(state, rule, values)
    if part == "control":
        field_state = {"visible": True, "enabled": True}
        for rule in gate:
            _apply_rule(field_state, rule, values)
        state["visible"] = state["visible"] and field_state["visible"]
    return state["visible"]


def coerce_value(field, raw):
    kind = field.get("type", "text")
    label = field.get("label") or field.get("input")
    if kind == "seed":
        text = "" if raw is None else str(raw).strip()
        if text in ("", "-1"):
            return secrets.randbelow(2**31)
        try:
            return max(0, int(text))
        except ValueError as exc:
            raise AppError(f"{label}需要一个整数。") from exc
    if kind == "int":
        text = "" if raw is None else str(raw).strip()
        if text == "":
            raise AppError(f"请填写{label}。")
        try:
            value = int(float(text))
        except ValueError as exc:
            raise AppError(f"{label}需要一个整数。") from exc
        return _clamp(field, label, value)
    if kind == "float":
        text = "" if raw is None else str(raw).strip()
        if text == "":
            raise AppError(f"请填写{label}。")
        try:
            value = float(text)
        except ValueError as exc:
            raise AppError(f"{label}需要一个数字。") from exc
        return _clamp(field, label, value)
    if kind == "bool":
        return bool(raw)
    if kind == "select":
        text = "" if raw is None else str(raw).strip()
        items = normalize_options(field.get("options"))
        options = [item["value"] for item in items]
        allowed = set(options) if options else tree_values(field.get("tree"))
        if text in allowed:
            return text
        for item in items:
            if str(item.get("label", "")).strip() == text and item.get("value") in allowed:
                return item["value"]
        if field.get("tree"):
            for item in items:
                if str(item.get("label", "")).strip() in ("无", "none", "None"):
                    return item["value"]
            default = str(field.get("default") or "")
            if default in allowed:
                return default
            return sorted(allowed)[0] if allowed else ""
        raise AppError(f"请选择有效的{label}。")
    text = "" if raw is None else str(raw).strip()
    if not text:
        if field.get("required"):
            raise AppError(f"请填写{label}。")
        return ""
    if len(text) > 4000:
        raise AppError(f"{label}太长了（最多 4000 字）。")
    return text


def _clamp(field, label, value):
    if "min" in field and value < field["min"]:
        raise AppError(f"{label}不能小于 {field['min']}。")
    if "max" in field and value > field["max"]:
        raise AppError(f"{label}不能大于 {field['max']}。")
    return value


class Runtime:
    def __init__(self, registry, comfy_url):
        self.registry = registry
        self.comfy_url = comfy_url
        self.sessions = {}
        self.images_dir = self.registry.data_dir / "images"
        self.trash_dir = self.registry.data_dir / "trash"
        self.images_dir.mkdir(parents=True, exist_ok=True)
        self.trash_dir.mkdir(parents=True, exist_ok=True)
        self.jobs_file = self.registry.data_dir / "jobs.json"
        self.folders_file = self.registry.data_dir / "folders.json"
        self.lock = threading.RLock()
        self.jobs = self._load_history(self.jobs_file, self._parse_jobs)
        self.folders = self._load_history(self.folders_file, self._parse_folders)
        self.cooldowns = {}
        threading.Thread(target=self._cleanup_loop, name="cleanup", daemon=True).start()

    def ensure_session(self, sid):
        with self.lock:
            if sid not in self.sessions:
                self.sessions[sid] = {"created": now()}

    @staticmethod
    def _load_history(path, parse):
        # Only an absent file represents a fresh installation. Never start a
        # writable session with an empty or partial copy of an existing index.
        try:
            payload = read_json(path)
            if not isinstance(payload, dict) or payload.get("version", 1) != 1:
                raise ValueError("Invalid history format")
            stored = payload.get(path.stem)
            if not isinstance(stored, dict):
                raise ValueError("Missing history index")
            return parse(stored)
        except FileNotFoundError:
            return {}
        except (OSError, ValueError, TypeError, OverflowError, RecursionError) as exc:
            raise RuntimeError(log.text(
                f"无法读取或解析 {path}。已保留原文件。请检查读取权限，或从备份恢复该文件后重启。",
                f"Cannot read or parse {path}. The original file was preserved. "
                "Check read permissions or restore the file from a backup, then restart.",
            )) from exc

    @staticmethod
    def _parse_folders(stored):
        folders = {}
        for key, names in stored.items():
            owner, _, workflow_id = key.partition(":")
            if not re.fullmatch("[0-9a-f]{24}", owner) or not workflow_id or not isinstance(names, list):
                raise ValueError("Invalid folder record")
            clean = []
            for name in names:
                if not isinstance(name, str) or not name.strip() or name in ("全部", "收藏", "未分类"):
                    raise ValueError("Invalid folder name")
                if name not in clean:
                    clean.append(name)
            if clean:
                folders[key] = clean
        return folders

    def _save_folders(self):
        payload = {
            "version": 1,
            "folders": {key: names for key, names in self.folders.items() if names},
        }
        target = self.folders_file
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_name(target.name + ".tmp")
        temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(temp, target)

    @staticmethod
    def _owner(sid):
        return hashlib.sha256(str(sid).encode("utf-8")).hexdigest()[:24]

    def _owned(self, job, sid):
        return bool(job) and job.get("owner") == self._owner(sid)

    @staticmethod
    def _parse_jobs(stored):
        jobs = {}
        for job_id, raw in stored.items():
            if not re.fullmatch("[0-9a-f]{24}", job_id) or not isinstance(raw, dict):
                raise ValueError("Invalid job record")
            owner = str(raw.get("owner") or "")
            if not re.fullmatch("[0-9a-f]{24}", owner):
                raise ValueError("Invalid job owner")
            created = float(raw.get("created"))
            saved = bool(raw.get("saved"))
            state = raw.get("state")
            if state not in ("queued", "running", "done", "error"):
                raise ValueError("Invalid job state")
            outputs = []
            if not isinstance(raw.get("outputs", []), list):
                raise ValueError("Invalid job outputs")
            for image in raw.get("outputs", []):
                filename = image.get("filename") if isinstance(image, dict) else None
                if not isinstance(filename, str) or not filename:
                    raise ValueError("Invalid image record")
                outputs.append(
                    {
                        "filename": filename,
                        "subfolder": str(image.get("subfolder") or ""),
                        "type": str(image.get("type") or "output"),
                        "remote": image.get("remote"),
                        "trashed_at": float(image.get("trashed_at") or 0)
                        or (created if image.get("deleted") else None),
                        "trash_name": str(image.get("trash_name") or ""),
                        "trash_purged": bool(image.get("trash_purged")),
                    }
                )
            raw_errors = raw.get("errors")
            errors = [str(item) for item in raw_errors if item] if isinstance(raw_errors, list) else []
            try:
                seed = int(raw.get("seed") or 0)
            except (TypeError, ValueError):
                seed = 0
            prompt_id = str(raw.get("prompt_id") or "")
            if state in ("queued", "running") and not prompt_id:
                state = "error"
                errors = ["服务重启，任务状态已丢失。"]
            category = str(raw.get("category") or "未分类")[:20] or "未分类"
            if category in ("全部", "收藏"):
                category = "未分类"
            jobs[job_id] = {
                "id": job_id,
                "owner": owner,
                "workflow": str(raw.get("workflow") or ""),
                "workflow_title": str(raw.get("workflow_title") or ""),
                "seed": seed,
                "created": created,
                "state": state,
                "outputs": outputs,
                "errors": errors,
                "favorite": bool(raw.get("favorite")),
                "saved": saved,
                "category": category,
                "prompt_id": prompt_id,
            }
        return jobs

    @staticmethod
    def _job_record(job):
        return {
            "id": job["id"],
            "owner": job["owner"],
            "workflow": job.get("workflow", ""),
            "workflow_title": job.get("workflow_title", ""),
            "seed": job.get("seed", 0),
            "created": job["created"],
            "state": job.get("state", "queued"),
            "outputs": copy.deepcopy(job.get("outputs") or []),
            "errors": list(job.get("errors") or []),
            "favorite": bool(job.get("favorite")),
            "saved": bool(job.get("saved")),
            "category": job.get("category") or "未分类",
            "prompt_id": job.get("prompt_id") or "",
        }

    def _sweep_trash(self):
        cutoff = now() - TRASH_TTL_SECONDS
        with self.lock:
            changed = False
            empty = []
            for job_id, job in list(self.jobs.items()):
                outputs = job.get("outputs") or []
                if not outputs:
                    continue
                alive = False
                for image in outputs:
                    if image.get("trash_purged"):
                        continue
                    trashed_at = image.get("trashed_at")
                    if trashed_at and trashed_at < cutoff:
                        image["trash_purged"] = True
                        changed = True
                        continue
                    alive = True
                if not alive:
                    empty.append(job_id)
            for job_id in empty:
                self.jobs.pop(job_id, None)
                changed = True
            if changed:
                self._save_jobs()

    def _save_jobs(self):
        with self.lock:
            payload = {
                "version": 1,
                "jobs": {job_id: self._job_record(job) for job_id, job in self.jobs.items()},
            }
            target = self.jobs_file
            temp = target.with_name(target.name + ".tmp")
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
                os.replace(temp, target)
                return True
            except OSError as exc:
                log.warn(f"保存任务记录失败。{exc}", f"Could not save job history. {exc}")
                return False

    def _request_json(self, path, data=None, timeout=30):
        url = self.comfy_url + path
        body = None
        headers = {}
        if data is not None:
            body = json.dumps(data).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(url, data=body, headers=headers, method="POST" if body else "GET")
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")
            log.warn(f"ComfyUI 请求 {path} 返回 HTTP {exc.code}。{detail}",
                     f"ComfyUI request {path} returned HTTP {exc.code}. {detail}")
            raise AppError("ComfyUI 拒绝了这次任务：" + _comfy_error(detail), 502) from exc
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            log.warn(f"ComfyUI 请求 {path} 失败。{exc}", f"ComfyUI request {path} failed. {exc}")
            raise AppError("连不上 ComfyUI，请确认它在运行。", 502) from exc

    @staticmethod
    def _prompt_batch_size(prompt):
        sizes = []
        if isinstance(prompt, dict):
            for node in prompt.values():
                if not isinstance(node, dict):
                    continue
                try:
                    sizes.append(int((node.get("inputs") or {}).get("batch_size") or 1))
                except (TypeError, ValueError):
                    continue
        return max(1, max(sizes) if sizes else 1)

    def _queue_info(self):
        try:
            queue = self._request_json("/queue", timeout=5)
        except AppError:
            return None
        if not isinstance(queue, dict):
            return None
        ordered = []
        for item in (queue.get("queue_running") or []) + (queue.get("queue_pending") or []):
            if not isinstance(item, (list, tuple)) or len(item) < 3:
                continue
            prompt_id = str(item[1] or "")
            if prompt_id:
                ordered.append((prompt_id, self._prompt_batch_size(item[2])))
        positions = {}
        jobs_ahead = 0
        images_ahead = 0
        for prompt_id, batch in ordered:
            positions[prompt_id] = (jobs_ahead, images_ahead)
            jobs_ahead += 1
            images_ahead += batch
        return positions

    def submit(self, sid, workflow, payload):
        status = health(self.comfy_url)
        if not status["save_node_ok"]:
            raise AppError(status["save_node_message"], 503)
        values = workflow.coerce_values(payload)
        job_id = secrets.token_hex(12)
        owner = self._owner(sid)
        image_dir = self.images_dir / owner / job_id
        prompt = workflow.build_prompt(values, sid, job_id, image_dir)
        prefix_key = f"{sid}:{workflow.id}"
        cooldown = workflow.cooldown_seconds
        with self.lock:
            active = sum(
                1
                for job in self.jobs.values()
                if job.get("owner") == owner and job["workflow"] == workflow.id and job["state"] in ("queued", "running")
            )
            if active >= workflow.max_active_jobs:
                raise AppError("你还有任务在生成，等它完成再来。", 429)
            if cooldown:
                last = self.cooldowns.get(prefix_key, 0)
                if now() - last < cooldown:
                    raise AppError(f"慢一点，{cooldown:g} 秒后再试。", 429)
                self.cooldowns[prefix_key] = now()
            job = {
                "id": job_id,
                "owner": owner,
                "workflow": workflow.id,
                "workflow_title": workflow.title,
                "prompt": prompt,
                "seed": next((value for key, value in values.items() if key.endswith(".seed")), 0),
                "created": now(),
                "state": "queued",
                "outputs": [],
                "errors": [],
                "favorite": False,
                "saved": False,
                "category": "未分类",
            }
            self.jobs[job_id] = job

        try:
            result = self._request_json("/prompt", {"prompt": prompt, "client_id": secrets.token_hex(16)})
        except Exception:
            self._fail(job_id, "提交失败，请稍后再试。")
            raise
        if result.get("error"):
            self._fail(job_id, "工作流执行失败，请联系管理员。")
            raise AppError("工作流执行失败，请联系管理员。", 502)
        job["prompt_id"] = (result.get("prompt_id") or job_id)
        job["state"] = "queued"
        self._save_jobs()
        return self._snapshot(job, self._queue_info())

    def refresh(self, job):
        if job["state"] in ("done", "error"):
            return job
        prompt_id = job.get("prompt_id")
        if not prompt_id:
            return job
        try:
            history = self._request_json(f"/history/{urllib.parse.quote(prompt_id)}", timeout=15)
        except AppError as exc:
            if "连不上" in exc.message:
                return job
            self._fail(job["id"], exc.message)
            return job
        entry = history.get(prompt_id)
        if not entry:
            if now() - float(job.get("created") or 0) > JOB_STALE_SECONDS:
                self._fail(job["id"], "任务状态已丢失，请重新生成。")
            return job
        status = entry.get("status") or {}
        outputs = entry.get("outputs") or {}
        if status.get("status_str") == "error" or (status.get("completed") is False and status.get("messages")):
            message = "生成失败，请检查参数后重试。"
            for item in status.get("messages") or []:
                if item and item[0] == "execution_error":
                    message = "工作流执行出错，请联系管理员。"
            self._fail(job["id"], message)
            return job
        images = []
        prompt = job.get("prompt") or {}
        # After a restart only ComfyUI's history contains the original graph.
        history_prompt = entry.get("prompt")
        if not prompt and isinstance(history_prompt, list) and len(history_prompt) > 2:
            if isinstance(history_prompt[2], dict):
                prompt = history_prompt[2]
        for node_id, node in outputs.items():
            kind = (prompt.get(node_id) or {}).get("class_type")
            for image in node.get("images") or []:
                if not isinstance(image, dict) or not isinstance(image.get("filename"), str) or not image["filename"]:
                    continue
                images.append(
                    {
                        "filename": image["filename"],
                        "subfolder": image.get("subfolder", ""),
                        "type": image.get("type", "output"),
                        "remote": kind != "AppModeSaveImage" if kind else None,
                    }
                )
        if images or status.get("completed"):
            job["outputs"] = images
            job["state"] = "done" if images else "error"
            if not images:
                job["errors"] = ["生成结束了，但没有图片输出。"]
            self._save_jobs()
        return job

    def _fail(self, job_id, message):
        with self.lock:
            job = self.jobs.get(job_id)
        if job:
            job["state"] = "error"
            job["errors"] = [message]
            self._save_jobs()

    def _snapshot(self, job, queue=None):
        outputs = job["outputs"]
        position = (queue or {}).get(job.get("prompt_id"))
        thumbnail = next(
            (
                f"/api/image/{job['id']}/{index}"
                for index, image in enumerate(outputs)
                if not image.get("trashed_at") and not image.get("trash_purged")
            ),
            None,
        )
        return {
            "id": job["id"],
            "workflow": job.get("workflow"),
            "workflow_title": job.get("workflow_title"),
            "seed": job.get("seed"),
            "state": job["state"],
            "created": job["created"],
            "outputs": outputs,
            "errors": job["errors"],
            "favorite": bool(job.get("favorite")),
            "saved": bool(job.get("saved")),
            "category": job.get("category") or "未分类",
            "thumbnail": thumbnail,
            "queue_jobs_ahead": position[0] if position else None,
            "queue_images_ahead": position[1] if position else None,
        }

    def get_job(self, sid, job_id):
        self._sweep_trash()
        with self.lock:
            job = self.jobs.get(job_id)
        if not job or not self._owned(job, sid):
            raise AppError("任务不存在。", 404)
        self.refresh(job)
        return self._snapshot(job, self._queue_info())

    def list_jobs(self, sid, workflow_id=None):
        self._sweep_trash()
        with self.lock:
            jobs = [
                job
                for job in self.jobs.values()
                if self._owned(job, sid) and (not workflow_id or job.get("workflow") == workflow_id)
            ]
        for job in jobs:
            self.refresh(job)
        queue = self._queue_info()
        jobs = sorted(
            jobs,
            key=lambda item: (bool(item.get("favorite")), item["created"]),
            reverse=True,
        )
        return [self._snapshot(job, queue) for job in jobs]

    def update_job(self, sid, job_id, favorite=None, category=None, saved=None):
        changed = False
        with self.lock:
            job = self.jobs.get(job_id)
            if not job or not self._owned(job, sid):
                raise AppError("任务不存在。", 404)
            if favorite is not None:
                job["favorite"] = bool(favorite)
                if favorite:
                    job["saved"] = True
                changed = True
            if saved is not None:
                want = bool(saved)
                if not want and job.get("saved"):
                    job["favorite"] = False
                job["saved"] = want
                changed = True
            if category is not None:
                name = str(category).strip()[:20] or "未分类"
                if name == "未分类":
                    job["category"] = name
                    changed = True
                else:
                    if name in ("全部", "收藏"):
                        raise AppError("这个名称是保留的。")
                    names = self.folders.setdefault(
                        self._folder_key(sid, job.get("workflow")), []
                    )
                    if name not in names:
                        names.append(name)
                        self._save_folders()
                    job["category"] = name
                    changed = True
        if changed:
            self._save_jobs()
        return self._snapshot(job, self._queue_info())

    @staticmethod
    def _folder_key(sid, workflow_id):
        owner = hashlib.sha256(sid.encode("utf-8")).hexdigest()[:24]
        return f"{owner}:{workflow_id}"

    @staticmethod
    def _clean_folder(name):
        value = str(name or "").strip()[:20]
        if not value:
            raise AppError("文件夹名不能为空。")
        if value in ("全部", "收藏", "未分类"):
            raise AppError("这个名称是保留的。")
        return value

    def list_folders(self, sid, workflow_id):
        key = self._folder_key(sid, workflow_id)
        with self.lock:
            names = list(self.folders.get(key, []))
            for job in self.jobs.values():
                if not self._owned(job, sid) or job.get("workflow") != workflow_id:
                    continue
                name = job.get("category")
                if name and name != "未分类" and name not in names:
                    names.append(name)
            return names

    def create_folder(self, sid, workflow_id, name):
        value = self._clean_folder(name)
        key = self._folder_key(sid, workflow_id)
        with self.lock:
            names = self.folders.setdefault(key, [])
            if value in names:
                raise AppError("文件夹已存在。")
            names.append(value)
            self._save_folders()
            return list(names)

    def rename_folder(self, sid, workflow_id, old, new):
        source = str(old or "").strip()
        target = self._clean_folder(new)
        key = self._folder_key(sid, workflow_id)
        with self.lock:
            names = self.folders.setdefault(key, [])
            exists = source in names or any(
                self._owned(job, sid)
                and job.get("workflow") == workflow_id
                and job.get("category") == source
                for job in self.jobs.values()
            )
            if not exists:
                raise AppError("文件夹不存在。", 404)
            if target != source and target in names:
                raise AppError("文件夹已存在。")
            if source in names:
                names[names.index(source)] = target
            elif target not in names:
                names.append(target)
            changed = False
            for job in self.jobs.values():
                if (
                    self._owned(job, sid)
                    and job.get("workflow") == workflow_id
                    and job.get("category") == source
                ):
                    job["category"] = target
                    changed = True
            self._save_folders()
            if changed:
                self._save_jobs()
            return list(names)

    def delete_folder(self, sid, workflow_id, name):
        value = str(name or "").strip()
        key = self._folder_key(sid, workflow_id)
        with self.lock:
            names = self.folders.setdefault(key, [])
            if value in names:
                names.remove(value)
            changed = False
            for job in self.jobs.values():
                if (
                    self._owned(job, sid)
                    and job.get("workflow") == workflow_id
                    and job.get("category") == value
                ):
                    job["category"] = "未分类"
                    changed = True
            self._save_folders()
            if changed:
                self._save_jobs()
            return list(names)

    @staticmethod
    def _remote_image(image):
        if image.get("remote") is not None:
            return image["remote"]
        # Older records have no node type. AppModeSaveImage always uses the
        # job root, whereas ComfyUI also serves subfolders and temp files.
        return not image.get("trash_name") and bool(
            image.get("subfolder") or image.get("type", "output") != "output"
        )

    def trash_image(self, sid, job_id, index):
        return self._set_trashed(sid, job_id, index, True)

    def restore_image(self, sid, job_id, index):
        return self._set_trashed(sid, job_id, index, False)

    def _set_trashed(self, sid, job_id, index, trash):
        with self.lock:
            job = self.jobs.get(job_id)
            if not self._owned(job, sid):
                raise AppError("任务不存在。", 404)
            try:
                position = int(index)
            except ValueError:
                raise AppError("图片不存在。", 404)
            if position < 0 or position >= len(job["outputs"]):
                raise AppError("图片不存在。", 404)
            image = job["outputs"][position]
            if trash and image.get("trashed_at"):
                return self._snapshot(job)
            if not trash and (not image.get("trashed_at") or image.get("trash_purged")):
                raise AppError("这张图片不在回收站。", 409)

            # ComfyUI owns third-party outputs. Only mark their records in
            # our gallery, so restoring one never moves or renames its source.
            updated = dict(image, trashed_at=now() if trash else None, trash_name="", trash_purged=False)
            remote = self._remote_image(image)
            if not remote:
                filename = os.path.basename(image["filename"])
                trash_name = os.path.basename(image.get("trash_name") or filename)
                original = self.images_dir / job["owner"] / job_id / filename
                deleted = self.trash_dir / job["owner"] / job_id / trash_name
                source, target = (original, deleted) if trash else (deleted, original)
                if not source.is_file():
                    raise AppError("文件不存在。" if trash else "回收站文件已丢失。", 404)
                try:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    if target.exists():
                        target = target.with_name(f"{secrets.token_hex(6)}_{target.name}")
                    os.replace(source, target)
                except OSError as exc:
                    raise AppError("移至回收站失败，请检查文件权限后重试。" if trash else "恢复文件失败。", 500) from exc
                if trash:
                    updated["trash_name"] = target.name
                else:
                    updated.update(filename=target.name, subfolder="")

            job["outputs"][position] = updated
            if not self._save_jobs():
                if not remote:
                    os.replace(target, source)
                job["outputs"][position] = image
                raise AppError("保存作品记录失败，请检查磁盘空间和权限后重试。", 500)
            return self._snapshot(job)

    def empty_trash(self, sid, workflow_id=None):
        removed = 0
        with self.lock:
            for job_id, job in list(self.jobs.items()):
                if not self._owned(job, sid):
                    continue
                if workflow_id and job.get("workflow") != workflow_id:
                    continue
                outputs = job.get("outputs") or []
                if not outputs:
                    continue
                for image in outputs:
                    if image.get("trashed_at") and not image.get("trash_purged"):
                        image["trash_purged"] = True
                        removed += 1
                if all(image.get("trash_purged") for image in outputs):
                    self.jobs.pop(job_id, None)
            if removed:
                self._save_jobs()
        return removed

    def get_image(self, sid, job_id, index):
        with self.lock:
            job = self.jobs.get(job_id)
        if not job or not self._owned(job, sid):
            raise AppError("图片不存在。", 404)
        self.refresh(job)
        try:
            image = job["outputs"][int(index)]
        except (IndexError, ValueError):
            raise AppError("图片不存在。", 404)
        if image.get("trash_purged"):
            raise AppError("图片不存在。", 404)
        if not self._remote_image(image):
            directory = self.trash_dir if image.get("trashed_at") else self.images_dir
            filename = image.get("trash_name") or image["filename"]
            local = directory / job["owner"] / job_id / os.path.basename(filename)
            if local.is_file():
                content_type = mimetypes.guess_type(local.name)[0] or "image/png"
                return local.read_bytes(), content_type
            if image.get("trashed_at"):
                raise AppError("回收站图片已丢失。", 404)
            if image.get("remote") is False:
                raise AppError("文件不存在。", 404)
        query = urllib.parse.urlencode(
            {"filename": image["filename"], "subfolder": image["subfolder"], "type": image["type"]}
        )
        try:
            with urllib.request.urlopen(self.comfy_url + "/view?" + query, timeout=30) as response:
                body = response.read()
                content_type = response.headers.get("Content-Type") or "image/png"
        except (urllib.error.URLError, TimeoutError) as exc:
            raise AppError("图片读取失败。", 502) from exc
        image["remote"] = True
        return body, content_type

    def _cleanup_loop(self):
        while True:
            time.sleep(60)
            self._sweep_trash()

class Handler(BaseHTTPRequestHandler):
    server_version = "ComfyWeb/1.0"
    protocol_version = "HTTP/1.1"

    def log_date_time_string(self):
        return time.strftime("%Y-%m-%d %H:%M:%S")

    def log_request(self, code="-", size="-"):
        if "/admin/" in getattr(self, "path", ""):
            self.log_message('"%s /admin/[%s]" %s %s', self.command, log.text("已隐藏", "redacted"), code, size)
        else:
            super().log_request(code, size)

    def do_GET(self):
        self._dispatch()

    def do_POST(self):
        self._dispatch()

    def do_PUT(self):
        self._dispatch()

    def do_PATCH(self):
        self._dispatch()

    def do_DELETE(self):
        self._dispatch()

    def _dispatch(self):
        self._new_cookie = None
        self._admin_cookie = None
        try:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path.rstrip("/") or "/"
            parts = [part for part in path.split("/") if part]

            if path == "/api/health":
                self._health()
                return
            if path.startswith("/api/"):
                self._dispatch_api(parsed, parts, path)
                return

            if parts and parts[0] == "admin":
                self._admin_page(parts[1] if len(parts) > 1 else "")
                return
            if path == "/" or (parts and parts[0] == "w"):
                self._serve_web("/")
                return
            self._serve_web(path)
        except AppError as exc:
            self._json(exc.status, {"error": exc.message})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            self._json(500, {"error": "服务器出错了。"})

    def _dispatch_api(self, parsed, parts, path):
        if path == "/api/site":
            self._json(200, {"site": STATE.registry.public_site()})
            return
        if path == "/api/workflows":
            self._json(200, {"workflows": [app.summary() for app in STATE.registry.list_public()]})
            return
        if len(parts) == 3 and parts[0] == "api" and parts[1] == "workflows":
            app = self._public_workflow(parts[2])
            self._json(200, {"workflow": app.summary(), "config": app.public_config()})
            return
        if len(parts) == 3 and parts[0] == "api" and parts[1] == "runtime":
            self._require_admin()
            app = self._public_workflow(parts[2])
            if not app.ui_workflow:
                raise AppError("这个工作流没有保存完整前端 JSON，请重新导入一次。", 409)
            ui = copy.deepcopy(app.ui_workflow)
            ui.setdefault("extra", {})["linearMode"] = True
            self._json(
                200,
                {
                    "id": app.id,
                    "title": app.title,
                    "subtitle": app.subtitle,
                    "workflow": ui,
                },
            )
            return
        if len(parts) == 4 and parts[0] == "api" and parts[1] == "workflows" and parts[3] == "generate":
            self._require_method("POST")
            app = self._public_workflow(parts[2])
            sid = self._ensure_session()
            body = self._read_json(MAX_BODY)
            job = STATE.runtime.submit(sid, app, body.get("values") or {})
            self._json(202, {"job": job})
            return
        if path == "/api/jobs":
            sid = self._ensure_session()
            workflow = (urllib.parse.parse_qs(parsed.query).get("workflow") or [None])[0]
            self._json(200, {"jobs": STATE.runtime.list_jobs(sid, workflow)})
            return
        if path == "/api/folders":
            sid = self._ensure_session()
            query = urllib.parse.parse_qs(parsed.query)
            workflow = (query.get("workflow") or [None])[0]
            if not workflow:
                raise AppError("缺少工作流。", 400)
            self._require_method("GET", "POST", "PATCH", "DELETE")
            if self.command == "GET":
                folders = STATE.runtime.list_folders(sid, workflow)
            elif self.command == "POST":
                body = self._read_json(16 * 1024)
                folders = STATE.runtime.create_folder(sid, workflow, body.get("name"))
            elif self.command == "PATCH":
                body = self._read_json(16 * 1024)
                folders = STATE.runtime.rename_folder(
                    sid, workflow, body.get("from"), body.get("to")
                )
            else:
                folders = STATE.runtime.delete_folder(
                    sid, workflow, (query.get("name") or [None])[0]
                )
            self._json(200, {"folders": folders})
            return
        if len(parts) == 3 and parts[0] == "api" and parts[1] == "jobs":
            sid = self._ensure_session()
            if self.command == "PATCH":
                body = self._read_json(16 * 1024)
                job = STATE.runtime.update_job(
                    sid,
                    parts[2],
                    body.get("favorite"),
                    body.get("category"),
                    body.get("saved"),
                )
                self._json(200, {"job": job})
                return
            self._require_method("GET")
            self._json(200, {"job": STATE.runtime.get_job(sid, parts[2])})
            return
        if len(parts) == 5 and parts[0] == "api" and parts[1] == "jobs" and parts[4] == "restore":
            self._require_method("POST")
            self._read_json(16 * 1024)
            job = STATE.runtime.restore_image(
                self._ensure_session(), parts[2], parts[3]
            )
            self._json(200, {"job": job})
            return
        if path == "/api/trash":
            self._require_method("DELETE")
            body = self._read_json(16 * 1024)
            removed = STATE.runtime.empty_trash(
                self._ensure_session(), body.get("workflow")
            )
            self._json(200, {"removed": removed})
            return
        if len(parts) == 4 and parts[0] == "api" and parts[1] == "jobs":
            self._require_method("DELETE")
            job = STATE.runtime.trash_image(
                self._ensure_session(), parts[2], parts[3]
            )
            self._json(200, {"job": job})
            return
        if len(parts) == 4 and parts[0] == "api" and parts[1] == "image":
            body, content_type = STATE.runtime.get_image(self._ensure_session(), parts[2], parts[3])
            self._send(200, body, {"Content-Type": content_type, "Cache-Control": "private, max-age=86400"})
            return

        if path == "/api/admin/site":
            self._require_admin()
            self._require_method("GET", "PATCH")
            if self.command == "GET":
                self._json(200, {"site": STATE.registry.public_site()})
            else:
                changes = self._read_json(16 * 1024)
                self._json(200, {"site": STATE.registry.update_site(changes)})
            return
        if path == "/api/admin/session":
            self._require_admin()
            self._json(200, {"ok": True})
            return
        if path.startswith("/api/admin/workflows"):
            self._admin_workflows(parts)
            return
        raise AppError("接口不存在。", 404)

    def _health(self):
        self._json(200, health(COMFY_URL))

    def _public_workflow(self, workflow_id):
        app = STATE.registry.get(workflow_id)
        if not app or not app.enabled:
            raise AppError("工作流不存在。", 404)
        return app

    def _admin_workflows(self, parts):
        self._require_admin()
        if len(parts) == 5 and parts[2] == "workflows" and parts[4] == "layout":
            self._require_method("GET", "PUT")
            app = STATE.registry.get(parts[3])
            if not app:
                raise AppError("工作流不存在。", 404)
            if self.command == "GET":
                self._json(200, app.admin_layout())
                return
            body = self._read_json(1024 * 1024)
            layout = body.get("layout") if isinstance(body.get("layout"), dict) else body
            self._json(200, app.save_layout(layout))
            return
        if len(parts) == 5 and parts[2] == "workflows" and parts[4] == "replace":
            self._require_method("POST")
            body = self._read_json(MAX_BODY)
            workflow = body.get("workflow") if isinstance(body.get("workflow"), dict) else body
            app, notes = STATE.registry.replace(
                parts[3],
                workflow,
                str(body.get("title") or ""),
                body.get("subtitle"),
            )
            self._json(200, {"workflow": app.admin_dict(), "notes": notes})
            return
        if len(parts) == 3 and parts[2] == "workflows":
            self._require_method("GET", "POST")
            if self.command == "GET":
                self._json(200, {"workflows": [app.admin_dict() for app in STATE.registry.list_admin()]})
                return
            body = self._read_json(MAX_BODY)
            workflow = body.get("workflow") if isinstance(body.get("workflow"), dict) else body
            app, notes = STATE.registry.add(
                workflow,
                str(body.get("title") or workflow.get("title") or ""),
                str(body.get("subtitle") or ""),
            )
            self._json(201, {"workflow": app.admin_dict(), "notes": notes})
            return
        if len(parts) == 4 and parts[2] == "workflows":
            workflow_id = parts[3]
            self._require_method("PATCH", "DELETE")
            if self.command == "DELETE":
                STATE.registry.delete(workflow_id)
                self._json(200, {"ok": True})
                return
            changes = self._read_json(64 * 1024)
            app = STATE.registry.update(workflow_id, changes)
            if app.enabled:
                try:
                    app.validate()
                except ValueError as exc:
                    STATE.registry.update(workflow_id, {"enabled": False})
                    raise AppError(str(exc), 422) from exc
            self._json(200, {"workflow": app.admin_dict()})
            return
        raise AppError("接口不存在。", 404)

    def _admin_page(self, token):
        if not token or not _same_token(token, STATE.registry.admin_token):
            raise AppError("管理入口不存在。", 404)
        self._admin_cookie = token
        self._serve_web("/")

    def _require_admin(self):
        supplied = self.headers.get("X-Admin-Token") or self._cookie("appmode_admin")
        if not supplied or not _same_token(supplied, STATE.registry.admin_token):
            raise AppError("管理入口不存在。", 404)

    def _require_method(self, *methods):
        if self.command not in methods:
            raise AppError("不支持这个请求。", 405)

    def _ensure_session(self):
        sid = self._cookie("appmode_sid")
        if not sid or len(sid) < 16 or len(sid) > 80:
            sid = secrets.token_hex(16)
            self._new_cookie = sid
        STATE.runtime.ensure_session(sid)
        return sid

    def _cookie(self, name):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        morsel = cookie.get(name)
        return morsel.value if morsel else ""

    def _read_json(self, limit):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length > limit:
            raise AppError("上传内容太大了。", 413)
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise AppError("请求格式不对。")
        if not isinstance(data, dict):
            raise AppError("请求格式不对。")
        return data

    def _json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self._send(status, body, {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"})

    def _serve_web(self, path):
        if not (WEB_DIR / "index.html").is_file():
            raise AppError("前端还没构建，先在 web 目录运行 pnpm build。", 503)
        name = urllib.parse.unquote(path).lstrip("/") or "index.html"
        candidate = (WEB_DIR / name).resolve()
        try:
            candidate.relative_to(WEB_DIR.resolve())
        except ValueError:
            raise AppError("页面不存在。", 404)
        if name != "index.html" and not candidate.is_file():
            if Path(name).suffix:
                raise AppError("页面不存在。", 404)
            candidate = WEB_DIR / "index.html"
        elif not candidate.is_file():
            candidate = WEB_DIR / "index.html"
        body = candidate.read_bytes()
        content_type = MIME_TYPES.get(candidate.suffix.lower()) or mimetypes.guess_type(candidate.name)[0] or "application/octet-stream"
        cache = "no-store" if candidate.name == "index.html" else "public, max-age=31536000, immutable"
        self._send(200, body, {"Content-Type": content_type, "Cache-Control": cache})

    def _send(self, status, body, headers):
        headers = dict(headers)
        headers["X-Content-Type-Options"] = "nosniff"
        if self._new_cookie:
            headers["Set-Cookie"] = f"appmode_sid={self._new_cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000"
        if self._admin_cookie:
            cookies = headers.get("Set-Cookie")
            admin = f"appmode_admin={self._admin_cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000"
            headers["Set-Cookie"] = [cookies, admin] if isinstance(cookies, str) else [admin]
        self.send_response(status)
        for key, value in headers.items():
            if isinstance(value, (list, tuple)):
                for item in value:
                    self.send_header(key, item)
            else:
                self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def _same_token(a, b):
    return bool(a) and bool(b) and secrets.compare_digest(str(a), str(b))


def _comfy_error(detail):
    try:
        data = json.loads(detail)
    except ValueError:
        return "工作流执行失败。"
    error = data.get("error") or {}
    if isinstance(error, dict) and error.get("message"):
        return str(error["message"])
    node_errors = data.get("node_errors") or {}
    for item in node_errors.values():
        for error in item.get("errors") or []:
            if error.get("message"):
                return f"{error['message']}（{error.get('details', '')}）"
    return "工作流执行失败。"


class Server(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"

    def handle_error(self, request, client_address):
        error = sys.exc_info()[1]
        if isinstance(error, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


def main(*, launch=False):
    global STATE, COMFY_URL
    if not 1 <= PORT <= 65535:
        raise ValueError(log.text("APPMODE_PORT 必须在 1–65535 之间。", "APPMODE_PORT must be between 1 and 65535."))
    endpoint = urllib.parse.urlsplit(COMFY_URL)
    api_port = endpoint.port or (443 if endpoint.scheme == "https" else 80)
    if endpoint.hostname in ("localhost", "127.0.0.1") and PORT == api_port:
        raise ValueError(log.text("网页和本机 ComfyUI 不能使用相同端口。可运行 start.bat 8190。",
                                  "Comfy Web and local ComfyUI need different ports. Try start.bat 8190."))
    try:
        server = Server((HOST, PORT), Handler)
    except OSError as exc:
        raise RuntimeError(log.text(f"无法监听 {HOST}:{PORT}。请检查地址、端口占用，或运行 start.bat 8190。",
                                    f"Cannot listen on {HOST}:{PORT}. Check the address and port or try start.bat 8190.")) from exc
    child = None
    try:
        COMFY_URL, child = prepare_comfy(DATA_DIR, COMFY_URL, auto_start=launch)
        registry = Registry(DATA_DIR, COMFY_URL)
        runtime = Runtime(registry, COMFY_URL)
        STATE = type("State", (), {"registry": registry, "runtime": runtime})()
        shown_host = "127.0.0.1" if HOST in ("0.0.0.0", "::") else HOST
        home = f"http://{shown_host}:{PORT}/"
        admin = f"{home}admin/{registry.admin_token}"
        log.info(f"用户页 {home}", f"User page {home}")
        log.info(f"管理页（请保密） {admin}", f"Admin page (keep private) {admin}")
        if not registry.list_admin():
            log.info("尚无工作流，请在管理页上传自己的 ComfyUI 工作流。",
                     "No workflows yet. Upload your ComfyUI workflow on the admin page.")
        log.info(f"监听 {HOST}:{PORT} · 按 Ctrl+C 停止", f"Listening on {HOST}:{PORT} · Press Ctrl+C to stop")
        if launch and os.environ.get("APPMODE_OPEN_BROWSER") != "0":
            import webbrowser

            threading.Thread(target=webbrowser.open, args=(home,), daemon=True).start()
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if child and child.poll() is None:
            child.terminate()
            child.wait()


if __name__ == "__main__":
    main()
