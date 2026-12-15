import { FieldControl } from "@/components/app/field-control"
import type { AppConfig, AppField, FieldValue, LayoutRule } from "@/lib/api"
import { isPartEnabled, partsFor, visibleFields } from "@/lib/conditions"
import { cn } from "@/lib/utils"

interface FieldLayoutProps {
  config: AppConfig
  values: Record<string, FieldValue>
  errors?: Record<string, string>
  conditions?: LayoutRule[]
  onChange: (key: string, value: FieldValue) => void
  onRestoreDefault: (key: string, value: FieldValue) => void
  className?: string
}

function arrange(fields: AppField[], rows: string[][]) {
  const byKey = new Map(fields.map((field) => [field.key, field]))
  const used = new Set<string>()
  const result: AppField[][] = []

  for (const row of rows) {
    const items: AppField[] = []
    for (const key of row) {
      const field = byKey.get(key)
      if (!field || used.has(key)) continue
      items.push(field)
      used.add(key)
    }
    if (items.length) result.push(items)
  }

  for (const field of fields) {
    if (!used.has(field.key)) result.push([field])
  }
  return result
}

export function FieldLayout({
  config,
  values,
  errors,
  conditions,
  onChange,
  onRestoreDefault,
  className,
}: FieldLayoutProps) {
  const rules = conditions ?? config.rules ?? config.conditions ?? []
  const fields = visibleFields(config.fields, values, rules)
  const rows = arrange(fields, config.layout?.rows ?? [])

  return (
    <div className={cn("space-y-3", className)}>
      {rows.map((row, rowIndex) => (
        <div
          key={row.map((field) => field.key).join("|")}
          className={cn(
            "grid items-start gap-3",
            row.length > 1 && "sm:grid-cols-2",
            rowIndex < rows.length - 1 && "border-b border-border/60 pb-3",
          )}
        >
          {row.map((field) => (
            <FieldControl
              key={field.key}
              field={field}
              value={values[field.key]}
              error={errors?.[field.key]}
              parts={partsFor(field, values, rules)}
              disabled={!isPartEnabled(field, "control", values, rules)}
              onChange={(value) => onChange(field.key, value)}
              onRestoreDefault={(value) => onRestoreDefault(field.key, value)}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
