// Design — Atlas UI artifact generator (Phase 1).
// Describe a UI, a LOCAL model generates a self-contained HTML document, and it
// renders live in a sandboxed iframe. Follow-up prompts iterate on the current
// doc. Mirrors the research panel idiom: a JS-built .modal-content overlay,
// ESC/click-outside to close. Inherits theme styling (incl. Liquid Glass).
// ES6 module.
import * as DesignCanvas from './designCanvas.js';

let _open = false;
let _onKeydown = null;
let _currentHtml = '';     // latest generated document (drives iterate + download + preview)
let _currentLibId = null;  // set when the current doc came from / was saved to the library
let _lastPrompt = '';      // last prompt, used as default name on Save
let _busy = false;

function _esc(s) {
  return String(s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function openDesignPanel() {
  if (_open) return;
  _open = true;

  const overlay = document.createElement('div');
  overlay.id = 'design-overlay';
  overlay.className = 'modal design-overlay';

  const pane = document.createElement('div');
  pane.id = 'design-pane';
  pane.className = 'modal-content doclib-modal-content design-pane';
  pane.style.cssText = (window.innerWidth <= 768)
    ? 'width:100vw;max-width:100vw;height:92dvh;max-height:92dvh;border-radius:14px 14px 0 0;background:var(--bg);display:flex;flex-direction:column;'
    : 'width:min(940px,94vw);height:85vh;max-height:85vh;background:var(--bg);display:flex;flex-direction:column;';
  pane.innerHTML = _buildHTML();

  overlay.appendChild(pane);
  document.body.appendChild(overlay);

  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDesignPanel(); });
  _onKeydown = (e) => { if (e.key === 'Escape' && _open) { e.preventDefault(); closeDesignPanel(); } };
  document.addEventListener('keydown', _onKeydown);

  _wire(pane);
  const railBtn = document.getElementById('rail-design');
  if (railBtn) railBtn.classList.add('active');

  setTimeout(() => pane.querySelector('#design-prompt')?.focus(), 50);
}

function closeDesignPanel() {
  if (!_open) return;
  _open = false;
  if (_onKeydown) { document.removeEventListener('keydown', _onKeydown); _onKeydown = null; }
  document.getElementById('rail-design')?.classList.remove('active');
  document.getElementById('design-overlay')?.remove();
}

function _buildHTML() {
  return `
    <style>
      .dl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(238px,1fr));gap:16px;}
      .dl-card{display:flex;flex-direction:column;border:1px solid var(--border);border-radius:14px;overflow:hidden;background:var(--bg);
        box-shadow:0 6px 18px rgba(0,0,0,.28);opacity:0;transform:translateY(8px);
        animation:dl-in .42s cubic-bezier(.22,1,.36,1) forwards;
        transition:transform .25s cubic-bezier(.22,1,.36,1), box-shadow .25s ease;}
      .dl-card:hover{transform:translateY(-3px);box-shadow:0 12px 32px rgba(0,0,0,.45);}
      .dl-thumb{position:relative;width:100%;aspect-ratio:16/10;overflow:hidden;background:#fff;border-bottom:1px solid var(--border);}
      .dl-thumb iframe{position:absolute;top:0;left:0;width:1000px;height:625px;border:0;transform-origin:top left;pointer-events:none;background:#fff;}
      .dl-skel{position:absolute;inset:0;background:linear-gradient(110deg,#17141c 28%,#241f30 50%,#17141c 72%);background-size:200% 100%;animation:dl-shimmer 1.15s linear infinite;}
      .dl-body{display:flex;flex-direction:column;gap:3px;padding:11px 13px 13px;}
      .dl-name{font-weight:600;font-size:13.5px;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .dl-meta{font-size:11px;color:var(--color-muted,#8a8696);font-family:var(--font-family,monospace);font-variant-numeric:tabular-nums;}
      .dl-actions{display:flex;gap:6px;margin-top:10px;}
      .dl-actions .btn{padding:5px 12px;border-radius:8px;font-size:12px;}
      .dl-actions .dl-open{flex:1;}
      .dl-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:260px;text-align:center;color:var(--color-muted,#8a8696);font-size:13px;}
      .dl-empty svg{opacity:.35;}
      @keyframes dl-in{to{opacity:1;transform:none;}}
      @keyframes dl-shimmer{to{background-position:-200% 0;}}
      @media (prefers-reduced-motion:reduce){.dl-card{animation:none;opacity:1;transform:none;}.dl-card:hover{transform:none;}.dl-skel{animation:none;}}
    </style>
    <div class="modal-header design-pane-header" style="display:flex;align-items:center;gap:8px;padding:12px 16px;cursor:default;">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
      <span style="font-weight:600;flex:1;">Design</span>
      <span id="design-model-tag" style="font-size:11px;opacity:.6;font-family:var(--font-family,monospace);"></span>
      <button id="design-close" title="Close" aria-label="Close" style="background:none;border:none;color:inherit;font-size:20px;line-height:1;cursor:pointer;padding:2px 6px;">&times;</button>
    </div>
    <div style="display:flex;gap:6px;padding:0 16px 8px;">
      <button class="design-mode btn primary" data-mode="ui" style="padding:5px 14px;border-radius:8px;font-size:12px;">UI code</button>
      <button class="design-mode btn" data-mode="image" style="padding:5px 14px;border-radius:8px;font-size:12px;">Image</button>
    </div>
    <div style="display:flex;gap:8px;padding:0 16px 12px;align-items:flex-end;">
      <textarea id="design-prompt" rows="2" placeholder="Describe the UI — e.g. 'a pricing page with three glassy cards and a dark hero'"
        style="flex:1;resize:vertical;min-height:48px;padding:10px 12px;border-radius:10px;background:var(--input-bg,var(--panel));color:var(--fg);border:1px solid var(--border);font-family:inherit;font-size:14px;"></textarea>
      <button id="design-generate" class="btn primary"
        style="white-space:nowrap;padding:10px 18px;border-radius:10px;">Generate</button>
    </div>
    <div id="design-status" role="status" aria-live="polite" style="padding:0 16px 8px;font-size:12px;min-height:16px;opacity:.8;"></div>
    <div style="display:flex;gap:6px;padding:0 16px 8px;flex-wrap:wrap;">
      <button class="design-tab btn" data-view="preview" aria-pressed="true" style="padding:5px 14px;border-radius:8px;">Preview</button>
      <button class="design-tab btn" data-view="code" aria-pressed="false" style="padding:5px 14px;border-radius:8px;">Code</button>
      <button class="design-tab btn" data-view="library" aria-pressed="false" style="padding:5px 14px;border-radius:8px;">Library</button>
      <button class="design-tab btn" data-view="canvas" aria-pressed="false" style="padding:5px 14px;border-radius:8px;">Canvas</button>
      <span style="flex:1;"></span>
      <button id="design-save" class="btn" disabled style="padding:5px 14px;border-radius:8px;">Save</button>
      <button id="design-download" class="btn" disabled style="padding:5px 14px;border-radius:8px;">Download</button>
    </div>
    <div style="flex:1;min-height:0;margin:0 16px 16px;border:1px solid var(--border);border-radius:12px;overflow:hidden;background:#fff;">
      <iframe id="design-frame" title="Generated UI preview" sandbox="allow-scripts allow-modals"
        style="width:100%;height:100%;border:none;display:block;background:#fff;"></iframe>
      <pre id="design-code" style="display:none;margin:0;width:100%;height:100%;overflow:auto;padding:14px;font-family:var(--font-family,monospace);font-size:12.5px;white-space:pre-wrap;word-break:break-word;color:var(--fg);background:var(--panel);"></pre>
      <img id="design-image" alt="Generated image" style="display:none;width:100%;height:100%;object-fit:contain;background:#0a0a0f;">
      <div id="design-library" style="display:none;width:100%;height:100%;overflow:auto;padding:16px;background:var(--panel);color:var(--fg);"></div>
      <div id="design-canvas" style="display:none;width:100%;height:100%;"></div>
    </div>`;
}

function _wire(pane) {
  const promptEl = pane.querySelector('#design-prompt');
  const genBtn = pane.querySelector('#design-generate');
  const statusEl = pane.querySelector('#design-status');
  const frame = pane.querySelector('#design-frame');
  const codeEl = pane.querySelector('#design-code');
  const dlBtn = pane.querySelector('#design-download');
  const saveBtn = pane.querySelector('#design-save');
  const libEl = pane.querySelector('#design-library');
  const modelTag = pane.querySelector('#design-model-tag');

  const imgEl = pane.querySelector('#design-image');
  const canvasEl = pane.querySelector('#design-canvas');
  let _canvasMounted = false;
  let mode = 'ui';            // 'ui' = generate HTML, 'image' = generate image
  let imgUrl = '';
  let previewIsImage = false; // what the Preview tab currently shows

  pane.querySelector('#design-close').addEventListener('click', closeDesignPanel);

  function showView(view) {
    pane.querySelectorAll('.design-tab').forEach(t => {
      const on = t.dataset.view === view;
      t.setAttribute('aria-pressed', on ? 'true' : 'false');
      t.classList.toggle('primary', on);
    });
    frame.style.display = (view === 'preview' && !previewIsImage) ? 'block' : 'none';
    imgEl.style.display = (view === 'preview' && previewIsImage) ? 'block' : 'none';
    codeEl.style.display = view === 'code' ? 'block' : 'none';
    libEl.style.display = view === 'library' ? 'block' : 'none';
    canvasEl.style.display = view === 'canvas' ? 'block' : 'none';
    if (view === 'library') renderLibrary();
    if (view === 'canvas' && !_canvasMounted) {
      _canvasMounted = true;
      DesignCanvas.mount(canvasEl, {
        onExport: (html) => {
          _currentHtml = html;
          _currentLibId = null;
          _lastPrompt = 'Canvas design';
          previewIsImage = false;
          frame.srcdoc = html;
          codeEl.textContent = html;
          dlBtn.disabled = saveBtn.disabled = false;
          statusEl.textContent = 'Exported from canvas. Refine with a prompt, Save, or Download.';
          showView('preview');
        },
      });
    }
  }

  // UI vs Image mode toggle
  pane.querySelectorAll('.design-mode').forEach(b => {
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      pane.querySelectorAll('.design-mode').forEach(x => x.classList.toggle('primary', x === b));
      promptEl.placeholder = mode === 'image'
        ? "Describe the image — e.g. 'a minimal app icon, neon gradient on black'"
        : "Describe the UI — e.g. 'a pricing page with three glassy cards'";
      // Save targets the HTML library; not meaningful for one-off images.
      saveBtn.disabled = mode === 'image' ? true : !_currentHtml;
    });
  });
  pane.querySelectorAll('.design-tab').forEach(tab => {
    tab.addEventListener('click', () => showView(tab.dataset.view));
  });
  pane.querySelector('.design-tab[data-view="preview"]').classList.add('primary');

  // ── library (Phase 2) ──
  let _libObserver = null;

  function _scaleThumb(thumb) {
    const f = thumb.querySelector('iframe');
    if (f) f.style.transform = 'scale(' + (thumb.clientWidth / 1000) + ')';
  }

  async function renderLibrary() {
    if (_libObserver) { _libObserver.disconnect(); _libObserver = null; }
    libEl.innerHTML = '<div class="dl-grid" aria-busy="true"></div>';
    const grid = libEl.firstChild;
    let items = [];
    try {
      const res = await fetch('/api/design/library', { credentials: 'same-origin' });
      items = (await res.json()).items || [];
    } catch {
      libEl.innerHTML = '<div class="dl-empty">Could not load the library. Check the connection and try again.</div>';
      return;
    }
    if (!items.length) {
      libEl.innerHTML = `<div class="dl-empty">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="9" x2="9" y2="21"/></svg>
        <div>No saved designs yet.<br>Generate one, then press <b>Save</b> to keep it here.</div>
      </div>`;
      return;
    }

    // Rescale all live thumbnails when the pane resizes (cards are fluid).
    _libObserver = new ResizeObserver(() => grid.querySelectorAll('.dl-thumb').forEach(_scaleThumb));
    _libObserver.observe(grid);

    items.forEach((it, i) => {
      const when = (it.updated || '').slice(0, 10);
      const card = document.createElement('div');
      card.className = 'dl-card';
      card.style.animationDelay = (i * 45) + 'ms';
      card.innerHTML = `
        <div class="dl-thumb"><div class="dl-skel"></div></div>
        <div class="dl-body">
          <div class="dl-name" title="${_esc(it.name)}">${_esc(it.name)}</div>
          <div class="dl-meta">${when} · ${it.size.toLocaleString()} chars</div>
          <div class="dl-actions">
            <button class="btn primary dl-open">Open</button>
            <button class="btn dl-del" aria-label="Delete ${_esc(it.name)}">Delete</button>
          </div>`;
      card.querySelector('.dl-open').addEventListener('click', () => openEntry(it.id));
      card.querySelector('.dl-del').addEventListener('click', () => deleteEntry(it.id, it.name));
      grid.appendChild(card);

      // Lazily fetch each design's HTML and render a scaled live preview.
      const thumb = card.querySelector('.dl-thumb');
      fetch('/api/design/library/' + it.id, { credentials: 'same-origin' })
        .then(r => r.ok ? r.json() : Promise.reject())
        .then(({ entry }) => {
          const f = document.createElement('iframe');
          f.setAttribute('sandbox', 'allow-scripts');
          f.setAttribute('scrolling', 'no');
          f.setAttribute('tabindex', '-1');
          f.srcdoc = entry.html || '';
          f.addEventListener('load', () => _scaleThumb(thumb));
          thumb.innerHTML = '';
          thumb.appendChild(f);
          requestAnimationFrame(() => _scaleThumb(thumb));
        })
        .catch(() => { thumb.innerHTML = '<div class="dl-skel" style="animation:none;opacity:.4;"></div>'; });
    });
  }

  async function openEntry(id) {
    try {
      const res = await fetch('/api/design/library/' + id, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const { entry } = await res.json();
      _currentHtml = entry.html || '';
      _currentLibId = entry.id;
      _lastPrompt = entry.prompt || '';
      frame.srcdoc = _currentHtml;
      codeEl.textContent = _currentHtml;
      dlBtn.disabled = saveBtn.disabled = !_currentHtml;
      statusEl.textContent = 'Opened "' + entry.name + '". Refine, or Save to update it.';
      promptEl.placeholder = 'Refine it — e.g. "make the hero taller"';
      previewIsImage = false;
      showView('preview');
    } catch (e) {
      statusEl.textContent = 'Open failed: ' + e.message;
    }
  }

  async function deleteEntry(id, name) {
    if (!confirm('Delete "' + name + '"? This cannot be undone.')) return;
    try {
      await fetch('/api/design/library/' + id, { method: 'DELETE', credentials: 'same-origin' });
      if (_currentLibId === id) _currentLibId = null;
      renderLibrary();
    } catch (e) {
      statusEl.textContent = 'Delete failed: ' + e.message;
    }
  }

  saveBtn.addEventListener('click', async () => {
    if (!_currentHtml) return;
    const dflt = (_lastPrompt || 'Untitled design').slice(0, 60);
    const name = prompt('Save design as:', dflt);
    if (!name) return;
    try {
      const res = await fetch('/api/design/library', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, html: _currentHtml, prompt: _lastPrompt, id: _currentLibId }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail || res.status); }
      _currentLibId = (await res.json()).id;
      statusEl.textContent = 'Saved to library.';
    } catch (e) {
      statusEl.textContent = 'Save failed: ' + e.message;
    }
  });

  dlBtn.addEventListener('click', () => {
    const a = document.createElement('a');
    if (previewIsImage && imgUrl) {
      a.href = imgUrl; a.download = 'design.png'; a.click();
      return;
    }
    if (!_currentHtml) return;
    const blob = new Blob([_currentHtml], { type: 'text/html' });
    a.href = URL.createObjectURL(blob);
    a.download = 'design.html';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  async function run() {
    const prompt = promptEl.value.trim();
    if (!prompt || _busy) return;
    _busy = true;
    genBtn.disabled = true;
    const iterating = !!_currentHtml;
    if (!iterating) { _currentLibId = null; _lastPrompt = prompt; }
    statusEl.textContent = iterating ? 'Updating design…' : 'Generating design… (local model, can take a minute)';

    try {
      const res = await fetch('/api/design/generate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, html: _currentHtml || null }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      _currentHtml = data.html || '';
      frame.srcdoc = _currentHtml;          // sandbox blocks any external fetch
      codeEl.textContent = _currentHtml;
      dlBtn.disabled = saveBtn.disabled = !_currentHtml;
      if (modelTag && data.model) modelTag.textContent = data.model;
      previewIsImage = false; showView('preview');
      statusEl.textContent = iterating ? 'Updated. Refine again or download.' : 'Done. Refine with another prompt, or download.';
      promptEl.value = '';
      promptEl.placeholder = 'Refine it — e.g. "make the hero taller and add a footer"';
    } catch (e) {
      statusEl.textContent = 'Error: ' + e.message;
    } finally {
      _busy = false;
      genBtn.disabled = false;
    }
  }

  async function runImage() {
    const prompt = promptEl.value.trim();
    if (!prompt || _busy) return;
    _busy = true; genBtn.disabled = true;
    statusEl.textContent = 'Generating image… (local model, can take a while)';
    try {
      const res = await fetch('/api/design/image', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail || ('HTTP ' + res.status)); }
      const data = await res.json();
      imgUrl = data.image_url || '';
      imgEl.src = imgUrl;
      previewIsImage = true;
      dlBtn.disabled = !imgUrl;
      if (modelTag && data.image_model) modelTag.textContent = data.image_model;
      showView('preview');
      statusEl.textContent = 'Image generated — also saved to your Gallery.';
    } catch (e) {
      statusEl.textContent = 'Error: ' + e.message;
    } finally {
      _busy = false; genBtn.disabled = false;
    }
  }

  function dispatch() { (mode === 'image' ? runImage : run)(); }
  genBtn.addEventListener('click', dispatch);
  promptEl.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); dispatch(); }
  });
}

// Rail button toggles the panel.
function _initRail() {
  const btn = document.getElementById('rail-design');
  if (!btn) return;
  btn.addEventListener('click', () => (_open ? closeDesignPanel() : openDesignPanel()));
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', _initRail);
} else {
  _initRail();
}

export { openDesignPanel, closeDesignPanel };
