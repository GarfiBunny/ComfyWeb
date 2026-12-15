"""Offline startup checks. No real ComfyUI, user data or model is touched."""

import io
import os
import socket
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import comfy_setup
import console_log
import launcher
import node_setup
import server


class StartupTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.data = self.base / "data"
        self.install = self.base / "ComfyUI_windows_portable" / "ComfyUI"
        (self.install / "custom_nodes").mkdir(parents=True)
        (self.install / "main.py").touch()
        self.link = self.install / "custom_nodes" / node_setup.NODE_NAME
        env = patch.dict(os.environ, {"APPDATA": str(self.base), "APPMODE_LANG": "en"}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        root = patch.object(node_setup, "ROOT", self.base / "Comfy Web")
        root.start()
        self.addCleanup(root.stop)
        capture = redirect_stdout(io.StringIO())
        self.output = capture.__enter__()
        self.addCleanup(capture.__exit__, None, None, None)

    def test_portable_and_saved_location(self):
        self.assertEqual(node_setup.find_install(self.data), self.install)
        python = self.install.parent / "python_embeded" / "python.exe"
        python.parent.mkdir()
        python.touch()
        command = comfy_setup._command(self.install, 8188)
        self.assertEqual(command[0], str(python))
        self.assertIn("--windows-standalone-build", command)
        node_setup.remember_install(self.data, self.install)
        with patch.object(node_setup, "ROOT", self.base / "other" / "web"):
            self.assertEqual(node_setup.find_install(self.data), self.install)

    def test_explicit_path_is_authoritative(self):
        os.environ["COMFYUI_DIR"] = str(self.base / "missing")
        self.assertIsNone(node_setup.find_install(self.data))
        os.environ["COMFYUI_DIR"] = str(self.install.parent)
        self.assertEqual(node_setup.find_install(self.data), self.install)

    def test_desktop_config(self):
        desktop = self.base / "Comfy Desktop"
        config = desktop / "instance-model-paths" / "test.yaml"
        config.parent.mkdir(parents=True)
        config.touch()
        server.write_json(desktop / "installations.json", [{"id": "test", "installPath": str(self.install.parent)}])
        with patch.object(node_setup, "ROOT", self.base / "other" / "web"):
            self.assertEqual(node_setup.find_install(self.data), self.install)
            self.assertEqual(node_setup.model_paths(self.install), config)

    def test_node_link_idempotent_and_repairs_orphan(self):
        old = self.base / "old" / "comfy_nodes" / node_setup.NODE_NAME
        old.mkdir(parents=True)
        with patch.object(node_setup, "TARGET", old):
            node_setup._link(self.link)
        old.rmdir()
        for _ in range(2):
            node_setup.ensure_save_node(self.install)
            self.assertEqual(self.link.resolve(), node_setup.TARGET)

    def test_manual_node_unchanged_and_opt_out(self):
        os.environ["APPMODE_AUTO_NODE"] = "0"
        node_setup.ensure_save_node(self.install)
        self.assertFalse(self.link.exists())
        del os.environ["APPMODE_AUTO_NODE"]
        self.link.mkdir()
        node_setup.ensure_save_node(self.install)
        self.assertTrue(self.link.is_dir())
        self.assertEqual(list(self.link.iterdir()), [])
        existing = self.link / "__init__.py"
        existing.write_text("existing", "utf-8")
        node_setup.ensure_save_node(self.install)
        self.assertEqual(existing.read_text("utf-8"), "existing")

    def test_health_checks_api_and_actual_node(self):
        for stats, node, expected in [
            (b"<html>not an API</html>", b"{}", (False, False)),
            (b'{"other":1}', b"{}", (False, False)),
            (b'{"system":{},"devices":[]}', b"{}", (True, False)),
            (b'{"system":{},"devices":[]}', TimeoutError(), (True, False)),
            (b'{"system":{},"devices":[]}', b'{"AppModeSaveImage":{}}', (True, True)),
        ]:
            def response(data):
                if isinstance(data, Exception):
                    return data
                result = io.BytesIO(data)
                result.status = 200
                return result

            with self.subTest(expected=expected), patch("urllib.request.urlopen", side_effect=[response(stats), response(node)]):
                result = comfy_setup.health(comfy_setup.DEFAULT_URL)
                self.assertEqual((result["comfy_ok"], result["save_node_ok"]), expected)

    @patch("comfy_setup._start")
    @patch("comfy_setup._api", return_value={})
    def test_no_install_warns_and_stays_offline(self, api, start):
        os.environ["COMFYUI_DIR"] = str(self.base / "missing")
        _, process = comfy_setup.prepare_comfy(self.data, comfy_setup.DEFAULT_URL, auto_start=True)
        self.assertIsNone(process)
        self.assertIn("[WARN]", self.output.getvalue())
        self.assertIn("COMFYUI_DIR", self.output.getvalue())
        start.assert_not_called()

    @patch("comfy_setup._start")
    @patch("comfy_setup._api", side_effect=[{}, {"system": {}, "devices": []}, {"AppModeSaveImage": {}}])
    def test_reuse_live_desktop_without_writes(self, api, start):
        url, child = comfy_setup.prepare_comfy(self.data, comfy_setup.DEFAULT_URL, auto_start=True)
        self.assertEqual(url, "http://127.0.0.1:8000")
        self.assertIsNone(child)
        start.assert_not_called()
        self.assertFalse(self.link.exists())

    @patch("comfy_setup._start")
    @patch("comfy_setup._api", return_value={})
    def test_remote_does_not_change_local_install(self, api, start):
        comfy_setup.prepare_comfy(self.data, "https://example.invalid", auto_start=True)
        start.assert_not_called()
        self.assertFalse(self.link.exists())

    @patch("comfy_setup._start")
    @patch("comfy_setup._api", return_value={})
    def test_start_after_link_and_respect_switch(self, api, start):
        os.environ["COMFYUI_DIR"] = str(self.install)
        os.environ["APPMODE_AUTO_START"] = "0"
        url = "http://127.0.0.1:8123"
        comfy_setup.prepare_comfy(self.data, url, auto_start=True)
        start.assert_not_called()
        self.assertTrue(self.link.is_dir())
        del os.environ["APPMODE_AUTO_START"]
        comfy_setup.prepare_comfy(self.data, url, auto_start=True)
        start.assert_called_once_with(self.install, url, 8123, self.data)

    @patch("subprocess.Popen")
    def test_occupied_port_does_not_start_second_process(self, popen):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            sock.listen()
            port = sock.getsockname()[1]
            comfy_setup._start(self.install, f"http://127.0.0.1:{port}", port, self.data)
            self.assertIn("[WARN]", self.output.getvalue())
            popen.assert_not_called()

    def test_dist_is_complete(self):
        with patch("subprocess.run") as run:
            launcher.prepare_web()
            run.assert_not_called()

    def test_first_run_and_restart_start_empty(self):
        for _ in range(2):
            registry = server.Registry(self.data, comfy_setup.DEFAULT_URL)
            self.assertEqual(registry.list_admin(), [])
            self.assertEqual(registry.list_public(), [])
            self.assertEqual(list(registry.workflows_dir.iterdir()), [])
            self.assertEqual(registry.public_site()["brand"], "Comfy Web")

    def test_workflow_labels_keep_their_origin_across_reload(self):
        registry = server.Registry(self.data, comfy_setup.DEFAULT_URL)
        entries = [
            ["1:width", "width"],
            ["1:height", "height", {"label": "高度"}],
            ["1:text", "text"],
            ["1:steps", "steps"],
        ]
        ui = {
            "nodes": [{"id": 1, "title": "提示词", "inputs": [{"name": "steps", "label": "采样步数"}]}],
            "extra": {"linearData": {"inputs": entries}},
        }
        api = {"1": {"class_type": "TestNode", "inputs": {"width": 512, "height": 512, "text": "山", "steps": 25}}}
        with patch("server.convert_ui_workflow", return_value=api), patch("server.fetch_combo_options", return_value={}):
            app, _ = registry.add(ui, title="Uploaded")
        fields = app.public_config()["fields"]
        self.assertEqual([field["label"] for field in fields], ["宽度", "高度", "提示词", "采样步数"])
        self.assertEqual([bool(field.get("custom_label")) for field in fields], [False, True, True, True])
        app.save_layout({"fields": {"1.width": {"type": "int", "label": "宽度"}}})
        app = server.Registry(self.data, comfy_setup.DEFAULT_URL).get(app.id)
        self.assertTrue(app.public_config()["fields"][0]["custom_label"])
        self.assertFalse(app.admin_layout()["fields"][0].get("custom_label"))
        self.assertEqual(app.public_config()["fields"][2]["default"], "山")

    def test_empty_appmode_does_not_trigger_conversion(self):
        registry = server.Registry(self.data, comfy_setup.DEFAULT_URL)
        with patch("server.convert_ui_workflow") as convert:
            for linear in (None, {}, {"inputs": []}, {"inputs": "invalid"}):
                with self.subTest(linear=linear), self.assertRaises(server.AppError):
                    registry.add({"nodes": [], "extra": {"linearData": linear}})
            convert.assert_not_called()
        self.assertEqual(registry.list_public(), [])

    def test_unresolved_appmode_inputs_never_publish_other_fields(self):
        registry = server.Registry(self.data, comfy_setup.DEFAULT_URL)
        ui = {"nodes": [], "extra": {"linearData": {"inputs": [["1:width", "width"]]}}}
        api = {"1": {"class_type": "TestNode", "inputs": {"width": 512, "text": "private"}}}
        with patch("server.convert_ui_workflow", return_value=api), patch("server.fetch_combo_options", return_value={}):
            app, _ = registry.add(ui, title="Original")
            before = app.public_config()
            self.assertEqual([field["key"] for field in before["fields"]], ["1.width"])
            broken = {"nodes": [], "extra": {"linearData": {"inputs": [["9:missing", "missing"]]}}}
            for sampler in (False, True):
                if sampler:
                    api["2"] = {"class_type": "KSampler", "inputs": {"seed": 123}}
                with self.subTest(sampler=sampler), self.assertRaises(server.AppError) as error:
                    registry.add(broken)
                self.assertEqual(error.exception.status, 422)
                with self.assertRaises(server.AppError):
                    registry.replace(app.id, broken, title="Invalid")
            updated, _ = registry.add(ui, title="With seed")
            self.assertEqual([field["key"] for field in updated.public_config()["fields"]], ["1.width", "2.seed"])
        reloaded = server.Registry(self.data, comfy_setup.DEFAULT_URL)
        self.assertEqual(len(reloaded.list_admin()), 2)
        self.assertEqual(reloaded.get(app.id).public_config(), before)

    def test_uploaded_workflow_survives_restart_and_stays_deleted(self):
        registry = server.Registry(self.data, comfy_setup.DEFAULT_URL)
        registry.update_site({"brand": "Custom title"})
        ui = {"nodes": [], "extra": {"linearData": {"inputs": [["1:amount", "amount"]], "outputs": []}}}
        api = {"1": {"class_type": "CustomNode", "inputs": {"amount": 1}}}
        with patch("server.convert_ui_workflow", return_value=api), patch("server.fetch_combo_options", return_value={}):
            app, _ = registry.add(ui, title="Uploaded")
        reloaded = server.Registry(self.data, comfy_setup.DEFAULT_URL)
        self.assertEqual(reloaded.public_site()["brand"], "Custom title")
        self.assertEqual([item.id for item in reloaded.list_public()], [app.id])
        reloaded.delete(app.id)
        self.assertEqual(server.Registry(self.data, comfy_setup.DEFAULT_URL).list_admin(), [])

    def test_console_uses_display_language_unless_overridden(self):
        del os.environ["APPMODE_LANG"]
        for language in ("zh-CN", "zh-TW", "zh-HK", "zh_Hans", "en-US", "ja-JP", "de-DE"):
            with self.subTest(language=language), patch("console_log._system_language", return_value=language):
                expected = "中" if language.startswith("zh") else "EN"
                self.assertEqual(console_log.text("中", "EN"), expected)
                with patch.dict(os.environ, {"APPMODE_LANG": "en"}):
                    self.assertEqual(console_log.text("中", "EN"), "EN")

    @patch("comfy_setup._api", return_value={})
    def test_warnings_match_console_language(self, api):
        os.environ["COMFYUI_DIR"] = str(self.base / "missing")
        for language in ("zh", "en"):
            output = io.StringIO()
            with patch.dict(os.environ, {"APPMODE_LANG": language}), redirect_stdout(output):
                comfy_setup.prepare_comfy(self.data, comfy_setup.DEFAULT_URL, auto_start=True)
            message = output.getvalue()
            self.assertIn("[Comfy Web]", message)
            if language == "zh":
                self.assertIn("未找到 ComfyUI 安装目录", message)
                self.assertIn("[警告]", message)
            else:
                self.assertIn("ComfyUI installation not found", message)
                self.assertNotRegex(message, r"[\u4e00-\u9fff]")
