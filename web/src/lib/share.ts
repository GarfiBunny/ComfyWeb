import type { FieldValue } from "@/lib/api"
import { t } from "@/lib/i18n"

const PREFIX = "AM1."
const MAX_CODE_LENGTH = 100_000

export class ShareError extends Error {
  constructor(private zh: string, private en: string) {
    super(t(zh, en))
  }

  get localizedMessage() {
    return t(this.zh, this.en)
  }
}

interface SharePayload {
  v: 1
  w: string
  values: Record<string, FieldValue>
}

function toBase64Url(bytes: Uint8Array) {
  let binary = ""
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

function fromBase64Url(value: string) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/")
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export async function encodeShare(
  workflowId: string,
  values: Record<string, FieldValue>,
) {
  if (typeof CompressionStream === "undefined") {
    throw new ShareError(
      "当前浏览器不支持压缩分享，请使用新版 Edge 或 Chrome。",
      "This browser cannot create share codes. Try the latest Edge or Chrome.",
    )
  }
  const payload: SharePayload = { v: 1, w: workflowId, values }
  const stream = new Blob([JSON.stringify(payload)])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"))
  const buffer = await new Response(stream).arrayBuffer()
  return PREFIX + toBase64Url(new Uint8Array(buffer))
}

export async function decodeShare(code: string, workflowId: string) {
  const cleaned = code.replace(/\s+/g, "")
  if (!cleaned.startsWith(PREFIX)) {
    throw new ShareError("分享码格式不正确，请确认复制完整。", "Invalid share code. Make sure you copied the entire code.")
  }
  if (cleaned.length > MAX_CODE_LENGTH) {
    throw new ShareError("分享码过长，请确认内容是否正确。", "This share code is too long. Check what you pasted.")
  }
  if (typeof DecompressionStream === "undefined") {
    throw new ShareError(
      "当前浏览器不支持解压分享，请使用新版 Edge 或 Chrome。",
      "This browser cannot read share codes. Try the latest Edge or Chrome.",
    )
  }

  let payload: SharePayload
  try {
    const bytes = fromBase64Url(cleaned.slice(PREFIX.length))
    const stream = new Blob([bytes.buffer as ArrayBuffer])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"))
    payload = JSON.parse(await new Response(stream).text()) as SharePayload
  } catch {
    throw new ShareError("分享码无法解压，可能已损坏。", "Could not decompress the share code. It may be damaged.")
  }

  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.w !== "string" ||
    !payload.values ||
    typeof payload.values !== "object"
  ) {
    throw new ShareError("分享码内容不完整。", "The share code is incomplete.")
  }
  if (payload.w !== workflowId) {
    throw new ShareError("这个分享码来自其他工作流。", "This share code belongs to a different workflow.")
  }
  return payload.values
}
