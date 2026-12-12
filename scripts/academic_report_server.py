"""Local-only, opt-in academic report companion. No live or sample data."""
import argparse
import importlib.util
import json
import os
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODEL = "gemma-4-31b-it"
ROUTE = "/__academic_report"
INSTRUCTIONS = (
    "Write a concise academic evaluation note, at most 100 words, using only "
    "the fixed aggregate benchmark numbers provided. State that external "
    "generalization and split independence are not certified. Do not infer "
    "operational performance, identify targets, or propose monitoring or deployment. "
    "Plain text only."
)

def fixed_summary():
    source = json.loads((ROOT / "frontend/src/data/historicalBenchmark.json").read_text(encoding="utf-8"))
    n = source["samples"]
    if type(n) is not int or n <= 0:
        raise ValueError("Invalid sample count")
    result = {"sample_count": n}
    for key in ("accuracy", "precision", "recall", "f1", "fpr"):
        v = source["metrics"][key]
        if type(v) not in (int, float) or not 0 <= v <= 1:
            raise ValueError("Invalid aggregate metric")
        result[key] = round(v * 100, 4)
    result.update(units="percent except sample_count", scope="fixed archived academic benchmark",
                  external_validation="not established", split_independence="not certified")
    return result

def configured():
    return bool(os.environ.get("ADAPTION_API_KEY")) and importlib.util.find_spec("adaption") is not None

def generate():
    from adaption import Adaption
    client = Adaption(timeout=30.0, max_retries=0)
    response = client.responses.create(
        model=MODEL, input=json.dumps(fixed_summary(), sort_keys=True),
        instructions=INSTRUCTIONS, tools=[], tool_choice="none", store=False,
        agentic_memory=False, self_improvement=False, max_output_tokens=1536, temperature=0.2)
    if response.status != "completed":
        raise RuntimeError("Incomplete draft")
    text = response.output_text
    if not isinstance(text, str) or not text.strip() or len(text) > 2000:
        raise RuntimeError("Invalid draft")
    return text.strip()

class ReportHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def expected_host(self):
        return "127.0.0.1:" + str(self.server.server_port)

    def host_ok(self):
        return self.headers.get("Host") == self.expected_host()

    def reply(self, status, data):
        raw = json.dumps(data, ensure_ascii=True).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if not self.host_ok():
            return self.reply(403, {"error": "invalid host"})
        if self.path == ROUTE + "/status":
            return self.reply(200, {"ready": self.server.ready(), "scope": "fixed-academic-only"})
        return super().do_GET()

    def do_HEAD(self):
        if not self.host_ok():
            self.send_error(403)
            return
        return super().do_HEAD()

    def list_directory(self, _path):
        self.send_error(403)
        return None

    def do_POST(self):
        if not self.host_ok() or self.headers.get("Origin") != "http://" + self.expected_host():
            return self.reply(403, {"error": "invalid origin"})
        if self.path != ROUTE or self.headers.get("X-Academic-Report") != "1":
            return self.reply(403, {"error": "invalid request"})
        if self.headers.get("Content-Type") != "application/json" or self.headers.get("Content-Length") != "2":
            self.close_connection = True
            return self.reply(400, {"error": "no request data accepted"})
        if self.rfile.read(2) != b"{}":
            return self.reply(400, {"error": "no request data accepted"})
        if not self.server.ready():
            return self.reply(503, {"error": "Adaption is not configured"})
        if not self.server.generation_lock.acquire(blocking=False):
            return self.reply(429, {"error": "a draft is already in progress"})
        try:
            if time.monotonic() - self.server.last_request < self.server.cooldown:
                return self.reply(429, {"error": "please allow the request cooldown"})
            self.server.last_request = time.monotonic()
            try:
                started = time.perf_counter()
                text = self.server.provider()
                if not isinstance(text, str) or not text.strip() or len(text) > 2000:
                    raise ValueError("invalid draft")
            except Exception:
                return self.reply(502, {"error": "Cloud generation unsuccessful; saved draft retained"})
            return self.reply(200, {"text": text, "model": MODEL, "elapsed_seconds": round(time.perf_counter()-started, 3)})
        finally:
            self.server.generation_lock.release()

def make_server(port=8765, provider=generate, ready=configured, cooldown=30):
    dist = ROOT / "frontend/dist"
    if not (dist / "index.html").is_file():
        raise RuntimeError("Build frontend first")
    server = ThreadingHTTPServer(("127.0.0.1", port), partial(ReportHandler, directory=str(dist)))
    server.provider = provider
    server.ready = ready
    server.cooldown = cooldown
    server.generation_lock = threading.Lock()
    server.last_request = float("-inf")
    return server

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with make_server(args.port) as server:
        print(f"http://127.0.0.1:{server.server_port}/?view=historical&feed=demo", flush=True)
        print("Cloud requests occur only after an explicit button click; credits may be used.", flush=True)
        server.serve_forever()
