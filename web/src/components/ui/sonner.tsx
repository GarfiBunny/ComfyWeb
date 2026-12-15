import { useEffect, useState } from "react"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { t, useLanguage } from "@/lib/i18n"

const MOBILE_QUERY = "(max-width: 1023px)"
const TOAST_BOTTOM = "calc(5.25rem + env(safe-area-inset-bottom))"

export function Toaster(props: ToasterProps) {
  useLanguage()
  const [compact, setCompact] = useState(
    () => typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches,
  )

  useEffect(() => {
    const media = window.matchMedia(MOBILE_QUERY)
    const onChange = () => setCompact(media.matches)
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }, [])

  return (
    <Sonner
      theme="dark"
      containerAriaLabel={t("通知", "Notifications")}
      position="bottom-right"
      closeButton
      offset={compact ? { bottom: TOAST_BOTTOM } : undefined}
      mobileOffset={compact ? { bottom: TOAST_BOTTOM } : undefined}
      toastOptions={{
        closeButtonAriaLabel: t("关闭通知", "Dismiss notification"),
        classNames: {
          toast:
            "border border-white/10 bg-[oklch(0.21_0.01_286)] text-foreground shadow-2xl",
          description: "text-muted-foreground",
          actionButton: "bg-primary text-primary-foreground",
          cancelButton: "bg-muted text-muted-foreground",
        },
      }}
      {...props}
    />
  )
}
