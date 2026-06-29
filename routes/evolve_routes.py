"""Self-Evolve routes (Phase A) — capture + reflection + writeback.

The no-training half of the self-improving loop. After an interaction, a local
model critiques it, extracts a durable lesson (-> persistent memory), optionally
an auto-authored skill (-> skills), and, when the exchange is high quality, a
clean (instruction, response) pair appended to an owner-scoped training corpus
(data/evolve/corpus.jsonl). That corpus is what Phase B's LoRA trainer consumes.

Safety: opt-in (only runs when called), owner-scoped, quality-gated, capped.
Nothing here trains weights — it only accumulates signal.
"""
import json
import logging
import re
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from src.auth_helpers import get_current_user
from src.endpoint_resolver import resolve_endpoint
from src.llm_core import llm_call_async

logger = logging.getLogger(__name__)

EVOLVE_DIR = Path("data/evolve")
CORPUS = EVOLVE_DIR / "corpus.jsonl"
QUALITY_GATE = 0.6          # only exchanges at/above this become training data
CORPUS_CAP = 20_000         # hard cap on stored pairs

_REFLECT_SYSTEM = """You are a self-improvement module for a personal AI. Given a conversation between a User and an Assistant, judge the Assistant's performance and extract durable learning.

Return ONLY a JSON object, no prose, no code fences:
{
  "lesson": "<one concise, durable, generally-useful insight to remember for future tasks; empty string if none>",
  "quality": <number 0.0-1.0: how good/correct/helpful the Assistant's response was>,
  "instruction": "<a clean, self-contained, generalized version of what the user wanted>",
  "response": "<the ideal assistant response to that instruction — improve on what was given>",
  "skill": null
}
If the exchange teaches a reusable procedure, set "skill" to {"name": "...", "when_to_use": "...", "steps": ["...", "..."]} instead of null.
Be strict with "quality": reserve >0.7 for genuinely good, correct, complete answers."""


class Turn(BaseModel):
    role: str
    content: str


class ReflectRequest(BaseModel):
    messages: list[Turn] = Field(..., min_length=1, max_length=200)


class CaptureRequest(BaseModel):
    instruction: str = Field(..., min_length=1, max_length=8000)
    response: str = Field(..., min_length=1, max_length=20000)
    quality: float = Field(default=0.9, ge=0.0, le=1.0)


def _strip_json(text: str) -> dict:
    if not text:
        raise ValueError("empty")
    m = re.search(r"\{.*\}", text, re.DOTALL)
    return json.loads(m.group(0) if m else text)


def _append_corpus(owner: str, instruction: str, response: str, quality: float, source: str):
    EVOLVE_DIR.mkdir(parents=True, exist_ok=True)
    # cheap cap check
    if CORPUS.exists() and sum(1 for _ in CORPUS.open("r", encoding="utf-8")) >= CORPUS_CAP:
        return False
    line = {"owner": owner, "ts": int(time.time()), "quality": round(quality, 3),
            "source": source, "instruction": instruction.strip(), "response": response.strip()}
    with CORPUS.open("a", encoding="utf-8") as f:
        f.write(json.dumps(line, ensure_ascii=False) + "\n")
    return True


def setup_evolve_routes(memory_manager, memory_vector=None, skills_manager=None) -> APIRouter:
    router = APIRouter(tags=["evolve"])

    def _require_user(request: Request) -> str:
        user = get_current_user(request)
        if not user:
            raise HTTPException(status_code=401, detail="Authentication required")
        return user

    def _remember(text: str, owner: str, category: str = "lesson"):
        """Persist a memory the same way memory_routes does."""
        try:
            all_mem = memory_manager.load_all()
            if memory_manager.find_duplicates(text, [m for m in all_mem if m.get("owner") == owner]):
                return None
            entry = memory_manager.add_entry(text, source="reflection", category=category, owner=owner)
            all_mem.append(entry)
            memory_manager.save(all_mem)
            if memory_vector:
                try:
                    memory_vector.add(entry["id"], text)
                except Exception:
                    logger.debug("memory_vector.add failed", exc_info=True)
            return entry["id"]
        except Exception:
            logger.exception("reflect: memory write failed")
            return None

    @router.post("/api/evolve/reflect")
    async def reflect(request: Request, body: ReflectRequest):
        owner = _require_user(request)
        url, model, headers = resolve_endpoint("utility", owner=owner)
        if not url or not model:
            from routes.design_routes import _first_available_endpoint
            url, model, headers = await _first_available_endpoint()
        if not url or not model:
            raise HTTPException(status_code=400, detail="No model available. Add or enable a model in Settings.")

        convo = "\n\n".join(f"{t.role.upper()}: {t.content}" for t in body.messages)[:24000]
        try:
            raw = await llm_call_async(
                url, model,
                [{"role": "system", "content": _REFLECT_SYSTEM},
                 {"role": "user", "content": convo}],
                temperature=0.2, max_tokens=1500, headers=headers, timeout=180,
                prompt_type="evolve-reflect",
            )
            data = _strip_json(raw)
        except Exception as e:
            logger.exception("reflect failed")
            raise HTTPException(status_code=502, detail=f"Reflection failed: {e}")

        out = {"ok": True, "lesson_saved": False, "skill_saved": False, "trained_pair_added": False,
               "quality": float(data.get("quality", 0) or 0)}

        lesson = (data.get("lesson") or "").strip()
        if lesson:
            out["lesson_saved"] = bool(_remember(lesson, owner))
            out["lesson"] = lesson

        skill = data.get("skill")
        if skill and isinstance(skill, dict) and skill.get("name") and skills_manager:
            try:
                skills_manager.add_skill(
                    name=skill.get("name"),
                    when_to_use=skill.get("when_to_use", ""),
                    procedure=skill.get("steps") or [],
                    source="self-evolve", confidence=0.7, owner=owner, status="draft",
                )
                out["skill_saved"] = True
                out["skill_name"] = skill.get("name")
            except Exception:
                logger.exception("reflect: skill write failed")

        q = out["quality"]
        instr = (data.get("instruction") or "").strip()
        resp = (data.get("response") or "").strip()
        if q >= QUALITY_GATE and instr and resp:
            out["trained_pair_added"] = _append_corpus(owner, instr, resp, q, "reflect")

        return out

    @router.post("/api/evolve/capture")
    async def capture(request: Request, body: CaptureRequest):
        """Manually teach a good (instruction, response) pair into the corpus."""
        owner = _require_user(request)
        added = _append_corpus(owner, body.instruction, body.response, body.quality, "manual")
        return {"ok": True, "trained_pair_added": added}

    @router.get("/api/evolve/status")
    async def status(request: Request):
        owner = _require_user(request)
        pairs = 0
        last_ts = 0
        if CORPUS.exists():
            for ln in CORPUS.open("r", encoding="utf-8"):
                try:
                    d = json.loads(ln)
                except Exception:
                    continue
                if d.get("owner") == owner:
                    pairs += 1
                    last_ts = max(last_ts, d.get("ts", 0))
        return {
            "ok": True,
            "training_pairs": pairs,
            "last_capture_ts": last_ts,
            "corpus_cap": CORPUS_CAP,
            "trainer_ready": False,  # Phase B (mlx-lm) not installed yet
            "note": "Reflection + capture active. LoRA training (Phase B) requires installing mlx-lm.",
        }

    return router
