// Faint backdrop behind the balance: a still point field with a few threads,
// one of them cut, and a slow cut ring. Drawn once; the ring turns on its own layer.

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const f = (v) => v.toFixed(1);

function fieldSvg() {
  const r = rng(7);
  const pts = [];
  while (pts.length < 110) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 480;
    const x = Math.cos(a) * d, y = Math.sin(a) * d * 0.82;
    if (pts.some((p) => Math.hypot(p.x - x, p.y - y) < 34)) continue;
    pts.push({ x, y, d });
  }
  let out = '';
  // threads between near points; every fifth one is cut
  let n = 0;
  for (let i = 0; i < pts.length && n < 26; i++) {
    const p = pts[i];
    let best = null, bd = 1e9;
    for (let j = i + 1; j < pts.length; j++) {
      const dd = Math.hypot(pts[j].x - p.x, pts[j].y - p.y);
      if (dd < bd && dd < 96) { bd = dd; best = pts[j]; }
    }
    if (!best || r() < 0.55) continue;
    const op = (0.5 * (1 - Math.max(p.d, best.d) / 520)).toFixed(2);
    if (n % 5 === 2) {
      const mx = (p.x + best.x) / 2, my = (p.y + best.y) / 2, ux = (best.x - p.x) / bd, uy = (best.y - p.y) / bd;
      out += `<path d="M${f(p.x)} ${f(p.y)}L${f(mx - ux * 5)} ${f(my - uy * 5)}M${f(mx + ux * 5)} ${f(my + uy * 5)}L${f(best.x)} ${f(best.y)}" stroke-opacity="${op}"/>`;
    } else out += `<path d="M${f(p.x)} ${f(p.y)}L${f(best.x)} ${f(best.y)}" stroke-opacity="${op}"/>`;
    n++;
  }
  const dots = pts.map((p) => `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(1 + r() * 0.8)}" fill-opacity="${(0.75 * (1 - p.d / 520)).toFixed(2)}"/>`).join('');
  return `<svg viewBox="-500 -500 1000 1000" fill="currentColor"><g fill="none" stroke="currentColor" stroke-width=".7">${out}</g>${dots}</svg>`;
}

function ringSvg() {
  const r = rng(11);
  const R = 400, GAP = 0.11, CUT = -0.62; // gap centre in radians
  let out = '';
  const N = 260;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    let da = Math.atan2(Math.sin(a - CUT), Math.cos(a - CUT));
    if (Math.abs(da) < GAP) continue;
    const near = Math.max(0, 1 - (Math.abs(da) - GAP) / 0.22); // fray close to the cut
    const rr = R + (r() - 0.5) * 2 + near * (r() - 0.5) * 26;
    const op = 0.9 - near * 0.5;
    out += `<circle cx="${f(Math.cos(a) * rr)}" cy="${f(Math.sin(a) * rr)}" r="${f(1.1 + r() * 0.3)}" fill-opacity="${op.toFixed(2)}"/>`;
  }
  return `<svg viewBox="-500 -500 1000 1000" fill="currentColor">${out}</svg>`;
}

export function mountBackdrop(host) {
  if (!host || host.childElementCount) return;
  const field = document.createElement('div');
  field.className = 'field-bg__f';
  field.innerHTML = fieldSvg();
  const ring = document.createElement('div');
  ring.className = 'field-bg__r';
  ring.innerHTML = ringSvg();
  host.append(field, ring);
}
