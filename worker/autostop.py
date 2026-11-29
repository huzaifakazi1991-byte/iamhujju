#!/usr/bin/env python3
"""Idle watchdog: stops the RunPod pod after sustained inactivity.

Cost model: the pod bills GPU-hours whenever it is ON, even with zero traffic.
This daemon runs alongside uvicorn, polls the worker's own /v1/health plus GPU
utilization, and after AUTO_STOP_IDLE_MINUTES of continuous idle asks the
RunPod v2 API to stop the pod. Models live on the network volume, so a later
start costs ~1-2 minutes, not a re-download.

Enablement (all optional):
  RUNPOD_API_KEY           required to ever stop; unset = watchdog sleeps
  RUNPOD_POD_ID            auto-injected in RunPod containers; override allowed
  AUTO_STOP_IDLE_MINUTES   idle minutes before stop (default 10, 0 disables)
  AUTO_STOP_CHECK_SECONDS  poll interval (default 60)
  AUTO_STOP_GPU_THRESHOLD  GPU util %% below which pod counts as idle (default 5)

Never stops while a render is queued/processing or the GPU is busy, so model
loading and active jobs are always safe.
"""

import json
import os
import subprocess
import time
import urllib.error
import urllib.request

RUNPOD_API_KEY = os.environ.get("RUNPOD_API_KEY", "").strip()
RUNPOD_POD_ID = os.environ.get("RUNPOD_POD_ID", "").strip()
IDLE_MINUTES = float(os.environ.get("AUTO_STOP_IDLE_MINUTES", "10"))
CHECK_SECONDS = max(5, int(os.environ.get("AUTO_STOP_CHECK_SECONDS", "60")))
GPU_THRESHOLD = float(os.environ.get("AUTO_STOP_GPU_THRESHOLD", "5"))
WORKER_KEY = os.environ.get("WORKER_KEY", "")
HEALTH_URL = os.environ.get("AUTO_STOP_HEALTH_URL", "http://127.0.0.1:8000/v1/health")
ACTION_URL = "https://api.runpod.io/v2/pods/{pod_id}/action"


def log(message: str) -> None:
    print(f"[autostop {time.strftime('%Y-%m-%d %H:%M:%S')}] {message}", flush=True)


def worker_busy() -> bool:
    """True when the worker reports queued/processing jobs (or is unreachable
    in a way that suggests work may be happening — never stop on doubt)."""
    headers = {"x-api-key": WORKER_KEY} if WORKER_KEY else {}
    req = urllib.request.Request(HEALTH_URL, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode())
    except Exception as err:
        log(f"health check failed ({err}) - treating as busy, not stopping")
        return True
    return int(data.get("jobs_active", 0)) > 0


def gpu_busy() -> bool:
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=15, check=True,
        ).stdout.strip()
        return float(out.splitlines()[0]) >= GPU_THRESHOLD
    except Exception as err:
        log(f"nvidia-smi failed ({err}) - treating GPU as busy, not stopping")
        return True


def stop_pod() -> None:
    url = ACTION_URL.format(pod_id=RUNPOD_POD_ID)
    req = urllib.request.Request(
        url,
        data=json.dumps({"action": "stop"}).encode(),
        headers={
            "Authorization": f"Bearer {RUNPOD_API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            log(f"stop accepted by RunPod (HTTP {resp.status}): {resp.read().decode()[:200]}")
    except urllib.error.HTTPError as err:
        log(f"stop failed: HTTP {err.code} {err.read().decode()[:300]}")
    except Exception as err:
        log(f"stop failed: {err}")


def main() -> None:
    if not RUNPOD_API_KEY or not RUNPOD_POD_ID:
        log("RUNPOD_API_KEY / RUNPOD_POD_ID not set - idle auto-stop disabled")
        while True:
            time.sleep(3600)
    if IDLE_MINUTES <= 0:
        log("AUTO_STOP_IDLE_MINUTES=0 - idle auto-stop disabled")
        while True:
            time.sleep(3600)

    idle_seconds = 0.0
    target = IDLE_MINUTES * 60
    log(f"watchdog armed: stop after {IDLE_MINUTES} min idle "
        f"(pod {RUNPOD_POD_ID}, check every {CHECK_SECONDS}s, GPU < {GPU_THRESHOLD}%)")

    while True:
        time.sleep(CHECK_SECONDS)
        if worker_busy() or gpu_busy():
            if idle_seconds:
                log(f"activity detected - idle timer reset (was {idle_seconds / 60:.1f} min)")
            idle_seconds = 0.0
            continue
        idle_seconds += CHECK_SECONDS
        log(f"idle {idle_seconds / 60:.1f} / {IDLE_MINUTES} min")
        if idle_seconds >= target:
            log("idle threshold reached - stopping pod")
            stop_pod()
            return


if __name__ == "__main__":
    main()
