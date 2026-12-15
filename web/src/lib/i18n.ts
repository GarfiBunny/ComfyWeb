import { useSyncExternalStore } from "react"

export type LanguagePreference = "auto" | "zh" | "en"
const key = "appmode:language"

function readPreference(): LanguagePreference {
  try {
    const saved = localStorage.getItem(key)
    if (saved === "zh" || saved === "en") return saved
  } catch {
    // Storage may be disabled. Keep language changes in this tab.
  }
  return "auto"
}

function resolve(preference: LanguagePreference) {
  const language = preference === "auto"
    ? navigator.languages?.[0] || navigator.language || "en"
    : preference
  return /^zh(?:[-_]|$)/i.test(language) ? "zh-CN" : "en"
}

let preference = readPreference()
export let locale = resolve(preference)
export let isChinese = locale === "zh-CN"
document.documentElement.lang = locale

export function t(zh: string, en: string) {
  return isChinese ? zh : en
}

const listeners = new Set<() => void>()
function refresh(next: LanguagePreference) {
  const language = resolve(next)
  if (preference === next && locale === language) return
  preference = next
  locale = language
  isChinese = language === "zh-CN"
  document.documentElement.lang = locale
  listeners.forEach((listener) => listener())
}

export function setLanguage(next: LanguagePreference) {
  try {
    if (next === "auto") localStorage.removeItem(key)
    else localStorage.setItem(key, next)
  } catch {
    // The in-memory preference still works.
  }
  refresh(next)
}

function onLanguageChange() {
  refresh(preference)
}

function onStorage(event: StorageEvent) {
  if (event.key === key || event.key === null) refresh(readPreference())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    window.addEventListener("languagechange", onLanguageChange)
    window.addEventListener("storage", onStorage)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      window.removeEventListener("languagechange", onLanguageChange)
      window.removeEventListener("storage", onStorage)
    }
  }
}

// Re-render in place so changing language does not reset a draft or close a dialog.
export function useLanguage() {
  useSyncExternalStore(subscribe, () => preference + ":" + locale)
  return preference
}
