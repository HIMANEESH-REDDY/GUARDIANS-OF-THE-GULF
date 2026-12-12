import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from research_lab import service
from research_lab.experiment_repository import ExperimentRepository
from research_lab.test_service import fixture

class TestExperimentHistory(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "experiments.sqlite3"
        self.env = patch.dict(os.environ, {"STARFORGE_RESEARCH_DB": str(self.path)})
        self.env.start()
        with service.lock:
            service.jobs.clear()
        self.client = TestClient(service.app, base_url=service.ORIGIN)
        self.headers = {"Origin": service.ORIGIN}

    def tearDown(self):
        self.client.close()
        self.env.stop()
        self.tmp.cleanup()

    def test_completed_history_survives_new_repository_and_empty_jobs(self):
        body = {"train": [fixture(c,i) for c in ("fruit","leaves") for i in range(4)],
                "test": [fixture(c,5) for c in ("fruit","leaves")], "epochs": 2}
        response = self.client.post("/api/research/train", json=body, headers=self.headers)
        self.assertEqual(response.status_code, 202)
        jid = response.json()["id"]
        for _ in range(200):
            result = self.client.get("/api/research/jobs/" + jid).json()
            if result["state"] not in ("validating","training"):
                break
            time.sleep(.05)
        self.assertEqual(result["state"], "completed", result)
        with service.lock:
            service.jobs.clear()
        records = ExperimentRepository(self.path).list_completed()
        self.assertEqual(len(records),1)
        self.assertEqual(records[0]["id"],jid)
        self.assertEqual(records[0]["metrics"],result["metrics"])
        self.assertEqual(records[0]["loss"],result["loss"])
        self.assertEqual(self.client.get("/api/research/experiments").json(), records)
        self.assertEqual(self.client.delete("/api/research/experiments",headers={"Origin":"https://example.invalid"}).status_code,403)
        self.assertEqual(self.client.get("/api/research/experiments").json(),records)
        self.assertEqual(self.client.delete("/api/research/experiments",headers=self.headers).status_code,200)
        self.assertEqual(ExperimentRepository(self.path).list_completed(),[])

    def test_bounded_retention_and_duplicate_id(self):
        repo=ExperimentRepository(self.path)
        for i in range(22):
            repo.save_completed(str(i),[.2],[],{})
        repo.save_completed("21",[.9],[],{})
        rows=repo.list_completed()
        self.assertEqual(len(rows),20)
        self.assertEqual(rows[0]["id"],"21")
        self.assertEqual(rows[0]["loss"],[.2])

    def test_cancelled_completion_not_saved(self):
        import threading
        job={"id":"cancelled","loss":[.2],"counts":[],"cancel":threading.Event(),"metrics":None}
        job["cancel"].set()
        service.complete(job,{})
        self.assertEqual(job["state"],"cancelled")
        self.assertEqual(ExperimentRepository(self.path).list_completed(),[])

    def test_storage_failure_does_not_publish_completed_result(self):
        import threading
        job={"id":"failed","loss":[.2],"counts":[],"cancel":threading.Event(),"metrics":None}
        with patch("research_lab.service.local_repository",side_effect=OSError("test failure")):
            service.complete(job,{})
        self.assertEqual(job["state"],"failed")
        self.assertIsNone(job["metrics"])
