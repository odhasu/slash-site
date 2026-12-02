// Anonymous problem reports for the watchdog (POST /api/report, functions/api/report.js).
// What broke, never who: no address, amount, hash, key or browser id leaves the page.
// Each text goes through scrub(); at most 20 reports a page load, each text once.
const MAX = 20;
let sent = 0, demo = false, page = 'app';
const seen = new Set();

/** Text with every address, hash, key, long number and link query removed. */
export function scrub(s) {
  return String(s ?? '').slice(0, 400)
    .replace(/https?:\/\/[^\s'")]+/g, (u) => { try { return new URL(u).pathname; } catch { return '…'; } })
    .replace(/0x[0-9a-fA-F]{4,}/g, '0x…')
    .replace(/[0-9a-fA-F]{16,}/g, '…')
    .replace(/[A-Za-z0-9+/_=-]{24,}/g, '…')
    .replace(/\d[\d,._]*\d/g, (n) => (n.replace(/\D/g, '').length > 4 ? '#' : n))
    .slice(0, 200);
}

const vp = () => (innerWidth < 640 ? 'phone' : innerWidth < 1024 ? 'tablet' : 'desktop');

function send(ev) {
  try {
    if (sent >= MAX) return;
    const id = ev.t + '|' + (ev.flow ?? '') + '|' + (ev.msg ?? '');
    if (ev.t !== 'ok' && seen.has(id)) return;
    seen.add(id); sent++;
    const b = globalThis.HYDE_CONFIG?.build;
    const body = JSON.stringify({ ...ev, page, vp: vp(), demo, ...(typeof b === 'string' ? { b } : {}) });
    const blob = new Blob([body], { type: 'application/json' });
    if (!navigator.sendBeacon?.('/api/report', blob)) fetch('/api/report', { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => {});
  } catch {}
}

/** A failure the user was shown, in one flow (deposit, send, swap, order...). */
export const fail = (flow, msg) => send({ t: 'fail', flow, msg: scrub(msg) });
/** A flow that went through: a count only. */
export const ok = (flow) => send({ t: 'ok', flow });
/** Which view the next reports come from: app or terminal. */
export const setPage = (p) => { page = p; };

const frame = (l) => scrub(l.trim().replace(/^at\s+/, '').replace(/\(?(https?:\/\/[^\s)]+)\)?/, (_, u) => { try { return new URL(u).pathname; } catch { return '…'; } }));
const own = (f) => { try { return !f || new URL(f, location.href).origin === location.origin; } catch { return false; } };
function crash(msg, err, file, line) {
  if (!own(file) || /extension:\/\//.test(String(err?.stack ?? ''))) return; // a wallet extension or another site: not ours
  const stack = String(err?.stack ?? '').split('\n').filter((l) => /\d+:\d+/.test(l)).slice(0, 3).map(frame);
  send({ t: 'error', msg: scrub(msg), file: scrub(String(file ?? '').split(/[/?#]/).filter(Boolean).pop() ?? ''), line: Number(line) || 0, stack });
}

/** Starts the reports once: uncaught errors and refused promises. */
export function init(opts = {}) {
  demo = !!opts.demo;
  addEventListener('error', (e) => crash(e.message, e.error, e.filename, e.lineno));
  addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    const f = String(r?.stack ?? '').match(/(https?:\/\/[^\s):]+)/)?.[1];
    crash(r?.message ?? String(r), r, f, 0);
  });
}
