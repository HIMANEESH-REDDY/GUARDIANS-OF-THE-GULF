import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from research_lab import service, report_archive

class TestReportArchive(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, {"STARFORGE_RESEARCH_DB": str(Path(tmp.name) / "reports.sqlite3")})
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(service.app, base_url=service.ORIGIN)
        self.addCleanup(self.client.close)
        self.headers = {"Origin": service.ORIGIN}
        self.evaluation = {"kind":"baseline","epochs":2,"holdoutCount":4,"accuracy":0.5,"precision":0.5,"recall":0.5,"f1":0.5}
        self.inventory = {"kind":"intake","files":4,"bytes":1024,"hashed":4,"duplicateFiles":1,"emptyFiles":0}

    def post(self, rows):
        return self.client.post("/api/research/browser-reports",json=rows,headers=self.headers)

    def test_archive_deduplication_and_separation(self):
        self.assertEqual(self.post([self.evaluation,self.inventory]).status_code,201)
        self.assertEqual(self.post([self.evaluation]).status_code,201)
        self.assertEqual(len(report_archive.list_summaries("baseline")),1)
        self.assertEqual(report_archive.list_summaries("baseline")[0]["summary"],self.evaluation)
        self.assertEqual(report_archive.list_summaries("intake")[0]["summary"],self.inventory)
        self.assertEqual(report_archive.list_summaries("baseline")[0]["source"],"browser-reported")
        self.assertEqual(self.client.get("/api/research/experiments").json(),[])
        self.assertEqual(self.client.delete("/api/research/browser-reports/baseline",headers=self.headers).status_code,200)
        self.assertEqual(report_archive.list_summaries("baseline"),[])
        self.assertEqual(len(report_archive.list_summaries("intake")),1)

    def test_reject_extra_fields_and_invalid_batch_atomically(self):
        invalid = {**self.inventory,"filename":"private.txt"}
        self.assertEqual(self.post([self.evaluation,invalid]).status_code,400)
        self.assertEqual(report_archive.list_summaries("baseline"),[])
        for bad in [{**self.evaluation,"accuracy":1.1},{**self.inventory,"files":True},{**self.inventory,"hashed":5}]:
            self.assertEqual(self.post([bad]).status_code,400)

    def test_origin_and_body_size(self):
        self.assertEqual(self.client.post("/api/research/browser-reports",json=[self.inventory],headers={"Origin":"https://example.invalid"}).status_code,403)
        self.assertEqual(self.client.post("/api/research/browser-reports",content=" "*17000,headers={**self.headers,"Content-Type":"application/json"}).status_code,413)
        self.assertEqual(self.client.get("/api/research/browser-reports/intake",headers={"Host":"example.invalid"}).status_code,403)

    def test_retention_and_legacy_provenance(self):
        for i in range(22):
            self.assertEqual(self.post([{**self.evaluation,"kind":"legacy","epochs":i+1}]).status_code,201)
        rows = report_archive.list_summaries("legacy")
        self.assertEqual(len(rows),20)
        self.assertEqual(rows[0]["summary"]["epochs"],22)
        self.assertEqual(rows[-1]["summary"]["epochs"],3)
        self.assertEqual(self.client.get("/api/research/experiments").json(),[])
