# Self-hosted GPU worker

The render backend for the `selfhost` provider in the platform gateway. It
exposes a small submit-then-poll HTTP API, and executes jobs either on a
**mock engine** (no GPU, instant placeholder) or against a **ComfyUI** server
running open-weight models (Wan 2.2, FLUX, LTX-2, HunyuanVideo…) on a rented
spot GPU.

The platform's refund-on-failure guarantee is preserved by design: a failed
job settles 0 completion tokens, so users are never billed for a render that
did not happen.

## API (mounted under the provider base URL, e.g. `http://host:8000/v1`)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/v1/health` | Reachability probe — used by the admin connection test |
| GET | `/v1/models` | OpenAI-shaped `{ data: [{ id }] }` — used by "Sync models" |
| POST | `/v1/generate` | Submit `{ model, prompt, kind }` → `{ job_id }` |
| GET | `/v1/jobs/{id}` | `{ status: queued\|processing\|completed\|failed, outputs, error }` |

When `WORKER_KEY` is set, every request must carry it as `x-api-key` (or
`Authorization: Bearer`); the gateway sends both from the provider's stored
key.

## Run it (no GPU needed)

```sh
cd worker
python -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env  # mock engine by default
WORKER_KEY=test .venv/bin/uvicorn app:app --port 8000
```

Then in the platform: **Admin → Providers → Self-hosted GPU worker**, base URL
`http://127.0.0.1:8000/v1`, key `test`, **Save → Sync models → Connection
test**. Model slugs map to capabilities automatically (`wan-…` → video,
`flux…`/`sdxl…` → image).

## Run it on a spot GPU (RunPod / Vast.ai)

1. Rent a GPU pod (RTX 4090 ≈ $0.30–0.50/hr) with a ComfyUI image; open-weight
   checkpoints (Wan 2.2, FLUX.1-schnell, LTX-2) load from Hugging Face.
2. Export the ComfyUI **API-format** workflow for your pipeline and replace the
   prompt text with the placeholder `__PROMPT__`.
3. Start this worker with:

```sh
RENDER_ENGINE=comfyui \
COMFYUI_URL=http://127.0.0.1:8188 \
COMFY_WORKFLOW_JSON="$(cat wan-t2v-workflow.json)" \
WORKER_KEY=<shared-secret> \
uvicorn app:app --host 0.0.0.0 --port 8000
```

4. Point the platform provider base URL at `http://<pod-ip>:8000/v1` and set
   the same shared key as the provider API key.

Updating the pod after a restart or a code change is one command:

```bash
cd /workspace/iamhujju-repo/worker && ./update.sh
```

It pulls the latest worker code, reinstalls both pip requirement sets (container
restarts wipe them), restarts ComfyUI and the worker, and prints the health
check. Workflow and storage settings come from the pod's baked-in environment
variables (`COMFY_WORKFLOW_FILE`, `OUTPUT_S3_*`) — no manual exports.

### Per-model workflows

Workflow resolution order for a job's model slug:
1. Env override `COMFY_WORKFLOW_FILE_<SLUG>` (non-alphanumerics become `_`, uppercased — e.g. `COMFY_WORKFLOW_FILE_WAN_2_2_T2V`)
2. Bundled graph `worker/workflows/<model>.json` (ships with the repo — `flux-schnell.json` included)
3. Legacy global `COMFY_WORKFLOW_FILE` / `COMFY_WORKFLOW_JSON`

Graphs support a `__SEED__` placeholder (worker injects a random seed per render) alongside `__PROMPT__`.

Scale to zero by stopping the pod when the queue is empty — the gateway keeps
the provider configured and the first render warms a new pod.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `WORKER_KEY` | unset | Shared secret; unset = open worker (local dev only) |
| `RENDER_ENGINE` | `mock` | `mock` or `comfyui` |
| `COMFYUI_URL` | unset | ComfyUI root, e.g. `http://127.0.0.1:8188` |
| `COMFY_WORKFLOW_JSON` | unset | API-format workflow JSON with a `__PROMPT__` placeholder |
| `WORKER_MODELS` | `wan-2.2-t2v,flux-schnell` | Ids served by `/v1/models` |
| `GPU_LABEL` | unset | Free-text shown in the admin connection test |
| `MOCK_RENDER_SECONDS` | `2` | Mock engine latency |
| `WORKER_ALLOWED_ORIGINS` | `*` | CORS origins (comma-separated) |
| `MAX_JOBS_KEPT` | `500` | In-memory job history bound |
| `OUTPUT_S3_ENDPOINT` | unset | S3-compatible endpoint (e.g. `https://<account>.r2.cloudflarestorage.com`); set all five `OUTPUT_S3_*` vars to enable durable uploads |
| `OUTPUT_S3_BUCKET` | unset | Bucket name |
| `OUTPUT_S3_ACCESS_KEY` | unset | S3 access key id |
| `OUTPUT_S3_SECRET_KEY` | unset | S3 secret access key |
| `OUTPUT_S3_PUBLIC_URL` | unset | Public base URL for objects (e.g. `https://media.example.com` or the R2 public dev domain) |
| `RUNPOD_API_KEY` | unset | RunPod API key; with `RUNPOD_POD_ID` set, enables idle auto-stop |
| `RUNPOD_POD_ID` | auto | Pod id (auto-injected in RunPod containers as env) |
| `AUTO_STOP_IDLE_MINUTES` | `10` | Continuous idle minutes before the watchdog stops the pod (`0` disables) |
| `AUTO_STOP_CHECK_SECONDS` | `60` | Watchdog poll interval |
| `AUTO_STOP_GPU_THRESHOLD` | `5` | GPU utilisation % below which the pod counts as idle |

When `OUTPUT_S3_*` is configured, every finished render is uploaded to the
bucket (`renders/YYYY/MM/DD/<job_id>-<model>.<ext>`) and the job returns the
durable public URL instead of the ephemeral ComfyUI `/view` URL — outputs keep
working after the pod stops or the GPU is reclaimed. If an upload fails, the
worker falls back to the ComfyUI URL and logs the error.

### Idle auto-stop

The pod bills GPU-hours whenever it is ON, even with zero traffic. When
`RUNPOD_API_KEY` and `RUNPOD_POD_ID` are set, `autostop.py` (launched by
`update.sh`) polls the worker health and GPU utilisation every minute and calls
RunPod v2 `POST /v2/pods/{id}/action` with `{"action": "stop"}` after
`AUTO_STOP_IDLE_MINUTES` of continuous idle. It never stops while a job is
queued/processing or the GPU is busy, so model loading and active renders are
safe. Log: `/workspace/autostop.log`. Models stay on the network volume, so
restarting costs ~1-2 minutes, not a re-download.

### Provider B — RunPod Serverless

The same pipeline also runs as a RunPod Serverless endpoint: RunPod boots a
container per render, ComfyUI starts inside it, models load from the attached
network volume, and the finished file is uploaded to S3. $0 while idle and no
pod to start/stop by hand.

- `handler.py` — serverless entrypoint; reuses `app.py`'s render pipeline.
- `Dockerfile.serverless` — image for the endpoint; built automatically by
  `.github/workflows/worker-image.yml` on every push touching `worker/`, and
  published to GHCR as `ghcr.io/<owner>/<repo>/gpu-worker:latest`.

Endpoint input: `{"input": {"model": "...", "prompt": "...", "kind": "image|video"}}`,
output: `{"output_url": "..."}` (or `{"error": "..."}`). The platform speaks
this contract via the `runpod-serverless` provider kind — create a provider
with that kind in Admin → Providers, set the base URL to
`https://api.runpod.ai/v2/<endpoint-id>`, and paste a RunPod API key as the
credential. Toggle the selfhost (pod) and serverless providers independently.

Recommended endpoint settings: GPU type RTX 3090 (or better), max workers 1,
idle timeout 10–20 s, network volume attached at `/runpod-volume`.

The job store is in-memory and per-process — a scaffold, not a cluster queue.
For multi-worker or durable operation, swap `record_job`/`JOBS` for Redis or a
database; the HTTP contract stays identical.
