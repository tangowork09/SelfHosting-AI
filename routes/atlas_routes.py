# routes/atlas_routes.py
"""ATLAS — Adaptive Thinking & Learning Architecture System.

A self-contained, fully-local tab. The blueprint (Architecture / Philosophy /
Timeline) is presentational; this backend powers the *achievable* slice:

  • System 1 (Intuition Engine) — chat backed by a LOCAL llama.cpp server.
    No prompt ever leaves the machine (localhost only).
  • Episodic Memory Fabric (lite) — every exchange is stored with a self-
    reported confidence and recalled by local semantic similarity + recency
    decay. No external vector DB required (uses the in-process FastEmbed model).
  • Failure Forensics (lite) — exchanges can be flagged wrong; flagged episodes
    are surfaced as negative constraints in future prompts.

Weight fine-tuning / architecture search stay blueprint-only — llama.cpp is
inference-only. "Self-improvement" here = memory + strategy evolution.
"""
import os
import ast
import json
import time
import math
import uuid
import asyncio
import logging
import operator
import threading
import subprocess
from pathlib import Path
from typing import List, Dict, Optional

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from src.auth_helpers import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/atlas", tags=["atlas"])

# ── Local model config (localhost only — privacy hard requirement) ──
# Unified on Ollama: one local endpoint serving many models, loaded on demand.
ATLAS_LLM_URL = os.getenv("ATLAS_LLM_URL", "http://127.0.0.1:11434/v1/chat/completions")
ATLAS_MODELS_URL = ATLAS_LLM_URL.rsplit("/chat/completions", 1)[0] + "/models"
ATLAS_MODEL = os.getenv("ATLAS_MODEL", "qwen2.5:14b")

ATLAS_DIR = Path(__file__).resolve().parent.parent / "data" / "atlas"
ATLAS_DIR.mkdir(parents=True, exist_ok=True)
EPISODES = ATLAS_DIR / "episodes.jsonl"

SYSTEM_PROMPT = (
    "You are ATLAS — System 1, the Intuition Engine of a self-improving "
    "architecture. You run fully locally and privately. You think clearly and "
    "concisely. You learn across turns from an Episodic Memory Fabric of past "
    "exchanges that is provided to you when relevant.\n"
    "Rules:\n"
    "1. If RECALLED MEMORY is provided, use it; prefer it over guessing.\n"
    "2. If FLAGGED CORRECTIONS are provided, treat them as hard negative "
    "constraints — do not repeat those mistakes.\n"
    "3. End every reply with a final line exactly of the form "
    "`[confidence: NN%]` giving your calibrated confidence the answer is correct."
)

_RECALL_SCAN = 600   # only consider the most recent N episodes for recall
_HALF_LIFE_S = 60 * 60 * 24 * 7   # 1 week recency half-life

# ── Lazy model start: spin up the local llama-server on demand so we don't
#    hold ~10GB of RAM when Atlas isn't in use. Guarded so we start it once. ──
_model_start_lock = threading.Lock()
_model_starting_until = 0.0


def _try_start_model():
    """Fire-and-forget launch of the local Ollama daemon if it's down.
    Ollama loads the requested model into memory on demand."""
    global _model_starting_until
    with _model_start_lock:
        if time.time() < _model_starting_until:
            return   # a start is already in flight
        _model_starting_until = time.time() + 90
    try:
        subprocess.Popen(["ollama", "serve"],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         start_new_session=True)
        logger.info("ATLAS: launching local Ollama daemon on demand")
    except Exception as e:
        logger.warning(f"ATLAS: could not start Ollama: {e}")


# ────────────────────────────────────────────────────────────────────────────
# Episode store helpers (local JSONL — robust, no external deps)
# ────────────────────────────────────────────────────────────────────────────
def _embed(text: str) -> Optional[List[float]]:
    try:
        from src.embeddings import get_embedding_client
        vec = get_embedding_client().encode([text])
        v = vec[0]
        return [float(x) for x in (v.tolist() if hasattr(v, "tolist") else v)]
    except Exception as e:
        logger.debug(f"atlas embed failed: {e}")
        return None


def _cosine(a: List[float], b: List[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


def _load_episodes(owner: str) -> List[Dict]:
    if not EPISODES.exists():
        return []
    out = []
    try:
        with EPISODES.open() as f:
            lines = f.readlines()[-_RECALL_SCAN:]
        for ln in lines:
            ln = ln.strip()
            if not ln:
                continue
            try:
                e = json.loads(ln)
            except Exception:
                continue
            if e.get("owner") == owner:
                out.append(e)
    except Exception as e:
        logger.debug(f"atlas load failed: {e}")
    return out


def _append_episode(ep: Dict):
    try:
        with EPISODES.open("a") as f:
            f.write(json.dumps(ep) + "\n")
    except Exception as e:
        logger.warning(f"atlas append failed: {e}")


def _rewrite_episodes(eps: List[Dict], owner: str):
    """Rewrite the whole store, replacing this owner's rows with `eps`."""
    others = []
    if EPISODES.exists():
        with EPISODES.open() as f:
            for ln in f:
                ln = ln.strip()
                if not ln:
                    continue
                try:
                    e = json.loads(ln)
                except Exception:
                    continue
                if e.get("owner") != owner:
                    others.append(e)
    with EPISODES.open("w") as f:
        for e in others + eps:
            f.write(json.dumps(e) + "\n")


def _recall(owner: str, query: str, k: int = 4) -> List[Dict]:
    """Top-k past episodes by semantic similarity x recency decay."""
    eps = _load_episodes(owner)
    if not eps:
        return []
    qv = _embed(query)
    now = time.time()
    scored = []
    for e in eps:
        sim = _cosine(qv, e.get("embedding") or []) if qv else _kw_overlap(query, e.get("query", ""))
        age = max(0.0, now - e.get("ts", now))
        decay = 0.5 ** (age / _HALF_LIFE_S)
        score = sim * (0.5 + 0.5 * decay)   # similarity dominates, recency nudges
        scored.append((score, sim, e))
    scored.sort(key=lambda t: t[0], reverse=True)
    out = []
    for score, sim, e in scored[:k]:
        if sim < 0.25:    # skip irrelevant
            continue
        out.append({"query": e.get("query", ""), "reply": e.get("reply", ""),
                    "score": round(float(sim), 3), "id": e.get("id"),
                    "flagged": bool(e.get("flagged"))})
    return out


def _kw_overlap(a: str, b: str) -> float:
    sa = set(a.lower().split())
    sb = set(b.lower().split())
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


def _extract_confidence(text: str) -> Optional[int]:
    import re
    m = re.findall(r"\[confidence:\s*(\d{1,3})\s*%\]", text, re.IGNORECASE)
    if m:
        try:
            return max(0, min(100, int(m[-1])))
        except Exception:
            return None
    return None


import re as _re
_CODE_RE = _re.compile(r"```|def |class |function |import |const |select |npm |pip |git |compile|traceback|stack ?trace|regex|refactor|debug|\bbug\b|syntax|typescript|python|javascript|rust|golang|sql", _re.I)
_HARD_RE = _re.compile(r"prove|derive|theorem|optimi|algorithm|complexity|step by step|analy[sz]e|architecture|trade-?off|design a|explain why|reason through", _re.I)
_MATH_RE = _re.compile(r"\d+\s*[+\-*/^]\s*\d+|calculate|equation|integral|derivative|solve for|probability|\bfactor(ial)?\b|\bmodulo\b", _re.I)


async def _available_models():
    try:
        async with httpx.AsyncClient(timeout=2.5) as c:
            r = await c.get(ATLAS_MODELS_URL)
            if r.status_code == 200:
                return [m.get("id") for m in r.json().get("data", []) if m.get("id")]
    except Exception:
        pass
    return []


def _route(message: str, avail: list):
    """Meta-Cognitive Orchestrator (lite): pick the best LOCAL model per task."""
    def pick(*prefs):
        for p in prefs:
            for m in avail:
                if m.startswith(p):
                    return m
        return None
    msg = message or ""
    if _CODE_RE.search(msg):
        return pick("qwen2.5-coder", "qwen2.5:14b", "qwen2.5:7b") or ATLAS_MODEL
    if _MATH_RE.search(msg) or _HARD_RE.search(msg) or len(msg) > 400:
        return pick("deepseek-r1", "qwen2.5:14b", "qwen2.5:7b") or ATLAS_MODEL
    if len(msg) < 120:
        return pick("qwen2.5:3b", "llama3.2:3b", "qwen2.5:7b") or ATLAS_MODEL
    return pick("qwen2.5:7b", "llama3.1", "qwen2.5:14b") or ATLAS_MODEL


def _build_messages(owner: str, user_msg: str, history):
    """Shared prompt assembly: recall episodes, fold in memory + failures."""
    recalled = _recall(owner, user_msg, k=4)
    good = [m for m in recalled if not m["flagged"]]
    bad = [m for m in recalled if m["flagged"]]
    blocks = []
    if good:
        blocks.append("RECALLED MEMORY (past exchanges, most relevant first):\n" +
                      "\n".join(f"- Q: {m['query']}\n  A: {m['reply'][:240]}" for m in good))
    if bad:
        blocks.append("FLAGGED CORRECTIONS (you got these wrong before — do not repeat):\n" +
                      "\n".join(f"- Q: {m['query']}\n  (bad answer was: {m['reply'][:160]})" for m in bad))
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    um = _usermodel_prompt(owner)
    if um:
        messages.append({"role": "system", "content": um})
    if blocks:
        messages.append({"role": "system", "content": "\n\n".join(blocks)})
    for turn in (history or [])[-6:]:
        r, c = turn.get("role"), turn.get("content")
        if r in ("user", "assistant") and c:
            messages.append({"role": r, "content": c})
    messages.append({"role": "user", "content": user_msg})
    return messages, recalled


# ────────────────────────────────────────────────────────────────────────────
# System 2 — Formal Reasoning Core (lite): a safe, exact calculator the model
# can call. No imports/attributes/names except whitelisted math — safe to eval.
# ────────────────────────────────────────────────────────────────────────────
_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
        ast.Div: operator.truediv, ast.Pow: operator.pow, ast.Mod: operator.mod,
        ast.FloorDiv: operator.floordiv, ast.USub: operator.neg, ast.UAdd: operator.pos}
_FUNCS = {k: getattr(math, k) for k in (
    "sqrt sin cos tan asin acos atan atan2 log log2 log10 exp floor ceil "
    "factorial gcd degrees radians fabs hypot comb perm".split())}
_CONSTS = {"pi": math.pi, "e": math.e, "tau": math.tau}


def _safe_calc(expr: str):
    def ev(n):
        if isinstance(n, ast.Constant):
            if isinstance(n.value, (int, float)):
                return n.value
            raise ValueError("only numbers")
        if isinstance(n, ast.BinOp):
            return _OPS[type(n.op)](ev(n.left), ev(n.right))
        if isinstance(n, ast.UnaryOp):
            return _OPS[type(n.op)](ev(n.operand))
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name):
            return _FUNCS[n.func.id](*[ev(a) for a in n.args])
        if isinstance(n, ast.Name):
            if n.id in _CONSTS:
                return _CONSTS[n.id]
            raise ValueError(f"unknown name '{n.id}'")
        raise ValueError("unsupported expression")
    return ev(ast.parse(expr, mode="eval").body)


CALC_TOOL = [{"type": "function", "function": {
    "name": "calc",
    "description": ("Evaluate a mathematical expression EXACTLY. Use for ANY arithmetic "
                    "or numeric reasoning. Supports + - * / // % **, parentheses, and "
                    "functions sqrt sin cos tan asin acos atan log log2 log10 exp floor "
                    "ceil factorial gcd comb perm hypot degrees radians fabs, and "
                    "constants pi e tau."),
    "parameters": {"type": "object", "properties": {
        "expression": {"type": "string", "description": "e.g. '(2**10 + sqrt(144)) / 3'"}},
        "required": ["expression"]}}}]


async def _run_with_tools(messages, model, max_rounds=4):
    """System 2 loop: let the model call calc; execute locally; feed results back."""
    msgs = list(messages)
    used = []
    last = ""
    async with httpx.AsyncClient(timeout=180.0) as c:
        for _ in range(max_rounds):
            r = await c.post(ATLAS_LLM_URL, json={"model": model, "messages": msgs,
                             "tools": CALC_TOOL, "temperature": 0.5, "stream": False})
            if r.status_code != 200:
                return last, used
            m = r.json()["choices"][0]["message"]
            last = m.get("content") or last
            tcs = m.get("tool_calls")
            if not tcs:
                return m.get("content") or "", used
            msgs.append(m)
            for tc in tcs:
                fn = tc.get("function", {})
                raw = fn.get("arguments")
                try:
                    args = json.loads(raw) if isinstance(raw, str) else (raw or {})
                    expr = args.get("expression", "")
                    val = _safe_calc(expr)
                    res = f"{expr} = {val}"
                except Exception as e:
                    res = f"error: {e}"
                used.append(res)
                msgs.append({"role": "tool", "tool_call_id": tc.get("id", ""), "content": str(res)})
    return last, used


async def _verify(question, answer, model):
    """Uncertainty / self-check: a second pass that critiques + corrects."""
    vmsgs = [
        {"role": "system", "content": "You are a strict verifier. Given a question and a "
         "candidate answer, check it for factual, logical, or arithmetic errors. If it is "
         "correct, reply with the answer unchanged. If it is wrong, reply with the corrected "
         "answer. Reply with ONLY the final answer text — no preamble."},
        {"role": "user", "content": f"Question:\n{question}\n\nCandidate answer:\n{answer}"}]
    try:
        async with httpx.AsyncClient(timeout=120.0) as c:
            r = await c.post(ATLAS_LLM_URL, json={"model": model, "messages": vmsgs,
                             "temperature": 0.2, "max_tokens": 1024, "stream": False})
        if r.status_code == 200:
            return r.json()["choices"][0]["message"]["content"]
    except Exception:
        pass
    return None


# ── User Model Engine (lite): per-user adaptive profile ──
def _usermodel_path(owner: str) -> Path:
    safe = "".join(ch for ch in (owner or "anon") if ch.isalnum() or ch in "-_") or "anon"
    return ATLAS_DIR / f"usermodel_{safe}.json"


def _load_usermodel(owner: str) -> Dict:
    p = _usermodel_path(owner)
    if p.exists():
        try:
            return json.loads(p.read_text())
        except Exception:
            pass
    return {"expertise": "", "style": "", "interests": "", "enabled": True}


def _usermodel_prompt(owner: str) -> Optional[str]:
    um = _load_usermodel(owner)
    if not um.get("enabled"):
        return None
    bits = [f"{k}: {v}" for k in ("expertise", "style", "interests") if (v := um.get(k))]
    if not bits:
        return None
    return ("USER MODEL (adapt depth, tone, and examples to this person):\n" +
            "\n".join(bits))


# ────────────────────────────────────────────────────────────────────────────
# Routes
# ────────────────────────────────────────────────────────────────────────────
class ChatRequest(BaseModel):
    message: str
    history: Optional[List[Dict]] = None   # [{role, content}, ...] recent turns
    model: Optional[str] = None            # pick any local model; default ATLAS_MODEL
    system2: Optional[bool] = False        # enable verified-reasoning tools
    verify: Optional[bool] = False         # enable self-check pass


class UserModelRequest(BaseModel):
    expertise: Optional[str] = ""
    style: Optional[str] = ""
    interests: Optional[str] = ""
    enabled: Optional[bool] = True


class SwarmRequest(BaseModel):
    question: str
    n: Optional[int] = 4


async def _complete(messages, model, temperature=0.6, max_tokens=900):
    """Single non-streaming completion against the local model."""
    async with httpx.AsyncClient(timeout=180.0) as c:
        r = await c.post(ATLAS_LLM_URL, json={"model": model, "messages": messages,
                         "temperature": temperature, "max_tokens": max_tokens, "stream": False})
        if r.status_code != 200:
            return ""
        return r.json()["choices"][0]["message"]["content"] or ""


async def _json_list(messages, model, n):
    """Get a JSON array of strings from the model, with robust fallback."""
    txt = await _complete(messages, model, temperature=0.4, max_tokens=400)
    import re
    m = re.search(r"\[.*\]", txt, re.S)
    if m:
        try:
            arr = json.loads(m.group(0))
            out = [str(x).strip() for x in arr if str(x).strip()]
            if out:
                return out[:n]
        except Exception:
            pass
    # fallback: split lines / bullets
    lines = [re.sub(r"^[\s\-\*\d\.\)]+", "", l).strip() for l in txt.splitlines()]
    return [l for l in lines if len(l) > 8][:n] or [txt[:120]]


class FlagRequest(BaseModel):
    episode_id: str
    note: Optional[str] = ""


def setup_atlas_routes():
    """Setup ATLAS routes (no shared managers needed — self-contained)."""

    @router.get("/health")
    async def health():
        """Probe the local model server."""
        info = {"serving": False, "url": ATLAS_LLM_URL, "model": ATLAS_MODEL,
                "served_model": None}
        try:
            async with httpx.AsyncClient(timeout=2.0) as c:
                r = await c.get(ATLAS_MODELS_URL)
                if r.status_code == 200:
                    info["serving"] = True
                    try:
                        data = r.json().get("data", [])
                        if data:
                            info["served_model"] = data[0].get("id")
                    except Exception:
                        pass
        except Exception:
            pass
        return info

    @router.get("/models")
    async def models():
        """List local models available for System 1 (from the local endpoint)."""
        out = {"default": ATLAS_MODEL, "models": []}
        try:
            async with httpx.AsyncClient(timeout=3.0) as c:
                r = await c.get(ATLAS_MODELS_URL)
                if r.status_code == 200:
                    out["models"] = sorted(m.get("id") for m in r.json().get("data", []) if m.get("id"))
        except Exception:
            pass
        return out

    @router.get("/memory")
    def list_memory(request: Request):
        """Recent episodic memories for this user (newest first)."""
        owner = get_current_user(request)
        eps = _load_episodes(owner)
        eps = sorted(eps, key=lambda e: e.get("ts", 0), reverse=True)[:50]
        return [{
            "id": e.get("id"),
            "query": e.get("query", ""),
            "reply": (e.get("reply", "") or "")[:280],
            "confidence": e.get("confidence"),
            "flagged": bool(e.get("flagged")),
            "ts": e.get("ts"),
        } for e in eps]

    @router.post("/chat")
    async def chat(request: Request, body: ChatRequest):
        owner = get_current_user(request)
        user_msg = (body.message or "").strip()
        if not user_msg:
            return {"error": "empty message"}

        # 1. Episodic recall + failure forensics
        recalled = _recall(owner, user_msg, k=4)
        mem_block = ""
        flag_block = ""
        good = [m for m in recalled if not m["flagged"]]
        bad = [m for m in recalled if m["flagged"]]
        if good:
            mem_block = "RECALLED MEMORY (past exchanges, most relevant first):\n" + \
                "\n".join(f"- Q: {m['query']}\n  A: {m['reply'][:240]}" for m in good)
        if bad:
            flag_block = "FLAGGED CORRECTIONS (you got these wrong before — do not repeat):\n" + \
                "\n".join(f"- Q: {m['query']}\n  (bad answer was: {m['reply'][:160]})" for m in bad)

        # 2. Build messages
        messages = [{"role": "system", "content": SYSTEM_PROMPT}]
        ctx = "\n\n".join(b for b in (mem_block, flag_block) if b)
        if ctx:
            messages.append({"role": "system", "content": ctx})
        for turn in (body.history or [])[-6:]:
            r = turn.get("role")
            c = turn.get("content")
            if r in ("user", "assistant") and c:
                messages.append({"role": r, "content": c})
        messages.append({"role": "user", "content": user_msg})

        # 3. Call LOCAL model
        payload = {"model": (body.model or ATLAS_MODEL), "messages": messages,
                   "temperature": 0.7, "max_tokens": 1024, "stream": False}
        try:
            async with httpx.AsyncClient(timeout=180.0) as c:
                r = await c.post(ATLAS_LLM_URL, json=payload)
            if r.status_code != 200:
                return {"serving": False,
                        "error": f"model server returned {r.status_code}",
                        "hint": "Start the local model: ./scripts/serve-atlas-model.sh"}
            reply = r.json()["choices"][0]["message"]["content"]
        except (httpx.ConnectError, httpx.ReadTimeout, httpx.ConnectTimeout):
            _try_start_model()
            return {"serving": False, "starting": True,
                    "error": "local model is starting up",
                    "hint": "Warming up the local model (~30-60s on first use). Resend your message shortly."}
        except Exception as e:
            logger.warning(f"atlas chat failed: {e}")
            return {"serving": False, "error": str(e)}

        confidence = _extract_confidence(reply)

        # 4. Store episode (with embedding for future recall)
        ep_id = str(uuid.uuid4())
        _append_episode({
            "id": ep_id, "owner": owner, "ts": time.time(),
            "query": user_msg, "reply": reply, "confidence": confidence,
            "flagged": False, "embedding": _embed(user_msg),
        })

        return {
            "serving": True,
            "reply": reply,
            "confidence": confidence,
            "episode_id": ep_id,
            "memories": [{"query": m["query"], "score": m["score"],
                          "flagged": m["flagged"]} for m in recalled],
        }

    @router.post("/chat/stream")
    async def chat_stream(request: Request, body: ChatRequest):
        """Streaming System 1 — SSE token stream from the LOCAL model."""
        owner = get_current_user(request)
        user_msg = (body.message or "").strip()

        async def gen():
            if not user_msg:
                yield 'data: {"type":"error","error":"empty message"}\n\n'
                return
            messages, recalled = _build_messages(owner, user_msg, body.history)
            chosen = body.model
            if not chosen or chosen == "auto":
                chosen = _route(user_msg, await _available_models())
            mem_payload = json.dumps({"type": "meta", "model": chosen, "memories": [
                {"query": m["query"], "score": m["score"], "flagged": m["flagged"]}
                for m in recalled]})
            yield f"data: {mem_payload}\n\n"

            full = ""
            try:
                if body.system2 or body.verify:
                    # System 2 (tool loop) / self-check → collect, then chunk-stream.
                    if body.system2:
                        content, tools_used = await _run_with_tools(messages, chosen)
                    else:
                        async with httpx.AsyncClient(timeout=180.0) as c:
                            r = await c.post(ATLAS_LLM_URL, json={"model": chosen, "messages": messages,
                                             "temperature": 0.7, "max_tokens": 1024, "stream": False})
                        content = r.json()["choices"][0]["message"]["content"] if r.status_code == 200 else None
                        tools_used = []
                    if content is None:
                        yield f'data: {json.dumps({"type":"error","error":"model error"})}\n\n'
                        return
                    if tools_used:
                        yield f'data: {json.dumps({"type":"tools","used":tools_used})}\n\n'
                    if body.verify:
                        v = await _verify(user_msg, content, chosen)
                        if v:
                            content = v
                            yield f'data: {json.dumps({"type":"note","note":"self-checked"})}\n\n'
                    full = content
                    for tok in _re.findall(r"\S+\s*|\s+", content):
                        yield f"data: {json.dumps({'type':'token','t':tok})}\n\n"
                else:
                    payload = {"model": chosen, "messages": messages,
                               "temperature": 0.7, "max_tokens": 1024, "stream": True}
                    async with httpx.AsyncClient(timeout=300.0) as c:
                        async with c.stream("POST", ATLAS_LLM_URL, json=payload) as resp:
                            if resp.status_code != 200:
                                yield f'data: {json.dumps({"type":"error","error":f"model server {resp.status_code}"})}\n\n'
                                return
                            async for line in resp.aiter_lines():
                                if not line or not line.startswith("data:"):
                                    continue
                                data = line[5:].strip()
                                if data == "[DONE]":
                                    break
                                try:
                                    delta = json.loads(data)["choices"][0]["delta"].get("content")
                                except Exception:
                                    continue
                                if delta:
                                    full += delta
                                    yield f"data: {json.dumps({'type':'token','t':delta})}\n\n"
            except (httpx.ConnectError, httpx.ConnectTimeout, httpx.ReadTimeout):
                _try_start_model()
                yield f'data: {json.dumps({"type":"error","starting":True,"error":"local model is warming up (~30-60s on first use)"})}\n\n'
                return
            except Exception as e:
                yield f'data: {json.dumps({"type":"error","error":str(e)})}\n\n'
                return

            confidence = _extract_confidence(full)
            ep_id = str(uuid.uuid4())
            _append_episode({"id": ep_id, "owner": owner, "ts": time.time(),
                             "query": user_msg, "reply": full, "confidence": confidence,
                             "flagged": False, "embedding": _embed(user_msg)})
            yield f"data: {json.dumps({'type':'done','episode_id':ep_id,'confidence':confidence})}\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache",
                                          "X-Accel-Buffering": "no"})

    @router.post("/swarm/stream")
    async def swarm_stream(request: Request, body: SwarmRequest):
        """Research swarm: decompose → N parallel local agents → synthesis (SSE)."""
        q = (body.question or "").strip()
        n = max(2, min(6, body.n or 4))

        async def gen():
            if not q:
                yield 'data: {"type":"error","error":"empty question"}\n\n'
                return
            avail = await _available_models()
            if not avail:
                _try_start_model()
                yield f'data: {json.dumps({"type":"error","starting":True,"error":"local model warming up — retry shortly"})}\n\n'
                return
            planner = _route(q, avail)
            # 1. decompose
            plan_msgs = [
                {"role": "system", "content": "Decompose the user's research question into "
                 f"{n} DISTINCT, non-overlapping sub-questions that together cover it well. "
                 "Reply with ONLY a JSON array of short sub-question strings."},
                {"role": "user", "content": f"Question: {q}"}]
            subs = await _json_list(plan_msgs, planner, n)
            yield f'data: {json.dumps({"type":"plan","subtopics":subs})}\n\n'

            # 2. parallel research agents
            async def agent(i, sub):
                m = _route(sub, avail)
                amsgs = [
                    {"role": "system", "content": "You are a focused research agent. Investigate "
                     "the sub-question and report concise, concrete findings — key facts, "
                     "mechanisms, trade-offs. 4-8 sentences. No preamble."},
                    {"role": "user", "content": sub}]
                txt = await _complete(amsgs, m, temperature=0.6, max_tokens=600)
                return {"i": i, "sub": sub, "model": m, "findings": txt}

            tasks = [asyncio.create_task(agent(i, s)) for i, s in enumerate(subs)]
            results = []
            for fut in asyncio.as_completed(tasks):
                r = await fut
                results.append(r)
                yield f'data: {json.dumps({"type":"agent","i":r["i"],"sub":r["sub"],"model":r["model"],"findings":r["findings"]})}\n\n'

            # 3. synthesis (streamed)
            results.sort(key=lambda r: r["i"])
            body_txt = "\n\n".join(f"## {r['sub']}\n{r['findings']}" for r in results)
            synth_msgs = [
                {"role": "system", "content": "Synthesize the sub-findings into ONE cohesive, "
                 "well-structured research report in Markdown: a short intro, clear sections, "
                 "and a conclusion. Integrate; don't just concatenate."},
                {"role": "user", "content": f"Research question: {q}\n\nSub-findings:\n{body_txt}"}]
            synth_model = _route("synthesize " + q, avail) or planner
            yield f'data: {json.dumps({"type":"synth_start","model":synth_model})}\n\n'
            try:
                async with httpx.AsyncClient(timeout=300.0) as c:
                    async with c.stream("POST", ATLAS_LLM_URL, json={"model": synth_model,
                                        "messages": synth_msgs, "temperature": 0.6,
                                        "max_tokens": 1600, "stream": True}) as resp:
                        async for line in resp.aiter_lines():
                            if line and line.startswith("data:"):
                                d = line[5:].strip()
                                if d == "[DONE]":
                                    break
                                try:
                                    delta = json.loads(d)["choices"][0]["delta"].get("content")
                                except Exception:
                                    continue
                                if delta:
                                    yield f"data: {json.dumps({'type':'synth','t':delta})}\n\n"
            except Exception as e:
                yield f'data: {json.dumps({"type":"error","error":str(e)})}\n\n'
                return
            yield 'data: {"type":"done"}\n\n'

        return StreamingResponse(gen(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    @router.get("/usermodel")
    def get_usermodel(request: Request):
        return _load_usermodel(get_current_user(request))

    @router.put("/usermodel")
    def put_usermodel(request: Request, body: UserModelRequest):
        owner = get_current_user(request)
        data = {"expertise": body.expertise or "", "style": body.style or "",
                "interests": body.interests or "", "enabled": bool(body.enabled)}
        try:
            _usermodel_path(owner).write_text(json.dumps(data, indent=2))
        except Exception as e:
            return {"ok": False, "error": str(e)}
        return {"ok": True, **data}

    @router.post("/flag")
    def flag(request: Request, body: FlagRequest):
        """Failure Forensics — mark an episode as a wrong answer."""
        owner = get_current_user(request)
        eps = _load_episodes(owner)
        hit = False
        for e in eps:
            if e.get("id") == body.episode_id:
                e["flagged"] = True
                if body.note:
                    e["flag_note"] = body.note
                hit = True
        if hit:
            _rewrite_episodes(eps, owner)
        return {"ok": hit}

    @router.delete("/memory")
    def forget(request: Request):
        """Wipe this user's episodic memory."""
        owner = get_current_user(request)
        _rewrite_episodes([], owner)
        return {"ok": True}

    return router
