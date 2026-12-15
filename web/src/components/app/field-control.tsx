import { CircleAlert, Dices, RotateCcw } from "lucide-react"
import type { ReactNode } from "react"

import { TreeSelect } from "@/components/app/tree-select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import type { AppField, ComponentPart, FieldValue } from "@/lib/api"
import { locale, t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const MAX_TEXT = 4000

function isSeedField(field: AppField) {
  return (field.type === "int" || field.type === "seed") && /seed|种子/i.test(`${field.key} ${field.label}`)
}

function defaultValue(field: AppField): FieldValue {
  return field.default ?? (field.type === "bool" ? false : "")
}

function isAtDefault(field: AppField, value: FieldValue | undefined) {
  const fallback = defaultValue(field)
  if (field.type === "bool") return Boolean(value) === Boolean(fallback)
  if (field.type === "int" || field.type === "float" || field.type === "seed") {
    const left = String(value ?? "").trim()
    const right = String(fallback ?? "").trim()
    if (!left || !right) return left === right
    const a = Number(left)
    const b = Number(right)
    if (Number.isFinite(a) && Number.isFinite(b)) return a === b
  }
  return String(value ?? "") === String(fallback ?? "")
}

interface FieldControlProps {
  field: AppField
  value: FieldValue | undefined
  error?: string
  parts?: Partial<Record<ComponentPart, boolean>>
  disabled?: boolean
  onChange: (value: FieldValue) => void
  onRestoreDefault: (value: FieldValue) => void
}

export function FieldControl({
  field,
  value,
  error,
  parts,
  disabled,
  onChange,
  onRestoreDefault,
}: FieldControlProps) {
  const id = `field-${field.key}`
  const show = (part: ComponentPart) => parts?.[part] !== false
  if (!show("field")) return null
  const seed = isSeedField(field)
  const text = String(value ?? "")
  const atDefault = isAtDefault(field, value)

  let control: ReactNode

  if (field.type === "textarea") {
    const length = text.length
    control = (
      <div className="space-y-1.5">
        <Textarea
          id={id}
          value={text}
          rows={field.rows ?? 4}
          maxLength={MAX_TEXT}
          disabled={disabled}
          placeholder={field.help ? "" : t(`输入${field.label}`, `Enter ${field.label}`)}
          aria-invalid={Boolean(error)}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            "min-h-24 resize-y [field-sizing:fixed] border-border bg-background px-3 py-2.5 text-[13px] leading-relaxed placeholder:text-muted-foreground/50 focus-visible:border-ring focus-visible:ring-ring/30",
            error && "border-destructive focus-visible:ring-destructive/20",
          )}
        />
        <div className="flex justify-end">
          <span
            className={cn(
              "text-[11px] tabular-nums text-muted-foreground/50",
              length > 3800 && "text-amber-400",
            )}
          >
            {length.toLocaleString(locale)}/{MAX_TEXT.toLocaleString(locale)}
          </span>
        </div>
      </div>
    )
  } else if (field.type === "select" && field.tree) {
    control = (
      <TreeSelect
        field={field}
        value={text}
        error={Boolean(error)}
        parts={parts}
        disabled={disabled}
        onChange={(next) => onChange(next)}
      />
    )
  } else if (field.type === "select") {
    control = (
      <Select
        value={text || undefined}
        disabled={disabled}
        onValueChange={(next) => onChange(next)}
      >
        <SelectTrigger
          id={id}
          aria-invalid={Boolean(error)}
          className={cn(
            "h-10 w-full border-white/10 bg-black/20 text-[13px] shadow-inner focus-visible:border-primary/50 focus-visible:ring-primary/15",
            error && "border-destructive/60",
          )}
        >
          <SelectValue placeholder={t("请选择…", "Select…")} />
        </SelectTrigger>
        <SelectContent className="max-h-72">
          {(field.options ?? []).map((option, index) => {
            const value = typeof option === "string" ? option : option.value
            const label = typeof option === "string" ? option : option.label
            return (
              <SelectItem key={`${value}-${index}`} value={value} className="text-[13px]">
                {label}
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
    )
  } else if (field.type === "bool") {
    const checked = Boolean(value)
    control = (
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "flex h-10 w-full items-center justify-between rounded-lg border px-3 text-[13px] transition-colors",
          checked
            ? "border-primary/40 bg-primary/10 text-foreground"
            : "border-white/10 bg-black/20 text-muted-foreground",
        )}
      >
        <span>{checked ? t("已开启", "On") : t("已关闭", "Off")}</span>
        <span
          className={cn(
            "relative h-5 w-9 rounded-full transition-colors",
            checked ? "bg-primary" : "bg-white/15",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform",
              checked && "translate-x-4",
            )}
          />
        </span>
      </button>
    )
  } else if (field.type === "int" || field.type === "float" || field.type === "seed") {
    control = (
      <div className="flex gap-2">
        <Input
          id={id}
          type="number"
          inputMode={field.type === "float" ? "decimal" : "numeric"}
          value={text}
          disabled={disabled}
          step={field.step ?? (field.type === "float" ? "any" : 1)}
          min={field.min}
          max={field.max}
          aria-invalid={Boolean(error)}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            "h-10 flex-1 border-white/10 bg-black/20 text-[13px] tabular-nums shadow-inner focus-visible:border-primary/50 focus-visible:ring-primary/15",
            error && "border-destructive/60",
          )}
        />
        {seed && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            title={t("每次随机（-1）", "Randomize each time (-1)")}
            aria-label={t("每次随机", "Randomize each time")}
            disabled={disabled}
            onClick={() => onChange("-1")}
            className={cn(
              "size-10 border-white/10 bg-white/[0.03]",
              text === "-1" && "border-primary/40 text-primary",
            )}
          >
            <Dices className="size-4" />
          </Button>
        )}
      </div>
    )
  } else {
    control = (
      <Input
        id={id}
        value={text}
        disabled={disabled}
        maxLength={MAX_TEXT}
        placeholder={t(`输入${field.label}`, `Enter ${field.label}`)}
        aria-invalid={Boolean(error)}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          "h-10 border-white/10 bg-black/20 text-[13px] shadow-inner focus-visible:border-primary/50 focus-visible:ring-primary/15",
          error && "border-destructive/60",
        )}
      />
    )
  }

  return (
    <div className="space-y-2">
      {show("label") && (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-1.5">
          {!atDefault && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title={t("还原默认值", "Reset to default")}
              aria-label={t(`还原「${field.label}」的默认值`, `Reset ${field.label} to default`)}
              onClick={() => onRestoreDefault(defaultValue(field))}
              className="size-5 shrink-0 rounded-sm text-muted-foreground/60 hover:bg-muted hover:text-foreground"
            >
              <RotateCcw className="size-3.5" />
            </Button>
          )}
          <Label
            htmlFor={id}
            className="truncate text-[13px] font-medium text-foreground/90"
          >
            {field.label}
            {field.required && (
              <span className="ml-1 text-primary/80">*</span>
            )}
          </Label>
        </div>
        {seed && (
          <span className="text-[11px] text-muted-foreground/60">
            {text === "-1" || text === ""
              ? t("每次随机", "Random every time")
              : t("-1 或留空 = 随机", "Use -1 or leave blank to randomize")}
          </span>
        )}
      </div>
      )}
      {show("control") && control}
      {error ? (
        <p className="flex items-center gap-1.5 text-xs text-destructive">
          <CircleAlert className="size-3.5 shrink-0" />
          {error}
        </p>
      ) : field.help && show("help") ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {field.help}
        </p>
      ) : null}
    </div>
  )
}
