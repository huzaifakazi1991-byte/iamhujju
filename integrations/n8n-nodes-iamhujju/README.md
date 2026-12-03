# n8n-nodes-iamhujju

n8n community nodes for the [IamHujju AI gateway](https://iamhujju.com): OpenAI-compatible **chat** plus async **image / video generation** jobs.

## What it includes

| Node | Resource | Operations |
| --- | --- | --- |
| **IamHujju** | Chat | Create Completion (model, system message, prompt) |
| **IamHujju** | Media (Image / Video) | Generate (with optional wait-for-completion polling), Get Job |

Credentials use an **IamHujju API** credential: base URL (default `https://iamhujju.com`) + API key from your dashboard (Dashboard → API Keys). The key is sent as `Authorization: Bearer <key>`.

## Install

### Community nodes (self-hosted n8n)

1. In n8n: **Settings → Community nodes → Install**.
2. Enter the npm package name: `n8n-nodes-iamhujju`.
3. Confirm and restart workflows — the **IamHujju** node appears under regular nodes.

### Manual (dev / self-hosted alternative)

```bash
cd ~/.n8n/nodes            # or your n8n custom extensions dir
mkdir -p n8n-nodes-iamhujju && cd n8n-nodes-iamhujju
# copy this folder's contents here, then:
npm install && npm run build
# restart n8n
```

## Usage

### Chat

1. Add the **IamHujju** node, resource **Chat**, operation **Create Completion**.
2. Pick a model slug (see [iamhujju.com/models](https://iamhujju.com/models)), e.g. `gemini-3.5-flash-lite`.
3. *Simplify Output* returns just `{ model, content }`; turn it off for the full OpenAI-style response.

### Image / video generation

1. Resource **Media**, operation **Generate**.
2. Set a media model slug (e.g. `flux-schnell` for images, `wan-2.2-t2v` for video) and a prompt.
3. **Wait for Completion** (default on) polls the job and returns the final state including `result_url`. Turn it off to fire-and-forget — you get `{ id, status, poll_url }` immediately and can fetch later with **Get Job**.
4. Billing is flat (1,000 tokens / image, 8,000 / video) and **failed renders are never charged**.

Optional **Client Request ID** makes retries idempotent: the same key + payload returns the existing job instead of creating a duplicate render.

## Publishing checklist (maintainer)

- [ ] `npm run build` passes.
- [ ] Publish to npm as `n8n-nodes-iamhujju` from an owner-owned npm account.
- [ ] Submit to the [n8n community node verification programme](https://docs.n8n.io/integrations/creating-nodes/build/verify/) when ready.

## License

MIT
