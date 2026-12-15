import { useEffect, useState } from "react"
import {
  ArrowUpRight,
  CircleAlert,
  Layers3,
  Settings2,
  Wand2,
} from "lucide-react"

import { BrandIcon } from "@/components/app/brand-icon"
import { ComfyBadge, ComfyWarning } from "@/components/app/comfy-status"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ApiError,
  getSite,
  listWorkflows,
  type SiteSettings,
  type WorkflowSummary,
} from "@/lib/api"
import { useComfyHealth, type ComfyStatus } from "@/lib/comfy-health"
import { setLanguage, t, useLanguage, type LanguagePreference } from "@/lib/i18n"
import { localizeSite, localizeWorkflow, serverMessage } from "@/lib/messages"
import { RouterLink } from "@/lib/router"
import { cacheSite, readCachedSite } from "@/lib/site-cache"
import { useUserSettings, writeSettings } from "@/lib/settings"

function Header({
  site,
  status,
}: {
  site: SiteSettings | null
  status: ComfyStatus
}) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const language = useLanguage()
  const settings = useUserSettings()
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-5 md:px-8">
        <BrandIcon />
        {site ? (
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold tracking-tight">
              {site.brand}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {site.brand_subtitle}
            </p>
          </div>
        ) : (
          <div className="grid gap-2" aria-hidden>
            <Skeleton className="h-3.5 w-24 bg-muted" />
            <Skeleton className="h-2.5 w-16 bg-muted" />
          </div>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <ComfyBadge status={status} />
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={t("个人设置", "Preferences")}
            title={t("个人设置", "Preferences")}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings2 className="size-4" />
          </Button>
        </div>
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("个人设置", "Preferences")}</DialogTitle>
            <DialogDescription>
              {t("这些设置只保存在当前浏览器里。", "These settings apply only to this browser.")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-border p-4">
            <label htmlFor="language" className="text-sm font-medium">{t("界面语言", "Language")}</label>
            <select
              id="language"
              value={language}
              onChange={(event) => setLanguage(event.target.value as LanguagePreference)}
              className="h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="auto">{t("跟随浏览器", "Use browser language")}</option>
              <option value="zh" lang="zh-CN">简体中文</option>
              <option value="en" lang="en">English</option>
            </select>
          </div>
          <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
            <div>
              <p id="trash-confirm-label" className="text-sm font-medium">{t("移至回收站时提示", "Confirm before moving to Trash")}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {t("关闭后，点击“移至回收站”会直接移动，不再弹出确认提示。", "Turn this off to move images to Trash without a confirmation dialog.")}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-labelledby="trash-confirm-label"
              aria-checked={settings.trashConfirm}
              onClick={() =>
                writeSettings({ trashConfirm: !settings.trashConfirm })
              }
              className={
                "relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors " +
                (settings.trashConfirm
                  ? "border-primary bg-primary"
                  : "border-border bg-muted")
              }
            >
              <span
                className={
                  "absolute top-0.5 size-3.5 rounded-full bg-background shadow-sm transition-all " +
                  (settings.trashConfirm ? "left-[18px]" : "left-0.5")
                }
              />
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </header>
  )
}

function WorkflowCard({ workflow }: { workflow: WorkflowSummary }) {
  return (
    <RouterLink
      to={`/w/${encodeURIComponent(workflow.id)}`}
      className="group flex min-h-[210px] flex-col rounded-lg border border-border bg-card p-5 transition-colors hover:border-foreground/25"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="grid size-10 place-items-center rounded-md border border-border bg-muted text-[16px] font-semibold text-foreground">
          {Array.from(workflow.title)[0] || "W"}
        </div>
        <ArrowUpRight className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" />
      </div>
      <h2 className="mt-4 text-[16px] font-semibold tracking-tight">
        {workflow.title}
      </h2>
      <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
        {workflow.subtitle || t("填好参数，点一下就开始生成。", "Choose your settings and select Generate.")}
      </p>
      <div className="mt-auto flex items-center justify-between border-t border-border pt-4 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Layers3 className="size-3.5" />
          {t(`${workflow.field_count} 个可调参数`, `${workflow.field_count} ${workflow.field_count === 1 ? "input" : "inputs"}`)}
        </span>
        <span className="font-medium text-foreground">{t("开始使用", "Open workflow")}</span>
      </div>
    </RouterLink>
  )
}

export function HomePage() {
  const [workflows, setWorkflows] = useState<WorkflowSummary[] | null>(null)
  const [rawSite, setSite] = useState<SiteSettings | null>(readCachedSite)
  const site = rawSite && localizeSite(rawSite)
  const { status } = useComfyHealth()
  const [error, setError] = useState<Error | null>(null)

  useEffect(() => {
    document.title = site?.title || "Comfy Web"
  }, [site?.title])

  useEffect(() => {
    let cancelled = false
    Promise.all([listWorkflows(), getSite()])
      .then(([result, settings]) => {
        if (cancelled) return
        setWorkflows(result.workflows)
        setSite(settings.site)
        cacheSite(settings.site)
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason : new Error())
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="min-h-dvh">
      <Header site={site} status={status} />
      <main className="mx-auto w-full max-w-6xl px-5 pt-12 pb-16 md:px-8 md:pt-16">
        <div className="max-w-2xl">
          {site ? (
            <>
              {site.eyebrow ? (
                <p className="text-[11px] font-medium tracking-[0.2em] text-muted-foreground">
                  {site.eyebrow}
                </p>
              ) : null}
              <h1 className="mt-3 text-3xl font-semibold leading-tight tracking-tight sm:text-[38px]">
                {site.title}
              </h1>
              {site.description ? (
                <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                  {site.description}
                </p>
              ) : null}
            </>
          ) : (
            <div className="space-y-4" aria-hidden>
              <Skeleton className="h-3 w-32 bg-muted" />
              <Skeleton className="h-10 w-[22rem] max-w-full bg-muted" />
              <Skeleton className="h-4 w-[28rem] max-w-full bg-muted" />
            </div>
          )}
        </div>

        <ComfyWarning status={status} className="mt-6" />
        <div className="mt-10">
          {error ? (
            <div className="rounded-lg border border-border bg-card p-8 text-center">
              <CircleAlert className="mx-auto size-5 text-destructive" />
              <p className="mt-3 text-sm text-muted-foreground">{error instanceof ApiError ? serverMessage(error.rawMessage) : t("无法加载工作流。", "Could not load workflows.")}</p>
              <Button
                type="button"
                variant="secondary"
                className="mt-5"
                onClick={() => window.location.reload()}
              >
                {t("重新加载", "Reload")}
              </Button>
            </div>
          ) : workflows === null ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((index) => (
                <Skeleton
                  key={index}
                  className="h-[210px] rounded-lg bg-muted"
                />
              ))}
            </div>
          ) : workflows.length === 0 ? (
            <div className="flex min-h-[240px] flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 px-8 text-center">
              <Wand2 className="size-6 text-muted-foreground" />
              <p className="mt-4 text-sm font-medium">{t("还没有可用的工作流", "No workflows available yet")}</p>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                {t("管理员可从启动窗口打开管理页，上传并发布工作流。", "Administrators can open the admin link in the startup console to upload and publish a workflow.")}
              </p>
              <Button
                type="button"
                variant="secondary"
                className="mt-5"
                onClick={() => window.location.reload()}
              >
                {t("刷新工作流列表", "Refresh workflows")}
              </Button>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {workflows.map((workflow) => (
                <WorkflowCard key={workflow.id} workflow={localizeWorkflow(workflow)} />
              ))}
            </div>
          )}
        </div>
      </main>
      {site?.footer ? (
        <footer className="mx-auto w-full max-w-6xl px-5 pb-8 text-[11px] text-muted-foreground md:px-8">
          {site.footer}
        </footer>
      ) : null}
    </div>
  )
}
