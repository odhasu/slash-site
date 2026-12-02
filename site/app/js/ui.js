// Small UI helpers: formatting, number ticks, icons, toasts, custom pickers.

export const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

// ---------- numbers ----------
const nf = new Map();
export function num(v, dp = 2, minDp = dp) {
  const key = dp + ':' + minDp;
  if (!nf.has(key)) nf.set(key, new Intl.NumberFormat('en-US', { maximumFractionDigits: dp, minimumFractionDigits: minDp }));
  return nf.get(key).format(v);
}
export const usd = (v, dp = 2) => (v < 0 ? '-$' : '$') + num(Math.abs(v), dp);
export const signedUsd = (v) => (v >= 0 ? '+$' : '-$') + num(Math.abs(v), 2);
// Decimals that keep `n` significant digits of v (0 for large values).
const sigDp = (v, n) => (v ? Math.max(0, Math.min(10, n - 1 - Math.floor(Math.log10(Math.abs(v))))) : 0);
// A rate or a price: 4 to 6 significant digits, never a rounded 0.00001.
export const sig = (v, n = 5) => (Number.isFinite(v) && v ? num(v, sigDp(v, n), 0) : '0');
// A token amount at the token's precision. A tiny amount keeps 3 significant digits, so it never reads as 0.
export const tokenAmt = (v, t) => {
  const dp = t?.dp ?? 2;
  const a = Math.abs(v);
  return num(v, a > 0 && a < 1 ? Math.max(dp, sigDp(a, 3)) : dp, Math.min(dp, 2));
};
// A small dollar value: under one cent reads as <$0.01, not $0.00.
export const usdSmall = (v) => (v > 0 && v < 0.005 ? '<$0.01' : usd(v));
export const shortAddr = (a) => (a && a.startsWith('0x') ? a.slice(0, 6) + '…' + a.slice(-4) : a);

export function ago(ts) {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return 'Just now';
  const m = Math.round(s / 60); if (m < 60) return m + ' min ago';
  const hr = Math.round(m / 60); if (hr < 24) return hr + ' h ago';
  const d = Math.round(hr / 24); return d === 1 ? 'Yesterday' : d + ' days ago';
}
export function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

// Animate a number shown in `el` from its last value to `to`.
const ticks = new WeakMap();
export function tick(el, to, fmt, { duration = 300 } = {}) {
  const st = ticks.get(el) || { v: to, raf: 0 };
  cancelAnimationFrame(st.raf);
  const from = st.v;
  ticks.set(el, st);
  if (reduceMotion() || from === to || !el.isConnected) { st.v = to; render(to); return; }
  const t0 = performance.now();
  const ease = (x) => 1 - Math.pow(1 - x, 4);
  const step = (now) => {
    const p = Math.min(1, (now - t0) / duration);
    st.v = from + (to - from) * ease(p);
    render(st.v);
    if (p < 1) st.raf = requestAnimationFrame(step); else st.v = to;
  };
  st.raf = requestAnimationFrame(step);
  function render(v) { const out = fmt(v); if (typeof out === 'string') el.textContent = out; else el.replaceChildren(...out); }
}
export function setTick(el, v) { const st = ticks.get(el) || { raf: 0 }; st.v = v; ticks.set(el, st); }

// ---------- icons (16 px, stroke 1.5) ----------
const P = {
  eye: '<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/>',
  eyeOff: '<path d="M2 2l12 12"/><path d="M6.6 3.7A6.6 6.6 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.8 2.3M4.2 4.9A11.4 11.4 0 0 0 1.5 8s2.4 4.5 6.5 4.5c1.2 0 2.3-.4 3.2-.9"/><path d="M6.6 6.6a2 2 0 0 0 2.8 2.8"/>',
  chevron: '<path d="M4 6l4 4 4-4"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  ext: '<path d="M5.5 3.5h7v7"/><path d="M12.5 3.5l-9 9"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
  flip: '<path d="M5 2.5v11M2.5 11 5 13.5 7.5 11"/><path d="M11 13.5v-11M8.5 5 11 2.5 13.5 5"/>',
  alert: '<circle cx="8" cy="8" r="6.5"/><path d="M8 4.8v3.7"/><path d="M8 11.2h.01"/>',
  info: '<circle cx="8" cy="8" r="6.5"/><path d="M8 7.3v3.9"/><path d="M8 4.8h.01"/>',
  out: '<path d="M10 3.5h2.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H10"/><path d="M6.5 11 3.5 8l3-3M3.5 8h7"/>',
  clock: '<circle cx="8" cy="8" r="6.5"/><path d="M8 4.5V8l2.2 1.4"/>',
  lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  key: '<circle cx="5.5" cy="10.5" r="3"/><path d="M7.6 8.4 13 3M11 5l1.8 1.8M9.6 6.4l1.4 1.4"/>',
  wallet: '<path d="M3 5.5V5a1.5 1.5 0 0 1 1.5-1.5h6.5v2"/><rect x="2.5" y="5.5" width="11" height="7.5" rx="1.5"/><path d="M10.75 9.25h.01"/>',
  arrow: '<path d="M3.5 8h9M9 4.5 12.5 8 9 11.5"/>',
  down: '<path d="M8 3.5v9M4.5 9 8 12.5 11.5 9"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>',
};
export const icon = (name, cls = '') =>
  `<svg class="ic ${cls}" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;
export const spinner = () => '<span class="spin" aria-hidden="true"></span>';

// ---------- toasts ----------
export function toast(text, { kind = 'info', ms = 4200, key } = {}) {
  const host = $('#toasts');
  if (key) [...host.children].forEach((t) => { if (t.dataset.key === key) t.remove(); }); // a later step replaces its own toast
  const ic = kind === 'error' ? icon('alert') : kind === 'done' ? icon('check') : icon('clock');
  const el = h('div', { class: 'toast toast--' + kind, role: kind === 'error' ? 'alert' : 'status' });
  el.innerHTML = `<span class="toast__ic">${ic}</span><span class="toast__tx"></span>`;
  el.querySelector('.toast__tx').textContent = text;
  const close = h('button', { class: 'toast__x', 'aria-label': 'Dismiss', type: 'button', html: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>' });
  el.append(close);
  if (key) el.dataset.key = key;
  // offline, the offline notice already says why things fail: no error on top of it
  if (!(kind === 'error' && document.querySelector('.offline:not([hidden])'))) host.prepend(el); // newest on top, two at most
  while (host.children.length > 2) host.lastElementChild.remove();
  let gone = false;
  const dismiss = () => {
    if (gone) return; gone = true;
    if (reduceMotion()) return el.remove();
    el.classList.add('is-out');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400);
  };
  close.addEventListener('click', dismiss);
  let timer = setTimeout(dismiss, ms);
  el.addEventListener('pointerenter', () => clearTimeout(timer));
  el.addEventListener('pointerleave', () => { timer = setTimeout(dismiss, 1800); });
  el.dismiss = dismiss;
  return el;
}

// ---------- token mark ----------
// Coin logos kept next to the app. Any other symbol gets a monogram disc.
const COINS = new Set(['USDC', 'HYPE', 'USDT0', 'KHYPE', 'UBTC', 'UETH', 'USOL', 'BTC', 'ETH', 'SOL', 'PURR']);
export const mark = (symbol, coin = true) => {
  const s = String(symbol || '?').toUpperCase();
  return coin && COINS.has(s)
    ? `<span class="mark mark--img" aria-hidden="true"><img src="img/coins/${s}.svg" alt="" width="24" height="24" decoding="async" draggable="false"></span>`
    : `<span class="mark" aria-hidden="true">${/^[A-Z0-9$]/.test(s) ? s[0] : '?'}</span>`;
};

// ---------- popover listbox (token picker, wallet menu) ----------
let openPop = null;
export function closePop(focusBack = true) {
  if (!openPop) return;
  const { pop, anchor } = openPop;
  openPop = null;
  anchor.setAttribute('aria-expanded', 'false');
  if (reduceMotion()) pop.remove();
  else { pop.classList.add('is-out'); setTimeout(() => pop.remove(), 140); }
  if (focusBack) anchor.focus();
}
document.addEventListener('pointerdown', (e) => {
  if (openPop && !openPop.pop.contains(e.target) && !openPop.anchor.contains(e.target)) closePop(false);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openPop) { e.stopPropagation(); closePop(); } }, true);

// items: [{value, html, label, disabled}] ; onPick(value)
export function popover(anchor, items, { selected, onPick, align = 'end', role = 'listbox', label = '' } = {}) {
  if (openPop?.anchor === anchor) return closePop();
  closePop(false);
  const pop = h('div', { class: 'pop pop--' + align, role, 'aria-label': label, tabindex: '-1' });
  const btns = items.map((it) => {
    const b = h('button', {
      type: 'button', class: 'pop__item', role: role === 'listbox' ? 'option' : 'menuitem',
      'aria-selected': role === 'listbox' ? String(it.value === selected) : null, tabindex: '-1', html: it.html,
    });
    if (it.value === selected) b.classList.add('is-sel');
    b.addEventListener('click', () => { closePop(); onPick?.(it.value); });
    pop.append(b);
    return b;
  });
  pop.addEventListener('keydown', (e) => {
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); btns[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); btns.at(-1).focus(); }
    else if (e.key === 'Tab') closePop(false);
  });
  anchor.parentElement.append(pop);
  // A long menu stays inside the window and scrolls inside itself.
  pop.style.setProperty('--pop-max', Math.max(160, Math.floor(innerHeight - anchor.getBoundingClientRect().bottom - 14)) + 'px');
  anchor.setAttribute('aria-expanded', 'true');
  openPop = { pop, anchor };
  (btns.find((b) => b.classList.contains('is-sel')) || btns[0])?.focus({ preventScroll: true });
  return pop;
}

// ---------- chip group (single choice, roving focus) ----------
// options: [{value, label, sub}] ; returns {el, set(value)}
export function chips(options, { value, onChange, label, cls = '' } = {}) {
  const el = h('div', { class: 'chips ' + cls, role: 'radiogroup', 'aria-label': label });
  const btns = options.map((o) => {
    const b = h('button', { type: 'button', class: 'chip', role: 'radio', 'data-v': String(o.value) });
    b.innerHTML = `<span class="chip__l">${o.label}</span>${o.sub ? `<span class="chip__s">${o.sub}</span>` : ''}`;
    b.addEventListener('click', () => morph(el.closest('[data-morph]'), () => { set(o.value); onChange?.(o.value); }, { keep: label }));
    el.append(b);
    return b;
  });
  el.addEventListener('keydown', (e) => {
    const i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % btns.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + btns.length) % btns.length;
    if (j == null) return;
    e.preventDefault();
    btns[j].focus(); btns[j].click();
  });
  function set(v) {
    let any = false;
    btns.forEach((b, i) => {
      const on = String(options[i].value) === String(v);
      any ||= on;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    if (!any && btns[0]) btns[0].tabIndex = 0;
  }
  set(value);
  return { el, set };
}

// ---------- amounts ----------
// A number with its unit after it, small and faint.
export const withUnit = (text, unit) => [document.createTextNode(text), h('span', { class: 'u' }, unit)];

// ---------- sheet (centred dialog, bottom sheet on a phone) ----------
let openSheet = null;
// Escape closes the sheet also when focus fell outside it (a click on the page behind, a field that went away).
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openSheet && !openPop) { e.preventDefault(); openSheet.close(); } });
export const sheetOpen = () => !!openSheet;
export function closeSheet(focusBack = true) { openSheet?.close(focusBack); }
export function sheet({ title, body, opener, onClose }) {
  closeSheet(false);
  closePop(false);
  const scrim = h('div', { class: 'scrim' });
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheetT', tabindex: '-1' });
  const x = h('button', { type: 'button', class: 'icon-btn sheet__x', 'aria-label': 'Close', html: icon('x') });
  panel.append(h('div', { class: 'sheet__h' }, h('h2', { class: 'sheet__t', id: 'sheetT' }, title), x), ...body.filter(Boolean));
  scrim.append(panel);
  const behind = [$('.bar'), $('#main')].filter(Boolean);
  behind.forEach((el) => { el.inert = true; });
  document.body.classList.add('has-sheet');
  document.body.append(scrim);
  let gone = false;
  const close = (focusBack = true) => {
    if (gone) return;
    gone = true;
    openSheet = null;
    behind.forEach((el) => { el.inert = false; });
    document.body.classList.remove('has-sheet');
    if (reduceMotion()) scrim.remove();
    else { scrim.classList.add('is-out'); setTimeout(() => scrim.remove(), 170); }
    if (focusBack) opener?.focus?.({ preventScroll: true });
    onClose?.();
  };
  x.addEventListener('click', () => close());
  scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(); });
  scrim.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    const f = [...panel.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), [tabindex="0"]')];
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  });
  openSheet = { close };
  // A disabled button takes no focus: focus would stay behind the sheet, where Escape does not reach it.
  const go = panel.querySelector('.sheet__go');
  (go && !go.disabled ? go : x).focus({ preventScroll: true });
  return { panel, close };
}

// ---------- motion shared by every menu ----------
// One mark slides to the picked item of a menu: the action bar, every set of choices, the page tabs.
// It is found by class, so a menu built later gets it too. Its look is in app.css (.glide).
const GLIDE = '.tabs, .chips, .dk-tabs, .tt-tabs, .tt-seg';
const PICKED = ':scope > [aria-selected="true"], :scope > [aria-checked="true"]';
// menu key -> { cur, prev, at }: a menu built again (a panel drawn anew) starts where the old mark was
const glideLast = new Map();
const glideKey = (c) => (c.getAttribute('aria-label') || c.className) + '|' + (c.closest('[id]')?.id || '');
const same = (a, b) => a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
function glideTo(c, fresh) {
  let g = c.querySelector(':scope > .glide');
  if (!g) { g = document.createElement('span'); g.className = 'glide'; g.setAttribute('aria-hidden', 'true'); c.prepend(g); fresh = true; }
  const on = c.querySelector(PICKED);
  if (!on) { g.style.opacity = '0'; return; }
  c._ro?.observe(on); // the picked item can change size without its menu changing size
  const r = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
  if (!r.w) return;
  const key = glideKey(c), last = glideLast.get(key), now = performance.now();
  const put = (b) => { g.style.transform = `translate(${b.x}px, ${b.y}px)`; g.style.width = b.w + 'px'; g.style.height = b.h + 'px'; };
  const jump = (b) => { g.style.transition = 'none'; put(b); void g.offsetWidth; g.style.transition = ''; };
  // the old menu may have moved its mark just before it was replaced: start from where that move began
  const from = last ? (now - last.at < 200 && last.prev ? last.prev : last.cur) : null;
  if (fresh && from && !same(from, r)) { jump(from); put(r); }
  else if (fresh || g.style.opacity !== '1') jump(r);
  else put(r);
  g.style.opacity = '1';
  if (!same(last?.cur, r)) glideLast.set(key, { cur: r, prev: last?.cur ?? null, at: now });
}
function glideOn(c) {
  if (c.classList.contains('has-glide')) return;
  c.classList.add('has-glide');
  let first = true;
  c._ro = new ResizeObserver(() => { glideTo(c, first); first = false; });
  c._ro.observe(c);
  new MutationObserver(() => glideTo(c, false)).observe(c, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-selected', 'aria-checked', 'hidden'] });
}const glideScan = (n) => { if (n.nodeType !== 1) return; if (n.matches(GLIDE)) glideOn(n); n.querySelectorAll(GLIDE).forEach(glideOn); };
if (typeof document !== 'undefined' && document.body) {
  glideScan(document.body);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(glideScan))).observe(document.body, { childList: true, subtree: true });
}

// The new content of a panel comes in: a short fade and lift, a few parts one after the other.
export function fadeIn(els) {
  if (reduceMotion()) return;
  [...els].forEach((el, k) => el.animate?.([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
    { duration: 200, delay: Math.min(k, 4) * 25, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }));
}
// Runs fn, then eases `box` from its old height to the new one. When fn put new content in, that content fades in;
// `keep` names the menu that stayed put (it is not faded).
export function morph(box, fn, { keep = '', fade = true } = {}) {
  if (!box || reduceMotion()) return fn();
  const h0 = box.getBoundingClientRect().height, first = box.firstElementChild;
  const out = fn();
  const h1 = box.getBoundingClientRect().height;
  if (Math.abs(h1 - h0) > 1) {
    box.style.overflow = 'clip';
    box.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)' })
      .finished.catch(() => {}).finally(() => { box.style.overflow = ''; });
  }
  if (fade && box.firstElementChild !== first) {
    const inner = box.children.length === 1 ? box.firstElementChild : box;
    fadeIn([...inner.children].filter((el) => !(keep && el.matches(GLIDE) && el.getAttribute('aria-label') === keep)));
  }
  return out;
}