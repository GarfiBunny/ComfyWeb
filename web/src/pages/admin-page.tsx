import { useCallback, useEffect, useRef, useState } from "react"
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react"
import { toast } from "sonner"

import { BrandIcon } from "@/components/app/brand-icon"
import { ComfyWarning } from "@/components/app/comfy-status"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import {
  adminAddWorkflow,
  adminDeleteWorkflow,
  adminGetSite,
  adminListWorkflows,
  adminReplaceWorkflow,
  adminSession,
  adminUpdateSite,
  adminUpdateWorkflow,
  ApiError,
  type AdminWorkflow,
  type SiteSettings,
} from "@/lib/api"
import { useComfyHealth } from "@/lib/comfy-health"
import { t } from "@/lib/i18n"
import { localizeSite, localizeWorkflow } from "@/lib/messages"
import { RouterLink } from "@/lib/router"
import { readCachedSite } from "@/lib/site-cache"

export function AdminPage() {
  const [workflows, setWorkflows] = useState<AdminWorkflow[] | null>(null)
  const [state, setState] = useState<"loading" | "ok" | "denied">("loading")
  const [uploadOpen, setUploadOpen] = useState(false)
  const [updating, setUpdating] = useState<AdminWorkflow | null>(null)
  const [pendingDelete, setPendingDelete] = useState<AdminWorkflow | null>(null)
  const [editing, setEditing] = useState<AdminWorkflow | null>(null)
  const [busyId, setBusyId] = useState("")
  const { status } = useComfyHealth()
  const token = window.location.pathname.split("/")[2] ?? ""

  const refresh = useCallback(async () => {
    const result = await adminListWorkflows()
    setWorkflows(result.workflows)
  }, [])

  const pageTitle = t("工作流管理", "Manage workflows")
  useEffect(() => {
    const brand = readCachedSite()?.brand
    document.title = brand ? `${pageTitle} · ${brand}` : pageTitle
  }, [pageTitle])

  useEffect(() => {
    let cancelled = false
    adminSession()
      .then(() => {
        if (cancelled) return
        setState("ok")
        return refresh()
      })
      .catch((error) => {
        if (cancelled) return
        setState(error instanceof ApiError && error.status === 404 ? "denied" : "ok")
        if (!(error instanceof ApiError && error.status === 404)) {
          toast.error(error instanceof Error ? error.message : t("无法加载管理页。", "Could not load the admin page."))
        }
      })
    return () => {
      cancelled = true
    }
  }, [refresh])

  const toggle = async (workflow: AdminWorkflow) => {
    setBusyId(workflow.id)
    try {
      await adminUpdateWorkflow(workflow.id, { enabled: !workflow.enabled })
      await refresh()
      toast.success(workflow.enabled ? t("已停用", "Disabled") : t("已启用", "Enabled"), {
        description: workflow.title,
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("操作失败。", "Action failed."))
    } finally {
      setBusyId("")
    }
  }

  const remove = async () => {
    if (!pendingDelete) return
    setBusyId(pendingDelete.id)
    try {
      await adminDeleteWorkflow(pendingDelete.id)
      setPendingDelete(null)
      await refresh()
      toast.success(t("已删除工作流", "Workflow deleted"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("删除失败。", "Could not delete this workflow."))
    } finally {
      setBusyId("")
    }
  }

  const copyLink = async (workflow: AdminWorkflow) => {
    const url = `${window.location.origin}/w/${encodeURIComponent(workflow.id)}`
    try {
      await navigator.clipboard.writeText(url)
      toast.success(t("已复制用户链接", "Workflow link copied"), { description: url })
    } catch {
      toast.error(t("浏览器不允许复制，请手动复制。", "Clipboard access was blocked. Copy the link below."), { description: url })
    }
  }

  if (state === "denied") {
    return (
      <div className="grid min-h-dvh place-items-center px-6">
        <div className="max-w-sm text-center">
          <div className="mx-auto grid size-12 place-items-center rounded-xl border border-white/10 bg-white/[0.03]">
            <ShieldCheck className="size-5 text-muted-foreground" />
          </div>
          <h1 className="mt-5 text-lg font-semibold">{t("管理入口不存在", "Admin page not found")}</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {t("这个地址无效或已经更换。请使用服务器启动时输出的管理链接。", "This URL is invalid or has changed. Use the admin link printed in the server console at startup.")}
          </p>
          <RouterLink to="/" className="mt-6 inline-block text-sm text-primary">
            {t("返回作品空间", "Back to gallery")}
          </RouterLink>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-background/65 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-5 md:px-8">
          <RouterLink
            to="/"
            className="inline-flex shrink-0 flex-wrap items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span className="sr-only sm:not-sr-only">{t("作品空间", "Gallery")}</span>
          </RouterLink>
          <BrandIcon />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold tracking-tight">{pageTitle}</p>
            <p className="hidden truncate text-[11px] text-muted-foreground sm:block">
              {t("管理用户可用的工作流", "Choose which workflows visitors can use")}
            </p>
          </div>
          <Button
            type="button"
            className="ml-auto"
            onClick={() => setUploadOpen(true)}
          >
            <Plus className="size-4" />
            <span className="sm:hidden">{t("添加", "Add")}</span>
            <span className="hidden sm:inline">{t("添加工作流", "Add workflow")}</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-5 py-9 md:px-8 md:py-12">
        <SiteSettingsCard />

        <ComfyWarning status={status} admin className="mt-4" />

        <div className="mb-6 mt-10 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{t("已发布的工作流", "Published workflows")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("用户页只会显示已启用的工作流。删除后无法恢复。", "Only enabled workflows appear in the gallery. Deleting a workflow is permanent.")}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => {
              void navigator.clipboard
                .writeText(window.location.href)
                .then(() => toast.success(t("已复制管理链接", "Admin link copied")))
                .catch(() => toast.error(t("复制失败，请手动复制地址栏。", "Copy failed. Copy the URL from the address bar.")))
            }}
          >
            <Copy className="size-3.5" />
            {t("复制管理链接", "Copy admin link")}
          </Button>
        </div>

        {workflows === null ? (
          <div className="space-y-3">
            {[0, 1].map((index) => (
              <Skeleton
                key={index}
                className="h-[92px] rounded-2xl bg-white/[0.03]"
              />
            ))}
          </div>
        ) : workflows.length === 0 ? (
          <div className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-white/[0.015] px-8 text-center">
            <Upload className="size-6 text-muted-foreground/60" />
            <p className="mt-4 text-sm font-medium">{t("还没有添加工作流", "No workflows yet")}</p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
              {t("在 ComfyUI 的 AppMode 中选好公开参数，使用 Workflow → Export 导出普通工作流 JSON，再上传到这里。", "Choose the inputs to share in ComfyUI AppMode. Use Workflow → Export to save the regular workflow JSON, then upload it here.")}
            </p>
            <Button
              type="button"
              variant="secondary"
              className="mt-5"
              onClick={() => setUploadOpen(true)}
            >
              {t("添加第一个工作流", "Add your first workflow")}
            </Button>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-card shadow-xl shadow-black/20">
            {workflows.map((workflow) => (
              <div
                key={workflow.id}
                className="flex flex-col gap-4 border-b border-white/[0.06] p-5 last:border-0 sm:flex-row sm:items-center"
              >
                <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.04]">
                  <span className="text-sm font-semibold text-primary">
                    {workflow.title.slice(0, 1)}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium">
                      {workflow.title}
                    </p>
                    <Badge
                      variant="outline"
                      className={
                        workflow.enabled
                          ? "border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-300"
                          : "border-white/10 bg-white/[0.03] text-muted-foreground"
                      }
                    >
                      {workflow.enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}
                    </Badge>
                  </div>
                  <p className="mt-1 truncate text-xs text-muted-foreground">
                    {t(
                      `${workflow.field_count} 个参数 · ${workflow.node_count} 个节点`,
                      `${workflow.field_count} ${workflow.field_count === 1 ? "field" : "fields"} · ${workflow.node_count} ${workflow.node_count === 1 ? "node" : "nodes"}`,
                    )} · {workflow.id}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void copyLink(workflow)}
                  >
                    <Copy className="size-3.5" />
                    <span className="sr-only lg:not-sr-only">{t("链接", "Copy link")}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => window.open(`/w/${workflow.id}`, "_blank")}
                  >
                    <Eye className="size-3.5" />
                    <span className="sr-only lg:not-sr-only">{t("预览", "Preview")}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setUpdating(workflow)}
                  >
                    <RefreshCw className="size-3.5" />
                    <span className="sr-only lg:not-sr-only">{t("更新", "Update")}</span>
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <RouterLink to={`/admin/${encodeURIComponent(token)}/design/${encodeURIComponent(workflow.id)}`}>
                      <SlidersHorizontal className="size-3.5" />
                      <span className="sr-only lg:not-sr-only">{t("布局", "Layout")}</span>
                    </RouterLink>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditing(workflow)}
                  >
                    <Pencil className="size-3.5" />
                    <span className="sr-only lg:not-sr-only">{t("编辑", "Edit")}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busyId === workflow.id}
                    onClick={() => void toggle(workflow)}
                  >
                    {workflow.enabled ? (
                      <EyeOff className="size-3.5" />
                    ) : (
                      <Check className="size-3.5" />
                    )}
                    <span className="sr-only lg:not-sr-only">
                      {workflow.enabled ? t("停用", "Disable") : t("启用", "Enable")}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={busyId === workflow.id}
                    onClick={() => setPendingDelete(workflow)}
                    aria-label={t("删除", "Delete")}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <UploadDialog
        open={uploadOpen || Boolean(updating)}
        target={updating}
        onOpenChange={(open) => {
          if (!open) {
            setUploadOpen(false)
            setUpdating(null)
          } else {
            setUploadOpen(true)
          }
        }}
        onSaved={() => {
          setUploadOpen(false)
          setUpdating(null)
          void refresh()
        }}
      />

      <EditDialog
        workflow={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          void refresh()
        }}
      />

      <Dialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("删除这个工作流？", "Delete this workflow?")}</DialogTitle>
            <DialogDescription>
              {pendingDelete && t(
                `“${pendingDelete.title}” 会从用户页消失，配置和工作流文件会一起删除，无法恢复。`,
                `This permanently removes “${pendingDelete.title}” from the gallery and deletes its workflow and configuration files.`,
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPendingDelete(null)}
            >
              {t("取消", "Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={Boolean(busyId)}
              onClick={() => void remove()}
            >
              {busyId ? <Loader2 className="size-4 animate-spin" /> : null}
              {t("确认删除", "Delete workflow")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SiteSettingsCard() {
  const [site, setSite] = useState<SiteSettings | null>(null)
  const [edits, setEdits] = useState<Partial<SiteSettings>>({})
  const [busy, setBusy] = useState(false)
  const displayed = site && localizeSite(site)
  const values = { ...displayed, ...edits }

  const edit = (key: keyof SiteSettings, value: string) => {
    setEdits((current) => {
      const next = { ...current }
      if (value === displayed?.[key]) delete next[key]
      else next[key] = value
      return next
    })
  }

  useEffect(() => {
    let cancelled = false
    adminGetSite()
      .then((result) => {
        if (cancelled) return
        setSite(result.site)
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(error instanceof Error ? error.message : t("无法加载站点信息。", "Could not load site settings."))
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const save = async () => {
    if (!values.brand?.trim()) {
      toast.error(t("顶部名称不能为空。", "Enter a brand name."))
      return
    }
    if (!values.title?.trim()) {
      toast.error(t("主页标题不能为空。", "Enter a home page title."))
      return
    }
    setBusy(true)
    try {
      // Do not write translated defaults back as custom site content.
      const changes: Partial<SiteSettings> = {}
      for (const key of Object.keys(edits) as (keyof SiteSettings)[]) {
        const value = edits[key]?.trim()
        if (value !== undefined && value !== displayed?.[key] && value !== site?.[key]) {
          changes[key] = value
        }
      }
      const result = await adminUpdateSite(changes)
      setSite(result.site)
      setEdits({})
      toast.success(t("主页信息已更新", "Home page updated"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("保存失败。", "Could not save changes."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight">{t("主页信息", "Home page settings")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("首页顶部品牌、标题说明和页脚文案；主页标题也会用于浏览器标签页。", "Customize the header, title, description and footer. The title also appears in the browser tab.")}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={busy || site === null}
          onClick={() => void save()}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
          {t("保存", "Save")}
        </Button>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="site-brand">{t("顶部名称", "Brand name")}</Label>
          <Input
            id="site-brand"
            value={values.brand ?? ""}
            maxLength={40}
            disabled={busy || site === null}
            onChange={(event) => edit("brand", event.target.value)}
            placeholder="Comfy Web"
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="site-brand-subtitle">{t("顶部副标题", "Brand subtitle")}</Label>
          <Input
            id="site-brand-subtitle"
            value={values.brand_subtitle ?? ""}
            maxLength={40}
            disabled={busy || site === null}
            onChange={(event) => edit("brand_subtitle", event.target.value)}
            placeholder={t("作品空间", "Gallery")}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="site-eyebrow">{t("首页眉标", "Text above the title")}</Label>
          <Input
            id="site-eyebrow"
            value={values.eyebrow ?? ""}
            maxLength={40}
            disabled={busy || site === null}
            onChange={(event) => edit("eyebrow", event.target.value)}
            placeholder="COMFY WEB GALLERY"
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="site-title">{t("主页标题", "Home page title")}</Label>
          <Input
            id="site-title"
            value={values.title ?? ""}
            maxLength={80}
            disabled={busy || site === null}
            onChange={(event) => edit("title", event.target.value)}
            placeholder={t("例如：文生图 · 作品空间", "e.g. Text to Image · Gallery")}
          />
        </div>
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor="site-description">{t("主页描述", "Description")}</Label>
          <Input
            id="site-description"
            value={values.description ?? ""}
            maxLength={300}
            disabled={busy || site === null}
            onChange={(event) => edit("description", event.target.value)}
            placeholder={t("一句话说明这个站点能做什么", "Describe what visitors can do here")}
          />
        </div>
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor="site-footer">{t("页脚说明", "Footer")}</Label>
          <Input
            id="site-footer"
            value={values.footer ?? ""}
            maxLength={200}
            disabled={busy || site === null}
            onChange={(event) => edit("footer", event.target.value)}
            placeholder={t("作品仅当前浏览器可见；所有作品默认长期保留，删除后可在回收站保留 24 小时。", "Only this browser can see your images. Images are kept indefinitely unless deleted. Deleted images stay in the trash for 24 hours.")}
          />
        </div>
      </div>
    </section>
  )
}

// Keep localized defaults as display values until the admin actually edits them.
function useWorkflowDraft(workflow: AdminWorkflow | null, open: boolean) {
  const [draftTitle, setTitle] = useState<string>()
  const [draftSubtitle, setDraftSubtitle] = useState<string>()
  useEffect(() => {
    setTitle(undefined)
    setDraftSubtitle(undefined)
  }, [open, workflow])
  const displayed = workflow && localizeWorkflow(workflow)
  return {
    title: draftTitle ?? displayed?.title ?? "",
    subtitle: draftSubtitle ?? displayed?.subtitle ?? "",
    setTitle,
    setSubtitle: (value: string) =>
      setDraftSubtitle(value === displayed?.subtitle ? undefined : value),
    values: {
      title: (draftTitle ?? workflow?.title ?? "").trim(),
      subtitle: (draftSubtitle ?? workflow?.subtitle ?? "").trim(),
    },
  }
}

function EditDialog({
  workflow,
  onClose,
  onSaved,
}: {
  workflow: AdminWorkflow | null
  onClose: () => void
  onSaved: () => void
}) {
  const { title, subtitle, setTitle, setSubtitle, values } = useWorkflowDraft(workflow, Boolean(workflow))
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!workflow) return
    if (!title.trim()) {
      toast.error(t("名称不能为空。", "Enter a workflow name."))
      return
    }
    setBusy(true)
    try {
      await adminUpdateWorkflow(workflow.id, values)
      toast.success(t("已更新工作流信息", "Workflow details updated"))
      onSaved()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("保存失败。", "Could not save changes."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={Boolean(workflow)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("编辑工作流信息", "Edit workflow details")}</DialogTitle>
          <DialogDescription>
            {t("只修改用户看到的名称和说明，不会改动工作流本身。", "This updates only the name and description visitors see. The workflow itself stays unchanged.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="edit-title">{t("显示名称", "Display name")}</Label>
            <Input
              id="edit-title"
              value={title}
              maxLength={60}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="edit-subtitle">{t("一句话说明", "Short description")}</Label>
            <Input
              id="edit-subtitle"
              value={subtitle}
              maxLength={120}
              onChange={(event) => setSubtitle(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("取消", "Cancel")}
          </Button>
          <Button type="button" disabled={busy} onClick={() => void save()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("保存", "Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function UploadDialog({
  open,
  target,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  target: AdminWorkflow | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const { title, subtitle, setTitle, setSubtitle, values } = useWorkflowDraft(target, open)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setFile(null)
    setBusy(false)
  }, [open, target])

  const submit = async () => {
    if (!file) {
      toast.error(t("请选择一个 workflow JSON 文件。", "Select a workflow JSON file."))
      return
    }
    if (!title.trim()) {
      toast.error(t("给工作流起一个名字。", "Name your workflow."))
      return
    }
    setBusy(true)
    try {
      const workflow = JSON.parse(await file.text()) as unknown
      if (
        !workflow ||
        typeof workflow !== "object" ||
        !Array.isArray((workflow as { nodes?: unknown }).nodes)
      ) {
        throw new Error(t("这不是完整的 ComfyUI workflow JSON（缺少 nodes）。", "The workflow JSON is missing nodes. Use Workflow → Export in ComfyUI."))
      }
      const result = target
        ? await adminReplaceWorkflow(target.id, { workflow, ...values })
        : await adminAddWorkflow({ workflow, ...values })
      toast.success(target ? t("工作流已更新", "Workflow updated") : t("工作流已发布", "Workflow published"), {
        description: target
          ? t("链接不变，用户已保存的表单会尽量保留。", "The link stays the same. Compatible draft values are kept.")
          : t(
              `${result.workflow.field_count} 个参数已经公开。`,
              `${result.workflow.field_count} ${result.workflow.field_count === 1 ? "field is" : "fields are"} now available.`,
            ),
      })
      for (const note of result.notes) toast.message(t("导入提示", "Import note"), { description: note })
      onOpenChange(false)
      onSaved()
    } catch (error) {
      toast.error(
        error instanceof SyntaxError
          ? t("文件内容不是有效的 JSON。", "The file does not contain valid JSON.")
          : error instanceof Error ? error.message : t("导入失败。", "Import failed."),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{target ? t("更新工作流", "Update workflow") : t("添加工作流", "Add workflow")}</DialogTitle>
          <DialogDescription>
            {target
              ? t("选择新导出的完整 workflow JSON。链接和用户已保存的表单都会保留；字段名或类型没变的值会继续带过去。", "Select the newly exported workflow JSON. The link stays the same and saved drafts keep values for compatible inputs.")
              : t("拖入 ComfyUI 导出的完整 workflow JSON。服务器会自动把它转换成执行格式，并读取你在 AppMode 里公开的参数。", "Drop a full ComfyUI workflow JSON here. The server converts it for execution and reads the inputs you shared in AppMode.")}
          </DialogDescription>
        </DialogHeader>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault()
            const selected = event.dataTransfer.files?.[0] ?? null
            if (!selected) return
            setFile(selected)
            if (!title.trim()) setTitle(selected.name.replace(/\.json$/i, ""))
          }}
          className="flex w-full items-center gap-3 rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-5 text-left transition-colors hover:border-primary/40 hover:bg-primary/[0.04]"
        >
          <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-white/[0.05]">
            <Upload className="size-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">
              {file?.name ?? t("选择一个 .json 文件", "Choose a .json file")}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {file
                ? `${(file.size / 1024).toFixed(1)} KB`
                : t("只支持完整 workflow，不是 API 格式", "Use the full workflow from Workflow → Export. API exports are unsupported.")}
            </p>
          </div>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0] ?? null
            setFile(selected)
            if (selected && !title.trim()) {
              setTitle(selected.name.replace(/\.json$/i, ""))
            }
          }}
        />

        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="workflow-title">{t("显示名称", "Display name")}</Label>
            <Input
              id="workflow-title"
              value={title}
              maxLength={60}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("例如：角色立绘", "e.g. Character portraits")}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="workflow-subtitle">{t("一句话说明（可选）", "Short description (optional)")}</Label>
            <Input
              id="workflow-subtitle"
              value={subtitle}
              maxLength={120}
              onChange={(event) => setSubtitle(event.target.value)}
              placeholder={t("例如：选角色、写提示词，生成半身像", "e.g. Pick a character and enter a prompt to generate a portrait")}
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t("取消", "Cancel")}
          </Button>
          <Button type="button" disabled={busy} onClick={() => void submit()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {busy ? t("正在解析工作流…", "Importing workflow…") : target ? t("更新", "Update") : t("发布", "Publish")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
