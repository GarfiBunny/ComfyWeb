import { useEffect, useMemo, useState } from "react"
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Combine,
  GripVertical,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Scissors,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { BrandIcon } from "@/components/app/brand-icon"
import { FieldLayout } from "@/components/app/field-layout"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  adminGetLayout,
  adminSaveLayout,
  ApiError,
  type AdminWorkflow,
  type AppConfig,
  type AppField,
  type ComponentPart,
  type ConditionOp,
  type FieldCondition,
  type FieldOverride,
  type FieldValue,
  type LayoutRule,
  type RuleEffect,
  type RuleOtherwise,
  type WorkflowLayout,
} from "@/lib/api"
import { componentParts } from "@/lib/conditions"
import { locale, t } from "@/lib/i18n"
import { localizeField, localizeWorkflow, serverMessage } from "@/lib/messages"
import { defaultValues } from "@/lib/presets"
import { RouterLink } from "@/lib/router"
import { readCachedSite } from "@/lib/site-cache"
import { cn } from "@/lib/utils"

const OPS: { value: ConditionOp; label: () => string }[] = [
  { value: "truthy", label: () => t("为真 / 开启", "True / on") },
  { value: "falsy", label: () => t("为假 / 关闭", "False / off") },
  { value: "equals", label: () => t("等于", "Equals") },
  { value: "not_equals", label: () => t("不等于", "Not equal") },
  { value: "in", label: () => t("属于（逗号分隔）", "In list") },
  { value: "not_in", label: () => t("不属于（逗号分隔）", "Not in list") },
]

const EFFECTS: { value: RuleEffect; label: () => string }[] = [
  { value: "show", label: () => t("显示", "Show") },
  { value: "hide", label: () => t("隐藏", "Hide") },
  { value: "enable", label: () => t("启用", "Enable") },
  { value: "disable", label: () => t("不可用", "Disable") },
]

const OTHERWISE: { value: RuleOtherwise; label: () => string }[] = [
  { value: "none", label: () => t("保持不变", "No change") },
  ...EFFECTS,
]

function targetLabel(part: ComponentPart, field?: AppField) {
  const positive = field?.positive_label || t("正面", "Positive")
  const negative = field?.negative_label || t("负面", "Negative")
  const labels: Record<ComponentPart, string> = {
    field: t("整个参数", "Entire field"),
    label: t("参数标题", "Field label"),
    control: t("输入控件", "Input control"),
    help: t("说明文字", "Help text"),
    preview: t("预览区", "Preview area"),
    "preview.positive": t(`${positive}预览`, `${positive} preview`),
    "preview.positive.label": t(`${positive}子标题`, `${positive} label`),
    "preview.positive.input": t(`${positive}输入框`, `${positive} input`),
    "preview.negative": t(`${negative}预览`, `${negative} preview`),
    "preview.negative.label": t(`${negative}子标题`, `${negative} label`),
    "preview.negative.input": t(`${negative}输入框`, `${negative} input`),
  }
  return labels[part]
}

function normalizeRows(fields: AppField[], rows: string[][]) {
  const known = new Set(fields.map((field) => field.key))
  const result: string[][] = []
  const seen = new Set<string>()
  const orphans: string[][] = []

  for (const row of rows) {
    const kept: string[] = []
    const lost: string[] = []
    for (const key of row) {
      if (known.has(key)) {
        if (!seen.has(key)) {
          kept.push(key)
          seen.add(key)
        }
      } else {
        lost.push(key)
      }
    }
    if (kept.length) result.push(kept)
    if (lost.length) orphans.push(lost)
  }

  for (const field of fields) {
    if (!seen.has(field.key)) result.push([field.key])
  }
  return { rows: result, orphans }
}

function splitLayout(fields: AppField[], layout: WorkflowLayout) {
  const known = new Set(fields.map((field) => field.key))
  const source = layout.rules ?? layout.conditions ?? []
  const normalized = source.map((rule) => ({
    ...rule,
    effect: rule.effect ?? "show",
    otherwise: rule.otherwise ?? "hide",
    targets: rule.targets?.length ? rule.targets : (["field"] as ComponentPart[]),
  }))
  const rules = normalized.filter((rule) => known.has(rule.field))
  const orphans = normalized.filter((rule) => !known.has(rule.field))
  return { rules, orphanRules: orphans }
}

const CONTROL_TYPES: { value: FieldOverride["type"]; label: () => string }[] = [
  { value: "text", label: () => t("单行文本", "Single line") },
  { value: "textarea", label: () => t("多行文本", "Multiline") },
  { value: "int", label: () => t("整数", "Integer") },
  { value: "float", label: () => t("小数", "Decimal") },
  { value: "select", label: () => t("下拉选择", "Dropdown") },
  { value: "bool", label: () => t("开关", "Toggle") },
]

function controlType(field: AppField): FieldOverride["type"] {
  if (field.type === "textarea") return "textarea"
  if (field.type === "select") return "select"
  if (field.type === "int" || field.type === "seed") return "int"
  if (field.type === "float") return "float"
  if (field.type === "bool") return "bool"
  return "text"
}

function withOverrides(
  fields: AppField[],
  overrides: Record<string, FieldOverride>,
  defaults: Record<string, FieldValue>,
) {
  return fields.map((field) => {
    const override = overrides[field.key]
    const next: AppField = { ...field }
    if (override) {
      next.type = override.type
      if (override.label?.trim()) next.label = override.label.trim()
      if (override.type === "select") {
        delete next.tree
        delete next.options
        if (override.options?.length) next.options = override.options
      } else {
        delete next.tree
        delete next.options
      }
      if (override.type === "int" || override.type === "float") {
        if ("min" in override) {
          if (override.min === null) delete next.min
          else if (override.min !== undefined) next.min = override.min
        }
        if ("max" in override) {
          if (override.max === null) delete next.max
          else if (override.max !== undefined) next.max = override.max
        }
        if (override.type === "int") next.step = 1
      } else {
        delete next.min
        delete next.max
        delete next.step
      }
    }
    if (Object.prototype.hasOwnProperty.call(defaults, field.key)) {
      const value = defaults[field.key]
      next.default =
        next.type === "bool"
          ? Boolean(value)
          : next.type === "int" || next.type === "float"
            ? String(value)
            : String(value)
    }
    return next
  })
}

function fieldOptions(field: AppField) {
  return (field.options ?? []).map((option) =>
    typeof option === "string"
      ? { value: option, label: option }
      : { value: option.value, label: option.label },
  )
}

function fieldTypeLabel(type: AppField["type"]) {
  if (type === "seed") return t("种子", "Seed")
  return CONTROL_TYPES.find((item) => item.value === type)?.label() ?? type
}

function formatDefault(value: FieldValue | undefined) {
  if (value === undefined || value === null || value === "") return t("空", "Empty")
  if (typeof value === "boolean") return value ? t("开启", "On") : t("关闭", "Off")
  return String(value)
}

export function DesignPage({ workflowId }: { workflowId: string }) {
  const [rawWorkflow, setWorkflow] = useState<AdminWorkflow | null>(null)
  const [rawFields, setFields] = useState<AppField[]>([])
  const workflow = useMemo(() => rawWorkflow && localizeWorkflow(rawWorkflow), [rawWorkflow, locale])
  const fields = useMemo(() => rawFields.map(localizeField), [rawFields, locale])
  const [rows, setRows] = useState<string[][]>([])
  const [rules, setRules] = useState<LayoutRule[]>([])
  const [overrides, setOverrides] = useState<Record<string, FieldOverride>>({})
  const [defaults, setDefaults] = useState<Record<string, FieldValue>>({})
  const [orphanRows, setOrphanRows] = useState<string[][]>([])
  const [orphanRules, setOrphanRules] = useState<LayoutRule[]>([])
  const [values, setValues] = useState<Record<string, FieldValue>>({})
  const [state, setState] = useState<"loading" | "ok" | "error">("loading")
  const [message, setMessage] = useState("")
  const [saving, setSaving] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerQuery, setPickerQuery] = useState("")
  const [defaultPickerOpen, setDefaultPickerOpen] = useState(false)
  const [defaultQuery, setDefaultQuery] = useState("")
  const [dragRow, setDragRow] = useState<number | null>(null)
  const [dragTag, setDragTag] = useState<{ row: number; index: number } | null>(null)
  const [dropTag, setDropTag] = useState<{ row: number; index: number } | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [mergeHover, setMergeHover] = useState<number | null>(null)

  const missingFieldCount = orphanRows.flat().length
  const pageTitle = t("布局与规则", "Layout and rules")
  useEffect(() => {
    const brand = readCachedSite()?.brand
    document.title = brand ? `${pageTitle} · ${brand}` : pageTitle
  }, [pageTitle])

  useEffect(() => {
    let cancelled = false
    adminGetLayout(workflowId)
      .then((result) => {
        if (cancelled) return
        const normalized = normalizeRows(result.fields, result.layout.rows)
        const split = splitLayout(result.fields, result.layout)
        const nextOverrides = result.layout.fields ?? {}
        const nextDefaults = result.layout.defaults ?? {}
        setWorkflow(result.workflow)
        setFields(result.fields)
        setOverrides(nextOverrides)
        setDefaults(nextDefaults)
        setRows(normalized.rows)
        setOrphanRows(normalized.orphans)
        setRules(split.rules)
        setOrphanRules(split.orphanRules)
        setValues(
          defaultValues({
            id: result.workflow.id,
            title: result.workflow.title,
            fields: withOverrides(result.fields, nextOverrides, nextDefaults),
          }),
        )
        setState("ok")
      })
      .catch((error) => {
        if (cancelled) return
        setMessage(error instanceof ApiError ? error.rawMessage : "")
        setState("error")
      })
    return () => {
      cancelled = true
    }
  }, [workflowId])

  const byKey = useMemo(() => new Map(fields.map((field) => [field.key, field])), [fields])
  const previewFields = useMemo(
    () => withOverrides(fields, overrides, defaults),
    [fields, overrides, defaults],
  )
  const previewByKey = useMemo(
    () => new Map(previewFields.map((field) => [field.key, field])),
    [previewFields],
  )
  const configured = useMemo(
    () => fields.filter((field) => Boolean(overrides[field.key])),
    [fields, overrides],
  )
  const candidates = useMemo(() => {
    const query = pickerQuery.trim().toLowerCase()
    return fields.filter((field) => {
      if (overrides[field.key]) return false
      if (!query) return true
      return (
        field.label.toLowerCase().includes(query) ||
        field.key.toLowerCase().includes(query)
      )
    })
  }, [fields, overrides, pickerQuery])
  const defaultCandidates = useMemo(() => {
    const query = defaultQuery.trim().toLowerCase()
    return fields.filter((field) => {
      if (Object.prototype.hasOwnProperty.call(defaults, field.key)) return false
      if (!query) return true
      return (
        field.label.toLowerCase().includes(query) ||
        field.key.toLowerCase().includes(query)
      )
    })
  }, [fields, defaults, defaultQuery])
  const configuredDefaults = useMemo(
    () => fields.filter((field) => Object.prototype.hasOwnProperty.call(defaults, field.key)),
    [fields, defaults],
  )

  const addOverride = (field: AppField) => {
    setOverrides((current) => {
      if (current[field.key]) return current
      const type = controlType(field)
      const next: FieldOverride = { type }
      if (type === "select" && field.options?.length) {
        const options = field.options.filter(
          (option): option is string => typeof option === "string",
        )
        if (options.length) next.options = options
      }
      return { ...current, [field.key]: next }
    })
    setPickerOpen(false)
    setPickerQuery("")
  }

  const addDefaultOverride = (field: AppField) => {
    const effective = previewByKey.get(field.key) ?? field
    const options = fieldOptions(effective)
    const fallback =
      effective.type === "bool"
        ? false
        : effective.type === "select"
          ? (options[0]?.value ?? "")
          : (field.default ?? "")
    setDefaultOverride(field, fallback)
    setDefaultPickerOpen(false)
    setDefaultQuery("")
  }

  const setDefaultOverride = (field: AppField, value: FieldValue) => {
    setDefaults((current) => ({ ...current, [field.key]: value }))
    setValues((current) => ({ ...current, [field.key]: value }))
  }

  const clearDefaultOverride = (field: AppField) => {
    setDefaults((current) => {
      const next = { ...current }
      delete next[field.key]
      return next
    })
    setValues((current) => ({
      ...current,
      [field.key]:
        field.default ?? (field.type === "bool" ? false : ""),
    }))
  }

  const removeOverride = (key: string) => {
    setOverrides((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  const config: AppConfig = useMemo(
    () => ({
      id: workflow?.id ?? workflowId,
      title: workflow?.title ?? "",
      fields: previewFields,
      rules,
      layout: { rows },
    }),
    [previewFields, rows, rules, workflow, workflowId],
  )

  const updateRule = (index: number, patch: Partial<LayoutRule>) => {
    setRules((current) =>
      current.map((rule, ruleIndex) =>
        ruleIndex === index ? { ...rule, ...patch } : rule,
      ),
    )
  }

  const updateCondition = (
    ruleIndex: number,
    conditionIndex: number,
    patch: Partial<FieldCondition>,
  ) => {
    setRules((current) =>
      current.map((rule, index) => {
        if (index !== ruleIndex) return rule
        return {
          ...rule,
          when: rule.when.map((condition, itemIndex) =>
            itemIndex === conditionIndex ? { ...condition, ...patch } : condition,
          ),
        }
      }),
    )
  }

  const toggleTarget = (index: number, part: ComponentPart) => {
    setRules((current) =>
      current.map((rule, ruleIndex) => {
        if (ruleIndex !== index) return rule
        if (part === "field") return { ...rule, targets: ["field"] }
        let targets = rule.targets.filter((target) => target !== "field")
        if (targets.includes(part)) {
          targets = targets.filter((target) => target !== part)
        } else {
          targets = [...targets, part]
        }
        return { ...rule, targets: targets.length ? targets : ["field"] }
      }),
    )
  }

  const addRule = () => {
    const target = fields[0]
    if (!target) return
    const trigger =
      fields.find((field) => field.type === "bool" && field.key !== target.key) ??
      fields.find((field) => field.key !== target.key) ??
      target
    setRules((current) => [
      ...current,
      {
        field: target.key,
        targets: ["field"],
        effect: "show",
        otherwise: "hide",
        when: [
          {
            field: trigger.key,
            op: trigger.type === "bool" ? "truthy" : "equals",
            value: trigger.type === "bool" ? undefined : trigger.default ?? "",
          },
        ],
      },
    ])
  }

  const moveRow = (index: number, direction: -1 | 1) => {
    setRows((current) => {
      const next = current.map((row) => [...row])
      const target = index + direction
      if (target < 0 || target >= next.length) return current
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const reorderRows = (from: number, to: number) => {
    if (from === to) return
    setRows((current) => {
      const next = [...current]
      const [row] = next.splice(from, 1)
      next.splice(to, 0, row)
      return next
    })
  }

  const reorderField = (rowIndex: number, from: number, to: number) => {
    if (from === to) return
    setRows((current) => {
      const next = current.map((row) => [...row])
      const row = next[rowIndex]
      if (!row || from < 0 || from >= row.length || to < 0 || to >= row.length) {
        return current
      }
      const [key] = row.splice(from, 1)
      row.splice(to, 0, key)
      return next
    })
  }

  const mergeRow = (index: number) => {
    if (index === 0) return
    setRows((current) => {
      const next = current.map((row) => [...row])
      next[index - 1] = [...next[index - 1], ...next[index]]
      next.splice(index, 1)
      return next
    })
  }

  const splitField = (rowIndex: number, key: string) => {
    setRows((current) => {
      if (current[rowIndex].length < 2) return current
      const next = current.map((row) => [...row])
      next[rowIndex] = next[rowIndex].filter((item) => item !== key)
      next.splice(rowIndex + 1, 0, [key])
      return next
    })
  }

  const save = async () => {
    setSaving(true)
    try {
      const cleanRules = rules.filter(
        (rule) => rule.field && rule.targets.length > 0 && rule.when.length > 0,
      )
      const layout: WorkflowLayout = {
        rows: [...rows, ...orphanRows],
        rules: [...cleanRules, ...orphanRules],
        fields: overrides,
        defaults,
      }
      const result = await adminSaveLayout(workflowId, layout)
      setRules(
        (result.layout.rules ?? result.layout.conditions ?? []).filter((rule) =>
          byKey.has(rule.field),
        ),
      )
      setOverrides(result.layout.fields ?? {})
      setDefaults(result.layout.defaults ?? {})
      toast.success(t("布局与规则已保存", "Layout and rules saved"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("保存失败。", "Could not save changes."))
    } finally {
      setSaving(false)
    }
  }

  if (state === "loading") {
    return (
      <div className="grid min-h-dvh place-items-center bg-background">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (state === "error") {
    return (
      <div className="grid min-h-dvh place-items-center bg-background px-6">
        <div className="max-w-md text-center">
          <TriangleAlert className="mx-auto size-6 text-destructive" />
          <p className="mt-3 text-sm font-medium">
            {serverMessage(message) || t("无法读取这个工作流。", "Could not load this workflow.")}
          </p>
          <Button asChild variant="outline" className="mt-4">
            <RouterLink to="/">{t("返回作品空间", "Back to gallery")}</RouterLink>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button asChild variant="ghost" size="sm">
              <RouterLink to={`/admin/${window.location.pathname.split("/")[2] ?? ""}`}>
                <ArrowLeft className="size-4" />
                <span className="sr-only sm:not-sr-only">{t("管理页", "Admin")}</span>
              </RouterLink>
            </Button>
            <BrandIcon />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{pageTitle}</p>
              <div className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
                <span className="hidden shrink-0 sm:inline">{t("当前编辑", "Editing")}</span>
                <span
                  className="truncate text-[13px] font-medium text-foreground"
                  title={workflow ? `${workflow.title} (${workflow.id})` : undefined}
                >
                  {workflow?.title ?? t("加载中…", "Loading…")}
                </span>
                <span className="hidden shrink-0 sm:inline">
                  · {t(`${fields.length} 个参数`, `${fields.length} ${fields.length === 1 ? "field" : "fields"}`)}
                </span>
              </div>
            </div>
          </div>
          <Button type="button" size="sm" onClick={() => void save()} disabled={saving}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            {t("保存", "Save")}
          </Button>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1440px] gap-5 px-5 py-6 xl:grid-cols-[minmax(0,1fr)_480px]">
        <Card className="h-fit py-0">
          <CardHeader className="border-b border-border px-5 py-4">
            <CardTitle className="text-sm">{t("实时预览", "Live preview")}</CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              {t("改动会立即反映在这里。开关可以直接点，用来验证条件。", "Changes appear here immediately. Try the switches to test your rules.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5">
            <div className="mx-auto max-w-[520px] rounded-lg border border-border bg-card px-5 py-5 shadow-none">
              <FieldLayout
                config={config}
                values={values}
                conditions={rules}
                onChange={(key, value) =>
                  setValues((current) => ({ ...current, [key]: value }))
                }
                onRestoreDefault={(key, value) =>
                  setValues((current) => ({ ...current, [key]: value }))
                }
              />
            </div>
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card className="py-0">
            <CardHeader className="border-b border-border px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-sm">{t("参数布局", "Field layout")}</CardTitle>
                  <CardDescription className="mt-1 text-xs leading-relaxed">
                    {t("拖动左侧手柄排序；参数标签之间也可以拖动；一行内放多个参数就会并排显示。", "Drag the handle to reorder rows. Drag fields within a row to arrange them side by side.")}
                  </CardDescription>
                </div>
                <Badge variant="outline" className="text-[10px] text-muted-foreground">
                  {t(`${rows.length} 行`, `${rows.length} ${rows.length === 1 ? "row" : "rows"}`)}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 p-4">
              {rows.map((row, index) => {
                const mergeTarget = mergeHover === index || mergeHover === index + 1
                return (
                  <div
                    key={`${index}-${row.join("-")}`}
                    className={cn(
                      "rounded-md border bg-muted/20 p-2.5 transition-colors",
                      mergeTarget
                        ? "border-primary/60 bg-primary/5 ring-1 ring-primary/30"
                        : "border-border",
                      dragOver === index &&
                        dragRow !== null &&
                        dragRow !== index &&
                        "ring-2 ring-primary/50",
                      dragRow === index && "opacity-60",
                    )}
                    onDragOver={(event) => {
                      event.preventDefault()
                      event.dataTransfer.dropEffect = "move"
                      if (dragRow === null || dragRow === index) return
                      setDragOver(index)
                    }}
                    onDragLeave={() =>
                      setDragOver((current) => (current === index ? null : current))
                    }
                    onDrop={(event) => {
                      event.preventDefault()
                      const rawText = event.dataTransfer.getData("text/plain")
                      const raw = dragRow ?? (rawText ? Number(rawText) : Number.NaN)
                      if (Number.isInteger(raw) && raw >= 0 && raw < rows.length) {
                        reorderRows(raw, index)
                      }
                      setDragRow(null)
                      setDragOver(null)
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          draggable
                          onDragStart={(event) => {
                            setDragRow(index)
                            event.dataTransfer.effectAllowed = "move"
                            event.dataTransfer.setData("text/plain", String(index))
                          }}
                          onDragEnd={() => {
                            setDragRow(null)
                            setDragOver(null)
                          }}
                          title={t("拖拽排序", "Drag to reorder")}
                          aria-label={t(`拖拽第 ${index + 1} 行排序`, `Drag to reorder row ${index + 1}`)}
                          className="cursor-grab text-muted-foreground hover:text-foreground active:cursor-grabbing"
                        >
                          <GripVertical className="size-3.5" />
                        </span>
                        <span className="text-[10px] tracking-[0.14em] text-muted-foreground">
                          {t(`第 ${index + 1} 行`, `Row ${index + 1}`)}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={index === 0}
                          onClick={() => moveRow(index, -1)}
                          aria-label={t("上移", "Move up")}
                        >
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={index === rows.length - 1}
                          onClick={() => moveRow(index, 1)}
                          aria-label={t("下移", "Move down")}
                        >
                          <ArrowDown className="size-3.5" />
                        </Button>
                        {index > 0 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => mergeRow(index)}
                            onMouseEnter={() => setMergeHover(index)}
                            onMouseLeave={() =>
                              setMergeHover((current) =>
                                current === index ? null : current,
                              )
                            }
                            onFocus={() => setMergeHover(index)}
                            onBlur={() =>
                              setMergeHover((current) =>
                                current === index ? null : current,
                              )
                            }
                            title={t(`把这一行合并到第 ${index} 行`, `Merge into row ${index}`)}
                          >
                            <Combine className="size-3.5" />
                            {t("合并", "Merge")}
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {row.map((key, tagIndex) => {
                        const field = byKey.get(key)
                        const isDragging =
                          dragTag?.row === index && dragTag.index === tagIndex
                        const isDropTarget =
                          dropTag?.row === index && dropTag.index === tagIndex
                        return (
                          <span
                            key={key}
                            draggable
                            onDragStart={(event) => {
                              setDragTag({ row: index, index: tagIndex })
                              event.dataTransfer.effectAllowed = "move"
                              event.dataTransfer.setData("text/plain", key)
                            }}
                            onDragEnd={() => {
                              setDragTag(null)
                              setDropTag(null)
                            }}
                            onDragOver={(event) => {
                              if (!dragTag || dragTag.row !== index) return
                              event.preventDefault()
                              event.stopPropagation()
                              setDropTag({ row: index, index: tagIndex })
                            }}
                            onDrop={(event) => {
                              if (!dragTag || dragTag.row !== index) return
                              event.preventDefault()
                              event.stopPropagation()
                              reorderField(index, dragTag.index, tagIndex)
                              setDragTag(null)
                              setDropTag(null)
                            }}
                            className={cn(
                              "inline-flex cursor-grab items-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] text-foreground/80 transition-colors active:cursor-grabbing",
                              isDragging && "opacity-45",
                              isDropTarget && "border-primary/70 bg-primary/10 ring-1 ring-primary/30",
                            )}
                            title={t("拖动调整参数顺序", "Drag to reorder fields")}
                          >
                            <GripVertical className="size-3 text-muted-foreground/60" />
                            <span className="max-w-[150px] truncate">
                              {field?.label ?? key}
                            </span>
                            {row.length > 1 && (
                              <button
                                type="button"
                                className="text-muted-foreground hover:text-foreground"
                                onClick={() => splitField(index, key)}
                                title={t("拆到单独一行", "Move to its own row")}
                                aria-label={t(`拆出 ${field?.label ?? key}`, `Move ${field?.label ?? key} to its own row`)}
                              >
                                <Scissors className="size-3" />
                              </button>
                            )}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
              {orphanRows.length > 0 && (
                <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <TriangleAlert className="size-3.5" />
                  {t(
                    `有 ${missingFieldCount} 个已不在工作流里的参数布局被保留。`,
                    `Layout preserved for ${missingFieldCount} missing ${missingFieldCount === 1 ? "field" : "fields"}.`,
                  )}
                </p>
              )}
            </CardContent>
          </Card>

          <Card className="py-0">
            <CardHeader className="border-b border-border px-5 py-4">
              <CardTitle className="text-sm">{t("输入控件", "Input controls")}</CardTitle>
              <CardDescription className="mt-1 text-xs leading-relaxed">
                {t("可以改标题、控件类型和数值范围；选项仍可接自定义列表或模型列表。", "Change labels, control types and numeric ranges. Use custom options or a model list for dropdowns.")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  {t(
                    `已添加 ${configured.length} 个控件，未添加的参数保持默认。`,
                    `${configured.length} custom ${configured.length === 1 ? "control" : "controls"}. Other fields keep their defaults.`,
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => setPickerOpen(true)}
                  disabled={fields.length === configured.length}
                >
                  <Plus className="size-3.5" />
                  {t("添加组件", "Add control")}
                </Button>
              </div>

              {configured.length === 0 && (
                <div className="rounded-md border border-dashed border-border px-4 py-8 text-center">
                  <p className="text-xs text-muted-foreground">
                    {t("还没有单独配置的输入控件。点击“添加组件”选择参数。", "No custom controls yet. Select “Add control” to choose a field.")}
                  </p>
                </div>
              )}

              {configured.map((field) => {
                const override = overrides[field.key]
                if (!override) return null
                const type = override.type
                const source = override.source ?? ""
                const lines = (override.options ?? [])
                  .map((option) => (typeof option === "string" ? option : option.value))
                  .join("\n")
                const minValue =
                  "min" in override ? (override.min ?? "") : (field.min ?? "")
                const maxValue =
                  "max" in override ? (override.max ?? "") : (field.max ?? "")
                return (
                  <div key={field.key} className="rounded-md border border-border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">
                          {override.label?.trim() || field.label}
                        </p>
                        <p className="truncate text-[10px] text-muted-foreground">{field.key}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Select
                          value={type}
                          onValueChange={(value) => {
                            const nextType = value as FieldOverride["type"]
                            setOverrides((current) => {
                              const next = { ...current }
                              next[field.key] = { ...next[field.key], type: nextType }
                              if (nextType !== "select") {
                                delete next[field.key].source
                                delete next[field.key].options
                              }
                              if (nextType !== "int" && nextType !== "float") {
                                delete next[field.key].min
                                delete next[field.key].max
                              }
                              return next
                            })
                          }}
                        >
                          <SelectTrigger className="h-8 w-28 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CONTROL_TYPES.map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label()}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => removeOverride(field.key)}
                          aria-label={t(`移除 ${field.label}`, `Remove ${field.label}`)}
                        >
                          <X className="size-3.5" />
                        </Button>
                      </div>
                    </div>

                    <div className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] items-center gap-2">
                      <Label className="text-[11px] text-muted-foreground">{t("控件标题", "Control label")}</Label>
                      <Input
                        value={override.label ?? ""}
                        placeholder={field.label}
                        onChange={(event) => {
                          const label = event.target.value
                          setOverrides((current) => {
                            const next = {
                              ...current,
                              [field.key]: { ...current[field.key] },
                            }
                            if (label.trim()) next[field.key].label = label
                            else delete next[field.key].label
                            return next
                          })
                        }}
                        className="h-8 text-xs"
                      />
                    </div>

                    {(type === "int" || type === "float") && (
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-[11px] text-muted-foreground">{t("最小值", "Minimum")}</Label>
                          <Input
                            type="number"
                            value={minValue}
                            placeholder={t("不限", "No limit")}
                            onChange={(event) => {
                              const raw = event.target.value
                              const value =
                                raw === "" ? null : Number.isFinite(Number(raw)) ? Number(raw) : null
                              setOverrides((current) => ({
                                ...current,
                                [field.key]: { ...current[field.key], min: value },
                              }))
                            }}
                            className="h-8 text-xs tabular-nums"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-muted-foreground">{t("最大值", "Maximum")}</Label>
                          <Input
                            type="number"
                            value={maxValue}
                            placeholder={t("不限", "No limit")}
                            onChange={(event) => {
                              const raw = event.target.value
                              const value =
                                raw === "" ? null : Number.isFinite(Number(raw)) ? Number(raw) : null
                              setOverrides((current) => ({
                                ...current,
                                [field.key]: { ...current[field.key], max: value },
                              }))
                            }}
                            className="h-8 text-xs tabular-nums"
                          />
                        </div>
                      </div>
                    )}

                    {type === "select" && (
                      <div className="mt-2 grid gap-2">
                        <div className="grid grid-cols-[110px_minmax(0,1fr)] items-center gap-2">
                          <Label className="text-[11px] text-muted-foreground">{t("选项来源", "Option source")}</Label>
                          <Select
                            value={source || "custom"}
                            onValueChange={(value) => {
                              const source = value === "custom" ? undefined : value
                              setOverrides((current) => ({
                                ...current,
                                [field.key]: {
                                  ...current[field.key],
                                  source,
                                  options: source ? [] : current[field.key]?.options,
                                },
                              }))
                            }}
                          >
                            <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="custom">{t("自定义列表", "Custom list")}</SelectItem>
                              <SelectItem value="checkpoints">{t("Checkpoints 模型", "Checkpoints")}</SelectItem>
                              <SelectItem value="loras">{t("LoRAs 模型", "LoRAs")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {!source && (
                          <Textarea
                            value={lines}
                            rows={3}
                            placeholder={t("每行一个选项", "One option per line")}
                            onChange={(event) => {
                              const options = event.target.value
                                .split("\n")
                                .map((line) => line.trim())
                                .filter(Boolean)
                              setOverrides((current) => ({
                                ...current,
                                [field.key]: {
                                  ...current[field.key],
                                  source: undefined,
                                  options,
                                },
                              }))
                            }}
                            className="min-h-16 text-xs"
                          />
                        )}
                        {source && (
                          <p className="text-[10px] text-muted-foreground">
                            {t(
                              `保存后从 ComfyUI 的 models/${source} 读取列表。`,
                              `After saving, the list loads from ComfyUI’s models/${source} folder.`,
                            )}
                          </p>
                        )}
                        {!source && (override.options?.length ?? 0) === 0 && (
                          <p className="text-[10px] text-amber-400">{t("下拉控件至少需要一个选项。", "Add at least one option to the dropdown.")}</p>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}

              <Dialog
                open={pickerOpen}
                onOpenChange={(open) => {
                  setPickerOpen(open)
                  if (!open) setPickerQuery("")
                }}
              >
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>{t("添加输入组件", "Add input control")}</DialogTitle>
                    <DialogDescription>
                      {t("选择一个参数，为它单独设置控件类型或选项来源。", "Choose a field to customize its control type or option source.")}
                    </DialogDescription>
                  </DialogHeader>
                  <Input
                    value={pickerQuery}
                    onChange={(event) => setPickerQuery(event.target.value)}
                    placeholder={t("搜索参数名称或 key", "Search by field name or key")}
                    className="h-9 text-sm"
                  />
                  <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
                    {candidates.map((field) => (
                      <button
                        key={field.key}
                        type="button"
                        onClick={() => addOverride(field)}
                        className="flex w-full items-center justify-between gap-3 rounded-md border border-transparent px-3 py-2 text-left transition-colors hover:border-border hover:bg-muted/60"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-medium">
                            {field.label}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {field.key}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                          {fieldTypeLabel(field.type)}
                        </span>
                      </button>
                    ))}
                    {candidates.length === 0 && (
                      <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                        {t("没有可添加的参数。", "No fields available.")}
                      </p>
                    )}
                  </div>
                </DialogContent>
              </Dialog>
            </CardContent>
          </Card>

          <Card className="py-0">
            <CardHeader className="border-b border-border px-5 py-4">
              <CardTitle className="text-sm">{t("默认值覆盖", "Default overrides")}</CardTitle>
              <CardDescription className="mt-1 text-xs leading-relaxed">
                {t("先添加要覆盖的参数，再单独设置初始值；不改 workflow 本身。工作流更新后这里会清空，其他布局保留。", "Set starting values here without changing the workflow. Updating the workflow clears these overrides and keeps the rest of the layout.")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  {t(
                    `已添加 ${configuredDefaults.length} 个默认值覆盖，未添加的参数使用工作流默认值。`,
                    `${configuredDefaults.length} ${configuredDefaults.length === 1 ? "override" : "overrides"}. Other fields use workflow defaults.`,
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => setDefaultPickerOpen(true)}
                  disabled={fields.length === configuredDefaults.length}
                >
                  <Plus className="size-3.5" />
                  {t("添加参数", "Add field")}
                </Button>
              </div>

              {configuredDefaults.length === 0 && (
                <div className="rounded-md border border-dashed border-border px-4 py-8 text-center">
                  <p className="text-xs text-muted-foreground">
                    {t("还没有默认值覆盖。点击“添加参数”选择一个参数。", "No overrides yet. Select “Add field” to choose a field.")}
                  </p>
                </div>
              )}

              {configuredDefaults.map((field) => {
                const effective = previewByKey.get(field.key) ?? field
                const options = fieldOptions(effective)
                const value = defaults[field.key]
                return (
                  <div key={field.key} className="rounded-md border border-border p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[11px] font-medium">
                          {effective.label}
                        </p>
                        <p className="truncate text-[10px] text-muted-foreground">
                          {field.key} · {t("工作流默认", "Workflow default")} {formatDefault(field.default)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        title={t("恢复工作流默认值", "Restore workflow default")}
                        aria-label={t("恢复工作流默认值", "Restore workflow default")}
                        onClick={() => clearDefaultOverride(field)}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <RotateCcw className="size-3.5" />
                      </Button>
                    </div>

                    <div className="mt-2">
                        {effective.type === "bool" ? (
                          <Select
                            value={value ? "true" : "false"}
                            onValueChange={(next) =>
                              setDefaultOverride(field, next === "true")
                            }
                          >
                            <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="true">{t("开启", "On")}</SelectItem>
                              <SelectItem value="false">{t("关闭", "Off")}</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : effective.type === "select" ? (
                          options.length > 0 ? (
                            <Select
                              value={String(value ?? "")}
                              onValueChange={(next) => setDefaultOverride(field, next)}
                            >
                              <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                                <SelectValue placeholder={t("选择默认选项", "Select a default")} />
                              </SelectTrigger>
                              <SelectContent>
                                {options.map((option) => (
                                  <SelectItem key={option.value} value={option.value}>
                                    {option.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <p className="text-[10px] text-amber-400">
                              {t("先给这个参数添加下拉选项。", "Add dropdown options to this field first.")}
                            </p>
                          )
                        ) : effective.type === "textarea" ? (
                          <Textarea
                            value={String(value ?? "")}
                            rows={2}
                            onChange={(event) =>
                              setDefaultOverride(field, event.target.value)
                            }
                            className="min-h-14 text-xs"
                          />
                        ) : (
                          <Input
                            type={
                              effective.type === "int" || effective.type === "float"
                                ? "number"
                                : "text"
                            }
                            step={
                              effective.type === "float"
                                ? "any"
                                : effective.type === "int"
                                  ? 1
                                  : undefined
                            }
                            min={effective.min}
                            max={effective.max}
                            value={String(value ?? "")}
                            onChange={(event) =>
                              setDefaultOverride(field, event.target.value)
                            }
                            className="h-8 text-xs tabular-nums"
                          />
                        )}
                      </div>
                  </div>
                )
              })}

              <Dialog
                open={defaultPickerOpen}
                onOpenChange={(open) => {
                  setDefaultPickerOpen(open)
                  if (!open) setDefaultQuery("")
                }}
              >
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>{t("添加默认值覆盖", "Override a default")}</DialogTitle>
                    <DialogDescription>
                      {t("选择一个参数，再为它单独设置初始值。", "Choose a field and set its starting value.")}
                    </DialogDescription>
                  </DialogHeader>
                  <Input
                    value={defaultQuery}
                    onChange={(event) => setDefaultQuery(event.target.value)}
                    placeholder={t("搜索参数名称或 key", "Search by field name or key")}
                    className="h-9 text-sm"
                  />
                  <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
                    {defaultCandidates.map((field) => (
                      <button
                        key={field.key}
                        type="button"
                        onClick={() => addDefaultOverride(field)}
                        className="flex w-full items-center justify-between gap-3 rounded-md border border-transparent px-3 py-2 text-left transition-colors hover:border-border hover:bg-muted/60"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-medium">
                            {field.label}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {field.key}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                          {fieldTypeLabel(field.type)}
                        </span>
                      </button>
                    ))}
                    {defaultCandidates.length === 0 && (
                      <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                        {t("所有参数都已经添加覆盖。", "All fields have overrides.")}
                      </p>
                    )}
                  </div>
                </DialogContent>
              </Dialog>
            </CardContent>
          </Card>

          <Card className="py-0">
            <CardHeader className="border-b border-border px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-sm">{t("条件规则", "Conditional rules")}</CardTitle>
                  <CardDescription className="mt-1 text-xs leading-relaxed">
                    {t("同一组件的规则按顺序覆盖；父级组件隐藏会连带子组件，父级“显示”不会覆盖子组件自己的规则。", "Later rules take precedence. Hiding a parent hides its children. Showing it respects each child’s rules.")}
                  </CardDescription>
                </div>
                <Button type="button" size="xs" variant="outline" onClick={addRule}>
                  <Plus className="size-3.5" />
                  {t("添加", "Add")}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 p-4">
              {rules.length === 0 && (
                <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                  {t("还没有条件。添加一条，例如“上衣开关关闭时，隐藏上衣预览”。", "No rules yet. For example, you can hide a preview when its switch is off.")}
                </p>
              )}

              {rules.map((rule, ruleIndex) => {
                const targetField = byKey.get(rule.field)
                const parts = targetField ? componentParts(targetField) : []
                return (
                  <div key={ruleIndex} className="rounded-md border border-border bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] tracking-[0.14em] text-muted-foreground">
                        {t("规则", "Rule")} {ruleIndex + 1}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          setRules((current) => current.filter((_, index) => index !== ruleIndex))
                        }
                        aria-label={t("删除规则", "Delete rule")}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>

                    <div className="mt-2 grid gap-2">
                      <Label className="text-[11px] text-muted-foreground">
                        {t("控制哪个参数", "Target field")}
                      </Label>
                      <Select
                        value={rule.field}
                        onValueChange={(field) => {
                          const next = byKey.get(field)
                          updateRule(ruleIndex, {
                            field,
                            targets: ["field"],
                            when: next
                              ? rule.when.map((condition) => ({
                                  ...condition,
                                  op: condition.op,
                                }))
                              : rule.when,
                          })
                        }}
                      >
                        <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                          <SelectValue placeholder={t("选择参数", "Select a field")} />
                        </SelectTrigger>
                        <SelectContent>
                          {fields.map((field) => (
                            <SelectItem key={field.key} value={field.key}>
                              {field.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <Label className="text-[11px] text-muted-foreground">
                        {t("控制哪些组件", "Parts to control")}
                      </Label>
                      <div className="flex flex-wrap gap-1">
                        {parts.map((part) => {
                          const active = rule.targets.includes(part)
                          return (
                            <button
                              key={part}
                              type="button"
                              onClick={() => toggleTarget(ruleIndex, part)}
                              className={cn(
                                "rounded border px-1.5 py-1 text-[10px] transition-colors",
                                active
                                  ? "border-primary/40 bg-primary/10 text-foreground"
                                  : "border-border bg-background text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {targetLabel(part, targetField)}
                            </button>
                          )
                        })}
                      </div>

                      <div className="mt-1 grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-[11px] text-muted-foreground">
                            {t("满足时", "When matched")}
                          </Label>
                          <Select
                            value={rule.effect}
                            onValueChange={(value) =>
                              updateRule(ruleIndex, { effect: value as RuleEffect })
                            }
                          >
                            <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {EFFECTS.map((effect) => (
                                <SelectItem key={effect.value} value={effect.value}>
                                  {effect.label()}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-muted-foreground">
                            {t("否则", "Otherwise")}
                          </Label>
                          <Select
                            value={rule.otherwise}
                            onValueChange={(value) =>
                              updateRule(ruleIndex, {
                                otherwise: value as RuleOtherwise,
                              })
                            }
                          >
                            <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {OTHERWISE.map((effect) => (
                                <SelectItem key={effect.value} value={effect.value}>
                                  {effect.label()}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <Label className="mt-1 text-[11px] text-muted-foreground">
                        {t("条件（全部满足）", "Conditions (all must match)")}
                      </Label>
                      {rule.when.map((condition, conditionIndex) => {
                        const trigger = byKey.get(condition.field)
                        const needsValue = condition.op !== "truthy" && condition.op !== "falsy"
                        return (
                          <div
                            key={conditionIndex}
                            className="grid grid-cols-[minmax(0,1fr)_110px] items-center gap-1.5 sm:grid-cols-[minmax(0,1fr)_110px_auto]"
                          >
                            <Select
                              value={condition.field}
                              onValueChange={(field) => {
                                const next = byKey.get(field)
                                updateCondition(ruleIndex, conditionIndex, {
                                  field,
                                  op: next?.type === "bool" ? "truthy" : condition.op,
                                  value: next?.type === "bool" ? undefined : next?.default ?? "",
                                })
                              }}
                            >
                              <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {fields.map((field) => (
                                  <SelectItem key={field.key} value={field.key}>
                                    {field.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Select
                              value={condition.op}
                              onValueChange={(op) =>
                                updateCondition(ruleIndex, conditionIndex, {
                                  op: op as ConditionOp,
                                  value:
                                    op === "truthy" || op === "falsy"
                                      ? undefined
                                      : condition.value,
                                })
                              }
                            >
                              <SelectTrigger className="h-8 w-full min-w-0 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {OPS.map((op) => (
                                  <SelectItem key={op.value} value={op.value}>
                                    {op.label()}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <div className="col-span-2 flex items-center justify-end gap-1 sm:col-span-1">
                              {needsValue && trigger?.type === "bool" ? (
                                <Select
                                  value={condition.value === false ? "false" : "true"}
                                  onValueChange={(value) =>
                                    updateCondition(ruleIndex, conditionIndex, {
                                      value: value === "true",
                                    })
                                  }
                                >
                                  <SelectTrigger className="h-8 w-[72px] text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="true">{t("是", "Yes")}</SelectItem>
                                    <SelectItem value="false">{t("否", "No")}</SelectItem>
                                  </SelectContent>
                                </Select>
                              ) : needsValue ? (
                                <Input
                                  value={
                                    Array.isArray(condition.value)
                                      ? condition.value.join(", ")
                                      : String(condition.value ?? "")
                                  }
                                  onChange={(event) =>
                                    updateCondition(ruleIndex, conditionIndex, {
                                      value:
                                        condition.op === "in" || condition.op === "not_in"
                                          ? event.target.value
                                              .split(",")
                                              .map((item) => item.trim())
                                              .filter(Boolean)
                                          : event.target.value,
                                    })
                                  }
                                  className="h-8 w-[120px] text-xs"
                                  placeholder={condition.op === "in" || condition.op === "not_in"
                                    ? t("逗号分隔", "Use commas")
                                    : t("值", "Value")}
                                />
                              ) : null}
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                className="text-muted-foreground hover:text-destructive"
                                onClick={() =>
                                  setRules((current) =>
                                    current.map((item, index) =>
                                      index === ruleIndex
                                        ? {
                                            ...item,
                                            when: item.when.filter(
                                              (_, itemIndex) => itemIndex !== conditionIndex,
                                            ),
                                          }
                                        : item,
                                    ),
                                  )
                                }
                                aria-label={t("删除条件", "Remove condition")}
                              >
                                <X className="size-3" />
                              </Button>
                            </div>
                          </div>
                        )
                      })}

                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="w-fit text-muted-foreground"
                        onClick={() =>
                          setRules((current) =>
                            current.map((item, index) => {
                              if (index !== ruleIndex) return item
                              const fallback =
                                fields.find((field) => field.type === "bool") ?? fields[0]
                              return {
                                ...item,
                                when: [
                                  ...item.when,
                                  {
                                    field: fallback?.key ?? "",
                                    op: fallback?.type === "bool" ? "truthy" : "equals",
                                    value:
                                      fallback?.type === "bool"
                                        ? undefined
                                        : fallback?.default ?? "",
                                  },
                                ],
                              }
                            }),
                          )
                        }
                      >
                        <Plus className="size-3" />
                        {t("添加条件", "Add condition")}
                      </Button>
                    </div>
                  </div>
                )
              })}

              {orphanRules.length > 0 && (
                <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <TriangleAlert className="size-3.5" />
                  {t(
                    `有 ${orphanRules.length} 条条件因参数暂不存在而保留。`,
                    `Kept ${orphanRules.length} ${orphanRules.length === 1 ? "rule" : "rules"} for missing fields.`,
                  )}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}
