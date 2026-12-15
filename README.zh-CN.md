# <img src="web/public/favicon.svg" width="36" height="36" alt=""> Comfy Web

[English](README.md) · **简体中文** · [使用指南](docs/guide.zh-CN.md)

把 ComfyUI 工作流发布成网页表单。你在管理页选择工作流、调整参数布局和显示规则，访客在电脑或手机上填写参数、排队生成、查看自己的作品。网页支持简体中文和英文自动切换。

<img src="docs/screenshot.png" alt="Comfy Web 管理员发布的工作流示例" width="960">

## 在 Windows 上开始

1. 准备一套能在本机独立运行的 [ComfyUI](https://www.comfy.org/download) 和工作流需要的模型、自定义节点。只想试用网页时可以先跳过。
2. 克隆仓库，或从 GitHub 下载 ZIP 后**完整解压**到可写目录。建议把项目放在 `ComfyUI` 或 `ComfyUI_windows_portable` 文件夹旁边。
3. 双击根目录的 **`start.bat`**，保留控制台窗口。浏览器会打开 [用户页](http://127.0.0.1:8189/)。控制台还会打印带随机后缀的管理员链接，**请勿分享该链接或包含它的截图**。

仓库已包含 `web/dist`，正常使用无需安装 Node.js 或 pnpm。启动器会优先使用可用的 Python 3.10+。在 Windows x64 上找不到时，它会下载 [Python 嵌入包](https://www.python.org/downloads/release/python-3149/)。缺少 [websocket-client](https://pypi.org/project/websocket-client/1.9.2/) 时也会自动下载。两项下载均验证 SHA-256，缓存在项目的 `.runtime/`，不会向系统或 ComfyUI 环境安装包。首次缺少依赖时需要联网。

**运行范围**　启动器会尝试启动已有的本机 ComfyUI，不会下载 ComfyUI、显卡驱动、PyTorch、模型或工作流依赖。导入和更新工作流还需要本机 Edge、Chrome 或 Chromium。

### 启动时会检查什么

| 检查 | 自动处理 |
| --- | --- |
| ComfyUI 服务 | 先检查 `127.0.0.1:8188` 的 `/system_stats`。未指定地址时还会尝试 `8000`。优先复用已运行的服务。 |
| 安装位置 | 需要安装节点或启动服务时，依次检查 `COMFYUI_DIR`、上次记录的目录、当前 Python 环境、项目附近的常见目录、Comfy Desktop 安装记录和用户目录。多个安装建议明确指定目标。 |
| 保存节点 | 在本机安装的 `custom_nodes` 下创建指向本项目 `comfy_nodes/AppModeSaveImage` 的目录联接。保留已有节点，仅修复指向旧项目同名节点的失效链接。 |
| 自动启动 | 本地 HTTP 服务离线且端口空闲时，使用 ComfyUI 的 `.venv`、`venv` 或便携版 Python 启动 `main.py`，只监听本机。优先使用匹配的 Comfy Desktop 模型路径配置，其次使用项目根目录可选的 `extra_model_paths.yaml`。 |
| 实际可用性 | 通过 `/object_info/AppModeSaveImage` 检查节点是否已加载。服务离线或节点缺失时，控制台和网页都会提示。仍可浏览工作流和已有作品，恢复后页面自动开放生成。 |

**没找到安装目录**　关闭启动窗口，把包含 `main.py` 和 `custom_nodes` 的文件夹拖到 `start.bat` 上。也可拖入外层便携版目录。识别成功后路径记录在 `data/node.json`，下次直接双击即可。

**已连接但提示保存节点未加载**　如果先启动了 ComfyUI，再安装节点，请重启一次 ComfyUI。链接创建失败时，可将 `comfy_nodes/AppModeSaveImage` 文件夹手动复制到目标 `custom_nodes`，然后重启 ComfyUI。启动器不会强制重启已有进程。

## 发布工作流

**首次部署的工作流列表为空。** 所有工作流均由部署者从管理页上传。截图使用为文档临时创建的示例。删除最后一个工作流后，即使重启也会保持空列表。

1. 在 ComfyUI 的 AppMode 中公开要展示的输入，**上传前先清除默认值里的私人内容**。保存后用 **Workflow → Export** 导出普通工作流 JSON。管理页依赖其中的 `extra.linearData`，请勿选择 **Export (API)**。
2. 从控制台打开管理员链接，点击「添加工作流」，拖入 JSON。服务端会临时启动无头浏览器，让 ComfyUI 前端执行 `graphToPrompt()` 转换。
3. 检查默认提示词、可选项和输出节点。用「布局」调整字段顺序、合并同行、覆盖控件和默认值、添加条件规则。确认后只分享用户链接。
4. 修改原工作流后用「更新」替换快照，保留原链接和兼容的表单草稿。更多操作见[使用指南](docs/guide.zh-CN.md)。

如果没有匹配到任何 AppMode 输入，导入会停止，原有工作流保持不变。成功导入时，支持的采样器可能会为表单补充一个随机种子控件。

<img src="docs/design-doc.png" alt="管理页的参数布局编辑器及实时预览" width="960">

## 可选配置

**网页语言**　默认跟随每位访客的浏览器首选语言。简体中文、繁体中文等中文环境显示简体中文，其他语言环境显示英文。在首页右上角的「个人设置 → 界面语言」可手动选择语言，选「跟随浏览器」即可恢复自动切换。偏好仅保存在当前浏览器，工作流名称、提示词和自定义标签保留原文。

**控制台语言**　独立跟随 Windows 显示语言，中文环境显示简体中文日志，其他语言环境显示英文日志。自动启动的 ComfyUI 和第三方节点原始日志保存在 `data/logs/comfyui.log`。

复制 [start.local.example.bat](start.local.example.bat) 为 `start.local.bat`，用 UTF-8 无 BOM 保存。删除需要启用的行开头的 `rem `，再修改值。也可直接设置环境变量。命令行 `start.bat 8190` 可以临时换网页端口。

| 变量 | 默认行为或用途 |
| --- | --- |
| `COMFYUI_DIR` | 指定安装目录。设置后仅检查该目录及其 `ComfyUI` 子目录。 |
| `COMFYUI_URL` | 指定唯一的 API 根地址，如 `http://127.0.0.1:8123`。 |
| `COMFYUI_PYTHON` | 自动启动 ComfyUI 使用的解释器，须已有对应的运行依赖。 |
| `APPMODE_AUTO_START` / `APPMODE_AUTO_NODE` | 分别设为 `0` 可关闭自动启动 ComfyUI 或自动安装节点。使用自定义启动参数时，建议自行启动 ComfyUI。 |
| `APPMODE_LANG` | 默认自动检测。可设置 `zh` 或 `en` 强制使用中文或英文控制台日志。 |
| `APPMODE_HOST` / `APPMODE_PORT` | 网页默认监听 `127.0.0.1:8189`。 |
| `APPMODE_DATA` | 默认为项目下的 `data/`。自定义目录建议放在仓库外。 |
| `APPMODE_PYTHON` / `APPMODE_BROWSER` | 分别指定网页服务 Python 和导入工作流使用的浏览器可执行文件。 |
| `APPMODE_OPEN_BROWSER` | 设为 `0` 关闭启动时自动打开用户页。 |
| `APPMODE_OFFLINE` / `APPMODE_NO_PAUSE` | 分别设为 `1` 禁止启动器下载依赖或跳过失败时的暂停。 |

按 `Ctrl+C` 停止网页服务和本次由它启动的 ComfyUI。已在运行的 ComfyUI 保持独立。若自动启动失败，请查看控制台日志，并用原有方式启动 ComfyUI。可打开 [健康检查](http://127.0.0.1:8189/api/health) 查看 `comfy_ok` 和 `save_node_ok`。

## 访问与数据

- 仅在受信任的局域网需要共享时，将 `APPMODE_HOST` 改成 `0.0.0.0`，其他设备访问 `http://主机局域网IP:8189/`。保持 ComfyUI 只在本机监听。项目没有账号登录，面向公网前应配置带认证和 HTTPS 的反向代理。
- 管理链接持有者可以更改工作流和站点。若链接泄露，停服后移走 `data/admin.json` 并重启以生成新链接。仅导入可信工作流。
- 作品按浏览器 Cookie 区分。Cookie 自首次签发起有效期为 30 天。过期、清除 Cookie 或换浏览器后，都无法再从原作品列表访问图片。请及时下载重要作品。完整备份 `data/` 以保留管理员凭据、工作流、记录和图片。回收站中的文件可能在记录过期后仍占用磁盘。
- 保存节点向网页服务指定的绝对目录写入图片。连接其他机器上的 ComfyUI 时，需要手动安装节点，并让两端以相同绝对路径读写共享目录。
- `.gitignore` 已排除 `data/`、`.runtime/`、本地配置、日志和根目录个人 JSON。发布前检查 `git status --short` 和暂存区，保留 `web/pnpm-lock.yaml` 和 `web/dist/`。

## 开发与测试

使用 Node.js 22.12+ 和 pnpm 8 重建前端。修改前端后请一并提交 `web/dist/` 及其[第三方依赖许可清单](web/dist/THIRD_PARTY_LICENSES.md)。

```sh
cd web
pnpm install --frozen-lockfile
pnpm test
pnpm build
```

在仓库根目录执行 `python -m unittest discover -s tests -v` 运行离线检查。手动启动时可先安装 `websocket-client`，再运行 `python server.py`。该入口会检查连接和本机节点，需自行启动 ComfyUI。开发服务器 `pnpm dev` 将 `/api` 代理到 `127.0.0.1:8189`。

## 许可证

Comfy Web 使用 [Apache License 2.0](LICENSE)。前端打包依赖的授权信息见[第三方许可清单](web/dist/THIRD_PARTY_LICENSES.md)。
