import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react"
import { ArrowLeft, CircleAlert, Loader2, RefreshCw, SlidersHorizontal, Sparkles, X } from "lucide-react"
import { toast } from "sonner"

import { BrandIcon } from "@/components/app/brand-icon"
import { ComfyBadge, ComfyWarning } from "@/components/app/comfy-status"
import { GeneratorForm } from "@/components/app/generator-form"
import { ResultLightbox } from "@/components/app/result-lightbox"
import { Results, type ResultImage } from "@/components/app/results"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ApiError,
  createFolder,
  deleteFolder,
  emptyTrash,
  generate,
  getFolders,
  getJob,
  getJobs,
  getWorkflow,
  imageUrl,
  renameFolder,
  restoreImage,
  trashImage,
  updateJob,
  type AppConfig,
  type AppField,
  type FieldValue,
  type Job,
} from "@/lib/api"
import { useComfyHealth } from "@/lib/comfy-health"
import { isPartEnabled, rulesFor, visibleFields } from "@/lib/conditions"
import { locale, t } from "@/lib/i18n"
import { localizedConfig, serverMessage } from "@/lib/messages"
import {
  defaultValues,
  makePreset,
  presetValues,
  readPresets,
  writePresets,
  type Preset,
} from "@/lib/presets"
import { RouterLink } from "@/lib/router"
import { readCachedSite } from "@/lib/site-cache"
import { cn } from "@/lib/utils"

const SESSION_MAX_AGE = 24 * 60 * 60 * 1000

type FormValues = Record<string, FieldValue>
type ValidationErrors = Record<string, [zh: string, en: string]>

const HISTORY_LIMIT = 100
const COALESCE_MS = 800
const EDGE_SWIPE_WIDTH = 28
const EDGE_SWIPE_DISTANCE = 56

interface FormSnapshot {
  values: FormValues
  presets?: Preset[]
}

interface FormState {
  values: FormValues
  presets: Preset[]
  past: FormSnapshot[]
  future: FormSnapshot[]
  lastKey: string | null
  lastAt: number
}

type FormAction =
  | { type: "load"; values: FormValues; presets: Preset[] }
  | {
      type: "change"
      key: string
      value: FieldValue
      at: number
      coalesce?: boolean
    }
  | { type: "replace"; values: FormValues }
  | { type: "reset"; values: FormValues }
  | { type: "importPresets"; values: FormValues; presets: Preset[] }
  | { type: "addPreset"; preset: Preset }
  | { type: "deletePreset"; id: string }
  | { type: "undo" }
  | { type: "redo" }

function sameValues(a: FormValues, b: FormValues) {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.is(a[key], b[key]))
}

function formReducer(state: FormState, action: FormAction): FormState {
  if (action.type === "load") {
    return {
      values: action.values,
      presets: action.presets,
      past: [],
      future: [],
      lastKey: null,
      lastAt: 0,
    }
  }
  if (action.type === "change") {
    if (Object.is(state.values[action.key], action.value)) return state
    const coalesce =
      action.coalesce !== false &&
      state.lastKey === action.key &&
      action.at - state.lastAt <= COALESCE_MS
    const past = coalesce
      ? state.past
      : [...state.past.slice(-(HISTORY_LIMIT - 1)), { values: state.values }]
    return {
      values: { ...state.values, [action.key]: action.value },
      presets: state.presets,
      past,
      future: [],
      lastKey: action.key,
      lastAt: action.at,
    }
  }
  if (action.type === "replace" || action.type === "reset") {
    if (sameValues(state.values, action.values)) return state
    return {
      ...state,
      values: action.values,
      past: [...state.past.slice(-(HISTORY_LIMIT - 1)), { values: state.values }],
      future: [],
      lastKey: null,
      lastAt: 0,
    }
  }
  if (action.type === "importPresets") {
    return {
      ...state,
      values: action.values,
      presets: action.presets,
      past: [
        ...state.past.slice(-(HISTORY_LIMIT - 1)),
        { values: state.values, presets: state.presets },
      ],
      future: [],
      lastKey: null,
      lastAt: 0,
    }
  }
  if (action.type === "addPreset") {
    return {
      ...state,
      presets: [
        ...state.presets.filter((preset) => preset.name !== action.preset.name),
        action.preset,
      ].slice(-50),
    }
  }
  if (action.type === "deletePreset") {
    return {
      ...state,
      presets: state.presets.filter((preset) => preset.id !== action.id),
    }
  }
  if (action.type === "undo") {
    if (state.past.length === 0) return state
    const previous = state.past[state.past.length - 1]
    return {
      ...state,
      values: previous.values,
      presets: previous.presets ?? state.presets,
      past: state.past.slice(0, -1),
      future: [
        {
          values: state.values,
          ...(previous.presets ? { presets: state.presets } : {}),
        },
        ...state.future,
      ].slice(0, HISTORY_LIMIT),
      lastKey: null,
      lastAt: 0,
    }
  }
  if (state.future.length === 0) return state
  const next = state.future[0]
  return {
    ...state,
    values: next.values,
    presets: next.presets ?? state.presets,
    past: [
      ...state.past.slice(-(HISTORY_LIMIT - 1)),
      {
        values: state.values,
        ...(next.presets ? { presets: state.presets } : {}),
      },
    ],
    future: state.future.slice(1),
    lastKey: null,
    lastAt: 0,
  }
}

function imageCount(count: number) {
  const number = count.toLocaleString(locale)
  return t(`${number} 张`, `${number} ${count === 1 ? "image" : "images"}`)
}

function activeJobKey(workflowId: string) {
  return `appmode:active-job:${workflowId}`
}

function readStored<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function initialValues(config: AppConfig): FormValues {
  const saved = readStored<FormValues>(`appmode:form:${config.id}`)
  const values: FormValues = {}
  for (const field of config.fields) {
    let candidate = saved?.[field.key]
    if (
      typeof candidate !== "string" &&
      typeof candidate !== "number" &&
      typeof candidate !== "boolean"
    ) {
      for (const previous of field.previous_keys ?? []) {
        candidate = saved?.[previous]
        if (
          typeof candidate === "string" ||
          typeof candidate === "number" ||
          typeof candidate === "boolean"
        ) {
          break
        }
      }
    }
    if (
      typeof candidate === "string" ||
      typeof candidate === "number" ||
      typeof candidate === "boolean"
    ) {
      values[field.key] = candidate
    } else {
      values[field.key] =
        field.default ?? (field.type === "bool" ? false : "")
    }
  }
  return values
}

function optionValues(field: AppField) {
  return (field.options ?? []).map((option) =>
    typeof option === "string" ? option : option.value,
  )
}

function validate(config: AppConfig, values: FormValues) {
  const errors: ValidationErrors = {}
  const rules = rulesFor(config)
  for (const field of visibleFields(config.fields, values, rules)) {
    if (field.type === "bool") continue
    if (!isPartEnabled(field, "control", values, rules)) continue
    const raw = values[field.key]
    const text = raw === undefined || raw === null ? "" : String(raw).trim()

    if (!text) {
      if (field.required) {
        errors[field.key] = ["请填写这一项。", "This field is required."]
      } else if (field.type === "select" && field.options?.length && !field.tree) {
        errors[field.key] = ["请选择一个选项。", "Select an option."]
      } else if (field.type === "int" || field.type === "float") {
        errors[field.key] = ["请输入数值。", "Enter a number."]
      }
      continue
    }

    if (field.type === "int" || field.type === "float" || field.type === "seed") {
      const number = Number(text)
      if (!Number.isFinite(number)) {
        errors[field.key] =
          field.type === "int" || field.type === "seed"
            ? ["请输入整数。", "Enter a whole number."]
            : ["请输入数字。", "Enter a number."]
        continue
      }
      if (
        (field.type === "int" || field.type === "seed") &&
        !Number.isInteger(number)
      ) {
        errors[field.key] = ["请输入整数。", "Enter a whole number."]
        continue
      }
      const random = field.type === "seed"
      if (!(random && text === "-1")) {
        if (field.min !== undefined && number < field.min) {
          errors[field.key] = [`不能小于 ${field.min}。`, `Enter ${field.min} or more.`]
          continue
        }
        if (field.max !== undefined && number > field.max) {
          errors[field.key] = [`不能大于 ${field.max}。`, `Enter ${field.max} or less.`]
          continue
        }
      }
    }

    if (
      field.type === "select" &&
      field.options?.length &&
      !field.tree &&
      !optionValues(field).includes(text)
    ) {
      errors[field.key] = ["请选择一个有效选项。", "Select a valid option."]
    }
  }
  return errors
}

function toPayload(fields: AppField[], values: FormValues) {
  const payload: FormValues = {}
  for (const field of fields) {
    const raw = values[field.key] ?? ""
    const text = String(raw).trim()
    if (field.type === "seed" && text === "") {
      payload[field.key] = -1
    } else if (field.type === "int" || field.type === "seed") {
      payload[field.key] = Math.trunc(Number(String(raw)))
    } else if (field.type === "float") {
      payload[field.key] = Number.parseFloat(String(raw))
    } else if (field.type === "bool") {
      payload[field.key] = Boolean(raw)
    } else {
      payload[field.key] = String(raw)
    }
  }
  return payload
}

export function WorkflowPage({ workflowId }: { workflowId: string }) {
  const [rawConfig, setConfig] = useState<AppConfig | null>(null)
  const config = useMemo(() => rawConfig && localizedConfig(rawConfig), [rawConfig, locale])
  const [form, dispatch] = useReducer(formReducer, {
    values: {},
    presets: [],
    past: [],
    future: [],
    lastKey: null,
    lastAt: 0,
  })
  const values = form.values
  const [errors, setErrors] = useState<ValidationErrors>({})
  const fieldErrors = useMemo(
    () => Object.fromEntries(Object.entries(errors).map(([key, message]) => [key, t(...message)])),
    [errors, locale],
  )
  const [loadError, setLoadError] = useState<Error | null>(null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const [job, setJob] = useState<Job | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const { status, checkHealth } = useComfyHealth()
  const [refreshing, setRefreshing] = useState(false)
  const [activeImage, setActiveImage] = useState<ResultImage | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [leftWidth, setLeftWidth] = useState(() =>
    Math.round(Math.min(720, Math.max(340, window.innerWidth * 0.46))),
  )
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)

  useEffect(() => {
    if (!settingsOpen) return
    const media = window.matchMedia("(min-width: 1024px)")
    const closeOnDesktop = () => {
      if (media.matches) setSettingsOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSettingsOpen(false)
    }
    const previousOverflow = document.body.style.overflow
    if (!media.matches) document.body.style.overflow = "hidden"
    media.addEventListener("change", closeOnDesktop)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      media.removeEventListener("change", closeOnDesktop)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [settingsOpen])

  useEffect(() => {
    if (settingsOpen || activeImage) return

    let start: { x: number; y: number } | null = null

    const onStart = (event: TouchEvent) => {
      if (window.innerWidth >= 1024) {
        start = null
        return
      }
      if (event.touches.length !== 1) {
        start = null
        return
      }
      const touch = event.touches[0]
      if (window.innerWidth - touch.clientX > EDGE_SWIPE_WIDTH) {
        start = null
        return
      }
      start = { x: touch.clientX, y: touch.clientY }
    }

    const onMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) return
      const touch = event.touches[0]
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      if (Math.abs(dy) > Math.abs(dx) + 8) {
        start = null
        return
      }
      if (dx < -8) event.preventDefault()
      if (dx <= -EDGE_SWIPE_DISTANCE && Math.abs(dy) < 90) {
        setSettingsOpen(true)
        start = null
      }
    }

    const onEnd = () => {
      start = null
    }

    document.addEventListener("touchstart", onStart, { passive: true })
    document.addEventListener("touchmove", onMove, { passive: false })
    document.addEventListener("touchend", onEnd)
    document.addEventListener("touchcancel", onEnd)
    return () => {
      document.removeEventListener("touchstart", onStart)
      document.removeEventListener("touchmove", onMove)
      document.removeEventListener("touchend", onEnd)
      document.removeEventListener("touchcancel", onEnd)
    }
  }, [settingsOpen, activeImage])

  const refreshJobs = useCallback(async () => {
    try {
      const result = await getJobs(workflowId)
      setJobs(result.jobs)
    } catch {
      // A stale gallery is better than an error toast on every refresh.
    }
  }, [workflowId])

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const [nextConfig, jobList, folderList] = await Promise.all([
          getWorkflow(workflowId),
          getJobs(workflowId),
          getFolders(workflowId),
        ])
        if (cancelled) return
        setConfig(nextConfig.config)
        dispatch({
          type: "load",
          values: initialValues(nextConfig.config),
          presets: readPresets(nextConfig.config.id),
        })
        setJobs(jobList.jobs)
        setFolders(folderList.folders)
        const stored = readStored<{ id: string; at: number }>(
          activeJobKey(workflowId),
        )
        if (
          stored &&
          typeof stored.id === "string" &&
          typeof stored.at === "number" &&
          Date.now() - stored.at < SESSION_MAX_AGE
        ) {
          try {
            const restored = (await getJob(stored.id)).job
            if (cancelled) return
            setJob(restored)
            if (restored.state === "done" || restored.state === "error") {
              window.localStorage.removeItem(activeJobKey(workflowId))
            }
          } catch {
            window.localStorage.removeItem(activeJobKey(workflowId))
          }
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error : new Error())
        }
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [workflowId])

  useEffect(() => {
    if (!config) return
    const brand = readCachedSite()?.brand
    document.title = brand ? `${config.title} · ${brand}` : config.title
  }, [config])

  useEffect(() => {
    if (!rawConfig) return
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          `appmode:form:${rawConfig.id}`,
          JSON.stringify(values),
        )
      } catch {
        // Storage can be full or disabled; losing drafts is acceptable.
      }
    }, 300)
    return () => window.clearTimeout(timer)
  }, [rawConfig, values])

  useEffect(() => {
    if (!rawConfig) return
    writePresets(rawConfig.id, form.presets)
  }, [rawConfig, form.presets])

  useEffect(() => {
    if (!job) {
      setElapsed(0)
      return
    }
    if (job.state !== "queued" && job.state !== "running") {
      setElapsed(0)
      return
    }
    const update = () =>
      setElapsed(Math.max(0, Math.floor(Date.now() / 1000 - job.created)))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [job])

  useEffect(() => {
    if (!job || (job.state !== "queued" && job.state !== "running")) return
    let cancelled = false
    let timer = 0

    const poll = async () => {
      try {
        const next = (await getJob(job.id)).job
        if (cancelled) return
        setJob(next)
        if (next.state === "done") {
          window.localStorage.removeItem(activeJobKey(workflowId))
          const count = imageCount(next.outputs.length)
          toast.success(t("生成完成", "Generation complete"), {
            description: t(
              `已将 ${count}作品添加到生成结果。`,
              `Added ${count} to your results.`,
            ),
          })
          void refreshJobs()
          checkHealth()
        } else if (next.state === "error") {
          checkHealth()
          window.localStorage.removeItem(activeJobKey(workflowId))
          toast.error(t("生成失败", "Generation failed"), {
            description: next.errors[0] && serverMessage(next.errors[0]),
          })
        } else {
          timer = window.setTimeout(poll, 1200)
        }
      } catch (error) {
        if (cancelled) return
        toast.error(
          error instanceof Error ? error.message : t("查询任务状态失败。", "Could not check job status."),
        )
        timer = window.setTimeout(poll, 2500)
      }
    }

    timer = window.setTimeout(poll, 900)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [job, refreshJobs, checkHealth])

  const activeJob =
    job && (job.state === "queued" || job.state === "running") ? job : null

  const results = useMemo<ResultImage[]>(() => {
    const seen = new Set<string>()
    const items: ResultImage[] = []
    if (job?.state === "done") {
      job.outputs.forEach((output, index) => {
        if (output.deleted || output.trash_purged) return
        const url = imageUrl(job.id, index)
        if (seen.has(url)) return
        seen.add(url)
        items.push({
          url,
          jobId: job.id,
          index,
          created: job.created,
          favorite: Boolean(job.favorite),
          category: job.category || "未分类",
          trashedAt: output.trashed_at ? Number(output.trashed_at) : null,
          fresh: true,
        })
      })
    }
    for (const summary of jobs) {
      ;(summary.outputs ?? []).forEach((output, index) => {
        if (output.deleted || output.trash_purged) return
        const url = imageUrl(summary.id, index)
        if (seen.has(url)) return
        seen.add(url)
        items.push({
          url,
          jobId: summary.id,
          index,
          created: summary.created,
          favorite: Boolean(summary.favorite),
          category: summary.category || "未分类",
          trashedAt: output.trashed_at ? Number(output.trashed_at) : null,
        })
      })
    }
    items.sort((a, b) => b.created - a.created || a.index - b.index)
    return items
  }, [job, jobs])

  const clearError = (key: string) => {
    setErrors((previous) => {
      if (!previous[key]) return previous
      const next = { ...previous }
      delete next[key]
      return next
    })
  }

  const handleChange = (key: string, value: FieldValue) => {
    dispatch({ type: "change", key, value, at: Date.now() })
    clearError(key)
  }

  const handleRestoreDefault = (key: string, value: FieldValue) => {
    dispatch({
      type: "change",
      key,
      value,
      at: Date.now(),
      coalesce: false,
    })
    clearError(key)
  }

  const handleApplyPreset = (values: FormValues) => {
    if (!config) return
    dispatch({ type: "replace", values: presetValues(config, values) })
    setErrors({})
  }

  const handleImportShare = (next: FormValues) => {
    dispatch({ type: "replace", values: next })
    setErrors({})
  }

  const handleSavePreset = (name: string) => {
    if (!config) return
    dispatch({ type: "addPreset", preset: makePreset(config, name, values) })
    toast.success(t("预设已保存", "Preset saved"))
  }

  const handleImportPresets = (incoming: Preset[]) => {
    if (!config || incoming.length === 0) return
    let next = form.presets
    for (const preset of incoming) {
      next = [
        ...next.filter((item) => item.name !== preset.name),
        preset,
      ].slice(-50)
    }
    dispatch({
      type: "importPresets",
      values: presetValues(config, incoming[0].values),
      presets: next,
    })
    setErrors({})
    const count = incoming.length.toLocaleString(locale)
    toast.success(
      t(`已导入 ${count} 个预设`, `Imported ${count} ${incoming.length === 1 ? "preset" : "presets"}`),
      {
        description: t(
          "可用撤销恢复导入前的参数与预设。",
          "Use Undo to restore your previous settings and presets.",
        ),
      },
    )
  }

  const handleDeletePreset = (id: string) => {
    dispatch({ type: "deletePreset", id })
  }

  const handleReset = () => {
    if (!config) return
    dispatch({ type: "reset", values: defaultValues(config) })
    setErrors({})
    toast.success(t("已恢复默认参数", "Default settings restored"))
  }

  const handleUndo = useCallback(() => {
    dispatch({ type: "undo" })
    setErrors({})
  }, [])

  const handleRedo = useCallback(() => {
    dispatch({ type: "redo" })
    setErrors({})
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.defaultPrevented ||
        event.isComposing
      ) {
        return
      }
      const key = event.key.toLowerCase()
      if (key !== "z" && key !== "y") return
      event.preventDefault()
      if (key === "y" || event.shiftKey) {
        handleRedo()
      } else {
        handleUndo()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [handleUndo, handleRedo])

  const handleSubmit = async () => {
    if (!config || submitting || activeJob || !status.ready) return
    const nextErrors = validate(config, values)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) {
      setSettingsOpen(true)
      toast.error(t("请先检查表单", "Check your settings"), {
        description: t(...Object.values(nextErrors)[0]),
      })
      return
    }

    setSubmitting(true)
    try {
      const fields = visibleFields(config.fields, values, rulesFor(config))
      const visibleKeys = new Set(fields.map((field) => field.key))
      const payloadValues = { ...values }
      for (const field of config.fields) {
        if (!visibleKeys.has(field.key)) {
          payloadValues[field.key] =
            field.default ?? (field.type === "bool" ? false : "")
        }
      }
      const { job: nextJob } = await generate(
        workflowId,
        toPayload(fields, payloadValues),
      )
      setJob(nextJob)
      setSettingsOpen(false)
      window.localStorage.setItem(
        activeJobKey(workflowId),
        JSON.stringify({ id: nextJob.id, at: Date.now() }),
      )
    } catch (error) {
      checkHealth()
      toast.error(
        error instanceof Error ? error.message : t("提交任务失败。", "Could not submit the job."),
      )
    } finally {
      setSubmitting(false)
    }
  }

  const handleDownload = (image: ResultImage) => {
    const anchor = document.createElement("a")
    anchor.href = image.url
    anchor.download = `comfy-web-${image.jobId.slice(0, 8)}-${image.index + 1}.png`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }

  const replaceJob = (updated: Job) => {
    setJob((previous) => (previous?.id === updated.id ? updated : previous))
    setJobs((previous) =>
      previous.map((item) => (item.id === updated.id ? updated : item)),
    )
  }

  const handleToggleFavorite = async (image: ResultImage) => {
    try {
      const result = await updateJob(image.jobId, {
        favorite: !image.favorite,
      })
      replaceJob(result.job)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("收藏失败。", "Could not update favorites."))
    }
  }

  const handleSetCategory = async (image: ResultImage, category: string) => {
    if (category === image.category) return
    try {
      const result = await updateJob(image.jobId, { category })
      replaceJob(result.job)
      if (category !== "未分类" && !folders.includes(category)) {
        setFolders((previous) => [...previous, category])
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("移动失败。", "Could not move the image."))
    }
  }

  const handleCreateFolder = async (name: string) => {
    try {
      const result = await createFolder(workflowId, name)
      setFolders(result.folders)
      toast.success(t("文件夹已创建", "Folder created"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("创建文件夹失败。", "Could not create the folder."))
    }
  }

  const handleRenameFolder = async (from: string, to: string) => {
    if (from === to) return
    try {
      const result = await renameFolder(workflowId, from, to)
      setFolders(result.folders)
      await refreshJobs()
      toast.success(t("文件夹已重命名", "Folder renamed"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("重命名失败。", "Could not rename the folder."))
    }
  }

  const handleDeleteFolder = async (name: string) => {
    try {
      const result = await deleteFolder(workflowId, name)
      setFolders(result.folders)
      await refreshJobs()
      toast.success(t("文件夹已删除", "Folder deleted"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("删除文件夹失败。", "Could not delete the folder."))
    }
  }

  const handleTrashImage = async (image: ResultImage) => {
    try {
      const result = await trashImage(image.jobId, image.index)
      setActiveImage(null)
      replaceJob(result.job)
      toast.success(t("已移至回收站，24 小时内可找回", "Moved to Trash. You can restore it within 24 hours."))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("移至回收站失败。", "Could not move the image to Trash."))
    }
  }

  const handleRestoreImage = async (image: ResultImage) => {
    try {
      const result = await restoreImage(image.jobId, image.index)
      replaceJob(result.job)
      toast.success(t("已找回", "Image restored"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("找回失败。", "Could not restore the image."))
    }
  }

  const refreshCurrentJob = async () => {
    if (!job) return
    try {
      const result = await getJob(job.id)
      setJob(result.job)
    } catch {
      setJob(null)
    }
  }

  const handleEmptyTrash = async () => {
    try {
      const result = await emptyTrash(workflowId)
      setActiveImage(null)
      await refreshJobs()
      await refreshCurrentJob()
      const count = imageCount(result.removed)
      toast.success(
        result.removed > 0
          ? t(`已清理 ${count}回收站作品`, `Removed ${count} from Trash`)
          : t("回收站已经是空的", "Trash is already empty"),
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("清空回收站失败。", "Could not empty Trash."))
    }
  }

  const handleBatchFavorite = async (images: ResultImage[]) => {
    const targets = images.filter((image) => !image.favorite)
    if (targets.length === 0) {
      toast.success(t("选中的作品都已收藏", "All selected images are already in Favorites"))
      return
    }
    try {
      for (const image of targets) {
        const result = await updateJob(image.jobId, { favorite: true })
        replaceJob(result.job)
      }
      const count = imageCount(targets.length)
      toast.success(t(`已收藏 ${count}`, `Added ${count} to Favorites`))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("批量收藏失败。", "Could not add all selected images to Favorites."))
    }
  }

  const handleBatchMove = async (images: ResultImage[], category: string) => {
    const targets = images.filter((image) => image.category !== category)
    if (targets.length === 0) {
      toast.success(t("选中的作品已经在这个文件夹里", "All selected images are already in this folder"))
      return
    }
    try {
      for (const image of targets) {
        const result = await updateJob(image.jobId, { category })
        replaceJob(result.job)
      }
      if (category !== "未分类" && !folders.includes(category)) {
        setFolders((previous) => [...previous, category])
      }
      const folder = category === "未分类" ? t("未分类", "Uncategorized") : category
      const count = imageCount(targets.length)
      toast.success(t(`已移动 ${count}到「${folder}」`, `Moved ${count} to “${folder}”`))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("批量移动失败。", "Could not move all selected images."))
    }
  }

  const handleBatchTrash = async (images: ResultImage[]) => {
    try {
      for (const image of images) {
        await trashImage(image.jobId, image.index)
      }
      setActiveImage(null)
      await refreshJobs()
      await refreshCurrentJob()
      const count = imageCount(images.length)
      toast.success(t(`已将 ${count}作品移至回收站`, `Moved ${count} to Trash`))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("批量移动失败。", "Could not move all selected images to Trash."))
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    checkHealth()
    await refreshJobs()
    setRefreshing(false)
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = { startX: event.clientX, startWidth: leftWidth }
    event.currentTarget.setPointerCapture(event.pointerId)
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"
  }

  const resize = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const width = Math.min(
      720,
      Math.max(340, drag.startWidth + event.clientX - drag.startX),
    )
    setLeftWidth(width)
  }

  const stopResize = () => {
    dragRef.current = null
    document.body.style.cursor = ""
    document.body.style.userSelect = ""
  }

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-border bg-background">
        <div className="mx-auto flex h-16 w-full max-w-[1480px] items-center gap-3 px-5 md:px-8">
          <RouterLink
            to="/"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span className="sr-only sm:not-sr-only">{t("全部工作流", "All workflows")}</span>
          </RouterLink>
          <BrandIcon />
          {config ? (
            <div className="min-w-0">
              <h1 className="truncate text-[15px] font-semibold tracking-tight">
                {config.title}
              </h1>
              <p className="truncate text-[11px] text-muted-foreground">
                {config.subtitle ?? ""}
              </p>
            </div>
          ) : (
            <div className="grid gap-2" aria-hidden>
              <Skeleton className="h-3.5 w-32 bg-muted" />
              <Skeleton className="h-2.5 w-24 bg-muted" />
            </div>
          )}
          <div className="ml-auto hidden sm:flex">
            <ComfyBadge status={status} />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1480px] px-5 pt-7 pb-28 md:px-8 md:pt-9 lg:pb-8">
        <ComfyWarning status={status} className="mb-6" />
        {loadError ? (
          <div className="mx-auto mt-24 max-w-md rounded-2xl border border-white/10 bg-card/70 p-8 text-center shadow-2xl">
            <div className="mx-auto grid size-12 place-items-center rounded-xl bg-destructive/10">
              <CircleAlert className="size-5 text-destructive" />
            </div>
            <h2 className="mt-4 text-base font-medium">{t("无法加载页面", "Could not load the page")}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {loadError instanceof ApiError
                ? serverMessage(loadError.rawMessage)
                : loadError.message || t("无法连接到服务。", "Unable to connect to the server.")}
            </p>
            <Button
              type="button"
              className="mt-6"
              onClick={() => window.location.reload()}
            >
              {t("重新加载", "Reload")}
            </Button>
          </div>
        ) : !config ? (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(340px,400px)_minmax(0,1fr)] xl:gap-8">
            <Skeleton className="h-[560px] rounded-2xl bg-white/[0.03]" />
            <div className="space-y-5">
              <Skeleton className="h-9 w-48 bg-white/[0.03]" />
              <Skeleton className="h-[440px] rounded-2xl bg-white/[0.03]" />
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-0">
            {settingsOpen && (
              <button
                type="button"
                aria-label={t("关闭生成设置", "Close generation settings")}
                onClick={() => setSettingsOpen(false)}
                className="fixed inset-0 z-40 bg-black/55 backdrop-blur-sm lg:hidden"
              />
            )}
            <div
              id="settings-panel"
              className={cn(
                "fixed inset-y-0 right-0 z-50 w-[min(92vw,420px)] overflow-y-auto border-l border-border bg-background p-3 pb-24 shadow-2xl transition-transform duration-200 lg:static lg:z-auto lg:w-[var(--left-width)] lg:overflow-visible lg:border-0 lg:bg-transparent lg:p-0 lg:pr-3 lg:pb-0 lg:shadow-none lg:transition-none",
                settingsOpen
                  ? "pointer-events-auto translate-x-0"
                  : "pointer-events-none translate-x-full lg:pointer-events-auto lg:translate-x-0",
              )}
              style={{ "--left-width": `${leftWidth}px` } as CSSProperties}
            >
              <GeneratorForm
                config={config}
                values={values}
                errors={fieldErrors}
                active={Boolean(activeJob)}
                submitting={submitting}
                status={status}
                canUndo={form.past.length > 0}
                canRedo={form.future.length > 0}
                presets={form.presets}
                onChange={handleChange}
                onRestoreDefault={handleRestoreDefault}
                onApplyPreset={handleApplyPreset}
                onSavePreset={handleSavePreset}
                onImportPresets={handleImportPresets}
                onImportShare={handleImportShare}
                onDeletePreset={handleDeletePreset}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onReset={handleReset}
                onSubmit={handleSubmit}
                onClose={() => setSettingsOpen(false)}
              />
            </div>

            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("调整参数面板宽度", "Resize the settings panel")}
              onPointerDown={startResize}
              onPointerMove={resize}
              onPointerUp={stopResize}
              onPointerCancel={stopResize}
              className="group hidden w-3 shrink-0 cursor-col-resize touch-none items-center justify-center self-stretch lg:flex"
            >
              <div className="h-full w-px bg-border transition-colors group-hover:bg-primary/50" />
            </div>

            <section className="min-w-0 flex-1 lg:pl-3">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-semibold tracking-tight">
                      {t("生成结果", "Results")}
                    </h2>
                    {results.length > 0 && (
                      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                        {results.length.toLocaleString(locale)}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
                    {t(
                      "作品仅当前浏览器可见。所有作品默认长期保留，删除后可在回收站保留 24 小时。",
                      "Only this browser can access your images. They stay here until deleted, then remain in Trash for 24 hours.",
                    )}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void refresh()}
                  disabled={refreshing}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <RefreshCw
                    className={cn("size-3.5", refreshing && "animate-spin")}
                  />
                  {t("刷新", "Refresh")}
                </Button>
              </div>

              {job?.state === "error" && (
                <div className="mb-5 flex items-start gap-3 rounded-xl border border-destructive/25 bg-destructive/[0.08] p-4">
                  <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{t("生成失败", "Generation failed")}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {job.errors[0]
                        ? serverMessage(job.errors[0])
                        : t("请检查 ComfyUI 日志。", "Check the ComfyUI log.")}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!status.ready || submitting}
                      onClick={() => void handleSubmit()}
                    >
                      {t("重试", "Retry")}
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("关闭", "Close")}
                      onClick={() => setJob(null)}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                </div>
              )}

              <Results
                results={results}
                folders={folders}
                activeJob={activeJob}
                elapsed={elapsed}
                onOpen={setActiveImage}
                onDownload={handleDownload}
                onToggleFavorite={handleToggleFavorite}
                onSetCategory={handleSetCategory}
                onTrash={handleTrashImage}
                onRestore={handleRestoreImage}
                onEmptyTrash={handleEmptyTrash}
                onBatchFavorite={handleBatchFavorite}
                onBatchMove={handleBatchMove}
                onBatchTrash={handleBatchTrash}
                onCreateFolder={handleCreateFolder}
                onRenameFolder={handleRenameFolder}
                onDeleteFolder={handleDeleteFolder}
              />
            </section>
          </div>
        )}
      </main>

      {config && !loadError && !activeImage && (
        <div className="fixed inset-x-0 bottom-0 z-[60] border-t border-border bg-background/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
          <div className="mx-auto grid max-w-lg grid-cols-[minmax(0,0.85fr)_minmax(0,1.6fr)] gap-2">
            <Button
              type="button"
              variant="secondary"
              className="h-11 gap-1.5 px-2 text-[13px] sm:gap-2 sm:text-sm"
              onClick={() => setSettingsOpen((open) => !open)}
            >
              {settingsOpen ? (
                <X className="size-4" />
              ) : (
                <SlidersHorizontal className="size-4" />
              )}
              {settingsOpen ? t("关闭", "Close") : t("设置", "Settings")}
            </Button>
            <Button
              type="button"
              className="h-11 gap-2 px-2 text-[13px] font-semibold whitespace-normal"
              disabled={!status.ready || Boolean(activeJob) || submitting || config.fields.length === 0}
              onClick={() => {
                setSettingsOpen(false)
                void handleSubmit()
              }}
            >
              {activeJob || submitting ? (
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
          </div>
        </div>
      )}

      <ResultLightbox
        image={activeImage}
        onClose={() => setActiveImage(null)}
      />
    </div>
  )
}
