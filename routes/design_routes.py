"""Design routes — Atlas UI artifact generator.

A local-model-powered "design studio": the user describes a UI, a local LLM
(resolved via the "design" endpoint setting, falling back to utility → default)
returns ONE self-contained HTML document, and the frontend renders it live in a
sandboxed iframe. Follow-up prompts iterate on the current HTML. This is the
foundation the design-system library / image / canvas phases build on.

Mirrors the conventions in research_routes.py / document_routes.py:
auth via get_current_user, endpoint via resolve_endpoint, completion via
llm_call_async, router via setup_design_routes().
"""
import json
import logging
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from core.atomic_io import atomic_write_json

LIBRARY_DIR = Path("data/design_library")

from src.auth_helpers import get_current_user
from src.endpoint_resolver import (
    resolve_endpoint,
    SessionLocal,
    ModelEndpoint,
    _first_chat_model,
    normalize_base,
    build_chat_url,
    build_headers,
)
from src.llm_core import llm_call_async

logger = logging.getLogger(__name__)

# Instruction tuned for code models (e.g. qwen2.5-coder). The hard rules keep
# output renderable in the sandboxed iframe: one document, everything inline,
# nothing fetched from the network (the sandbox blocks it anyway).
_SYSTEM_PROMPT = """You are a senior front-end designer. You output a single, complete, self-contained HTML document that renders a polished, modern UI.

HARD RULES — follow exactly:
- Return ONLY the HTML. No prose, no explanation, no markdown code fences.
- Start with <!doctype html> and include <html>, <head>, <body>.
- All CSS in a single inline <style>. All JS in a single inline <script>.
- NO external resources of any kind: no CDN links, no <link href>, no remote fonts, scripts, or images. The page must work fully offline.
- Use only system fonts and CSS gradients / inline SVG for visuals.
- Make it responsive and visually refined: real hierarchy, spacing, and color — not a bare wireframe.
- Keep it accessible: semantic elements, visible focus, sufficient contrast."""

_ITERATE_PREFIX = """Here is the current HTML document. Apply the requested change and return the COMPLETE updated document (same hard rules — only HTML, no fences).

--- CURRENT HTML ---
{html}
--- END CURRENT HTML ---

REQUESTED CHANGE:
"""


class DesignRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=8000)
    html: str | None = Field(default=None, max_length=400_000)  # current doc, when iterating


class ImageRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=4000)
    size: str = Field(default="1024x1024", max_length=20)
    quality: str = Field(default="medium", max_length=12)


class SaveRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    html: str = Field(..., min_length=1, max_length=400_000)
    prompt: str = Field(default="", max_length=8000)
    id: str | None = None  # present = update existing entry (lightweight versioning)


def _strip_fences(text: str) -> str:
    """Models sometimes wrap output in ```html ... ``` despite instructions.
    Pull out the fenced block if present; otherwise return the text trimmed."""
    if not text:
        return ""
    fenced = re.search(r"```(?:html)?\s*(.*?)```", text, re.DOTALL | re.IGNORECASE)
    if fenced:
        return fenced.group(1).strip()
    return text.strip()


async def _first_available_endpoint():
    """Fallback when no Design/Default/Utility model is configured in Settings:
    use the first enabled endpoint and its first live chat model, so Design
    works out-of-the-box for anyone who has any model set up. The model list
    isn't stored on the row — it's fetched live from the provider's /models."""
    db = SessionLocal()
    try:
        ep = db.query(ModelEndpoint).filter(ModelEndpoint.is_enabled == True).first()
        if not ep:
            return None, None, None
        base = normalize_base(ep.base_url)
        api_key = ep.api_key
    finally:
        db.close()

    chat_url = build_chat_url(base)
    headers = build_headers(api_key, base)
    model = None
    try:
        models_url = chat_url.replace("/chat/completions", "/models")
        async with httpx.AsyncClient(timeout=8) as client:
            r = await client.get(models_url, headers=headers)
        if r.status_code == 200:
            ids = [m.get("id") for m in r.json().get("data", []) if m.get("id")]
            # Exclude embedding/non-chat models, then prefer a code model for UI
            # generation (e.g. qwen2.5-coder), else the first usable chat model.
            chat_ids = [m for m in ids if "embed" not in m.lower()]
            model = (
                next((m for m in chat_ids if "coder" in m.lower() or "code" in m.lower()), None)
                or _first_chat_model(chat_ids)
                or _first_chat_model(ids)
            )
    except Exception:
        logger.debug("live model-list fetch failed", exc_info=True)
    return chat_url, model, headers


def setup_design_routes() -> APIRouter:
    router = APIRouter(tags=["design"])

    def _require_user(request: Request) -> str:
        user = get_current_user(request)
        if not user:
            raise HTTPException(status_code=401, detail="Authentication required")
        return user

    @router.post("/api/design/generate")
    async def generate(request: Request, body: DesignRequest):
        owner = _require_user(request)

        url, model, headers = resolve_endpoint("design", owner=owner)
        if not url or not model:
            url, model, headers = await _first_available_endpoint()
        if not url or not model:
            raise HTTPException(
                status_code=400,
                detail="No model available. Add or enable a model in Settings.",
            )

        if body.html:
            user_content = _ITERATE_PREFIX.format(html=body.html[:380_000]) + body.prompt
        else:
            user_content = body.prompt

        messages = [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_content},
        ]

        try:
            raw = await llm_call_async(
                url,
                model,
                messages,
                temperature=0.4,
                max_tokens=8000,
                headers=headers,
                timeout=240,  # local models can be slow on a full HTML doc
                prompt_type="design",
            )
        except Exception as e:
            logger.exception("Design generation failed")
            raise HTTPException(status_code=502, detail=f"Model call failed: {e}")

        html = _strip_fences(raw)
        if "<" not in html:
            raise HTTPException(status_code=502, detail="Model returned no usable HTML.")

        return {"ok": True, "html": html, "model": model}

    @router.post("/api/design/image")
    async def generate_image(request: Request, body: ImageRequest):
        """Phase 3 — image/mockup generation. Delegates to the shared image
        pipeline, which auto-resolves a configured image model (a local
        model_type='image' endpoint, or a cloud one if the user set one up).
        Returns a clear, actionable error when no image backend is configured."""
        owner = _require_user(request)
        from src.ai_interaction import do_generate_image
        # content format: line1 prompt, line2 model (blank=auto), line3 size, line4 quality
        content = f"{body.prompt}\n\n{body.size}\n{body.quality}"
        try:
            result = await do_generate_image(content, owner=owner)
        except Exception as e:
            logger.exception("Image generation failed")
            raise HTTPException(status_code=502, detail=f"Image generation error: {e}")
        if result.get("error"):
            raise HTTPException(status_code=400, detail=result["error"])
        return {"ok": True, **result}

    # ── Design-system library (Phase 2): persist / version saved designs ──

    def _safe_id(entry_id: str) -> str:
        """Reject anything that isn't a bare uuid — blocks path traversal."""
        try:
            return str(uuid.UUID(entry_id))
        except (ValueError, AttributeError, TypeError):
            raise HTTPException(status_code=400, detail="Invalid id")

    def _entry_path(entry_id: str) -> Path:
        return LIBRARY_DIR / f"{_safe_id(entry_id)}.json"

    def _load_owned(entry_id: str, owner: str) -> dict:
        path = _entry_path(entry_id)
        if not path.exists():
            raise HTTPException(status_code=404, detail="Not found")
        try:
            entry = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            raise HTTPException(status_code=500, detail="Corrupt library entry")
        if entry.get("owner") != owner:
            raise HTTPException(status_code=404, detail="Not found")
        return entry

    @router.post("/api/design/library")
    async def save_design(request: Request, body: SaveRequest):
        owner = _require_user(request)
        LIBRARY_DIR.mkdir(parents=True, exist_ok=True)
        now = datetime.now(timezone.utc).isoformat()

        if body.id:
            entry = _load_owned(body.id, owner)  # 404 if not owner — can't overwrite others
            entry.update(name=body.name, html=body.html, prompt=body.prompt, updated=now)
        else:
            entry = {
                "id": str(uuid.uuid4()),
                "owner": owner,
                "name": body.name,
                "prompt": body.prompt,
                "html": body.html,
                "created": now,
                "updated": now,
            }
        atomic_write_json(str(_entry_path(entry["id"])), entry, indent=2)
        return {"ok": True, "id": entry["id"]}

    @router.get("/api/design/library")
    async def list_designs(request: Request):
        owner = _require_user(request)
        items = []
        if LIBRARY_DIR.exists():
            for p in LIBRARY_DIR.glob("*.json"):
                try:
                    e = json.loads(p.read_text(encoding="utf-8"))
                except Exception:
                    continue
                if e.get("owner") != owner:
                    continue
                items.append({
                    "id": e.get("id"),
                    "name": e.get("name"),
                    "prompt": e.get("prompt", ""),
                    "created": e.get("created"),
                    "updated": e.get("updated"),
                    "size": len(e.get("html", "")),
                })
        items.sort(key=lambda x: x.get("updated") or "", reverse=True)
        return {"ok": True, "items": items}

    @router.get("/api/design/library/{entry_id}")
    async def get_design(request: Request, entry_id: str):
        owner = _require_user(request)
        entry = _load_owned(entry_id, owner)
        return {"ok": True, "entry": entry}

    @router.delete("/api/design/library/{entry_id}")
    async def delete_design(request: Request, entry_id: str):
        owner = _require_user(request)
        _load_owned(entry_id, owner)  # ownership check (404 otherwise)
        _entry_path(entry_id).unlink(missing_ok=True)
        return {"ok": True}

    return router
