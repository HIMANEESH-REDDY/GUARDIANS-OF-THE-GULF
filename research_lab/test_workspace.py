"""Verify the local educational research UI and API share a built origin."""
import re
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from research_lab.service import app, dist

ORIGIN = "http://127.0.0.1:4176"

class TestWorkspace(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict("os.environ", {"STARFORGE_RESEARCH_DB": str(Path(tmp.name) / "test.sqlite3")})
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app, base_url=ORIGIN)

    def tearDown(self):
        self.client.close()

    def test_built_research_entry_and_assets(self):
        self.assertTrue((dist / "index.html").is_file(), "Build frontend first")
        response = self.client.get("/?view=datasets")
        self.assertEqual(response.status_code, 200)
        self.assertIn("text/html", response.headers["content-type"])
        assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', response.text)
        self.assertTrue(assets, "Expected compiled assets")
        for path in assets:
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 200)

    def test_same_origin_health_and_rejected_requests(self):
        response = self.client.get("/api/research/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["device"], "CPU")
        self.assertEqual(self.client.get("/api/research/health", headers={"Host":"example.invalid"}).status_code, 403)
        self.assertEqual(self.client.post("/api/research/train", json={}, headers={"Origin":"http://example.invalid"}).status_code, 403)
        self.assertEqual(self.client.post("/api/research/train", json={}, headers={"Origin":ORIGIN}).status_code, 400)
        self.assertEqual(self.client.get("/api/research/jobs/missing").status_code, 404)

    def test_synthetic_job_lifecycle(self):
        from research_lab.test_service import fixture
        import time
        train = [fixture(c, i) for c in ("leaves", "fruit") for i in range(4)]
        test = [fixture(c, 5) for c in ("leaves", "fruit")]
        response = self.client.post("/api/research/train", json={"train":train,"test":test,"epochs":2}, headers={"Origin":ORIGIN})
        self.assertEqual(response.status_code, 202)
        path = "/api/research/jobs/" + response.json()["id"]
        for _ in range(120):
            status = self.client.get(path)
            self.assertEqual(status.status_code, 200)
            result = status.json()
            if result["state"] not in {"validating","training"}:
                break
            time.sleep(.1)
        self.assertEqual(result["state"], "completed", result)
        self.assertEqual(result["metrics"]["count"], 2)
        self.assertEqual(len(result["loss"]), 2)


if __name__ == "__main__":
    unittest.main()
