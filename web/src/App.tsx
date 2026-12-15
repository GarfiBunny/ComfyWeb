import { useEffect } from "react"

import { AdminPage } from "@/pages/admin-page"
import { DesignPage } from "@/pages/design-page"
import { HomePage } from "@/pages/home-page"
import { WorkflowPage } from "@/pages/workflow-page"
import { t, useLanguage } from "@/lib/i18n"
import { usePathname } from "@/lib/router"

export default function App() {
  useLanguage()
  const pathname = usePathname()

  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [pathname])

  if (pathname === "/") return <HomePage />

  const workflow = pathname.match(/^\/w\/([^/]+)\/?$/)
  if (workflow) {
    return <WorkflowPage workflowId={decodeURIComponent(workflow[1])} />
  }

  const design = pathname.match(/^\/admin\/[^/]+\/design\/([^/]+)\/?$/)
  if (design) return <DesignPage workflowId={decodeURIComponent(design[1])} />

  if (/^\/admin\/[^/]+\/?$/.test(pathname)) return <AdminPage />

  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <div className="max-w-sm text-center">
        <p className="text-sm font-medium">{t("页面不存在", "Page not found")}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("这个地址没有对应的内容。", "There’s nothing at this address.")}
        </p>
        <a href="/" className="mt-5 inline-block text-sm text-primary">
          {t("返回作品空间", "Back to gallery")}
        </a>
      </div>
    </div>
  )
}
