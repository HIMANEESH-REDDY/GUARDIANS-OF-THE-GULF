"""Loopback-only educational CNN lab for benign environmental and classroom image research."""
import base64
import hashlib
import io
import json
import sqlite3
import threading
import uuid
from pathlib import Path
from typing import Any
import numpy as np
import torch
from torch import nn
from PIL import Image, ImageOps
from fastapi import FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from research_lab.experiment_repository import local_repository
from research_lab import report_archive

MAX_BODY = 16 * 1024 * 1024
MAX_IMAGES = 128
MAX_IMAGE = 512 * 1024
ALLOWED = {"forest", "grassland", "bare-soil", "snow", "flowers", "fruit", "leaves"}
ORIGIN = "http://127.0.0.1:4176"
Image.MAX_IMAGE_PIXELS = 4_000_000
torch.set_num_threads(2)
app = FastAPI(title="Local Research Lab", docs_url=None, redoc_url=None, openapi_url=None)
lock = threading.Lock()
jobs: dict[str, dict[str, Any]] = {}

def guard(request: Request):
    if request.headers.get("host") != "127.0.0.1:4176":
        raise HTTPException(403, "Use the loopback address")
    if request.method != "GET" and request.headers.get("origin") != ORIGIN:
        raise HTTPException(403, "Same-origin requests only")

def decode_split(rows, seen, cancelled=None):
    if not isinstance(rows, list) or not 1 <= len(rows) <= MAX_IMAGES:
        raise ValueError("Use 1–128 images per split")
    labels, images = [], []
    for row in rows:
        if cancelled is not None and cancelled.is_set():
            raise InterruptedError()
        if not isinstance(row, dict):
            raise ValueError("Each image entry must be an object")
        label = row.get("label")
        if not isinstance(label, str) or label not in ALLOWED:
            raise ValueError("Use supported environmental or classroom labels")
        encoded = row.get("image")
        if not isinstance(encoded, str) or len(encoded) > MAX_IMAGE * 4 // 3 + 8:
            raise ValueError("Maximum 512 KiB per image")
        data = base64.b64decode(encoded, validate=True)
        if len(data) > MAX_IMAGE:
            raise ValueError("Maximum 512 KiB per image")
        digest = hashlib.sha256(data).hexdigest()
        if digest in seen:
            raise ValueError("Exact duplicate image in the selected splits")
        seen.add(digest)
        with Image.open(io.BytesIO(data)) as image:
            if image.format not in {"PNG", "JPEG", "WEBP"} or image.width * image.height > 4_000_000:
                raise ValueError("Unsupported image format or dimensions")
            arr = np.array(ImageOps.fit(image.convert("RGB"), (48,48)), dtype=np.float32) / 255
        images.append(torch.from_numpy(arr).permute(2,0,1))
        labels.append(label)
    return torch.stack(images), labels

class TinyCNN(nn.Module):
    def __init__(self, classes):
        super().__init__()
        self.net = nn.Sequential(nn.Conv2d(3,12,3,padding=1),nn.ReLU(),nn.MaxPool2d(2),
            nn.Conv2d(12,24,3,padding=1),nn.ReLU(),nn.MaxPool2d(2),
            nn.Conv2d(24,32,3,padding=1),nn.ReLU(),nn.AdaptiveAvgPool2d((3,3)),
            nn.Flatten(),nn.Linear(32*3*3,classes))
    def forward(self,x):
        return self.net(x)

def metrics_for(expected, predicted, labels):
    k=len(labels); matrix=[[0]*k for _ in labels]
    for a,b in zip(expected,predicted): matrix[a][b]+=1
    p=[];r=[];f=[]
    for i in range(k):
        tp=matrix[i][i]
        pp=tp/max(1,sum(row[i] for row in matrix));rr=tp/max(1,sum(matrix[i]))
        p.append(pp);r.append(rr);f.append(2*pp*rr/(pp+rr) if pp+rr else 0)
    return {"labels":labels,"matrix":matrix,"count":len(expected),
        "accuracy":sum(matrix[i][i] for i in range(k))/len(expected),
        "precision":sum(p)/k,"recall":sum(r)/k,"f1":sum(f)/k}

def update(job, **changes):
    with lock: job.update(changes)

def complete(job, metrics):
    # Completion and cancellation share the same lock: an accepted cancellation
    # cannot race with publication of a completed result.
    with lock:
        if job["cancel"].is_set():
            job.update(state="cancelled", message="Run cancelled")
        else:
            try:
                local_repository().save_completed(job["id"], job["loss"], job["counts"], metrics)
            except (OSError, sqlite3.Error, ValueError):
                job.update(state="failed", message="Local experiment storage failed; no completed report was published")
                return
            job.update(state="completed", metrics=metrics, message="Completed - supplied holdout only", progress=1.)


def train(job, body):
    try:
        seen=set()
        x,a=decode_split(body["train"],seen,job["cancel"])
        y,b=decode_split(body["test"],seen,job["cancel"])
        if job["cancel"].is_set(): raise InterruptedError()
        labels=sorted(set(a))
        if len(labels)<2 or set(b)!=set(labels) or any(a.count(c)<2 for c in labels):
            raise ValueError("Each class requires at least 2 training images and 1 holdout image")
        targets=torch.tensor([labels.index(c) for c in a])
        counts=[{"label":c,"train":a.count(c),"test":b.count(c)} for c in labels]
        torch.manual_seed(42)
        model=TinyCNN(len(labels))
        optimizer=torch.optim.Adam(model.parameters(), lr=.001)
        loss_fn=nn.CrossEntropyLoss()
        update(job,state="training",counts=counts,message="Training on CPU")
        for epoch in range(body["epochs"]):
            if job["cancel"].is_set(): raise InterruptedError()
            model.train(); total=0.
            for indices in torch.randperm(len(x)).split(8):
                if job["cancel"].is_set(): raise InterruptedError()
                optimizer.zero_grad()
                loss=loss_fn(model(x[indices]),targets[indices])
                loss.backward();optimizer.step()
                total+=float(loss.detach())*len(indices)
            with lock:
                job["loss"].append(total/len(x))
                job["progress"]=(epoch+1)/body["epochs"]
                job["message"]=f"Epoch {epoch+1} / {body['epochs']}"
        if job["cancel"].is_set(): raise InterruptedError()
        model.eval()
        with torch.inference_mode():
            pred=model(y).argmax(1).tolist()
        complete(job,metrics_for([labels.index(c) for c in b],pred,labels))
    except InterruptedError:
        update(job,state="cancelled",message="Run cancelled")
    except (ValueError,KeyError,TypeError, OSError, Image.DecompressionBombError) as exc:
        update(job,state="failed",message=str(exc)[:200])
    except Exception:
        update(job,state="failed",message="Training failed. Check local service console.")

@app.get("/api/research/model3/status")
def model3_availability(request: Request):
    guard(request)
    from research_lab.model3_status import model3_status
    return model3_status()

@app.get("/api/research/health")
def health(request:Request):
    guard(request)
    return {"engine":"PyTorch CNN","torch":torch.__version__,"device":"CPU","labels":sorted(ALLOWED),"max_images":MAX_IMAGES}

@app.post("/api/research/train",status_code=202)
async def start(request:Request):
    guard(request)
    if request.headers.get("content-type","").split(";")[0]!="application/json":
        raise HTTPException(415,"JSON only")
    raw=bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw)>MAX_BODY: raise HTTPException(413,"Request exceeds 16 MiB")
    try: body=json.loads(raw)
    except (ValueError,UnicodeError): raise HTTPException(400,"Invalid JSON")
    if not isinstance(body,dict) or type(body.get("epochs")) is not int or not 1<=body["epochs"]<=30:
        raise HTTPException(400,"Epochs must be 1–30")
    if not all(isinstance(body.get(k),list) and 1<=len(body[k])<=MAX_IMAGES for k in ("train","test")):
        raise HTTPException(400,"Select both splits, at most 128 images each")
    with lock:
        if any(j["state"] in {"validating","training"} for j in jobs.values()):
            raise HTTPException(409,"One local training job at a time")
        jobs.clear()
        job_id=uuid.uuid4().hex
        job={"id":job_id,"state":"validating","progress":0.,"loss":[],"counts":[],"metrics":None,
             "message":"Validating data","cancel":threading.Event()}
        jobs[job_id]=job
    threading.Thread(target=train,args=(job,body),daemon=True).start()
    return {"id":job_id}

@app.get("/api/research/jobs/{job_id}")
def status(job_id:str,request:Request):
    guard(request)
    with lock:
        if job_id not in jobs: raise HTTPException(404,"Job not found")
        return {k:(list(v) if isinstance(v,list) else v) for k,v in jobs[job_id].items() if k!="cancel"}

@app.post("/api/research/jobs/{job_id}/cancel")
def cancel(job_id:str,request:Request):
    guard(request)
    with lock:
        if job_id not in jobs: raise HTTPException(404,"Job not found")
        job=jobs[job_id]
        if job["state"] not in {"validating", "training"}:
            return {"requested":False}
        job["cancel"].set()
    return {"requested":True}

@app.get("/api/research/experiments")
def list_experiments(request: Request):
    guard(request)
    try:
        return local_repository().list_completed()
    except (OSError, sqlite3.Error, ValueError):
        raise HTTPException(503, "Local experiment history unavailable")

@app.delete("/api/research/experiments")
def clear_experiments(request: Request):
    guard(request)
    with lock:
        if any(j["state"] in {"validating", "training"} for j in jobs.values()):
            raise HTTPException(409, "Finish or cancel training before clearing history")
        try:
            local_repository().clear()
        except (OSError, sqlite3.Error):
            raise HTTPException(503, "Local experiment history unavailable")
    return {"cleared": True}


@app.get("/api/research/browser-reports/{kind}")
def browser_reports(kind: str, request: Request):
    guard(request)
    try:
        return report_archive.list_summaries(kind)
    except ValueError:
        raise HTTPException(400, "Invalid report kind")
    except (OSError, sqlite3.Error):
        raise HTTPException(503, "Local report archive unavailable")

@app.post("/api/research/browser-reports", status_code=201)
async def save_browser_reports(request: Request):
    guard(request)
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        raise HTTPException(415, "JSON only")
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 16384:
            raise HTTPException(413, "Report request exceeds 16 KiB")
    try:
        return {"submitted": report_archive.save_summaries(json.loads(raw))}
    except (ValueError, UnicodeError, RecursionError, OverflowError):
        raise HTTPException(400, "Invalid aggregate report")
    except (OSError, sqlite3.Error):
        raise HTTPException(503, "Local report archive unavailable")

@app.delete("/api/research/browser-reports/{kind}")
def clear_browser_reports(kind: str, request: Request):
    guard(request)
    try:
        report_archive.clear_summaries(kind)
    except ValueError:
        raise HTTPException(400, "Invalid report kind")
    except (OSError, sqlite3.Error):
        raise HTTPException(503, "Local report archive unavailable")
    return {"cleared": True}


dist=Path(__file__).resolve().parents[1]/"frontend"/"dist"
if dist.is_dir(): app.mount("/", StaticFiles(directory=dist,html=True),name="frontend")
