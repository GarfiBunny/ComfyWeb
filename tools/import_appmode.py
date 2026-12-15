#!/usr/bin/env python3
"""Turn a ComfyUI AppMode workflow into a Comfy Web config.

Usage:
    python tools/import_appmode.py ^
        --ui "…\\模块化文生图.json" ^
        --api "…\\模块化文生图_api.json" ^
        --out "data/workflows/example"

`--ui` is the normal workflow file that carries `extra.linearData` (the fields
you exposed in AppMode). `--api` is the same workflow exported from ComfyUI
with Workflow -> Export (API); that file is what the server executes.

The importer copies the API workflow next to the generated config, resolves
every AppMode entry to a field, and guesses type/label/options from the node
class and the current value. Review config.json afterwards: labels, help text,
defaults and ranges are meant to be edited by hand.
"""

import argparse
import copy
import json
import shutil
import sys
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

INT_FIELDS = {"width", "height", "batch_size", "steps", "noise_seed", "denoise"}
FLOAT_FIELDS = {"cfg", "denoise", "strength_model", "strength_clip", "guidance", "shift", "sigma"}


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

    # AppMode ids for nodes inside a subgraph may be "parent:child"; fall back
    # to the leaf id when the API workflow is flat.
    leaf = node_id.rsplit(":", 1)[-1]
    for graph in [ui, *((ui.get("definitions") or {}).get("subgraphs") or [])]:
        for node in graph.get("nodes") or []:
            if str(node.get("id")) == leaf:
                matches.append(node)
    return matches[0] if len(matches) == 1 else None


def infer_field(workflow, api_id, entry, ui_node_data, notes):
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
        notes.append(f"{entry['key']}: API workflow 中没有输入 {name!r}（节点 {class_type}），已跳过。")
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
        if not field.get("label"):
            field["label"] = LABELS["selection"]
    elif isinstance(value, bool):
        field["type"] = "bool"
    elif isinstance(value, int):
        field["type"] = "seed" if "seed" in name else "int"
    elif isinstance(value, float):
        field["type"] = "float"
    elif isinstance(value, str):
        rows = entry["options"].get("height") if isinstance(entry["options"], dict) else None
        if (isinstance(rows, (int, float)) and rows >= 80) or len(value) > 80 or name in ("text", "positive", "negative"):
            field["type"] = "textarea"
            if isinstance(rows, (int, float)):
                field["rows"] = max(2, round(rows / 24))
        else:
            field["type"] = "text"
    else:
        field["type"] = "text"
        field["default"] = "" if value is None else str(value)

    if not field["label"]:
        ui_label = ""
        for item in (ui_node_data or {}).get("inputs") or []:
            if item.get("name") == name and item.get("label"):
                ui_label = str(item["label"])
                break
        if title and name == "value":
            field["label"] = title
        elif ui_label:
            field["label"] = ui_label
        else:
            field["label"] = LABELS.get(name, name)
    field["help"] = HELP.get(name, "")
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
    return field


def main():
    parser = argparse.ArgumentParser(description="Import a ComfyUI AppMode workflow into a Comfy Web config.")
    parser.add_argument("--ui", required=True, help="workflow file with extra.linearData (normal .json)")
    parser.add_argument("--api", required=True, help="same workflow exported with Workflow -> Export (API)")
    parser.add_argument("--out", default=".", help="output directory (config.json + workflow.json)")
    parser.add_argument("--title", default="", help="page title, defaults to the workflow file name")
    parser.add_argument("--subtitle", default="", help="one-line description shown under the title")
    args = parser.parse_args()

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    ui = load_json(args.ui)
    workflow = load_json(args.api)
    if not isinstance(workflow, dict) or "nodes" in workflow:
        raise SystemExit("--api 需要 API 格式的工作流（最外层是 {节点id: {class_type, inputs}}）。")
    for node in workflow.values():
        if not isinstance(node, dict) or "class_type" not in node:
            raise SystemExit("--api 不是 API 格式。请在 ComfyUI 里用 Workflow -> Export (API) 重新导出。")

    entries, output_ids = parse_fields(ui)
    if not entries:
        raise SystemExit("工作流里没有 extra.linearData.inputs，先在 ComfyUI 的 AppMode 里选择要显示的输入。")

    notes = []
    fields = []
    for entry in entries:
        api_id = find_api_node(entry["node"], workflow)
        if api_id is None:
            notes.append(f"{entry['key']}: API 工作流里找不到节点 {entry['node']}，已跳过。")
            continue
        field = infer_field(workflow, api_id, entry, ui_node(ui, entry["node"]), notes)
        if field:
            fields.append(field)

    if not fields:
        raise SystemExit("没有成功解析任何字段，检查 --ui 和 --api 是否是同一份工作流。")

    preview_nodes = [key for key, node in workflow.items() if node.get("class_type") == "PreviewImage"]
    save_nodes = [key for key, node in workflow.items() if node.get("class_type") == "SaveImage"]
    output_titles = []
    for key in save_nodes + preview_nodes + output_ids:
        node = workflow.get(str(key))
        if node:
            title = (node.get("_meta") or {}).get("title") or node.get("class_type")
            if title not in output_titles:
                output_titles.append(title)

    config = {
        "title": args.title or Path(args.ui).stem,
        "subtitle": args.subtitle or "填好下面的内容，点生成即可。",
        "workflow": "workflow.json",
        "max_active_jobs": 2,
        "cooldown_seconds": 2,
        "output": {"convert_preview": bool(preview_nodes), "node_titles": output_titles},
        "fields": fields,
    }

    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    api_copy = out_dir / "workflow.json"
    if Path(args.api).resolve() != api_copy:
        shutil.copyfile(args.api, api_copy)
    (out_dir / "config.json").write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"已写入 {out_dir / 'config.json'}")
    print(f"已写入 {api_copy}")
    print()
    print("字段：")
    for field in fields:
        extra = f" 选项 {len(field.get('options') or [])} 个" if field.get("options") else ""
        print(f"  - {field['label']:<12} {field['type']:<9} {field['key']}{extra}")
    if preview_nodes:
        print()
        print(f"注意：工作流里有 {len(preview_nodes)} 个 PreviewImage，运行时会自动换成 SaveImage 并存到独立目录。")
    for note in notes:
        print(f"提醒：{note}")
    print()
    print("下一步：")
    print(f"  1. 打开 {out_dir / 'config.json'}，按需要改 label / help / default / min / max。")
    print("  2. 确认输出目录位于 data/workflows/<id>，再用 start.bat 重启。")
    print("  3. 浏览器打开 http://127.0.0.1:8189 检查表单和生成结果。")


if __name__ == "__main__":
    main()
