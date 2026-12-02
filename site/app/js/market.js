// Market helpers of the private trading desk, pure: no page, no network.
//   keccak(hex)                       keccak-256 of a 0x hex string
//   poolIdOf(key)                     id of a v4 pool from its key { currency0, currency1, fee, tickSpacing, hooks }
//   SWAP_TOPIC                        topic of the v4 PoolManager Swap event
//   decodeSwap(log, pool)             one Swap log -> { block, price, usd, side } (price and usd in USD)
//   buildCandles(swaps, stepSec)      swaps [{ t, price, usd }] (t in ms) -> bars [{ t, o, h, l, c, v }]
//   applyTrade(book, entry, usdOf)    cost basis: one done buy or sell from the history, average cost
//   unrealized(pos, qty, price)       { value, cost, pnl, pct } of a held token

// ---------------------------------------------------------------- keccak-256
const M64 = (1n << 64n) - 1n;
const PI = [], ROT = [], IOTA = [];
for (let round = 0, R = 1n, x = 1, y = 0; round < 24; round++) {
  [x, y] = [y, (2 * x + 3 * y) % 5];
  PI.push(5 * y + x);
  ROT.push(BigInt((((round + 1) * (round + 2)) / 2) % 64));
  let t = 0n;
  for (let j = 0; j < 7; j++) {
    R = ((R << 1n) ^ ((R >> 7n) * 0x71n)) % 256n;
    if (R & 2n) t ^= 1n << ((1n << BigInt(j)) - 1n);
  }
  IOTA.push(t);
}
const rotl = (v, n) => (n === 0n ? v : ((v << n) | (v >> (64n - n))) & M64);
function keccakF(s) {
  for (let round = 0; round < 24; round++) {
    const C = [0, 1, 2, 3, 4].map((x) => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
    for (let x = 0; x < 5; x++) {
      const D = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1n);
      for (let y = 0; y < 25; y += 5) s[x + y] ^= D;
    }
    let cur = s[1];
    for (let t = 0; t < 24; t++) { const j = PI[t], tmp = s[j]; s[j] = rotl(cur, ROT[t]); cur = tmp; }
    for (let y = 0; y < 25; y += 5) {
      const row = s.slice(y, y + 5);
      for (let x = 0; x < 5; x++) s[y + x] = row[x] ^ (~row[(x + 1) % 5] & M64 & row[(x + 2) % 5]);
    }
    s[0] ^= IOTA[round];
  }
}
export function keccak(hex) {
  const msg = Uint8Array.from(String(hex).replace(/^0x/, '').match(/../g) ?? [], (b) => parseInt(b, 16));
  const rate = 136, len = Math.floor(msg.length / rate + 1) * rate;
  const p = new Uint8Array(len);
  p.set(msg);
  p[msg.length] ^= 0x01;
  p[len - 1] ^= 0x80;
  const s = new Array(25).fill(0n);
  for (let off = 0; off < len; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let b = 7; b >= 0; b--) lane = (lane << 8n) | BigInt(p[off + 8 * i + b]);
      s[i] ^= lane;
    }
    keccakF(s);
  }
  let out = '';
  for (let i = 0; i < 4; i++) for (let b = 0; b < 8; b++) out += Number((s[i] >> BigInt(8 * b)) & 0xffn).toString(16).padStart(2, '0');
  return '0x' + out;
}
const utf8Hex = (s) => '0x' + [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('');
const word = (v) => BigInt.asUintN(256, BigInt(v)).toString(16).padStart(64, '0');

export const SWAP_TOPIC = keccak(utf8Hex('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'));

export function poolIdOf(key) {
  return keccak('0x' + [key.currency0, key.currency1, key.fee, BigInt.asUintN(256, BigInt(key.tickSpacing)), key.hooks].map(word).join(''));
}

// ---------------------------------------------------------------- swaps
const int = (hex) => BigInt.asIntN(256, BigInt('0x' + hex));
// pool: { tokenIs0, dec0, dec1, quoteUsd } with quoteUsd the USD price of the other currency.
// The amounts are the swapper's: a positive amount of the token is a buy.
export function decodeSwap(log, pool) {
  const d = String(log.data).replace(/^0x/, '');
  if (d.length < 64 * 3) return null;
  const a0 = int(d.slice(0, 64)), a1 = int(d.slice(64, 128)), sqrt = BigInt('0x' + d.slice(128, 192));
  if (sqrt === 0n) return null;
  // price of currency0 in currency1, in whole units
  const r = Number(sqrt) / 2 ** 96;
  const p01 = r * r * 10 ** (pool.dec0 - pool.dec1);
  if (!(p01 > 0) || !Number.isFinite(p01)) return null;
  const inQuote = pool.tokenIs0 ? p01 : 1 / p01;
  const qAmt = pool.tokenIs0 ? a1 : a0, tAmt = pool.tokenIs0 ? a0 : a1;
  const qDec = pool.tokenIs0 ? pool.dec1 : pool.dec0;
  const abs = (v) => (v < 0n ? -v : v);
  return {
    block: Number(BigInt(log.blockNumber)),
    price: inQuote * pool.quoteUsd,
    usd: (Number(abs(qAmt)) / 10 ** qDec) * pool.quoteUsd,
    side: tAmt > 0n ? 'buy' : 'sell',
  };
}

// One bar per step; a step with no swap has no bar.
export function buildCandles(swaps, stepSec) {
  const step = stepSec * 1000, bars = [];
  const list = [...swaps].filter((s) => s.price > 0 && Number.isFinite(s.t)).sort((a, b) => a.t - b.t);
  for (const s of list) {
    const t = Math.floor(s.t / step) * step;
    const b = bars[bars.length - 1];
    if (b && b.t === t) { b.h = Math.max(b.h, s.price); b.l = Math.min(b.l, s.price); b.c = s.price; b.v += s.usd || 0; }
    else bars.push({ t, o: b ? b.c : s.price, h: Math.max(s.price, b ? b.c : s.price), l: Math.min(s.price, b ? b.c : s.price), c: s.price, v: s.usd || 0 });
  }
  return bars;
}

// ---------------------------------------------------------------- cost basis
// book: { [tokenKey]: { qty, cost, realized } }. A buy entry: token = the pay token, amount spent, toToken = the
// bought token, outAmount = what landed. A sell entry: token = the sold token, toToken = the pay token.
// usdOf(sym) gives the USD price of a pay token. Returns true when the book changed.
export function applyTrade(book, e, usdOf) {
  if (!e || (e.kind !== 'buy' && e.kind !== 'sell')) return false;
  if (e.kind === 'buy') {
    const k = e.toToken, got = Number(e.outAmount) || 0;
    if (!k || !(got > 0)) return false;
    const p = (book[k] ??= { qty: 0, cost: 0, realized: 0 });
    p.qty += got;
    p.cost += (Number(e.amount) || 0) * (usdOf(e.token) || 0);
    return true;
  }
  const k = e.token, sold = Number(e.amount) || 0;
  const p = book[k];
  if (!p || !(sold > 0) || !(p.qty > 0)) return false;
  const part = Math.min(1, sold / p.qty);
  const out = p.cost * part;
  p.realized += (Number(e.outAmount) || 0) * (usdOf(e.toToken) || 0) - out;
  p.cost -= out;
  p.qty = Math.max(0, p.qty - sold);
  if (p.qty < 1e-12) { p.qty = 0; p.cost = 0; }
  return true;
}

// ---------------------------------------------------------------- market cap levels
// Market cap = price x total supply (totalSupply() of the token), the figure Dexscreener shows for these coins.
const MC_UNITS = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'k']];
const MC_EXP = { k: 3, m: 6, b: 9, t: 12 };
// "250k", "1.2M", "$90,000" -> USD; 0 when it does not read as a positive number.
export function parseMcap(s) {
  const m = String(s ?? '').replace(/[\s$,]/g, '').match(/^(\d*\.?\d+)([kmbt])?$/i);
  if (!m) return 0;
  const v = Number(m[1] + 'e' + (m[2] ? MC_EXP[m[2].toLowerCase()] : 0));
  return Number.isFinite(v) && v > 0 ? v : 0;
}
// 203456 -> "203k", 1234567 -> "1.23M" (n significant digits, no "$").
export function mcapText(v, n = 3) {
  if (!(v > 0) || !Number.isFinite(v)) return '';
  const r = +v.toPrecision(n);
  for (const [d, s] of MC_UNITS) if (r >= d) return String(+(r / d).toPrecision(n)) + s;
  return String(r);
}
export const priceToMcap = (p, supply) => (p > 0 && supply > 0 ? p * supply : 0);
export const mcapToPrice = (mc, supply) => (mc > 0 && supply > 0 ? mc / supply : 0);
// The price an exit level means: typed as a price, or as a market cap over the supply. Not rounded.
export function levelPrice(text, unit, supply) {
  if (unit === 'mcap') return mcapToPrice(parseMcap(text), supply);
  const v = parseFloat(String(text ?? '').replace(/,/g, ''));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

// The position against what is held now: a balance above the bought amount (a transfer in) has no cost.
export function unrealized(pos, qty, price) {
  const value = qty * price;
  if (!pos || !(pos.qty > 0) || !(price > 0)) return { value, cost: null, pnl: null, pct: null };
  const covered = Math.min(qty, pos.qty);
  const cost = pos.cost * (covered / pos.qty);
  const pnl = covered * price - cost;
  return { value, cost, pnl, pct: cost > 0 ? pnl / cost : null };
}
