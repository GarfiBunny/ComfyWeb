"""Turn a ComfyUI AppMode workflow into Comfy Web fields.

The admin page uploads the normal workflow JSON (the one with
`extra.linearData`). This module resolves each AppMode entry against the
API-format prompt, so the server can render exactly the inputs the author
exposed and inject values into the executable graph.
"""

import json
import urllib.parse
import urllib.request
from pathlib import Path

LABELS = {
    "width": "宽度",
    "height": "高度",
    "batch_size": "生成数量",
    "steps": "采样步数",
    "cfg": "CFG",
    "seed": "随机种子",
    "sampler_name": "采样器",
    "scheduler": "调度器",
    "denoise": "重绘幅度",
    "text": "提示词",
    "positive": "正面提示词",
    "negative": "负面提示词",
    "selection": "角色 / 分支",
    "json_data": "JSON 树",
}

HELP = {
    "width": "生成图片的宽度，单位像素。",
    "height": "生成图片的高度，单位像素。",
    "batch_size": "一次生成几张。",
    "steps": "采样步数，越高越慢。",
    "seed": "填 -1 表示每次随机。",
    "selection": "从工作流里的 JSON 树中选择一个分支。",
}


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def pointer(segments):
    return "/" + "/".join(str(segment).replace("~", "~0").replace("/", "~1") for segment in segments)


def tree_leaves(data):
    """Mirror the JSONComboSelector leaf rules: strings or {positive,negative}."""
    leaves = []
    stack = [(child, (key,)) for key, child in reversed(list(data.items()))]
    while stack:
        entry, segments = stack.pop()
        if isinstance(entry, str):
            leaves.append(pointer(segments))
        elif isinstance(entry, dict) and entry and set(entry) <= {"positive", "negative"}:
            leaves.append(pointer(segments))
        elif isinstance(entry, dict) and entry:
            stack.extend((child, (*segments, key)) for key, child in reversed(list(entry.items())))
    return leaves


def tree_node(key, entry, segments):
    """Same shape as the node's own frontend: one select per object level."""
    label = str(key)
    if isinstance(entry, str):
        return {"label": label, "value": pointer(segments), "positive": entry, "negative": ""}
    if isinstance(entry, dict) and entry and set(entry) <= {"positive", "negative"}:
        return {
            "label": label,
            "value": pointer(segments),
            "positive": str(entry.get("positive") or ""),
            "negative": str(entry.get("negative") or ""),
        }
    children = []
    for child_key, child in entry.items():
        children.append(tree_node(child_key, child, (*segments, child_key)))
    return {"label": label, "children": children}


def parse_fields(ui):
    linear = (ui.get("extra") or {}).get("linearData") or {}
    entries = linear.get("inputs") or []
    parsed = []
    for entry in entries:
        if isinstance(entry, dict):
            raw_key = entry.get("key") or entry.get("id") or ""
            widget = entry.get("widget") or entry.get("name") or ""
            options = entry
        elif isinstance(entry, (list, tuple)) and len(entry) >= 2:
            raw_key, widget = entry[0], entry[1]
            options = entry[2] if len(entry) > 2 and isinstance(entry[2], dict) else {}
        else:
            continue
        parts = str(raw_key).split(":")
        if len(parts) > 1:
            widget = parts[-1]
            node_parts = parts[:-1]
        else:
            node_parts = parts
        # AppMode keys are "<workflow uuid>:<node id>:<widget>". Subgraph nodes
        # keep their own "parent:child" ids, so only drop the leading workflow uuid.
        if len(node_parts) > 1 and len(node_parts[0]) == 36 and node_parts[0].count("-") == 4:
            node_parts = node_parts[1:]
        parsed.append({"key": str(raw_key), "node": ":".join(node_parts), "widget": widget, "options": options})
    return parsed, linear.get("outputs") or []


def find_api_node(node_id, workflow):
    if node_id in workflow:
        return node_id
    suffix = f":{node_id}"
    matches = [key for key in workflow if str(key).endswith(suffix)]
    return matches[0] if len(matches) == 1 else None


def ui_node(ui, node_id):
    matches = []
    stack = [ui]
    while stack:
        graph = stack.pop()
        for node in graph.get("nodes") or []:
            if str(node.get("id")) == node_id:
                return node
        stack.extend((graph.get("definitions") or {}).get("subgraphs") or [])

    leaf = node_id.rsplit(":", 1)[-1]
    for graph in [ui, *((ui.get("definitions") or {}).get("subgraphs") or [])]:
        for node in graph.get("nodes") or []:
            if str(node.get("id")) == leaf:
                matches.append(node)
    return matches[0] if len(matches) == 1 else None


def fetch_combo_options(workflow, comfy_url):
    """Read combo option lists from ComfyUI's /object_info.

    A workflow JSON only stores the selected value, so CTK-style combos such as
    CheckpointLoaderSimple.ckpt_name need the live node schema to become selects.
    """
    options = {}
    class_types = {
        node.get("class_type")
        for node in workflow.values()
        if isinstance(node, dict) and node.get("class_type")
    }
    for class_type in sorted(class_types):
        try:
            url = f"{comfy_url}/object_info/{urllib.parse.quote(class_type)}"
            with urllib.request.urlopen(url, timeout=10) as response:
                info = json.loads(response.read().decode("utf-8"))
        except (OSError, ValueError):
            continue
        schema = (info.get(class_type) or {}).get("input") or {}
        for section in ("required", "optional"):
            for name, definition in (schema.get(section) or {}).items():
                values = definition[0] if isinstance(definition, list) and definition else None
                if isinstance(values, list) and values and all(isinstance(value, str) for value in values):
                    options[f"{class_type}.{name}"] = values
    return options


def infer_field(workflow, api_id, entry, ui_node_data, notes, combo_options=None):
    node = workflow[api_id]
    class_type = node.get("class_type", "")
    inputs = node.get("inputs") or {}
    widget = entry["widget"]
    name = widget
    if widget not in inputs:
        if class_type == "JSONComboSelector" and widget.startswith("__"):
            name = "selection"
        else:
            stripped = widget.lstrip("_")
            if stripped in inputs:
                name = stripped
    if name not in inputs:
        notes.append(f"{entry['key']}: API 工作流中没有输入 {name!r}（节点 {class_type}），已跳过。")
        return None

    value = inputs.get(name)
    title = (ui_node_data or {}).get("title") or (node.get("_meta") or {}).get("title") or ""
    field = {
        "key": f"{api_id}.{name}",
        "node": str(api_id),
        "input": name,
        "type": "text",
        "label": "",
        "default": value,
    }

    if name == "selection" and class_type == "JSONComboSelector" and isinstance(value, str):
        json_data = inputs.get("json_data")
        tree = None
        if isinstance(json_data, str):
            try:
                tree = json.loads(json_data)
            except ValueError:
                notes.append(f"{entry['key']}: json_data 不是合法 JSON，选项列表为空。")
        options = tree_leaves(tree) if isinstance(tree, dict) else []
        if options:
            field["type"] = "select"
            field["options"] = [
                {"value": path, "label": path.strip("/").replace("/", " / ") or path}
                for path in options
            ]
            field["default"] = value
            if isinstance(tree, dict):
                field["tree"] = {
                    "children": [
                        tree_node(key, child, (key,))
                        for key, child in tree.items()
                    ]
                }
            # The node's own frontend stores custom preview names under
            # properties.json_tree_ui. Reuse them instead of hardcoding
            # 正面/负面 in the web app.
            tree_ui = ((ui_node_data or {}).get("properties") or {}).get("json_tree_ui") or {}
            for prop, key in (("positiveLabel", "positive_label"), ("negativeLabel", "negative_label")):
                text = tree_ui.get(prop) if isinstance(tree_ui, dict) else ""
                field[key] = str(text).strip() if isinstance(text, str) and text.strip() else (
                    "正面提示词" if prop == "positiveLabel" else "负面提示词"
                )
    elif isinstance(value, bool):
        field["type"] = "bool"
    elif isinstance(value, int):
        field["type"] = "seed" if "seed" in name else ("float" if name in ("cfg", "denoise") else "int")
    elif isinstance(value, float):
        field["type"] = "float"
    elif isinstance(value, str) and (combo_options or {}).get(f"{class_type}.{name}"):
        field["type"] = "select"
        field["options"] = list((combo_options or {}).get(f"{class_type}.{name}") or [])
    elif isinstance(value, str):
        rows = entry["options"].get("height") if isinstance(entry["options"], dict) else None
        multiline = class_type.endswith("Multiline")
        if multiline or (isinstance(rows, (int, float)) and rows >= 80) or len(value) > 80 or name in ("text", "positive", "negative"):
            field["type"] = "textarea"
            if isinstance(rows, (int, float)):
                field["rows"] = max(2, round(rows / 24))
        else:
            field["type"] = "text"
    else:
        field["type"] = "text"
        field["default"] = "" if value is None else str(value)

    # Authored labels can be identical to a built-in translation. Mark them
    # so the web app can change languages without changing the author's text.
    custom_label = entry["options"].get("label")
    if isinstance(custom_label, str) and custom_label.strip():
        field["label"] = custom_label.strip()
        field["custom_label"] = True
    elif not field["label"]:
        label = ""
        for item in (ui_node_data or {}).get("inputs") or []:
            if item.get("name") == name and item.get("label"):
                label = str(item["label"])
                break
        if label:
            field["label"] = label
            field["custom_label"] = True
        elif name in LABELS and name not in (
            "value",
            "text",
            "positive",
            "negative",
            "selection",
            "switch",
            "prompt",
        ):
            # KSampler 这类节点的中文标题是节点名（例如“K采样器”），
            # 不是参数名；优先使用参数本身的固定译名。
            field["label"] = LABELS[name]
        elif title:
            field["label"] = title
            field["custom_label"] = True
        elif name == "selection" and class_type == "JSONComboSelector":
            field["label"] = "预设场景提示词"
        else:
            field["label"] = LABELS.get(name, name)
    field["help"] = HELP.get(name, "")
    if name == "selection" and class_type == "JSONComboSelector":
        field["help"] = "按层级选择场景，节点会同时返回该场景的正负面提示词。"
    if name == "seed":
        field["randomize"] = True
    if name in ("width", "height") and isinstance(value, int):
        field["min"] = 64
        field["max"] = 4096
    if name == "steps" and isinstance(value, int):
        field["min"] = 1
        field["max"] = 150
    if name == "cfg" and isinstance(value, (int, float)):
        field["min"] = 0.5
        field["max"] = 30
        field["step"] = 0.1
    if name == "denoise" and isinstance(value, (int, float)):
        field["min"] = 0
        field["max"] = 1
        field["step"] = 0.01
    return field


def add_seed_field(fields, workflow):
    keys = {field["key"] for field in fields}
    for node_id, node in workflow.items():
        if node.get("class_type") not in ("KSampler", "KSamplerAdvanced", "SamplerCustom"):
            continue
        inputs = node.get("inputs") or {}
        name = "noise_seed" if "noise_seed" in inputs else "seed"
        value = inputs.get(name)
        key = f"{node_id}.{name}"
        if not isinstance(value, int) or isinstance(value, bool) or key in keys:
            continue
        fields.append(
            {
                "key": key,
                "node": str(node_id),
                "input": name,
                "type": "seed",
                "label": "随机种子",
                "default": -1,
                "help": "-1 或留空 = 每次随机；固定数字可复现同一张图。",
            }
        )
        return


def build_fields(ui, workflow, combo_options=None):
    if not isinstance(ui, dict) or not isinstance(workflow, dict):
        raise ValueError("工作流格式不对。")
    entries, output_ids = parse_fields(ui)
    notes = []
    fields = []
    for entry in entries:
        api_id = find_api_node(entry["node"], workflow)
        if api_id is None:
            notes.append(f"{entry['key']}: 执行格式里找不到节点 {entry['node']}，已跳过。")
            continue
        field = infer_field(workflow, api_id, entry, ui_node(ui, entry["node"]), notes, combo_options)
        if field:
            fields.append(field)
    # A seed is only an extra control for an already usable AppMode form.
    if fields:
        add_seed_field(fields, workflow)
    return fields, notes, output_ids


def build_config(workflow, fields, title, subtitle, output_ids=None):
    preview_nodes = [key for key, node in workflow.items() if node.get("class_type") == "PreviewImage"]
    save_nodes = [key for key, node in workflow.items() if node.get("class_type") == "SaveImage"]
    output_titles = []
    for key in save_nodes + preview_nodes + list(output_ids or []):
        node = workflow.get(str(key))
        if node:
            node_title = (node.get("_meta") or {}).get("title") or node.get("class_type")
            if node_title not in output_titles:
                output_titles.append(node_title)
    return {
        "title": title,
        "subtitle": subtitle or "填好下面的内容，点生成即可。",
        "workflow": "workflow.json",
        "max_active_jobs": 2,
        "cooldown_seconds": 2,
        "output": {"convert_preview": bool(preview_nodes), "node_titles": output_titles},
        "fields": fields,
    }
