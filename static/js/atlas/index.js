// atlas/index.js — ATLAS tab: blueprint explorer + live, local System 1 chat.
// Self-contained full-screen overlay. Vanilla JS. Streaming, markdown-rendered,
// memory-aware. Backend: /api/atlas/* (fully local model — no data leaves machine).

// ── Blueprint data (ported from atlas-architecture.jsx) ──
const LAYERS = [
  { id: "substrate", name: "Cognitive Substrate", tagline: "The foundation that thinks about thinking", color: "#E8450C", icon: "◉", depth: "Layer 0", modules: [
    { name: "Episodic Memory Fabric", live: true, desc: "Temporally-indexed, causally-linked memory: every memory stores what happened, why it mattered, what it predicted, whether the prediction held, and the confidence. Memories decay unless reinforced; contradictions trigger reconciliation, not overwrite.", flaws_solved: ["Hallucination", "No persistent state", "Catastrophic forgetting"], implementation: "Hybrid neural memory + structured graph. Every interaction is encoded into both; reads query both and cross-validate.", open_problems: ["Consolidation scheduling", "Unbounded growth vs. lossy pruning", "Inferred causal links compound errors"] },
    { name: "Uncertainty Tensor", desc: "Every computation propagates a multi-dimensional uncertainty estimate — separate axes for factual, reasoning, and grounding uncertainty.", flaws_solved: ["Overconfident wrong answers", "Poor calibration", "Can't distinguish types of ignorance"], implementation: "Bayesian layers throughout; Monte Carlo dropout for cheap approximate uncertainty. The uncertainty tensor is a first-class data type.", open_problems: ["Bayesian inference is 10-50x slower", "Uncertainty estimates can be miscalibrated", "Composing uncertainties across modules is hard"] },
    { name: "Grounded Symbol Table", desc: "Every concept exists as both a neural embedding and a symbolic node with typed relations. Neither is primary — they co-constrain each other.", flaws_solved: ["Symbol grounding problem", "Neural nets can't do logic", "Symbolic systems can't handle ambiguity"], implementation: "Bidirectional binding: embeddings projected into a discrete symbol space via learned quantization; symbolic ops re-embed. Trained end-to-end.", open_problems: ["Quantization is lossy", "Discrete/continuous interface is non-differentiable", "O(n²) consistency at scale"] },
  ]},
  { id: "reasoning", name: "Reasoning Architecture", tagline: "Two minds, one purpose", color: "#0891B2", icon: "◆", depth: "Layer 1", modules: [
    { name: "System 1 — Intuition Engine", live: true, desc: "A transformer core, redesigned: sparse mixture attention — local sliding-window + learned routing to distant relevant tokens. The model learns WHERE to look. In this build, System 1 is a LOCAL model (Qwen2.5-14B via llama.cpp) — try it in the live tab.", flaws_solved: ["Quadratic attention cost", "Lost-in-the-middle", "Uniform compute per token"], implementation: "MoE attention: heads specialize (local parsing, long-range coreference, memory retrieval). Router decides which heads activate per-token.", open_problems: ["Router collapse", "Expert load balancing", "Sparse attention misses unexpected dependencies"] },
    { name: "System 2 — Formal Reasoning Core", desc: "An actual symbolic execution engine over the Grounded Symbol Table: predicate logic, constraint satisfaction, planning, arithmetic, program synthesis, formal verification. Slow but provably correct in-domain.", flaws_solved: ["LLMs can't actually do math", "Reasoning errors compound", "No formal guarantees"], implementation: "Typed lambda calculus interpreter with SAT/SMT, LP/MIP, Prolog-style unification. System 1 translates NL→spec, System 2 solves, System 1 translates back.", open_problems: ["NL→spec translation bottleneck", "Many problems lack clean formal forms", "Combinatorial explosion"] },
    { name: "Meta-Cognitive Orchestrator", desc: "The conductor: decides which systems to engage, in what order, with what compute budget. Plans a multi-step strategy, monitors, re-plans on failure.", flaws_solved: ["Uniform compute regardless of difficulty", "No 'think harder'", "Can't recover mid-generation"], implementation: "A lightweight RL-trained policy observing input embedding, uncertainty tensor, budget, and past performance; outputs a DAG of module invocations.", open_problems: ["Bad routing decisions", "Sparse training signal", "Budget estimation is chicken-and-egg"] },
  ]},
  { id: "evolution", name: "Self-Evolution Engine", tagline: "The system that rewrites itself", color: "#7C3AED", icon: "◈", depth: "Layer 2", modules: [
    { name: "Failure Forensics Module", live: true, desc: "Every wrong answer is autopsied and categorized: knowledge gap? reasoning error? misunderstood question? wrong routing? hallucinated premise? Each category triggers a different self-improvement pathway. In this build, flag a reply 👎 to feed the failure journal.", flaws_solved: ["Learning from mistakes", "Repeating errors", "No diagnostic capability"], implementation: "A failure-mode classifier; for each failure: extract the minimal failing sub-problem, identify responsible modules, generate a contrastive fix, store in a prioritized Failure Journal.", open_problems: ["Misdiagnosis cascades", "Systemic (non-modular) failures", "Classifier blind spots"] },
    { name: "Targeted Self-Training Loop", desc: "Generates its own training data aimed at identified weaknesses, with a verification gate. (Blueprint-only here: llama.cpp is inference-only — no weight updates.)", flaws_solved: ["Expensive annotation", "Generic training doesn't fix specifics", "Reward hacking"], implementation: "GENERATE → SOLVE → VERIFY; only verified data trains LoRA adapters over a frozen base.", open_problems: ["Verifier quality ceiling", "Distribution drift", "Mode collapse on self-output"] },
    { name: "Architecture Search Agent", desc: "Proposes structural changes — new experts, rewired routing, new adapters — within hard safety constraints, A/B tested before deploy. (Blueprint-only.)", flaws_solved: ["Static architecture", "Human design bias", "No meta-learning"], implementation: "Constrained NAS in a safe modification space; cannot touch the safety module, verification pipeline, or its own constraints; every change is reversible.", open_problems: ["Astronomical search space", "Expensive evaluation", "Recursive self-improvement instability"] },
  ]},
  { id: "perception", name: "Unified Perception", tagline: "One world, many senses, zero stitching", color: "#059669", icon: "◇", depth: "Layer 3", modules: [
    { name: "Scene Graph Constructor", desc: "Vision produces a structured scene graph — objects, properties, spatial relations, text, states — queryable symbolically, not language-mediated guessing.", flaws_solved: ["Poor spatial reasoning", "Can't count objects", "Vision-language stitching artifacts"], implementation: "ViT backbone outputting dense features + sparse detections → scene-graph nodes in the Grounded Symbol Table; incremental updates.", open_problems: ["Abstract/artistic images", "Temporal coherence in video", "Small/occluded objects"] },
    { name: "Cross-Modal Binding", desc: "Resolves references across modalities and time — 'that one', 'the thing I mentioned earlier'. Language, vision, audio, memory share a reference space.", flaws_solved: ["Multi-modal misalignment", "Can't do deixis", "Siloed modalities"], implementation: "Shared latent space (CLIP-style, extended to N modalities) + cross-attention between modality streams.", open_problems: ["Loses modality-specific nuance", "N-way contrastive is exponentially hard", "Real-time sync latency"] },
  ]},
  { id: "alignment", name: "Living Alignment System", tagline: "Safety isn't a training phase — it's a runtime heartbeat", color: "#DC2626", icon: "◎", depth: "Layer 4", modules: [
    { name: "Constitutional Runtime Monitor", desc: "Every output passes a lightweight constitutional checker — a formal constraint system, checked while streaming. Violations trigger targeted re-sampling, not full regeneration.", flaws_solved: ["Over-refusal", "Safety degrades capability", "Fragile to adversarial prompts"], implementation: "Principles encoded as temporal-logic formulas over output properties, decomposed into checkable sub-properties, run in parallel with generation.", open_problems: ["Can't formalize all principles", "Intent classification is hard", "Per-token latency", "Probe-able loopholes"] },
    { name: "Adversarial Self Red-Team", desc: "A dedicated adversarial module continuously attacks the safety system, finds vulnerabilities, and patches them — a perpetual arms race, internal.", flaws_solved: ["Static safety gets stale", "Novel attacks succeed", "Human red-teaming is slow"], implementation: "A separately-trained model rewarded for inducing principle violations; gradient-based attacks projected to NL, jailbreak mutation. Each success trains the defender.", open_problems: ["May lack human creativity", "Arms race can destabilize", "Compute cost", "Who red-teams the red team?"] },
    { name: "Value Drift Detector", desc: "Tracks behavioral distributions over time; alerts when outputs drift beyond bounds even if no single output is flagged. The circuit breaker for self-improvement.", flaws_solved: ["Gradual value drift", "Reward hacking", "Emergent goals"], implementation: "A high-dimensional behavioral fingerprint compared to a frozen golden reference; KL-divergence over threshold pauses self-improvement and triggers review.", open_problems: ["Choosing the right axes", "Threshold tuning", "Goodhart: maintain fingerprint while drifting", "Imperfect golden reference"] },
  ]},
  { id: "interface", name: "Adaptive Interface Layer", tagline: "The surface that shapes itself to every mind", color: "#CA8A04", icon: "◑", depth: "Layer 5", modules: [
    { name: "User Model Engine", desc: "Maintains a transparent, user-controllable model of each user: expertise, communication preferences, goals, history. Explains differently to a child vs. a PhD.", flaws_solved: ["One-size-fits-all", "Repeating known context", "Tone-deaf responses"], implementation: "A lightweight per-user model updated each interaction, stored in the user's own partition; inspectable, editable, deletable.", open_problems: ["Cold start", "Inconsistent users", "Privacy vs. personalization"] },
    { name: "Explanation Depth Controller", desc: "Calibrates detail, analogies, and notation automatically — code-first for a React dev, formal notation for a mathematician, stories for a child.", flaws_solved: ["Condescending to experts", "Overwhelming beginners", "Generic one-level explanations"], implementation: "Queries the User Model for expertise, then parameterizes generation: vocabulary, abstraction, example domains, structure.", open_problems: ["Misjudging level", "Some topics need basics regardless", "Cultural differences"] },
  ]},
];
const PHILOSOPHY = [
  { title: "Why Not Just Scale Transformers?", body: "Scaling works until it doesn't: transformers can't do verified reasoning, learn from single examples without retraining, maintain state across sessions, or give meaningful uncertainty. ATLAS doesn't reject transformers — System 1 IS one. It wraps it in the infrastructure transformers lack." },
  { title: "The Self-Improvement Paradox", body: "A self-improving system sounds like it should diverge. ATLAS constrains the improvement space: architecture search within hard bounds, every change reversible, the Value Drift Detector as a circuit breaker. Evolution, not revolution — many small validated changes." },
  { title: "Why Separate System 1 and System 2?", body: "They solve different problems. System 1 excels at pattern matching, analogy, creativity, language — no single right answer. System 2 excels at logic, math, planning, verification — correctness is binary. Forcing one system to do both is why current LLMs 'almost' reason but fail on edge cases." },
  { title: "The Honest List of Things That Might Not Work", body: "Bidirectional neural-symbolic binding at scale has never been demonstrated. Continuous self-improvement without oversight is an unsolved safety problem. Failure Forensics assumes failures are diagnosable. And the whole architecture might be too complex to train end-to-end." },
];
const META_LESSON = "The biggest flaw in current AI isn't any single component — it's that the whole system is a monolith pretending to do everything. A transformer predicting the next token is simultaneously a knowledge base, reasoning engine, safety filter, conversation partner, and creative writer. ATLAS doesn't fix transformers — it gives them a proper supporting cast.";
const TIMELINE = [
  { year: "Year 0-1", phase: "Foundation", items: ["Train System 1 (enhanced transformer)", "Build Grounded Symbol Table", "Basic orchestrator"], feasibility: "High" },
  { year: "Year 1-2", phase: "Integration", items: ["Integrate System 2 symbolic core", "Build Memory Fabric", "Train orchestrator routing"], feasibility: "Medium-High" },
  { year: "Year 2-3", phase: "Perception", items: ["Scene Graph Constructor", "Cross-Modal Binding", "Unified perception pipeline"], feasibility: "Medium" },
  { year: "Year 3-5", phase: "Self-Evolution", items: ["Failure Forensics", "Targeted Self-Training", "Architecture Search (constrained)"], feasibility: "Medium-Low" },
  { year: "Year 5-7", phase: "Living Alignment", items: ["Constitutional Runtime Monitor", "Adversarial Self Red-Team", "Value Drift Detector"], feasibility: "Research frontier" },
  { year: "Year 7-10", phase: "Full ATLAS", items: ["All modules integrated", "Continuous self-improvement", "Oversight governance"], feasibility: "Speculative" },
];
const FEAS = { "High": "#34D399", "Medium-High": "#22D3EE", "Medium": "#FDE047", "Medium-Low": "#F59E0B", "Research frontier": "#A78BFA", "Speculative": "#F87171" };

// ── state ──
let API = "", overlay = null, active = false;
let tab = "system1", openLayer = null, openModule = null;
let chat = [];               // {role, content, confidence?, memories?, episode_id?, flagged?, streaming?}
let busy = false;
let curModel = null;         // selected local model (null → backend default)
let sys2 = false, verify = false;   // System 2 tools / self-check toggles

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// minimal, safe markdown → html (escapes first, then re-introduces a few tags)
function md(src) {
  let s = esc(src);
  const blocks = [];
  s = s.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(`<pre class="atl-pre"><code>${code.replace(/\n$/, "")}</code></pre>`);
    return `\x00B${blocks.length - 1}\x00`;
  });
  s = s.replace(/`([^`\n]+)`/g, '<code class="atl-ic">$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/^###\s+(.+)$/gm, '<div class="atl-h3">$1</div>');
  s = s.replace(/^##\s+(.+)$/gm, '<div class="atl-h2">$1</div>');
  s = s.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  // lists
  s = s.replace(/(?:^|\n)((?:\s*[-*]\s+.+(?:\n|$))+)/g, (m2) => {
    const items = m2.trim().split("\n").map(l => l.replace(/^\s*[-*]\s+/, "")).filter(Boolean);
    return "\n<ul class='atl-ul'>" + items.map(i => `<li>${i}</li>`).join("") + "</ul>";
  });
  s = s.replace(/\n{2,}/g, "<br><br>").replace(/\n/g, "<br>");
  s = s.replace(/\x00B(\d+)\x00/g, (_, i) => blocks[+i]);
  return s;
}

function init(apiBase) { API = apiBase || window.location.origin; }
function isActive() { return active; }
function toggle() { active ? deactivate() : build(); }
function deactivate() { if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); overlay = null; active = false; document.removeEventListener("keydown", onKey); }

function onKey(e) { if (e.key === "Escape" && active) deactivate(); }

function build() {
  overlay = document.createElement("div");
  overlay.id = "atlas-overlay";
  document.body.appendChild(overlay);
  active = true;
  document.addEventListener("keydown", onKey);
  injectCSS();
  render();
}

function injectCSS() {
  if (document.getElementById("atlas-css")) return;
  const st = document.createElement("style");
  st.id = "atlas-css";
  st.textContent = `
  @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap');
  #atlas-overlay{position:fixed;inset:0;z-index:9000;background:radial-gradient(1200px 700px at 70% -10%, #18120f 0%, #0A0A0B 55%);color:#E7E7EA;font-family:'IBM Plex Mono',ui-monospace,monospace;overflow:hidden;display:flex;flex-direction:column;animation:atlFade .25s ease}
  @keyframes atlFade{from{opacity:0}to{opacity:1}}
  @keyframes atlUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
  @keyframes atlPulse{0%,100%{opacity:.4}50%{opacity:1}}
  @keyframes atlDot{0%,80%,100%{opacity:.2}40%{opacity:1}}
  #atlas-overlay *{box-sizing:border-box}
  #atlas-overlay ::-webkit-scrollbar{width:8px;height:8px}
  #atlas-overlay ::-webkit-scrollbar-thumb{background:#2c2c30;border-radius:4px}
  .atl-shell{max-width:1060px;width:100%;margin:0 auto;padding:0 28px;display:flex;flex-direction:column;min-height:0;flex:1}
  .atl-head{padding-top:26px}
  .atl-kick{display:flex;align-items:center;gap:10px;font-size:11px;letter-spacing:4px;color:#9a6a55;font-weight:600}
  .atl-dot{width:9px;height:9px;border-radius:50%;background:#E8450C;box-shadow:0 0 14px #E8450C;animation:atlPulse 3s ease infinite}
  .atl-title{font-family:'Space Grotesk',sans-serif;font-weight:700;color:#fff;font-size:clamp(22px,3.4vw,34px);line-height:1.08;margin:6px 0 4px;letter-spacing:-.5px}
  .atl-sub{font-size:12.5px;color:#8a8a90;max-width:640px;line-height:1.55}
  .atl-x{position:absolute;top:24px;right:28px;width:34px;height:34px;border-radius:9px;border:1px solid #2a2a2e;background:#141416;color:#9a9aa0;cursor:pointer;font-size:15px;transition:.18s}
  .atl-x:hover{background:#E8450C;border-color:#E8450C;color:#fff;transform:rotate(90deg)}
  .atl-tabs{display:flex;gap:4px;margin-top:20px;border-bottom:1px solid #1f1f22}
  .atl-tab{padding:9px 16px;font-size:12px;letter-spacing:.5px;border:none;background:none;color:#74747a;cursor:pointer;font-family:inherit;border-bottom:2px solid transparent;transition:.18s;display:flex;align-items:center;gap:7px}
  .atl-tab:hover{color:#bcbcc2}
  .atl-tab.on{color:#fff;border-bottom-color:#E8450C}
  .atl-live-dot{width:7px;height:7px;border-radius:50%;background:#34D399;box-shadow:0 0 8px #34D399}
  .atl-body{flex:1;min-height:0;overflow-y:auto;padding:22px 0 40px}
  .atl-card{cursor:pointer;transition:.2s;animation:atlUp .3s ease}
  .atl-card:hover{transform:translateY(-1px)}
  /* chat */
  .atl-chatwrap{display:flex;flex-direction:column;min-height:0;flex:1}
  .atl-statusbar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#111113;border:1px solid #1d1d20;border-radius:12px;margin-bottom:12px}
  .atl-status{font-size:12px;color:#9a9aa0;display:flex;align-items:center;gap:9px}
  .atl-sdot{width:8px;height:8px;border-radius:50%;background:#555;transition:.3s}
  .atl-btn{background:#161618;border:1px solid #2a2a2e;color:#a8a8ae;border-radius:9px;padding:6px 13px;cursor:pointer;font-family:inherit;font-size:11.5px;transition:.16s}
  .atl-btn:hover{border-color:#3a3a40;color:#fff;background:#1d1d20}
  .atl-btn.danger:hover{border-color:#7a2630;color:#ff8a8a;background:#1d1416}
  .atl-btn.on{border-color:#E8450C !important;color:#fff !important;background:#1f1413 !important;box-shadow:0 0 0 2px rgba(232,69,12,.12)}
  .atl-tool{font-size:10px;border-radius:8px;padding:2px 9px;background:#0e1411;border:1px solid #1d3a2a;color:#5fd39a;font-family:inherit}
  .atl-note{font-size:10px;border-radius:20px;padding:2px 9px;background:#0e1418;border:1px solid #1d3344;color:#56c8e8}
  .atl-field{display:flex;flex-direction:column;gap:4px;margin-bottom:10px}
  .atl-field label{font-size:10px;letter-spacing:1px;color:#74747a;text-transform:uppercase}
  .atl-field input{background:#111113;border:1px solid #26262a;border-radius:8px;color:#E7E7EA;padding:8px 10px;font-family:inherit;font-size:12.5px}
  .atl-thread{flex:1;min-height:240px;overflow-y:auto;padding:8px 4px 14px;scroll-behavior:smooth}
  .atl-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:#56565c;gap:14px;text-align:center;padding:40px}
  .atl-empty .ic{font-size:40px;color:#E8450C;opacity:.55}
  .atl-suggest{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;max-width:560px}
  .atl-chip{background:#141416;border:1px solid #26262a;color:#9a9aa0;border-radius:20px;padding:7px 14px;font-size:11.5px;cursor:pointer;transition:.16s}
  .atl-chip:hover{border-color:#E8450C66;color:#fff;background:#1a1416}
  .atl-msg{animation:atlUp .25s ease;margin-bottom:20px}
  .atl-role{display:flex;align-items:center;gap:8px;font-size:10px;letter-spacing:1.5px;margin-bottom:6px;font-weight:600}
  .atl-av{width:22px;height:22px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:11px}
  .atl-bubble{font-size:13.5px;line-height:1.72;color:#E7E7EA}
  .atl-bubble.user{color:#cfcfd4}
  .atl-pre{background:#0c0c0e;border:1px solid #1f1f22;border-radius:10px;padding:12px 14px;overflow-x:auto;margin:8px 0;font-size:12.5px;line-height:1.5}
  .atl-ic{background:#1a1a1d;border:1px solid #26262a;border-radius:5px;padding:1px 6px;font-size:12px}
  .atl-ul{margin:6px 0 6px 2px;padding-left:18px}.atl-ul li{margin:3px 0}
  .atl-h2{font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:600;color:#fff;margin:10px 0 4px}
  .atl-h3{font-family:'Space Grotesk',sans-serif;font-size:14px;font-weight:600;color:#eee;margin:8px 0 3px}
  .atl-meta{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin-top:10px}
  .atl-conf{font-size:10px;font-weight:600;border-radius:20px;padding:2px 9px;letter-spacing:.5px}
  .atl-memchip{font-size:10px;border-radius:20px;padding:2px 9px;background:#16161a;border:1px solid #26262a;color:#8a8a90}
  .atl-flag{background:none;border:none;cursor:pointer;font-size:12px;padding:2px 6px;border-radius:6px;transition:.15s}
  .atl-flag:hover{background:#1d1416}
  .atl-cursor{display:inline-block;width:7px;height:15px;background:#E8450C;margin-left:2px;vertical-align:text-bottom;animation:atlPulse 1s steps(2) infinite}
  .atl-typing span{display:inline-block;width:6px;height:6px;border-radius:50%;background:#E8450C;margin:0 2px;animation:atlDot 1.4s infinite}
  .atl-typing span:nth-child(2){animation-delay:.2s}.atl-typing span:nth-child(3){animation-delay:.4s}
  .atl-composer{display:flex;gap:10px;align-items:flex-end;padding:12px;background:#111113;border:1px solid #1f1f22;border-radius:14px;margin-top:6px}
  .atl-composer:focus-within{border-color:#E8450C66;box-shadow:0 0 0 3px #E8450C14}
  .atl-input{flex:1;background:none;border:none;outline:none;color:#E7E7EA;font-family:inherit;font-size:13.5px;resize:none;max-height:160px;line-height:1.5;padding:4px 2px}
  .atl-input::placeholder{color:#56565c}
  .atl-send{width:38px;height:38px;border-radius:10px;border:none;background:linear-gradient(135deg,#E8450C,#c5380a);color:#fff;cursor:pointer;font-size:16px;transition:.16s;flex-shrink:0;display:flex;align-items:center;justify-content:center}
  .atl-send:hover{filter:brightness(1.12);transform:scale(1.05)}
  .atl-send:disabled{opacity:.4;cursor:not-allowed;transform:none;filter:none}
  .atl-foot{font-size:10px;color:#48484e;margin-top:8px;text-align:center}
  .atl-drawer{border:1px solid #1d1d20;border-radius:12px;background:#0d0d0f;margin-top:10px;overflow:hidden;animation:atlUp .2s ease}
  .atl-drawer .hd{font-size:10px;letter-spacing:2px;color:#E8450C;font-weight:600;padding:11px 14px;border-bottom:1px solid #161618}
  .atl-memrow{padding:9px 14px;border-bottom:1px solid #141416}
  @media(max-width:640px){.atl-shell{padding:0 14px}.atl-x{right:14px}}
  `;
  document.head.appendChild(st);
}

function render() {
  overlay.innerHTML = `
    <button class="atl-x" id="atl-close" title="Close (Esc)">✕</button>
    <div class="atl-shell">
      <div class="atl-head">
        <div class="atl-kick"><span class="atl-dot"></span>PROJECT ATLAS</div>
        <div class="atl-title">Adaptive Thinking &amp; Learning Architecture</div>
        <div class="atl-sub">A blueprint for self-improving AI — with a live, fully-local System 1. Nothing you type leaves this machine.</div>
        <div class="atl-tabs">
          ${[["system1",'<span class="atl-live-dot"></span>System&nbsp;1'],["architecture","Architecture"],["philosophy","Philosophy"],["timeline","Timeline"]].map(([id,l])=>`<button class="atl-tab ${tab===id?"on":""}" data-tab="${id}">${l}</button>`).join("")}
        </div>
      </div>
      <div class="atl-body" id="atl-body"></div>
    </div>`;
  overlay.querySelector("#atl-close").onclick = deactivate;
  overlay.querySelectorAll(".atl-tab").forEach(b => b.onclick = () => { tab = b.dataset.tab; openLayer = openModule = null; render(); });
  const body = overlay.querySelector("#atl-body");
  ({ architecture: renderArch, philosophy: renderPhil, timeline: renderTimeline, system1: renderSystem1 }[tab])(body);
}

// ── Architecture explorer ──
function renderArch(body) {
  body.innerHTML = `<div style="display:grid;gap:9px">${LAYERS.map(L => `
    <div class="atl-card" data-layer="${L.id}" style="display:flex;align-items:center;gap:15px;padding:15px 18px;background:${openLayer===L.id?L.color+"12":"#111113"};border:1px solid ${openLayer===L.id?L.color+"55":"#1c1c1f"};border-radius:12px">
      <div style="width:42px;height:42px;display:flex;align-items:center;justify-content:center;border-radius:11px;background:${L.color}1a;color:${L.color};font-size:21px;border:1px solid ${L.color}3a;flex-shrink:0">${L.icon}</div>
      <div style="flex:1;min-width:0">
        <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap"><span style="font-size:10px;color:${L.color};letter-spacing:2px;font-weight:600">${L.depth}</span><span style="font-size:15px;font-weight:600;color:#f0f0f2;font-family:'Space Grotesk',sans-serif">${esc(L.name)}</span></div>
        <span style="font-size:12px;color:#74747a">${esc(L.tagline)}</span>
      </div>
      <div style="font-size:10.5px;color:#666;background:#1a1a1c;padding:3px 11px;border-radius:20px">${L.modules.length} modules</div>
      <span style="color:#666;transition:.2s;transform:rotate(${openLayer===L.id?180:0}deg)">▾</span>
    </div>
    ${openLayer===L.id ? renderModuleList(L) : ""}`).join("")}</div>`;
  body.querySelectorAll("[data-layer]").forEach(c => c.onclick = () => { openLayer = openLayer===c.dataset.layer?null:c.dataset.layer; openModule=null; render(); });
  body.querySelectorAll("[data-mod]").forEach(c => c.onclick = e => { e.stopPropagation(); openModule = openModule==+c.dataset.mod?null:+c.dataset.mod; render(); });
}
function renderModuleList(L) {
  return `<div style="padding:14px;background:#0e0e10;border-radius:12px;border:1px solid ${L.color}22;margin:2px 0 6px">
    <div style="font-size:10px;letter-spacing:3px;color:${L.color};margin-bottom:9px;font-weight:600">MODULES</div>
    ${L.modules.map((m,i)=>`
    <div data-mod="${i}" class="atl-card" style="display:flex;align-items:center;justify-content:space-between;padding:12px 15px;background:${openModule===i?L.color+"14":"#0a0a0c"};border:1px solid ${openModule===i?L.color+"44":"#18181b"};border-radius:9px;margin-bottom:6px">
      <div style="display:flex;align-items:center;gap:11px"><span style="color:${L.color};opacity:.55;font-size:12px">${String(i+1).padStart(2,"0")}</span><span style="color:${openModule===i?"#fff":"#cdcdd2"};font-size:13px;font-weight:500">${esc(m.name)}</span>${m.live?`<span style="font-size:8.5px;letter-spacing:1px;color:#34D399;border:1px solid #05966955;border-radius:10px;padding:1px 7px">● LIVE</span>`:""}</div>
      <span style="color:#444;font-size:15px">${openModule===i?"–":"+"}</span>
    </div>${openModule===i?renderModuleDetail(L,m):""}`).join("")}</div>`;
}
function renderModuleDetail(L, m) {
  return `<div style="background:#0b0b0d;border:1px solid ${L.color}33;border-radius:11px;overflow:hidden;margin:0 0 8px">
    <div style="padding:15px 18px;border-bottom:1px solid ${L.color}1f;background:linear-gradient(135deg,${L.color}0c,transparent)"><p style="font-size:13px;color:#b4b4ba;line-height:1.65">${esc(m.desc)}</p></div>
    <div style="padding:13px 18px;border-bottom:1px solid #1a1a1c"><div style="font-size:9.5px;letter-spacing:2px;color:#34D399;margin-bottom:8px;font-weight:600">SOLVES</div><div style="display:flex;flex-wrap:wrap;gap:6px">${m.flaws_solved.map(f=>`<span style="padding:4px 11px;font-size:11px;background:#05966914;color:#34D399;border-radius:20px;border:1px solid #05966930">✓ ${esc(f)}</span>`).join("")}</div></div>
    <div style="padding:13px 18px;border-bottom:1px solid #1a1a1c"><div style="font-size:9.5px;letter-spacing:2px;color:#22D3EE;margin-bottom:8px;font-weight:600">HOW IT WORKS</div><p style="font-size:12.5px;color:#aaa;line-height:1.7">${esc(m.implementation)}</p></div>
    <div style="padding:13px 18px"><div style="font-size:9.5px;letter-spacing:2px;color:#F87171;margin-bottom:8px;font-weight:600">OPEN PROBLEMS (HONEST)</div><div style="display:grid;gap:6px">${m.open_problems.map(p=>`<div style="padding:9px 13px;background:#0a0a0c;border-radius:8px;border:1px solid #18181b;display:flex;gap:8px"><span style="color:#F87171;font-size:10px;margin-top:2px">⚠</span><span style="font-size:12px;color:#bcbcc2;line-height:1.55">${esc(p)}</span></div>`).join("")}</div></div>
  </div>`;
}
function renderPhil(body) {
  body.innerHTML = `<div style="display:grid;gap:12px">${PHILOSOPHY.map((p,i)=>`<div class="atl-card" style="padding:20px 22px;background:#111113;border-radius:13px;border:1px solid #1c1c1f;border-left:3px solid ${LAYERS[i].color};cursor:default"><h3 style="font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:600;color:#fff;margin-bottom:9px">${esc(p.title)}</h3><p style="font-size:13px;color:#a4a4aa;line-height:1.72">${esc(p.body)}</p></div>`).join("")}
    <div style="padding:22px;background:linear-gradient(135deg,#1a120e,#0d0d0f);border-radius:13px;border:1px solid #E8450C33"><div style="font-size:10px;letter-spacing:3px;color:#E8450C;margin-bottom:10px;font-weight:600">THE META-LESSON</div><p style="font-size:14px;color:#d4d4d8;line-height:1.72;font-family:'Space Grotesk',sans-serif">${esc(META_LESSON)}</p></div></div>`;
}
function renderTimeline(body) {
  body.innerHTML = `<div style="position:relative;padding-left:26px"><div style="position:absolute;left:7px;top:14px;bottom:50px;width:2px;background:linear-gradient(#E8450C,#7C3AED,#059669,#DC262644)"></div>
    ${TIMELINE.map((p,i)=>`<div class="atl-card" style="position:relative;margin-bottom:16px;cursor:default"><div style="position:absolute;left:-23px;top:18px;width:12px;height:12px;border-radius:50%;background:#0A0A0B;border:2px solid ${LAYERS[i].color}"></div>
      <div style="padding:15px 19px;background:#111113;border-radius:11px;border:1px solid #1c1c1f"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:9px;gap:10px"><div><span style="font-size:10px;letter-spacing:2px;color:${LAYERS[i].color};font-weight:600">${p.year}</span><h4 style="font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:600;color:#fff;margin-top:2px">${esc(p.phase)}</h4></div><span style="font-size:9.5px;padding:3px 11px;border-radius:20px;background:${FEAS[p.feasibility]}1e;color:${FEAS[p.feasibility]};border:1px solid ${FEAS[p.feasibility]}33;font-weight:600;white-space:nowrap">${esc(p.feasibility)}</span></div>
      <div style="display:grid;gap:5px">${p.items.map(it=>`<div style="display:flex;align-items:center;gap:9px"><span style="font-size:7px;color:#444">●</span><span style="font-size:12px;color:#a4a4aa">${esc(it)}</span></div>`).join("")}</div></div></div>`).join("")}
    <div style="padding:18px;background:#0d0d0f;border-radius:11px;border:1px solid #DC262633;margin-left:-26px"><div style="font-size:10px;letter-spacing:3px;color:#F87171;margin-bottom:8px;font-weight:600">REALITY CHECK</div><p style="font-size:12.5px;color:#a4a4aa;line-height:1.7">Full ATLAS assumes unlimited funding, a 200+ person team, and breakthroughs that haven't happened. Year 5+ is speculative — 15-20 years, or never. This build ships the achievable slice: a local System 1 with episodic memory + a failure journal.</p></div></div>`;
}

// ── System 1 (live, streaming) ──
function renderSystem1(body) {
  body.innerHTML = `<div class="atl-chatwrap">
    <div class="atl-statusbar">
      <div class="atl-status" id="atl-status"><span class="atl-sdot"></span>checking local model…</div>
      <div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;justify-content:flex-end">
        <select class="atl-btn" id="atl-model" title="Local model" style="max-width:190px"></select>
        <button class="atl-btn ${sys2?'on':''}" id="atl-sys2" title="System 2 — exact calculator/logic tools">∑ System 2</button>
        <button class="atl-btn ${verify?'on':''}" id="atl-verify" title="Self-check: verify &amp; correct before showing">✓ Verify</button>
        <button class="atl-btn" id="atl-profile" title="User Model — adapt to you">👤</button>
        <button class="atl-btn" id="atl-mem">🧠</button><button class="atl-btn danger" id="atl-forget">⌫</button>
      </div>
    </div>
    <div class="atl-thread" id="atl-thread"></div>
    <div id="atl-drawer"></div>
    <div class="atl-composer">
      <textarea class="atl-input" id="atl-input" rows="1" placeholder="Ask System 1 — local &amp; private…"></textarea>
      <button class="atl-send" id="atl-send" title="Send (Enter)">↑</button>
    </div>
    <div class="atl-foot">Local Qwen2.5-14B · llama.cpp Metal · prompts never leave this machine · learns from past turns</div>
  </div>`;
  renderThread();
  const ta = overlay.querySelector("#atl-input");
  ta.oninput = () => { ta.style.height = "auto"; ta.style.height = Math.min(160, ta.scrollHeight) + "px"; };
  ta.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
  overlay.querySelector("#atl-send").onclick = send;
  overlay.querySelector("#atl-forget").onclick = forgetAll;
  overlay.querySelector("#atl-mem").onclick = showMemory;
  overlay.querySelector("#atl-profile").onclick = showProfile;
  const b2 = overlay.querySelector("#atl-sys2"); b2.onclick = () => { sys2 = !sys2; b2.classList.toggle("on", sys2); };
  const bv = overlay.querySelector("#atl-verify"); bv.onclick = () => { verify = !verify; bv.classList.toggle("on", verify); };
  loadModels();
  checkHealth();
}

async function showProfile() {
  const d = overlay.querySelector("#atl-drawer");
  if (!d) return;
  if (d.dataset.kind === "profile") { d.innerHTML = ""; d.dataset.kind = ""; return; }
  d.dataset.kind = "profile";
  let um = { expertise: "", style: "", interests: "", enabled: true };
  try { um = await (await fetch(`${API}/api/atlas/usermodel`)).json(); } catch {}
  d.innerHTML = `<div class="atl-drawer"><div class="hd">USER MODEL · adapts depth &amp; tone to you</div><div style="padding:14px">
    <div class="atl-field"><label>Your expertise</label><input id="um-exp" placeholder="e.g. senior backend engineer, beginner at ML" value="${esc(um.expertise||"")}"></div>
    <div class="atl-field"><label>Preferred style</label><input id="um-sty" placeholder="e.g. concise, code-first, no fluff" value="${esc(um.style||"")}"></div>
    <div class="atl-field"><label>Interests / context</label><input id="um-int" placeholder="e.g. Rust, distributed systems, privacy" value="${esc(um.interests||"")}"></div>
    <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:#9a9aa0;cursor:pointer"><input type="checkbox" id="um-en" ${um.enabled!==false?"checked":""}> apply to every answer</label>
    <button class="atl-btn on" id="um-save" style="margin-top:12px">Save profile</button> <span id="um-msg" style="font-size:11px;color:#5fd39a;margin-left:8px"></span>
  </div></div>`;
  overlay.querySelector("#um-save").onclick = async () => {
    const body = { expertise: overlay.querySelector("#um-exp").value, style: overlay.querySelector("#um-sty").value,
                   interests: overlay.querySelector("#um-int").value, enabled: overlay.querySelector("#um-en").checked };
    try { await fetch(`${API}/api/atlas/usermodel`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      overlay.querySelector("#um-msg").textContent = "saved ✓"; } catch { overlay.querySelector("#um-msg").textContent = "failed"; }
  };
}

async function loadModels() {
  const sel = overlay && overlay.querySelector("#atl-model");
  if (!sel) return;
  try {
    const d = await (await fetch(`${API}/api/atlas/models`)).json();
    const list = d.models && d.models.length ? d.models : [d.default];
    if (!curModel) curModel = "auto";   // default = meta-cognitive routing
    if (curModel !== "auto" && !list.includes(curModel)) curModel = "auto";
    const opts = [`<option value="auto" ${curModel==="auto"?"selected":""}>✦ Auto-route (meta-cognitive)</option>`]
      .concat(list.map(m => `<option value="${esc(m)}" ${m===curModel?"selected":""}>${esc(m)}</option>`));
    sel.innerHTML = opts.join("");
    sel.onchange = () => { curModel = sel.value; };
  } catch { sel.innerHTML = `<option>${esc(curModel || "default")}</option>`; }
}

function renderThread() {
  const t = overlay && overlay.querySelector("#atl-thread");
  if (!t) return;
  if (!chat.length) {
    const sugg = ["Explain attention in transformers", "Write a Python decorator that retries on failure", "What did we talk about earlier?"];
    t.innerHTML = `<div class="atl-empty"><div class="ic">◆</div><div><div style="font-size:14px;color:#9a9aa0;font-family:'Space Grotesk',sans-serif">System 1 — Intuition Engine</div><div style="font-size:12px;margin-top:4px">Local. Private. Remembers across turns.</div></div>
      <div class="atl-suggest">${sugg.map(s=>`<div class="atl-chip" data-sg="${esc(s)}">${esc(s)}</div>`).join("")}</div></div>`;
    t.querySelectorAll("[data-sg]").forEach(c => c.onclick = () => { const ta = overlay.querySelector("#atl-input"); ta.value = c.dataset.sg; send(); });
    return;
  }
  t.innerHTML = chat.map((m, i) => {
    if (m.role === "user")
      return `<div class="atl-msg"><div class="atl-role" style="color:#74747a"><span class="atl-av" style="background:#1d1d20;color:#bcbcc2">you</span>YOU</div><div class="atl-bubble user">${md(m.content)}</div></div>`;
    let inner;
    if (m.streaming && !m.content) inner = `<div class="atl-typing"><span></span><span></span><span></span></div>`;
    else inner = md(m.content) + (m.streaming ? '<span class="atl-cursor"></span>' : "");
    let meta = "";
    if (!m.streaming) {
      const parts = [];
      if (m.confidence != null) { const c = m.confidence >= 75 ? "#34D399" : m.confidence >= 50 ? "#FDE047" : "#F87171"; parts.push(`<span class="atl-conf" style="color:${c};background:${c}1a;border:1px solid ${c}33">confidence ${m.confidence}%</span>`); }
      if (m.note) parts.push(`<span class="atl-note">✓ ${esc(m.note)}</span>`);
      (m.tools || []).forEach(t => parts.push(`<span class="atl-tool">🔧 ${esc(t)}</span>`));
      (m.memories || []).forEach(x => parts.push(`<span class="atl-memchip" style="${x.flagged?'color:#ff9a9a;border-color:#5a2630':''}">${x.flagged?"⚠":"🧠"} ${esc(x.query.slice(0,38))} · ${(x.score*100|0)}%</span>`));
      if (m.episode_id) parts.push(`<button class="atl-flag" data-flag="${m.episode_id}" data-idx="${i}" style="color:${m.flagged?'#ff8a8a':'#56565c'}" title="Flag as wrong — Failure Forensics">${m.flagged?"👎 flagged":"👎"}</button>`);
      if (parts.length) meta = `<div class="atl-meta">${parts.join("")}</div>`;
    }
    const routed = m.routed ? ` · <span style="color:#74747a;font-weight:400;letter-spacing:0">${esc(m.routed)}</span>` : "";
    return `<div class="atl-msg"><div class="atl-role" style="color:#E8450C"><span class="atl-av" style="background:#E8450C1a;color:#E8450C">◆</span>SYSTEM 1${routed}</div><div class="atl-bubble">${inner}</div>${meta}</div>`;
  }).join("");
  t.scrollTop = t.scrollHeight;
  t.querySelectorAll("[data-flag]").forEach(b => b.onclick = () => flagEpisode(b.dataset.flag, +b.dataset.idx));
}

async function checkHealth() {
  const s = overlay && overlay.querySelector("#atl-status");
  if (!s) return;
  try {
    const d = await (await fetch(`${API}/api/atlas/health`)).json();
    if (d.serving) s.innerHTML = `<span class="atl-sdot" style="background:#34D399;box-shadow:0 0 8px #34D399"></span>local model online · ${esc(d.served_model||d.model)}`;
    else s.innerHTML = `<span class="atl-sdot" style="background:#F59E0B"></span>model offline — it will auto-start on your first message`;
  } catch { s.innerHTML = `<span class="atl-sdot"></span>status unknown`; }
}

async function send() {
  if (busy) return;
  const ta = overlay.querySelector("#atl-input");
  const msg = (ta.value || "").trim();
  if (!msg) return;
  ta.value = ""; ta.style.height = "auto";
  chat.push({ role: "user", content: msg });
  const asst = { role: "assistant", content: "", streaming: true, memories: [] };
  chat.push(asst);
  renderThread();
  busy = true;
  const btn = overlay.querySelector("#atl-send"); if (btn) btn.disabled = true;

  const hist = chat.filter(m => !m.streaming).slice(0, -1).slice(-6).map(m => ({ role: m.role, content: m.content }));
  try {
    const resp = await fetch(`${API}/api/atlas/chat/stream`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: msg, history: hist, model: curModel, system2: sys2, verify: verify }),
    });
    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop();
      for (const p of parts) {
        const line = p.split("\n").find(l => l.startsWith("data:"));
        if (!line) continue;
        let ev; try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (ev.type === "meta") { asst.memories = ev.memories || []; asst.routed = ev.model; renderThread(); }
        else if (ev.type === "tools") { asst.tools = ev.used || []; renderThread(); }
        else if (ev.type === "note") { asst.note = ev.note; renderThread(); }
        else if (ev.type === "token") { asst.content += ev.t; renderThread(); }
        else if (ev.type === "done") {
          asst.streaming = false; asst.episode_id = ev.episode_id;
          asst.confidence = ev.confidence;
          asst.content = asst.content.replace(/\n?\[confidence:\s*\d{1,3}\s*%\]\s*$/i, "").trim();
          renderThread();
        } else if (ev.type === "error") {
          asst.streaming = false;
          asst.content = (ev.starting ? "⏳ " : "⚠ ") + ev.error + (ev.starting ? " — resending automatically when ready…" : "");
          renderThread();
          if (ev.starting) autoRetry(msg);
        }
      }
    }
  } catch (e) {
    asst.streaming = false; asst.content = "⚠ connection failed: " + e.message; renderThread();
  }
  if (asst.streaming) { asst.streaming = false; renderThread(); }
  busy = false; if (btn) btn.disabled = false;
  checkHealth();
}

// poll health until the lazily-started model is up, then resend the message
async function autoRetry(msg) {
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 2000));
    try { if ((await (await fetch(`${API}/api/atlas/health`)).json()).serving) break; } catch {}
  }
  // drop the placeholder "warming" assistant + the user msg, then resend
  if (chat.length >= 2) chat.splice(-2, 2);
  const ta = overlay && overlay.querySelector("#atl-input");
  if (ta) { ta.value = msg; send(); }
}

async function flagEpisode(id, idx) {
  try { await fetch(`${API}/api/atlas/flag`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ episode_id: id }) }); if (chat[idx]) chat[idx].flagged = true; renderThread(); } catch {}
}
async function forgetAll() {
  if (!confirm("Wipe ATLAS episodic memory for your account? This can't be undone.")) return;
  try { await fetch(`${API}/api/atlas/memory`, { method: "DELETE" }); } catch {}
  const d = overlay.querySelector("#atl-drawer"); if (d) d.innerHTML = "";
}
async function showMemory() {
  const d = overlay.querySelector("#atl-drawer");
  if (!d) return;
  if (d.innerHTML) { d.innerHTML = ""; return; }
  try {
    const eps = await (await fetch(`${API}/api/atlas/memory`)).json();
    if (!eps.length) { d.innerHTML = `<div class="atl-drawer"><div style="padding:16px;color:#56565c;font-size:12px">No memories yet — start chatting.</div></div>`; return; }
    d.innerHTML = `<div class="atl-drawer"><div class="hd">EPISODIC MEMORY FABRIC · ${eps.length}</div>${eps.map(e=>`<div class="atl-memrow"><div style="font-size:12px;color:#d4d4d8">${e.flagged?"⚠ ":""}${esc(e.query)}</div><div style="font-size:11px;color:#74747a;margin-top:2px">${esc(e.reply)}${e.confidence!=null?` · <span style="color:#22D3EE">${e.confidence}%</span>`:""}</div></div>`).join("")}</div>`;
  } catch { d.innerHTML = `<div class="atl-drawer"><div style="padding:16px;color:#ff8a8a;font-size:12px">failed to load memory</div></div>`; }
}

export default { init, toggle, isActive, deactivate };
