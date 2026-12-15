import { useEffect, useMemo, useState } from "react"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import type { AppField, ComponentPart, TreeNode } from "@/lib/api"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

interface TreeSelectProps {
  field: AppField
  value: string
  error?: boolean
  parts?: Partial<Record<ComponentPart, boolean>>
  disabled?: boolean
  onChange: (value: string) => void
}

function findPath(nodes: TreeNode[], target: string): TreeNode[] | null {
  for (const node of nodes) {
    if (node.value === target) return [node]
    if (node.children) {
      const nested = findPath(node.children, target)
      if (nested) return [node, ...nested]
    }
  }
  return null
}

function firstLeaf(nodes: TreeNode[]): TreeNode[] {
  const first = nodes[0]
  if (!first) return []
  if (first.children?.length) return [first, ...firstLeaf(first.children)]
  return [first]
}

function pathForValue(root: TreeNode, value: string): TreeNode[] {
  return findPath(root.children ?? [], value) ?? firstLeaf(root.children ?? [])
}

export function TreeSelect({
  field,
  value,
  error,
  parts,
  disabled,
  onChange,
}: TreeSelectProps) {
  const show = (part: ComponentPart) => parts?.[part] !== false
  const root = field.tree
  const initial = useMemo(
    () => (root ? pathForValue(root, value) : []),
    // The path is local state; only seed it when the field changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [field.key],
  )
  const [path, setPath] = useState<TreeNode[]>(initial)

  useEffect(() => {
    if (!root) return
    const current = path[path.length - 1]?.value
    if (current !== value && value) setPath(pathForValue(root, value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, root])

  if (!root) return null

  const levels: TreeNode[][] = [root.children ?? []]
  for (const node of path) {
    if (node.children?.length) levels.push(node.children)
  }
  const leaf = [...path].reverse().find((node) => node.value)
  const positiveLabel = field.positive_label || t("正面提示词", "Positive prompt")
  const negativeLabel = field.negative_label || t("负面提示词", "Negative prompt")
  const showPositive =
    show("preview.positive") &&
    (show("preview.positive.label") || show("preview.positive.input"))
  const showNegative =
    show("preview.negative") &&
    (show("preview.negative.label") || show("preview.negative.input"))
  const showPreview = show("preview") && (showPositive || showNegative)

  const choose = (level: number, next: TreeNode) => {
    if (next.children?.length) {
      const branch = [...path.slice(0, level), next]
      const picked = [...branch, ...firstLeaf(next.children)]
      setPath(picked)
      const selected = [...picked].reverse().find((node) => node.value)
      if (selected?.value) onChange(selected.value)
      return
    }
    const picked = [...path.slice(0, level), next]
    setPath(picked)
    if (next.value) onChange(next.value)
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {levels.map((nodes, level) => {
          const selected = path[level]
          const levelLabel = t(`第 ${level + 1} 级`, `Level ${level + 1}`)
          return (
            <div key={level} className="grid gap-1.5">
              <span className="text-[11px] text-muted-foreground">
                {levelLabel}
              </span>
              <Select
                value={selected?.label}
                disabled={disabled}
                onValueChange={(label) => {
                  const next = nodes.find((node) => node.label === label)
                  if (next) choose(level, next)
                }}
              >
                <SelectTrigger
                  aria-label={`${field.label} · ${levelLabel}`}
                  aria-invalid={error}
                  className={cn(
                    "h-9 w-full border-border bg-background text-[13px]",
                    error && "border-destructive",
                  )}
                >
                  <SelectValue placeholder={t("请选择…", "Select…")} />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {nodes.map((node, index) => (
                    <SelectItem
                      key={`${node.label}-${index}`}
                      value={node.label}
                      className="text-[13px]"
                    >
                      {node.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )
        })}
      </div>

      {leaf && showPreview ? (
        <div className="grid gap-2 rounded-md border border-border bg-muted/30 p-3">
          {showPositive && (
            <div className="grid gap-1.5">
              {show("preview.positive.label") && (
                <span className="text-[11px] text-muted-foreground">{positiveLabel}</span>
              )}
              {show("preview.positive.input") && (
                <Textarea
                  readOnly
                  rows={3}
                  aria-label={positiveLabel}
                  value={leaf.positive ?? ""}
                  placeholder={t("（空）", "(empty)")}
                  style={{ fieldSizing: "fixed" }}
                  className="[field-sizing:fixed] min-h-14 resize-y border-border bg-background px-2.5 py-2 font-mono text-[11px] leading-relaxed"
                />
              )}
            </div>
          )}
          {showNegative && (
            <div className="grid gap-1.5">
              {show("preview.negative.label") && (
                <span className="text-[11px] text-muted-foreground">{negativeLabel}</span>
              )}
              {show("preview.negative.input") && (
                <Textarea
                  readOnly
                  rows={3}
                  aria-label={negativeLabel}
                  value={leaf.negative ?? ""}
                  placeholder={t("（空）", "(empty)")}
                  style={{ fieldSizing: "fixed" }}
                  className="[field-sizing:fixed] min-h-14 resize-y border-border bg-background px-2.5 py-2 font-mono text-[11px] leading-relaxed"
                />
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
