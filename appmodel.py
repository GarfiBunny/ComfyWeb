"""App Mode field model for the hybrid renderer.

The model keeps the ordering of ``extra.linearData.inputs`` from the full
workflow, so the page can render exactly the fields the user exposed in App
Builder, one component per field. Widgets that cannot be described by the
built-in model keep ``kind="official"`` and are rendered by the official
runtime instead of being flattened into a text box.
"""

import json
from pathlib import Path

from appmode_import import find_api_node, infer_field, parse_fields, ui_node

KINDS = {"text", "textarea", "int", "float", "bool", "seed", "select"}


def load_workflow(data_dir, workflow_id):
    folder = Path(data_dir) / "workflows" / workflow_id
    ui = json.loads((folder / "workflow_ui.json").read_text(encoding="utf-8"))
    api = json.loads((folder / "workflow.json").read_text(encoding="utf-8"))
    config = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    return ui, api, config


def describe_field(field, order):
    kind = field.get("type") or "text"
    if kind not in KINDS:
        kind = "official"
    model = {
        "id": f"{field.get('node')}.{field.get('input')}",
        "order": order,
        "kind": kind,
        "label": field.get("label") or field.get("input") or "",
        "custom_label": bool(field.get("custom_label")),
        "help": field.get("help") or "",
        "node": field.get("node"),
        "input": field.get("input"),
        "default": field.get("default"),
        "value": field.get("default"),
        "options": field.get("options") or [],
        "tree": field.get("tree"),
        "min": field.get("min"),
        "max": field.get("max"),
        "step": field.get("step"),
        "rows": field.get("rows"),
        "randomize": bool(field.get("randomize")),
        "positiveLabel": field.get("positive_label"),
        "negativeLabel": field.get("negative_label"),
        # Condition Engine hooks: rules are data in config.json, not code.
        "conditions": field.get("conditions") or [],
    }
    if model["kind"] == "official":
        model["reason"] = "该 Widget 无法映射为内置控件，将由官方运行时渲染。"
    if model["kind"] == "select" and model["tree"]:
        # The tree itself carries labels, previews and children; the flattened
        # leaf list would duplicate the whole payload.
        model["options"] = []
    return model


def build_app_model(data_dir, workflow_id):
    ui, api, config = load_workflow(data_dir, workflow_id)
    entries, output_ids = parse_fields(ui)
    fields, notes = [], []
    for entry in entries:
        api_id = find_api_node(entry["node"], api)
        if api_id is None:
            notes.append(f"{entry['key']}: 执行格式里找不到节点，已跳过。")
            continue
        field = infer_field(api, api_id, entry, ui_node(ui, entry["node"]), notes)
        if field is None:
            continue
        fields.append(field)
    model_fields = [describe_field(field, index) for index, field in enumerate(fields)]
    # Visibility rules are data, not code: a workflow's config may declare
    # {"conditions": [{"field": "184.selection", "when": [{"field": "216.switch",
    # "op": "falsy"}]}]}. The renderer evaluates the same rule language for all
    # widgets, so a future Condition Engine editor only edits this list.
    rules = {}
    for item in config.get("conditions") or []:
        if isinstance(item, dict) and item.get("field"):
            rules[str(item["field"])] = item.get("when") or []
    for field in model_fields:
        field["conditions"] = rules.get(field["id"], field["conditions"])
    return {
        "workflowId": workflow_id,
        "source": "appmode-linear",
        "order": "extra.linearData.inputs",
        "outputs": output_ids,
        "fields": model_fields,
        "notes": notes + (["有参数未出现在线性输入中，已跳过。"] if len(model_fields) < len(entries) else []),
        "conditionsSupported": True,
    }
