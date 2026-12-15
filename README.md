# <img src="web/public/favicon.svg" width="36" height="36" alt=""> Comfy Web

**English** · [简体中文](README.zh-CN.md) · [Detailed guide in Chinese](docs/guide.zh-CN.md)

Publish ComfyUI AppMode workflows as web forms. Choose which inputs visitors can edit, arrange the controls, and add rules for when they appear. Visitors can generate images, follow the queue, save presets, and organize their results on desktop or mobile. The interface supports English and Simplified Chinese.

<img src="docs/screenshot-en.png" alt="A workflow published by a Comfy Web administrator" width="960">

## Quick start on Windows

1. Have a working local [ComfyUI installation](https://www.comfy.org/download) with the models and custom nodes your workflows use. You can preview the web app without ComfyUI.
2. Clone this repository or extract the **entire** GitHub ZIP into a writable folder. Placing it next to `ComfyUI` or `ComfyUI_windows_portable` helps discovery.
3. Double-click **`start.bat`** and keep the console open. The launcher opens the [user page](http://127.0.0.1:8189/). The console prints a separate admin URL with a random token. **Keep that URL and screenshots of it private.**

The repository includes the built frontend in `web/dist/`. You can run it without Node.js or pnpm. The launcher looks for Python 3.10+ and, on Windows x64, downloads the [embeddable Python runtime](https://www.python.org/downloads/release/python-3149/) if needed. It also fetches [websocket-client](https://pypi.org/project/websocket-client/1.9.2/) if missing. Both downloads are verified with SHA-256 and cached under `.runtime/` in the project. No packages are installed into your system Python or ComfyUI environment.

Internet access is needed for missing downloads. ComfyUI, GPU drivers, PyTorch, models and workflow-specific nodes are separate installations. Importing or updating a workflow requires a local Edge, Chrome or Chromium browser.

### What happens at startup

| Check | What the launcher does |
| --- | --- |
| ComfyUI API | Checks `/system_stats` on `127.0.0.1:8188`, then port `8000` if no URL was configured. Reuses a running service. |
| Installation | When a node or service needs setup, checks `COMFYUI_DIR`, the saved path, the current Python environment, nearby folders, Comfy Desktop installation records and common home folders. Set an explicit path if you have several installations. |
| Output node | Links `comfy_nodes/AppModeSaveImage` into the local `custom_nodes` folder. Preserves existing nodes and repairs broken links pointing to the previous Comfy Web node location. |
| Local launch | If the local HTTP service is offline and the port is free, starts `main.py` on loopback with ComfyUI's `.venv`, `venv` or portable Python. Uses the matching Comfy Desktop model paths when available, otherwise an optional `extra_model_paths.yaml` in this repository's root. |
| Readiness | Checks `/object_info/AppModeSaveImage` for the loaded node. The console and web app warn when a service or node is missing. You can browse workflows and past results while the page waits to enable generation. |

**Installation not found?** Close the launcher and drag the folder containing `main.py` and `custom_nodes` onto `start.bat`. The outer portable folder also works. The launcher saves the detected path in `data/node.json` for the next double-click.

**Connected but the output node is missing?** If ComfyUI was already running when the node was linked, restart ComfyUI once. If linking failed, manually copy `comfy_nodes/AppModeSaveImage` into the active `custom_nodes` directory and restart ComfyUI. The launcher leaves existing processes running.

## Publish your first workflow

**New installations start with an empty gallery.** The screenshots show a temporary example created for this guide. The administrator uploads every workflow. Deleting the last workflow leaves the gallery empty, including after a restart.

1. In ComfyUI AppMode, expose the inputs you want to share. **Remove private text from their default values before uploading.** Save and choose **Workflow → Export**. Use the regular workflow JSON containing `extra.linearData`. The API export lacks the required editor data.
2. Open the private admin URL from the console. Click **Add workflow** and drop in the JSON file. A temporary headless browser calls the ComfyUI frontend's `graphToPrompt()` to convert the graph.
3. Review the default prompts, options and output nodes. Use **Layout** to arrange fields, adjust controls or defaults, and configure conditional rules. Share only the user link.
4. For revisions, choose **Update** to replace the snapshot and keep the existing URL and compatible drafts.

If no AppMode input can be matched, the import stops and the previous version stays in place. A supported sampler can add a random seed control to a valid form.

<img src="docs/design-doc-en.png" alt="Admin editor with parameter layout and live preview" width="960">

## Optional settings

**Web language** follows each visitor’s primary browser language. Chinese language variants use Simplified Chinese. Other languages use English. Open **Preferences → Language** on the gallery page to override this choice or select **Use browser language** to restore automatic switching. Choices are saved in that browser. Workflow names, prompts and custom labels remain as entered.

**Console language** follows the Windows display language independently. Chinese variants use Simplified Chinese messages. Other display languages use English. When Comfy Web launches ComfyUI, its original output and custom node logs go to `data/logs/comfyui.log`.

Copy [start.local.example.bat](start.local.example.bat) to `start.local.bat` and save as UTF-8 without a BOM. Remove the leading `rem ` from settings you want to use and edit the values. You can also set environment variables. To change the web port for one run, use `start.bat 8190`.

| Variable | Purpose |
| --- | --- |
| `COMFYUI_DIR` | Pin the installation. Only the specified folder and its `ComfyUI` child are checked. |
| `COMFYUI_URL` | Pin the API base URL, for example `http://127.0.0.1:8123`. |
| `COMFYUI_PYTHON` | Python executable with the dependencies required to start ComfyUI. |
| `APPMODE_AUTO_START` / `APPMODE_AUTO_NODE` | Set either to `0` to disable automatic ComfyUI launch or node installation respectively. Start ComfyUI yourself if it needs custom flags. |
| `APPMODE_LANG` | Automatically detected. Set `zh` or `en` to override the console language. |
| `APPMODE_HOST` / `APPMODE_PORT` | Web listener, defaults to `127.0.0.1:8189`. |
| `APPMODE_DATA` | Defaults to `data/` under the project. Keep custom data directories outside the repository. |
| `APPMODE_PYTHON` / `APPMODE_BROWSER` | Paths to the web server's Python and the browser used to import workflows. |
| `APPMODE_OPEN_BROWSER` | Set to `0` to skip opening the user page. |
| `APPMODE_OFFLINE` / `APPMODE_NO_PAUSE` | Set either to `1` to disable dependency downloads or skip the pause on failure respectively. |

Press `Ctrl+C` to stop the web server and its own ComfyUI child process. An independently started ComfyUI stays running. If automatic launch fails, check the console and start ComfyUI as usual. The [health endpoint](http://127.0.0.1:8189/api/health) reports `comfy_ok` and `save_node_ok`.

## Access and data

- For a trusted LAN, set `APPMODE_HOST=0.0.0.0` and open `http://<host-LAN-IP>:8189/` from another device. Keep ComfyUI bound to loopback. There are no user accounts. Use an authenticated HTTPS reverse proxy before allowing internet access.
- Anyone with the admin URL can change the site and workflows. To rotate it, stop the server, move `data/admin.json` out of the data directory and restart. Only import trusted workflows.
- A browser cookie identifies each gallery. It expires 30 days after issue. Expiry, clearing cookies or switching browsers removes access to previous results. Download images you want to keep. Back up the entire `data/` directory to preserve admin credentials, workflows, jobs and files. Trash files can remain on disk after their records expire.
- The output node writes to an absolute path supplied by the web server. Remote ComfyUI instances require manual node installation and shared storage accessible at the same absolute path on both hosts.
- `.gitignore` excludes `data/`, `.runtime/`, local settings, logs and personal JSON exports in the project root. Before publishing, review `git status --short` and staged files. Include `web/pnpm-lock.yaml` and `web/dist/`.

## Development

Use Node.js 22.12+ and pnpm 8 to rebuild the frontend. Commit the updated `web/dist/` including its [third-party notices](web/dist/THIRD_PARTY_LICENSES.md) together with frontend changes.

```sh
cd web
pnpm install --frozen-lockfile
pnpm test
pnpm build
```

Run `python -m unittest discover -s tests -v` from the repository root for offline checks. To run manually, install `websocket-client` and run `python server.py`. This entry point checks connectivity and local node setup. Start ComfyUI separately. The development server (`pnpm dev`) proxies `/api` to `127.0.0.1:8189`.

## License

Comfy Web is distributed under the [Apache License 2.0](LICENSE). See the [third-party notices](web/dist/THIRD_PARTY_LICENSES.md) for the bundled frontend dependencies.
