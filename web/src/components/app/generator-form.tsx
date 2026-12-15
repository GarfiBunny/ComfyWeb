import { useMemo, useRef, useState } from "react"
import {
  Download,
  Loader2,
  LockKeyhole,
  Redo2,
  RotateCcw,
  Save,
  Share2,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { FieldLayout } from "@/components/app/field-layout"
import { ShareDialog } from "@/components/app/share-dialog"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { AppConfig, FieldValue } from "@/lib/api"
import type { ComfyStatus } from "@/lib/comfy-health"
import { visibleFields } from "@/lib/conditions"
import { t } from "@/lib/i18n"
import {
  downloadPresets,
  parsePresetFile,
  type Preset,
} from "@/lib/presets"

interface GeneratorFormProps {
  config: AppConfig
  values: Record<string, FieldValue>
  errors: Record<string, string>
  active: boolean
  submitting: boolean
  status: ComfyStatus
  canUndo: boolean
  canRedo: boolean
  presets: Preset[]
  onChange: (key: string, value: FieldValue) => void
  onRestoreDefault: (key: string, value: FieldValue) => void
  onApplyPreset: (values: Record<string, FieldValue>) => void
  onSavePreset: (name: string) => void
  onImportPresets: (presets: Preset[]) => void
  onImportShare: (values: Record<string, FieldValue>) => void
  onDeletePreset: (id: string) => void
  onUndo: () => void
  onRedo: () => void
  onReset: () => void
  onSubmit: () => void
  onClose?: () => void
}

export function GeneratorForm({
  config,
  values,
  errors,
  active,
  submitting,
  status,
  canUndo,
  canRedo,
  presets,
  onChange,
  onRestoreDefault,
  onApplyPreset,
  onSavePreset,
  onImportPresets,
  onImportShare,
  onDeletePreset,
  onUndo,
  onRedo,
  onReset,
  onSubmit,
  onClose,
}: GeneratorFormProps) {
  const busy = active || submitting
  const rules = useMemo(
    () => config.rules ?? config.conditions ?? [],
    [config.rules, config.conditions],
  )
  const fields = useMemo(
    () => visibleFields(config.fields, values, rules),
    [config.fields, values, rules],
  )
  const fileRef = useRef<HTMLInputElement>(null)
  const [selectedPreset, setSelectedPreset] = useState("")
  const [saveOpen, setSaveOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [presetName, setPresetName] = useState("")

  const applyPreset = (id: string) => {
    const preset = presets.find((item) => item.id === id)
    if (!preset) return
    setSelectedPreset(id)
    onApplyPreset(preset.values)
  }

  const change = (key: string, value: FieldValue) => {
    setSelectedPreset("")
    onChange(key, value)
  }

  const undo = () => {
    setSelectedPreset("")
    onUndo()
  }

  const redo = () => {
    setSelectedPreset("")
    onRedo()
  }

  const reset = () => {
    setSelectedPreset("")
    onReset()
  }

  const importFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const imported = parsePresetFile(config, await file.text())
      onImportPresets(imported)
      setSelectedPreset("")
    } catch (error) {
      toast.error(
        error instanceof SyntaxError
          ? t("预设文件不是有效的 JSON。", "The preset file is not valid JSON.")
          : error instanceof Error
            ? error.message
            : t("预设导入失败。", "Could not import presets."),
      )
    }
  }

  const savePreset = () => {
    const name = presetName.trim()
    if (!name) return
    onSavePreset(name)
    setSaveOpen(false)
    setPresetName("")
  }

  return (
    <>
      <Card className="flex flex-col gap-0 overflow-hidden rounded-lg border-border bg-card py-0 shadow-none">
      <CardHeader className="border-b border-border px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-1.5">
            <CardTitle className="text-[15px] font-semibold tracking-tight">
              {t("生成设置", "Generation settings")}
            </CardTitle>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={undo}
              disabled={!canUndo}
              title={t("撤销 (Ctrl+Z)", "Undo (Ctrl+Z)")}
              aria-label={t("撤销", "Undo")}
              className="h-7 w-auto gap-1 px-2 text-[11px] font-normal text-muted-foreground hover:text-foreground"
            >
              <Undo2 className="size-3.5" />
              <span className="hidden @sm/card-header:inline">{t("撤销", "Undo")}</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={redo}
              disabled={!canRedo}
              title={t("重做 (Ctrl+Shift+Z)", "Redo (Ctrl+Shift+Z)")}
              aria-label={t("重做", "Redo")}
              className="h-7 w-auto gap-1 px-2 text-[11px] font-normal text-muted-foreground hover:text-foreground"
            >
              <Redo2 className="size-3.5" />
              <span className="hidden @sm/card-header:inline">{t("重做", "Redo")}</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={reset}
              disabled={busy}
              title={t("恢复所有默认参数", "Restore all defaults")}
              aria-label={t("恢复默认参数", "Restore defaults")}
              className="h-7 w-auto gap-1 px-2 text-[11px] font-normal text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="size-3.5" />
              <span className="hidden @sm/card-header:inline">{t("重置", "Reset")}</span>
            </Button>
            {onClose && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onClose}
                title={t("关闭生成设置", "Close generation settings")}
                aria-label={t("关闭生成设置", "Close generation settings")}
                className="h-7 px-2 text-muted-foreground hover:text-foreground lg:hidden"
              >
                <X className="size-3.5" />
              </Button>
            )}
          </div>
        </div>
        <Button
          type="submit"
          form="generator-form"
          disabled={!status.ready || busy || fields.length === 0}
          className="mt-3 hidden h-11 w-full gap-2 text-[13px] font-semibold tracking-wide lg:inline-flex"
        >
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {submitting ? t("提交中…", "Submitting…") : t("正在生成…", "Generating…")}
            </>
          ) : (
            <>
              <Sparkles className="size-4" />
              {status.ready ? t("开始生成", "Generate") : status.label}
            </>
          )}
        </Button>
      </CardHeader>

      <div className="flex min-h-0 flex-1 flex-col">
        <CardContent className="min-h-0 flex-1 px-5 py-5 [scrollbar-width:thin]">
          {fields.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-1.5">
              <Select
                value={selectedPreset}
                onValueChange={applyPreset}
                disabled={presets.length === 0 || busy}
              >
                <SelectTrigger className="h-8 min-w-[7.5rem] flex-1 px-2.5 text-xs">
                  <SelectValue
                    placeholder={presets.length ? t("选择预设", "Select preset") : t("暂无预设", "No presets")}
                  />
                </SelectTrigger>
                <SelectContent>
                  {presets.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPresetName("")
                  setSaveOpen(true)
                }}
                disabled={busy}
                title={t("保存当前参数为预设", "Save settings as a preset")}
                className="h-8 gap-1 px-2.5 text-[11px]"
              >
                <Save className="size-3.5" />
                {t("保存", "Save")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                title={t("导入预设", "Import presets")}
                aria-label={t("导入预设", "Import presets")}
                className="size-8"
              >
                <Upload className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => downloadPresets(config, presets)}
                disabled={presets.length === 0}
                title={t("导出预设", "Export presets")}
                aria-label={t("导出预设", "Export presets")}
                className="size-8"
              >
                <Download className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setShareOpen(true)}
                disabled={busy}
                title={t("分享当前参数", "Share settings")}
                aria-label={t("分享当前参数", "Share settings")}
                className="size-8"
              >
                <Share2 className="size-3.5" />
              </Button>
              {selectedPreset && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    if (window.confirm(t("删除这个预设？", "Delete this preset?"))) {
                      onDeletePreset(selectedPreset)
                      setSelectedPreset("")
                    }
                  }}
                  title={t("删除预设", "Delete preset")}
                  aria-label={t("删除预设", "Delete preset")}
                  className="size-8 text-muted-foreground"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(event) => {
                  void importFile(event.target.files?.[0])
                  event.target.value = ""
                }}
              />
            </div>
          )}
          {fields.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              {t("这个工作流还没有配置可填写的字段。", "This workflow has no input fields.")}
            </p>
          ) : (
            <form
              id="generator-form"
              onSubmit={(event) => {
                event.preventDefault()
                onSubmit()
              }}
              onKeyDown={(event) => {
                if (
                  (event.metaKey || event.ctrlKey) &&
                  event.key === "Enter"
                ) {
                  event.preventDefault()
                  onSubmit()
                }
              }}
            >
              <FieldLayout
                config={config}
                values={values}
                errors={errors}
                conditions={rules}
                onChange={change}
                onRestoreDefault={onRestoreDefault}
              />
            </form>
          )}
        </CardContent>

        <div className="hidden min-h-8 shrink-0 items-center justify-center border-t border-border px-2 py-1 text-center lg:flex">
          <span className="text-[10px] tracking-wide text-muted-foreground/60">
            {t("参数较多时可拖动输入框右下角调整高度", "Drag the lower-right corner to resize a text box.")}
          </span>
        </div>
      </div>

      <CardFooter className="shrink-0 flex-col gap-3 border-t border-border bg-card px-5 py-4">
        <Button
          type="submit"
          form="generator-form"
          disabled={!status.ready || busy || fields.length === 0}
          className="hidden h-11 w-full gap-2 text-[13px] font-semibold tracking-wide lg:inline-flex"
        >
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {submitting ? t("提交中…", "Submitting…") : t("正在生成…", "Generating…")}
            </>
          ) : (
            <>
              <Sparkles className="size-4" />
              {status.ready ? t("开始生成", "Generate") : status.label}
            </>
          )}
        </Button>
        <div className="flex w-full items-center justify-between gap-2 text-[11px] text-muted-foreground/70">
          <span className="flex items-center gap-1.5">
            <LockKeyhole className="size-3" />
            {t("作品仅自己可见", "Only you can see your images")}
          </span>
          <span className="hidden items-center gap-1 sm:flex">
            <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground">
              Ctrl
            </kbd>
            <span>+</span>
            <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground">
              Enter
            </kbd>
          </span>
        </div>
      </CardFooter>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("保存预设", "Save preset")}</DialogTitle>
            <DialogDescription>
              {t(
                "保存当前参数到本机浏览器，之后可随时套用、导出或导入。",
                "Save these settings in this browser. You can apply, export, or import presets at any time.",
              )}
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            aria-label={t("预设名称", "Preset name")}
            value={presetName}
            maxLength={40}
            placeholder={t("预设名称，例如：夜景人像", "Preset name, e.g. Night portrait")}
            onChange={(event) => setPresetName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                savePreset()
              }
            }}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSaveOpen(false)}
            >
              {t("取消", "Cancel")}
            </Button>
            <Button type="button" onClick={savePreset} disabled={!presetName.trim()}>
              {t("保存", "Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </Card>
      <ShareDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        config={config}
        values={values}
        onImport={(next) => {
          setSelectedPreset("")
          onImportShare(next)
        }}
      />
    </>
  )
}
