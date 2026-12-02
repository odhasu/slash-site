// HYDE client on the real pool. Same shape as hyde-client.js: same methods, same status objects.
//
// Config: createHydeClient({ network }) or globalThis.HYDE_CONFIG = {
//   chainId, rpc, pool, indexer, relayer,          addresses and URLs of one deployment (rpc: sends, and reads on fallback)
//   readRpc                                         optional, reads; default the keyless read-only node on mainnet 99901
//   wasm, zkey,                                     circuit files (URLs)
//   tokens: [{ symbol, name, address, decimals, dp, sizes? }], address 0x000…0 = HYPE; sizes = deposit sizes until the pool is read
//   prices: { SYMBOL: usd }                         optional fixed prices (else live mids)
//   pricesUrl, accountsUrl                          optional, default the public Hyperliquid info URL
//   sdkUrl                                          optional, default ../../sdk/dist/hyde-sdk.js
//   waveWindowMs = 2 h, sendGapMs = [20 s, 90 s], releaseWaitMs = 120 s
//   routeUrl                                        optional, default /api/route (tokens, routes and quotes of private buys)
//   curves: { <curve contract>: <adapter> }       optional, launch curve adapters allowed in HydeBuy (deploy record)
//   buy, swap, coreBridge, locker                   optional module addresses; the wallet checks each one against the pool
//   launchpad                                       optional, the launch sale address (else LAUNCHPAD_ADDRESS of the chain)
//   maxPrice: { <token address>: base units }      optional, highest network fee the wallet signs; default 0.01 HYPE, 0.75 USDC
// }
// Private buy and sell: buyTokens, findToken, quoteBuy, buy, same shape as hyde-client.js.
// Bought tokens are kept per pool in localStorage, so they stay in the balance list after a reload.
// Status object passed to onStatus(s): see hyde-client.js.

import { featureOn } from './features.js';
import * as LS from './launch-seal.js';

const BATCH_MS = 30 * 60 * 1000;

const NATIVE = '0x0000000000000000000000000000000000000000';
// Public $SLASH locks (release flag 'stake'). The one place of the HydeStake address: zero until it is deployed.
const STAKE_ADDRESS = '0x2befb8067e2aaac5d58c16a01af07d30264ad8b0';
const HYDE_TOKEN = '0x594267928a0e4aa76e34ac441b116e01ff231df5';
const STAKE_OPTIONS = [{ id: 0, days: 7, weight: 1 }, { id: 1, days: 30, weight: 1.5 }, { id: 2, days: 90, weight: 2 }];
const STAKE_ABI = [
  'function optionCount() view returns (uint256)',
  'function options(uint256) view returns (uint32 duration, uint32 weightBps)',
  'function lock(uint256 amount, uint256 optionId) returns (uint256)',
  'function withdraw(uint256 id)',
  'function getReward()',
  'function earned(address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function totalLocked() view returns (uint256)',
  'function getLocks(address) view returns (tuple(uint128 amount, uint128 weighted, uint64 start, uint64 unlockAt, bool withdrawn)[])',
  'function rewardRate() view returns (uint256)',
  'function periodFinish() view returns (uint256)',
];
// Sealed-bid launches (release flag 'launchpad'). The one place of the HydeLaunchpad address per chain: empty until it is deployed.
const LAUNCHPAD_ADDRESS = { 99901: '' };
const LAUNCHPAD_ABI = [
  'function createLaunch((string name,string symbol,string metadataURI,uint256 totalSupply,uint16 creatorBps,uint32 vestingSeconds,uint16 lpBps,uint16 penaltyBps,uint128 minPrice,uint128 tickSize,uint64 bidEnd,uint64 drandRound,bool burnLp) p) returns (uint256 id, address token)',
  'function bid(uint256 id, bytes32 commitment, bytes sealedBid) payable returns (uint256 bidId)',
  'function commitmentOf(uint256 id, address bidder, uint8 level, uint128 qty, bytes32 salt) pure returns (bytes32)',
  'function reveal(uint256 bidId, uint8 level, uint128 qty, bytes32 salt)',
  'function revealMany(uint256[] bidIds, uint8[] levels, uint128[] qtys, bytes32[] salts) returns (uint256 done)',
  'function settle(uint256 id)',
  'function claim(uint256 bidId)',
  'function withdrawRaise(uint256 id)',
  'function claimVested(uint256 id)',
  'function launchCount() view returns (uint256)',
  'function launchInfo(uint256 id) view returns (tuple(address creator,address token,uint64 bidEnd,uint64 revealEnd,uint64 drandRound,uint64 settledAt,uint128 minPrice,uint128 tickSize,uint256 saleSupply,uint256 lpReserve,uint256 creatorAmount,uint32 vestingSeconds,uint16 lpBps,uint16 penaltyBps,uint16 feeBps,bool burnLp,uint8 state,uint8 clearingLevel,uint32 bidCount,uint32 revealedCount,uint256 clearingPrice,uint256 sold,uint256 raise,uint256 proceeds,uint256 vestClaimed))',
  'function bidInfo(uint256 bidId) view returns (tuple(uint256 launchId,address bidder,uint128 deposit,bytes32 commitment,uint8 level,uint128 qty,bool revealed,bool claimed))',
  'function priceAt(uint256 id, uint8 level) view returns (uint256)',
  'function claimable(uint256 bidId) view returns (uint256 tokens, uint256 refund, uint256 penalty)',
  'function vestedOf(uint256 id) view returns (uint256)',
  'function launchFeeBps() view returns (uint16)',
  'function bucketFor(uint256 amount) pure returns (uint256)',
  'event LaunchCreated(uint256 indexed id, address indexed creator, address indexed token, string name, string symbol, string metadataURI, uint256 saleSupply, uint256 lpReserve, uint256 creatorAmount, uint64 bidEnd, uint64 drandRound)',
  'event BidPlaced(uint256 indexed id, uint256 indexed bidId, address indexed bidder, uint256 deposit, bytes32 commitment, bytes sealedBid)',
  'event BidRevealed(uint256 indexed id, uint256 indexed bidId, uint8 level, uint128 qty)',
  'event Settled(uint256 indexed id, uint8 clearingLevel, uint256 clearingPrice, uint256 sold, uint256 raise, uint256 fee, uint256 lpHype, uint256 lpTokens)',
  'event LaunchFailed(uint256 indexed id)',
  'event Claimed(uint256 indexed id, uint256 indexed bidId, address indexed bidder, uint256 tokens, uint256 refund, uint256 penalty)',
];
const ERC20_ABI = ['function balanceOf(address) view returns (uint256)', 'function allowance(address, address) view returns (uint256)', 'function approve(address, uint256) returns (bool)'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

// Largest allowed sizes first, then shuffled. Base units (bigint): { pieces, leftover below the smallest size }.
function planBack(amount, sizes) {
  const pieces = [];
  let left = BigInt(amount);
  for (const s of sizes.map(BigInt).filter((x) => x > 0n).sort((a, b) => (b > a ? 1 : b < a ? -1 : 0))) while (left >= s) { pieces.push(s); left -= s; }
  for (let i = pieces.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pieces[i], pieces[j]] = [pieces[j], pieces[i]]; }
  return { pieces, leftover: left };
}

// Network fee a sale pays out of its output. A token the fee cannot be paid in (a launchpad token) pays it in the
// output token (HYPE or USDC): the new note is the output less that fee, and HydeBuy checks the minimum on the note.
// fees: the relayer's /info fees ({ [token address]: { buy, ... } }). Base units of tokenOut.
export function saleOutFee(fees, tokenIn, tokenOut) {
  const f = (t) => fees?.[String(t ?? '').toLowerCase()];
  return !f(tokenIn) && f(tokenOut) ? BigInt(f(tokenOut).buy ?? 0) : 0n;
}

class HydeError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Plain messages only: nothing on screen names how it works inside.
const MESSAGES = {
  rejected: 'Request declined in your wallet.',
  network: 'Could not reach Elysium. Try again.',
  refused: 'Could not send this one. Try again.',
};

function store(k, v) {
  try { if (v === undefined) return JSON.parse(localStorage.getItem(k) ?? 'null'); localStorage.setItem(k, JSON.stringify(v)); } catch { return null; }
  return v;
}

export function createHydeClient(opts = {}) {
  const net = { waveWindowMs: 2 * 3600e3, sendGapMs: [20e3, 90e3], releaseWaitMs: 120e3, ...(globalThis.HYDE_CONFIG ?? {}), ...(opts.network ?? {}) };
  // A token is known by its key. A listed token keeps its symbol as key; a token bought by address is known by
  // that address (lower case). The symbol of a bought token is shown only: it never selects a balance or a price.
  const TOKENS = (net.tokens ?? []).map((t) => ({ ...t, key: t.symbol, address: (t.address ?? NATIVE).toLowerCase(), price: net.prices?.[t.symbol] ?? (t.symbol === 'USDC' ? 1 : 0), sizes: [...(t.sizes ?? [])] }));
  // The Slash brand uses the existing token address and balance keys.
  const slashAddress = (net.hyde ?? HYDE_TOKEN).toLowerCase();
  const tokenLabel = (t) => t.address?.toLowerCase() === slashAddress
    ? { symbol: 'SLASH', name: 'Slash' }
    : { symbol: t.symbol, name: t.name };
  // The page keeps the objects it gets from tokens(): sizes and prices change in place.
  const VIEW = TOKENS.map((t) => ({ key: t.key, ...tokenLabel(t), price: t.price, dp: t.dp, sizes: [...t.sizes] }));
  const syncView = () => TOKENS.forEach((t, i) => { VIEW[i].price = t.price; VIEW[i].sizes.splice(0, Infinity, ...t.sizes); });
  const listeners = new Set();
  const emit = (what) => listeners.forEach((fn) => fn(what));
  const tok = (k) => TOKENS.find((t) => t.key === k);
  // Tokens bought before on this pool join the list.
  const extraKey = `hyde.extra.${net.pool}`.toLowerCase();
  for (const t of store(extraKey) ?? []) {
    if (!/^0x[0-9a-f]{40}$/.test(t.address) || TOKENS.some((x) => x.address === t.address)) continue;
    TOKENS.push({ ...t, key: t.address, price: t.price ?? 0, sizes: [] });
    VIEW.push({ key: t.address, logo: null, ...tokenLabel(t), price: t.price ?? 0, dp: t.dp, sizes: [], address: t.address, launchpad: t.launchpad });
  }

  let sdk = null, pub = null, wallet = null, address = null, signer = null, browser = null, prover = null;
  let deskSeed = null; // hash of the key signature: seals the notes this browser keeps (cost basis, orders)
  let failNext = null, seq = 100;
  const priv = Object.fromEntries(TOKENS.map((t) => [t.key, 0]));
  const pubBal = Object.fromEntries(TOKENS.map((t) => [t.key, 0]));
  let accounts = [];
  let history = [];
  let directory = new Map();
  let timers = [];
  let lockInfo = null; // { hyde, sizes } of the lock module, once read
  const loadLocks = async () => (lockInfo ??= wallet?.locker && featureOn('locks') ? await wallet.lockTerms() : null);
  const hydeFree = () => (lockInfo && wallet ? human(wallet.balance(lockInfo.hyde), { decimals: 18 }) : 0);

  // ------------------------------------------------------------ reads
  // Reads go to the read-only node (5/s per visitor), then to the public node on error or 429.
  // Sends never use it: the wallet signs and sends through net.rpc.
  const PUBLIC_RPC = net.rpc ?? 'https://rpc.elysium.kinetiq.xyz';
  const READ_RPC = net.readRpc ?? (Number(net.chainId) === 99901 ? 'https://api.femtos.xyz/v1/elysium/rpc' : null);
  let readOffUntil = 0, nextSlot = 0, rpcId = 0;
  const slot = async () => { const now = Date.now(), at = Math.max(now, nextSlot); nextSlot = at + 220; if (at > now) await sleep(at - now); };
  async function rpcPost(url, method, params) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
    if (!r.ok) throw Object.assign(new Error('rpc ' + r.status), { soft: true });
    const j = await r.json();
    if (j.error) {
      const busy = j.error.code === -32005 || j.error.code === 429 || j.error.code === -32603;
      throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data, soft: busy });
    }
    return j.result;
  }
  const readEth = {
    async request({ method, params = [] }) {
      if (READ_RPC && Date.now() >= readOffUntil) {
        try { await slot(); return await rpcPost(READ_RPC, method, params); }
        catch (e) { if (!e.soft && e.code != null) throw e; readOffUntil = Date.now() + 30e3; }
      }
      return rpcPost(PUBLIC_RPC, method, params);
    },
  };
  let reader = null;

  // ------------------------------------------------------------ helpers

  const load = () => (sdk ??= import(net.sdkUrl ?? new URL('../../sdk/dist/hyde-sdk.js', import.meta.url).href).then((m) => {
    reader = new m.BrowserProvider(readEth, Number(net.chainId));
    return (sdk = m);
  }));
  const units = (v, t) => sdk.parseUnits(Number(v).toFixed(Math.min(t.decimals, 12)), t.decimals);
  const human = (x, t) => Number(sdk.formatUnits(x, t.decimals));
  const histKey = () => `hyde.history.${net.pool}.${address}`.toLowerCase();
  const acctKey = () => `hyde.accounts.${net.pool}.${address}`.toLowerCase();
  const saveHistory = () => store(histKey(), history.filter((e) => e.kind !== 'deposit'));

  function fail(e) {
    if (e instanceof HydeError) return e;
    const code = e?.code;
    if (code === 'ACTION_REJECTED' || code === 4001 || e?.info?.error?.code === 4001) return new HydeError('rejected', MESSAGES.rejected);
    if (code === 'funds' || code === 'INSUFFICIENT_FUNDS') return new HydeError('funds', 'Not enough balance.');
    if (code === 'input') return new HydeError('input', e.message);
    if (/^The fee looks wrong/.test(String(e?.message))) return new HydeError('network', 'Network fee is unusually high. Try again in a minute.');
    if (code === 'rejected') return new HydeError('network', MESSAGES.refused);
    return new HydeError('network', MESSAGES.network);
  }
  function injected() {
    if (failNext) { const c = failNext; failNext = null; throw new HydeError(c, MESSAGES[c] ?? MESSAGES.network); }
  }
  function requireWallet() { if (!address) throw new HydeError('input', 'Connect a wallet first.'); }
  function addEntry(e) {
    const entry = { id: String(++seq) + '-' + Date.now().toString(36), at: Date.now(), ...e };
    history.unshift(entry); saveHistory(); emit('history');
    return entry;
  }
  function update(entry, patch) { Object.assign(entry, patch); saveHistory(); emit('history'); }

  function refreshPriv() {
    if (!wallet) return;
    for (const t of TOKENS) priv[t.key] = human(wallet.balance(t.address), t);
  }
  function refreshSizes(w) {
    for (const t of TOKENS) t.sizes = w.depositSizes(t.address).map((x) => human(x, t));
    syncView();
  }
  const totalUsd = () => TOKENS.reduce((a, t) => a + priv[t.key] * t.price, 0);
  // Deposits and sale outputs still in the guard window: [{ symbol, amount, readyAt }], soonest first.
  const arriving = () => (wallet ? wallet.pendingDeposits() : []).map((d) => {
    const t = TOKENS.find((x) => BigInt(x.address) === BigInt(d.token));
    return t && { key: t.key, symbol: t.symbol, amount: human(d.amount, t), readyAt: d.readyAt };
  }).filter(Boolean).sort((a, b) => a.readyAt - b.readyAt);

  // A sale output in HYPE or USDC must fit the pool's ceiling for one such note (in token units, or null).
  async function ceilingOf(t) {
    if (!reader || !net.pool) return null;
    const c = new sdk.Contract(net.pool, ['function maxModuleDepositValue() view returns (uint256)', 'function valueWeight(address) view returns (uint256)'], reader);
    const [max, w] = await Promise.all([c.maxModuleDepositValue(), c.valueWeight(t.address)]);
    return max > 0n && w > 0n ? (max * 10n ** 18n) / w : null;
  }
  // One line when the quoted output (plus 1 % for a better fill) is over the ceiling.
  async function overCeiling(out, t) {
    const max = await ceilingOf(t).catch(() => null);
    if (max == null || (out * 101n) / 100n <= max) return null;
    return `Sell less: one sale brings back up to ${Number(human(max, t).toFixed(t.dp))} ${t.symbol}.`;
  }

  async function refreshPrices() {
    if (net.prices) return;
    try {
      const r = await fetch(net.pricesUrl ?? 'https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"type":"allMids"}' });
      const mids = await r.json();
      for (const t of TOKENS) if (!t.launchpad && t.key === t.symbol && mids[t.symbol] != null) t.price = Number(mids[t.symbol]);
      syncView();
      emit('balances');
    } catch {}
  }

  async function refreshDirectory() {
    try {
      const { entries } = await new sdk.IndexerClient(net.indexer).directory();
      const ok = new Map();
      for (const e of entries) if (sdk.parseReceiveAddress(e.hyde)) ok.set(e.address.toLowerCase(), e.hyde);
      directory = ok;
    } catch {}
  }

  async function syncAll() {
    const w = wallet ?? pub;
    if (!w) return;
    await w.sync();
    refreshSizes(w);
    if (wallet) {
      refreshPriv();
      // deposits found on chain are the history of deposits, on any device
      const deps = [...wallet.deposits.values()].filter((d) => !d.module).map((d) => {
        const t = TOKENS.find((x) => BigInt(x.address) === BigInt(d.token));
        return t && { id: 'd' + d.id, at: d.time || Date.now(), kind: 'deposit', token: t.key, amount: human(d.amount, t), status: d.status === 'released' ? 'done' : d.status === 'pending' ? 'pending' : 'error', ...(d.status === 'pending' ? { readyAt: d.readyAt } : {}) };
      }).filter(Boolean);
      history = [...deps, ...history.filter((e) => e.kind !== 'deposit')].sort((a, b) => b.at - a.at);
      // a sale whose output waited (also after a reload): done once that output is released
      for (const e of history) {
        const d = e.dep != null && e.status === 'pending' ? wallet.deposits.get(e.dep) : null;
        if (d && d.status !== 'pending') { e.status = d.status === 'released' ? 'done' : 'error'; delete e.readyAt; saveHistory(); }
      }
      emit('history');
    }
    emit('balances');
  }

  async function refreshPublic() {
    if (!reader || !address) return;
    await Promise.all(TOKENS.map(async (t) => {
      const v = BigInt(t.address) === 0n ? await reader.getBalance(address)
        : await new sdk.Contract(t.address, ['function balanceOf(address) view returns (uint256)'], reader).balanceOf(address);
      pubBal[t.key] = human(v, t);
    }));
  }

  async function ensureChain(eth) {
    const want = '0x' + BigInt(net.chainId).toString(16);
    if ((await eth.request({ method: 'eth_chainId' })) === want) return;
    try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want }] }); }
    catch (e) {
      if (e?.code !== 4902) throw e;
      await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: want, chainName: 'Elysium', rpcUrls: [PUBLIC_RPC], nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 } }] });
    }
  }

  async function loadAccounts() {
    const n = store(acctKey()) ?? 0;
    const list = [];
    // Accounts opened in another browser are not counted here: look past the count until one was never used,
    // so they show, and a new account never reuses one that exists.
    for (let i = 1; i <= n + 20; i++) {
      const a = wallet.account(i);
      let balance = 0, pnl = 0, seen = false;
      try {
        const r = await fetch(net.accountsUrl ?? 'https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'clearinghouseState', user: a.address }) });
        const s = await r.json();
        balance = Number(s?.marginSummary?.accountValue ?? 0);
        pnl = (s?.assetPositions ?? []).reduce((x, p) => x + Number(p?.position?.unrealizedPnl ?? 0), 0);
        seen = balance > 0 || (s?.assetPositions ?? []).length > 0;
      } catch {}
      if (i > n && !seen) {
        const [sent, held] = await Promise.all([reader.getTransactionCount(a.address).catch(() => 0), reader.getBalance(a.address).catch(() => 0n)]);
        if (!(sent > 0 || held > 0n)) break;
      }
      list.push({ n: i, address: a.address, balance, pnl, funding: false });
    }
    if (list.length > n) store(acctKey(), list.length);
    accounts = list;
    emit('accounts');
  }

  // ---- back to the private balance (see client.moveBack)
  const RELAY = 'https://api.relay.link';
  const usdcAt = (who) => new sdk.Contract(tok('USDC').address, ['function balanceOf(address) view returns (uint256)'], reader).balanceOf(who);
  async function relayBackQuote(who, usd) {
    const r = await fetch(RELAY + '/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      user: who, recipient: who, originChainId: 1337, destinationChainId: Number(net.chainId),
      originCurrency: '0x00000000000000000000000000000000', destinationCurrency: tok('USDC').address,
      amount: String(BigInt(Math.floor(Number(usd) * 1e6)) * 100n), tradeType: 'EXACT_INPUT' }) }).catch(() => null); // Hyperliquid USDC: 8 decimals
    const q = (await r?.json().catch(() => null)) ?? {};
    if (!q.steps) throw new HydeError('network', /amount|small|low/i.test(q.message ?? '') ? 'This amount is too small to move. Try more.' : 'The transfer from Hyperliquid failed. Try again.');
    return q;
  }
  // Runs the steps of a Hyperliquid quote: an EIP-712 nonce mapping posted to Relay, then a sendAsset on Hyperliquid
  // with the same nonce (docs.relay.link, Hyperliquid support). Both signed by the account key. Resolves once Relay fills.
  async function relayBack(n, q) {
    const key = wallet.account(n).privateKey;
    const me = new sdk.Wallet(key);
    const hl = (await import('./hl.js')).createHL({ key });
    const bad = () => new HydeError('network', 'The transfer from Hyperliquid failed. Try again.');
    let check = null;
    for (const st of q.steps) for (const it of st.items ?? []) {
      if (it.status === 'complete') continue;
      const d = it.data ?? {};
      if (d.sign && d.post) {
        const types = { ...d.sign.types }; delete types.EIP712Domain;
        const sig = await me.signTypedData(d.sign.domain, types, d.sign.value);
        const u = new URL(RELAY + d.post.endpoint); u.searchParams.set('signature', sig);
        const r = await fetch(u, { method: d.post.method ?? 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d.post.body) }).catch(() => null);
        if (!r?.ok) throw bad();
      } else if (d.action?.type === 'sendAsset') {
        await hl.sendAssetAs(d.action.parameters, d.nonce ?? d.action.parameters.nonce).catch(() => { throw bad(); });
        check = it.check?.endpoint ?? null;
      } else throw bad();
    }
    for (let end = Date.now() + 10 * 60e3; check && Date.now() < end; await sleep(3000)) {
      const s = await fetch(RELAY + check).then((r) => r.json()).catch(() => ({}));
      if (s.status === 'success') return;
      if (s.status === 'failure' || s.status === 'refund') throw bad();
    }
  }
  async function waitUsdc(who, want) {
    for (let end = Date.now() + 15 * 60e3; BigInt(await usdcAt(who)) < want;) {
      if (Date.now() > end) throw new HydeError('network', 'The transfer is slow. It goes on next time you open Slash.');
      await sleep(4000);
    }
  }
  // Accounts with a move back to finish, kept until done so a closed tab picks it up again.
  const backKey = () => `hyde.back.${net.pool}.${address}`.toLowerCase();
  function backFlags(n, on) {
    const all = store(backKey()) ?? {};
    if (n == null) return all;
    if (on) all[n] = 1; else delete all[n];
    store(backKey(), all);
    return all;
  }
  const backing = new Map();
  function driveBack(n, onStatus) {
    if (backing.has(n)) return backing.get(n);
    const t = tok('USDC'), me = wallet.account(n), sizes = wallet.depositSizes(t.address);
    const mark = (back) => { const a = accounts.find((x) => x.n === n); if (a) { if (back) a.back = back; else delete a.back; emit('accounts'); } };
    const p = (async () => {
      const { pieces } = planBack(BigInt(await usdcAt(me.address)), sizes);
      if (!pieces.length) { backFlags(n, false); onStatus?.({ state: 'done', id: null, total: 0 }); return null; }
      const total = pieces.length;
      const entry = addEntry({ kind: 'back', token: 'USDC', amount: human(pieces.reduce((a, b) => a + b, 0n), t), account: n, status: 'pending', wave: total > 1 ? { sent: 0, total } : null });
      onStatus?.({ state: 'pending', id: entry.id, total });
      mark({ sent: 0, total });
      const signer = new sdk.Wallet(me.privateKey, reader);
      try {
        for (let i = 0; i < total; i++) {
          if (i > 0) await sleep(jitter(...net.sendGapMs));
          injected();
          // USDC on Elysium has permit (EIP-2612), not receiveWithAuthorization: the account needs no gas
          await wallet.depositGasless({ signer, token: t.address, amount: pieces[i], method: 'permit' });
          await syncAll().catch(() => {});
          refreshPriv(); emit('balances');
          mark(i + 1 === total ? null : { sent: i + 1, total });
          update(entry, { status: i + 1 === total ? 'done' : 'wave', wave: total > 1 ? { sent: i + 1, total } : null });
          onStatus?.(i + 1 === total ? { state: 'done', id: entry.id } : { state: 'wave', id: entry.id, sent: i + 1, total });
        }
        backFlags(n, false);
        return { ...entry };
      } catch (e) {
        const err = fail(e);
        mark(null); update(entry, { status: 'error' });
        throw err;
      }
    })().finally(() => backing.delete(n));
    backing.set(n, p);
    return p;
  }

  // Claims the tranches of a swap once their batch is done, then marks the swap done.
  const claiming = new Set();
  function claimWhenDone(entry, onStatus) {
    if (claiming.has(entry.id) || !entry.leaves?.length) return;
    claiming.add(entry.id);
    const to = tok(entry.toToken);
    const run = async () => {
      for (;;) {
        if (!wallet) return;
        try {
          await syncAll();
          const mine = wallet.orderList().filter((o) => entry.leaves.includes(o.leaf));
          if (mine.length === entry.leaves.length && mine.every((o) => o.state !== 'open')) {
            let out = 0;
            for (const o of mine) {
              if (o.state === 'claimed') continue;
              const r = await wallet.claim(o);
              out += human(r.amount, TOKENS.find((t) => BigInt(t.address) === BigInt(r.token)) ?? to);
            }
            refreshPriv(); emit('balances');
            update(entry, { status: 'done', ...(out > 0 ? { outAmount: Math.round(out * 10 ** to.dp) / 10 ** to.dp } : {}) });
            onStatus?.({ state: 'done', id: entry.id });
            return;
          }
        } catch (e) {
          if (fail(e).code === 'input') { update(entry, { status: 'error' }); onStatus?.({ state: 'error', id: entry.id, code: 'input', message: fail(e).message }); return; }
        }
        await sleep(30000);
      }
    };
    run().finally(() => claiming.delete(entry.id));
  }

  // The addresses the wallet may pay into come with the page, and the wallet checks each one against the pool.
  const modules = () => ({ ...(net.buy ? { buy: net.buy } : {}), ...(net.swap ? { swap: net.swap } : {}), ...(net.coreBridge ? { coreBridge: net.coreBridge } : {}), ...(net.locker ? { locker: net.locker } : {}) });
  // The highest network fee the wallet signs, per token: about five times the usual one.
  const MAX_FEE = { HYPE: '0.01', USDC: '0.75' };
  // The private account of a link: keys from its 32-byte seed, shaped as the 65 bytes of a signature.
  const linkWallets = new Map();
  async function linkWallet(seed) {
    await load();
    const id = Array.from(seed, (b) => b.toString(16).padStart(2, '0')).join('');
    if (linkWallets.has(id)) return linkWallets.get(id);
    const tag = new TextEncoder().encode('hyde link v1:');
    const h = new Uint8Array(await crypto.subtle.digest('SHA-512', new Uint8Array([...tag, ...seed])));
    const sig = '0x' + Array.from([...h, 27], (b) => b.toString(16).padStart(2, '0')).join('');
    prover ??= sdk.createProver({ wasm: net.wasm, zkey: net.zkey, workerUrl: net.workerUrl, snarkjsUrl: net.snarkjsUrl });
    const lw = sdk.HydeWallet.fromSignature(sig, { pool: net.pool, chainId: net.chainId, indexer: net.indexer, relayer: net.relayer, prover, provider: reader, ...modules(), maxPrice: maxPrice() });
    linkWallets.set(id, lw);
    return lw;
  }
  const maxPrice = () => net.maxPrice ??Object.fromEntries(TOKENS.filter((t) => t.key === t.symbol && MAX_FEE[t.symbol]).map((t) => [t.address, sdk.parseUnits(MAX_FEE[t.symbol], t.decimals).toString()]));

  function startTimers() {
    stopTimers();
    timers.push(setInterval(() => syncAll().catch(() => {}), 30000));
    timers.push(setInterval(() => refreshPrices(), 60000));
    timers.push(setInterval(() => refreshDirectory(), 60000));
  }
  function stopTimers() { timers.forEach(clearInterval); timers = []; }

  // Public data (sizes, pool balance per token) before any wallet connects.
  load().then(async () => {
    pub = sdk.HydeWallet.readOnly({ pool: net.pool, chainId: net.chainId, indexer: net.indexer, relayer: net.relayer, provider: reader, ...modules(), maxPrice: maxPrice() });
    await Promise.all([syncAll(), refreshPrices(), refreshDirectory()]);
    emit('balances');
  }).catch(() => {});

  // ------------------------------------------------------------ private buy and sell
  const BUY_FEE = 0.003; // docs/TOKEN.md "Private swap"
  const PAY = ['HYPE', 'USDC'];
  const ROUTE = net.routeUrl ?? '/api/route';
  // A launch curve route names its curve contract; the venue is that contract's adapter.
  const curveAdapters = Object.fromEntries(Object.entries(net.curves ?? {}).map(([c, a]) => [c.toLowerCase(), a]));
  const venueOf = (rt) => (rt ? rt.venue ?? curveAdapters[String(rt.curve ?? '').toLowerCase()] ?? null : null);
  const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || '').trim());
  const launchDp = (p) => (p > 0 && p < 0.01 ? 0 : p < 1 ? 2 : 3);
  const sameAddr = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const byAddr = (a) => TOKENS.find((x) => sameAddr(x.address, a));
  let topTokens = [];
  async function route(params) {
    const r = await fetch(ROUTE + '?' + new URLSearchParams(params), { headers: { accept: 'application/json' } });
    if (r.status === 404) return null;
    if (!r.ok) throw new HydeError('network', MESSAGES.network);
    return r.json();
  }
  // Coins held privately but bought in another browser are not in this browser's list: they join it here,
  // so the balance and the portfolio show them on every device.
  async function adoptHeld() {
    const w = wallet, seen = new Set();
    for (const n of w.owned.values()) {
      if (n.spentAt != null || !(BigInt(n.amount ?? 0) > 0n)) continue;
      const a = '0x' + BigInt(n.token).toString(16).padStart(40, '0');
      if (seen.has(a) || byAddr(a)) continue;
      seen.add(a);
      const f = await client.findToken(a).catch(() => null);
      if (w !== wallet) return;
      if (f?.token?.symbol) register({ launchpad: 'Elysium', ...f.token, address: a }, f.token.priceUsd);
    }
    if (seen.size) { refreshPriv(); syncView(); emit('balances'); }
  }
  // The token joins the token list and the private balance, once.
  function register(t, priceUsd) {
    const have = byAddr(t.address);
    if (have) { if (priceUsd > 0) { have.price = priceUsd; syncView(); } return have; }
    const price = priceUsd ?? topTokens.find((x) => sameAddr(x.address, t.address))?.priceUsd ?? 0;
    const row = { key: t.address.toLowerCase(), symbol: t.symbol, name: t.name, address: t.address.toLowerCase(), decimals: Number(t.decimals ?? 18), dp: launchDp(price), price, sizes: [], launchpad: t.launchpad };
    TOKENS.push(row);
    VIEW.push({ key: row.key, logo: null, ...tokenLabel(row), price, dp: row.dp, sizes: [], address: row.address, launchpad: row.launchpad });
    priv[row.key] = 0; pubBal[row.key] = 0;
    store(extraKey, TOKENS.filter((x) => x.launchpad).map(({ symbol, name, address, decimals, dp, price: pr, launchpad }) => ({ symbol, name, address, decimals, dp, price: pr, launchpad })));
    return row;
  }
  // What the user does next when a private buy or sell does not go through. The note stays unspent.
  function buyFail(e) {
    const why = String(e?.reason ?? '');
    if (why === 'revert:SlippageTooHigh' || why === 'revert:PartialFill' || why === 'price') return new HydeError('slippage', 'The price moved: raise the slippage and try again.');
    if (why === 'expired' || why === 'revert:Expired') return new HydeError('expired', 'This order ran out of time: try again.');
    if (why === 'revert:BadTransferIn') return new HydeError('input', 'Pick another token: this one takes a fee on each move.');
    return fail(e);
  }
  // At least 0.2 %: the relayer refuses a quote within 0.1 % of the minimum (the next price move reverts it).
  const slipBps = (slippage) => BigInt(Math.round(Math.min(50, Math.max(0.2, Number(slippage) || 0)) * 100));
  // The route and quote of one side. The fee leaves on top of the swapped amount.
  async function routeFor({ side, token, pay, amount }) {
    await load();
    const p = tok(pay);
    const tIn = side === 'sell' ? byAddr(token.address) : p;
    if (!p || !tIn) return null;
    // The swapped part plus its fees is the typed amount at most, so Max spends the whole note.
    // The typed amount comes from a rounded number: never above the private balance (Max).
    let all = units(amount, tIn);
    if (wallet) { const have = wallet.balance(tIn.address); if (all > have) all = have; }
    let base = (all * 1000n) / BigInt(Math.round((1 + BUY_FEE) * 1000));
    if (wallet) {
      const fee = await wallet.quote(tIn.address, 'buy', base).then((q) => q.fee, () => wallet.protocolFee(tIn.address, 'buy', base));
      base = all - fee;
    }
    if (base <= 0n) return null;
    const res = await route({ token: token.address, side, pay, amount: base.toString() });
    return res && { p, tIn, base, res };
  }

  // The fee a sale of routeFor result r pays out of its output (0 when the token pays it itself).
  async function outFeeOf(r) {
    const w = wallet ?? pub;
    if (!w?.relayer) return 0n;
    const info = w.relayer._info ?? (await w.relayer.info());
    return saleOutFee(info.fees, r.tIn.address, r.p.address);
  }

  const toBase = (amount, token) => { const t = tok(token); return t && sdk ? units(amount, t) : null; };

  // ------------------------------------------------------------ market data (candles of the token's main pool)
  const routes = new Map(); // token -> { at, p }
  // The route of a 1-unit buy, in the pay token the pool trades against (kept 15 s).
  function marketRoute(a, fresh = false) {
    const hit = routes.get(a);
    if (hit && (!fresh || Date.now() - hit.at < 15e3)) return hit.p;
    const p = (async () => {
      await load();
      let payKey = 'HYPE';
      let res = await route({ token: a, side: 'buy', pay: 'HYPE', amount: units(1, tok('HYPE')).toString() });
      if (res?.pay === 'USDC' && tok('USDC')) { payKey = 'USDC'; res = await route({ token: a, side: 'buy', pay: 'USDC', amount: units(1, tok('USDC')).toString() }); }
      return res && { ...res, payKey, oneIn: 1 };
    })();
    routes.set(a, { at: Date.now(), p });
    p.catch(() => routes.delete(a));
    return p;
  }
  // Candles of a token: { bars: [{ t, o, h, l, c, v }] in USD newest last, day? } (kept 10 s per interval).
  // day (5-minute candles only): { change24h, volume24h, startedAt }, see /api/route.
  const candleMemo = new Map(); // token|interval -> { at, p }
  function candlesOf(a, tf) {
    const k = a + '|' + tf, hit = candleMemo.get(k);
    if (hit && Date.now() - hit.at < 10e3) return hit.p;
    const p = route({ candles: a, tf }).then((r) => ({ bars: r?.bars ?? [], day: r?.day ?? null }));
    candleMemo.set(k, { at: Date.now(), p });
    p.catch(() => candleMemo.delete(k));
    return p;
  }

  // ------------------------------------------------------------ client

  const client = {
    tokens: () => VIEW,
    batchInterval: BATCH_MS,
    yieldRate: () => null, // no live yield yet
    nextBatchAt: () => Math.ceil((Date.now() + 1) / BATCH_MS) * BATCH_MS,

    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    async connect() {
      try {
        injected();
        await load();
        const eth = opts.ethereum ?? globalThis.ethereum;
        if (!eth) throw new HydeError('input', 'Install a wallet first.');
        await eth.request({ method: 'eth_requestAccounts' });
        await ensureChain(eth);
        browser = new sdk.BrowserProvider(eth);
        signer = await browser.getSigner();
        address = await signer.getAddress();
        const signature = await signer.signMessage(sdk.keyMessage(net.pool, net.chainId));
        deskSeed = globalThis.crypto?.subtle ? await crypto.subtle.digest('SHA-256', new TextEncoder().encode('hyde-desk:' + signature)) : null;
        prover ??= sdk.createProver({ wasm: net.wasm, zkey: net.zkey, workerUrl: net.workerUrl, snarkjsUrl: net.snarkjsUrl });
        wallet = sdk.HydeWallet.fromSignature(signature, { pool: net.pool, chainId: net.chainId, indexer: net.indexer, relayer: net.relayer, prover, provider: reader, ...modules(), maxPrice: maxPrice() });
        const kcv = `hyde.kcv.${net.pool}.${address}`.toLowerCase();
        const seen = store(kcv);
        if (seen && seen !== wallet.keyCheck()) { wallet = null; address = null; throw new HydeError('rejected', 'This wallet signed differently. Use the wallet you used before.'); }
        store(kcv, wallet.keyCheck());
        history = store(histKey()) ?? [];
        await Promise.all([syncAll(), refreshPublic(), loadAccounts()]);
        await loadLocks().catch(() => {});
        startTimers();
        for (const e of history) if (e.kind === 'swap' && e.status === 'in-batch') claimWhenDone(e);
        for (const n of Object.keys(backFlags())) driveBack(Number(n)).catch(() => {});
        adoptHeld().catch(() => {});
        // Publish the private address once, so others can send to this wallet by its address.
        if (!directory.has(address.toLowerCase())) wallet.publishAddress(signer).then(refreshDirectory).catch(() => {});
        emit('connect');
        return { address };
      } catch (e) { address = null; wallet = null; throw fail(e); }
    },

    async disconnect() { address = null; deskSeed = null; wallet = null; signer = null; stopTimers(); emit('connect'); },
    address: () => address,

    async balances() {
      requireWallet();
      try { await Promise.all([syncAll(), refreshPublic()]); } catch (e) { throw fail(e); }
      return { tokens: TOKENS.map((t) => ({ key: t.key, symbol: tokenLabel(t).symbol, amount: priv[t.key], usd: priv[t.key] * t.price })), wallet: { ...pubBal }, totalUsd: totalUsd(), apy: null, earnedToday: null };
    },
    snapshot() { return { priv: { ...priv }, arriving: arriving(), wallet: { ...pubBal }, totalUsd: totalUsd(), apy: null, earnedToday: null, ...(lockInfo ? { hyde: hydeFree() } : {}) }; },

    async accounts() { requireWallet(); await loadAccounts(); return accounts.map((a) => ({ ...a })); },
    async history() { requireWallet(); return history.map((e) => ({ ...e })); },
    accountsNow: () => accounts.map((a) => ({ ...a })),
    // The key of a Hyde account, for the trading view and for export. Never stored or sent.
    accountKey(n) { requireWallet(); return wallet.account(n).privateKey; },
    // Public deposit address (release flag 'receiveAddr'), config net.receive = { factory, implementation }.
    // { address, arrivals: [{ key, symbol, amount, moving, left, setAside }] }, or null when it is not set up.
    async receiveInfo() {
      requireWallet();
      await load();
      const r = net.receive;
      if (!r?.factory || !r?.implementation || !wallet?.canSpend) return null;
      const { address: fwd } = sdk.receiveAddressOf(wallet.keys, r);
      const list = await sdk.pendingSweeps(reader, { factory: r.factory, forwarder: fwd, tokens: TOKENS.filter((t) => t.key === t.symbol).map((t) => t.address) });
      const arrivals = list.map((p) => {
        const t = TOKENS.find((x) => x.address === p.token.toLowerCase());
        return { key: t.key, symbol: t.symbol, amount: human(p.balance, t), moving: human(p.pieces.reduce((a, b) => a + b, 0n), t), left: human(p.leftover, t), setAside: human(p.setAside, t) };
      });
      return { address: fwd, arrivals };
    },
    historyNow: () => history.map((e) => ({ ...e })),

    anonymity(amount, token) {
      const w = wallet ?? pub;
      const base = w && amount > 0 ? toBase(amount, token) : null;
      if (base == null) return { level: 'good', parts: 1, share: 0 };
      const r = w.anonymity(base, tok(token).address);
      return { level: r.level, parts: r.parts, share: r.share };
    },
    waveParts(amount, token) { return Math.min(5, Math.max(2, client.anonymity(amount, token).parts + 1)); },

    // Which actions are open on this network. Null until a wallet is connected.
    features() {
      if (!wallet) return null;
      return { swap: wallet.pairList().length > 0, trade: true, lock: !!wallet.locker && featureOn('locks') };
    },

    // What a send or a withdrawal costs, in the token itself: `flat` per action, `rate` of the amount,
    // and `max`, the most that can leave with the cost paid on top. Rounded against the user, so Max always goes through.
    async cost({ kind, token, parts = 1 }) {
      const t = tok(token);
      if (!wallet || !t) return null;
      const n = BigInt(Math.max(1, parts | 0));
      const notes = wallet.notes(t.address);
      const have = notes.reduce((a, x) => a + x.amount, 0n);
      const ask = (action) => wallet.quote(t.address, action, 0n).then((q) => q.fee, (e) => { throw fail(e); });
      const move = await ask('transfer');
      const one = kind === 'send' ? move : await ask(kind === 'stake' ? 'stake' : 'withdraw');
      // Joining more than two pieces of balance, or cutting a split withdrawal, takes one private move each.
      const extra = BigInt(Math.max(0, notes.length - 2)) + (kind === 'withdraw' && n > 1n ? n : 0n);
      const flat = one * n + move * extra;
      const rate = kind === 'send' ? 0n : wallet.protocolFee(t.address, kind === 'stake' ? 'stake' : 'withdraw', 10000n); // in 1/10,000
      let max = have > flat ? ((have - flat) * 10000n) / (10000n + rate) : 0n;
      if (max > 0n) max -= 1n;
      const down = (x) => Math.floor(human(x, t) * 10 ** t.dp) / 10 ** t.dp;
      return { flat: human(flat, t), rate: Number(rate) / 10000, max: down(max) };
    },

    quote({ from, to, amount }) {
      const a = tok(from), b = tok(to);
      if (!a || !b || !(amount > 0) || !b.price) return 0;
      return Math.round(((amount * a.price) / b.price) * 0.999 * 10 ** b.dp) / 10 ** b.dp;
    },

    resolve(input) {
      const v = String(input || '').trim();
      if (typeof sdk?.parseReceiveAddress === 'function' && sdk.parseReceiveAddress(v)) return { ok: true, address: v };
      if (/^0x[0-9a-fA-F]{40}$/.test(v)) {
        const hyde = directory.get(v.toLowerCase());
        return hyde ? { ok: true, address: v, hyde } : { ok: false };
      }
      return { ok: false };
    },

    async deposit({ token, size }, { onStatus } = {}) {
      requireWallet();
      const t = tok(token);
      if (!t) throw new HydeError('input', 'Pick a token.');
      if (pubBal[token] < size) throw new HydeError('funds', `Not enough ${t.symbol} in your wallet.`);
      let entry = null;
      try {
        injected();
        const r = await wallet.deposit({ signer, token: t.address, amount: units(size, t), onStatus: (s) => { if (s.state === 'signing') onStatus?.({ state: 'signing' }); } });
        await syncAll();
        entry = history.find((e) => e.id === 'd' + r.id) ?? addEntry({ kind: 'deposit', token, amount: size, status: 'pending' });
        onStatus?.({ state: 'pending', id: entry.id });
        refreshPublic().then(() => emit('balances'));
        const settle = wallet.waitReleased(r.id, { timeoutMs: 8 * 86400e3, pollMs: 5000 }).then(async (st) => {
          await syncAll();
          const e = history.find((x) => x.id === entry.id) ?? entry;
          if (st === 'released') onStatus?.({ state: 'done', id: e.id });
          else onStatus?.({ state: 'error', id: e.id, code: 'rejected', message: 'This deposit goes back to your wallet.' });
        });
        // Wait for release when the window is short; otherwise return while it settles.
        if (r.readyAt && r.readyAt - Date.now() < net.releaseWaitMs) await settle;
        return history.find((x) => x.id === entry.id) ?? entry;
      } catch (e) {
        const err = fail(e);
        if (entry) update(entry, { status: 'error' });
        throw err;
      }
    },

    async send({ to, token, amount, parts = 1 }, { onStatus } = {}) {
      requireWallet();
      const r = client.resolve(to);
      if (!r.ok) throw new HydeError('input', 'Enter an address or a name.');
      const t = tok(token);
      if (priv[token] < amount) throw new HydeError('funds', `Not enough ${t?.symbol ?? token}.`);
      const total = Math.min(5, Math.max(1, parts | 0));
      onStatus?.({ state: 'signing' });
      const entry = addEntry({ kind: 'send', token, amount, to: r.address, status: 'pending', wave: total > 1 ? { sent: 0, total } : null });
      onStatus?.({ state: 'pending', id: entry.id });
      const pieces = total > 1 ? sdk.waveParts(units(amount, t), total, wallet.depositSizes(t.address)) : [units(amount, t)];
      const run = async () => {
        for (let i = 0; i < pieces.length; i++) {
          if (i > 0) await sleep(jitter(...net.sendGapMs));
          injected();
          const res = await wallet.transfer({ to: r.hyde ?? r.address, token: t.address, amount: pieces[i] });
          // Proof of payment (flag receipts): the opening of each note paid, kept with the send in this browser.
          if (res?.receipt) update(entry, { receipts: [...(entry.receipts ?? []), { a: String(res.receipt.amount), t: res.receipt.token, k: String(res.receipt.pubkey), b: String(res.receipt.blinding) }] });
          refreshPriv(); emit('balances');
          const last = i === pieces.length - 1;
          update(entry, { status: last ? 'done' : 'wave', wave: total > 1 ? { sent: i + 1, total: pieces.length } : null });
          onStatus?.(last ? { state: 'done', id: entry.id } : { state: 'wave', id: entry.id, sent: i + 1, total: pieces.length });
        }
        return entry;
      };
      return run().catch((e) => { const err = fail(e); update(entry, { status: 'error' }); throw err; });
    },

    // Proof of payment (flag receipts). rc = { to, items: [{ a, t, k, b }] } from a send of this browser.
    // Checks that each note is in the pool, and that it pays the address named in the proof.
    async receiptCheck(rc) {
      try {
        await load();
        const w = wallet ?? (pub ??= sdk.HydeWallet.readOnly({ pool: net.pool, chainId: net.chainId, indexer: net.indexer, relayer: net.relayer, provider: reader, ...modules(), maxPrice: maxPrice() }));
        await w.sync();
        const to = String(rc?.to ?? '');
        let hy = /^hyde:/i.test(to) ? to : null;
        if (!hy && /^0x[0-9a-fA-F]{40}$/.test(to)) { if (!directory.has(to.toLowerCase())) await refreshDirectory().catch(() => {}); hy = directory.get(to.toLowerCase()) ?? null; }
        const pk = hy ? sdk.parseReceiveAddress(hy)?.pubkey : null;
        const items = Array.isArray(rc?.items) ? rc.items.slice(0, 10) : [];
        let found = 0, total = 0n, t = null;
        for (const it of items) {
          if (pk == null || BigInt(it.k) !== pk) continue;
          if (!w.hasReceipt({ amount: it.a, token: it.t, pubkey: it.k, blinding: it.b })) continue;
          const tt = TOKENS.find((x) => BigInt(x.address) === BigInt(it.t));
          if (t && tt !== t) continue;
          t = tt; found++; total += BigInt(it.a);
        }
        return { ok: found > 0 && found === items.length, found, parts: items.length, amount: t ? human(total, t) : 0, token: t?.key ?? null, symbol: t?.symbol ?? '', to };
      } catch (e) { throw fail(e); }
    },

    // Money in a link (flag claimLinks). The link holds its own private account, made from `seed` (32 random
    // bytes that live only in the link). Each share is one note of share + the fee of one private claim,
    // so a claim into a private balance gets the share in full.
    async linkFee(token) {
      const t = tok(token);
      if (!t || !wallet) return null;
      // per share: the claim fee it carries, plus the fee of the send that fills it
      const q = await wallet.quote(t.address, 'transfer', 0n).catch(() => null);
      return q ? human(2n * q.fee, t) : null;
    },
    async linkFund({ seed, token, amount, shares = 1 }, { onStatus } = {}) {
      requireWallet();
      const t = tok(token);
      if (!t) throw new HydeError('input', 'Pick a token.');
      const n = Math.min(20, Math.max(1, shares | 0));
      const lw = await linkWallet(seed);
      const { fee } = await wallet.quote(t.address, 'transfer', 0n).catch((e) => { throw fail(e); });
      const per = units(amount / n, t) + fee;
      if ((per + fee) * BigInt(n) > wallet.balance(t.address)) throw new HydeError('funds', `Not enough ${t.symbol}.`);
      onStatus?.({ state: 'signing' });
      const entry = addEntry({ kind: 'send', token, amount, to: n > 1 ? `A link, ${n} shares` : 'A link', status: 'pending', wave: n > 1 ? { sent: 0, total: n } : null });
      onStatus?.({ state: 'pending', id: entry.id });
      try {
        for (let i = 0; i < n; i++) {
          if (i > 0) await sleep(jitter(2e3, 6e3));
          injected();
          await wallet.transfer({ to: lw.address, token: t.address, amount: per });
          refreshPriv(); emit('balances');
          if (n > 1) { update(entry, { wave: { sent: i + 1, total: n } }); onStatus?.({ state: 'wave', id: entry.id, sent: i + 1, total: n }); }
        }
      } catch (e) { const err = fail(e); update(entry, { status: 'error' }); throw err; }
      update(entry, { status: 'done' });
      onStatus?.({ state: 'done', id: entry.id });
      return entry;
    },
    // What a link holds now: null when it is empty (claimed, taken back, or not arrived yet).
    async linkOpen(seed) {
      try {
        const lw = await linkWallet(seed);
        await lw.sync();
        for (const t of TOKENS) {
          const notes = lw.notes(t.address);
          if (!notes.length) continue;
          const { fee } = await lw.quote(t.address, 'transfer', 0n);
          const total = notes.reduce((a, x) => a + x.amount, 0n);
          const big = notes.reduce((a, x) => (x.amount > a ? x.amount : a), 0n);
          return { token: t.key, symbol: tokenLabel(t).symbol, shares: notes.length, share: human(big > fee ? big - fee : 0n, t), total: human(total - fee * BigInt(notes.length), t) };
        }
        return null;
      } catch (e) { throw fail(e); }
    },
    // Claims one share: into this wallet's private balance (to = 'me') or to any wallet address.
    // The fee comes out of the share, so the one who claims needs nothing.
    async linkClaim(seed, { to = 'me', all = false } = {}, { onStatus } = {}) {
      const lw = await linkWallet(seed);
      let got = 0, sym = '', key = null;
      try {
        await lw.sync();
        const t = TOKENS.find((x) => lw.notes(x.address).length);
        if (!t) throw new HydeError('input', 'This link is empty. Someone claimed it already.');
        key = t.key; sym = t.symbol;
        const mine = to === 'me';
        if (mine) requireWallet();
        else if (!/^0x[0-9a-fA-F]{40}$/.test(String(to))) throw new HydeError('input', 'Enter a wallet address.');
        const notes = lw.notes(t.address).slice().sort(() => Math.random() - 0.5);
        for (const note of all ? notes : notes.slice(0, 1)) {
          onStatus?.({ state: 'pending' });
          if (mine) {
            const { fee } = await lw.quote(t.address, 'transfer', 0n);
            if (note.amount <= fee) continue;
            await lw.transfer({ to: wallet.address, token: t.address, amount: note.amount - fee });
            got += human(note.amount - fee, t);
          } else {
            let { fee } = await lw.quote(t.address, 'withdraw', note.amount);
            const again = await lw.quote(t.address, 'withdraw', note.amount - fee);
            if (again.fee > fee) fee = again.fee;
            if (note.amount <= fee) continue;
            await lw.withdraw({ to, token: t.address, amount: note.amount - fee });
            got += human(note.amount - fee, t);
          }
        }
      } catch (e) { throw fail(e); }
      if (to === 'me') { await syncAll().catch(() => {}); emit('balances'); }
      onStatus?.({ state: 'done' });
      return { amount: got, token: key, symbol: sym };
    },

    // A swap is a set of equal tranches in the current batch. Each tranche is claimed when the batch is done.
    async swap({ from, to, amount }, { onStatus } = {}) {
      requireWallet();
      if (from === to) throw new HydeError('input', 'Pick two different tokens.');
      const a = tok(from), b = tok(to);
      if (!a || !b) throw new HydeError('input', 'Pick a token.');
      if (priv[from] < amount) throw new HydeError('funds', `Not enough ${from}.`);
      const pair = wallet.pairList().find((p) => (BigInt(p.base) === BigInt(a.address) && BigInt(p.quote) === BigInt(b.address)) || (BigInt(p.quote) === BigInt(a.address) && BigInt(p.base) === BigInt(b.address)));
      if (!pair) throw new HydeError('input', `${from} to ${to} is not open yet.`);
      const side = BigInt(pair.base) === BigInt(a.address) ? 0 : 1;
      const denom = side === 0 ? pair.baseDenom : pair.quoteDenom;
      const base = units(amount, a);
      if (base % denom !== 0n || base === 0n) throw new HydeError('input', `Swaps go in steps of ${human(denom, a)} ${from}.`);
      const n = Number(base / denom);
      if (n > 10) throw new HydeError('input', `Swap at most ${human(denom, a) * 10} ${from} at once.`);
      onStatus?.({ state: 'signing' });
      const entry = addEntry({ kind: 'swap', token: from, amount, toToken: to, outAmount: client.quote({ from, to, amount }), status: 'pending' });
      try {
        const leaves = [];
        for (let i = 0; i < n; i++) {
          injected();
          const r = await wallet.placeOrder({ pairId: pair.pairId, side });
          leaves.push(r.order.leaf);
          refreshPriv(); emit('balances');
        }
        const batchId = Math.max(...wallet.orderList().filter((o) => leaves.includes(o.leaf)).map((o) => o.batchId));
        const batchAt = (batchId + 1) * BATCH_MS;
        update(entry, { status: 'in-batch', batchAt, leaves });
        onStatus?.({ state: 'in-batch', id: entry.id, batchAt });
        claimWhenDone(entry, onStatus);
        return entry;
      } catch (e) {
        const err = fail(e);
        update(entry, { status: 'error' });
        throw err;
      }
    },

    // A new trading account, funded in parts from the private USDC balance.
    // No direct route to Hyperliquid yet: the account gets its funds on Elysium, then Relay
    // moves them to Hyperliquid in seconds. The account key signs; it holds a little HYPE for gas.
    async relayToCore(n, t) {
      const key = wallet.account(n).privateKey;
      const me = new sdk.Wallet(key, reader);
      const erc = t.address !== NATIVE ? new sdk.Contract(t.address, ['function balanceOf(address) view returns (uint256)'], reader) : null;
      const bal = erc ? await erc.balanceOf(me.address) : (await reader.getBalance(me.address)) - sdk.parseUnits('0.004', 18);
      if (bal <= 0n) throw new HydeError('funds', 'Nothing arrived on the account yet. Try again in a minute.');
      const r = await fetch('https://api.relay.link/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        user: me.address, recipient: me.address, originChainId: Number(net.chainId), destinationChainId: 1337,
        originCurrency: t.address, destinationCurrency: '0x00000000000000000000000000000000', amount: String(bal), tradeType: 'EXACT_INPUT' }) });
      const q = await r.json().catch(() => ({}));
      if (!q.steps) throw new HydeError('network', q.message ? 'The transfer to Hyperliquid failed: ' + q.message : 'The transfer to Hyperliquid failed. Try again.');
      for (const st of q.steps) for (const it of st.items ?? []) {
        if (it.status === 'complete') continue;
        const d = it.data;
        const tx = await me.sendTransaction({ to: d.to, data: d.data, value: BigInt(d.value ?? 0), ...(d.gas ? { gasLimit: BigInt(d.gas) * 13n / 10n } : {}) });
        await tx.wait();
      }
      return bal;
    },

    // What `amount` USDC becomes on Hyperliquid, and what the move costs: { arrive, cost } in USDC.
    async transferQuote(amount) {
      await load();
      const t = tok('USDC');
      const who = address ?? '0x000000000000000000000000000000000000dEaD';
      const r = await fetch('https://api.relay.link/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        user: who, recipient: who, originChainId: Number(net.chainId), destinationChainId: 1337,
        originCurrency: t.address, destinationCurrency: '0x00000000000000000000000000000000', amount: String(units(amount, t)), tradeType: 'EXACT_INPUT' }) });
      const q = await r.json().catch(() => ({}));
      const arrive = Number(q.details?.currencyOut?.amountFormatted);
      if (!(arrive >= 0)) throw new HydeError('network', 'No price for the move to Hyperliquid now.');
      return { arrive, cost: Math.max(0, amount - arrive) };
    },

    async openHydeAccount({ amount, parts = 3 }, { onStatus } = {}) {
      requireWallet();
      const t = tok('USDC');
      if (!t) throw new HydeError('input', 'Pick a token.');
      if (priv.USDC < amount) throw new HydeError('funds', 'Not enough USDC.');
      if (!wallet.coreBridge && !(priv.HYPE >= 0.011)) throw new HydeError('funds', 'Keep 0.011 HYPE in your private balance. It pays for the transfer to Hyperliquid.');
      const total = Math.min(5, Math.max(2, parts | 0));
      // Each piece pays its fee on top: with the whole balance, the last piece would not go through.
      const room = (await client.cost({ kind: 'withdraw', token: 'USDC', parts: total }))?.max ?? amount;
      if (!(room > 0)) throw new HydeError('funds', 'Not enough USDC.');
      const pieces = sdk.waveParts(units(Math.min(amount, room), t), total, []);
      onStatus?.({ state: 'signing' });
      const n = (store(acctKey()) ?? 0) + 1;
      store(acctKey(), n);
      const acct = { n, address: wallet.account(n).address, balance: 0, pnl: 0, funding: true, wave: { sent: 0, total: pieces.length } };
      accounts.push(acct);
      emit('accounts');
      const entry = addEntry({ kind: 'trade', token: 'USDC', amount, account: n, status: 'pending', wave: { sent: 0, total: pieces.length } });
      onStatus?.({ state: 'pending', id: entry.id });
      try {
        for (let i = 0; i < pieces.length; i++) {
          if (i > 0) await sleep(jitter(...net.sendGapMs));
          injected();
          if (wallet.coreBridge) await wallet.fundAccount({ account: n, token: t.address, amount: pieces[i] });
          else {
            if (i === 0 && t.address !== NATIVE) await wallet.withdraw({ to: acct.address, token: NATIVE, amount: sdk.parseUnits('0.01', 18) });
            await wallet.withdraw({ to: acct.address, token: t.address, amount: pieces[i] });
            if (i === pieces.length - 1) await client.relayToCore(n, t);
          }
          refreshPriv(); emit('balances');
          acct.balance += human(pieces[i], t);
          acct.wave = { sent: i + 1, total: pieces.length };
          if (i === pieces.length - 1) acct.funding = false;
          emit('accounts');
          const last = i === pieces.length - 1;
          update(entry, { status: last ? 'done' : 'wave', wave: { sent: i + 1, total: pieces.length } });
          onStatus?.(last ? { state: 'done', id: entry.id } : { state: 'wave', id: entry.id, sent: i + 1, total: pieces.length });
        }
        return { ...acct };
      } catch (e) {
        const err = fail(e);
        // The pieces that left still go on to Hyperliquid, so they never wait on Elysium.
        if (!wallet.coreBridge && acct.wave.sent > 0) await client.relayToCore(n, t).catch(() => {});
        acct.funding = false; emit('accounts');
        update(entry, { status: 'error' });
        throw err;
      }
    },

    // Back to the private balance. Relay moves USDC from Hyperliquid to the account's own address on Elysium
    // (the account key signs both steps), then that address deposits it in allowed sizes, one per wave, without gas:
    // it signs a permit and the relayer sends. What is below the smallest size stays on that address and goes next time.
    async backInfo(n) {
      requireWallet(); await load();
      const who = wallet.account(n).address;
      const [st, home] = await Promise.all([
        fetch(net.accountsUrl ?? 'https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'clearinghouseState', user: who }) }).then((r) => r.json()),
        usdcAt(who),
      ]).catch(() => { throw new HydeError('network', 'Could not reach Hyperliquid. Try again.'); });
      return { free: Math.floor(Number(st?.withdrawable ?? 0) * 100) / 100, home: human(home, tok('USDC')), sizes: tok('USDC').sizes.slice() };
    },
    async backQuote(n, usd) {
      requireWallet(); await load();
      const q = await relayBackQuote(wallet.account(n).address, usd);
      return { out: Number(q.details?.currencyOut?.amountFormatted ?? 0) };
    },
    backPlan(usd) {
      const t = tok('USDC');
      const p = planBack(BigInt(Math.floor(Number(usd) * 10 ** t.decimals + 1e-6)), t.sizes.map((s) => BigInt(Math.round(s * 10 ** t.decimals))));
      return { pieces: p.pieces.map((x) => Number(x) / 10 ** t.decimals), leftover: Number(p.leftover) / 10 ** t.decimals };
    },
    async moveBack({ n, amount }, { onStatus } = {}) {
      requireWallet(); await load();
      if (backing.has(n)) throw new HydeError('input', 'This account is already moving back.');
      const t = tok('USDC'), who = wallet.account(n).address;
      onStatus?.({ state: 'signing' });
      if (amount > 0) {
        const before = BigInt(await usdcAt(who));
        const q = await relayBackQuote(who, amount);
        const min = BigInt(q.details?.currencyOut?.minimumAmount ?? 0);
        if (before + min < units(t.sizes[0], t)) throw new HydeError('input', `Move at least ${t.sizes[0]} USDC.`);
        backFlags(n, true);
        await relayBack(n, q);
        await waitUsdc(who, before + min);
      }
      backFlags(n, true);
      return driveBack(n, onStatus);
    },

    // Adds USDC from the private balance to an existing trading account: one private move, nothing links the accounts.
    async topUpAccount({ n, amount }, { onStatus } = {}) {
      requireWallet();
      const t = tok('USDC');
      if (!(amount > 0)) throw new HydeError('input', 'Enter an amount.');
      if (priv.USDC < amount) throw new HydeError('funds', 'Not enough USDC.');
      const acct = accounts.find((a) => a.n === n);
      onStatus?.({ state: 'signing' });
      const entry = addEntry({ kind: 'trade', token: 'USDC', amount, account: n, status: 'pending' });
      onStatus?.({ state: 'pending', id: entry.id });
      try {
        injected();
        await wallet.fundAccount({ account: n, token: t.address, amount: units(amount, t) });
        refreshPriv(); emit('balances');
        if (acct) { acct.balance += amount; emit('accounts'); }
        update(entry, { status: 'done' });
        onStatus?.({ state: 'done', id: entry.id });
        return { n, amount };
      } catch (e) {
        update(entry, { status: 'error' });
        throw fail(e);
      }
    },

    async withdraw({ to, token, amount, mode = 'waves' }, { onStatus } = {}) {
      requireWallet();
      if (!/^0x[0-9a-fA-F]{40}$/.test(String(to).trim())) throw new HydeError('input', 'Enter a wallet address.');
      const t = tok(token);
      if (priv[token] < amount) throw new HydeError('funds', `Not enough ${t?.symbol ?? token}.`);
      const total = mode === 'fast' ? 1 : client.waveParts(amount, token);
      onStatus?.({ state: 'signing' });
      const entry = addEntry({ kind: 'withdraw', token, amount, to, mode, status: 'pending', wave: total > 1 ? { sent: 0, total } : null });
      try {
        injected();
        if (total === 1) {
          onStatus?.({ state: 'pending', id: entry.id, total });
          await wallet.withdraw({ to: String(to).trim(), token: t.address, amount: units(amount, t) });
          refreshPriv(); emit('balances');
          update(entry, { status: 'done' });
          onStatus?.({ state: 'done', id: entry.id });
          return entry;
        }
        const h = await wallet.withdrawWaves({
          to: String(to).trim(), token: t.address, amount: units(amount, t), parts: total, windowMs: net.waveWindowMs, pollMs: 5000,
          onWave: ({ sent, total: n }) => {
            refreshPriv(); emit('balances');
            update(entry, { status: sent === n ? 'done' : 'wave', wave: { sent, total: n } });
            onStatus?.(sent === n ? { state: 'done', id: entry.id } : { state: 'wave', id: entry.id, sent, total: n });
          },
        });
        update(entry, { wave: { sent: 0, total: h.parts.length } });
        onStatus?.({ state: 'pending', id: entry.id, total: h.parts.length });
        h.done.catch((e) => { const err = fail(e); update(entry, { status: 'error' }); onStatus?.({ state: 'error', id: entry.id, code: err.code, message: err.message }); });
        await h.done;
        return entry;
      } catch (e) {
        const err = fail(e);
        update(entry, { status: 'error' });
        throw err;
      }
    },

    async buyTokens() {
      try {
        const res = await route({ top: '1' });
        topTokens = (res?.tokens ?? []).filter((t) => isAddr(t.address));
        return topTokens.map((t) => ({ ...t, ...tokenLabel(t) }));
      } catch (e) { throw fail(e); }
    },

    async findToken(address) {
      const a = String(address || '').trim();
      if (!isAddr(a)) return null;
      try {
        await load();
        let res = await route({ token: a, side: 'buy', pay: 'HYPE', amount: units(1, tok('HYPE')).toString() });
        if (res?.pay === 'USDC' && tok('USDC')) res = await route({ token: a, side: 'buy', pay: 'USDC', amount: units(1, tok('USDC')).toString() });
        if (!res?.token) return null;
        const top = topTokens.find((t) => sameAddr(t.address, a));
        const token = { ...top, ...res.token, address: res.token.address ?? a };
        // The pay token this pool trades against: USDC-quoted tokens show it and switch the pay token.
        if (res.curve) token.curve = res.curve;
        if (res.ok && res.route) token.pay = res.route.key && [res.route.key.currency0, res.route.key.currency1].some((c) => sameAddr(c, tok('USDC')?.address)) ? 'USDC' : 'HYPE';
        const ok = !!res.ok && !!venueOf(res.route);
        return { token: { ...token, ...tokenLabel(token) }, ok, ...(res.warning ? { warning: res.warning } : !ok ? { warning: 'Pick another token: this one is not open for private buys.' } : {}) };
      } catch (e) { throw fail(e); }
    },

    async quoteBuy({ side = 'buy', token, pay, amount, slippage = 1 }) {
      if (!token || !PAY.includes(pay) || !(amount > 0)) return null;
      try {
        const r = await routeFor({ side, token, pay, amount });
        if (r?.res && !r.res.ok) return { warning: r.res.warning || 'Pick another token: this one is not open for private buys.', ...(r.res.pay ? { pay: r.res.pay } : {}) };
        if (r?.res?.route && !venueOf(r.res.route)) return { warning: 'Pick another token: this one is not open for private buys.' };
        if (!r?.res?.ok || !r.res.quote) return null;
        const decOut = side === 'sell' ? r.p.decimals : Number(r.res.token?.decimals ?? 18);
        const gross = BigInt(r.res.quote.amountOut);
        const over = side === 'sell' ? await overCeiling(gross, r.p) : null;
        if (over) return { warning: over, limit: true };
        const out = gross - (side === 'sell' ? await outFeeOf(r) : 0n);
        if (out <= 0n) return { warning: 'Sell more: the fee is larger than this sale.' };
        const minOut = (out * (10000n - slipBps(slippage))) / 10000n;
        const receive = Number(sdk.formatUnits(out, decOut));
        // Price impact against the listed price, when the list has one.
        const price = Number(token.priceUsd ?? byAddr(token.address)?.price ?? 0);
        const inUsd = amount * (1 - BUY_FEE) * (side === 'sell' ? price : r.p.price);
        const outUsd = receive * (side === 'sell' ? r.p.price : price);
        const impact = inUsd > 0 && outUsd > 0 ? Math.max(0, 1 - outUsd / inUsd) : null;
        return { receive, minReceive: Number(sdk.formatUnits(minOut, decOut)), fee: amount * BUY_FEE, feeToken: r.tIn.key, impact, curve: r.res.curve ?? null };
      } catch (e) { throw fail(e); }
    },

    // One private move: the input leaves the private balance, the output lands in it.
    async buy({ side = 'buy', token, pay, amount, slippage = 1 }, { onStatus } = {}) {
      requireWallet();
      if (!PAY.includes(pay)) throw new HydeError('input', 'Pay with HYPE or USDC.');
      if (!token || !isAddr(token.address)) throw new HydeError('input', 'Pick a token.');
      if (!(amount > 0)) throw new HydeError('input', 'Enter an amount.');
      const from = side === 'sell' ? byAddr(token.address)?.key : pay;
      if (!from) throw new HydeError('input', 'Pick a token you hold.');
      if (priv[from] < amount - 1e-9) throw new HydeError('funds', `Not enough ${tok(from)?.symbol ?? 'balance'}.`);
      let r;
      try { injected(); r = await routeFor({ side, token, pay, amount }); } catch (e) { throw fail(e); }
      if (!r?.res) throw new HydeError('input', 'Pick another token: this one is not open for private buys.');
      if (!r.res.ok) throw new HydeError('input', r.res.warning || 'Pick another token: this one is not open for private buys.');
      if (!r.res.route || !r.res.quote) throw new HydeError('input', 'No price for this size. Try a smaller amount.');
      if (!venueOf(r.res.route)) throw new HydeError('input', 'Pick another token: this one is not open for private buys.');
      const t = register({ ...token, ...r.res.token }, token.priceUsd);
      const to = side === 'sell' ? pay : t.key;
      const gross = BigInt(r.res.quote.amountOut);
      if (side === 'sell') { const over = await overCeiling(gross, tok(to)); if (over) throw new HydeError('input', over); }
      const out = gross - (side === 'sell' ? await outFeeOf(r).catch((e) => { throw fail(e); }) : 0n);
      if (side === 'sell' && out <= 0n) throw new HydeError('input', 'Sell more: the fee is larger than this sale.');
      const minOut = (out * (10000n - slipBps(slippage))) / 10000n;
      // A minimum of 0 takes any price: never sign it.
      if (out <= 0n || minOut <= 0n) throw new HydeError('input', 'No price for this size. Try a smaller amount.');
      const waiting = new Set(wallet.pendingDeposits().map((d) => d.id));
      const had = priv[to];
      onStatus?.({ state: 'signing' });
      const entry = addEntry({ kind: side === 'sell' ? 'sell' : 'buy', token: from, amount, toToken: to, outAmount: human(out, tok(to)), status: 'pending' });
      onStatus?.({ state: 'pending', id: entry.id });
      try {
        injected();
        const res = await wallet.privateSwap({
          tokenIn: r.tIn.address, amount: r.base, minOut, deadlineSec: 1200,
          route: { venue: venueOf(r.res.route), key: r.res.route.key ?? null, tokenOut: r.res.route.tokenOut },
        });
        await syncAll().catch(() => {});
        // A sale output in HYPE or USDC waits for the guard window, like a deposit.
        // The indexer can be a block behind: look again for up to 10 s, until the output waits or lands.
        const mine = () => wallet.pendingDeposits(tok(to).address).find((d) => d.module && !waiting.has(d.id));
        let held = side === 'sell' ? mine() : null;
        for (let i = 0; side === 'sell' && !held && priv[to] <= had + 1e-12 && i < 10; i++) { await new Promise((ok) => setTimeout(ok, 1000)); await syncAll().catch(() => {}); held = mine(); }
        const got = held ? human(held.amount, tok(to)) : res?.amount != null ? human(BigInt(res.amount), tok(to)) : human(out, tok(to));
        const outAmount = Math.round(got * 10 ** tok(to).dp) / 10 ** tok(to).dp;
        if (held) {
          update(entry, { status: 'pending', readyAt: held.readyAt, dep: held.id, outAmount });
          wallet.waitReleased(held.id, { timeoutMs: 8 * 86400e3, pollMs: 5000 }).then(async (st) => {
            await syncAll().catch(() => {});
            update(entry, { status: st === 'released' ? 'done' : 'error', readyAt: undefined });
          }, () => {});
          onStatus?.({ state: 'done', id: entry.id, readyAt: held.readyAt });
          return { ...entry };
        }
        update(entry, { status: 'done', outAmount });
        onStatus?.({ state: 'done', id: entry.id });
        return { ...entry };
      } catch (e) {
        const err = buyFail(e);
        update(entry, { status: 'error' });
        throw err;
      }
    },

    // A private buy or sell signed now and sent later at a price, also while this page is closed.
    // legs: [{ when: 'above' | 'below' | 'listed', price }] in USD per token; now: the market price in USD.
    // A sale leg never fills under price minus the slippage; a buy never pays more than its price.
    // Returns { id, lifeMs }: lifeMs is how long it stays set without this page.
    async armOrder({ side = 'buy', token, pay, amount, slippage = 1, legs, now }) {
      requireWallet();
      if (!PAY.includes(pay)) throw new HydeError('input', 'Pay with HYPE or USDC.');
      if (!token || !isAddr(token.address)) throw new HydeError('input', 'Pick a token.');
      if (!(amount > 0) || !(now > 0) || !legs?.every((l) => l.price > 0)) throw new HydeError('input', 'Set a price.');
      // A buy fills at its price or under: its minOut is the level, so only 'below' (and 'listed') can fill.
      if (side === 'buy' && legs.some((l) => l.when === 'above')) throw new HydeError('input', 'A buy waits for a lower price.');
      if (side === 'sell') {
        // A held sale spends at most two notes: joining more needs a move the token cannot pay for. Dust stays.
        const two = wallet.notes(token.address).map((n) => n.amount).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0)).slice(0, 2).reduce((a, b) => a + b, 0n);
        amount = Math.min(amount, Number(sdk.formatUnits(two, (tok(String(token.address).toLowerCase()) ?? token).decimals ?? 18)) * (1 - 1e-9));
      }
      let r;
      try { r = await routeFor({ side, token, pay, amount }); } catch (e) { throw fail(e); }
      if (!r?.res?.ok || !r.res.route || !r.res.quote || !venueOf(r.res.route)) throw new HydeError('input', r?.res?.warning || 'Pick another token: this one is not open for private buys.');
      register({ ...token, ...r.res.token }, token.priceUsd);
      // at the price `now`; a sale's levels and minimums count what lands, after the fee it pays out of the output
      const out = BigInt(r.res.quote.amountOut) - (side === 'sell' ? await outFeeOf(r).catch((e) => { throw fail(e); }) : 0n);
      if (out <= 0n) throw new HydeError('input', 'Sell more: the fee is larger than this sale.');
      const at = (ratio) => (out * BigInt(Math.round(ratio * 1e9))) / 1000000000n;
      const slip = slipBps(slippage);
      const armed = legs.map((l) => {
        // A sale gets out * price / now; a buy gets out * now / price, its whole limit (no slippage).
        const level = side === 'sell' ? at(l.price / now) : at(now / l.price);
        // The relayer compares the amount out with the level: a buy price under the level is MORE out.
        const when = side === 'buy' && l.when === 'below' ? 'above' : l.when;
        return { when, level, minOut: side === 'sell' ? (level * (10000n - slip)) / 10000n : level };
      });
      if (armed.some((l) => l.minOut <= 0n)) throw new HydeError('input', 'No price for this size. Try a smaller amount.');
      try {
        injected();
        const { id } = await wallet.armSwap({ tokenIn: r.tIn.address, amount: r.base, legs: armed,
          route: { venue: venueOf(r.res.route), key: r.res.route.key ?? null, tokenOut: r.res.route.tokenOut } });
        return { id, lifeMs: wallet.rootLifetimeMs() };
      } catch (e) { throw buyFail(e); }
    },
    // { legs: [{ when, state, txHash? }] }, or null when it is no longer held (sign again to keep it).
    async orderState(id) {
      requireWallet();
      try { return await wallet.watchState(id); } catch (e) { if (e.status === 404) return null; throw fail(e); }
    },
    async cancelOrder(id) { requireWallet(); await wallet.unwatch(id).catch(() => {}); },

    // ---------- market data of launchpad tokens (same shape as hyde-client.js) ----------
    async tokenMarket(token) {
      const a = String(token?.address ?? token ?? '').toLowerCase();
      if (!isAddr(a)) return null;
      try {
        const r = await marketRoute(a, true);
        if (!r?.token) return null;
        const top = topTokens.find((t) => sameAddr(t.address, a));
        const listed = !!(r.ok && r.route?.key) && !r.curve;
        let priceUsd = top?.priceUsd ?? null;
        const pay = tok(r.payKey);
        if (r.quote && pay?.price > 0) { const out = human(BigInt(r.quote.amountOut), { decimals: Number(r.token.decimals ?? 18) }); if (out > 0) priceUsd = (r.oneIn * pay.price) / out; }
        let mcapUsd = null, supply = null;
        try {
          const sup = await readEth.request({ method: 'eth_call', params: [{ to: a, data: '0x18160ddd' }, 'latest'] });
          const s = human(BigInt(sup), { decimals: Number(r.token.decimals ?? 18) });
          if (s > 0) supply = s;
          if (s > 0 && priceUsd > 0) mcapUsd = s * priceUsd;
        } catch {}
        // A token out of the top list (pasted address): its 24 h numbers come from its candles.
        let change24h = top?.change24h ?? null, volume24h = top?.volume24h ?? null, startedAt = top?.createdAt ?? null;
        if (!top && listed) {
          const s = (await candlesOf(a, '5m').catch(() => null))?.day;
          if (s) ({ change24h, volume24h, startedAt } = s);
        }
        return { priceUsd, change24h, volume24h, startedAt, mcapUsd, supply, liquidityUsd: null, holders: null, listed, curve: r.curve ?? null };
      } catch (e) { throw fail(e); }
    },

    // Candles of a launchpad token: [{ t, o, h, l, c, v }] in USD, newest last. tf: 1m 5m 15m 1h 4h 1d.
    async tokenCandles(token, tf = '5m') {
      const a = String(token?.address ?? token ?? '').toLowerCase();
      if (!isAddr(a)) return [];
      try { return (await candlesOf(a, tf)).bars; } catch (e) { throw fail(e); }
    },

    // Top tokens ranked by their USD volume of the last hour (recentUsd).
    async trending() {
      try {
        const top = await client.buyTokens();
        return top.map((t) => ({ ...t, recentUsd: Math.round(t.volume1h ?? 0) }))
          .sort((x, y) => y.recentUsd - x.recentUsd || (y.volume24h ?? 0) - (x.volume24h ?? 0));
      } catch (e) { throw fail(e); }
    },

    async deskKey() {
      if (!deskSeed || !globalThis.crypto?.subtle) return null;
      return crypto.subtle.importKey('raw', deskSeed, 'AES-GCM', false, ['encrypt', 'decrypt']);
    },

    // Same hooks as the mock, so tests can drive both.
    debug: {
      failNext(code) { failNext = code; },
      settleBatch() {},
      setWaveGap(ms) { net.sendGapMs = [ms, ms]; },
    },
  };

  // ------------------------------------------------------------ public locks (release flag 'stake')
  // HydeStake: $SLASH locked from the connected wallet itself, in the open. Same shape as hyde-client.js:
  // stakeInfo, stakeLock, stakeWithdraw, stakeClaim. Reads go through the read node; the wallet signs the rest.
  // net.stake (tests, fork) wins over STAKE_ADDRESS. While the address is zero, every read is 0 and nothing sends.
  const stakeAt = () => String(net.stake ?? STAKE_ADDRESS).toLowerCase();
  const stakeLive = () => /^0x[0-9a-f]{40}$/.test(stakeAt()) && BigInt(stakeAt()) !== 0n;
  const H18 = { decimals: 18 };
  let stakeOptions = null;
  const stakeRead = () => new sdk.Contract(stakeAt(), STAKE_ABI, reader);
  const hydeRead = () => new sdk.Contract(net.hyde ?? HYDE_TOKEN, ERC20_ABI, reader);
  async function stakeSigner() {
    injected();
    const eth = opts.ethereum ?? globalThis.ethereum;
    if (!eth || !browser) throw new HydeError('input', 'Connect a wallet first.');
    await ensureChain(eth);
    return browser.getSigner();
  }
  // Sends one call, then waits for it: signing -> pending; the caller says done.
  async function stakeSend(make, onStatus, entry) {
    const tx = await make(await stakeSigner());
    onStatus?.({ state: 'pending', id: entry?.id });
    // Not tx.wait(): it trusts a block number cached just before the send and then waits for a NEXT block,
    // which can hang when the chain is quiet. Ask for the receipt itself, from the read node and the wallet.
    const eth = opts.ethereum ?? globalThis.ethereum;
    const ask = (src) => src.request({ method: 'eth_getTransactionReceipt', params: [tx.hash] }).catch(() => null);
    for (const t0 = Date.now(); Date.now() - t0 < 180e3; await sleep(1200)) {
      const r = (await ask(readEth)) ?? (eth ? await ask(eth) : null);
      if (!r) continue;
      if (BigInt(r.status ?? 1) === 0n) throw new HydeError('network', MESSAGES.refused);
      return r;
    }
    throw new HydeError('network', 'Still confirming. Check again in a minute.');
  }
  Object.assign(client, {
    async stakeInfo() {
      const out = { live: stakeLive(), options: STAKE_OPTIONS.map((o) => ({ ...o })), wallet: 0, totalLocked: 0, totalWeighted: 0, ratePerDay: 0, weighted: 0, earned: 0, locks: [] };
      const who = address; // one wallet for the whole read, even if it connects meanwhile
      try {
        await load();
        if (who) out.wallet = human(await hydeRead().balanceOf(who), H18);
        if (!out.live) return out;
        const c = stakeRead();
        stakeOptions ??= await (async () => {
          const n = Number(await c.optionCount());
          const list = [];
          for (let id = 0; id < Math.min(n, 8); id++) { const o = await c.options(id); list.push({ id, days: Number(o.duration) / 86400, weight: Number(o.weightBps) / 10000 }); }
          return list;
        })();
        out.options = stakeOptions.map((o) => ({ ...o }));
        const [tl, ts, rate, fin] = [await c.totalLocked(), await c.totalSupply(), await c.rewardRate(), await c.periodFinish()];
        out.totalLocked = human(tl, H18);
        out.totalWeighted = human(ts, H18);
        out.ratePerDay = Date.now() / 1000 < Number(fin) ? human(rate * 86400n, H18) : 0;
        if (who) {
          const [w, e, ls] = [await c.balanceOf(who), await c.earned(who), await c.getLocks(who)];
          out.weighted = human(w, H18);
          out.earned = human(e, H18);
          out.locks = [...ls].map((l, id) => {
            const amount = human(l.amount, H18), weighted = human(l.weighted, H18);
            const start = Number(l.start) * 1000, unlockAt = Number(l.unlockAt) * 1000;
            return { id, amount, weighted, days: Math.round((unlockAt - start) / 86400e3), weight: amount > 0 ? weighted / amount : 0, start, unlockAt, withdrawn: !!l.withdrawn };
          });
        }
      } catch (e) { throw fail(e); }
      return out;
    },
    async stakeLock({ amount, optionId }, { onStatus } = {}) {
      requireWallet();
      if (!stakeLive()) throw new HydeError('input', 'Locks open soon.');
      await load();
      let wei;
      try { wei = sdk.parseUnits(String(amount), 18); } catch { wei = 0n; }
      if (wei <= 0n) throw new HydeError('input', 'Enter an amount.');
      const days = (stakeOptions ?? STAKE_OPTIONS).find((o) => o.id === Number(optionId))?.days ?? 0;
      let entry = null;
      try {
        if ((await hydeRead().balanceOf(address)) < wei) throw new HydeError('funds', 'Not enough $SLASH.');
        onStatus?.({ state: 'signing' });
        if ((await hydeRead().allowance(address, stakeAt())) < wei) await stakeSend((s) => new sdk.Contract(net.hyde ?? HYDE_TOKEN, ERC20_ABI, s).approve(stakeAt(), wei), onStatus);
        entry = addEntry({ kind: 'lock', token: 'HYDE', amount: Number(amount), days, status: 'pending' });
        await stakeSend((s) => new sdk.Contract(stakeAt(), STAKE_ABI, s).lock(wei, BigInt(optionId)), onStatus, entry);
        update(entry, { status: 'done' });
        emit('stake');
        onStatus?.({ state: 'done', id: entry.id });
      } catch (e) { if (entry) update(entry, { status: 'error' }); throw fail(e); }
    },
    async stakeWithdraw({ id }, { onStatus } = {}) {
      requireWallet();
      if (!stakeLive()) throw new HydeError('input', 'Locks open soon.');
      await load();
      try {
        const l = (await stakeRead().getLocks(address))[id];
        if (!l || l.withdrawn) throw new HydeError('input', 'This lock is gone.');
        if (Date.now() / 1000 < Number(l.unlockAt)) throw new HydeError('input', 'This lock is not over yet.');
        onStatus?.({ state: 'signing' });
        await stakeSend((s) => new sdk.Contract(stakeAt(), STAKE_ABI, s).withdraw(BigInt(id)), onStatus);
        const entry = addEntry({ kind: 'unlock', token: 'HYDE', amount: human(l.amount, H18), status: 'done' });
        emit('stake');
        onStatus?.({ state: 'done', id: entry.id });
      } catch (e) { throw fail(e); }
    },
    async stakeClaim({ onStatus } = {}) {
      requireWallet();
      if (!stakeLive()) throw new HydeError('input', 'Locks open soon.');
      await load();
      try {
        const got = await stakeRead().earned(address);
        if (got <= 0n) throw new HydeError('input', 'Nothing to claim yet.');
        onStatus?.({ state: 'signing' });
        await stakeSend((s) => new sdk.Contract(stakeAt(), STAKE_ABI, s).getReward(), onStatus);
        const entry = addEntry({ kind: 'reward', token: 'HYDE', amount: human(got, H18), status: 'done' });
        emit('stake');
        onStatus?.({ state: 'done', id: entry.id });
        return human(got, H18);
      } catch (e) { throw fail(e); }
    },
  });
  // ------------------------------------------------------------ launches (release flag 'launchpad')
  // HydeLaunchpad, sealed-bid sales. Same shape as hyde-client.js: launchpadLive, launchTerms, launches, launch, launchBid,
  // launchOpen, launchSettle, launchClaim, launchWithdrawRaise, launchClaimVested, launchCreate.
  // net.launchpad (tests, fork) wins over LAUNCHPAD_ADDRESS. While no address is set, lists are empty and nothing sends.
  // Private bid: deposit + LP_GAS leave the private balance (one private withdraw) for a one-time wallet, Hyde account
  // n >= LP_BASE, rebuilt from the spend key like the trading accounts. That wallet bids, opens its bid, claims, then
  // deposits what came back into the pool in the allowed sizes. This browser keeps { id, bidId, n, level, qty, salt }
  // per bid (hyde.lpbids.*): the salt opens the bid before its round, n finds its wallet again.
  const lpAt = () => String(net.launchpad ?? LAUNCHPAD_ADDRESS[Number(net.chainId)] ?? '').toLowerCase();
  const lpLive = () => /^0x[0-9a-f]{40}$/.test(lpAt()) && BigInt(lpAt()) !== 0n;
  const LP_BASE = 1_000_000; // one-time bid wallets: far past the trading accounts (1, 2, ...), so they never list with them
  const LP_GAS = '0.01';     // HYPE a one-time wallet gets on top of its deposit: bid, open, claim and the deposits back
  const LP_KEEP = '0.002';   // HYPE it keeps for each deposit back
  const lpRead = () => new sdk.Contract(lpAt(), LAUNCHPAD_ABI, reader);
  const lpKey = () => `hyde.lpbids.${lpAt()}.${address}`.toLowerCase();
  const lpBids = () => store(lpKey()) ?? [];
  const lpSave = (rec) => store(lpKey(), [...lpBids().filter((b) => b.key !== rec.key), rec]);
  const lpNames = new Map(); // token -> { name, symbol }
  const lpNeed = () => { if (!lpLive()) throw new HydeError('input', 'Launches open soon.'); };
  const word = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0');
  const blockHex = (n) => '0x' + n.toString(16);
  async function lpMeta(token) {
    if (!lpNames.has(token)) {
      const t = new sdk.Contract(token, ['function name() view returns (string)', 'function symbol() view returns (string)'], reader);
      lpNames.set(token, { name: await t.name(), symbol: await t.symbol() });
    }
    return lpNames.get(token);
  }
  function lpView(id, i, meta) {
    const n = (x) => human(x, H18);
    const settled = Number(i.state) === 1;
    return {
      id: Number(id), name: meta.name, symbol: meta.symbol, uri: lpLogs.get(Number(id))?.uri ?? '', creator: i.creator, token: i.token, state: Number(i.state),
      bidEnd: Number(i.bidEnd) * 1000, revealEnd: Number(i.revealEnd) * 1000, round: Number(i.drandRound), openAt: LS.roundTime(i.drandRound) * 1000, settledAt: Number(i.settledAt) * 1000,
      minPrice: i.minPrice.toString(), tick: i.tickSize.toString(), saleSupply: n(i.saleSupply), lpReserve: n(i.lpReserve), creatorAmount: n(i.creatorAmount),
      vestDays: Number(i.vestingSeconds) / 86400, lpBps: Number(i.lpBps), penaltyBps: Number(i.penaltyBps), feeBps: Number(i.feeBps), burnLp: !!i.burnLp,
      clearingLevel: Number(i.clearingLevel), clearingPrice: i.clearingPrice.toString(), bidCount: Number(i.bidCount), revealedCount: Number(i.revealedCount),
      // proceeds reads 0 once the creator took the raise (assumed: withdrawRaise zeroes it)
      sold: n(i.sold), raise: n(i.raise), proceeds: n(i.proceeds), raiseTaken: settled && i.proceeds === 0n && i.raise > 0n,
      isCreator: !!address && sameAddr(i.creator, address), vested: 0, vestClaimed: n(i.vestClaimed), mine: [],
    };
  }
  // Sends one call from `signer` and waits for its receipt (as stakeSend: never tx.wait on a quiet chain).
  async function lpSend(signer, make, onStatus) {
    const tx = await make(new sdk.Contract(lpAt(), LAUNCHPAD_ABI, signer));
    onStatus?.({ state: 'pending' });
    const eth = opts.ethereum ?? globalThis.ethereum;
    const ask = (src) => src.request({ method: 'eth_getTransactionReceipt', params: [tx.hash] }).catch(() => null);
    for (const t0 = Date.now(); Date.now() - t0 < 180e3; await sleep(1200)) {
      const r = (await ask(readEth)) ?? (eth ? await ask(eth) : null);
      if (!r) continue;
      if (BigInt(r.status ?? 1) === 0n) throw new HydeError('network', MESSAGES.refused);
      return r;
    }
    throw new HydeError('network', 'Still confirming. Check again in a minute.');
  }
  const lpEvent = (rc, name) => { const i = lpRead().interface; for (const l of rc.logs ?? []) { try { const e = i.parseLog(l); if (e?.name === name) return e; } catch {} } return null; };
  const lpSigner = (n) => new sdk.Wallet(wallet.account(n).privateKey, reader);
  // The next one-time wallet: past the last one this browser used, and never one with history (another browser's).
  async function lpNextN() {
    const k = `hyde.lpn.${lpAt()}.${address}`.toLowerCase();
    for (let n = Math.max(store(k) ?? 0, LP_BASE) + 1, tries = 0; tries < 50; n++, tries++) {
      const a = wallet.account(n).address;
      const [sent, held] = await Promise.all([reader.getTransactionCount(a), reader.getBalance(a)]);
      if (sent === 0 && held === 0n && !lpBids().some((b) => b.n === n)) { store(k, n); return n; }
    }
    throw new HydeError('network', MESSAGES.network);
  }
  async function lpFunded(who, want) {
    for (const end = Date.now() + 30 * 60e3; (await reader.getBalance(who)) < want; await sleep(4000)) {
      if (Date.now() > end) throw new HydeError('network', 'The move is slow. Try again in a few minutes.');
    }
  }
  // First block at or after `sec` (binary search on block times).
  async function blockAt(sec) {
    let lo = 1, hi = Number(BigInt(await readEth.request({ method: 'eth_blockNumber' })));
    while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if ((await tsOf(mid)) < sec * 1000) lo = mid + 1; else hi = mid; }
    return lo;
  }
  // BidPlaced logs of one launch, read back from the block at bidEnd until its LaunchCreated (or every bid) is found.
  const lpLogs = new Map(); // id -> { bids: Map(bidId -> sealed), lo, done, uri }
  async function lpScan(id, i) {
    const c = lpLogs.get(id) ?? { bids: new Map(), lo: null, done: false, uri: null };
    lpLogs.set(id, c);
    if (c.done) return c;
    const iface = lpRead().interface;
    const topics = [[iface.getEvent('BidPlaced').topicHash, iface.getEvent('LaunchCreated').topicHash], word(id)];
    c.lo ??= (await blockAt(Number(i.bidEnd))) + 1;
    for (let spans = 0; spans < 400 && c.lo > 1 && !c.done; spans++) {
      const to = c.lo - 1, from = Math.max(1, to - SPAN + 1);
      const logs = await readEth.request({ method: 'eth_getLogs', params: [{ address: lpAt(), topics, fromBlock: blockHex(from), toBlock: blockHex(to) }] });
      for (const l of logs ?? []) {
        const e = iface.parseLog(l);
        if (e?.name === 'BidPlaced') c.bids.set(Number(e.args.bidId), e.args.sealedBid);
        else if (e?.name === 'LaunchCreated') { c.uri = e.args.metadataURI; c.done = true; }
      }
      c.lo = from;
      if (c.bids.size >= Number(i.bidCount) && c.uri != null) c.done = true;
    }
    return c;
  }
  // What a one-time wallet got back goes into the private balance: launch tokens first (if the pool takes them), then HYPE.
  // Anything under the smallest allowed size stays on that wallet. Returns true when nothing is left behind.
  async function lpHome(rec, token) {
    const me = wallet.account(rec.n), signer = lpSigner(rec.n);
    const keep = sdk.parseUnits(LP_KEEP, 18);
    let clean = true;
    const tb = BigInt(await new sdk.Contract(token, ERC20_ABI, reader).balanceOf(me.address));
    if (tb > 0n) {
      const { pieces, leftover } = planBack(tb, wallet.depositSizes(token));
      for (const p of pieces) { injected(); await wallet.deposit({ signer, token, amount: p }); }
      if (leftover > 0n) clean = false;
    }
    const hb = await reader.getBalance(me.address);
    const { pieces } = planBack(hb > keep * 4n ? hb - keep * 4n : 0n, wallet.depositSizes(NATIVE));
    for (const p of pieces) {
      if ((await reader.getBalance(me.address)) < p + keep) { clean = false; break; }
      injected();
      await wallet.deposit({ signer, token: NATIVE, amount: p });
    }
    await syncAll().catch(() => {});
    refreshPriv(); emit('balances');
    return clean;
  }
  Object.assign(client, {
    launchpadLive: () => lpLive(),
    async launchTerms() {
      if (!lpLive()) return { live: false, feeBps: 150 };
      try { await load(); return { live: true, feeBps: Number(await lpRead().launchFeeBps()) }; } catch (e) { throw fail(e); }
    },
    async launches() {
      if (!lpLive()) return [];
      try {
        await load();
        const c = lpRead(), count = Number(await c.launchCount()), out = [];
        for (let id = count - 1; id >= Math.max(0, count - 40); id--) { const i = await c.launchInfo(id); out.push(lpView(id, i, await lpMeta(i.token))); }
        return out;
      } catch (e) { throw fail(e); }
    },
    async launch(id) {
      lpNeed();
      try {
        await load();
        const c = lpRead(), i = await c.launchInfo(id), v = lpView(id, i, await lpMeta(i.token));
        if (v.isCreator && v.state === 1) v.vested = human(await c.vestedOf(id), H18);
        for (const r of address ? lpBids().filter((b) => b.id === Number(id)) : []) {
          const base = { key: r.key, level: r.level, qty: human(BigInt(r.qty), H18), deposit: human(BigInt(r.deposit), H18), private: r.n != null, tokensLeft: !!r.left, n: r.n };
          if (r.bidId == null) { v.mine.push({ ...base, bidId: null, placed: false, revealed: false, claimed: false, tokens: 0, refund: 0, penalty: 0 }); continue; }
          const b = await c.bidInfo(r.bidId);
          const [tokens, refund, penalty] = v.state === 0 || b.claimed ? [0n, 0n, 0n] : await c.claimable(r.bidId);
          v.mine.push({ ...base, bidId: r.bidId, placed: true, revealed: b.revealed, claimed: b.claimed && !r.homeDue, tokens: human(tokens, H18), refund: human(refund, H18), penalty: human(penalty, H18) });
        }
        return v;
      } catch (e) { throw fail(e); }
    },
    // resume: the key of a private bid whose wallet got its funds but whose bid did not go out; it sends that bid again.
    async launchBid({ id, level, qty, private: hidden = false, resume = null }, { onStatus } = {}) {
      requireWallet(); lpNeed();
      await load();
      try {
        const c = lpRead(), i = await c.launchInfo(id);
        if (Number(i.state) !== 0 || Date.now() / 1000 >= Number(i.bidEnd)) throw new HydeError('input', 'Bidding is over.');
        const old = resume ? lpBids().find((b) => b.key === resume && b.bidId == null) : null;
        if (resume && !old) throw new HydeError('input', 'This bid is not in this browser.');
        const lv = Number(old?.level ?? level), q = BigInt(old?.qty ?? qty);
        if (!(lv >= 0 && lv < LS.LEVELS)) throw new HydeError('input', 'Pick a price.');
        if (q <= 0n) throw new HydeError('input', 'Enter an amount.');
        const deposit = BigInt(await c.bucketFor(LS.costOf(LS.priceAt(i.minPrice, i.tickSize, lv), q))); // the chain's own rounding
        const gas = sdk.parseUnits(LP_GAS, 18);
        hidden = old ? old.n != null : hidden;
        const n = old?.n ?? (hidden ? await lpNextN() : null);
        const bidder = hidden ? wallet.account(n).address : address;
        if (hidden && !old && priv.HYPE < human(deposit + gas, H18)) throw new HydeError('funds', 'Not enough HYPE in your private balance.');
        if (!hidden && pubBal.HYPE != null && pubBal.HYPE < human(deposit, H18)) throw new HydeError('funds', 'Not enough HYPE in your wallet.');
        const salt = old?.salt ?? LS.newSalt();
        const commitment = await LS.commitmentOf(id, bidder, lv, q, salt);
        const sealed = await LS.seal(Number(i.drandRound), LS.encodePlain(lv, q, salt));
        // kept before any money moves, so the wallet number and the salt are never lost
        const rec = old ?? { key: salt, id: Number(id), bidId: null, n, level: lv, qty: q.toString(), salt, deposit: deposit.toString(), at: Date.now() };
        lpSave(rec);
        onStatus?.({ state: 'signing' });
        let signer;
        if (hidden) {
          if ((await reader.getBalance(bidder)) < deposit + gas / 2n) {
            injected();
            const r = await wallet.withdraw({ to: bidder, token: NATIVE, amount: deposit + gas });
            onStatus?.({ state: 'wave', sent: 1, total: 2 });
            if (r?.queued) await wallet.waitPaid({ to: bidder, timeoutMs: 30 * 60e3, pollMs: 5000 });
            await lpFunded(bidder, deposit + gas);
            refreshPriv(); emit('balances');
          }
          signer = lpSigner(n);
        } else signer = await stakeSigner();
        injected();
        const rc = await lpSend(signer, (k) => k.bid(BigInt(id), commitment, sealed, { value: deposit }), onStatus);
        const ev = lpEvent(rc, 'BidPlaced');
        if (!ev) throw new HydeError('network', MESSAGES.refused);
        rec.bidId = Number(ev.args.bidId);
        lpSave(rec);
        refreshPublic().then(() => emit('balances')).catch(() => {});
        emit('launches');
        onStatus?.({ state: 'done' });
        return { bidId: rec.bidId, deposit: human(deposit, H18) };
      } catch (e) { throw fail(e); }
    },
    // Opens this browser's own bids at once (their salt), then every other bid once the round of the launch has come.
    async launchOpen(id, { onStatus } = {}) {
      requireWallet(); lpNeed();
      await load();
      try {
        const c = lpRead(), i = await c.launchInfo(id);
        if (Number(i.state) !== 0) throw new HydeError('input', 'This launch is settled.');
        if (Date.now() / 1000 < Number(i.bidEnd)) throw new HydeError('input', 'Bids open after bidding ends.');
        onStatus?.({ state: 'signing' });
        let opened = 0;
        for (const r of lpBids().filter((b) => b.id === Number(id) && b.bidId != null)) {
          if ((await c.bidInfo(r.bidId)).revealed) continue;
          injected();
          await lpSend(r.n != null ? lpSigner(r.n) : await stakeSigner(), (k) => k.reveal(BigInt(r.bidId), r.level, BigInt(r.qty), r.salt), onStatus);
          opened++;
        }
        if (Date.now() >= LS.roundTime(i.drandRound) * 1000) {
          const scan = await lpScan(Number(id), i);
          const todo = [];
          for (const [bidId, sealed] of scan.bids) {
            const p = await LS.unseal(sealed).catch(() => null);
            if (p) todo.push({ bidId, ...p });
          }
          // the chain skips bids already open or that do not match
          for (let k = 0; k < todo.length; k += 40) {
            const part = todo.slice(k, k + 40);
            injected();
            await lpSend(await stakeSigner(), (x) => x.revealMany(part.map((b) => BigInt(b.bidId)), part.map((b) => b.level), part.map((b) => b.qty), part.map((b) => b.salt)), onStatus);
            opened += part.length;
          }
        }
        const after = await c.launchInfo(id);
        emit('launches');
        onStatus?.({ state: 'done' });
        return { opened, left: Number(after.bidCount) - Number(after.revealedCount) };
      } catch (e) { throw fail(e); }
    },
    async launchSettle(id, { onStatus } = {}) {
      requireWallet(); lpNeed();
      await load();
      try {
        onStatus?.({ state: 'signing' });
        injected();
        await lpSend(await stakeSigner(), (k) => k.settle(BigInt(id)), onStatus);
        emit('launches');
        onStatus?.({ state: 'done' });
      } catch (e) { throw fail(e); }
    },
    // A private bid claims from its own wallet, then that wallet puts what came back into the private balance.
    async launchClaim({ id, bidId }, { onStatus } = {}) {
      requireWallet(); lpNeed();
      await load();
      try {
        const rec = lpBids().find((b) => b.id === Number(id) && b.bidId === Number(bidId));
        const c = lpRead(), b = await c.bidInfo(bidId), i = await c.launchInfo(id);
        if (b.claimed && !rec?.homeDue) throw new HydeError('input', 'Already claimed.');
        onStatus?.({ state: 'signing' });
        let tokens = 0n, refund = 0n;
        if (!b.claimed) {
          [tokens, refund] = await c.claimable(bidId);
          injected();
          await lpSend(rec?.n != null ? lpSigner(rec.n) : await stakeSigner(), (k) => k.claim(BigInt(bidId)), onStatus);
          if (rec?.n != null) { rec.homeDue = true; lpSave(rec); }
        }
        let home = true;
        if (rec?.n != null) {
          onStatus?.({ state: 'wave', sent: 1, total: 2 });
          home = await lpHome(rec, i.token);
          rec.homeDue = false; rec.left = !home; lpSave(rec);
        } else refreshPublic().then(() => emit('balances')).catch(() => {});
        emit('launches');
        onStatus?.({ state: 'done' });
        return { tokens: human(tokens, H18), refund: human(refund, H18), private: rec?.n != null, tokensHome: home };
      } catch (e) { throw fail(e); }
    },
    async launchWithdrawRaise(id, { onStatus } = {}) {
      requireWallet(); lpNeed();
      await load();
      try { onStatus?.({ state: 'signing' }); injected(); await lpSend(await stakeSigner(), (k) => k.withdrawRaise(BigInt(id)), onStatus); emit('launches'); onStatus?.({ state: 'done' }); }
      catch (e) { throw fail(e); }
    },
    async launchClaimVested(id, { onStatus } = {}) {
      requireWallet(); lpNeed();
      await load();
      try {
        const c = lpRead(), i = await c.launchInfo(id), v = await c.vestedOf(id);
        if (!(v > i.vestClaimed)) throw new HydeError('input', 'Nothing to claim yet.');
        onStatus?.({ state: 'signing' });
        injected();
        await lpSend(await stakeSigner(), (k) => k.claimVested(BigInt(id)), onStatus);
        emit('launches');
        onStatus?.({ state: 'done' });
        return { tokens: human(v - i.vestClaimed, H18) };
      } catch (e) { throw fail(e); }
    },
    // p: the createLaunch tuple (amounts in wei, times in seconds).
    async launchCreate(p, { onStatus } = {}) {
      requireWallet(); lpNeed();
      const bad = LS.checkLaunch(p);
      if (bad) throw new HydeError('input', bad);
      await load();
      try {
        onStatus?.({ state: 'signing' });
        injected();
        const tuple = { name: p.name, symbol: p.symbol, metadataURI: p.metadataURI ?? '', totalSupply: BigInt(p.totalSupply), creatorBps: p.creatorBps, vestingSeconds: p.vestingSeconds,
          lpBps: p.lpBps, penaltyBps: p.penaltyBps, minPrice: BigInt(p.minPrice), tickSize: BigInt(p.tickSize), bidEnd: BigInt(p.bidEnd), drandRound: BigInt(p.drandRound), burnLp: !!p.burnLp };
        const rc = await lpSend(await stakeSigner(), (k) => k.createLaunch(tuple), onStatus);
        const ev = lpEvent(rc, 'LaunchCreated');
        emit('launches');
        onStatus?.({ state: 'done' });
        return { id: ev ? Number(ev.args.id) : null, token: ev?.args.token ?? null };
      } catch (e) { throw fail(e); }
    },
  });
  // ------------------------------------------------------------ locks (release flag 'locks')
  // Same shape as hyde-client.js: lockTerms, locks, locksNow, lock, claim, unlock.
  // A lock lives in the private balance; its id is its current note. Each claim pays every closed hour
  // in one go; at the end, unlock pays the rest and gives the locked $SLASH back.
  if (featureOn('locks')) {
    const HOURS = [1, 6, 24, 168]; // HydeLocks.lockEpochs, epochs of one hour
    const H = 3600e3;
    const TERMS = { sizes: [10000, 100000, 1000000], terms: [{ hours: 1, weight: 1 }, { hours: 6, weight: 1.25 }, { hours: 24, weight: 1.5 }, { hours: 168, weight: 2 }], perkMin: 100000 };
    const H18 = { decimals: 18 };
    const sizeOf = (id) => (lockInfo ? human(lockInfo.sizes[id], H18) : TERMS.sizes[id]);
    const view = (l) => ({ id: l.leaf, size: sizeOf(l.sizeId), hours: HOURS[l.durationId], weight: TERMS.terms[l.durationId].weight,
      at: (l.endEpoch - HOURS[l.durationId] - 1) * H, unlockAt: l.endEpoch * H, share: l.claimable });
    const mine = () => (wallet?.locker ? wallet.lockList().map(view) : []);
    const find = (id) => wallet.lockList().find((x) => x.leaf === id);
    const claimOnce = async (l) => { injected(); return wallet.claimLock(l.leaf); };
    Object.assign(client, {
      lockTerms: () => JSON.parse(JSON.stringify(TERMS)),
      async locks() { requireWallet(); try { await loadLocks(); await syncAll(); } catch (e) { throw fail(e); } return mine(); },
      locksNow: mine,
      async lock({ size, hours }, { onStatus } = {}) {
        requireWallet();
        const sizeId = TERMS.sizes.indexOf(size), durationId = HOURS.indexOf(hours);
        if (sizeId < 0 || durationId < 0) throw new HydeError('input', 'Pick a size and a duration.');
        try { await loadLocks(); } catch (e) { throw fail(e); }
        if (!lockInfo) throw new HydeError('input', 'Locks open soon.');
        if (hydeFree() < sizeOf(sizeId)) throw new HydeError('funds', 'Not enough $SLASH.');
        onStatus?.({ state: 'signing' });
        const entry = addEntry({ kind: 'lock', token: 'HYDE', amount: size, hours, status: 'pending' });
        onStatus?.({ state: 'pending', id: entry.id });
        try {
          injected();
          await wallet.lock({ sizeId, durationId });
          await syncAll().catch(() => {});
          update(entry, { status: 'done' });
          emit('locks');
          onStatus?.({ state: 'done', id: entry.id });
          return mine().at(-1) ?? null;
        } catch (e) { update(entry, { status: 'error' }); throw fail(e); }
      },
      async claim({ id }, { onStatus } = {}) {
        requireWallet();
        const l = find(id);
        if (!l) throw new HydeError('input', 'This lock is gone.');
        if (!l.claimable) throw new HydeError('input', 'Nothing to claim yet. Come back after the hour.');
        if (l.ended) return client.unlock({ id }, { onStatus });
        onStatus?.({ state: 'signing' });
        const entry = addEntry({ kind: 'claim', token: 'HYDE', amount: 0, status: 'pending' });
        onStatus?.({ state: 'pending', id: entry.id });
        try {
          const r = await claimOnce(l);
          await syncAll().catch(() => {});
          update(entry, { status: 'done', amount: r.amount != null ? human(BigInt(r.amount), H18) : 0 });
          emit('locks');
          onStatus?.({ state: 'done', id: entry.id });
          return { ...entry };
        } catch (e) { update(entry, { status: 'error' }); emit('locks'); throw fail(e); }
      },
      async unlock({ id }, { onStatus } = {}) {
        requireWallet();
        let l = find(id);
        if (!l) throw new HydeError('input', 'This lock is gone.');
        if (!l.ended) throw new HydeError('input', 'This lock is not over yet.');
        onStatus?.({ state: 'signing' });
        const entry = addEntry({ kind: 'unlock', token: 'HYDE', amount: sizeOf(l.sizeId), status: 'pending' });
        onStatus?.({ state: 'pending', id: entry.id });
        let got = 0;
        try {
          // One claim pays everything; the loop only covers a claim cut short (a long gap with no keeper).
          for (let i = 0; i < 8; i++) {
            const r = await claimOnce(l);
            if (r.amount != null) got += human(BigInt(r.amount), H18);
            if (r.last) break;
            l = wallet.lockList().find((x) => x.sizeId === l.sizeId && x.durationId === l.durationId && x.endEpoch === l.endEpoch && x.cursor === r.toEpoch);
            if (!l) throw new HydeError('network', MESSAGES.network);
          }
          await syncAll().catch(() => {});
          update(entry, { status: 'done', amount: got || entry.amount });
          emit('locks');
          onStatus?.({ state: 'done', id: entry.id });
          return { ...entry };
        } catch (e) { update(entry, { status: 'error' }); emit('locks'); throw fail(e); }
      },
    });
  }
  // ------------------------------------------------------------ private staking (release flag 'staking')
  // Same shape as hyde-client.js: hypeStakeTerms, hypeStakes, hypeStakesNow, stakeHype, unstakeHype.
  // A stake lives in the private balance as one note; its id is its stake id.
  if (featureOn('staking')) {
    const H18 = { decimals: 18 };
    let terms = null; // { rate: kHYPE per HYPE, burnShare, minStake, maxStake, paused }
    let termsAt = 0;
    const values = new Map(); // stake id -> HYPE it would bring back now (before the pool fee)
    async function loadTerms(force = false) {
      if (!wallet) return terms;
      if (!wallet.staker) await wallet.sync();
      if (!wallet.staker) return null;
      if (terms && !force && Date.now() - termsAt < 60e3) return terms;
      const t = await wallet.stakeTerms();
      terms = { rate: t.rate > 0n ? 1e18 / Number(t.rate) : 0, burnShare: t.yieldBps / 10000, minStake: human(t.minStake, H18), maxStake: human(t.maxStake, H18), paused: t.paused };
      termsAt = Date.now();
      return terms;
    }
    async function refreshValues() {
      await Promise.all(wallet.stakeList().map(async (s) => {
        const p = await wallet.previewUnstake(s.stakeId);
        values.set(s.stakeId, human(p.hypeOut - p.toBuyback, H18));
      }));
    }
    const view = (s) => ({ id: s.stakeId, hype: human(s.hypeIn, H18), khype: human(s.khype, H18), at: s.time ? s.time * 1000 : Date.now(), value: values.get(s.stakeId) ?? 0 });
    const mine = () => (wallet?.staker ? wallet.stakeList().map(view) : []);
    Object.assign(client, {
      hypeStakeTerms() {
        if (!terms && wallet) loadTerms().then((t) => t && emit('stakes')).catch(() => {});
        return terms ? { ...terms } : null;
      },
      async hypeStakes() {
        requireWallet();
        try { await syncAll(); await loadTerms(); if (wallet.staker) await refreshValues(); } catch (e) { throw fail(e); }
        return mine();
      },
      hypeStakesNow: mine,
      async stakeHype({ amount }, { onStatus } = {}) {
        requireWallet();
        const a = Number(amount);
        try { await loadTerms(true); } catch (e) { throw fail(e); }
        if (!terms) throw new HydeError('input', 'Staking opens soon.');
        if (terms.paused) throw new HydeError('input', 'Staking is paused. Your stakes can still be closed.');
        if (!(a >= terms.minStake)) throw new HydeError('input', `Stake ${terms.minStake} HYPE or more.`);
        if (a > terms.maxStake) throw new HydeError('input', `Stake up to ${terms.maxStake} HYPE at once.`);
        if (a > priv.HYPE + 1e-9) throw new HydeError('funds', 'Not enough HYPE in your private balance.');
        onStatus?.({ state: 'signing' });
        const entry = addEntry({ kind: 'stake', token: 'HYPE', amount: a, status: 'pending' });
        onStatus?.({ state: 'pending', id: entry.id });
        try {
          injected();
          const r = await wallet.stake({ amount: units(a, H18) });
          await syncAll().catch(() => {});
          await refreshValues().catch(() => {});
          update(entry, { status: 'done' });
          emit('stakes'); emit('balances');
          onStatus?.({ state: 'done', id: entry.id });
          return mine().find((s) => s.id === r.stake?.stakeId) ?? null;
        } catch (e) { update(entry, { status: 'error' }); throw fail(e); }
      },
      async unstakeHype({ id }, { onStatus } = {}) {
        requireWallet();
        const s = wallet?.staker ? wallet.stakeList().find((x) => x.stakeId === String(id)) : null;
        if (!s) throw new HydeError('input', 'This stake is gone.');
        onStatus?.({ state: 'signing' });
        const entry = addEntry({ kind: 'unstake', token: 'HYPE', amount: 0, status: 'pending' });
        onStatus?.({ state: 'pending', id: entry.id });
        try {
          injected();
          const r = await wallet.unstake(s.stakeId);
          await syncAll().catch(() => {});
          values.delete(s.stakeId);
          update(entry, { status: 'done', amount: r.payout != null ? human(r.payout, H18) : 0 });
          emit('stakes'); emit('balances');
          onStatus?.({ state: 'done', id: entry.id });
          return { ...entry };
        } catch (e) { update(entry, { status: 'error' }); emit('stakes'); throw fail(e); }
      },
    });
  }
  return client;
}
