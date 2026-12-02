// Public pool statistics in the side column.
// Public data only, the same for every visitor: nothing about this wallet is read or sent.
import { $, h, num } from './ui.js';

const PULL_MS = 60e3;
const money = (n) => (n >= 1e6 ? '$' + num(n / 1e6, 0) + 'M' : n >= 1e3 ? '$' + num(n / 1e3, 0) + 'k' : '$' + num(n, 0));

// The demo build shows sample numbers, so the cards can be seen before launch.
function sample(client) {
  const counts = { USDC: [412, 958, 233, 41], HYPE: [301, 522, 96, 12] };
  const sizes = client.tokens().filter((x) => counts[x.symbol]).flatMap((x) => x.sizes.map((a, i) => ({ symbol: x.symbol, amount: a, count: counts[x.symbol][i] ?? 5 })));
  return { pool: { sizes, deposits: 2575, accounts: 1204, tvl: [1e6, 1e7] } };
}

export function mountLive({ client, on }) {
  const poolSec = $('#poolSec');
  let last = null, timer = 0;

  function paintPool(s) {
    const p = s?.pool;
    const show = on('poolStats');
    poolSec.hidden = !show;
    if (!show) return;
    $('#poolTvl').textContent = p?.tvl ? (p.tvl[1] ? `${money(p.tvl[0])} to ${money(p.tvl[1])}` : `Over ${money(p.tvl[0])}`) : 'Soon';
    $('#poolAccts').textContent = p?.accounts != null ? num(p.accounts, 0) : 'Soon';
    $('#poolDeps').textContent = p ? num(p.deposits, 0) : 'Soon';
    const sizes = (p?.sizes ?? []).filter((x) => x.count > 0).sort((a, b) => a.symbol.localeCompare(b.symbol) || a.amount - b.amount);
    const top = sizes.reduce((m, x) => (x.count > (m?.count ?? 0) ? x : m), null);
    $('#poolSizes').replaceChildren(...sizes.map((x) => h('li', { class: 'live__sz' + (x === top ? ' is-top' : '') },
      h('span', {}, `${num(x.amount, 4, 0)} ${x.symbol}`), h('span', { class: 'num' }, num(x.count, 0)))));
    $('#poolSizesW').hidden = !sizes.length;
  }

  async function pull() {
    if (!on('poolStats')) { poolSec.hidden = true; return; }
    let s = null;
    try {
      const r = await fetch('/api/stats?v=slash-ticker', { headers: { accept: 'application/json' } });
      if (r.ok) s = await r.json(); // PerfectClone serves saved extensionless JSON as octet-stream.
    } catch {}
    if (client.demo && !s?.pool) s = sample(client);
    last = s ?? last;
    paintPool(last);
  }

  return {
    start() { pull(); clearInterval(timer); timer = setInterval(() => { if (!document.hidden) pull(); }, PULL_MS); },
    // A feature that opens while the app is open shows at once.
    repaint() { if (!last) return pull(); paintPool(last); },
  };
}
