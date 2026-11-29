#!/usr/bin/env bash
# One command to bring the pod to the latest code and (re)start both services.
# Usage: ./update.sh   (run from anywhere; requires WORKER_KEY in env for the health check)
set -e
cd "$(dirname "$0")"

echo "[update] pulling latest worker code..."
git pull --ff-only origin main
pip install -q -r requirements.txt

if [ ! -d /workspace/ComfyUI ]; then
  echo "[update] /workspace/ComfyUI not found - is the volume mounted?" >&2
  exit 1
fi

echo "[update] installing ComfyUI packages..."
cd /workspace/ComfyUI
pip install -q -r requirements.txt

echo "[update] restarting services..."
pkill -f "uvicorn app:app" 2>/dev/null || true
pkill -f "ComfyUI/main.py" 2>/dev/null || true
pkill -f "autostop.py" 2>/dev/null || true

nohup python main.py --listen 0.0.0.0 --port 8188 > /workspace/comfyui.log 2>&1 &
cd "$(dirname "$0")"
nohup python -m uvicorn app:app --host 0.0.0.0 --port 8000 > /workspace/worker.log 2>&1 &
nohup python autostop.py > /workspace/autostop.log 2>&1 &

sleep 6
echo "[update] health:"
python3 - <<'PYEOF'
import json, os, urllib.request
req = urllib.request.Request("http://127.0.0.1:8000/v1/health", headers={"x-api-key": os.environ.get("WORKER_KEY", "")})
try:
    print(urllib.request.urlopen(req, timeout=10).read().decode())
except Exception as err:
    print(f"health check failed: {err}")
PYEOF
echo "[update] done - ComfyUI log: /workspace/comfyui.log | worker log: /workspace/worker.log"
