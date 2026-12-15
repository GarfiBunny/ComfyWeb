import { TriangleAlert } from "lucide-react"

import type { ComfyStatus } from "@/lib/comfy-health"
import { cn } from "@/lib/utils"

export function ComfyBadge({ status }: { status: ComfyStatus }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-[11px] whitespace-nowrap text-muted-foreground">
      <span
        className={cn(
          "size-1.5 rounded-full",
          status.ready ? "bg-emerald-500" : status.warning ? "bg-amber-500" : "bg-muted-foreground",
        )}
      />
      {status.label}
    </div>
  )
}

export function ComfyWarning({
  status,
  admin = false,
  className,
}: {
  status: ComfyStatus
  admin?: boolean
  className?: string
}) {
  if (!status.warning) return null
  return (
    <div
      role="status"
      className={cn(
        "flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3 text-sm",
        className,
      )}
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
      <div className="min-w-0">
        <p className="font-medium text-amber-200">{status.label}</p>
        <p className="mt-0.5 text-xs leading-relaxed break-words text-muted-foreground">
          {admin && status.nodeMessage ? status.nodeMessage : status.warning}
        </p>
      </div>
    </div>
  )
}
