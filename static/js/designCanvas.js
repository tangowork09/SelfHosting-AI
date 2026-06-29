// Design Canvas (Phase 4) — a lightweight Figma-style visual composer.
// Add elements, drag to move, drag the corner to resize, click to select and
// edit properties, then Export → self-contained HTML that flows into the rest
// of the Design tab (preview / save to library / download / iterate).
// Self-contained ES6 module: DesignCanvas.mount(container, { onExport }).
// No backend — pure client. WebKit/WKWebView-safe (pointer events only).

const CANVAS_W = 1000;
const CANVAS_H = 680;

const DEFAULTS = {
  heading: { w: 320, h: 56, props: { text: 'Heading', bg: 'transparent', color: '#111111', fontSize: 30, weight: 700, radius: 0, align: 'left' } },
  text:    { w: 300, h: 60, props: { text: 'Body text goes here.', bg: 'transparent', color: '#333333', fontSize: 15, weight: 400, radius: 0, align: 'left' } },
  button:  { w: 150, h: 44, props: { text: 'Button', bg: '#ff5a2c', color: '#ffffff', fontSize: 15, weight: 600, radius: 10, align: 'center' } },
  box:     { w: 240, h: 160, props: { text: '', bg: '#f3f3f6', color: '#111111', fontSize: 14, weight: 400, radius: 14, align: 'left' } },
  input:   { w: 260, h: 42, props: { text: 'Placeholder', bg: '#ffffff', color: '#888888', fontSize: 14, weight: 400, radius: 8, align: 'left' } },
};

function _esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function mount(container, { onExport } = {}) {
  let els = [];          // {id, type, x, y, w, h, props}
  let selId = null;
  let uid = 0;

  container.innerHTML = `
    <style>
      .dc-wrap{display:flex;height:100%;min-height:0;background:var(--panel);color:var(--fg);}
      .dc-tools{flex:0 0 132px;display:flex;flex-direction:column;gap:6px;padding:12px;border-right:1px solid var(--border);}
      .dc-tools h4{margin:2px 0 4px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;opacity:.6;}
      .dc-tools button{text-align:left;padding:7px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--fg);font-size:13px;cursor:pointer;transition:background .15s,transform .12s;}
      .dc-tools button:hover{background:color-mix(in srgb,var(--accent,#ff5a2c) 14%,transparent);transform:translateX(1px);}
      .dc-stage-wrap{flex:1;min-width:0;overflow:auto;display:flex;align-items:flex-start;justify-content:center;padding:22px;background:repeating-conic-gradient(#0e0c12 0% 25%, #131019 0% 50%) 0/22px 22px;}
      .dc-stage{position:relative;width:${CANVAS_W}px;height:${CANVAS_H}px;background:#ffffff;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,.5);flex:0 0 auto;}
      .dc-el{position:absolute;display:flex;padding:6px 10px;box-sizing:border-box;overflow:hidden;cursor:move;user-select:none;border:1px solid transparent;}
      .dc-el.sel{outline:2px solid var(--accent,#ff5a2c);outline-offset:1px;}
      .dc-handle{position:absolute;right:-6px;bottom:-6px;width:13px;height:13px;border-radius:3px;background:var(--accent,#ff5a2c);border:2px solid #fff;cursor:nwse-resize;display:none;}
      .dc-el.sel .dc-handle{display:block;}
      .dc-props{flex:0 0 184px;border-left:1px solid var(--border);padding:12px;display:flex;flex-direction:column;gap:9px;overflow:auto;}
      .dc-props label{font-size:11px;opacity:.7;display:flex;flex-direction:column;gap:3px;}
      .dc-props input,.dc-props select{background:var(--bg);color:var(--fg);border:1px solid var(--border);border-radius:7px;padding:5px 7px;font-size:12px;font-family:inherit;}
      .dc-props input[type=color]{padding:2px;height:28px;}
      .dc-empty{opacity:.5;font-size:12px;}
      .dc-bar{display:flex;gap:6px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--border);}
      .dc-bar .grow{flex:1;}
      .dc-bar button{padding:5px 13px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--fg);font-size:12px;cursor:pointer;}
      .dc-bar button.primary{background:linear-gradient(135deg,var(--accent,#ff5a2c),#ff8a5c);border:none;color:#fff;}
    </style>
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div class="dc-bar">
        <span style="font-size:12px;opacity:.7;">Canvas</span>
        <span class="grow"></span>
        <button class="dc-clear">Clear</button>
        <button class="dc-export primary">Export → Preview</button>
      </div>
      <div class="dc-wrap">
        <div class="dc-tools">
          <h4>Add</h4>
          <button data-add="heading">Heading</button>
          <button data-add="text">Text</button>
          <button data-add="button">Button</button>
          <button data-add="input">Input</button>
          <button data-add="box">Box / Card</button>
          <h4 style="margin-top:8px;">Selected</h4>
          <button class="dc-del">Delete</button>
        </div>
        <div class="dc-stage-wrap"><div class="dc-stage"></div></div>
        <div class="dc-props"><div class="dc-empty">Select an element to edit its properties.</div></div>
      </div>
    </div>`;

  const stage = container.querySelector('.dc-stage');
  const propsPanel = container.querySelector('.dc-props');

  function add(type) {
    const d = DEFAULTS[type];
    const el = { id: 'e' + (++uid), type, x: 80 + (els.length * 18) % 360, y: 70 + (els.length * 14) % 300, w: d.w, h: d.h, props: { ...d.props } };
    els.push(el);
    selId = el.id;
    render();
  }

  function selected() { return els.find(e => e.id === selId) || null; }

  function styleFor(e) {
    const p = e.props;
    const justify = p.align === 'center' ? 'center' : p.align === 'right' ? 'flex-end' : 'flex-start';
    return `left:${e.x}px;top:${e.y}px;width:${e.w}px;height:${e.h}px;`
      + `background:${p.bg};color:${p.color};font-size:${p.fontSize}px;font-weight:${p.weight};`
      + `border-radius:${p.radius}px;justify-content:${justify};align-items:center;`
      + `font-family:-apple-system,system-ui,sans-serif;`
      + (e.type === 'box' ? 'border:1px solid rgba(0,0,0,.08);' : '')
      + (e.type === 'input' ? 'border:1px solid #ccc;' : '');
  }

  function render() {
    stage.innerHTML = '';
    els.forEach(e => {
      const node = document.createElement('div');
      node.className = 'dc-el' + (e.id === selId ? ' sel' : '');
      node.style.cssText = styleFor(e);
      node.dataset.id = e.id;
      node.textContent = e.props.text || '';
      const handle = document.createElement('div');
      handle.className = 'dc-handle';
      node.appendChild(handle);
      stage.appendChild(node);
      _wireDrag(node, e, handle);
    });
    renderProps();
  }

  function _wireDrag(node, e, handle) {
    node.addEventListener('pointerdown', (ev) => {
      if (ev.target === handle) return;
      ev.preventDefault();
      selId = e.id; render();
      const sx = ev.clientX, sy = ev.clientY, ox = e.x, oy = e.y;
      const move = (m) => {
        e.x = Math.max(0, Math.min(CANVAS_W - e.w, ox + (m.clientX - sx)));
        e.y = Math.max(0, Math.min(CANVAS_H - e.h, oy + (m.clientY - sy)));
        const live = stage.querySelector(`[data-id="${e.id}"]`);
        if (live) { live.style.left = e.x + 'px'; live.style.top = e.y + 'px'; }
      };
      const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const sx = ev.clientX, sy = ev.clientY, ow = e.w, oh = e.h;
      const move = (m) => {
        e.w = Math.max(40, Math.min(CANVAS_W - e.x, ow + (m.clientX - sx)));
        e.h = Math.max(24, Math.min(CANVAS_H - e.y, oh + (m.clientY - sy)));
        const live = stage.querySelector(`[data-id="${e.id}"]`);
        if (live) { live.style.width = e.w + 'px'; live.style.height = e.h + 'px'; }
      };
      const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
  }

  function renderProps() {
    const e = selected();
    if (!e) { propsPanel.innerHTML = '<div class="dc-empty">Select an element to edit its properties.</div>'; return; }
    const p = e.props;
    propsPanel.innerHTML = `
      <label>Text<input type="text" data-k="text" value="${_esc(p.text)}"></label>
      <label>Font size<input type="number" data-k="fontSize" value="${p.fontSize}" min="8" max="120"></label>
      <label>Weight
        <select data-k="weight">
          ${[300, 400, 500, 600, 700, 800].map(w => `<option value="${w}"${w === +p.weight ? ' selected' : ''}>${w}</option>`).join('')}
        </select></label>
      <label>Align
        <select data-k="align">
          ${['left', 'center', 'right'].map(a => `<option${a === p.align ? ' selected' : ''}>${a}</option>`).join('')}
        </select></label>
      <label>Text color<input type="color" data-k="color" value="${p.color}"></label>
      <label>Background<input type="color" data-k="bg" value="${p.bg === 'transparent' ? '#ffffff' : p.bg}"></label>
      <label>Radius<input type="number" data-k="radius" value="${p.radius}" min="0" max="80"></label>`;
    propsPanel.querySelectorAll('[data-k]').forEach(inp => {
      inp.addEventListener('input', () => {
        const k = inp.dataset.k;
        p[k] = (inp.type === 'number') ? +inp.value : inp.value;
        const live = stage.querySelector(`[data-id="${e.id}"]`);
        if (!live) return;
        const handle = live.querySelector('.dc-handle');
        live.style.cssText = styleFor(e);   // class .sel (outline) is preserved
        // update text without destroying the resize handle
        live.childNodes.forEach(n => { if (n.nodeType === 3) n.remove(); });
        live.insertBefore(document.createTextNode(p.text || ''), handle);
      });
    });
  }

  function exportHTML() {
    const body = els.map(e => {
      const p = e.props;
      const justify = p.align === 'center' ? 'center' : p.align === 'right' ? 'flex-end' : 'flex-start';
      const extra = e.type === 'box' ? 'border:1px solid rgba(0,0,0,.08);'
        : e.type === 'input' ? 'border:1px solid #ccc;' : '';
      const style = `position:absolute;left:${e.x}px;top:${e.y}px;width:${e.w}px;height:${e.h}px;`
        + `display:flex;align-items:center;justify-content:${justify};padding:6px 10px;box-sizing:border-box;`
        + `background:${p.bg};color:${p.color};font-size:${p.fontSize}px;font-weight:${p.weight};border-radius:${p.radius}px;${extra}`;
      const tag = e.type === 'button' ? 'button' : 'div';
      return `    <${tag} style="${style}">${_esc(p.text)}</${tag}>`;
    }).join('\n');
    return `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Canvas design</title>
<style>body{margin:0;font-family:-apple-system,system-ui,'Segoe UI',sans-serif;background:#f6f6f8;}
.canvas{position:relative;width:${CANVAS_W}px;height:${CANVAS_H}px;margin:24px auto;background:#fff;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.12);}</style>
</head><body>
  <div class="canvas">
${body}
  </div>
</body></html>`;
  }

  // toolbar wiring
  container.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => add(b.dataset.add)));
  container.querySelector('.dc-del').addEventListener('click', () => {
    if (!selId) return;
    els = els.filter(e => e.id !== selId); selId = null; render();
  });
  container.querySelector('.dc-clear').addEventListener('click', () => {
    if (els.length && !confirm('Clear the canvas?')) return;
    els = []; selId = null; render();
  });
  container.querySelector('.dc-export').addEventListener('click', () => {
    if (!els.length) return;
    if (typeof onExport === 'function') onExport(exportHTML());
  });
  stage.addEventListener('pointerdown', (ev) => { if (ev.target === stage) { selId = null; render(); } });

  render();
}

export { mount };
