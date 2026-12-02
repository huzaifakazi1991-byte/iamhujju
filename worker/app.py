import asyncio
import json
import os
import random
import re
import time
import uuid
from dataclasses import dataclass, field

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

WORKER_KEY = os.environ.get("WORKER_KEY", "")
ENGINE = os.environ.get("RENDER_ENGINE", "mock")
COMFYUI_URL = os.environ.get("COMFYUI_URL", "").rstrip("/")
COMFY_WORKFLOW_JSON = os.environ.get("COMFY_WORKFLOW_JSON", "")
COMFY_WORKFLOW_FILE = os.environ.get("COMFY_WORKFLOW_FILE", "")
DEFAULT_MODELS = "wan-2.2-t2v,flux-schnell"
ALLOWED_KINDS = {"image", "video"}

app = FastAPI(title="iamhujju GPU worker", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("WORKER_ALLOWED_ORIGINS", "*").split(","),
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@dataclass
class Job:
    id: str
    model: str
    prompt: str
    kind: str
    status: str = "queued"
    outputs: list[str] = field(default_factory=list)
    error: str | None = None
    created_at: float = field(default_factory=time.time)


JOBS: dict[str, Job] = {}
JOBS_LOCK = asyncio.Lock()
MAX_JOBS_KEPT = int(os.environ.get("MAX_JOBS_KEPT", "500"))
S3_ENDPOINT = os.environ.get("OUTPUT_S3_ENDPOINT", "").rstrip("/")
S3_BUCKET = os.environ.get("OUTPUT_S3_BUCKET", "")
S3_ACCESS_KEY = os.environ.get("OUTPUT_S3_ACCESS_KEY", "")
S3_SECRET_KEY = os.environ.get("OUTPUT_S3_SECRET_KEY", "")
S3_PUBLIC_URL = os.environ.get("OUTPUT_S3_PUBLIC_URL", "").rstrip("/")
S3_REGION = os.environ.get("OUTPUT_S3_REGION", "auto")


def s3_configured() -> bool:
    return bool(S3_ENDPOINT and S3_BUCKET and S3_ACCESS_KEY and S3_SECRET_KEY and S3_PUBLIC_URL)


def upload_to_s3(key: str, data: bytes, content_type: str) -> str:
    import boto3

    client = boto3.client(
        "s3",
        endpoint_url=S3_ENDPOINT,
        aws_access_key_id=S3_ACCESS_KEY,
        aws_secret_access_key=S3_SECRET_KEY,
        region_name=S3_REGION,
    )
    client.put_object(Bucket=S3_BUCKET, Key=key, Body=data, ContentType=content_type)
    return f"{S3_PUBLIC_URL}/{key}"


CONTENT_TYPES = {"mp4": "video/mp4", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif"}


async def persist_output(client: "httpx.AsyncClient", view_url: str, filename: str, job: Job) -> str:
    res = await client.get(view_url)
    res.raise_for_status()
    ext = os.path.splitext(filename)[1].lstrip(".").lower() or "bin"
    key = f"renders/{time.strftime('%Y/%m/%d')}/{job.id}-{job.model}.{ext}"
    # Paid renders must only ever return a DURABLE storage URL. If the upload
    # fails we do NOT fall back to the ephemeral ComfyUI view URL (it dies with
    # the worker): the raised error fails the job, the platform observes a
    # FAILED status and releases the customer's reservation for a safe retry.
    # One retry in case of a transient storage blip.
    try:
        return await asyncio.to_thread(upload_to_s3, key, res.content, CONTENT_TYPES.get(ext, "application/octet-stream"))
    except Exception as err:
        print(f"[worker] S3 upload failed, retrying once: {err}")
        await asyncio.sleep(2)
        return await asyncio.to_thread(upload_to_s3, key, res.content, CONTENT_TYPES.get(ext, "application/octet-stream"))


class GenerateBody(BaseModel):
    model: str
    prompt: str
    kind: str = "image"


def require_key(
    x_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> None:
    if not WORKER_KEY:
        return
    supplied = x_api_key or (authorization.removeprefix("Bearer ").strip() if authorization else "")
    if supplied != WORKER_KEY:
        raise HTTPException(status_code=401, detail="invalid worker key")


async def record_job(job: Job) -> None:
    async with JOBS_LOCK:
        JOBS[job.id] = job
        if len(JOBS) > MAX_JOBS_KEPT:
            for old in sorted(JOBS.values(), key=lambda j: j.created_at)[: len(JOBS) - MAX_JOBS_KEPT]:
                JOBS.pop(old.id, None)


@app.get("/v1/health")
def health(_: None = Depends(require_key)) -> dict:
    active = sum(1 for j in JOBS.values() if j.status in ("queued", "processing"))
    return {
        "ok": True,
        "engine": ENGINE,
        "gpu": os.environ.get("GPU_LABEL", ""),
        "jobs_active": active,
        "comfyui_configured": bool(COMFYUI_URL),
        "s3_configured": s3_configured(),
    }


@app.get("/v1/models")
def models(_: None = Depends(require_key)) -> dict:
    ids = [m.strip() for m in os.environ.get("WORKER_MODELS", DEFAULT_MODELS).split(",") if m.strip()]
    return {"data": [{"id": i} for i in ids]}


@app.post("/v1/generate")
async def generate(body: GenerateBody, _: None = Depends(require_key)) -> dict:
    if body.kind not in ALLOWED_KINDS:
        raise HTTPException(status_code=400, detail=f"kind must be one of {sorted(ALLOWED_KINDS)}")
    if not body.prompt.strip():
        raise HTTPException(status_code=400, detail="prompt is required")
    job = Job(id=f"job_{uuid.uuid4().hex[:20]}", model=body.model, prompt=body.prompt, kind=body.kind)
    await record_job(job)
    asyncio.create_task(run_job(job))
    return {"job_id": job.id, "status": job.status}


@app.get("/v1/jobs/{job_id}")
async def job_status(job_id: str, _: None = Depends(require_key)) -> dict:
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="unknown job")
    return {"id": job.id, "status": job.status, "outputs": job.outputs, "error": job.error}


async def run_job(job: Job) -> None:
    job.status = "processing"
    try:
        if ENGINE == "comfyui":
            job.outputs = [await comfyui_render(job)]
        else:
            job.outputs = [await mock_render(job)]
        job.status = "completed"
    except Exception as exc:
        job.status = "failed"
        job.error = f"{type(exc).__name__}: {exc}"[:400]


def placeholder_svg(job: Job) -> str:
    w, h = (1280, 720) if job.kind == "video" else (1024, 1024)
    label = "SELF-HOSTED WORKER (MOCK ENGINE)" if ENGINE != "comfyui" else "SELF-HOSTED WORKER"
    line = job.prompt[:70].replace("&", "&amp;").replace("<", "&lt;")
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}">'
        f'<rect width="{w}" height="{h}" fill="#052e16"/>'
        f'<text x="{w // 2}" y="{h // 2 - 40}" fill="#86efac" font-family="monospace" font-size="28" text-anchor="middle">{label}</text>'
        f'<text x="{w // 2}" y="{h // 2 + 20}" fill="#bbf7d0" font-family="monospace" font-size="22" text-anchor="middle">{line}</text>'
        f'<text x="{w // 2}" y="{h - 24}" fill="#86efac" opacity="0.6" font-family="monospace" font-size="16" text-anchor="middle">{job.model}</text>'
        f"</svg>"
    )


async def mock_render(job: Job) -> str:
    await asyncio.sleep(float(os.environ.get("MOCK_RENDER_SECONDS", "2")))
    return f"data:image/svg+xml;charset=utf-8,{placeholder_svg(job)}"


WORKFLOW_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "workflows")


def load_workflow_raw(candidate: str) -> str:
    if os.path.isfile(candidate):
        with open(candidate) as f:
            return f.read()
    return candidate


def comfy_workflow(job: Job) -> dict:
    slug_env = "COMFY_WORKFLOW_FILE_" + re.sub(r"[^A-Za-z0-9]+", "_", job.model).upper().strip("_")
    candidates = [
        os.environ.get(slug_env, ""),
        os.path.join(WORKFLOW_DIR, f"{job.model}.json"),
        COMFY_WORKFLOW_FILE,
        COMFY_WORKFLOW_JSON,
    ]
    for candidate in candidates:
        if candidate and (os.path.isfile(candidate) or candidate.lstrip().startswith("{")):
            raw = load_workflow_raw(candidate)
            raw = raw.replace("__PROMPT__", job.prompt.replace('"', "'"))
            raw = raw.replace("__SEED__", str(random.randint(0, 2**31 - 1)))
            return json.loads(raw)
    raise RuntimeError(
        f"No ComfyUI workflow for model '{job.model}'. Set {slug_env}, add worker/workflows/{job.model}.json, "
        "or set COMFY_WORKFLOW_FILE (API-format graph with a __PROMPT__ placeholder)"
    )


async def comfyui_render(job: Job) -> str:
    if not COMFYUI_URL:
        raise RuntimeError("RENDER_ENGINE=comfyui requires COMFYUI_URL")
    async with httpx.AsyncClient(timeout=60) as client:
        res = await client.post(f"{COMFYUI_URL}/prompt", json={"prompt": comfy_workflow(job)})
        res.raise_for_status()
        prompt_id = res.json()["prompt_id"]
        while True:
            await asyncio.sleep(2)
            hist = await client.get(f"{COMFYUI_URL}/history/{prompt_id}")
            hist.raise_for_status()
            history = hist.json()
            if prompt_id not in history:
                continue
            entry = history[prompt_id]
            if entry.get("status", {}).get("status_str") == "error":
                raise RuntimeError("ComfyUI reported an error for this prompt")
            for node in entry.get("outputs", {}).values():
                for img in node.get("images", []):
                    sub = img.get("subfolder", "")
                    typ = img.get("type", "output")
                    view = f"{COMFYUI_URL}/view?filename={img['filename']}&subfolder={sub}&type={typ}"
                    if not s3_configured():
                        return view
                    return await persist_output(client, view, img["filename"], job)
