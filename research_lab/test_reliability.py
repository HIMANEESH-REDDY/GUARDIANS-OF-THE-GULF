"""Isolated same-origin ASGI tests; no running service or external requests."""
import threading
import time
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from research_lab import service
from research_lab.test_service import fixture

class TestResearchReliability(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict("os.environ", {"STARFORGE_RESEARCH_DB": str(Path(tmp.name) / "test.sqlite3")})
        env.start()
        self.addCleanup(env.stop)
        with service.lock:
            service.jobs.clear()
        self.client=TestClient(service.app,base_url=service.ORIGIN)
        self.headers={"Origin":service.ORIGIN}

    def post(self,path,body=None):
        return self.client.post(path,json=body,headers=self.headers)

    def wait(self,id):
        for _ in range(200):
            response=self.client.get("/api/research/jobs/"+id)
            self.assertEqual(response.status_code,200)
            value=response.json()
            if value["state"] not in {"validating","training"}: return value
            time.sleep(.05)
        self.fail("Training did not finish")

    def test_validation_cancel(self):
        event=threading.Event()
        event.set()
        with self.assertRaises(InterruptedError):
            service.decode_split([fixture("leaves",0)],set(),event)

    def test_cancelled_completion_never_publishes_metrics(self):
        job={"state":"training","cancel":threading.Event(),"metrics":None}
        job["cancel"].set()
        service.complete(job,{"accuracy":1})
        self.assertEqual(job["state"],"cancelled")
        self.assertIsNone(job["metrics"])

    def test_terminal_cancel_is_not_accepted(self):
        with service.lock:
            service.jobs["terminal"]={"state":"completed","cancel":threading.Event()}
        r=self.post("/api/research/jobs/terminal/cancel")
        self.assertEqual(r.json(),{"requested":False})
        self.assertFalse(service.jobs["terminal"]["cancel"].is_set())

    def test_invalid_row_fails_cleanly(self):
        r=self.post("/api/research/train",{"train":[None],"test":[fixture("fruit",2)],"epochs":1})
        self.assertEqual(r.status_code,202)
        outcome=self.wait(r.json()["id"])
        self.assertEqual(outcome["state"],"failed")
        self.assertIn("entry must be an object",outcome["message"])

    def test_synthetic_training_and_terminal_cancel(self):
        train=[fixture(c,i) for c in ("leaves","fruit") for i in range(4)]
        holdout=[fixture(c,i) for c in ("leaves","fruit") for i in range(4,6)]
        r=self.post("/api/research/train",{"train":train,"test":holdout,"epochs":2})
        self.assertEqual(r.status_code,202)
        id=r.json()["id"]
        outcome=self.wait(id)
        self.assertEqual(outcome["state"],"completed",outcome["message"])
        self.assertEqual(outcome["metrics"]["count"],4)
        self.assertEqual(len(outcome["loss"]),2)
        self.assertEqual(self.post("/api/research/jobs/"+id+"/cancel").json(),{"requested":False})

    def test_cross_origin_rejected(self):
        r=self.client.post("/api/research/train",json={},headers={"Origin":"https://example.invalid"})
        self.assertEqual(r.status_code,403)

if __name__=="__main__":
    unittest.main()
