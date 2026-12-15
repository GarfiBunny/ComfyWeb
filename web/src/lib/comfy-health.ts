import { useCallback, useEffect, useState } from "react"

import { getHealth, type Health } from "@/lib/api"
import { t } from "@/lib/i18n"
import { serverMessage } from "@/lib/messages"

export interface ComfyStatus {
  label: string
  ready: boolean
  warning?: string
  nodeMessage?: string
}

function describe(health: Health | null | undefined): ComfyStatus {
  if (health === undefined) {
    return { label: t("正在检查 ComfyUI", "Checking ComfyUI"), ready: false }
  }
  if (!health) {
    return {
      label: t("无法获取服务状态", "Status unavailable"),
      ready: false,
      warning: t("请检查网络和网页服务。连接恢复后即可继续生成。", "Check your network and the web server. You can generate images once the connection is restored."),
    }
  }
  if (!health.comfy_ok) {
    return {
      label: t("ComfyUI 未连接", "ComfyUI offline"),
      ready: false,
      warning: t("仍可浏览工作流和已有作品。请启动 ComfyUI，页面会自动重连。", "You can still browse workflows and images. Start ComfyUI and this page will reconnect automatically."),
    }
  }
  if (!health.save_node_ok) {
    return {
      label: t("保存节点未加载", "Save node missing"),
      ready: false,
      warning: t("暂时无法生成图片。请确认已安装 AppModeSaveImage，然后重启 ComfyUI。", "To generate images, install AppModeSaveImage and restart ComfyUI."),
      nodeMessage: serverMessage(health.save_node_message),
    }
  }
  return { label: t("ComfyUI 已连接", "ComfyUI connected"), ready: true }
}

export function useComfyHealth() {
  const [health, setHealth] = useState<Health | null>()
  const [revision, setRevision] = useState(0)
  const checkHealth = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    let cancelled = false
    let timer = 0
    const check = async () => {
      const next = await getHealth().catch(() => null)
      if (cancelled) return
      setHealth(next)
      timer = window.setTimeout(check, next?.comfy_ok && next.save_node_ok ? 15_000 : 5_000)
    }
    void check()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [revision])

  return { status: describe(health), checkHealth }
}
