"""Offline checks for history loading and reversible Trash operations."""

import io
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import server


class PersistenceTests(unittest.TestCase):
    sid = "test-session"
    job_id = "1" * 24

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        self.history = self.data / "jobs.json"
        self.owner = server.Runtime._owner(self.sid)
        self.file = self.data / "images" / self.owner / self.job_id / "test.png"
        self.file.parent.mkdir(parents=True)
        self.file.write_bytes(b"local")
        job = {"owner": self.owner, "state": "done", "created": 123, "outputs": [{"filename": "test.png"}]}
        server.write_json(self.history, {"version": 1, "jobs": {self.job_id: job}})

    def start(self):
        with patch("server.threading.Thread"):
            return server.Runtime(SimpleNamespace(data_dir=self.data), "http://example.invalid")

    def test_invalid_files_are_preserved_and_explain_recovery(self):
        for name in ("jobs", "folders"):
            path = self.data / f"{name}.json"
            original = path.read_bytes() if path.exists() else None
            for data in (b"{", b"[]", b"{}", ('{"%s":{"invalid":{}}}' % name).encode()):
                path.write_bytes(data)
                for lang, msg in (("zh", "从备份恢复"), ("en", "restore the file from a backup")):
                    with self.subTest(name=name, data=data, lang=lang), patch.dict(os.environ, APPMODE_LANG=lang):
                        with self.assertRaisesRegex(RuntimeError, msg) as error:
                            self.start()
                        self.assertIn(path.name, str(error.exception))
                        self.assertEqual(path.read_bytes(), data)
            if original is not None:
                path.write_bytes(original)

    def test_unreadable_history_never_replaced_with_an_empty_index(self):
        before = self.history.read_bytes()
        with patch("server.read_json", side_effect=PermissionError), self.assertRaises(RuntimeError):
            self.start()
        self.assertEqual(self.history.read_bytes(), before)

    def test_missing_or_locked_file_stays_in_gallery(self):
        runtime = self.start()
        before = self.history.read_bytes()
        with patch("server.os.replace", side_effect=PermissionError), self.assertRaises(server.AppError):
            runtime.trash_image(self.sid, self.job_id, 0)
        self.assertEqual(self.file.read_bytes(), b"local")
        self.file.unlink()
        with self.assertRaises(server.AppError):
            runtime.trash_image(self.sid, self.job_id, 0)
        self.assertIsNone(runtime.jobs[self.job_id]["outputs"][0]["trashed_at"])
        self.assertEqual(self.history.read_bytes(), before)

    def test_save_failure_undoes_move_and_restoration(self):
        runtime = self.start()
        for operation in ("trash_image", "restore_image"):
            before = self.history.read_bytes()
            action = getattr(runtime, operation)
            with patch.object(runtime, "_save_jobs", return_value=False), self.assertRaises(server.AppError):
                action(self.sid, self.job_id, 0)
            self.assertEqual(self.history.read_bytes(), before)
            self.assertEqual(runtime.get_image(self.sid, self.job_id, 0)[0], b"local")
            self.assertEqual(self.file.exists(), operation == "trash_image")
            action(self.sid, self.job_id, 0)
            runtime = self.start()
            self.assertEqual(runtime.get_image(self.sid, self.job_id, 0)[0], b"local")
        self.assertEqual(self.file.read_bytes(), b"local")

    def test_external_output_keeps_its_source_even_with_a_matching_local_name(self):
        runtime = self.start()
        job = runtime.jobs[self.job_id]
        job.update(state="queued", prompt_id="p", prompt={"7": {"class_type": "CustomSave"}})
        history = {"p": {"outputs": {"7": {"images": [{"filename": "test.png", "subfolder": "album"}]}}}}
        with patch.object(runtime, "_request_json", return_value=history):
            runtime.refresh(job)
        runtime.trash_image(self.sid, self.job_id, 0)
        runtime = self.start()
        response = io.BytesIO(b"remote")
        response.headers = {"Content-Type": "image/png"}
        with patch("server.urllib.request.urlopen", return_value=response):
            self.assertEqual(runtime.get_image(self.sid, self.job_id, 0)[0], b"remote")
        image = runtime.restore_image(self.sid, self.job_id, 0)["outputs"][0]
        self.assertIsNone(image["trashed_at"])
        self.assertEqual(image["subfolder"], "album")
        self.assertEqual(self.file.read_bytes(), b"local")

    def test_legacy_trash_record_restores_using_its_original_filename(self):
        payload = server.read_json(self.history)
        image = payload["jobs"][self.job_id]["outputs"][0]
        image.update(trashed_at=server.now(), trash_name="renamed.png")
        deleted = self.data / "trash" / self.owner / self.job_id / "renamed.png"
        deleted.parent.mkdir(parents=True)
        self.file.replace(deleted)
        server.write_json(self.history, payload)
        self.start().restore_image(self.sid, self.job_id, 0)
        self.assertEqual(self.file.read_bytes(), b"local")
        self.assertFalse(deleted.exists())
