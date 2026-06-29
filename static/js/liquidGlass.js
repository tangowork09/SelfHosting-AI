// Liquid Glass motion — pointer-reactive specular highlight.
// Only acts when the Liquid Glass theme is active; otherwise a no-op.
// WebKit-safe: just updates two CSS custom properties per surface, which a
// radial-gradient highlight (in style.css) follows. @property tweens them so
// the light glides instead of snapping. ES6 module.

const SURFACE_SEL = [
  '#sidebar', '.modal-content', '.doclib-modal-content', '.gallery-modal-content',
  '.notes-pane', '.research-pane', '.calendar-pane', '.cookbook-pane',
  '.doc-pane', '.doc-pane-floating', '.cp-popover', '.dropdown', '.overflow-menu',
  '.doc-tab-dropdown', '.email-reader', '.gallery-detail-menu', '.popup', '.msg',
].join(',');

const reduceMotion = window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false };

function themeActive() {
  return document.documentElement.getAttribute('data-theme-name') === 'liquidglass';
}

let pending = 0;
let lastEvt = null;

function flush() {
  pending = 0;
  const e = lastEvt;
  if (!e || !themeActive() || reduceMotion.matches) return;
  const t = e.target;
  const el = t && t.closest ? t.closest(SURFACE_SEL) : null;
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const x = ((e.clientX - r.left) / r.width) * 100;
  const y = ((e.clientY - r.top) / r.height) * 100;
  // clamp so the highlight never parks fully off the surface
  el.style.setProperty('--lg-px', Math.max(-10, Math.min(110, x)).toFixed(1) + '%');
  el.style.setProperty('--lg-py', Math.max(-10, Math.min(110, y)).toFixed(1) + '%');
}

function onMove(e) {
  lastEvt = e;
  if (pending) return;
  pending = requestAnimationFrame(flush);
}

// Passive listener; the rAF guard keeps it to one DOM write per frame.
document.addEventListener('pointermove', onMove, { passive: true });
