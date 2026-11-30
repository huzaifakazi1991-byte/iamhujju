#!/usr/bin/env bash
# One command to bring the pod to the latest code and (re)start all services
# (ComfyUI, worker, idle auto-stop watchdog).
# Usage: ./update.sh   (run from anywhere; requires WORKER_KEY in env for the health check)
set -e
cd "$(dirname "$0")"

# Re-exec after pull so we always run the on-disk version of this script.
# Without this, a pull that modifies update.sh corrupts our own execution
# (bash reads the file incrementally) and half the script never runs.
if [ "${1:-}" != "--deploy" ]; then
  echo "[update] pulling latest code..."
  git pull --ff-only origin main
  exec bash "$0" --deploy
fi

# Debian ships its own cryptography package without a RECORD file; plain pip
# install aborts trying to uninstall it, killing the whole update.
pip install -q --ignore-installed cryptography -r requirements.txt

if [ ! -d /workspace/ComfyUI ]; then
  echo "[update] /workspace/ComfyUI not found - is the volume mounted?" >&2
  exit 1
fi

echo "[update] installing ComfyUI packages..."
cd /workspace/ComfyUI
pip install -q --ignore-installed cryptography -r requirements.txt

echo "[update] restarting services..."
pkill -f "uvicorn app:app" 2>/dev/null || true
pkill -f "main.py --listen 0.0.0.0 --port 8188" 2>/dev/null || true
pkill -f "autostop.py" 2>/dev/null || true

nohup python main.py --listen 0.0.0.0 --port 8188 > /workspace/comfyui.log 2>&1 &
cd "$(dirname "$0")"
nohup python -m uvicorn app:app --host 0.0.0.0 --port 8000 > /workspace/worker.log 2>&1 &
nohup python autostop.py > /workspace/autostop.log 2>&1 &

echo "[update] waiting for worker (up to 45s)..."
python3 - <<'PYEOF'
import json, os, time, urllib.request
headers = {"x-api-key": os.environ.get("WORKER_KEY", "")}
for attempt in range(15):
    try:
        req = urllib.request.Request("http://127.0.0.1:8000/v1/health", headers=headers)
        print("health OK:", urllib.request.urlopen(req, timeout=10).read().decode())
        break
    except Exception as err:
        if attempt == 14:
            print(f"health check failed after 45s: {err}")
            print("see /workspace/worker.log for the uvicorn error")
        else:
            time.sleep(3)
PYEOF
echo "[update] autostop watchdog:"
tail -n 3 /workspace/autostop.log 2>/dev/null || echo "(autostop.log not found - check worker/autostop.py launch)"
echo "[update] done - ComfyUI log: /workspace/comfyui.log | worker log: /workspace/worker.log | autostop log: /workspace/autostop.log"
