import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react"
import { Download, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react"

import type { ResultImage } from "@/components/app/results"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import { locale, t } from "@/lib/i18n"

interface ResultLightboxProps {
  image: ResultImage | null
  onClose: () => void
}

interface Point {
  x: number
  y: number
}

const MIN_SCALE = 0.1
const MAX_SCALE = 6
const LIGHTBOX_WIDTH_KEY = "appmode:lightbox-width"
const MIN_FRAME_WIDTH = 320
const MAX_FRAME_WIDTH = 2200

function maxFrameWidth() {
  return Math.min(
    MAX_FRAME_WIDTH,
    Math.max(MIN_FRAME_WIDTH, window.innerWidth - 24),
  )
}

function clampFrameWidth(width: number) {
  return Math.round(Math.min(Math.max(width, MIN_FRAME_WIDTH), maxFrameWidth()))
}

function maxViewportHeight() {
  return Math.max(
    240,
    Math.min(window.innerHeight * 0.86, window.innerHeight - 110),
  )
}

function readSavedWidth() {
  const saved = Number(window.localStorage.getItem(LIGHTBOX_WIDTH_KEY))
  return Number.isFinite(saved) && saved > 0 ? saved : null
}

function defaultFrameWidth() {
  const preferred =
    window.innerWidth <= 640
      ? window.innerWidth * 0.94
      : Math.max(window.innerWidth / 3, 360)
  return clampFrameWidth(preferred)
}

interface ResizeState {
  pointerId: number
  startX: number
  startY: number
  startWidth: number
  lastWidth: number
  ratio: number
}

export function ResultLightbox({ image, onClose }: ResultLightboxProps) {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [resizing, setResizing] = useState(false)
  const [frameWidth, setFrameWidth] = useState<number | null>(null)
  const [imageHeight, setImageHeight] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const viewportRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const resizeRef = useRef<ResizeState | null>(null)
  const dragRef = useRef<
    { pointerId: number; startX: number; startY: number; origin: Point } | null
  >(null)

  useEffect(() => {
    setScale(1)
    setOffset({ x: 0, y: 0 })
    setDragging(false)
    setResizing(false)
    const preferredWidth = readSavedWidth() ?? defaultFrameWidth()
    setImageHeight(0)
    setViewportHeight(
      Math.max(280, Math.min(window.innerHeight * 0.72, maxViewportHeight())),
    )
    setFrameWidth(clampFrameWidth(preferredWidth))
  }, [image?.jobId, image?.index])

  function measureFrame() {
    const element = imageRef.current
    if (!element || !element.naturalWidth || !element.naturalHeight) return
    const ratio = element.naturalWidth / element.naturalHeight
    const width = clampFrameWidth(
      frameWidth ?? readSavedWidth() ?? defaultFrameWidth(),
    )
    const innerWidth = Math.max(1, width - 2)
    const height = innerWidth / ratio
    const maxViewport = maxViewportHeight()
    setFrameWidth(width)
    setImageHeight(height)
    setViewportHeight(Math.min(height, maxViewport))
    setScale(1)
    setOffset({ x: 0, y: 0 })
  }

  useEffect(() => {
    if (!image) return
    const onResize = () => measureFrame()
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [image])

  function handleWheel(event: ReactWheelEvent<HTMLDivElement>) {
    event.preventDefault()
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const originX = event.clientX - rect.left - rect.width / 2
    const originY = event.clientY - rect.top - rect.height / 2
    const factor = Math.exp(-event.deltaY * 0.0018)
    applyScale(scale * factor, originX, originY)
  }

  function clampPan(point: Point, nextScale = scale): Point {
    const viewport = viewportRef.current
    const element = imageRef.current
    if (!viewport || !element) return { x: 0, y: 0 }
    const viewportWidth = viewport.clientWidth
    const viewportHeight = viewport.clientHeight
    const imageWidth = element.offsetWidth
    const imageHeight = element.offsetHeight
    const maxX = Math.max(0, (imageWidth * nextScale - viewportWidth) / 2)
    const x = Math.max(-maxX, Math.min(maxX, point.x))
    if (imageHeight * nextScale <= viewportHeight) {
      return { x, y: (viewportHeight - imageHeight) / 2 }
    }
    const maxY = (imageHeight * (nextScale - 1)) / 2
    const minY = viewportHeight - (imageHeight * (nextScale + 1)) / 2
    return { x, y: Math.max(minY, Math.min(maxY, point.y)) }
  }

  function applyScale(nextScale: number, originX = 0, originY = 0) {
    const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextScale))
    if (next === scale) return
    const ratio = next / scale
    setOffset((current) =>
      clampPan(
        {
          x: (current.x - originX) * ratio + originX,
          y: (current.y - originY) * ratio + originY,
        },
        next,
      ),
    )
    setScale(next)
  }

  function onPointerDown(event: ReactPointerEvent<HTMLImageElement>) {
    if (event.button !== 0) return
    const viewport = viewportRef.current
    const element = imageRef.current
    if (!viewport || !element) return
    const canDrag =
      scale > MIN_SCALE ||
      element.offsetHeight * scale > viewport.clientHeight + 1
    if (!canDrag) return
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: offset,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLImageElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setOffset(
      clampPan({
        x: drag.origin.x + event.clientX - drag.startX,
        y: drag.origin.y + event.clientY - drag.startY,
      }),
    )
  }

  function endDrag(event: ReactPointerEvent<HTMLImageElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    setDragging(false)
  }

  function resizeTo(width: number) {
    const element = imageRef.current
    if (!element || !element.naturalWidth || !element.naturalHeight) return width
    const next = clampFrameWidth(width)
    const height = Math.max(1, next - 2) / (element.naturalWidth / element.naturalHeight)
    setFrameWidth(next)
    setImageHeight(height)
    setViewportHeight(Math.min(height, maxViewportHeight()))
    setScale(1)
    setOffset({ x: 0, y: 0 })
    return next
  }

  function beginResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const element = imageRef.current
    if (!element) return
    const startWidth = frameWidth ?? element.offsetWidth
    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startWidth,
      lastWidth: startWidth,
      ratio: element.naturalWidth / Math.max(1, element.naturalHeight),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
    setResizing(true)
  }

  function onResizeMove(event: ReactPointerEvent<HTMLDivElement>) {
    const resize = resizeRef.current
    if (!resize || resize.pointerId !== event.pointerId) return
    const dx = event.clientX - resize.startX
    const dy = event.clientY - resize.startY
    const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy * resize.ratio
    resize.lastWidth = resizeTo(resize.startWidth + delta)
  }

  function endResize(event: ReactPointerEvent<HTMLDivElement>) {
    const resize = resizeRef.current
    if (!resize || resize.pointerId !== event.pointerId) return
    resizeRef.current = null
    setResizing(false)
    window.localStorage.setItem(LIGHTBOX_WIDTH_KEY, String(resize.lastWidth))
  }

  const downloadLabel = t("下载原图", "Download original")
  const resizeLabel = t("拖动调整预览大小", "Drag to resize the preview")
  const date = image
    ? new Date(image.created * 1000).toLocaleString(locale, {
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : ""

  const imageWidth = frameWidth ? Math.max(1, frameWidth - 2) : 0
  const scaledHeight = imageHeight * scale
  const canPanY = imageHeight > 0 && scaledHeight > viewportHeight + 1
  const maxY = imageHeight * (scale - 1) / 2
  const minY = viewportHeight - imageHeight * (scale + 1) / 2
  const showTop = canPanY && offset.y < maxY - 1
  const showBottom = canPanY && offset.y > minY + 1
  const maxX = imageWidth * (scale - 1) / 2
  const showLeft = scale > MIN_SCALE && offset.x < maxX - 1
  const showRight = scale > MIN_SCALE && offset.x > -maxX + 1
  const canPan = scale > MIN_SCALE || scaledHeight > viewportHeight + 1

  return (
    <Dialog
      open={Boolean(image)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        style={frameWidth ? { width: `${frameWidth}px` } : undefined}
        className="w-auto max-w-[calc(100vw_-_1.5rem)] gap-0 overflow-hidden border-white/10 bg-[#0b0b0e] p-0 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9)] sm:max-w-[calc(100vw_-_1.5rem)]"
      >
        <DialogTitle className="sr-only">{t("查看生成结果", "View generated image")}</DialogTitle>
        {image && (
          <>
            <div
              ref={viewportRef}
              onWheel={handleWheel}
              style={viewportHeight ? { height: `${viewportHeight}px` } : undefined}
              className="relative mx-auto w-full min-w-0 overflow-hidden bg-black/40"
            >
              <img
                ref={imageRef}
                src={image.url}
                alt={t("生成结果", "Generated image")}
                draggable={false}
                onLoad={measureFrame}
                onDoubleClick={() => applyScale(scale !== 1 ? 1 : 2)}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                className={`mx-auto block h-auto w-full touch-none object-contain select-none ${
                  canPan
                    ? dragging
                      ? "cursor-grabbing"
                      : "cursor-grab"
                    : "cursor-zoom-in"
                }`}
                style={{
                  transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
                  transition: dragging ? "none" : "transform 120ms ease-out",
                }}
              />
              <div
                className="pointer-events-none absolute inset-x-0 top-0 z-10 h-10 bg-gradient-to-b from-black/45 via-black/15 to-transparent transition-opacity duration-200"
                style={{ opacity: showTop ? 1 : 0 }}
              />
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-10 bg-gradient-to-t from-black/45 via-black/15 to-transparent transition-opacity duration-200"
                style={{ opacity: showBottom ? 1 : 0 }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 left-0 z-10 w-7 bg-gradient-to-r from-black/40 to-transparent transition-opacity duration-200"
                style={{ opacity: showLeft ? 1 : 0 }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 z-10 w-7 bg-gradient-to-l from-black/40 to-transparent transition-opacity duration-200"
                style={{ opacity: showRight ? 1 : 0 }}
              />
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 py-3 pl-4 pr-9">
              <div className="flex min-w-0 items-center gap-2 text-[11px] text-white/60">
                <span className="truncate">{t("原图", "Original")} · {date}</span>
                <span className="text-white/25">·</span>
                <span className="tabular-nums text-white/45">
                  {Math.round(scale * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="secondary"
                  aria-label={t("缩小", "Zoom out")}
                  disabled={scale <= MIN_SCALE}
                  onClick={() => applyScale(scale / 1.35)}
                  className="border border-white/10 bg-white/[0.06] text-white hover:bg-white/15 disabled:opacity-40"
                >
                  <ZoomOut className="size-4" />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="secondary"
                  aria-label={t("恢复原始大小", "Reset zoom")}
                  disabled={scale === MIN_SCALE && offset.x === 0 && offset.y === 0}
                  onClick={() => {
                    setScale(1)
                    setOffset({ x: 0, y: 0 })
                  }}
                  className="border border-white/10 bg-white/[0.06] text-white hover:bg-white/15 disabled:opacity-40"
                >
                  <RotateCcw className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="secondary"
                  aria-label={t("放大", "Zoom in")}
                  disabled={scale >= MAX_SCALE}
                  onClick={() => applyScale(scale * 1.35)}
                  className="border border-white/10 bg-white/[0.06] text-white hover:bg-white/15 disabled:opacity-40"
                >
                  <ZoomIn className="size-4" />
                </Button>
                <Button
                  asChild
                  size="icon-sm"
                  variant="secondary"
                  title={downloadLabel}
                  className="ml-1 border border-white/10 bg-white/[0.08] text-white hover:bg-white/15"
                >
                  <a
                    href={image.url}
                    download={`comfy-web-${image.jobId}-${image.index + 1}.png`}
                    aria-label={downloadLabel}
                  >
                    <Download className="size-4" />
                  </a>
                </Button>
                <DialogClose asChild>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="secondary"
                    aria-label={t("关闭", "Close")}
                    className="border border-white/10 bg-white/[0.08] text-white hover:bg-white/15"
                  >
                    <X className="size-4" />
                  </Button>
                </DialogClose>
              </div>
            </div>
            <div
              role="separator"
              aria-label={resizeLabel}
              title={resizeLabel}
              onPointerDown={beginResize}
              onPointerMove={onResizeMove}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              className={`absolute bottom-0 right-0 z-30 hidden h-6 w-6 cursor-nwse-resize touch-none items-end justify-end p-1.5 lg:flex ${
                resizing ? "bg-white/10" : ""
              }`}
            >
              <span className="pointer-events-none block size-2 border-b border-r border-white/50" />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
