import type { AppConfig, FieldValue } from "@/lib/api"
import { t } from "@/lib/i18n"

export interface Preset {
  id: string
  name: string
  values: Record<string, FieldValue>
  createdAt: number
}

const MAX_PRESETS = 50
const MAX_NAME = 40

function isValue(value: unknown): value is FieldValue {
  return (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
}

function cleanValues(config: AppConfig, raw: unknown) {
  const values: Record<string, FieldValue> = {}
  if (!raw || typeof raw !== "object") return values
  for (const field of config.fields) {
    const value = (raw as Record<string, unknown>)[field.key]
    if (isValue(value)) values[field.key] = value
  }
  return values
}

function cleanName(raw: unknown) {
  return String(raw ?? "")
    .trim()
    .slice(0, MAX_NAME)
}

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `p-${Date.now()}-${Math.random()}`
}

export function readPresets(workflowId: string): Preset[] {
  try {
    const raw = window.localStorage.getItem(`appmode:presets:${workflowId}`)
    if (!raw) return []
    const data = JSON.parse(raw)
    return Array.isArray(data)
      ? data
          .filter(
            (item): item is Preset =>
              Boolean(item) &&
              typeof item.id === "string" &&
              typeof item.name === "string" &&
              Boolean(item.values) &&
              typeof item.values === "object",
          )
          .slice(0, MAX_PRESETS)
      : []
  } catch {
    return []
  }
}

export function writePresets(workflowId: string, presets: Preset[]) {
  try {
    window.localStorage.setItem(
      `appmode:presets:${workflowId}`,
      JSON.stringify(presets.slice(0, MAX_PRESETS)),
    )
  } catch {
    // Storage can be full or disabled; losing presets is acceptable.
  }
}

export function presetValues(config: AppConfig, raw: unknown) {
  return { ...defaultValues(config), ...cleanValues(config, raw) }
}

export function defaultValues(config: AppConfig): Record<string, FieldValue> {
  const values: Record<string, FieldValue> = {}
  for (const field of config.fields) {
    values[field.key] =
      field.default ?? (field.type === "bool" ? false : "")
  }
  return values
}

export function makePreset(
  config: AppConfig,
  name: string,
  values: Record<string, FieldValue>,
): Preset {
  return {
    id: newId(),
    name: cleanName(name) || t("未命名预设", "Untitled preset"),
    values: cleanValues(config, values),
    createdAt: Date.now(),
  }
}

export function parsePresetFile(config: AppConfig, text: string): Preset[] {
  const data = JSON.parse(text)
  const list = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray(data.presets)
      ? data.presets
      : null
  if (!list) throw new Error(t("文件里没有找到预设。", "No presets were found in this file."))
  const imported: Preset[] = []
  for (const item of list.slice(0, MAX_PRESETS)) {
    if (!item || typeof item !== "object") continue
    const name = cleanName(item.name)
    if (!name) continue
    const values = cleanValues(config, item.values)
    if (Object.keys(values).length === 0) continue
    imported.push({
      id: newId(),
      name,
      values,
      createdAt: Date.now(),
    })
  }
  if (imported.length === 0) throw new Error(t("没有可导入的有效预设。", "No valid presets to import."))
  return imported
}

export function downloadPresets(config: AppConfig, presets: Preset[]) {
  const payload = {
    format: "appmode-presets",
    version: 1,
    workflow: config.id,
    exported_at: new Date().toISOString(),
    presets: presets.map((preset) => ({
      name: preset.name,
      values: preset.values,
    })),
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = "comfy-web-presets.json"
  anchor.click()
  URL.revokeObjectURL(url)
}
