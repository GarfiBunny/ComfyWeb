import { useSyncExternalStore } from "react"

export interface UserSettings {
  trashConfirm: boolean
}

const STORAGE_KEY = "appmode:user-settings"
const DEFAULTS: UserSettings = { trashConfirm: true }
const listeners = new Set<() => void>()
let cached: UserSettings | null = null
let cachedRaw = ""

function parse(raw: string | null): UserSettings {
  if (!raw) return DEFAULTS
  try {
    const value = JSON.parse(raw) as Partial<UserSettings>
    return {
      trashConfirm:
        typeof value.trashConfirm === "boolean"
          ? value.trashConfirm
          : DEFAULTS.trashConfirm,
    }
  } catch {
    return DEFAULTS
  }
}

export function readSettings() {
  if (typeof window === "undefined") return DEFAULTS
  const raw = window.localStorage.getItem(STORAGE_KEY) || ""
  if (!cached || raw !== cachedRaw) {
    cached = parse(raw)
    cachedRaw = raw
  }
  return cached
}

export function writeSettings(changes: Partial<UserSettings>) {
  if (typeof window === "undefined") return
  const next = { ...readSettings(), ...changes }
  cached = next
  cachedRaw = JSON.stringify(next)
  window.localStorage.setItem(STORAGE_KEY, cachedRaw)
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      cached = null
      listener()
    }
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function useUserSettings() {
  return useSyncExternalStore(subscribe, readSettings, () => DEFAULTS)
}
