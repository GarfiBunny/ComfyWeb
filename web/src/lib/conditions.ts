import type {
  AppField,
  ComponentPart,
  FieldCondition,
  FieldValue,
  LayoutRule,
} from "@/lib/api"

function same(left: FieldValue | undefined, right: FieldValue | undefined) {
  if (typeof left === "boolean" || typeof right === "boolean") {
    return Boolean(left) === Boolean(right)
  }
  return String(left ?? "") === String(right ?? "")
}

function matches(condition: FieldCondition, values: Record<string, FieldValue>) {
  const value = values[condition.field]
  if (condition.op === "falsy") return !value
  if (condition.op === "truthy") return Boolean(value)
  if (condition.op === "equals") return same(value, condition.value as FieldValue)
  if (condition.op === "not_equals") return !same(value, condition.value as FieldValue)
  const list = Array.isArray(condition.value) ? condition.value : []
  const included = list.some((item) => same(value, item))
  return condition.op === "in" ? included : !included
}

export function rulesFor(config: { rules?: LayoutRule[]; conditions?: LayoutRule[] }) {
  return config.rules ?? config.conditions ?? []
}

export const BASE_PARTS: ComponentPart[] = ["field", "label", "control", "help"]

const TREE_PARTS: ComponentPart[] = [
  "preview",
  "preview.positive",
  "preview.positive.label",
  "preview.positive.input",
  "preview.negative",
  "preview.negative.label",
  "preview.negative.input",
]

export function componentParts(field: AppField): ComponentPart[] {
  return field.type === "select" && field.tree
    ? [...BASE_PARTS, ...TREE_PARTS]
    : BASE_PARTS
}

function targets(rule: LayoutRule) {
  return rule.targets?.length ? rule.targets : ["field"]
}

const PARENT_PART: Partial<Record<ComponentPart, ComponentPart>> = {
  label: "field",
  control: "field",
  help: "field",
  preview: "field",
  "preview.positive": "preview",
  "preview.negative": "preview",
  "preview.positive.label": "preview.positive",
  "preview.positive.input": "preview.positive",
  "preview.negative.label": "preview.negative",
  "preview.negative.input": "preview.negative",
}

function ancestorsOf(part: ComponentPart) {
  const chain: ComponentPart[] = []
  let current = PARENT_PART[part]
  while (current) {
    chain.unshift(current)
    current = PARENT_PART[current]
  }
  return chain
}

function targetsPart(rule: LayoutRule, part: ComponentPart) {
  return targets(rule).includes(part)
}

export interface PartState {
  visible: boolean
  enabled: boolean
}

function triggered(rule: LayoutRule, values: Record<string, FieldValue>) {
  // A rule whose trigger disappeared after a workflow update must not affect
  // anything. The rule stays in layout.json so it can come back with the field.
  if (rule.when.some((condition) => !(condition.field in values))) return null
  return rule.when.every((condition) => matches(condition, values))
}

function applyEffect(state: PartState, effect: LayoutRule["effect"] | "none") {
  if (effect === "show") state.visible = true
  if (effect === "hide") state.visible = false
  if (effect === "enable") state.enabled = true
  if (effect === "disable") state.enabled = false
}

export function partState(
  field: AppField,
  part: ComponentPart,
  values: Record<string, FieldValue>,
  rules: LayoutRule[] = [],
): PartState {
  const state: PartState = { visible: true, enabled: true }
  const own = rules.filter(
    (rule) => rule.field === field.key && targetsPart(rule, part),
  )
  for (const rule of own) {
    const result = triggered(rule, values)
    if (result === null) continue
    applyEffect(state, result ? rule.effect : rule.otherwise)
  }

  // Parent components act as gates: hiding "整个参数" hides every child, while
  // showing it does not override a child rule that hid only its own part.
  for (const ancestor of ancestorsOf(part)) {
    const gate: PartState = { visible: true, enabled: true }
    const parentRules = rules.filter(
      (rule) => rule.field === field.key && targetsPart(rule, ancestor),
    )
    for (const rule of parentRules) {
      const result = triggered(rule, values)
      if (result === null) continue
      applyEffect(gate, result ? rule.effect : rule.otherwise)
    }
    state.visible = state.visible && gate.visible
    state.enabled = state.enabled && gate.enabled
  }

  if (own.length === 0 && part === "field" && field.conditions?.length) {
    state.visible = field.conditions.every((condition) =>
      matches(condition, values),
    )
  }
  return state
}

export function isPartVisible(
  field: AppField,
  part: ComponentPart,
  values: Record<string, FieldValue>,
  rules: LayoutRule[] = [],
) {
  return partState(field, part, values, rules).visible
}

export function isPartEnabled(
  field: AppField,
  part: ComponentPart,
  values: Record<string, FieldValue>,
  rules: LayoutRule[] = [],
) {
  return partState(field, part, values, rules).enabled
}

export function partsFor(
  field: AppField,
  values: Record<string, FieldValue>,
  rules: LayoutRule[] = [],
) {
  const parts: Partial<Record<ComponentPart, boolean>> = {}
  for (const part of componentParts(field)) {
    parts[part] = isPartVisible(field, part, values, rules)
  }
  return parts
}

export function visibleFields(
  fields: AppField[],
  values: Record<string, FieldValue>,
  rules: LayoutRule[] = [],
) {
  return fields.filter((field) => isPartVisible(field, "field", values, rules))
}
