# comfyui-iamhujju

ComfyUI custom nodes for running [IamHujju](https://iamhujju.com) gateway models in the cloud from your local node graphs — image and video generation with no local GPU work.

## Nodes

| Node | What it does |
| --- | --- |
| **IamHujju Image (Cloud)** | Submits an async image job (`POST /api/v1/media/jobs`), polls until completion, downloads the durable result, and outputs a standard ComfyUI `IMAGE` tensor you can feed into Save Image, upscalers, ControlNet, etc. |
| **IamHujju Video (Cloud)** | Same flow for video models; saves the finished `.mp4` into your ComfyUI output directory and shows it in the gallery. |
| **IamHujju Get Job** | Fetches the `status` and `result_url` of an existing job — useful after a fire-and-forget submission or across ComfyUI restarts. |

All nodes use the standard ComfyUI string types, so you can wire any text/source node into `prompt` or `model`.

## Install

Clone or copy this folder into your ComfyUI `custom_nodes` directory:

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/huzaifakazi1991-byte/iamhujju integrations  # or copy the comfyui-iamhujju folder as comfyui-iamhujju
```

If you copied the folder manually, make sure it is named `comfyui-iamhujju` and sits directly under `custom_nodes/`.

Then install the requirements (torch is already present in any ComfyUI install):

```bash
pip install -r comfyui-iamhujju/requirements.txt
```

Restart ComfyUI. The nodes appear under the **IamHujju** category.

## Setup

1. Create an API key at [iamhujju.com](https://iamhujju.com) → Dashboard → API Keys.
2. Paste it into each node's `api_key` field (rendered as a password field).
3. Set `model` to any enabled image or video model slug from [iamhujju.com/models](https://iamhujju.com/models) (defaults: `flux-schnell` image, `wan-2.2-t2v` video).

## Billing notes

- Flat pricing: 1,000 tokens per successful image, 8,000 per successful video.
- **Failed renders are never charged** — the reservation is released automatically.
- `client_request_id` is optional but recommended when a workflow might retry: the same key + payload returns the existing job instead of rendering twice.

## Publishing checklist (maintainer)

- [ ] Move this folder into its own owner-owned repository when publishing.
- [ ] Register on the [ComfyUI Registry](https://registry.comfy.org/) (`comfy node install comfyui-iamhujju`) once published.
