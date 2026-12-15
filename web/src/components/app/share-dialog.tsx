import { useEffect, useRef, useState } from "react"
import { Check, ClipboardPaste, Copy, Loader2, Share2 } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import type { AppConfig, FieldValue } from "@/lib/api"
import { locale, t } from "@/lib/i18n"
import { presetValues } from "@/lib/presets"
import { decodeShare, encodeShare, ShareError } from "@/lib/share"

interface ShareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  config: AppConfig
  values: Record<string, FieldValue>
  onImport: (values: Record<string, FieldValue>) => void
}

export function ShareDialog({
  open,
  onOpenChange,
  config,
  values,
  onImport,
}: ShareDialogProps) {
  const [code, setCode] = useState("")
  const [codeError, setCodeError] = useState<ShareError | null>(null)
  const [generating, setGenerating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [incoming, setIncoming] = useState("")
  const [importError, setImportError] = useState<ShareError | null>(null)
  const [importing, setImporting] = useState(false)
  const codeRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setGenerating(true)
    setCode("")
    setCodeError(null)
    setCopied(false)
    setIncoming("")
    setImportError(null)
    encodeShare(config.id, values)
      .then((next) => {
        if (!cancelled) setCode(next)
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setCodeError(
            error instanceof ShareError
              ? error
              : new ShareError("生成分享码失败。", "Could not create a share code."),
          )
        }
      })
      .finally(() => {
        if (!cancelled) setGenerating(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, config.id, values])

  const copy = async () => {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
    } catch {
      const area = codeRef.current
      if (!area) {
        toast.error(t("复制失败，请手动选择分享码复制。", "Could not copy the code. Select it and copy it manually."))
        return
      }
      area.select()
      let copiedByFallback = false
      try {
        copiedByFallback = document.execCommand("copy")
      } catch {
        copiedByFallback = false
      }
      if (!copiedByFallback) {
        toast.error(t("复制失败，请手动选择分享码复制。", "Could not copy the code. Select it and copy it manually."))
        return
      }
    }
    setCopied(true)
    toast.success(t("分享码已复制", "Share code copied"))
    window.setTimeout(() => setCopied(false), 1600)
  }

  const runImport = async () => {
    const text = incoming.trim()
    if (!text) {
      setImportError(new ShareError("请先粘贴分享码。", "Paste a share code first."))
      return
    }
    setImporting(true)
    setImportError(null)
    try {
      const imported = await decodeShare(text, config.id)
      onImport(presetValues(config, imported))
      toast.success(t("参数已还原", "Settings restored"))
      onOpenChange(false)
    } catch (error) {
      setImportError(
        error instanceof ShareError
          ? error
          : new ShareError("分享码无法还原。", "Could not restore settings from this code."),
      )
    } finally {
      setImporting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Share2 className="size-4" />
            {t("分享当前参数", "Share settings")}
          </DialogTitle>
          <DialogDescription>
            {t(
              "分享码包含当前全部参数，压缩后可直接发给别人。对方粘贴后即可还原。",
              "Share this code with someone using the same workflow. They can paste it here to apply your settings.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium">{t("分享码", "Share code")}</p>
            {code && (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {code.length.toLocaleString(locale)} {t("字符", "characters")}
              </span>
            )}
          </div>
          <Textarea
            ref={codeRef}
            aria-label={t("分享码", "Share code")}
            readOnly
            value={generating ? t("正在压缩…", "Compressing…") : code}
            placeholder={codeError?.localizedMessage || t("正在生成分享码…", "Creating share code…")}
            style={{ fieldSizing: "fixed" }}
            className="h-24 resize-none overflow-y-auto font-mono text-[11px] leading-relaxed"
            onFocus={(event) => event.currentTarget.select()}
          />
          {codeError && (
            <p className="text-xs text-destructive">{codeError.localizedMessage}</p>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void copy()}
            disabled={!code || generating}
            className="justify-self-start"
          >
            {copied ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5" />
            )}
            {copied ? t("已复制", "Copied") : t("复制分享码", "Copy share code")}
          </Button>
        </div>

        <div className="border-t border-border pt-4">
          <div className="grid gap-2">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              <ClipboardPaste className="size-3.5" />
              {t("导入分享码", "Import share code")}
            </p>
            <Textarea
              aria-label={t("导入分享码", "Import share code")}
              value={incoming}
              onChange={(event) => {
                setIncoming(event.target.value)
                setImportError(null)
              }}
              placeholder={t("粘贴对方发来的分享码…", "Paste a share code…")}
              style={{ fieldSizing: "fixed" }}
              className="h-24 resize-none overflow-y-auto font-mono text-[11px] leading-relaxed"
            />
            {importError && (
              <p className="text-xs text-destructive">{importError.localizedMessage}</p>
            )}
            <p className="text-[11px] text-muted-foreground">
              {t(
                "分享码只在当前工作流内有效。还原后可用撤销恢复原参数。",
                "Codes only work in the same workflow. Use Undo to restore your previous settings.",
              )}
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            {t("关闭", "Close")}
          </Button>
          <Button
            type="button"
            onClick={() => void runImport()}
            disabled={importing || !incoming.trim()}
          >
            {importing && <Loader2 className="size-4 animate-spin" />}
            {t("解压并还原", "Restore settings")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
