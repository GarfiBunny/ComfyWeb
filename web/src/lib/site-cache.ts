import type { SiteSettings } from "./api"

const SITE_CACHE_KEY = "appmode:site"

const SITE_KEYS = [
  "brand",
  "brand_subtitle",
  "eyebrow",
  "title",
  "description",
  "footer",
] as const

export function readCachedSite(): SiteSettings | null {
  try {
    const stored = JSON.parse(localStorage.getItem(SITE_CACHE_KEY) ?? "null") as
      | Record<string, unknown>
      | null
    if (!stored || SITE_KEYS.some((key) => typeof stored[key] !== "string")) {
      return null
    }
    return {
      brand: stored.brand as string,
      brand_subtitle: stored.brand_subtitle as string,
      eyebrow: stored.eyebrow as string,
      title: stored.title as string,
      description: stored.description as string,
      footer: stored.footer as string,
    }
  } catch {
    return null
  }
}

export function cacheSite(site: SiteSettings) {
  try {
    localStorage.setItem(SITE_CACHE_KEY, JSON.stringify(site))
  } catch {
    // A full or disabled localStorage should not block rendering.
  }
}
