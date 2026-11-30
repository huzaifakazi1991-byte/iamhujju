"""RunPod Serverless handler for the iamhujju GPU pipeline (Provider B).

Runs the exact same ComfyUI workflow logic as the pod's FastAPI worker
(app.py), but as a serverless job: RunPod spins up a container per render,
boots ComfyUI inside it (models come from the attached network volume),
renders, uploads to S3, and returns a durable URL. $0 while idle, no pod
to start or stop by hand.

Endpoint input: {"input": {"model": "...", "prompt": "...", "kind": "image|video"}}
Endpoint output: {"output_url": "...", "job_id": "..."} or {"error": "..."}
"""

import asyncio
import concurrent.futures
import os
import socket
import subprocess
import sys
import time
import uuid

import runpod

from app import ENGINE, Job, comfyui_render, mock_render

COMFYUI_DIR = os.environ.get("COMFYUI_DIR", "/opt/ComfyUI")
COMFYUI_PORT = int(os.environ.get("COMFYUI_PORT", "8188"))
COMFYUI_BOOT_TIMEOUT = int(os.environ.get("COMFYUI_BOOT_TIMEOUT", "240"))

_comfyui_proc: subprocess.Popen | None = None


def comfyui_listening() -> bool:
    try:
        with socket.create_connection(("127.0.0.1", COMFYUI_PORT), timeout=2):
            return True
    except OSError:
        return False


def ensure_comfyui() -> None:
    global _comfyui_proc
    if comfyui_listening():
        return
    if not os.path.isdir(COMFYUI_DIR):
        raise RuntimeError(f"COMFYUI_DIR '{COMFYUI_DIR}' not found - attach the network volume with the models.")
    print(f"[handler] starting ComfyUI from {COMFYUI_DIR}", flush=True)
    _comfyui_proc = subprocess.Popen(
        [sys.executable, "main.py", "--listen", "127.0.0.1", "--port", str(COMFYUI_PORT)],
        cwd=COMFYUI_DIR,
        stdout=open("/tmp/comfyui-serverless.log", "w"),
        stderr=subprocess.STDOUT,
    )
    deadline = time.time() + COMFYUI_BOOT_TIMEOUT
    while time.time() < deadline:
        if comfyui_listening():
            print("[handler] ComfyUI is up", flush=True)
            return
        if _comfyui_proc.poll() is not None:
            with open("/tmp/comfyui-serverless.log") as log:
                raise RuntimeError(f"ComfyUI exited during boot: {log.read()[-500:]}")
        time.sleep(2)
    raise RuntimeError(f"ComfyUI did not listen on port {COMFYUI_PORT} within {COMFYUI_BOOT_TIMEOUT}s")


_job_pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)


def run_async(coro):
    # RunPod's runtime calls the handler inside an already-running event loop,
    # where asyncio.run() raises. Execute the coroutine on a thread with its
    # own loop instead - correct whether or not a loop is running.
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    return _job_pool.submit(asyncio.run, coro).result()


def handler(event: dict) -> dict:
    payload = (event.get("input") or {}) if isinstance(event, dict) else {}
    model = str(payload.get("model", "")).strip() or "flux-schnell"
    prompt = str(payload.get("prompt", ""))
    kind = str(payload.get("kind", "image"))
    if not prompt.strip():
        return {"error": "prompt is required"}
    if kind not in ("image", "video"):
        return {"error": "kind must be image or video"}

    job = Job(id=f"sl_{uuid.uuid4().hex[:20]}", model=model, prompt=prompt, kind=kind)
    try:
        if ENGINE == "comfyui":
            ensure_comfyui()
            url = run_async(comfyui_render(job))
        else:
            url = run_async(mock_render(job))
        return {"output_url": url, "job_id": job.id}
    except Exception as exc:
        return {"error": f"{type(exc).__name__}: {exc}"[:400]}


runpod.serverless.start({"handler": handler})
