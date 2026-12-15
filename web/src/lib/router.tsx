import { useEffect, useState, type ReactNode } from "react"

import { cn } from "@/lib/utils"

export function navigate(to: string) {
  if (window.location.pathname === to) return
  window.history.pushState({}, "", to)
  window.dispatchEvent(new Event("appmode:navigate"))
}

export function usePathname() {
  const [pathname, setPathname] = useState(window.location.pathname)
  useEffect(() => {
    const update = () => setPathname(window.location.pathname)
    window.addEventListener("popstate", update)
    window.addEventListener("appmode:navigate", update)
    return () => {
      window.removeEventListener("popstate", update)
      window.removeEventListener("appmode:navigate", update)
    }
  }, [])
  return pathname
}

export function RouterLink({
  to,
  className,
  children,
}: {
  to: string
  className?: string
  children: ReactNode
}) {
  return (
    <a
      href={to}
      className={cn(className)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}
