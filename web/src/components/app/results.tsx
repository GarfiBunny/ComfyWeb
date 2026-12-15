import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Folder,
  FolderPlus,
  ImagePlus,
  Loader2,
  Pencil,
  RotateCcw,
  Sparkles,
  Star,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import type { Job } from "@/lib/api"
import { t } from "@/lib/i18n"
import { readSettings, writeSettings } from "@/lib/settings"
import { cn } from "@/lib/utils"

export interface ResultImage {
  url: string
  jobId: string
  index: number
  created: number
  favorite: boolean
  category: string
  trashedAt?: number | null
  fresh?: boolean
}

const imageKey = (image: ResultImage) => `${image.jobId}:${image.index}`

interface Marquee {
  x: number
  y: number
  width: number
  height: number
}

const GRID_MIN = 150
const GRID_MAX = 420
const GRID_DEFAULT = 260
const GRID_STORAGE_KEY = "appmode:grid-width"
const CARD_ROW_HEIGHT = 8
const CARD_GAP = 16
const PAGE_SIZE = 30
// The API uses this exact category value regardless of display language.
const UNCATEGORIZED = "未分类"

function imageCount(count: number) {
  return t(`${count} 件作品`, `${count} ${count === 1 ? "image" : "images"}`)
}

function formatRemaining(seconds: number) {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  return [hours, minutes, secs]
    .map((value) => String(value).padStart(2, "0"))
    .join(":")
}

function readGridWidth() {
  const stored = Number(window.localStorage.getItem(GRID_STORAGE_KEY))
  return Number.isFinite(stored) && stored >= GRID_MIN && stored <= GRID_MAX
    ? stored
    : GRID_DEFAULT
}

interface ResultsProps {
  results: ResultImage[]
  folders: string[]
  activeJob: Job | null
  elapsed: number
  onOpen: (image: ResultImage) => void
  onDownload: (image: ResultImage) => void
  onToggleFavorite: (image: ResultImage) => void
  onSetCategory: (image: ResultImage, category: string) => void
  onTrash: (image: ResultImage) => void
  onRestore: (image: ResultImage) => Promise<void>
  onEmptyTrash: () => Promise<void>
  onBatchFavorite: (images: ResultImage[]) => Promise<void>
  onBatchMove: (images: ResultImage[], category: string) => Promise<void>
  onBatchTrash: (images: ResultImage[]) => Promise<void>
  onCreateFolder: (name: string) => void
  onRenameFolder: (from: string, to: string) => void
  onDeleteFolder: (name: string) => void
}

function GeneratingBanner({
  activeJob,
  elapsed,
}: {
  activeJob: Job
  elapsed: number
}) {
  const imagesAhead = activeJob.queue_images_ahead
  const jobsAhead = activeJob.queue_jobs_ahead
  const waiting = typeof imagesAhead === "number" && imagesAhead > 0
  const queued =
    typeof imagesAhead === "number"
      ? false
      : activeJob.state === "queued"
  return (
    <Card className="mb-5 flex-row items-center gap-4 border-primary/20 bg-primary/[0.05] px-4 py-3.5 shadow-none">
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15">
        <Loader2 className="size-4 animate-spin text-primary" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {waiting
            ? t(`前面还有 ${imagesAhead} 张图`, `${imageCount(imagesAhead)} ahead`)
            : queued
              ? t("任务排队中", "Queued")
              : t("正在绘制画面", "Generating…")}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {waiting && typeof jobsAhead === "number" && jobsAhead > 0
            ? t(`还有 ${jobsAhead} 个任务 · `, `${jobsAhead} ${jobsAhead === 1 ? "job" : "jobs"} ahead · `)
            : ""}
          {t(`已等待 ${elapsed} 秒 · 完成后自动显示`, `${elapsed}s elapsed · Results appear automatically`)}
        </p>
      </div>
      <div className="flex items-center gap-1.5 pr-1">
        {[0, 1, 2].map((index) => (
          <span
            key={index}
            className="size-1.5 rounded-full bg-primary animate-[dot-pulse_1.2s_ease-in-out_infinite]"
            style={{ animationDelay: `${index * 0.16}s` }}
          />
        ))}
      </div>
    </Card>
  )
}

function EmptyState() {
  return (
    <div className="flex min-h-[440px] flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 px-8 py-16 text-center">
      <div className="mb-5 grid size-14 place-items-center rounded-lg border border-border bg-background">
        <ImagePlus className="size-6 text-muted-foreground" />
      </div>
      <h3 className="text-base font-medium tracking-tight">{t("还没有作品", "No images yet")}</h3>
      <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted-foreground">
        <span className="lg:hidden">
          {t("点击底部“设置”填写参数", "Tap Settings below to enter your parameters. ")}
        </span>
        <span className="hidden lg:inline">
          {t("在左侧填写参数", "Enter your parameters on the left. ")}
        </span>
        {t("，生成结果会出现在这里，并且只属于当前浏览器。", "Your images will appear here, visible only in this browser.")}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2 text-[11px] text-muted-foreground">
        <span className="rounded border border-border px-2.5 py-1">
          {t("提示词越具体，画面越稳定", "Use specific prompts for more consistent results")}
        </span>
        <span className="rounded border border-border px-2.5 py-1">
          {t("支持一次生成多张", "Generate multiple images at once")}
        </span>
      </div>
    </div>
  )
}

function Pager({
  page,
  pageCount,
  total,
  onChange,
  className,
}: {
  page: number
  pageCount: number
  total: number
  onChange: (page: number) => void
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground",
        className,
      )}
    >
      <span>
        {t(`共 ${total} 张 · 每页 ${PAGE_SIZE} 张`, `${imageCount(total)} · ${PAGE_SIZE} per page`)}
      </span>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-[11px]"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          <ChevronLeft className="size-3" />
          {t("上一页", "Previous")}
        </Button>
        <span className="min-w-16 text-center tabular-nums">
          {t(`第 ${page} / ${pageCount} 页`, `Page ${page} of ${pageCount}`)}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-[11px]"
          disabled={page >= pageCount}
          onClick={() => onChange(page + 1)}
        >
          {t("下一页", "Next")}
          <ChevronRight className="size-3" />
        </Button>
      </div>
    </div>
  )
}

function FilterChip({
  active,
  count,
  children,
  onClick,
  folder,
}: {
  active: boolean
  count: number
  children: string
  onClick: () => void
  folder?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors",
        active
          ? "border-primary/40 bg-primary/15 text-primary"
          : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {folder && <Folder className="size-3 opacity-60" />}
      {children}
      <span className="tabular-nums opacity-60">{count}</span>
    </button>
  )
}

type BadgeTone = "light" | "dark"

const badgeToneCache = new Map<string, BadgeTone>()

function useBadgeTone(url: string): BadgeTone {
  const [tone, setTone] = useState<BadgeTone>(
    () => badgeToneCache.get(url) ?? "dark",
  )

  useEffect(() => {
    const cached = badgeToneCache.get(url)
    if (cached) {
      setTone(cached)
      return
    }
    let cancelled = false
    const probe = new Image()
    probe.onload = () => {
      try {
        const canvas = document.createElement("canvas")
        canvas.width = 24
        canvas.height = 24
        const context = canvas.getContext("2d", { willReadFrequently: true })
        if (!context) return
        context.drawImage(probe, 0, 0, 24, 24)
        const pixels = context.getImageData(0, 0, 24, 24).data
        let sum = 0
        let count = 0
        for (let index = 0; index < pixels.length; index += 4) {
          if (pixels[index + 3] < 16) continue
          sum +=
            (0.2126 * pixels[index] +
              0.7152 * pixels[index + 1] +
              0.0722 * pixels[index + 2]) /
            255
          count += 1
        }
        // 亮图用深色标识，暗图用浅色标识；接近 0.5 的中灰图优先浅色。
        const next: BadgeTone = count > 0 && sum / count > 0.58 ? "dark" : "light"
        badgeToneCache.set(url, next)
        if (!cancelled) setTone(next)
      } catch {
        badgeToneCache.set(url, "dark")
      }
    }
    probe.onerror = () => {
      if (!cancelled) setTone("dark")
    }
    probe.src = url
    return () => {
      cancelled = true
    }
  }, [url])

  return tone
}

function ImageBadges({ image, now }: { image: ResultImage; now: number }) {
  const tone = useBadgeTone(image.url)
  const remaining = image.trashedAt
    ? Math.max(0, image.trashedAt + 24 * 3600 - now / 1000)
    : 0
  if (!image.fresh && !image.favorite && !image.trashedAt) return null
  const badgeClass =
    tone === "light"
      ? "border-black/10 bg-white/85 text-black shadow-sm"
      : "border-white/20 bg-black/60 text-white shadow-sm"
  return (
    <div className="absolute top-3 left-3 flex flex-col items-start gap-1.5">
      {image.trashedAt ? (
        <Badge className="border-white/20 bg-black/75 text-[10px] text-white shadow-sm backdrop-blur-md">
          <Clock className="size-3" />
          {formatRemaining(remaining)}
        </Badge>
      ) : null}
      {image.fresh && (
        <Badge
          className={`text-[10px] backdrop-blur-md ${badgeClass}`}
        >
          <Sparkles className="size-3" />
          {t("新", "New")}
        </Badge>
      )}
      {image.favorite && (
        <Badge
          className={`text-[10px] backdrop-blur-md ${badgeClass}`}
        >
          <Star className="size-3 fill-current" />
          {t("收藏", "Favorite")}
        </Badge>
      )}
    </div>
  )
}

function ImageActions({
  image,
  onToggleFavorite,
  onOpenCategory,
  onDownload,
  onTrash,
  onRestore,
  className,
}: {
  image: ResultImage
  onToggleFavorite: (image: ResultImage) => void
  onOpenCategory: (image: ResultImage) => void
  onDownload: (image: ResultImage) => void
  onTrash: (image: ResultImage) => void
  onRestore: (image: ResultImage) => void
  className?: string
}) {
  const downloadLabel = t("下载原图", "Download original")
  if (image.trashedAt) {
    const restoreLabel = t("找回作品", "Restore image")
    return (
      <div
        className={cn(
          "absolute top-3 right-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap justify-end gap-1.5",
          className,
        )}
      >
        <Button
          type="button"
          size="icon-sm"
          variant="secondary"
          aria-label={restoreLabel}
          title={restoreLabel}
          onClick={() => onRestore(image)}
          className="border border-white/10 bg-black/40 text-white backdrop-blur-md hover:bg-black/60"
        >
          <RotateCcw className="size-3.5" />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="secondary"
          aria-label={downloadLabel}
          title={downloadLabel}
          onClick={() => onDownload(image)}
          className="border border-white/10 bg-black/40 text-white backdrop-blur-md hover:bg-black/60"
        >
          <Download className="size-3.5" />
        </Button>
      </div>
    )
  }

  const favoriteLabel = image.favorite
    ? t("取消收藏", "Remove from favorites")
    : t("收藏", "Add to favorites")
  const moveLabel = t("移动到文件夹", "Move to folder")
  const trashLabel = t("移至回收站", "Move to Trash")
  return (
    <div
      className={cn(
        "absolute top-3 right-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap justify-end gap-1.5 transition-opacity duration-200",
        className,
      )}
    >
      <Button
        type="button"
        size="icon-sm"
        variant="secondary"
        aria-label={favoriteLabel}
        title={favoriteLabel}
        onClick={() => onToggleFavorite(image)}
        className={cn(
          "border border-white/10 bg-black/40 backdrop-blur-md hover:bg-black/60",
          image.favorite && "text-primary",
        )}
      >
        <Star
          className={cn("size-3.5", image.favorite && "fill-current")}
        />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="secondary"
        aria-label={moveLabel}
        title={moveLabel}
        onClick={() => onOpenCategory(image)}
        className="border border-white/10 bg-black/40 backdrop-blur-md hover:bg-black/60"
      >
        <Folder className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="secondary"
        aria-label={downloadLabel}
        title={downloadLabel}
        onClick={() => onDownload(image)}
        className="border border-white/10 bg-black/40 backdrop-blur-md hover:bg-black/60"
      >
        <Download className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="secondary"
        aria-label={trashLabel}
        title={trashLabel}
        onClick={() => onTrash(image)}
        className="border border-white/10 bg-black/40 backdrop-blur-md hover:bg-black/60 hover:text-destructive"
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  )
}

function ResultCard({
  image,
  total,
  now,
  selected,
  selectMode,
  onCardClick,
  onLongPress,
  onPaintSelect,
  onDownload,
  onToggleFavorite,
  onOpenCategory,
  onTrash,
  onRestore,
}: {
  image: ResultImage
  total: number
  now: number
  selected: boolean
  selectMode: boolean
  onCardClick: (image: ResultImage, event: ReactMouseEvent) => void
  onLongPress: (image: ResultImage) => void
  onPaintSelect: (key: string) => void
  onDownload: (image: ResultImage) => void
  onToggleFavorite: (image: ResultImage) => void
  onOpenCategory: (image: ResultImage) => void
  onTrash: (image: ResultImage) => void
  onRestore: (image: ResultImage) => void
}) {
  const label =
    total > 1 && image.fresh
      ? t(`第 ${image.index + 1} 张`, `Image ${image.index + 1}`)
      : t("生成结果", "Generated image")
  const cardRef = useRef<HTMLDivElement>(null)
  const [rowSpan, setRowSpan] = useState(1)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressPoint = useRef({ x: 0, y: 0 })
  const longPressed = useRef(false)
  const painting = useRef(false)

  const cancelPress = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  useEffect(() => cancelPress, [])

  useEffect(() => {
    const prevent = (event: TouchEvent) => {
      if (painting.current) event.preventDefault()
    }
    window.addEventListener("touchmove", prevent, { passive: false })
    return () => window.removeEventListener("touchmove", prevent)
  }, [])

  const startPress = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    pressPoint.current = { x: event.clientX, y: event.clientY }
    longPressed.current = false
    painting.current = false
    cancelPress()
    event.currentTarget.setPointerCapture(event.pointerId)
    pressTimer.current = setTimeout(() => {
      longPressed.current = true
      painting.current = true
      onLongPress(image)
    }, 520)
  }

  const movePress = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (painting.current) {
      const key = (
        document.elementFromPoint(event.clientX, event.clientY) as Element | null
      )
        ?.closest("[data-image-key]")
        ?.getAttribute("data-image-key")
      if (key) onPaintSelect(key)
      return
    }
    if (!pressTimer.current) return
    const dx = event.clientX - pressPoint.current.x
    const dy = event.clientY - pressPoint.current.y
    if (Math.hypot(dx, dy) > 8) cancelPress()
  }

  const endPress = () => {
    cancelPress()
    painting.current = false
  }

  useEffect(() => {
    const node = cardRef.current
    if (!node) return
    const measure = () => {
      const height = node.getBoundingClientRect().height
      const span = Math.max(
        1,
        Math.ceil((height + CARD_GAP) / (CARD_ROW_HEIGHT + CARD_GAP)),
      )
      setRowSpan((current) => (current === span ? current : span))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={cardRef}
      data-image-key={imageKey(image)}
      style={{ gridRowEnd: `span ${rowSpan}`, alignSelf: "start" }}
      className={cn(
        "group relative select-none overflow-hidden rounded-lg border border-border bg-card transition-shadow [-webkit-touch-callout:none]",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
      onContextMenu={(event) => {
        if (window.matchMedia("(pointer: coarse)").matches) event.preventDefault()
      }}
    >
      <button
        type="button"
        onPointerDown={startPress}
        onPointerMove={movePress}
        onPointerUp={endPress}
        onPointerCancel={endPress}
        onPointerLeave={() => {
          if (!painting.current) endPress()
        }}
        onClick={(event) => {
          if (longPressed.current) {
            longPressed.current = false
            return
          }
          onCardClick(image, event)
        }}
        aria-label={t(`查看${label}`, `View ${label.toLowerCase()}`)}
        style={{ touchAction: "pan-y" }}
        className="block w-full cursor-zoom-in bg-muted/30"
      >
        <img
          src={image.url}
          alt={label}
          loading="lazy"
          draggable={false}
          className="w-full object-contain transition-transform duration-300 [-webkit-touch-callout:none] [-webkit-user-drag:none] group-hover:scale-[1.005]"
        />
      </button>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      <ImageBadges image={image} now={now} />
      {selectMode ? (
        <span
          className={cn(
            "pointer-events-none absolute top-3 right-3 z-20 grid size-6 place-items-center rounded-full border text-white shadow-sm transition-colors",
            selected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-white/50 bg-black/35 backdrop-blur-md",
          )}
        >
          {selected && <Check className="size-3.5" />}
        </span>
      ) : (
        <ImageActions
          image={image}
          onToggleFavorite={onToggleFavorite}
          onOpenCategory={onOpenCategory}
          onDownload={onDownload}
          onTrash={onTrash}
          onRestore={onRestore}
          className="opacity-100"
        />
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex translate-y-1 flex-wrap items-center justify-between gap-x-2 px-3 pb-2.5 opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100">
        <span className="truncate text-[11px] text-white/80">
          {image.category !== UNCATEGORIZED
            ? `${image.category} · ${label}`
            : label}
        </span>
        <span className="text-[11px] text-white/50">{t("点击查看原图", "View original")}</span>
      </div>
    </div>
  )
}

export function Results({
  results,
  folders,
  activeJob,
  elapsed,
  onOpen,
  onDownload,
  onToggleFavorite,
  onSetCategory,
  onTrash,
  onRestore,
  onEmptyTrash,
  onBatchFavorite,
  onBatchMove,
  onBatchTrash,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: ResultsProps) {
  const [filter, setFilter] = useState("all")
  const [categoryTargets, setCategoryTargets] = useState<ResultImage[]>([])
  const [trashTargets, setTrashTargets] = useState<ResultImage[]>([])
  const [trashNoPrompt, setTrashNoPrompt] = useState(false)
  const [emptyConfirm, setEmptyConfirm] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [selectMode, setSelectMode] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [gridWidth, setGridWidth] = useState(readGridWidth)
  const gridWidthRef = useRef(gridWidth)
  const commitGridWidth = (value: number) => {
    const next = Math.round(Math.max(GRID_MIN, Math.min(GRID_MAX, value)))
    gridWidthRef.current = next
    setGridWidth(next)
    window.localStorage.setItem(GRID_STORAGE_KEY, String(next))
  }
  const zoomGrid = (delta: number) => {
    commitGridWidth(gridWidthRef.current + delta)
  }
  const [page, setPage] = useState(1)
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const dragStartRef = useRef<{ x: number; y: number } | null>(null)
  const suppressClickRef = useRef(false)
  const lastSelectedRef = useRef<string | null>(null)
  const [folderDialog, setFolderDialog] = useState<{
    mode: "create" | "rename"
    from?: string
  } | null>(null)
  const [folderDraft, setFolderDraft] = useState("")
  const [folderToDelete, setFolderToDelete] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [nowTick, setNowTick] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const categories = useMemo(() => {
    const found = new Set<string>(folders)
    for (const image of results) {
      if (image.trashedAt) continue
      if (image.category && image.category !== UNCATEGORIZED) {
        found.add(image.category)
      }
    }
    return Array.from(found)
  }, [folders, results])

  const activeFolder = filter.startsWith("cat:") ? filter.slice(4) : null

  useEffect(() => {
    if (
      filter.startsWith("cat:") &&
      !categories.includes(filter.slice(4))
    ) {
      setFilter("all")
    }
  }, [categories, filter])

  const counts = useMemo(() => {
    const categoryCounts = new Map<string, number>()
    let favorites = 0
    let uncategorized = 0
    let trash = 0
    for (const image of results) {
      if (image.trashedAt) {
        if (image.trashedAt + 24 * 3600 > nowTick / 1000) trash += 1
        continue
      }
      if (image.favorite) favorites += 1
      if (!image.category || image.category === UNCATEGORIZED) {
        uncategorized += 1
      } else {
        categoryCounts.set(
          image.category,
          (categoryCounts.get(image.category) ?? 0) + 1,
        )
      }
    }
    return {
      favorites,
      uncategorized,
      categoryCounts,
      trash,
      total: results.length - trash,
    }
  }, [results, nowTick])

  const visible = useMemo(() => {
    const alive = results.filter(
      (image) =>
        !image.trashedAt ||
        image.trashedAt + 24 * 3600 > nowTick / 1000,
    )
    let items = alive
    if (filter === "trash") {
      items = alive.filter((image) => image.trashedAt)
    } else if (filter === "fav") {
      items = alive.filter((image) => !image.trashedAt && image.favorite)
    } else if (filter === "uncat") {
      items = alive.filter(
        (image) =>
          !image.trashedAt &&
          (!image.category || image.category === UNCATEGORIZED),
      )
    } else if (filter.startsWith("cat:")) {
      const name = filter.slice(4)
      items = alive.filter(
        (image) => !image.trashedAt && image.category === name,
      )
    } else {
      items = alive.filter((image) => !image.trashedAt)
    }
    if (filter === "trash") {
      return [...items].sort(
        (a, b) => Number(a.trashedAt || 0) - Number(b.trashedAt || 0),
      )
    }
    return [...items].sort(
      (a, b) => b.created - a.created || a.index - b.index,
    )
  }, [filter, results, nowTick])

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const pageItems = useMemo(
    () => visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [visible, safePage],
  )

  const selectedImages = useMemo(
    () => visible.filter((image) => selected.has(imageKey(image))),
    [visible, selected],
  )

  useEffect(() => {
    setPage(1)
    setSelected(new Set())
    setSelectMode(false)
    lastSelectedRef.current = null
  }, [filter])

  useEffect(() => {
    setPage((current) => Math.min(current, pageCount))
  }, [pageCount])

  useEffect(() => {
    const keys = new Set(results.map(imageKey))
    setSelected((previous) => {
      const next = new Set([...previous].filter((key) => keys.has(key)))
      return next.size === previous.size ? previous : next
    })
  }, [results])

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      commitGridWidth(gridWidthRef.current - event.deltaY * 0.25)
    }
    grid.addEventListener("wheel", onWheel, { passive: false })
    return () => grid.removeEventListener("wheel", onWheel)
  }, [visible.length, filter])

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    let startDistance = 0
    let startWidth = GRID_DEFAULT
    const distance = (touches: TouchList) =>
      Math.hypot(
        touches[0].clientX - touches[1].clientX,
        touches[0].clientY - touches[1].clientY,
      )
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return
      startDistance = distance(event.touches)
      startWidth = gridWidthRef.current
    }
    const onTouchMove = (event: TouchEvent) => {
      if (!startDistance || event.touches.length !== 2) return
      event.preventDefault()
      commitGridWidth((startWidth * distance(event.touches)) / startDistance)
    }
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) startDistance = 0
    }
    grid.addEventListener("touchstart", onTouchStart, { passive: true })
    grid.addEventListener("touchmove", onTouchMove, { passive: false })
    grid.addEventListener("touchend", onTouchEnd)
    grid.addEventListener("touchcancel", onTouchEnd)
    return () => {
      grid.removeEventListener("touchstart", onTouchStart)
      grid.removeEventListener("touchmove", onTouchMove)
      grid.removeEventListener("touchend", onTouchEnd)
      grid.removeEventListener("touchcancel", onTouchEnd)
    }
  }, [visible.length, filter])

  const toggleSelect = (image: ResultImage) => {
    const key = imageKey(image)
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    lastSelectedRef.current = key
  }

  const selectRange = (image: ResultImage) => {
    const key = imageKey(image)
    const anchor = lastSelectedRef.current
    if (!anchor) {
      toggleSelect(image)
      return
    }
    const keys = pageItems.map(imageKey)
    if (!keys.includes(anchor)) {
      toggleSelect(image)
      return
    }
    const from = keys.indexOf(anchor)
    const to = keys.indexOf(key)
    if (from >= 0 && to >= 0) {
      const [start, end] = from < to ? [from, to] : [to, from]
      setSelected(
        (previous) => new Set([...previous, ...keys.slice(start, end + 1)]),
      )
    }
    lastSelectedRef.current = key
  }

  const paintSelect = (key: string) => {
    setSelectMode(true)
    setSelected((previous) => {
      if (previous.has(key)) return previous
      return new Set([...previous, key])
    })
    lastSelectedRef.current = key
  }

  const goToPage = (next: number) => {
    const target = Math.max(1, Math.min(pageCount, next))
    if (target === safePage) return
    setPage(target)
    lastSelectedRef.current = null
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
      })
    })
  }

  const onCardClick = (image: ResultImage, event: ReactMouseEvent) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    if (event.shiftKey) {
      setSelectMode(true)
      selectRange(image)
      return
    }
    if (event.metaKey || event.ctrlKey) {
      setSelectMode(true)
      toggleSelect(image)
      return
    }
    if (selectMode) {
      toggleSelect(image)
      return
    }
    onOpen(image)
  }

  const beginMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.shiftKey || event.button !== 0) return
    const grid = gridRef.current
    if (!grid) return
    setSelectMode(true)
    const rect = grid.getBoundingClientRect()
    suppressClickRef.current = false
    dragStartRef.current = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    }
    setMarquee({
      x: dragStartRef.current.x,
      y: dragStartRef.current.y,
      width: 0,
      height: 0,
    })
    grid.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  const moveMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    const grid = gridRef.current
    if (!start || !grid) return
    const rect = grid.getBoundingClientRect()
    const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left))
    const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top))
    setMarquee({
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    })
  }

  const endMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    const grid = gridRef.current
    if (!start || !grid) return
    const rect = grid.getBoundingClientRect()
    const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left))
    const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top))
    const box = {
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    }
    if (box.width > 6 || box.height > 6) {
      const keys = visible
        .filter((image) => {
          const node = grid.querySelector(
            `[data-image-key="${imageKey(image)}"]`,
          )
          if (!node) return false
          const bounds = node.getBoundingClientRect()
          const left = bounds.left - rect.left
          const top = bounds.top - rect.top
          return (
            left < box.x + box.width &&
            left + bounds.width > box.x &&
            top < box.y + box.height &&
            top + bounds.height > box.y
          )
        })
        .map(imageKey)
      if (keys.length > 0) {
        setSelectMode(true)
        setSelected((previous) => new Set([...previous, ...keys]))
        suppressClickRef.current = true
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 250)
      }
    } else {
      const target = (
        document.elementFromPoint(event.clientX, event.clientY) as Element | null
      )?.closest("[data-image-key]")
      const key = target?.getAttribute("data-image-key")
      const image = key ? visible.find((item) => imageKey(item) === key) : undefined
      if (image) {
        setSelectMode(true)
        selectRange(image)
        suppressClickRef.current = true
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 250)
      }
    }
    dragStartRef.current = null
    setMarquee(null)
  }

  const selectAll = () => {
    setSelected(
      (previous) =>
        new Set([...previous, ...pageItems.map((image) => imageKey(image))]),
    )
  }

  const runBatch = async (action: (images: ResultImage[]) => Promise<void>) => {
    if (selectedImages.length === 0 || batchBusy) return
    setBatchBusy(true)
    try {
      await action(selectedImages)
      setSelected(new Set())
    } finally {
      setBatchBusy(false)
    }
  }

  const downloadSelected = () => {
    selectedImages.forEach((image, index) => {
      window.setTimeout(() => onDownload(image), index * 250)
    })
  }

  const openCategory = (image: ResultImage) => {
    setDraft("")
    setCategoryTargets([image])
  }

  const openBatchCategory = () => {
    setDraft("")
    setCategoryTargets(selectedImages)
  }

  const applyCategory = (name: string) => {
    const targets = categoryTargets
    if (targets.length === 0) return
    if (targets.length === 1) {
      onSetCategory(targets[0], name)
    } else {
      void onBatchMove(targets, name)
    }
    setCategoryTargets([])
  }

  const submitDraft = () => {
    const name = draft.trim()
    if (!name) return
    applyCategory(name)
  }

  const submitFolder = () => {
    const name = folderDraft.trim()
    if (!name || !folderDialog) return
    if (folderDialog.mode === "create") {
      onCreateFolder(name)
    } else if (folderDialog.from) {
      onRenameFolder(folderDialog.from, name)
    }
    setFolderDialog(null)
  }

  const enterSelect = (image: ResultImage) => {
    const key = imageKey(image)
    setSelectMode(true)
    setSelected((previous) => new Set([...previous, key]))
    lastSelectedRef.current = key
  }

  const requestTrash = (images: ResultImage[]) => {
    if (images.length === 0) return
    if (!readSettings().trashConfirm) {
      setSelected(new Set())
      setSelectMode(false)
      if (images.length === 1) onTrash(images[0])
      else void onBatchTrash(images)
      return
    }
    setTrashNoPrompt(false)
    setTrashTargets(images)
  }

  const confirmTrash = () => {
    const images = trashTargets
    if (images.length === 0) return
    if (trashNoPrompt) writeSettings({ trashConfirm: false })
    setTrashTargets([])
    setSelected(new Set())
    setSelectMode(false)
    if (images.length === 1) onTrash(images[0])
    else void onBatchTrash(images)
  }

  const confirmEmpty = () => {
    setEmptyConfirm(false)
    void onEmptyTrash()
  }

  const zoomOutLabel = t("缩小网格", "Smaller thumbnails")
  const zoomInLabel = t("放大网格", "Larger thumbnails")
  const uncategorizedLabel = t("未分类", "Uncategorized")
  const emptyTrashLabel = t("清空回收站", "Empty Trash")

  return (
    <div className={cn(selectMode && "pb-40 sm:pb-24")}>
      {activeJob && <GeneratingBanner activeJob={activeJob} elapsed={elapsed} />}

      <div className="mb-3 flex flex-wrap items-center gap-1.5">
          <FilterChip
            active={filter === "all"}
            count={counts.total}
            onClick={() => setFilter("all")}
          >
            {t("全部", "All")}
          </FilterChip>
          <FilterChip
            active={filter === "fav"}
            count={counts.favorites}
            onClick={() => setFilter("fav")}
          >
            {t("收藏", "Favorites")}
          </FilterChip>
          <FilterChip
            active={filter === "uncat"}
            count={counts.uncategorized}
            onClick={() => setFilter("uncat")}
          >
            {uncategorizedLabel}
          </FilterChip>
          <FilterChip
            active={filter === "trash"}
            count={counts.trash}
            onClick={() => setFilter("trash")}
          >
            {t("回收站", "Trash")}
          </FilterChip>
          {categories.map((name) => (
            <FilterChip
              key={name}
              folder
              active={filter === `cat:${name}`}
              count={counts.categoryCounts.get(name) ?? 0}
              onClick={() => setFilter(`cat:${name}`)}
            >
              {name}
            </FilterChip>
          ))}
          <button
            type="button"
            onClick={() => {
              setFolderDraft("")
              setFolderDialog({ mode: "create" })
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
          >
            <FolderPlus className="size-3" />
            {t("新建文件夹", "New folder")}
          </button>
          {filter === "trash" && counts.trash > 0 ? (
            <button
              type="button"
              onClick={() => setEmptyConfirm(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-destructive/30 px-2.5 py-1 text-[11px] text-destructive transition-colors hover:bg-destructive/5"
            >
              <Trash2 className="size-3" />
              {emptyTrashLabel}
            </button>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center overflow-hidden rounded-full border border-border">
            <button
              type="button"
              onClick={() => zoomGrid(-20)}
              aria-label={zoomOutLabel}
              title={zoomOutLabel}
              className="grid size-7 place-items-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ZoomOut className="size-3.5" />
            </button>
            <span className="h-3 w-px bg-border" />
            <button
              type="button"
              onClick={() => zoomGrid(20)}
              aria-label={zoomInLabel}
              title={zoomInLabel}
              className="grid size-7 place-items-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ZoomIn className="size-3.5" />
            </button>
          </div>
          {!selectMode && (
            <button
              type="button"
              onClick={() => setSelectMode(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              <Check className="size-3" />
              {t("多选", "Select")}
            </button>
          )}
        </div>

      {pageCount > 1 && (
        <Pager
          page={safePage}
          pageCount={pageCount}
          total={visible.length}
          onChange={goToPage}
          className="mb-3"
        />
      )}

      {selectMode && (
        <div className="fixed bottom-24 left-1/2 z-40 w-[calc(100%-1.5rem)] max-w-[720px] -translate-x-1/2 rounded-xl border border-primary/30 bg-background/95 p-2 shadow-lg backdrop-blur-md lg:bottom-5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium">
              {t(`已选 ${selectedImages.length} 张`, `${selectedImages.length} selected`)}
            </span>
            {filter === "trash" ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-[11px]"
                  disabled={batchBusy || selectedImages.length === 0}
                  onClick={() => {
                    void (async () => {
                      setBatchBusy(true)
                      try {
                        for (const image of selectedImages) {
                          await onRestore(image)
                        }
                        setSelected(new Set())
                      } finally {
                        setBatchBusy(false)
                      }
                    })()
                  }}
                >
                  <RotateCcw className="size-3" />
                  {t("找回", "Restore")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-[11px]"
                  disabled={selectedImages.length === 0}
                  onClick={downloadSelected}
                >
                  <Download className="size-3" />
                  {t("下载原图", "Download")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="h-7 px-2 text-[11px]"
                  disabled={counts.trash === 0}
                  onClick={() => setEmptyConfirm(true)}
                >
                  <Trash2 className="size-3" />
                  {emptyTrashLabel}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-[11px]"
                  disabled={batchBusy || selectedImages.length === 0}
                  onClick={() => void runBatch(onBatchFavorite)}
                >
                  <Star className="size-3" />
                  {t("收藏", "Favorite")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-[11px]"
                  disabled={batchBusy || selectedImages.length === 0}
                  onClick={openBatchCategory}
                >
                  <Folder className="size-3" />
                  {t("移动文件夹", "Move")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-[11px]"
                  disabled={selectedImages.length === 0}
                  onClick={downloadSelected}
                >
                  <Download className="size-3" />
                  {t("下载原图", "Download")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="h-7 px-2 text-[11px]"
                  disabled={batchBusy || selectedImages.length === 0}
                  onClick={() => requestTrash(selectedImages)}
                >
                  <Trash2 className="size-3" />
                  {t("移至回收站", "Move to Trash")}
                </Button>
              </>
            )}
            <div className="ml-auto flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-[11px]"
                onClick={selectAll}
              >
                {pageCount > 1 ? t("全选本页", "Select this page") : t("全选", "Select all")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-[11px]"
                onClick={() => setSelected(new Set())}
              >
                {t("清空", "Clear")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  setSelectMode(false)
                  setSelected(new Set())
                }}
              >
                <X className="size-3" />
                {t("取消多选", "Done")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {activeFolder && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/20 px-3 py-1.5">
          <Folder className="size-3.5 text-muted-foreground" />
          <span className="truncate text-xs font-medium">{activeFolder}</span>
          <span className="text-[11px] text-muted-foreground">
            {imageCount(counts.categoryCounts.get(activeFolder) ?? 0)}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[11px]"
              onClick={() => {
                setFolderDraft(activeFolder)
                setFolderDialog({ mode: "rename", from: activeFolder })
              }}
            >
              <Pencil className="size-3" />
              {t("重命名", "Rename")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive"
              onClick={() => setFolderToDelete(activeFolder)}
            >
              <Trash2 className="size-3" />
              {t("删除", "Delete")}
            </Button>
          </div>
        </div>
      )}

      {filter === "trash" && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2">
          <Clock className="size-3.5 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">
            {t(
              "回收站中的作品会在 24 小时后从列表中移除。清空回收站会立即清除这些记录。",
              "Images stay in Trash for 24 hours. Emptying Trash removes all entries immediately.",
            )}
          </p>
        </div>
      )}

      {results.length === 0 ? (
        activeJob ? null : (
          <EmptyState />
        )
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-6 py-16 text-center">
          <p className="text-sm text-muted-foreground">
            {filter === "trash"
              ? t("回收站是空的。", "Trash is empty.")
              : t("这个文件夹下还没有作品。", "No images in this folder yet.")}
          </p>
          {filter !== "trash" && (
            <Button
              type="button"
              variant="link"
              onClick={() => setFilter("all")}
              className="mt-1 text-xs"
            >
              {t("查看全部作品", "View all images")}
            </Button>
          )}
        </div>
      ) : (
        <div className="relative">
          <div
            ref={gridRef}
            onPointerDown={beginMarquee}
            onPointerMove={moveMarquee}
            onPointerUp={endMarquee}
            onPointerCancel={() => {
              dragStartRef.current = null
              setMarquee(null)
            }}
            onClickCapture={(event) => {
              if (!suppressClickRef.current) return
              event.preventDefault()
              event.stopPropagation()
              suppressClickRef.current = false
            }}
            className="relative grid gap-4"
            title={t("Ctrl+滚轮 / 双指缩放网格", "Ctrl + scroll or pinch to resize thumbnails")}
            style={{
              touchAction: "pan-y",
              gridTemplateColumns: `repeat(auto-fill, minmax(${gridWidth}px, 1fr))`,
              gridAutoRows: `${CARD_ROW_HEIGHT}px`,
              alignItems: "start",
            }}
          >
            {pageItems.map((image) => (
              <ResultCard
                key={image.url}
                image={image}
                total={visible.length}
                now={nowTick}
                selected={selected.has(imageKey(image))}
                selectMode={selectMode}
                onCardClick={onCardClick}
                onLongPress={enterSelect}
                onPaintSelect={paintSelect}
                onDownload={onDownload}
                onToggleFavorite={onToggleFavorite}
                onOpenCategory={openCategory}
                onTrash={(item) => requestTrash([item])}
                onRestore={(item) => void onRestore(item)}
              />
            ))}
            {marquee && (
              <div
                className="pointer-events-none absolute z-30 rounded-sm border border-primary bg-primary/15"
                style={{
                  left: marquee.x,
                  top: marquee.y,
                  width: marquee.width,
                  height: marquee.height,
                }}
              />
            )}
          </div>
          {pageCount > 1 && (
            <Pager
              page={safePage}
              pageCount={pageCount}
              total={visible.length}
              onChange={goToPage}
              className="mt-4"
            />
          )}
        </div>
      )}

      <Dialog
        open={categoryTargets.length > 0}
        onOpenChange={(open) => {
          if (!open) setCategoryTargets([])
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {categoryTargets.length > 1
                ? t(`移动 ${categoryTargets.length} 张作品`, `Move ${categoryTargets.length} images`)
                : t("移动到文件夹", "Move to folder")}
            </DialogTitle>
            <DialogDescription>
              {t("选择作品所在的文件夹，也可以新建一个文件夹并移动过去。", "Choose a folder or create a new one.")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid max-h-64 gap-1.5 overflow-y-auto pr-1">
            {[UNCATEGORIZED, ...categories].map((name) => {
              const active = categoryTargets[0]?.category === name
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => applyCategory(name)}
                  className={cn(
                    "flex items-center justify-between rounded-md border px-3 py-2 text-left text-sm transition-colors",
                    active
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border bg-card hover:bg-muted",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <Folder className="size-3.5 opacity-60" />
                    {name === UNCATEGORIZED ? uncategorizedLabel : name}
                  </span>
                  {active && <Check className="size-3.5" />}
                </button>
              )
            })}
          </div>
          <div className="flex gap-2">
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  submitDraft()
                }
              }}
              maxLength={20}
              placeholder={t("新建文件夹，例如角色", "New folder name")}
              aria-label={t("新文件夹名称", "New folder name")}
            />
            <Button
              type="button"
              onClick={submitDraft}
              disabled={!draft.trim()}
            >
              {t("新建", "Create")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(folderDialog)}
        onOpenChange={(open) => {
          if (!open) setFolderDialog(null)
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {folderDialog?.mode === "rename" ? t("重命名文件夹", "Rename folder") : t("新建文件夹", "New folder")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "文件夹和作品仅在当前浏览器可见。删除的作品会在回收站保留 24 小时。",
                "Folders and images are visible only in this browser. Deleted images stay in Trash for 24 hours.",
              )}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={folderDraft}
            onChange={(event) => setFolderDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && folderDraft.trim()) {
                event.preventDefault()
                submitFolder()
              }
            }}
            maxLength={20}
            autoFocus
            placeholder={t("文件夹名称，例如角色", "Folder name, e.g. Characters")}
            aria-label={t("文件夹名称", "Folder name")}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setFolderDialog(null)}
            >
              {t("取消", "Cancel")}
            </Button>
            <Button
              type="button"
              onClick={submitFolder}
              disabled={!folderDraft.trim()}
            >
              {folderDialog?.mode === "rename" ? t("保存", "Save") : t("创建", "Create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(folderToDelete)}
        onOpenChange={(open) => {
          if (!open) setFolderToDelete(null)
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="break-words pr-4">
              {folderToDelete
                ? t(`删除文件夹「${folderToDelete}」？`, `Delete folder “${folderToDelete}”?`)
                : t("删除文件夹", "Delete folder")}
            </DialogTitle>
            <DialogDescription>
              {t("文件夹里的作品会移到“未分类”，不会被删除。", "All images in this folder will be kept in Uncategorized.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setFolderToDelete(null)}
            >
              {t("取消", "Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (folderToDelete) {
                  onDeleteFolder(folderToDelete)
                  if (filter === `cat:${folderToDelete}`) setFilter("all")
                }
                setFolderToDelete(null)
              }}
            >
              {t("删除文件夹", "Delete folder")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={trashTargets.length > 0}
        onOpenChange={(open) => {
          if (!open) setTrashTargets([])
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {trashTargets.length > 1
                ? t(`将 ${trashTargets.length} 件作品移至回收站？`, `Move ${trashTargets.length} images to Trash?`)
                : t("移至回收站？", "Move to Trash?")}
            </DialogTitle>
            <DialogDescription>
              {t("可在 24 小时内从回收站找回，过期后无法恢复。", "Images can only be restored from Trash within 24 hours.")}
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-muted/30 p-3">
            <button
              type="button"
              role="switch"
              aria-checked={trashNoPrompt}
              onClick={() => setTrashNoPrompt((value) => !value)}
              className={cn(
                "relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors",
                trashNoPrompt
                  ? "border-primary bg-primary"
                  : "border-border bg-muted",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 size-3.5 rounded-full bg-background shadow-sm transition-all",
                  trashNoPrompt ? "left-[18px]" : "left-0.5",
                )}
              />
            </button>
            <span className="text-xs leading-relaxed">
              {t("不再提示", "Don’t ask again")}
              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                {t(
                  "之后可直接移至回收站。可在首页右上角的个人设置中重新开启提示。",
                  "Skip this confirmation next time. You can turn it back on in settings on the home page.",
                )}
              </span>
            </span>
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setTrashTargets([])}
            >
              {t("取消", "Cancel")}
            </Button>
            <Button type="button" onClick={confirmTrash}>
              {t("移至回收站", "Move to Trash")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={emptyConfirm} onOpenChange={setEmptyConfirm}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("清空回收站？", "Empty Trash?")}</DialogTitle>
            <DialogDescription>
              {t(
                `回收站里的 ${counts.trash} 件作品会被立即清理，无法找回。`,
                `This will remove ${imageCount(counts.trash)} from Trash immediately. You can’t undo this.`,
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEmptyConfirm(false)}
            >
              {t("取消", "Cancel")}
            </Button>
            <Button type="button" variant="destructive" onClick={confirmEmpty}>
              {emptyTrashLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
