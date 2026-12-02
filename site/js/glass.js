/* Liquid glass: real refraction through an SVG filter.
   feImage displacement map (R = x ramp, G = y ramp, neutral centre, edge band)
   + 3 feDisplacementMap passes split by channel = refraction with a slight
   chromatic split. Chromium renders backdrop-filter:url(); others keep the
   frosted fallback from the stylesheet. */
(() => {
  'use strict';
  const ua = navigator.userAgent;
  const ok = /Chrom(e|ium)/.test(ua) && !/Firefox|FxiOS/.test(ua) &&
    (CSS.supports('backdrop-filter', 'blur(2px)') || CSS.supports('-webkit-backdrop-filter', 'blur(2px)'));
  if (!ok) return;
  document.documentElement.classList.add('lg-on');
  const HALF = 0.5, BAND = 18, NS = 'http://www.w3.org/2000/svg';
  let host = null, uid = 0;
  const cache = new Map();

  function rr(x, X, Y, W, H, R) {
    R = Math.min(R, W / 2, H / 2);
    x.beginPath(); x.moveTo(X + R, Y);
    x.arcTo(X + W, Y, X + W, Y + H, R); x.arcTo(X + W, Y + H, X, Y + H, R);
    x.arcTo(X, Y + H, X, Y, R); x.arcTo(X, Y, X + W, Y, R); x.closePath();
  }
  function makeMap(w, h, r) {
    const cw = Math.max(2, Math.round(w * HALF)), ch = Math.max(2, Math.round(h * HALF));
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const x = c.getContext('2d');
    let g = x.createLinearGradient(0, 0, cw, 0);
    g.addColorStop(0, 'rgb(0,0,0)'); g.addColorStop(1, 'rgb(255,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, cw, ch);
    x.globalCompositeOperation = 'lighter';
    g = x.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, 'rgb(0,0,0)'); g.addColorStop(1, 'rgb(0,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, cw, ch);
    x.globalCompositeOperation = 'source-over';
    const inset = Math.min(BAND * HALF, cw / 2 - 1, ch / 2 - 1);
    x.filter = 'blur(' + Math.max(1, inset * 0.8) + 'px)';
    x.fillStyle = 'rgb(127,127,0)';
    rr(x, inset, inset, cw - inset * 2, ch - inset * 2, Math.max(0, r * HALF - inset));
    x.fill(); x.filter = 'none';
    return c.toDataURL('image/png');
  }
  const fe = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  function build(w, h, r, s) {
    const key = w + 'x' + h + '-r' + Math.round(r) + '-s' + s;
    if (cache.has(key)) return cache.get(key);
    if (!host) {
      host = document.createElementNS(NS, 'svg');
      host.setAttribute('width', '0'); host.setAttribute('height', '0'); host.setAttribute('aria-hidden', 'true');
      host.style.position = 'absolute';
      host.appendChild(document.createElementNS(NS, 'defs'));
      document.body.appendChild(host);
    }
    const id = 'lg-' + (uid++);
    const f = fe('filter', { id, x: '-8%', y: '-20%', width: '116%', height: '140%', 'color-interpolation-filters': 'sRGB' });
    const img = fe('feImage', { x: 0, y: 0, width: '100%', height: '100%', preserveAspectRatio: 'none', result: 'map' });
    img.setAttribute('href', makeMap(w, h, r));
    f.appendChild(img);
    [['R', s, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
     ['G', s * 0.92, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
     ['B', s * 0.84, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0']].forEach(([c, sc, m]) => {
      f.appendChild(fe('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: sc, xChannelSelector: 'R', yChannelSelector: 'G', result: 'd' + c }));
      f.appendChild(fe('feColorMatrix', { in: 'd' + c, type: 'matrix', values: m, result: c.toLowerCase() }));
    });
    f.appendChild(fe('feBlend', { in: 'r', in2: 'g', mode: 'screen', result: 'rg' }));
    f.appendChild(fe('feBlend', { in: 'rg', in2: 'b', mode: 'screen' }));
    host.firstChild.appendChild(f);
    cache.set(key, id);
    return id;
  }
  function apply(el) {
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h) return;
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, h / 2, w / 2);
    const id = build(w, h, r, parseFloat(el.dataset.lgScale || -18));
    const v = 'blur(' + (el.dataset.lgBlur || 2) + 'px) url(#' + id + ') saturate(160%) brightness(1.06)';
    el.style.backdropFilter = v; el.style.webkitBackdropFilter = v;
  }
  const els = [];
  function refresh() {
    els.forEach(apply);
    const used = new Set();
    els.forEach((el) => { const m = /url\("?#(lg-\d+)"?\)/.exec(el.style.backdropFilter || ''); if (m) used.add(m[1]); });
    if (host) [...host.firstChild.children].forEach((f) => {
      if (!used.has(f.id)) { f.remove(); for (const [k, id] of cache) if (id === f.id) cache.delete(k); }
    });
  }
  function boot() {
    document.querySelectorAll('[data-lg]').forEach((el) => els.push(el));
    refresh();
    let tm = 0;
    const ro = new ResizeObserver(() => { clearTimeout(tm); tm = setTimeout(refresh, 140); });
    els.forEach((el) => ro.observe(el));
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', boot); else boot();
})();
