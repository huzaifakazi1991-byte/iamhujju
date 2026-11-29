# iamhujju — Project Status & Business Model

**Live:** [iamhujju.com](https://iamhujju.com) · **Updated:** 2026-11-29 · **Owner:** Huzaifa
**One-line state:** Production AI SaaS (chat + image + video) is live and earning-ready; the self-hosted GPU render pipeline (Provider A) is one verification render away from Phase 1 completion.

---

## 1. Executive snapshot

| Area | Status |
|---|---|
| Platform (Next.js + Neon + Render) | 🟢 Live in production, health green, auto-deploy on merge to `main` |
| AI gateway (chat/image/video, billing, caps) | 🟢 Live — 65/65 tests passing |
| Self-hosted GPU worker (Provider A: RunPod pod) | 🟢 Worker healthy, ComfyUI running, workflow loaded |
| Storage of generated media | 🟡 Supabase Storage free tier chosen; S3 keys + public bucket being finalized |
| Video end-to-end render | 🟡 Last blocker (10-min platform timeout) fixed in PR #55; verification render in flight |
| Monetization | 🟢 Razorpay INR billing live (plans + token top-ups); GPU margin model defined (§5) |

**Phase 1 definition of done:** one real user prompt → platform → GPU pod → finished video → permanently stored → plays & downloads in chat → balance debited correctly. Everything above that line is already shipped.

---

## 2. The business model (benchmark: muapi.ai)

**MuAPI's model** is an AI-generation aggregator: users buy **credits**, each generation debits credits at a marked-up rate, and MuAPI resells underlying GPU providers with the margin. No infrastructure is exposed to the user.

**iamhujju's version — same commercial shape, better margins:**

| Layer | MuAPI | iamhujju |
|---|---|---|
| Generation compute | Rented third-party APIs (pay their margin) | **Our own GPU pod** (pay raw cost ~$0.10/render) |
| User currency | Credits | **Tokens** (INR-denominated, Razorpay) |
| Per-generation debit | Per-model credit price | Flat tokens per render (image 1,000 / video 8,000; per-model overridable via `flatCostTokens` in Admin → Models) |
| Margin source | Aggregator markup | **Markup on raw GPU minutes** — structurally higher margin |
| Catalog risk | Dependent on upstream APIs | Hybrid: own GPU for volume models (Phase 1–2), paid API fallback only for premium models (Phase 3, toggled per provider — no redeploy) |

**Why this beats reselling an aggregator:** with muapi-style upstreams, cost per video is their marked-up price. With Provider A, cost per cold video render is **~$0.10 (≈ ₹8.80)**; every 8,000 tokens sold above that is margin. Idle cost is **$0 GPU** (pod stopped) + fixed volume storage.

**Decision rules already locked in:**
- Free tier: video capped at **3/day, 30/month** (server-enforced); admin exempt.
- Providers A (pod) and B (RunPod Serverless, future) are **separate provider rows** in Admin → Providers; switch with a Base-URL edit, no redeploy.
- Only migrate A→B when measured savings exceed **$3/month**; decide on actual usage numbers, not projections.
- No paid platform is adopted while a free/no-card tier serves the need (cost-cutting doctrine).

---

## 3. Architecture as deployed

```
User browser (iamhujju.com)
   │  SSE stream (staged status text + live timer during renders)
   ▼
Platform — Next.js 15 on Render · Prisma 6 · Neon Postgres (free tier)
   │  ProviderAdapter → selfhost adapter (Base URL + AES-encrypted key in DB)
   ▼
GPU worker (FastAPI) on RunPod pod — https://…-8000.proxy.runpod.net/v1
   │  x-api-key auth · COMFY_WORKFLOW_FILE graph · polls ComfyUI
   ▼
ComfyUI (localhost:8188) → RTX 3090 → Wan 2.2 14B (video) / Flux Schnell (image, Phase 2)
   │  finished file
   ▼
Supabase Storage (free tier, S3 API, public bucket) → permanent URL → back to chat
   (in-chat <video> player + download buttons)
```

- **Models on the 80 GB network volume** (~63 GB, survives restarts): Wan 2.2 14B fp8 ×2, umt5_xxl fp8 encoder, Wan VAE, flux1-schnell fp8, 2 lightx2v LoRAs.
- **Worker contract:** `POST /v1/generate {model,prompt,kind}` → job id; `GET /v1/jobs/{id}`; `GET /v1/health` (key-protected).
- **Worker ops:** `worker/update.sh` — one command: pull latest, reinstall deps, restart both services, health-check.
- **Platform admin** can flip provider Base URLs, keys, model pricing, plan caps — no code, no redeploy.

---

## 4. What we did — build timeline

| Phase | Work delivered | Outcome |
|---|---|---|
| Foundation | Full platform: gateway, auth, billing (Razorpay INR), admin panel, messenger, deployment to Render + Neon | 🟢 Live |
| Pricing fix | `tokenCost` flat fees (image 1,000 / video 8,000), Free-plan video caps (3/day, 30/mo), server-side enforcement | 🟢 Merged (PR #49) |
| Provider A build-out | RunPod pod (RTX 3090, EU-CZ-1) + 80 GB network volume; ComfyUI + Wan 2.2 14B + Flux models downloaded; models persist on volume | 🟢 Done |
| Workflow extraction | Extracted the exact 31-node ComfyUI graph from a live render; `__PROMPT__` placeholder auto-detected via sampler-link tracing | 🟢 `comfy_workflow.json` on volume |
| Worker deployment | FastAPI worker on pod, key-protected, wired to platform via provider row | 🟢 Green health |
| UX polish | Staged render status ("Understanding prompt… → Waking GPU… → Rendering frames…") + live elapsed timer | 🟢 Merged (PR #51) |
| Media in chat | In-chat video/image playback + download; kind-aware persistence; worker uploads to S3-compatible storage (Supabase) | 🟢 Merged (PR #52) |
| Storage decision | Free Supabase Storage (1 GB, no card, S3-compatible) over paid options; exact-region signing support | 🟢 Merged (PR #53) |
| Worker ops | `COMFY_WORKFLOW_FILE` support + one-command `update.sh` pod updater | 🟢 Merged (PR #54) |
| **Timeout fix** | Video timeout 10 → **20 min** (cold renders take ~12); route `maxDuration` aligned | 🟢 Merged (PR #55) |

---

## 5. Real costs & unit economics

**Fixed (always):**

| Item | Cost |
|---|---|
| RunPod network volume, 80 GB | $5.60/mo (≈ ₹493) |
| Render web service | Free tier |
| Neon Postgres | Free tier |
| Supabase Storage | Free tier (1 GB ≈ ~1,000 short videos) |
| Domain | ~$10–12/yr |
| **Total fixed** | **≈ $5.60/mo** |

**Variable (only while pod is ON):**

| Item | Cost |
|---|---|
| RTX 3090 on-demand | $0.50/hr + $0.007/hr container disk |
| One cold video render (~12 min) | ≈ **$0.10–0.12 (≈ ₹9–11)** |
| Warm renders (model already loaded) | cheaper per render |

**Margin per video render** = tokens charged for the render (8,000 flat, adjustable per model) − ~₹9 GPU cost. Exact token sale price is set in Admin → Plans; the profit lever is `flatCostTokens` per model.

**Cost-discipline rules (enforced as habit):**
1. Pod is **ON only while rendering**; Stop immediately after verification. Stopped = $0 GPU, models safe on volume.
2. Restart cost is 1–2 min of model loading — never a re-download.
3. Provider A vs B switch decided only on real usage data, threshold $3/mo savings.

**Scenario projections (illustrative, at current pricing):**

| Monthly usage | GPU cost | Total cost | Comment |
|---|---|---|---|
| Idle / 0 renders | $0 | **$5.60** | Pod stopped |
| 100 video renders (cold) | ~$10.50 | ~$16 | ≈ ₹0.16/render GPU cost amortized |
| 500 video renders | ~$52.50 | ~$58 | Consider Provider B (serverless) comparison here |

---

## 6. What worked · what broke · what fixed it

**Verified wins:** encrypted multi-provider gateway with zero-redeploy key management; atomic token reserve/settle with refund-on-failure (failed renders returned 100% of tokens); production auto-deploys with auto-migration; models persist across pod restarts; first full pipeline debugged to green health end-to-end.

| Problem | Root cause | Fix |
|---|---|---|
| Worker returned `invalid worker key` | Missing `x-api-key` header in test — auth was working | Correct check with header |
| ComfyUI history showed 0 renders despite polling | Worker pointed at the **public proxy** URL, unreachable from inside the pod | `COMFYUI_URL=http://127.0.0.1:8188` (localhost) |
| Worker down: `Attribute "app" not found in module "app"` | uvicorn launched from the wrong directory (a different `app` module imported) | Relaunch with explicit `cd` into `worker/` — verified green via proxy |
| ComfyUI crash after pod reset (`tqdm` missing) | Container resets wipe pip-installed packages | `update.sh` reinstalls both requirement sets on every update; models safe on volume |
| `RENDER CANCELLED` at exactly ~10 min | Platform `VIDEO_TIMEOUT_MS = 600_000` aborted SSE on ~12-min cold renders | **20-min timeout (PR #55)** |
| Supabase upload signature risk | boto3 region auto-detection fails for Supabase's exact region | `OUTPUT_S3_REGION` env (PR #53) |
| Stranded commit (merged PR missed last push) | Merge raced the push | Re-landed via cherry-pick (PR #54); lesson: confirm push landed before asking for merge |

**Standing lessons:** never refresh the page during a render (kills the SSE and refunds); pod commands go in the **RunPod web terminal**, laptop commands in PowerShell; always paste-exact command blocks.

---

## 7. Where we are right now

**In flight (today):**
1. **Verification render** — first full user-facing video with all fixes live. Success criteria: video plays + downloads in chat, URL is a permanent Supabase URL, balance −8,000, then **pod stopped**.
2. Supabase S3 access key created; bucket `storage` set Public.

**Immediately after a successful render:**
- Bake pod env vars permanently (pod Edit → Environment Variables): `COMFY_WORKFLOW_FILE`, `COMFYUI_URL`, `GPU_LABEL`, `WORKER_KEY`, `OUTPUT_S3_*` — then `./update.sh` (a pod Edit causes a container reset).
- RunPod → Stop pod. Phase 1 ✅ closed.

---

## 8. Roadmap

| Phase | Scope | Gate |
|---|---|---|
| **1 — Video on own GPU** | End-to-end render → Supabase → in-chat playback | Verification render (this week) |
| **2 — Image models on own GPU** | Flux Schnell through the same worker contract (kind=image) | After Phase 1 verified |
| **3 — Hybrid premium catalog** | Paid API fallback provider(s) for models too heavy for the 3090; admin toggles per provider | Real user demand |
| **4 — Provider B: RunPod Serverless** | Same HTTP contract wrapped in a serverless handler; separate provider row; $0 idle | Only if measured savings > $3/mo vs A |
| **5 — Margin tuning** | Per-model `flatCostTokens` review (e.g., Wan 12,000), plan pricing vs observed GPU minutes | After usage data exists |
| **6 — Hardening** | Signed storage URLs (replace public-by-possession), ComfyUI proxy lockdown, storage quota alerts | Before public marketing push |

**Marketing stance (desi-market first):** INR pricing + UPI via Razorpay, free tier generous enough to demo (3 videos/day), WhatsApp-grade shareability of rendered clips, targeting creators/small agencies who currently pay aggregator markups.

---

## 9. Operating runbook (print this)

- **Start of session:** RunPod → Start pod → wait ~1 min → web terminal → `cd /workspace/iamhujju-repo/worker && ./update.sh`
- **After render verified:** RunPod → **Stop pod**. No exceptions.
- **Deploy platform:** merge PR → Render auto-deploys (`deploy-start.sh` migrates + seeds) → check `https://iamhujju.com/api/health`
- **Worker health:** `GET /v1/health` with `x-api-key` → expect `{"ok":true,"engine":"comfyui",...}`
- **Worker code update:** `./update.sh` handles pull, deps, restart, health.
- **Never:** refresh during a render · keep the pod running overnight · adopt a paid service that a free tier covers.
