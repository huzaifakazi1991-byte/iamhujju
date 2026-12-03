"""IamHujju cloud generation nodes for ComfyUI.

Run IamHujju gateway models (image and video) inside local node graphs by
submitting async jobs to https://iamhujju.com and polling until completion.
Failed renders are never charged; the durable result URL is fetched and
decoded into standard ComfyUI types.
"""

import io
import json
import os
import time
import urllib.error
import urllib.request

import numpy as np
import torch
from PIL import Image

DEFAULT_BASE_URL = "https://iamhujju.com"
TERMINAL_STATUSES = ("completed", "failed")


def _api_request(base_url, api_key, method, path, payload=None, timeout=120):
    url = base_url.rstrip("/") + path
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            body = res.read().decode("utf-8")
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as err:
        detail = ""
        try:
            detail = err.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        raise RuntimeError(f"IamHujju API returned {err.code}: {detail or err.reason}") from err
    except urllib.error.URLError as err:
        raise RuntimeError(f"Could not reach the IamHujju API at {url}: {err.reason}") from err


def _submit_and_wait(base_url, api_key, model, prompt, client_request_id, poll_interval, timeout):
    payload = {"model": model, "prompt": prompt}
    if client_request_id:
        payload["clientRequestId"] = client_request_id

    job = _api_request(base_url, api_key, "POST", "/api/v1/media/jobs", payload)
    job_id = job.get("id")
    if not job_id:
        raise RuntimeError("IamHujju did not return a job id — check your API key and model slug.")

    deadline = time.time() + timeout
    while job.get("status") not in TERMINAL_STATUSES:
        if time.time() > deadline:
            raise RuntimeError(
                f"Media job {job_id} did not finish within {timeout}s. Poll it later — you are only charged for successful renders."
            )
        time.sleep(max(1, int(poll_interval)))
        job = _api_request(base_url, api_key, "GET", f"/api/v1/media/jobs/{job_id}")

    if job.get("status") == "failed":
        raise RuntimeError(f"IamHujju media job failed: {job.get('error') or 'unknown error'}")

    return job


def _download_bytes(url, timeout=120):
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read()


class IamHujjuImageGeneration:
    """Submit an image job and load the finished render as a ComfyUI IMAGE."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "api_key": ("STRING", {"default": "", "multiline": False, "password": True}),
                "model": ("STRING", {"default": "flux-schnell"}),
                "prompt": ("STRING", {"default": "", "multiline": True}),
                "client_request_id": ("STRING", {"default": ""}),
                "poll_interval_seconds": ("INT", {"default": 3, "min": 1, "max": 30}),
                "timeout_seconds": ("INT", {"default": 600, "min": 10, "max": 3600}),
            },
            "optional": {
                "base_url": ("STRING", {"default": DEFAULT_BASE_URL}),
            },
        }

    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "generate"
    CATEGORY = "IamHujju"

    def generate(self, api_key, model, prompt, client_request_id, poll_interval_seconds, timeout_seconds, base_url=DEFAULT_BASE_URL):
        if not api_key.strip():
            raise RuntimeError("An IamHujju API key is required (create one in the dashboard → API Keys).")

        job = _submit_and_wait(base_url, api_key, model, prompt, client_request_id.strip(), poll_interval_seconds, timeout_seconds)
        result_url = job.get("result_url")
        if not result_url:
            raise RuntimeError("The render completed but IamHujju returned no result URL.")

        raw = _download_bytes(result_url)
        image = Image.open(io.BytesIO(raw)).convert("RGB")
        tensor = torch.from_numpy(np.array(image).astype(np.float32) / 255.0)[None,]
        return (tensor,)


class IamHujjuVideoGeneration:
    """Submit a video job and save the finished render into the ComfyUI output directory."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "api_key": ("STRING", {"default": "", "multiline": False, "password": True}),
                "model": ("STRING", {"default": "wan-2.2-t2v"}),
                "prompt": ("STRING", {"default": "", "multiline": True}),
                "client_request_id": ("STRING", {"default": ""}),
                "poll_interval_seconds": ("INT", {"default": 5, "min": 1, "max": 30}),
                "timeout_seconds": ("INT", {"default": 1800, "min": 10, "max": 7200}),
            },
            "optional": {
                "base_url": ("STRING", {"default": DEFAULT_BASE_URL}),
            },
        }

    RETURN_TYPES = ()
    OUTPUT_NODE = True
    FUNCTION = "generate"
    CATEGORY = "IamHujju"

    def generate(self, api_key, model, prompt, client_request_id, poll_interval_seconds, timeout_seconds, base_url=DEFAULT_BASE_URL):
        if not api_key.strip():
            raise RuntimeError("An IamHujju API key is required (create one in the dashboard → API Keys).")

        job = _submit_and_wait(base_url, api_key, model, prompt, client_request_id.strip(), poll_interval_seconds, timeout_seconds)
        result_url = job.get("result_url")
        if not result_url:
            raise RuntimeError("The render completed but IamHujju returned no result URL.")

        try:
            import folder_paths
        except ImportError:
            raise RuntimeError("folder_paths is unavailable — this node must run inside ComfyUI.")

        output_dir = folder_paths.get_output_directory()
        filename = f"iamhujju_{job.get('id', 'video')}.mp4"
        path = os.path.join(output_dir, filename)
        with open(path, "wb") as fh:
            fh.write(_download_bytes(result_url))

        return {"ui": {"images": [{"filename": filename, "subfolder": "", "type": "output"}]}}


class IamHujjuGetJob:
    """Fetch the status of an existing IamHujju media job."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "api_key": ("STRING", {"default": "", "multiline": False, "password": True}),
                "job_id": ("STRING", {"default": ""}),
            },
            "optional": {
                "base_url": ("STRING", {"default": DEFAULT_BASE_URL}),
            },
        }

    RETURN_TYPES = ("STRING", "STRING",)
    RETURN_NAMES = ("status", "result_url")
    FUNCTION = "get_job"
    CATEGORY = "IamHujju"

    def get_job(self, api_key, job_id, base_url=DEFAULT_BASE_URL):
        job = _api_request(base_url, api_key, "GET", f"/api/v1/media/jobs/{job_id.strip()}")
        return (job.get("status", "unknown"), job.get("result_url") or "")


NODE_CLASS_MAPPINGS = {
    "IamHujjuImageGeneration": IamHujjuImageGeneration,
    "IamHujjuVideoGeneration": IamHujjuVideoGeneration,
    "IamHujjuGetJob": IamHujjuGetJob,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "IamHujjuImageGeneration": "IamHujju Image (Cloud)",
    "IamHujjuVideoGeneration": "IamHujju Video (Cloud)",
    "IamHujjuGetJob": "IamHujju Get Job",
}

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
