import type { AppConfig, AppField, SiteSettings } from "./api"
import { isChinese } from "./i18n"

// Localize the shipped defaults when rendering. Keep stored site values, overrides,
// prompts, option values and names supplied by the workflow author intact.
export function localizeSite(site: SiteSettings): SiteSettings {
  if (isChinese) return site
  return {
    ...site,
    brand_subtitle: site.brand_subtitle === "作品空间" ? "Gallery" : site.brand_subtitle,
    title: site.title === "文生图 · 作品空间" ? "Text to image · Gallery" : site.title,
    description: site.description === "选一个工作流，填几个词，就能生成作品。"
      ? "Choose a workflow and enter a prompt to create an image."
      : site.description,
    footer: site.footer === "作品仅当前浏览器可见；所有作品默认长期保留，删除后可在回收站保留 24 小时。"
      ? "Only this browser can access your images. They’re kept until you delete them, then remain in Trash for 24 hours."
      : site.footer,
  }
}

const fieldText = new Map(Object.entries({
  "宽度": "Width",
  "高度": "Height",
  "生成数量": "Batch size",
  "采样步数": "Sampling steps",
  "随机种子": "Seed",
  "采样器": "Sampler",
  "调度器": "Scheduler",
  "重绘幅度": "Denoise",
  "提示词": "Prompt",
  "正面提示词": "Positive prompt",
  "负面提示词": "Negative prompt",
  "角色 / 分支": "Character / Branch",
  "JSON 树": "JSON tree",
  "预设场景提示词": "Scene preset",
  "生成图片的宽度，单位像素。": "Image width in pixels.",
  "生成图片的高度，单位像素。": "Image height in pixels.",
  "一次生成几张。": "Number of images to generate at once.",
  "采样步数，越高越慢。": "More sampling steps take longer.",
  "填 -1 表示每次随机。": "Enter -1 for a random seed each time.",
  "从工作流里的 JSON 树中选择一个分支。": "Choose a branch from the workflow’s JSON tree.",
  "按层级选择场景，节点会同时返回该场景的正负面提示词。": "Choose a scene to load its positive and negative prompts.",
  "-1 或留空 = 每次随机；固定数字可复现同一张图。": "Enter -1 or leave blank for a random seed. Use a fixed seed to reproduce an image.",
}))

export function localizeField(field: AppField): AppField {
  if (isChinese) return field
  const translated = { ...field }
  if (!field.custom_label) translated.label = fieldText.get(field.label) ?? field.label
  if (field.help) translated.help = fieldText.get(field.help) ?? field.help
  if (field.positive_label === "正面提示词") translated.positive_label = "Positive prompt"
  if (field.negative_label === "负面提示词") translated.negative_label = "Negative prompt"
  return translated
}

export function localizeWorkflow<T extends { subtitle?: string }>(workflow: T): T {
  if (isChinese || workflow.subtitle !== "填好下面的内容，点生成即可。") return workflow
  return { ...workflow, subtitle: "Choose your settings and select Generate." }
}

export function localizedConfig(config: AppConfig): AppConfig {
  if (isChinese) return config
  return { ...localizeWorkflow(config), fields: config.fields.map(localizeField) }
}

// These strings come from the existing API, including previously saved job errors.
const messages = new Map(Object.entries({
  "网络连接失败，请检查网络后重试。": "Connection failed. Check your network and try again.",
  "未连接到 ComfyUI。请启动 ComfyUI 并检查 COMFYUI_URL，连接后会自动恢复。": "Start ComfyUI and check COMFYUI_URL. This page will reconnect automatically.",
  "未检测到 AppModeSaveImage。请确认节点已安装到正在运行的 ComfyUI 的 custom_nodes，随后重启 ComfyUI。": "Install AppModeSaveImage in the active ComfyUI custom_nodes folder, then restart ComfyUI.",
  "AppModeSaveImage 已加载。": "AppModeSaveImage is loaded.",
  "这个工作流没有可公开的参数。": "This workflow has no public inputs.",
  "字段格式不对。": "Invalid field format.",
  "这不是完整的 ComfyUI 工作流 JSON。": "Upload a complete ComfyUI workflow JSON file.",
  "这个工作流没有 AppMode 参数（extra.linearData）。请先在 ComfyUI 里用 AppMode 公开输入。": "This workflow has no AppMode inputs (extra.linearData). Expose inputs in ComfyUI AppMode first.",
  "未识别到可用的 AppMode 输入，请检查已公开的参数并重新导出工作流。": "No supported AppMode inputs were found. Check the inputs you exposed and export the workflow again.",
  "工作流格式不对。": "Invalid workflow format.",
  "工作流不存在。": "Workflow not found.",
  "工作流已更新，默认值覆盖已恢复为工作流默认值。": "Workflow updated. Default overrides have been reset to the workflow’s defaults.",
  "服务重启，任务状态已丢失。": "The server restarted and lost track of this job.",
  "连不上 ComfyUI，请确认它在运行。": "Cannot reach ComfyUI. Check that it’s running.",
  "你还有任务在生成，等它完成再来。": "Wait for your current jobs to finish before submitting another.",
  "提交失败，请稍后再试。": "Submission failed. Try again later.",
  "工作流执行失败，请联系管理员。": "The workflow failed. Contact the administrator.",
  "工作流执行失败。": "The workflow failed.",
  "任务状态已丢失，请重新生成。": "Job status lost. Please generate again.",
  "生成失败，请检查参数后重试。": "Generation failed. Check your settings and try again.",
  "工作流执行出错，请联系管理员。": "Workflow error. Contact the administrator.",
  "生成结束了，但没有图片输出。": "Generation finished without producing any images.",
  "任务不存在。": "Job not found.",
  "这个名称是保留的。": "This name is reserved.",
  "文件夹名不能为空。": "Enter a folder name.",
  "文件夹已存在。": "A folder with this name already exists.",
  "文件夹不存在。": "Folder not found.",
  "文件不存在。": "File not found.",
  "回收站文件已丢失。": "This file is missing from Trash.",
  "恢复文件失败。": "Could not restore the file.",
  "移至回收站失败，请检查文件权限后重试。": "Could not move the image to Trash. Check file permissions and try again.",
  "保存作品记录失败，请检查磁盘空间和权限后重试。": "Could not save image history. Check disk space and permissions, then try again.",
  "图片不存在。": "Image not found.",
  "这张图片不在回收站。": "This image is not in Trash.",
  "回收站图片已丢失。": "This image is missing from Trash.",
  "图片读取失败。": "Could not load the image.",
  "服务器出错了。": "Server error.",
  "这个工作流没有保存完整前端 JSON，请重新导入一次。": "This workflow is missing its full JSON file. Import it again.",
  "缺少工作流。": "A workflow is required.",
  "接口不存在。": "API endpoint not found.",
  "管理入口不存在。": "Admin page not found.",
  "不支持这个请求。": "Unsupported request.",
  "上传内容太大了。": "The upload is too large.",
  "请求格式不对。": "Invalid request format.",
  "页面不存在。": "Page not found.",
  "这台机器上找不到 Edge/Chrome，无法把完整工作流转换成执行格式。请安装浏览器，或设置 APPMODE_BROWSER 指向浏览器可执行文件。": "Install Edge or Chrome on the server or set APPMODE_BROWSER to the browser executable to import workflows.",
  "ComfyUI 页面没有在浏览器里加载出来，请确认 ComfyUI 正在运行。": "The browser could not load ComfyUI. Check that it’s running.",
  "ComfyUI 前端转换超时。": "ComfyUI workflow conversion timed out.",
  "这不是完整的 ComfyUI 工作流（缺少 nodes 画布）。": "Incomplete ComfyUI workflow. The nodes array is missing.",
  "缺少 websocket-client，请联网后使用 start.bat 重启，或手动安装这个依赖。": "Missing websocket-client. Restart with start.bat while online or install it manually.",
  "ComfyUI 前端没有初始化完成": "The ComfyUI frontend did not finish loading.",
  "ComfyUI 前端没有返回执行格式，请确认 ComfyUI 正在运行。": "ComfyUI did not return an API workflow. Check that it’s running.",
  "ComfyUI 前端返回的执行格式是空的。": "ComfyUI returned an empty API workflow.",
  "转换结果不是 API 格式。": "The converted workflow has an invalid API format.",
}))

export function serverMessage(message: string): string {
  if (!message) return message
  // Validation can also come from a server running with English console logs.
  if (isChinese) {
    return message
      .replace(/^This workflow has no public inputs\.$/, "这个工作流没有可公开的参数。")
      .replace(/^Invalid field format\.$/, "字段格式不对。")
      .replace(/^Workflow input (.+) is missing\.$/, "工作流里找不到 $1。")
      .replace(/^Workflow (.+) requires an API-format workflow\.json\.$/, "$1 的 workflow.json 必须是 API 格式。")
      .replace(/^Invalid API workflow in (.+)\/workflow\.json\.$/, "$1 的 workflow.json 不是可执行的 API 工作流。")
  }
  const translated = messages.get(message)
  if (translated) return translated
  const label = (name: string) => fieldText.get(name) ?? name
  return message
    .replace(/^请求失败（(\d+)）$/, "Request failed ($1)")
    .replace(/^慢一点，([\d.]+) 秒后再试。$/, "Try again in $1 seconds.")
    .replace(/^请填写(.+)。$/, (_, name) => `Enter a value for ${label(name)}.`)
    .replace(/^请选择有效的(.+)。$/, (_, name) => `Choose a valid value for ${label(name)}.`)
    .replace(/^(.+)需要一个整数。$/, (_, name) => `${label(name)} must be an integer.`)
    .replace(/^(.+)需要一个数字。$/, (_, name) => `${label(name)} must be a number.`)
    .replace(/^(.+)太长了（最多 4000 字）。$/, (_, name) => `${label(name)} cannot exceed 4,000 characters.`)
    .replace(/^(.+)不能小于 (.+)。$/, (_, name, min) => `${label(name)} must be at least ${min}.`)
    .replace(/^(.+)不能大于 (.+)。$/, (_, name, max) => `${label(name)} must be at most ${max}.`)
    .replace(/^工作流里找不到 (.+)。$/, "Workflow input $1 is missing.")
    .replace(/^(.+) 的 workflow.json 必须是 API 格式。$/, "Workflow $1 requires an API-format workflow.json.")
    .replace(/^(.+) 的 workflow.json 不是可执行的 API 工作流。$/, "Invalid API workflow in $1/workflow.json.")
    .replace(/^ComfyUI 拒绝了这次任务：(.+)$/, (_, detail) => `ComfyUI rejected this job. ${messages.get(detail) ?? detail}`)
    .replace(/^ComfyUI 前端转换失败：/, "ComfyUI workflow conversion failed. ")
    .replace("ComfyUI 前端没有初始化完成", "The ComfyUI frontend did not finish loading.")
    .replace(/: API 工作流中没有输入 (.+)（节点 (.+)），已跳过。$/, " — Skipped missing input $1 on node $2.")
    .replace(": json_data 不是合法 JSON，选项列表为空。", " — Invalid json_data. The options list is empty.")
    .replace(/: 执行格式里找不到节点 (.+)，已跳过。$/, " — Skipped missing node $1.")
}
