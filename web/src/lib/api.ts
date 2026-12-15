import { serverMessage } from "./messages"

export type FieldValue = string | number | boolean

export type FieldType =
  | "text"
  | "textarea"
  | "int"
  | "seed"
  | "float"
  | "bool"
  | "select"

export type FieldOption = string | { value: string; label: string }

export interface TreeNode {
  label: string
  value?: string
  positive?: string
  negative?: string
  children?: TreeNode[]
}

export type ConditionOp = "falsy" | "truthy" | "equals" | "not_equals" | "in" | "not_in"

export interface FieldCondition {
  field: string
  op: ConditionOp
  value?: FieldValue | FieldValue[]
}

export type ComponentPart =
  | "field"
  | "label"
  | "control"
  | "help"
  | "preview"
  | "preview.positive"
  | "preview.positive.label"
  | "preview.positive.input"
  | "preview.negative"
  | "preview.negative.label"
  | "preview.negative.input"

export type RuleEffect = "show" | "hide" | "enable" | "disable"
export type RuleOtherwise = RuleEffect | "none"

export interface LayoutRule {
  field: string
  targets: ComponentPart[]
  when: FieldCondition[]
  effect: RuleEffect
  otherwise: RuleOtherwise
}

export type OverrideType = "text" | "textarea" | "select" | "int" | "float" | "bool"

export interface FieldOverride {
  type: OverrideType
  label?: string
  source?: string
  options?: FieldOption[]
  min?: number | null
  max?: number | null
}

export interface WorkflowLayout {
  rows: string[][]
  rules?: LayoutRule[]
  conditions?: LayoutRule[]
  fields?: Record<string, FieldOverride>
  defaults?: Record<string, FieldValue>
}

export interface AppField {
  key: string
  label: string
  custom_label?: boolean
  type: FieldType
  default?: FieldValue
  help?: string
  required?: boolean
  rows?: number
  min?: number
  max?: number
  step?: number
  options?: FieldOption[]
  tree?: TreeNode
  positive_label?: string
  negative_label?: string
  previous_keys?: string[]
  conditions?: FieldCondition[]
}

export interface SiteSettings {
  brand: string
  brand_subtitle: string
  eyebrow: string
  title: string
  description: string
  footer: string
}

export interface AppConfig {
  id: string
  title: string
  subtitle?: string
  fields: AppField[]
  rules?: LayoutRule[]
  conditions?: LayoutRule[]
  layout?: { rows: string[][] }
}

export interface WorkflowSummary {
  id: string
  title: string
  subtitle?: string
  field_count: number
}

export type JobState = "queued" | "running" | "done" | "error"

export interface JobImage {
  filename: string
  subfolder: string
  type: string
  deleted?: boolean
  trashed_at?: number | null
  trash_name?: string
  trash_purged?: boolean
}

export interface Job {
  id: string
  workflow: string
  workflow_title: string
  seed?: number
  state: JobState
  created: number
  outputs: JobImage[]
  errors: string[]
  favorite: boolean
  saved: boolean
  category: string
  thumbnail?: string | null
  queue_jobs_ahead?: number | null
  queue_images_ahead?: number | null
}

export interface Health {
  ok: boolean
  comfy_ok: boolean
  save_node_ok: boolean
  save_node_message: string
}

export class ApiError extends Error {
  status: number
  rawMessage: string

  constructor(message: string, status: number) {
    super(serverMessage(message))
    this.rawMessage = message
    this.name = "ApiError"
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
  }).catch((error) => {
    if (error instanceof TypeError) throw new ApiError("网络连接失败，请检查网络后重试。", 0)
    throw error
  })
  if (!response.ok) {
    let message = `请求失败（${response.status}）`
    try {
      const body = (await response.json()) as { error?: string }
      if (body.error) message = body.error
    } catch {
      // Non-JSON error body, keep the status message.
    }
    throw new ApiError(message, response.status)
  }
  return (await response.json()) as T
}

function post<T>(path: string, body: unknown, method = "POST") {
  return request<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

export function imageUrl(jobId: string, index: number) {
  return `/api/image/${encodeURIComponent(jobId)}/${index}`
}

export function listWorkflows() {
  return request<{ workflows: WorkflowSummary[] }>("/api/workflows")
}

export function getSite() {
  return request<{ site: SiteSettings }>("/api/site")
}

export function getWorkflow(id: string) {
  return request<{ workflow: WorkflowSummary; config: AppConfig }>(
    `/api/workflows/${encodeURIComponent(id)}`,
  )
}

export function getJobs(workflowId?: string) {
  const query = workflowId
    ? `?workflow=${encodeURIComponent(workflowId)}`
    : ""
  return request<{ jobs: Job[] }>(`/api/jobs${query}`)
}

export function getFolders(workflowId: string) {
  return request<{ folders: string[] }>(
    `/api/folders?workflow=${encodeURIComponent(workflowId)}`,
  )
}

export function createFolder(workflowId: string, name: string) {
  return post<{ folders: string[] }>(
    `/api/folders?workflow=${encodeURIComponent(workflowId)}`,
    { name },
  )
}

export function renameFolder(workflowId: string, from: string, to: string) {
  return post<{ folders: string[] }>(
    `/api/folders?workflow=${encodeURIComponent(workflowId)}`,
    { from, to },
    "PATCH",
  )
}

export function deleteFolder(workflowId: string, name: string) {
  return request<{ folders: string[] }>(
    `/api/folders?workflow=${encodeURIComponent(workflowId)}&name=${encodeURIComponent(name)}`,
    { method: "DELETE" },
  )
}

export function getJob(id: string) {
  return request<{ job: Job }>(`/api/jobs/${encodeURIComponent(id)}`)
}

export function updateJob(
  id: string,
  changes: { favorite?: boolean; saved?: boolean; category?: string },
) {
  return post<{ job: Job }>(
    `/api/jobs/${encodeURIComponent(id)}`,
    changes,
    "PATCH",
  )
}

export function trashImage(id: string, index: number) {
  return request<{ job: Job }>(
    `/api/jobs/${encodeURIComponent(id)}/${index}`,
    { method: "DELETE" },
  )
}

export function restoreImage(id: string, index: number) {
  return post<{ job: Job }>(
    `/api/jobs/${encodeURIComponent(id)}/${index}/restore`,
    {},
  )
}

export function emptyTrash(workflowId?: string) {
  return request<{ removed: number }>("/api/trash", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workflow: workflowId || "" }),
  })
}

export function generate(id: string, values: Record<string, FieldValue>) {
  return post<{ job: Job }>(
    `/api/workflows/${encodeURIComponent(id)}/generate`,
    { values },
  )
}

export function getHealth() {
  return request<Health>("/api/health")
}

interface AdminWorkflow extends WorkflowSummary {
  enabled: boolean
  created: number
  node_count: number
  fields: { label: string; type: string }[]
}

export function adminSession() {
  return request<{ ok: boolean }>("/api/admin/session")
}

export function adminGetSite() {
  return request<{ site: SiteSettings }>("/api/admin/site")
}

export function adminUpdateSite(changes: Partial<SiteSettings>) {
  return post<{ site: SiteSettings }>("/api/admin/site", changes, "PATCH")
}

export function adminListWorkflows() {
  return request<{ workflows: AdminWorkflow[] }>("/api/admin/workflows")
}

export function adminAddWorkflow(body: {
  workflow: unknown
  title: string
  subtitle: string
}) {
  return post<{ workflow: AdminWorkflow; notes: string[] }>(
    "/api/admin/workflows",
    body,
  ).then(localizeNotes)
}

function localizeNotes(result: { workflow: AdminWorkflow; notes: string[] }) {
  return { ...result, notes: result.notes.map(serverMessage) }
}

export function adminReplaceWorkflow(
  id: string,
  body: { workflow: unknown; title: string; subtitle: string },
) {
  return post<{ workflow: AdminWorkflow; notes: string[] }>(
    `/api/admin/workflows/${encodeURIComponent(id)}/replace`,
    body,
  ).then(localizeNotes)
}

export function adminUpdateWorkflow(
  id: string,
  changes: { enabled?: boolean; title?: string; subtitle?: string },
) {
  return post<{ workflow: AdminWorkflow }>(
    `/api/admin/workflows/${encodeURIComponent(id)}`,
    changes,
    "PATCH",
  )
}

export function adminGetLayout(id: string) {
  return request<{ workflow: AdminWorkflow; fields: AppField[]; layout: WorkflowLayout }>(
    `/api/admin/workflows/${encodeURIComponent(id)}/layout`,
  )
}

export function adminSaveLayout(id: string, layout: WorkflowLayout) {
  return post<{ workflow: AdminWorkflow; fields: AppField[]; layout: WorkflowLayout }>(
    `/api/admin/workflows/${encodeURIComponent(id)}/layout`,
    { layout },
    "PUT",
  )
}

export function adminDeleteWorkflow(id: string) {
  return request<{ ok: boolean }>(
    `/api/admin/workflows/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  )
}

export type { AdminWorkflow }
