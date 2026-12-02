import { createHydeClient } from './hyde-client.real.js?v=slash-ticker';
import {
  $, $$, h, num, usd, usdSmall, sig, signedUsd, tokenAmt, shortAddr, ago, clock, tick, setTick,
  icon, spinner, toast, mark, popover, closePop, chips, reduceMotion, withUnit, sheet, morph,
} from './ui.js';
import { mountBackdrop } from './backdrop.js';
import * as report from './report.js';
import { mountDesk } from './desk.js';
import { mountLive } from './live.js?v=slash-ticker';
import { createPlans } from './plans.js?v=slash-ticker';
import { featureOn } from './features.js';
import { qrSvg } from './qr.js';
import { privacyCheck } from './score.js';
import { mountLinks } from './links.js';
import { mountReceipts } from './receipts.js';

// Release flags of the features that open after launch (launch.js: HYDE_FEATURES, ?demo shows them all).
const FLAGS = ['poolStats', 'dca', 'limit', 'payLinks', 'stake', 'claimLinks', 'linkCode', 'envelope', 'receipts', 'payQr', 'receiveAddr'];
const on = (k) => typeof window.HYDE_ON === 'function' && !!window.HYDE_ON(k);

// ?noyield shows the state before a live yield exists, ?fresh a wallet with nothing in HYDE yet,
// ?lock a wallet that already holds a 100k $SLASH lock (mock build only).
const qs = new URLSearchParams(location.search);
const clientOpts = { ...(qs.has('noyield') ? { apy: null } : {}), ...(qs.has('fresh') ? { fresh: true } : {}), ...(qs.has('nowallet') ? { nowallet: true } : {}), ...(qs.has('lock') ? { lock: true } : {}) };
const client = createHydeClient(clientOpts);
window.hyde = client; // test hook of the mock build
report.init({ demo: !!client.demo });

const TOKENS = client.tokens();
// A token is known by its key: the listed tokens keep their symbol, a token bought by address is known
// by that address. The symbol is only what the screen shows, so two tokens with one symbol never mix.
const keyOf = (t) => t.key ?? t.symbol;
const KEYED = TOKENS.some((t) => t.key);
const T = Object.fromEntries(TOKENS.map((t) => [keyOf(t), t]));
const sym = (k) => k === 'HYDE' ? 'SLASH' : T[k]?.symbol ?? (/^0x[0-9a-f]{40}$/.test(String(k)) ? shortAddr(k) : k);
// Only a listed token wears a coin logo; any other token gets its letter.
const mk = (k) => mark(sym(k), !!T[k] && !T[k].launchpad && T[k].logo !== null);
const BASE = TOKENS.slice(); // the listed tokens; bought tokens join TOKENS later
// Tokens bought later join the list, so their balance shows everywhere.
function syncTokens() {
  for (const t of client.tokens()) if (!T[keyOf(t)]) { if (!TOKENS.includes(t)) TOKENS.push(t); T[keyOf(t)] = t; }
}
const sz = (v) => num(v, 4, 0);
const TABS = ['deposit', 'send', 'swap', 'buy', 'trade', 'withdraw', 'lock'];
// Fees and lock terms from the client, with the same values as fallback (docs/TOKEN.md).
const FEES = client.fees?.() ?? { deposit: { pct: 0 }, send: { flat: 0.1, token: 'USDC' }, swap: { pct: 0.003 }, trade: { pct: 0.003 }, withdraw: { pct: 0.003 }, hydeCut: 0.5 };
const LOCK = client.lockTerms?.() ?? { sizes: [10000, 100000, 1000000], terms: [{ hours: 1, weight: 1 }, { hours: 6, weight: 1.25 }, { hours: 24, weight: 1.5 }, { hours: 168, weight: 2 }], perkMin: 100000 };
const canLock = typeof client.lock === 'function';
// Public $SLASH locks (flag 'stake'): the Lock tab and My locks show the wallet's own locks, in the open.
const stakeOn = () => featureOn('stake') && typeof client.stakeInfo === 'function';
// Private liquid staking (flag 'staking'): HYPE from the private balance earns as kHYPE, held for a private note.
const hypeStakeOn = () => featureOn('staking') && typeof client.stakeHype === 'function';
// The fee table and the $SLASH fee cut come with the client; without them the Fee row shows the live cost only.
const canPayHyde = typeof client.fees === 'function';
const store = {
  get(k) { try { return localStorage.getItem('hyde.' + k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('hyde.' + k) : localStorage.setItem('hyde.' + k, v); } catch {} },
};

const state = {
  connected: false,
  loading: false,
  tab: TABS.includes(qs.get('tab')) ? qs.get('tab') : TABS.includes(store.get('tab')) ? store.get('tab') : 'deposit',
  snap: null,
  accounts: [],
  history: [],
  locks: [],
  payHyde: canPayHyde && store.get('payHyde') === '1', // pay fees in $SLASH at half, burned
  busy: null, // { tab, phase: 'signing' | 'pending' | 'done', label }
  forms: {
    deposit: { token: 'USDC', size: null },
    send: { to: '', token: 'USDC', amount: '', parts: 1, many: false, list: '' },
    swap: { from: 'USDC', to: 'HYPE', amount: '' },
    buy: { side: 'buy', token: null, sell: null, pay: 'HYPE', amount: '', slip: 1, slipCustom: '', query: '', found: undefined, result: null, mode: 'now', every: 4, times: 5, price: '' },
    trade: { amount: '', parts: 3 },
    withdraw: { to: '', token: 'USDC', amount: '', mode: 'waves' },
    lock: { size: null, hours: 168, amount: '', opt: 1, what: 'hyde', hype: '' },
  },
  stake: null, // public locks once read: see client.stakeInfo()
};
const E = 'cubic-bezier(.22,1,.36,1)';
let form = null; // controller of the visible panel: { refresh() }
// Buy panel: the top tokens (loaded once) and the live quote.
let launch = null, launchLoad = null;
let bq = { key: '', q: null, loading: false, err: false }, bqTimer = 0;
function loadLaunch() {
  launchLoad ??= client.buyTokens().then((l) => { launch = l || []; }, () => { launch = []; launchLoad = null; });
  return launchLoad;
}
let opening = 0; // number of the Slash account being opened

// HYPE and kHYPE always show their own logo, set on a round disc.
const discMark = (s) => mark(s).replace('mark--img', `mark--img mark--disc mark--${s.toLowerCase()}`);
const slashMark = () => '<span class="mark mark--slash" aria-hidden="true"><img src="/brand/logo.svg?v=slash" width="13" height="13" alt=""></span>';
// ---------- balance ----------
const figEl = $('#balFig');
// One span per character so the veil can redact digit by digit.
const figUnit = () => h('span', { class: 'u fig__u' }, 'USD');
const figFmt = (v) => {
  if (figEl.classList.contains('is-red')) return [h('span', { class: 'fig__i' }, [0, 1, 2, 3, 4, 5].map(() => h('span', { class: 'c' }, '0'))), figUnit()];
  const s = num(Math.max(0, v), 2);
  const i = s.lastIndexOf('.');
  const ch = (c, k) => h('span', { class: /[.,]/.test(c) ? 'c fig__p' : 'c', 'data-k': k }, c);
  const int = h('span', { class: 'fig__i' }, [...s.slice(0, i)].map((c) => ch(c, 'i')));
  return [int, h('span', { class: 'fig__c' }, [...s.slice(i)].map((c) => ch(c, 'c'))), figUnit()];
};
function renderBalance(animate = true) {
  syncTokens();
  const bal = $('.bal');
  bal.classList.toggle('is-loading', state.loading);
  bal.classList.toggle('is-off', !state.connected && !state.loading);
  const total = state.snap?.totalUsd ?? 0;
  if (animate) tick(figEl, total, figFmt, { duration: 300 });
  else { setTick(figEl, total); figEl.replaceChildren(...figFmt(total)); }
  figEl.setAttribute('aria-label', veiled() ? 'Private balance hidden' : 'Private balance ' + usd(total));
  renderEarned();
  const ul = $('#holdings');
  ul.replaceChildren();
  if (state.snap) {
    for (const t of TOKENS) {
      const v = state.snap.priv[keyOf(t)];
      if (v <= 0) continue;
      ul.append(h('li', { class: 'hold', html: `${mk(keyOf(t))}<span class="hold__v num amt">${tokenAmt(v, t)}</span><span class="hold__s">${esc(t.symbol)}</span>` }));
    }
    for (const a of state.snap.arriving ?? []) {
      const t = T[a.key ?? a.symbol];
      if (!t || !(a.amount > 0)) continue;
      ul.append(h('li', { class: 'hold hold--in', html: `${mk(keyOf(t))}<span class="hold__v num amt">+${tokenAmt(a.amount, t)}</span><span class="hold__s">${esc(t.symbol)}</span><span class="hold__t">Clears in <span class="mono" data-ready="${Number(a.readyAt) || 0}">${clock(a.readyAt - Date.now())}</span></span>` }));
    }
  }
  // Connected with nothing inside yet: lead to the first deposit.
  $('#balEmpty').hidden = !(state.connected && !state.loading && state.snap && total <= 0);
  bal.classList.toggle('is-zero', !state.loading && total <= 0);
}
function renderEarned() {
  const el = $('#earned');
  const apy = state.snap ? state.snap.apy : client.yieldRate();
  const live = apy != null && apy > 0;
  $('.yield__apy').textContent = live ? '+' + num(apy * 100, 1) + '% a year' : 'Yield starts soon';
  $('#yield').classList.toggle('is-soon', !live);
  el.textContent = live && state.snap?.earnedToday != null ? '+' + usdSmall(state.snap.earnedToday) + ' today' : '';
}

// ---------- anonymity meter ----------
const LEVEL = { good: 'Good', fair: 'Fair', weak: 'Weak' };
function setMeter(level) {
  const a = $('#anon');
  if (a.dataset.level === level) return;
  a.dataset.level = level;
  $('#anonV').textContent = LEVEL[level];
}

// The demo says so; inside the landing, one button opens the app on its own page.
if (client.demo) $('#demo').hidden = false;
if (window.top !== window) $('#full').hidden = false;

// ---------- wallet ----------
const walletBtn = $('#wallet');
function renderWallet() {
  const addr = client.address();
  walletBtn.classList.toggle('is-on', !!addr);
  walletBtn.disabled = state.loading && !addr;
  if (state.loading && !addr) walletBtn.innerHTML = `${spinner()}<span>Connecting</span>`;
  else if (addr) walletBtn.innerHTML = `<span class="mono">${shortAddr(addr)}</span>${icon('chevron', 'ic--sm')}`;
  else walletBtn.textContent = 'Connect';
  walletBtn.setAttribute('aria-haspopup', addr ? 'menu' : 'false');
  walletBtn.setAttribute('aria-label', addr ? 'Wallet ' + shortAddr(addr) : 'Connect wallet');
}
walletBtn.addEventListener('click', () => {
  if (!client.address()) return openConnect(walletBtn);
  popover(walletBtn, [
    { value: 'copy', html: `${icon('copy')}<span>Copy address</span>` },
    ...(depositAddrOn() ? [{ value: 'deposit', html: `${icon('down')}<span>Deposit address</span>` }] : []),
    { value: 'out', html: `${icon('out')}<span>Disconnect</span>` },
  ], {
    role: 'menu', label: 'Wallet',
    onPick: async (v) => {
      if (v === 'deposit') depositAddressSheet(walletBtn);
      else if (v === 'copy') {
        try { await navigator.clipboard.writeText(client.address()); toast('Address copied.', { kind: 'done', ms: 2200 }); }
        catch { toast('Could not copy. Select it by hand.', { kind: 'error' }); }
      } else disconnect();
    },
  });
});

async function connect({ onError } = {}) {
  if (state.loading) return false;
  state.loading = true;
  renderAll();
  try {
    await client.connect();
    const [, accts, hist, lks] = await Promise.all([client.balances(), client.accounts(), client.history(), client.locks ? client.locks() : []]);
    state.snap = client.snapshot();
    state.accounts = accts;
    state.history = hist;
    state.locks = lks;
    state.connected = true;
    store.set('connected', '1');
    state.stake = null;
    loadStake();
    if (hypeStakeOn() && client.hypeStakes) client.hypeStakes().then(() => { hypeTerms = client.hypeStakeTerms?.() ?? hypeTerms; renderHypeStakes(); if (state.tab === 'lock') form?.refresh(); }).catch(() => {});
    setTimeout(() => moneyLinks.afterConnect());
    return true;
  } catch (e) {
    const msg = e.message || 'Could not connect.';
    report.fail('connect', msg);
    if (onError) onError(msg); else toast(msg, { kind: 'error' });
    return false;
  } finally {
    state.loading = false;
    renderAll(true);
  }
}

// Wallets that announce themselves in this browser, each with the name and icon it gives.
const announced = new Map();
window.addEventListener('eip6963:announceProvider', (e) => {
  const d = e.detail;
  if (!d?.info?.uuid || !d.provider || typeof d.info.name !== 'string') return;
  announced.set(d.info.uuid, { name: d.info.name.slice(0, 40), icon: /^data:image\//.test(d.info.icon || '') ? d.info.icon : '', provider: d.provider });
});
window.dispatchEvent(new Event('eip6963:requestProvider'));

// The wallets the client can use: each announced one, else the one this browser injects.
function openConnect(opener = document.activeElement) {
  if (client.address() || state.loading) return;
  // the demo needs no wallet: one click and its balances are there
  if (client.demo) return void connect();
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  const list = [...announced.values()];
  const found = list.length > 0 || (typeof client.hasWallet === 'function' ? client.hasWallet() : !!globalThis.ethereum);
  // One wallet in this browser: connect at once, no list to choose from.
  if (found && list.length <= 1) {
    if (list[0]) clientOpts.ethereum = list[0].provider;
    return void connect();
  }
  const err = h('p', { class: 'sheet__err', role: 'alert', hidden: true });
  const none = found ? null : h('p', { class: 'sheet__none', html: `${icon('alert')}<span>${matchMedia('(pointer: coarse)').matches ? 'No wallet found. Open this page in the browser of your wallet app.' : 'No wallet found. Add one to this browser, then reload the page.'}</span>` });
  // phone with no wallet: open this page inside a wallet app's browser
  const page = location.host + location.pathname + location.hash;
  const apps = found || !matchMedia('(pointer: coarse)').matches ? null : h('div', { class: 'wopts wapps' }, ...[
    ['MetaMask', 'https://metamask.app.link/dapp/' + page],
    ['Trust Wallet', 'https://link.trustwallet.com/open_url?coin_id=60&url=' + encodeURIComponent('https://' + page)],
    ['Coinbase Wallet', 'https://go.cb-w.com/dapp?cb_url=' + encodeURIComponent('https://' + page)],
  ].map(([n, u]) => { const a = h('a', { class: 'wopt', href: u, rel: 'noopener' }, h('span', { class: 'wopt__ic' }), h('span', { class: 'wopt__m' }, h('span', { class: 'wopt__t' }, 'Open in ' + n)), h('span', { class: 'wopt__end' })); a.firstChild.innerHTML = icon('wallet'); a.lastChild.innerHTML = icon('arrow', 'wopt__go'); return a; }));
  const rows = (list.length ? list : [{ name: 'Browser wallet', icon: '', provider: null }]).map((w, i) => {
    const opt = h('button', { type: 'button', class: 'wopt' + (i === 0 ? ' sheet__go' : ''), ...(i === 0 ? { id: 'walletOpt' } : {}) });
    const ic = h('span', { class: 'wopt__ic' });
    if (w.icon) ic.append(h('img', { src: w.icon, alt: '', width: '24', height: '24' }));
    else ic.innerHTML = icon('wallet');
    const t = h('span', { class: 'wopt__t' }, w.name);
    const sub = h('span', { class: 'wopt__s' });
    const end = h('span', { class: 'wopt__end' });
    opt.append(ic, h('span', { class: 'wopt__m' }, t, sub), end);
    opt.paint = (busy) => {
      opt.disabled = busy;
      opt.setAttribute('aria-busy', String(busy));
      sub.textContent = busy ? 'Confirm in your wallet' : found ? 'Found in this browser' : 'Not found in this browser';
      end.innerHTML = busy ? spinner() : icon('arrow', 'wopt__go');
    };
    opt.wallet = w;
    return opt;
  });
  const s = sheet({
    title: 'Connect a wallet', opener,
    body: [
      h('p', { class: 'sheet__l' }, 'Use the wallet that holds your funds on Elysium.'),
      h('div', { class: 'wopts' }, rows), none, apps, err,
      h('p', { class: 'sheet__safe', html: `${icon('lock', 'ic--sm')}<span>You sign one message to connect. It moves no funds.</span>` }),
    ],
  });
  rows.forEach((r) => r.paint(false));
  for (const opt of rows) {
    opt.addEventListener('click', async () => {
      err.hidden = true;
      if (opt.wallet.provider) clientOpts.ethereum = opt.wallet.provider;
      const p = connect({ onError: (m) => {
        if (none) { none.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 240 }); return; }
        err.textContent = m; err.hidden = false;
      } });
      rows.forEach((r) => { r.disabled = true; });
      opt.paint(true);
      if (await p) s.close(false);
      else { rows.forEach((r) => r.paint(false)); opt.focus(); }
    });
  }
}
async function disconnect() {
  await client.disconnect();
  Object.assign(state, { connected: false, snap: null, accounts: [], history: [], locks: [], busy: null, stake: null });
  store.set('connected', null);
  renderAll(true);
  loadStake();
}

// ---------- tabs ----------
const tabsEl = $('#tabs');
const tabBtns = $$('.tab', tabsEl);
// The tab lives in the address (?tab=), so Back and Forward move between tabs and a reload keeps it.
function tabUrl(name) {
  const u = new URL(location.href);
  u.searchParams.set('tab', name);
  u.hash = '';
  return u.pathname + u.search;
}
function setTab(name, { focus = false, nav = 'push' } = {}) {
  const prev = state.tab;
  state.tab = name;
  store.set('tab', name);
  if (nav !== 'none' && new URLSearchParams(location.search).get('tab') !== name) history[nav === 'replace' ? 'replaceState' : 'pushState'](null, '', tabUrl(name));
  tabBtns.forEach((b) => {
    const on = b.dataset.tab === name;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  });
  $('#panel').setAttribute('aria-labelledby', 'tab-' + name);
  morph($('#panel'), () => renderPanel(prev !== name), { fade: false });
}
tabBtns.forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
tabsEl.addEventListener('keydown', (e) => {
  const i = TABS.indexOf(state.tab);
  let j = null;
  if (e.key === 'ArrowRight') j = (i + 1) % TABS.length;
  if (e.key === 'ArrowLeft') j = (i - 1 + TABS.length) % TABS.length;
  if (e.key === 'Home') j = 0;
  if (e.key === 'End') j = TABS.length - 1;
  if (j == null) return;
  e.preventDefault();
  setTab(TABS[j], { focus: true });
});

// ---------- panel building blocks ----------
function priv(sym) { return state.snap?.priv[sym] ?? 0; }
function walletBal(sym) { return state.snap?.wallet[sym] ?? 0; }
// While amounts are hidden, the button must not tell how much is there.
function lacks(k) { return veiled() ? 'Check amount' : `Not enough ${sym(k)}`; }
function parseAmt(s) { const v = parseFloat(s); return Number.isFinite(v) ? v : 0; }
// Typed amounts: "," groups thousands, "." starts the decimals.
function group(v) {
  const s = String(v ?? '');
  const i = s.indexOf('.');
  const int = i < 0 ? s : s.slice(0, i);
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (i < 0 ? '' : s.slice(i));
}
function clean(s, dp) {
  let v = s.replace(/[^\d.]/g, '');
  const i = v.indexOf('.');
  if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '').slice(0, dp);
  if (dp === 0) v = v.replace('.', '');
  if (/^0\d/.test(v)) v = v.replace(/^0+(?=\d)/, '');
  return v;
}
const fiat = (v) => '≈ ' + usdSmall(v);
const MASK = '••••••';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const ACTION = {
  deposit: ['Deposit', 'Move money from your wallet into your private balance.'],
  send: ['Send privately', 'Pay any address or name. Nobody sees who or how much.'],
  swap: ['Swap privately', 'Trade listed tokens in the next batch on Elysium.'],
  buy: ['Buy privately', 'Buy or sell any Elysium token from your private balance.'],
  trade: ['Open a Slash account', 'A fresh Hyperliquid account with no link to your wallet.'],
  withdraw: ['Withdraw', 'Move money from your private balance to any wallet.'],
  lock: ['Lock $SLASH', 'Hold it where nobody can see you hold it.'],
};
const STAKE_HEAD = ['Lock $SLASH', 'Choose how long to lock it.'];
const HYPE_STAKE_HEAD = ['Stake HYPE', 'Earn staking yield on HYPE that nobody can tie to you.'];
function actHead(tab) {
  const [t, l] = tab === 'lock' && hypeStakeOn() && state.forms.lock.what === 'hype' ? HYPE_STAKE_HEAD : tab === 'lock' && stakeOn() ? STAKE_HEAD : ACTION[tab];
  // On a computer the long line waits behind the mark, so the form fits the window.
  const tip = h('span', { class: 'act-h__i', tabindex: '0', role: 'img', 'aria-label': l, 'data-tip': l, html: icon('info', 'ic--sm') });
  return h('div', { class: 'act-h' }, h('h2', { class: 'act-h__t' }, t), tip, h('p', { class: 'act-h__l' }, l));
}

// The largest move of `sym` that keeps anonymity good, read from the client, rounded down to 2 digits.
function privateUpTo(sym) {
  const good = (x) => client.anonymity(x, sym).level === 'good';
  let hi = 1;
  while (good(hi) && hi < 1e12) hi *= 10;
  if (hi >= 1e12) return null;
  let lo = 0;
  for (let i = 0; i < 48; i++) { const m = (lo + hi) / 2; if (good(m)) lo = m; else hi = m; }
  if (!(lo > 0)) return null;
  const p = 10 ** (Math.floor(Math.log10(lo)) - 1);
  return Math.floor(lo / p + 1e-9) * p;
}
const limitText = (k) => { const x = privateUpTo(k); return x ? `${sig(x, 2)} ${esc(sym(k))} a move` : 'Up to your balance'; };
// A lock of the perk size or more opens Hyperliquid accounts at 0%.
const hasPerk = () => state.locks.some((l) => l.size >= LOCK.perkMin);
const pct = (p) => num(p * 100, 2, 0) + '%';
// The Fee row of a paid action. Paid in $SLASH: half, struck price before it, burned.
function feeHtml(tab) {
  const f = FEES[tab];
  if (tab === 'trade' && hasPerk()) return `<span class="sum__was">${pct(f.pct)}</span><span>0% with your lock</span>`;
  const cut = 1 - FEES.hydeCut;
  const show = (k) => (f.flat != null ? `${num(f.flat * k, 2)} ${f.token}` : pct(f.pct * k));
  if (!state.payHyde) return `<span>${show(1)}</span>`;
  return `<span class="sum__was">${show(1)}</span><span>${show(cut)} in $SLASH</span><span class="tag tag--uv sum__burn">Burned</span>`;
}
// The live cost of a send or a withdrawal, when the client can tell: { flat, rate, max } in the token itself.
// Asked once per token, split and balance; the form repaints when the answer lands.
const costs = new Map(), asks = new Map();
const costKey = (kind, token, parts) => [kind, token, parts, priv(token)].join('|');
function costOf(kind, token, parts = 1) {
  if (typeof client.cost !== 'function' || !state.connected) return null;
  const key = costKey(kind, token, parts);
  if (!asks.has(key)) asks.set(key, client.cost({ kind, token, parts }).then((c) => { costs.set(key, c ?? null); if (c && state.tab === (kind === 'stake' ? 'lock' : kind)) form?.refresh(); }, (e) => { if (/fee is unusually high/.test(String(e?.message))) toast(e.message, { kind: 'error', key: 'fee' }); }));
  return costs.get(key) ?? null;
}
// Max waits for the answer, so the first tap is already right.
async function roomNow(kind, token, parts) { costOf(kind, token, parts); await asks.get(costKey(kind, token, parts)); return room(kind, token, parts); }
// The most that can leave once the fee is paid on top.
function room(kind, token, parts) { const c = costOf(kind, token, parts); return c ? Math.min(c.max, priv(token)) : priv(token); }
function costHtml(kind, token, parts, amount) {
  if (typeof client.cost !== 'function') return null;
  const c = costOf(kind, token, parts);
  if (!c) return `<span>${state.connected ? 'Checking' : 'Shown once connected'}</span>`;
  return `<span class="num">${tokenAmt(c.flat + amount * c.rate, T[token])} ${esc(sym(token))}</span>`;
}
// The switch under the Fee row: pay in $SLASH at -50%. Not offered when the fee is already 0.
function hydeSwitch(onChange) {
  const b = h('button', { type: 'button', class: 'sw', role: 'switch' });
  b.innerHTML = '<span class="sw__t" aria-hidden="true"><span class="sw__k"></span></span><span class="sw__l">Pay in $SLASH</span><span class="sw__d num">-50%</span>';
  const paint = () => b.setAttribute('aria-checked', String(state.payHyde));
  b.addEventListener('click', () => { state.payHyde = !state.payHyde; store.set('payHyde', state.payHyde ? '1' : null); paint(); onChange(); });
  paint();
  return b;
}
const fmtDate = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const kSize = (v) => (v >= 1e6 ? num(v / 1e6, 1, 0) + 'M' : v >= 1e3 ? num(v / 1e3, 1, 0) + 'k' : num(v, 0));
const times = (w) => '×' + num(w, 1, 0);

function tokenButton(cur, { onPick, label, list = TOKENS, showBal = 'priv' }) {
  const wrap = h('div', { class: 'anchor' });
  const b = h('button', { type: 'button', class: 'tok', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label + ': ' + sym(cur) });
  b.innerHTML = `${mk(cur)}<span class="tok__s">${esc(sym(cur))}</span>${icon('chevron', 'ic--sm tok__c')}`;
  b.addEventListener('click', () => popover(b, list.map((t) => {
    const bal = showBal === 'wallet' ? walletBal(keyOf(t)) : priv(keyOf(t));
    return {
      value: keyOf(t),
      html: `${mk(keyOf(t))}<span class="pop__main"><span class="pop__s">${esc(t.symbol)}</span><span class="pop__n">${esc(t.name)}</span></span><span class="pop__b num amt">${state.connected ? tokenAmt(bal, t) : ''}</span>${icon('check', 'pop__ck')}`,
    };
  }), { selected: cur, onPick, label: label === 'Token' ? 'Pick a token' : label }));
  b.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); b.click(); } });
  wrap.append(b);
  return wrap;
}

function availRow() {
  const row = h('div', { class: 'avail' });
  const t = h('span', { class: 'avail__t' });
  const v = h('span', { class: 'avail__v num amt' });
  const max = h('button', { type: 'button', class: 'link avail__max' }, 'Max');
  row.append(t, v, max);
  new MutationObserver(() => row.classList.toggle('is-empty', !v.textContent)).observe(v, { childList: true, characterData: true, subtree: true });
  row.classList.add('is-empty');
  return { row, t, v, max };
}

// The "from" field: caption and balance line, the amount and its token, the dollar value under it.
// `fixed` renders the chosen size without typing (deposit).
function amountField({ label, value, dp, onInput, onEnter, side, extra, fixed = false, id }) {
  const box = h('div', { class: 'field field--amt' + (fixed ? ' is-fixed' : '') });
  const av = availRow();
  const top = h('div', { class: 'field__top' }, h('span', { class: 'field__cap' }, label), av.row);
  const row = h('div', { class: 'field__row' });
  let input;
  if (fixed) {
    input = h('output', { class: 'field__in num', id, 'aria-label': label }, value);
  } else {
    input = h('input', {
      class: 'field__in num', id, type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false',
      placeholder: '0', 'aria-label': label, value: group(value),
    });
    // A typed comma is the decimal point (phone keypads show it in many countries).
    input.addEventListener('beforeinput', (e) => {
      if (e.inputType !== 'insertText' || e.data !== ',') return;
      e.preventDefault();
      if (input.value.includes('.') || dp() === 0) return;
      input.setRangeText('.', input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input'));
    });
    input.addEventListener('input', () => {
      // Keep the caret after the same count of digits once separators move.
      const before = input.value.slice(0, input.selectionStart).replace(/,/g, '').length;
      const c = clean(input.value, dp());
      const g = group(c);
      if (g !== input.value) {
        input.value = g;
        let p = 0;
        for (let k = 0; p < g.length && k < before; p++) if (g[p] !== ',') k++;
        input.setSelectionRange(p, p);
      }
      onInput(c);
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } });
    box.addEventListener('pointerdown', (e) => { if (e.target === box || e.target === row || e.target === top) { e.preventDefault(); input.focus(); } });
  }
  const usdEl = h('div', { class: 'field__usd num' });
  row.append(input, side);
  box.append(top, row, usdEl);
  if (extra) box.append(extra);
  return {
    box, input, av,
    set: (v) => { input.value = group(v); },
    usd: (v) => { const s = fiat(v); if (usdEl.textContent !== s) usdEl.textContent = s; },
  };
}

// The "into" field: what lands on the other side, live.
function intoField({ label, tag, side }) {
  const box = h('div', { class: 'field field--into' });
  const cap = h('span', { class: 'field__cap' }, label);
  const out = h('output', { class: 'field__in num' });
  const foot = h('div', { class: 'field__usd' });
  box.append(h('div', { class: 'field__top' }, cap, tag), h('div', { class: 'field__row' }, out, side || ''), foot);
  return {
    box, cap, out, foot,
    set(text, unit) {
      out.replaceChildren(...(unit ? withUnit(text, unit) : [text]));
      box.classList.toggle('is-empty', !(parseFloat(String(text).replace(/,/g, '')) > 0));
    },
  };
}
const tag = (text, kind = '') => h('span', { class: 'tag' + (kind ? ' tag--' + kind : ''), html: `${icon(kind === 'uv' ? 'lock' : 'eye', 'ic--xs')}<span>${text}</span>` });
// The chip on the seam between the two fields.
const seam = (content) => h('div', { class: 'seam' }, content || h('span', { class: 'seam__chip', 'aria-hidden': 'true', html: icon('down', 'ic--sm') }));

function textField({ value, placeholder, label, onInput, onEnter, id }) {
  const box = h('div', { class: 'field field--txt' });
  const lab = h('label', { class: 'field__lab', for: id }, label);
  const input = h('input', {
    class: 'field__in field__in--txt', id, type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off',
    placeholder, value,
  });
  const hint = h('span', { class: 'field__hint mono' });
  input.addEventListener('input', () => onInput(input.value.trim()));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } });
  box.append(lab, input, hint);
  return { box, input, hint };
}

// Fee, Arrives, Limit: the same three rows before every button.
// With `onPay`, the Fee row carries the $SLASH switch.
function summary({ keys = ['Fee', 'Arrives', 'Limit'], onPay } = {}) {
  const el = h('dl', { class: 'sum' });
  const vals = {};
  let sw = null;
  for (const k of keys) {
    const v = h('dd', { class: 'sum__v' });
    const r = h('div', { class: 'sum__r' }, h('dt', { class: 'sum__l' }, k), v);
    if (k === 'Fee' && onPay && canPayHyde) {
      sw = hydeSwitch(onPay);
      r.classList.add('sum__r--fee');
      r.append(h('div', { class: 'sum__x' }, sw));
    }
    el.append(r);
    vals[k] = v;
  }
  return {
    el,
    set(k, html) { if (vals[k].innerHTML !== html) vals[k].innerHTML = html; },
    // The switch shows only while there is a fee to cut.
    paySwitch(on) { if (sw && sw.parentElement.hidden === on) sw.parentElement.hidden = !on; },
  };
}
const batchIn = () => 'Next batch in <span class="mono" data-batch></span>';

function adviceRow() {
  const row = h('div', { class: 'advice', hidden: true, role: 'status' });
  row.innerHTML = `<span class="advice__ic">${icon('alert')}</span><span class="advice__t"></span>`;
  const act = h('button', { type: 'button', class: 'link link--uv advice__a' });
  row.append(act);
  return {
    row,
    set(text, actionLabel, fn) {
      const show = !!text;
      if (row.hidden === show) row.hidden = !show;
      if (!show) return;
      row.querySelector('.advice__t').textContent = text;
      act.hidden = !actionLabel;
      act.textContent = actionLabel || '';
      act.onclick = fn || null;
    },
  };
}

// ---------- what the public sees ----------
// rows: [label, value, kind]. kind: 'mask' hidden, 'safe' nothing to link, 'public' anyone can read it,
// 'amount' a public amount (hidden with the veil), 'addr' a public address.
const seesList = $('#seesList');
function paintSees(rows) {
  const key = rows.map((r) => r[0]).join('|');
  const fresh = seesList.dataset.key !== key;
  if (fresh) {
    seesList.dataset.key = key;
    seesList.replaceChildren(...rows.map(([l]) => h('div', { class: 'sees__r' }, h('dt', { class: 'sees__l' }, l), h('dd', { class: 'sees__v' }))));
  }
  rows.forEach(([, v, kind], i) => {
    const dd = seesList.children[i].lastElementChild;
    let html;
    if (kind === 'mask') html = `<span class="mask" aria-label="Hidden">${MASK}</span>`;
    else if (kind === 'safe') html = `${icon('lock', 'ic--xs sees__ic')}<span>${esc(v)}</span>`;
    else html = `${icon('eye', 'ic--xs sees__ic')}<span class="${kind === 'amount' ? 'num amt' : kind === 'addr' ? 'mono' : ''}">${esc(v)}</span>`;
    if (dd.innerHTML !== html) {
      const was = dd.innerHTML;
      dd.innerHTML = html;
      if (was && !fresh && !reduceMotion()) dd.parentElement.animate([{ backgroundColor: 'rgb(143 200 255 / .08)' }, { backgroundColor: 'rgb(143 200 255 / 0)' }], { duration: 560, easing: E });
    }
    dd.dataset.kind = kind;
  });
}

function primary() {
  const b = h('button', { type: 'button', class: 'btn btn--uv btn--big' });
  b.innerHTML = '<span class="btn__in"></span>';
  return b;
}
// Paint the main button from the busy state, else from `idle` = { label, disabled }.
function paintButton(b, tab, idle) {
  const busy = state.busy?.tab === tab ? state.busy : null;
  const inner = b.firstElementChild;
  let html, dis, mode = '';
  if (!state.connected) { html = state.loading ? `${spinner()}<span>${client.demo ? 'Connecting' : 'Confirm in your wallet'}</span>` : 'Connect wallet'; dis = state.loading; mode = state.loading ? 'busy' : ''; }
  else if (busy?.phase === 'signing') { html = `${spinner()}<span>Confirm in your wallet</span>`; dis = true; mode = 'busy'; }
  else if (busy?.phase === 'pending') { html = `${spinner()}<span>${esc(busy.label)}</span>`; dis = true; mode = 'busy'; }
  else if (busy?.phase === 'done') { html = `${icon('check')}<span>${esc(busy.label)}</span>`; dis = true; mode = 'done'; }
  else if (state.busy && state.busy.phase !== 'done') { html = 'Finish in your wallet first'; dis = true; }
  else { html = esc(idle.label); dis = idle.disabled; }
  if (inner.innerHTML !== html) inner.innerHTML = html;
  b.disabled = !!dis;
  b.dataset.mode = mode;
  b.setAttribute('aria-busy', String(mode === 'busy'));
}

async function run(tab, fn, opts = {}) {
  const { pendingLabel, doneLabel, releaseOn = 'done', onError, onFunds } = opts;
  if (state.busy && state.busy.phase !== 'done') return;
  $('#panel .fail')?.remove();
  state.busy = { tab, phase: 'signing' };
  form?.refresh();
  let released = false;
  const release = (label) => {
    if (released) return;
    released = true;
    report.ok(tab);
    state.busy = { tab, phase: 'done', label };
    form?.refresh();
    setTimeout(() => { if (state.busy?.phase === 'done' && state.busy.tab === tab) state.busy = null; resetForm(tab); }, 1500);
  };
  try {
    await fn((s) => {
      if (s.state === 'pending' || s.state === 'in-batch' || s.state === 'wave') {
        if (!released && state.busy?.phase === 'signing') { state.busy = { tab, phase: 'pending', label: pendingLabel }; form?.refresh(); }
        if (releaseOn === s.state || (releaseOn === 'pending' && s.state !== 'signing')) release(doneLabel(s));
      }
      if (s.state === 'done') release(doneLabel(s));
    });
  } catch (e) {
    if (!released) { state.busy = null; form?.refresh(); }
    const msg = e.message || 'Something went wrong.';
    report.fail(tab, msg);
    // A declined or dropped request can run again as is: offer it in place.
    // A price move or a late order can run again with a fresh price: also in place.
    if (!released && ['network', 'rejected', 'slippage', 'expired'].includes(e.code) && state.tab === tab) failRow(msg, () => run(tab, fn, opts));
    // Too little balance: one fix in place (sell what is held, or deposit more).
    else if (!released && e.code === 'funds' && onFunds && state.tab === tab) failRow(msg, onFunds.fn, onFunds.label);
    else toast(msg, { kind: 'error' });
    onError?.(e);
    if (!released) $('#panel .btn--big')?.animate?.(reduceMotion() ? [] : [
      { transform: 'translateX(0)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(0)' },
    ], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
  }
}
function failRow(text, retry, label = 'Retry') {
  const btn = $('#panel .btn--big');
  if (!btn) return toast(text, { kind: 'error' });
  const row = h('div', { class: 'fail', role: 'alert' });
  row.innerHTML = `<span class="fail__ic">${icon('alert')}</span><span class="fail__t"></span>`;
  row.querySelector('.fail__t').textContent = text;
  row.append(h('button', { type: 'button', class: 'link link--uv fail__a', onclick: retry }, label));
  btn.before(row);
}
function resetForm(tab) {
  const f = state.forms[tab];
  if ('amount' in f) f.amount = '';
  if (tab === 'send') f.parts = 1;
  if (tab === 'trade') f.parts = 3;
  if (tab === 'lock') f.size = null;
  if (state.tab === tab) renderPanel(false);
}
const typed = (a, t) => (a > 0 ? num(a, t?.dp ?? 2, 0) : '0');

// ---------- panels ----------
const builders = {
  deposit() {
    const f = state.forms.deposit;
    const t = () => T[f.token];
    if (f.size != null && !t().sizes.includes(f.size)) f.size = null;
    const sizes = chips(t().sizes.map((s) => ({ value: s, label: sz(s) })), {
      value: f.size, label: 'Size', cls: 'chips--in', onChange: (v) => { f.size = v; amt.input.textContent = sz(v); refresh(); },
    });
    const amt = amountField({
      label: 'From your wallet', value: f.size == null ? '0' : sz(f.size), fixed: true, id: 'amt', extra: sizes.el,
      side: tokenButton(f.token, { label: 'Token', showBal: 'wallet', list: BASE, onPick: (s) => { f.token = s; renderPanel(false); } }),
    });
    // Max picks the largest size the wallet can cover.
    const fit = () => t().sizes.filter((s) => s <= walletBal(f.token) + 1e-9).at(-1);
    amt.av.max.addEventListener('click', () => { const s = fit(); if (!s) return; f.size = s; sizes.set(s); amt.input.textContent = sz(s); refresh(); });
    const into = intoField({ label: 'Into your private balance', tag: tag('Only you', 'uv') });
    const adv = adviceRow();
    const sum = summary({ keys: ['Fee', 'Arrives'] });
    const btn = primary();
    btn.addEventListener('click', submit);
    function refresh() {
      amt.av.t.textContent = 'In wallet';
      amt.av.v.textContent = state.connected ? tokenAmt(walletBal(f.token), t()) + ' ' + f.token : '';
      amt.av.max.hidden = !state.connected || !fit();
      const a = f.size ?? 0;
      amt.input.classList.toggle('is-ph', !a);
      if (!a) amt.input.textContent = '0';
      amt.usd(a * t().price);
      into.set(sz(a), f.token);
      const an = client.anonymity(a, f.token);
      setMeter(a ? an.level : 'good');
      const smaller = a ? t().sizes.filter((s) => s < a && client.anonymity(s, f.token).level === 'good').at(-1) : null;
      adv.set(an.level !== 'good' && smaller ? `Deposit ${sz(smaller)} at a time.` : '', smaller ? `Use ${sz(smaller)}` : '', () => { f.size = smaller; renderPanel(false); });
      sum.set('Fee', 'Network fee only');
      sum.set('Arrives', 'Once it clears');
      const short = state.connected && walletBal(f.token) < a;
      paintButton(btn, 'deposit', { label: !a ? 'Pick an amount' : short ? `Not enough ${f.token} in wallet` : `Deposit ${sz(a)} ${f.token}`, disabled: !a || short });
      paintSees([
        ['Your wallet', 'Shows the deposit', 'public'],
        ['Amount', `${sz(a)} ${f.token}`, 'amount'],
        ['Where it goes', 'Nobody can tell', 'safe'],
        ['Your next moves', 'Not linked to it', 'safe'],
      ]);
    }
    function submit() {
      if (!state.connected) return openConnect(btn);
      if (btn.disabled || !f.size) return;
      const { token, size } = f;
      run('deposit', (onStatus) => client.deposit({ token, size }, { onStatus }), {
        pendingLabel: 'Depositing', doneLabel: () => 'Ready in your private balance',
      });
    }
    return { nodes: [amt.box, seam(), into.box, adv.row, sum.el, btn], refresh, first: sizes.el.querySelector('[tabindex="0"]') };
  },

  send() {
    const f = state.forms.send;
    const t = () => T[f.token];
    // One person or many (pay links and pay many open together), and the link to ask for a payment.
    const links = on('payLinks');
    if (!links) f.many = false;
    const whoGrp = links ? chips([{ value: false, label: 'One person' }, { value: true, label: 'Many' }], {
      value: f.many, label: 'Send to', cls: 'chips--seg',
      onChange: (v) => { if (v === f.many) return; f.many = v; renderPanel(false); $('#panel .chips--seg [tabindex="0"]')?.focus(); },
    }).el : null;
    const ask = links ? h('div', { class: 'panel__more' }, h('button', { type: 'button', class: 'link link--uv', onclick: (e) => payLinkSheet(e.currentTarget) }, 'Ask for a payment with a link')) : null;
    if (f.many) return sendMany(whoGrp, ask);
    const to = textField({ id: 'to', label: 'To', placeholder: client.demo ? 'Address or name.hl' : 'Address', value: f.to, onInput: (v) => { f.to = v; refresh(); }, onEnter: () => amt.input.focus() });
    const amt = amountField({
      label: 'You send', id: 'amt', value: f.amount, dp: () => t().dp, onInput: (v) => { f.amount = v; refresh(); }, onEnter: submit,
      side: tokenButton(f.token, { label: 'Token', onPick: (s) => { f.token = s; f.amount = ''; renderPanel(false); } }),
    });
    amt.av.max.addEventListener('click', async () => { f.amount = String(await roomNow('send', f.token, f.parts)); amt.set(f.amount); refresh(); amt.input.focus(); });
    const adv = adviceRow();
    const sum = summary({ onPay: () => refresh() });
    const btn = primary();
    btn.addEventListener('click', submit);
    function refresh() {
      amt.av.t.textContent = 'Available';
      amt.av.v.textContent = state.connected ? tokenAmt(priv(f.token), t()) + ' ' + sym(f.token) : '';
      amt.av.max.hidden = !state.connected;
      const a = parseAmt(f.amount);
      amt.usd(a * t().price);
      const whole = client.anonymity(a, f.token);
      const now = client.anonymity(a / f.parts, f.token);
      setMeter(now.level);
      if (now.level !== 'good' && whole.parts > f.parts) adv.set(`Split into ${whole.parts} sends.`, 'Split', () => { f.parts = whole.parts; refresh(); });
      else if (f.parts > 1 && a > 0) adv.set(`Goes out in ${f.parts} parts.`, 'Undo', () => { f.parts = 1; refresh(); });
      else adv.set('');
      const r = client.resolve(f.to);
      const bad = !!f.to && !r.ok && f.to.length > 5;
      to.box.classList.toggle('is-bad', bad);
      to.hint.textContent = r.ok && r.name ? shortAddr(r.address) : bad && (document.activeElement !== to.input || f.to.length >= 42) ? 'Not a valid address' : '';
      sum.set('Fee', costHtml('send', f.token, f.parts, a) ?? feeHtml('send'));
      sum.set('Arrives', f.parts > 1 ? `In ${f.parts} parts` : 'Once it clears');
      sum.set('Limit', limitText(f.token));
      let label = f.parts > 1 ? `Send in ${f.parts} parts` : 'Send', dis = false;
      if (!f.to) { label = 'Enter an address or a name'; dis = true; }
      else if (!r.ok) { label = 'Check the address'; dis = true; }
      else if (!(a > 0)) { label = 'Enter an amount'; dis = true; }
      else if (a > priv(f.token) + 1e-9) { label = lacks(f.token); dis = true; }
      else if (a > room('send', f.token, f.parts) + 1e-9) { label = 'Leave room for the fee'; dis = true; }
      paintButton(btn, 'send', { label, disabled: dis });
      paintSees([
        ['Sender', 'Never shows', 'safe'],
        ['Receiver', '', 'mask'],
        ['Amount', '', 'mask'],
        ['Token', '', 'mask'],
      ]);
    }
    function submit() {
      if (!state.connected) return openConnect(btn);
      if (btn.disabled) return;
      const args = { to: f.to, token: f.token, amount: parseAmt(f.amount), parts: f.parts, payInHyde: state.payHyde };
      const who = client.resolve(f.to).name || shortAddr(f.to);
      run('send', (onStatus) => client.send(args, {
        onStatus: (s) => { onStatus(s); if (s.state === 'done' && args.parts > 1) toast(`${tokenAmt(args.amount, T[args.token])} ${sym(args.token)} sent to ${who}.`, { kind: 'done' }); },
      }), {
        pendingLabel: 'Sending', releaseOn: args.parts > 1 ? 'pending' : 'done',
        doneLabel: () => (args.parts > 1 ? `Sending in ${args.parts} parts` : `Sent to ${who}`),
      });
    }
    // leaving the address field shows what is wrong with it
    to.input.addEventListener('blur', () => { if (to.input.isConnected) refresh(); });
    return { nodes: [whoGrp, to.box, amt.box, adv.row, sum.el, btn, ask, moneyLinks.buttons()], refresh, first: to.input };
  },

  swap() {
    const f = state.forms.swap;
    const pick = (side) => (s) => {
      if (s === f[side === 'from' ? 'to' : 'from']) { const o = f.from; f.from = f.to; f.to = o; }
      else f[side] = s;
      renderPanel(false);
    };
    const amt = amountField({
      label: 'You swap', id: 'amt', value: f.amount, dp: () => T[f.from].dp, onInput: (v) => { f.amount = v; refresh(); }, onEnter: submit,
      side: tokenButton(f.from, { label: 'From', list: BASE, onPick: pick('from') }),
    });
    amt.av.max.addEventListener('click', () => { f.amount = String(priv(f.from)); amt.set(f.amount); refresh(); amt.input.focus(); });
    const flip = h('button', { type: 'button', class: 'flip', 'aria-label': 'Swap direction', html: icon('flip', 'ic--sm') });
    flip.addEventListener('click', () => {
      const o = f.from; f.from = f.to; f.to = o;
      const q = client.quote({ from: f.to, to: f.from, amount: parseAmt(f.amount) });
      f.amount = q > 0 ? String(q) : '';
      renderPanel(false);
      $('#panel .flip')?.focus();
    });
    const into = intoField({ label: 'You get about', tag: tag('Only you', 'uv'), side: tokenButton(f.to, { label: 'To', list: BASE, onPick: pick('to') }) });
    const adv = adviceRow();
    const sum = summary({ onPay: () => refresh() });
    const btn = primary();
    btn.addEventListener('click', submit);
    function refresh() {
      amt.av.t.textContent = 'Available';
      amt.av.v.textContent = state.connected ? tokenAmt(priv(f.from), T[f.from]) + ' ' + f.from : '';
      amt.av.max.hidden = !state.connected;
      const a = parseAmt(f.amount);
      amt.usd(a * T[f.from].price);
      const q = client.quote({ from: f.from, to: f.to, amount: a, payInHyde: state.payHyde });
      into.set(q > 0 ? tokenAmt(q, T[f.to]) : '0');
      // Quotes round to the output token's decimals, so read the rate from a large amount.
      const one = client.quote({ from: f.from, to: f.to, amount: 1e6, payInHyde: state.payHyde }) / 1e6;
      // Show the side that reads as a whole number: 1 UBTC = 97,352 USDC, not 1 USDC = 0.00001 UBTC.
      const [ra, rb, rv] = one >= 1 || !one ? [f.from, f.to, one] : [f.to, f.from, 1 / one];
      const rate = `<span class="num">${one ? `1 ${ra} = ${sig(rv)} ${rb}` : 'No price yet'}</span><span class="num">${q > 0 ? fiat(q * T[f.to].price) : ''}</span>`;
      if (into.foot.innerHTML !== rate) into.foot.innerHTML = rate;
      const an = client.anonymity(a, f.from);
      setMeter(an.level);
      const third = an.parts > 1 ? +(a / an.parts).toFixed(T[f.from].dp) : 0;
      adv.set(an.level !== 'good' ? `Split into ${an.parts} swaps.` : '', an.level !== 'good' ? `Swap ${tokenAmt(third, T[f.from])} now` : '', () => { f.amount = String(third); amt.set(f.amount); refresh(); });
      sum.set('Fee', feeHtml('swap'));
      sum.set('Arrives', batchIn());
      sum.set('Limit', limitText(f.from));
      tickBatch();
      let label = 'Swap in next batch', dis = false;
      if (!(a > 0)) { label = 'Enter an amount'; dis = true; }
      else if (a > priv(f.from) + 1e-9) { label = lacks(f.from); dis = true; }
      paintButton(btn, 'swap', { label, disabled: dis });
      paintSees([
        ['Who swapped', 'Never shows', 'safe'],
        ['Your amount', '', 'mask'],
        ['Batch total', 'Public, as one sum', 'public'],
        ['Lands in', 'Your private balance', 'safe'],
      ]);
    }
    function submit() {
      if (!state.connected) return openConnect(btn);
      if (btn.disabled) return;
      const args = { from: f.from, to: f.to, amount: parseAmt(f.amount), payInHyde: state.payHyde };
      run('swap', (onStatus) => client.swap(args, {
        onStatus: (s) => {
          onStatus(s);
          if (s.state === 'in-batch') toast(`Queued. Next batch in ${clock(s.batchAt - Date.now())}.`, { kind: 'info', key: 'swap' + s.id });
          if (s.state === 'done') { const e = client.historyNow().find((x) => x.id === s.id); toast(`Swapped. +${tokenAmt(e?.outAmount ?? 0, T[args.to])} ${args.to}.`, { kind: 'done', key: 'swap' + s.id }); }
        },
      }), { pendingLabel: 'Queuing', releaseOn: 'in-batch', doneLabel: () => 'In the next batch' });
    }
    return { nodes: [amt.box, seam(flip), into.box, adv.row, sum.el, btn], refresh, first: amt.input };
  },

  buy() {
    const f = state.forms.buy;
    const sell = f.side === 'sell';
    const PAYS = [T.HYPE, T.USDC].filter(Boolean);
    if (!PAYS.some((t) => t.symbol === f.pay)) f.pay = PAYS[0]?.symbol ?? 'USDC';
    const seg = chips([{ value: 'buy', label: 'Buy' }, { value: 'sell', label: 'Sell' }], {
      value: f.side, label: 'Buy or sell', cls: 'chips--seg',
      onChange: (v) => { if (v === f.side) return; f.side = v; f.amount = ''; f.result = null; renderPanel(false); $('#panel .chips--seg [tabindex="0"]')?.focus(); },
    });
    const sees = () => paintSees([
      [sell ? 'Who sold' : 'Who bought', 'Never shows', 'safe'],
      ['Your amount', '', 'mask'],
      ['The trade', 'Public, with no owner', 'public'],
      ['Lands in', 'Your private balance', 'safe'],
    ]);

    // Done: the result card, until the next order.
    if (f.result) {
      const r = f.result;
      const again = h('button', { type: 'button', class: 'btn btn--ghost' }, r.side === 'sell' ? 'Sell more' : 'Buy more');
      again.addEventListener('click', () => { f.result = null; renderPanel(false); });
      const waits = r.readyAt > Date.now();
      const card = h('div', { class: 'done-card', role: 'status' },
        h('span', { class: 'done-card__ic', html: icon('check') }),
        h('p', { class: 'done-card__t' }, waits ? 'Arriving in your private balance' : 'Added to your private balance'),
        waits ? h('p', { class: 'done-card__w', html: `Clears in <span class="mono" data-ready="${r.readyAt}">${clock(r.readyAt - Date.now())}</span>` }) : null,
        h('p', { class: 'done-card__v num amt' }, ...withUnit('+' + tokenAmt(r.amount, T[r.symbol]), sym(r.symbol))),
        h('p', { class: 'done-card__usd num' }, T[r.symbol]?.price ? fiat(r.amount * T[r.symbol].price) : ''),
        again);
      return { nodes: [seg.el, card], refresh: () => { setMeter('good'); sees(); }, first: again };
    }

    // When: now, a repeat buy (dca), or at a price (limit). Each one shows once its feature is open.
    const modes = [{ value: 'now', label: 'Now' }, ...(on('dca') && !sell ? [{ value: 'dca', label: 'Repeat' }] : []), ...(on('limit') ? [{ value: 'limit', label: 'At a price' }] : [])];
    if (!modes.some((m) => m.value === f.mode)) f.mode = 'now';
    const dca = f.mode === 'dca', limit = f.mode === 'limit';
    const modeGrp = modes.length > 1
      ? h('div', { class: 'grp' }, h('div', { class: 'grp__h' }, h('span', {}, 'When')),
        chips(modes, { value: f.mode, label: 'When', onChange: (v) => { if (v === f.mode) return; f.mode = v; renderPanel(false); $('#panel [aria-label="When"] [tabindex="0"]')?.focus(); } }).el)
      : null;
    const keep = (text) => h('p', { class: 'keep', html: `${icon('clock', 'ic--sm')}<span>${esc(text)}</span>` });
    let planGrp = null, priceField = null;
    if (dca) {
      const every = chips([1, 4, 12, 24].map((v) => ({ value: v, label: v === 24 ? '1 day' : v + ' h' })), { value: f.every, label: 'Every', onChange: (v) => { f.every = v; refresh(); } });
      const times = chips([3, 5, 10, 20].map((v) => ({ value: v, label: v + ' buys' })), { value: f.times, label: 'How many buys', onChange: (v) => { f.times = v; refresh(); } });
      planGrp = h('div', { class: 'grp' }, h('div', { class: 'grp__h' }, h('span', {}, 'Every')), every.el, h('div', { class: 'grp__h' }, h('span', {}, 'How many buys')), times.el,
        keep('Runs while this tab stays open. A buy that comes due while it is closed runs once when you come back.'));
    } else if (limit) {
      priceField = textField({
        id: 'limPx', label: sell ? 'Sell at or above, in USD' : 'Buy at or below, in USD', placeholder: '0.00', value: f.price,
        onInput: () => { const v = clean(priceField.input.value, 10); if (v !== priceField.input.value) priceField.input.value = v; f.price = v; refresh(); }, onEnter: () => submit(),
      });
      priceField.input.inputMode = 'decimal';
      priceField.box.classList.add('field--find'); // a label wider than "To"
      planGrp = h('div', { class: 'grp' }, priceField.box, keep('Fills once at your price, then stops. It also fills while Slash is closed.'));
    }

    // The token: a top token or a pasted address to buy; a held token to sell.
    const held =() => TOKENS.filter((t) => t.launchpad && priv(keyOf(t)) > 0);
    if (sell && f.sell && !held().some((t) => keyOf(t) === f.sell)) f.sell = null;
    if (sell && !f.sell && held().length === 1) f.sell = keyOf(held()[0]);
    const chosen = () => {
      if (!sell) return f.token;
      const t = T[f.sell];
      return t ? { address: t.address, symbol: t.symbol, name: t.name, launchpad: t.launchpad, priceUsd: t.price } : null;
    };
    const price = (t) => { const p = t.priceUsd ?? t.price; return p > 0 ? '$' + sig(p, 4) : ''; };
    const change = (c) => (c == null ? '' : (c >= 0 ? '+' : '-') + num(Math.abs(c), 1) + '%');
    const pickTok = (t) => {
      if (sell) f.sell = keyOf(t); else { f.token = t; f.query = ''; f.found = undefined; if (t.pay && PAYS.some((p) => p.symbol === t.pay)) f.pay = t.pay; }
      renderPanel(false);
      $('#panel #amt')?.focus();
    };
    // A long name ends in an ellipsis; "on <launchpad>" stays whole after it.
    const nameLine = (el, t) => el.replaceChildren(h('span', { class: 'trow__nm' }, t.name ?? ''),
      h('span', { class: 'trow__lp' }, (t.launchpad ? ` on ${t.launchpad}` : '') + (t.pay === 'USDC' ? ', paid in USDC' : '')));
    const tokRow = (t, { disabled = false, right } = {}) => {
      const b = h('button', { type: 'button', class: 'trow', disabled });
      b.innerHTML = `${mark(t.symbol, false)}<span class="trow__main"><span class="trow__s"></span><span class="trow__n"></span></span><span class="trow__r">${right}</span>`;
      b.querySelector('.trow__s').textContent = t.symbol;
      nameLine(b.querySelector('.trow__n'), t);
      if (!disabled) b.addEventListener('click', () => pickTok(t));
      return h('li', {}, b);
    };
    const marketRight = (t) => `<span class="trow__p num">${price(t)}</span><span class="trow__c num${t.change24h >= 0 ? ' is-up' : ''}">${change(t.change24h)}</span>`;
    const heldRight = (t) => `<span class="trow__p num amt">${tokenAmt(priv(keyOf(t)), t)}</span><span class="trow__c num">${t.price ? fiat(priv(keyOf(t)) * t.price) : ''}</span>`;
    const pickArea = h('div', { class: 'grp' });
    let find = null;
    const list = h('ul', { class: 'tlist', 'aria-label': sell ? 'Your tokens' : 'Top tokens' });
    function paintList() {
      if (sell) {
        const hs = held();
        list.hidden = !hs.length;
        list.replaceChildren(...hs.map((t) => tokRow(t, { right: heldRight(t) })));
        return;
      }
      const rows = [];
      const fd = f.found;
      if (fd && fd.token && !(launch || []).some((t) => t.address.toLowerCase() === fd.token.address.toLowerCase())) rows.push(tokRow(fd.token, { disabled: !fd.ok, right: marketRight(fd.token) }));
      if (launch) rows.push(...launch.map((t) => tokRow(t, { right: marketRight(t) })));
      else for (let i = 0; i < 4; i++) rows.push(h('li', { class: 'trow trow--sk', 'aria-hidden': 'true' }, h('span', { class: 'sk trow__skm' }), h('span', { class: 'sk trow__skl' })));
      list.replaceChildren(...rows);
    }
    const c = chosen();
    let curveNote = null; // a coin still on its launch curve: how far it is from listing
    if (c) {
      const t = sell ? T[f.sell] : null;
      const row = h('div', { class: 'pick' });
      row.innerHTML = `${mark(c.symbol, false)}<span class="trow__main"><span class="trow__s"></span><span class="trow__n"></span></span><span class="trow__r">${sell ? heldRight(t) : marketRight(c)}</span>`;
      row.querySelector('.trow__s').textContent = c.symbol;
      nameLine(row.querySelector('.trow__n'), c);
      if (on('tokenPage') && c.address) {
        const pg = h('button', { type: 'button', class: 'link link--uv pick__x', 'aria-label': `Open the ${c.symbol} page` }, 'Chart');
        pg.addEventListener('click', () => desk.open(c, pg));
        row.append(pg);
      }
      if (!sell || held().length > 1) {
        const ch = h('button', { type: 'button', class: 'link link--uv pick__x' }, 'Change');
        ch.addEventListener('click', () => { if (sell) f.sell = null; else f.token = null; renderPanel(false); });
        row.append(ch);
      }
      pickArea.append(row);
      curveNote = h('div', { class: 'grp__h', hidden: true }, h('span', {}));
      pickArea.append(curveNote);
    } else if (sell) {
      pickArea.append(h('div', { class: 'grp__h' }, h('span', {}, 'Pick a token to sell.')), list);
      paintList();
    } else {
      find = textField({
        id: 'tokAddr', label: 'Token', placeholder: 'Paste a token address', value: f.query,
        onInput: (v) => onFind(v), onEnter: () => {},
      });
      find.box.classList.add('field--find');
      pickArea.append(find.box, h('div', { class: 'grp__h' }, h('span', {}, 'Top tokens'), h('span', {}, '24h')), list);
      paintList();
      if (!launch) loadLaunch().then(() => { if (list.isConnected) paintList(); });
    }
    let findSeq = 0;
    function onFind(v) {
      f.query = v;
      const n = ++findSeq;
      if (!/^0x[0-9a-fA-F]{40}$/.test(v)) { f.found = undefined; find.hint.innerHTML = ''; paintList(); refresh(); return; }
      f.found = 'loading';
      find.hint.innerHTML = spinner();
      refresh();
      // one quiet second try when the check fails; a panel redrawn meanwhile is drawn again with the answer
      const done = (r) => {
        if (n !== findSeq || v !== f.query) return;
        f.found = r;
        if (r?.ok) return pickTok(r.token);
        if (!find.box.isConnected) return renderPanel(false);
        find.hint.innerHTML = '';
        paintList(); refresh();
      };
      client.findToken(v).catch(() => new Promise((ok) => setTimeout(ok, 1200)).then(() => client.findToken(v))).then(done, () => done('error'));
    }

    // The amounts.
    const inSym = () => (sell ? f.sell : f.pay);
    // The token to buy is known by its address; before the first buy it is not in the list yet.
    const cKey = () => { if (!c) return undefined; const a = String(c.address ?? '').toLowerCase(); const t = TOKENS.find((x) => x.address && String(x.address).toLowerCase() === a); return t ? keyOf(t) : KEYED ? a : c.symbol; };
    const outSym = () => (sell ? f.pay : cKey());
    const payButton = (label) => tokenButton(f.pay, { label, list: PAYS, onPick: (s) => { f.pay = s; if (!sell) f.amount = ''; renderPanel(false); } });
    const staticTok = (name) => h('span', { class: 'tok tok--static', html: name ? `${mark(name, false)}<span class="tok__s">${esc(name)}</span>` : '<span class="tok__s">Token</span>' });
    const amt = amountField({
      label: sell ? 'You sell' : dca ? 'Each buy' : 'You spend', id: 'amt', value: f.amount, dp: () => T[inSym()]?.dp ?? 2,
      onInput: (v) => { f.amount = v; refresh(); }, onEnter: submit,
      side: sell ? staticTok(f.sell && sym(f.sell)) : payButton('Pay with'),
    });
    amt.av.max.addEventListener('click', () => { f.amount = String(priv(inSym())); amt.set(f.amount); refresh(); amt.input.focus(); });
    const into = intoField({ label: 'You get about', tag: tag('Only you', 'uv'), side: sell ? payButton('Receive') : staticTok(c?.symbol) });

    // Slippage: three chips and a custom value.
    const SLIPS = [0.5, 1, 3];
    const slip = chips(SLIPS.map((v) => ({ value: v, label: num(v, 1, 0) + '%' })), {
      value: f.slipCustom ? null : f.slip, label: 'Slippage', cls: 'slip',
      onChange: (v) => { f.slip = v; f.slipCustom = ''; cin.value = ''; custom.classList.remove('is-on'); refresh(); },
    });
    const cin = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', placeholder: 'Custom', 'aria-label': 'Custom slippage in percent', value: f.slipCustom });
    const custom = h('label', { class: 'chip slip__c' + (f.slipCustom ? ' is-on' : '') }, cin, h('span', { class: 'slip__u' }, '%'));
    cin.addEventListener('input', () => {
      const v = clean(cin.value, 2);
      if (v !== cin.value) cin.value = v;
      f.slipCustom = v;
      const n = parseFloat(v);
      if (n > 0) { f.slip = n; slip.set(null); custom.classList.add('is-on'); }
      else { f.slip = 1; slip.set(1); custom.classList.remove('is-on'); }
      refresh();
    });
    slip.el.append(custom);
    const slipGrp = h('div', { class: 'grp grp--slip' }, h('div', { class: 'grp__h' }, h('span', {}, 'Slippage')), slip.el);

    const adv = adviceRow();
    const sum = summary({ keys: ['Minimum', 'Fee', dca ? 'In all' : limit ? 'Price now' : 'Arrives'] });
    const btn = primary();
    btn.addEventListener('click', submit);

    // The live quote, read again when the order changes.
    function quoteKey(a) { const t = chosen(); return t && a > 0 ? [f.side, t.address, f.pay, a, f.slip].join('|') : ''; }
    function fetchQuote(key, args) {
      bq = { key, q: null, loading: true, err: false };
      clearTimeout(bqTimer);
      bqTimer = setTimeout(() => {
        client.quoteBuy(args).then(
          (q) => { if (bq.key === key) { bq = { key, q, loading: false, err: false }; if (state.tab === 'buy') form?.refresh(); } },
          () => { if (bq.key === key) { bq = { key, q: null, loading: false, err: true }; if (state.tab === 'buy') form?.refresh(); } },
        );
      }, 250);
    }

    function refresh() {
      const from = inSym(), to = outSym();
      const tIn = T[from], tOut = T[to] ?? (c && !sell ? { dp: 0, price: c.priceUsd } : null);
      amt.av.t.textContent = 'Available';
      amt.av.v.textContent = state.connected && from ? tokenAmt(priv(from), tIn) + ' ' + sym(from) : '';
      amt.av.max.hidden = !state.connected || !from;
      const a = parseAmt(f.amount);
      amt.usd(a * (tIn?.price ?? 0));
      try { setMeter(from && a > 0 ? client.anonymity(a, from).level : 'good'); } catch { setMeter('good'); }
      const slipBad = !(f.slip > 0) || f.slip > 50;
      const key = slipBad ? '' : quoteKey(a);
      if (key && bq.key !== key) fetchQuote(key, { side: f.side, token: chosen(), pay: f.pay, amount: a, slippage: f.slip });
      if (!key) { clearTimeout(bqTimer); bq = { key: '', q: null, loading: false, err: false }; }
      const got = bq.key === key ? bq.q : null;
      const block = got?.warning ? got : null;
      const q = block ? null : got;
      into.box.classList.toggle('is-busy', !!key && bq.loading);
      into.set(q ? tokenAmt(q.receive, tOut) : '0');
      const foot = q && tOut?.price ? `<span class="num">${fiat(q.receive * tOut.price)}</span>` : '';
      if (into.foot.innerHTML !== foot) into.foot.innerHTML = foot;
      sum.set('Minimum', q ? `<span class="num">${tokenAmt(q.minReceive, tOut)} ${esc(sell ? sym(to) : c?.symbol ?? '')}</span>` : '<span class="sum__dim">After you pick an amount</span>');
      sum.set('Fee', q ? `<span class="num">${tokenAmt(q.fee, T[q.feeToken])} ${esc(sym(q.feeToken))}</span>` : `<span>${pct(FEES.swap?.pct ?? 0.003)}</span>`);
      // The price of one token now: from the quote of this size, else the listed price.
      const payUsd = T[f.pay]?.price ?? 0;
      const pxNow = q && q.receive > 0 && payUsd > 0 ? (sell ? (q.receive * payUsd) / a : (a * payUsd) / q.receive) : c?.priceUsd ?? null;
      const target = parseFloat(f.price);
      if (dca) sum.set('In all', a > 0 ? `<span class="num">${tokenAmt(a * f.times, tIn)} ${esc(sym(from))} over ${f.times} buys</span>` : '<span class="sum__dim">After you pick an amount</span>');
      else if (limit) sum.set('Price now', pxNow ? `<span class="num">$${sig(pxNow, 4)}</span>` : '<span class="sum__dim">After you pick a token</span>');
      else sum.set('Arrives', sell ? 'Once it clears' : 'About a minute');
      if (priceField) priceField.hint.textContent = pxNow && target > 0 ? (sell ? (pxNow >= target ? 'Fills now' : '') : (pxNow <= target ? 'Fills now' : '')) : '';
      const cv = q?.curve ?? c?.curve;
      if (curveNote) {
        curveNote.hidden = !cv;
        if (cv) curveNote.firstChild.textContent = `On the launch curve, ${Math.round(cv.progress * 100)}% to listing`;
      }
      // One line of advice: the pasted address first, then the size.
      const fd = f.found;
      if (!sell && !c && fd && typeof fd === 'object' && !fd.ok) adv.set(fd.warning || 'This token is not open for private buys.');
      else if (!sell && !c && fd === null) adv.set('No token at this address.');
      else if (!sell && !c && fd === 'error') adv.set('Could not check this address. Try again.', 'Retry', () => onFind(f.query));
      else if (!sell && state.connected && !(priv(f.pay) > 0)) adv.set(`You buy from your private balance. Add ${sym(f.pay)} first.`, 'Deposit', () => { state.forms.deposit.token = f.pay; setTab('deposit', { focus: true }); });
      else if (block) adv.set(block.warning, block.pay && block.pay !== f.pay ? `Pay with ${block.pay}` : '', () => { f.pay = block.pay; renderPanel(false); });
      else if (state.connected && from && a > priv(from) + 1e-9) adv.set(sell ? `You hold ${tokenAmt(priv(from), tIn)} ${sym(from)}: sell less.` : `Deposit more ${sym(from)} first.`, sell ? '' : 'Deposit', () => { state.forms.deposit.token = from; setTab('deposit', { focus: true }); });
      else if (key && bq.err) adv.set('Could not get a price. Try again.', 'Retry', () => { bq.key = ''; refresh(); });
      else if (q && q.impact > 0.05) {
        const half = +(a / 2).toFixed(tIn?.dp ?? 2);
        adv.set(`Price moves ${num(q.impact * 100, 1)}% at this size.`, sell ? 'Sell half' : 'Spend half', () => { f.amount = String(half); amt.set(f.amount); refresh(); });
      } else if (dca && state.connected && a > 0 && a * f.times > priv(from) + 1e-9 && !veiled()) adv.set(`Your balance covers ${Math.floor(priv(from) / a + 1e-9)} of the ${f.times} buys. Add more before they run.`, 'Deposit', () => { state.forms.deposit.token = from; setTab('deposit', { focus: true }); });
      else adv.set('');
      let label = sell ? `Sell ${f.sell ? sym(f.sell) : ''}`.trim() : `Buy ${c?.symbol ?? ''}`.trim(), dis = false;
      if (!c) { label = sell ? (held().length ? 'Pick a token to sell' : 'No tokens to sell yet') : 'Pick a token'; dis = true; }
      else if (!(a > 0)) { label = 'Enter an amount'; dis = true; }
      else if (a > priv(from) + 1e-9) { label = lacks(from); dis = true; }
      else if (slipBad) { label = 'Slippage up to 50%'; dis = true; }
      else if (bq.loading || bq.key !== key) { label = 'Getting a price'; dis = true; }
      else if (bq.err) { label = 'No price yet'; dis = true; }
      else if (block) { label = block.limit ? 'Sell less' : block.pay && block.pay !== f.pay ? `Pay with ${block.pay}` : 'Pick another token'; dis = true; }
      else if (!q) { label = 'No price for this size'; dis = true; }
      else if (limit && !(target > 0)) { label = 'Enter a price'; dis = true; }
      if (!dis && dca) label = `Buy ${c.symbol} ${f.times} times`;
      if (!dis && limit) label = `${sell ? 'Sell' : 'Buy'} at $${sig(target, 4)}`;
      paintButton(btn, 'buy', { label, disabled: dis });
      sees();
    }
    function submit() {
      if (!state.connected) return openConnect(btn);
      if (btn.disabled) return;
      const token = chosen();
      if (dca || limit) {
        const { address, symbol, name, launchpad, priceUsd } = token;
        try {
          planner.add({
            kind: f.mode, side: f.side, token: { address, symbol, name, launchpad, priceUsd }, pay: f.pay, amount: parseAmt(f.amount), slippage: f.slip,
            ...(dca ? { every: f.every * 3600e3, times: f.times }
              : { price: parseFloat(f.price) }),
          });
        } catch (e) { return toast(e.message, { kind: 'error' }); }
        f.amount = ''; f.price = '';
        renderPanel(false);
        renderPlans();
        toast(dca ? 'Repeat buy on. Keep this tab open.' : 'Order set.', { kind: 'done' });
        return;
      }
      const args = { side: f.side, token, pay: f.pay, amount: parseAmt(f.amount), slippage: f.slip };
      const got = args.side === 'sell' ? args.pay : cKey();
      run('buy', (onStatus) => client.buy(args, {
        onStatus: (s) => {
          onStatus(s);
          if (s.state !== 'done') return;
          syncTokens();
          const e = client.historyNow().find((x) => x.id === s.id);
          f.result = { side: args.side, amount: e?.outAmount ?? 0, symbol: got, readyAt: s.readyAt ?? null };
          if (state.tab === 'buy') renderPanel(false);
          else toast(`${s.readyAt ? 'Arriving once it clears' : 'Added to your private balance'}. +${tokenAmt(f.result.amount, T[got])} ${sym(got)}.`, { kind: 'done' });
        },
      }), {
        pendingLabel: args.side === 'sell' ? 'Selling' : 'Buying', doneLabel: (s) => (s.readyAt ? 'Arriving once it clears' : 'Added to your private balance'),
        onFunds: args.side === 'sell'
          ? { label: 'Sell all', fn: async () => { $('#panel .fail')?.remove(); try { await client.balances(); state.snap = client.snapshot(); } catch {} f.amount = String(priv(f.sell)); renderPanel(false); } }
          : { label: 'Deposit', fn: () => { state.forms.deposit.token = args.pay; setTab('deposit', { focus: true }); } },
      });
    }
    // Nothing to sell yet: lead to a first buy.
    const none = sell && !c && !held().length
      ? h('div', { class: 'empty-st empty-st--panel' },
        h('span', { class: 'empty-ic', html: EMPTY_IC.clock }),
        h('span', { class: 'empty-l' }, state.connected ? 'You hold no tokens to sell yet.' : 'Connect a wallet to see your tokens.'),
        state.connected ? h('span', { class: 'empty-a' }, h('button', { type: 'button', class: 'btn btn--sm btn--ghost', onclick: () => { f.side = 'buy'; renderPanel(false); } }, 'Buy a token')) : null)
      : null;
    if (none) return { nodes: [seg.el, none, btn], refresh, first: seg.el.querySelector('[tabindex="0"]') };
    return {
      nodes: [seg.el, modeGrp, pickArea, amt.box, seam(), into.box, planGrp, slipGrp, adv.row, sum.el, btn],
      refresh, picking: !c,
      first: find?.input ?? amt.input,
    };
  },

  trade() {
    const f = state.forms.trade;
    const t = T.USDC;
    const side = h('span', { class: 'tok tok--static', html: `${mark('USDC')}<span class="tok__s">USDC</span>` });
    const sizes = chips([250, 500, 1000, 2500].map((s) => ({ value: s, label: num(s, 0) })), {
      value: f.amount, label: 'Amount', cls: 'chips--in', onChange: (v) => { f.amount = String(v); amt.set(f.amount); refresh(); },
    });
    const amt = amountField({ label: 'You fund', id: 'amt', value: f.amount, dp: () => 2, onInput: (v) => { f.amount = v; sizes.set(v); refresh(); }, onEnter: submit, side, extra: sizes.el });
    amt.av.max.addEventListener('click', () => { f.amount = String(priv('USDC')); amt.set(f.amount); sizes.set(f.amount); refresh(); amt.input.focus(); });
    const into = intoField({ label: 'Into Slash account', tag: tag('On Hyperliquid') });
    const adv = adviceRow();
    const sum = summary({ keys: ['Fee', 'Transfer cost', 'On Hyperliquid', 'Arrives', 'Limit'], onPay: () => refresh() });
    const btn = primary();
    btn.addEventListener('click', submit);
    // The move to Hyperliquid has its own cost: quoted for the typed amount, again when it changes.
    const MIN = 25;
    let quoted = { a: 0, q: null }, quoteTimer = 0;
    function askQuote(a) {
      if (quoted.a === a || !client.transferQuote) return;
      quoted = { a, q: null };
      clearTimeout(quoteTimer);
      quoteTimer = setTimeout(async () => {
        const q = await client.transferQuote(a).catch(() => null);
        if (quoted.a === a) { quoted.q = q ?? { failed: true }; refresh(); }
      }, 400);
    }
    function refresh() {
      amt.av.t.textContent = 'Available';
      amt.av.v.textContent = state.connected ? tokenAmt(priv('USDC'), t) + ' USDC' : '';
      amt.av.max.hidden = !state.connected;
      const a = parseAmt(f.amount);
      amt.usd(a * t.price);
      const whole = client.anonymity(a, 'USDC');
      const now = client.anonymity(a / f.parts, 'USDC');
      setMeter(now.level);
      const need = Math.min(5, Math.max(f.parts, whole.parts));
      adv.set(now.level !== 'good' && need > f.parts ? `Fund it in ${need} parts.` : '', need > f.parts ? `Use ${need} parts` : '', () => { f.parts = need; refresh(); });
      // Frozen while this account opens, so the field and the button agree.
      const next = state.busy?.tab === 'trade' && opening ? opening : state.accounts.reduce((m, x) => Math.max(m, x.n), 0) + 1;
      into.cap.textContent = `Into Slash account #${next}`;
      into.set(typed(a, t), 'USDC');
      sum.set('Fee', feeHtml('trade'));
      sum.paySwitch(!hasPerk());
      sum.set('Arrives', `In ${f.parts} parts`);
      sum.set('Limit', `${MIN} USDC minimum`);
      if (a >= MIN) askQuote(a);
      const q = a >= MIN && quoted.a === a ? quoted.q : null;
      sum.set('Transfer cost', !(a >= MIN) ? '–' : !q ? 'Checking…' : q.failed ? 'Not available now' : `${tokenAmt(q.cost, t)} USDC`);
      sum.set('On Hyperliquid', !(a >= MIN) ? '–' : !q ? 'Checking…' : q.failed ? '–' : `About ${tokenAmt(q.arrive, t)} USDC`);
      let label = 'Open Slash account', dis = false;
      if (!(a > 0)) { label = 'Enter an amount'; dis = true; }
      else if (a < MIN) { label = `Minimum ${MIN} USDC`; dis = true; }
      else if (a > priv('USDC') + 1e-9) { label = lacks('USDC'); dis = true; }
      paintButton(btn, 'trade', { label, disabled: dis });
      paintSees([
        ['Linked wallet', 'None', 'safe'],
        ['Owner', 'Never shows', 'safe'],
        ['Funding', `Public, in ${f.parts} parts`, 'public'],
        ['Positions', 'Public on Hyperliquid', 'public'],
      ]);
    }
    function submit() {
      if (!state.connected) return openConnect(btn);
      if (btn.disabled) return;
      const args = { amount: parseAmt(f.amount), parts: f.parts, payInHyde: state.payHyde && !hasPerk() };
      opening = state.accounts.reduce((m, x) => Math.max(m, x.n), 0) + 1;
      let n = opening;
      run('trade', (onStatus) => client.openHydeAccount(args, {
        onStatus: (s) => {
          onStatus(s);
          if (s.state === 'done') toast(`Slash account #${n} is ready.`, { kind: 'done' });
        },
      }), {
        pendingLabel: 'Opening account', releaseOn: 'pending',
        doneLabel: () => { n = client.accountsNow().at(-1)?.n ?? n; opening = n; return `Account #${n} is opening`; },
      });
    }
    return { nodes: [amt.box, seam(), into.box, adv.row, sum.el, btn], refresh, first: amt.input };
  },

  withdraw() {
    const f = state.forms.withdraw;
    const t = () => T[f.token];
    const to = textField({ id: 'to', label: 'To', placeholder: 'Wallet address', value: f.to, onInput: (v) => { f.to = v; refresh(); }, onEnter: () => amt.input.focus() });
    const amt = amountField({
      label: 'You withdraw', id: 'amt', value: f.amount, dp: () => t().dp, onInput: (v) => { f.amount = v; refresh(); }, onEnter: submit,
      side: tokenButton(f.token, { label: 'Token', onPick: (s) => { f.token = s; f.amount = ''; renderPanel(false); } }),
    });
    const wparts = (a) => (f.mode === 'fast' ? 1 : client.waveParts(a, f.token));
    amt.av.max.addEventListener('click', async () => { f.amount = String(await roomNow('withdraw', f.token, wparts(priv(f.token)))); amt.set(f.amount); refresh(); amt.input.focus(); });
    const into = intoField({ label: 'Into your wallet', tag: tag('Public') });
    const mode = chips([
      { value: 'waves', label: 'In waves', sub: 'Within 24 h' },
      { value: 'fast', label: 'Fast', sub: 'About a minute' },
    ], { value: f.mode, label: 'Speed', cls: 'chips--2', onChange: (v) => { f.mode = v; refresh(); } });
    const adv = adviceRow();
    const sum = summary({ onPay: () => refresh() });
    const btn = primary();
    btn.addEventListener('click', submit);
    function refresh() {
      amt.av.t.textContent = 'Available';
      amt.av.v.textContent = state.connected ? tokenAmt(priv(f.token), t()) + ' ' + sym(f.token) : '';
      amt.av.max.hidden = !state.connected;
      const a = parseAmt(f.amount);
      amt.usd(a * t().price);
      const parts = f.mode === 'fast' ? 1 : client.waveParts(a, f.token);
      const now = client.anonymity(a / parts, f.token);
      setMeter(now.level);
      const wp = client.waveParts(a, f.token);
      mode.el.querySelector('[data-v="waves"] .chip__s').textContent = a > 0 ? `${wp} parts within 24 h` : 'Within 24 h';
      if (f.mode === 'fast' && a > 0 && now.level !== 'good') adv.set('Fast stands out at this size.', 'Use waves', () => { f.mode = 'waves'; mode.set('waves'); refresh(); });
      else adv.set('');
      const ok = /^0x[0-9a-fA-F]{40}$/.test(f.to);
      const bad = !!f.to && !ok && f.to.length > 5;
      to.box.classList.toggle('is-bad', bad);
      to.hint.textContent = bad && (document.activeElement !== to.input || f.to.length >= 42) ? 'Not a valid address' : '';
      into.cap.textContent = ok ? `Into ${shortAddr(f.to)}` : 'Into your wallet';
      into.set(typed(a, t()), sym(f.token));
      sum.set('Fee', costHtml('withdraw', f.token, parts, a) ?? feeHtml('withdraw'));
      sum.set('Arrives', f.mode === 'fast' ? 'About a minute' : a > 0 ? `${wp} parts within 24 h` : 'Within 24 h');
      sum.set('Limit', limitText(f.token));
      let label = f.mode === 'fast' ? 'Withdraw now' : 'Withdraw in waves', dis = false;
      if (!f.to) { label = 'Enter a wallet address'; dis = true; }
      else if (!ok) { label = 'Check the address'; dis = true; }
      else if (!(a > 0)) { label = 'Enter an amount'; dis = true; }
      else if (a > priv(f.token) + 1e-9) { label = lacks(f.token); dis = true; }
      else if (a > room('withdraw', f.token, parts) + 1e-9) { label = 'Leave room for the fee'; dis = true; }
      paintButton(btn, 'withdraw', { label, disabled: dis });
      paintSees([
        ['Sent from', 'Nobody can tell', 'safe'],
        ['Receiving wallet', ok ? shortAddr(f.to) : 'Shows', ok ? 'addr' : 'public'],
        ['Amount', a > 0 ? `${typed(a, t())} ${sym(f.token)}` : 'Shows', a > 0 ? 'amount' : 'public'],
        ['Timing', f.mode === 'fast' ? 'One payment now' : 'Spread over 24 h', 'public'],
      ]);
    }
    function submit() {
      if (!state.connected) return openConnect(btn);
      if (btn.disabled) return;
      const args = { to: f.to, token: f.token, amount: parseAmt(f.amount), mode: f.mode, payInHyde: state.payHyde };
      let total = 1;
      run('withdraw', (onStatus) => client.withdraw(args, {
        onStatus: (s) => {
          if (s.total) total = s.total;
          onStatus(s);
          if (s.state === 'done' && args.mode === 'waves') toast(`Withdrawal complete. ${tokenAmt(args.amount, T[args.token])} ${sym(args.token)} arrived.`, { kind: 'done' });
        },
      }), {
        pendingLabel: 'Withdrawing', releaseOn: args.mode === 'waves' ? 'pending' : 'done',
        doneLabel: () => (args.mode === 'waves' ? `Started, ${total} parts` : 'Sent to your wallet'),
      });
    }
    // leaving the address field shows what is wrong with it
    to.input.addEventListener('blur', () => { if (to.input.isConnected) refresh(); });
    return { nodes: [to.box, amt.box, seam(), into.box, mode.el, adv.row, sum.el, btn], refresh, first: to.input };
  },

  // The Lock tab: lock $SLASH, or stake HYPE once private staking is on.
  lock() {
    const f = state.forms.lock;
    if (!hypeStakeOn()) return builders.lockHyde();
    const inner = f.what === 'hype' ? hypeStakeForm() : builders.lockHyde();
    const pick = chips([
      { value: 'hyde', label: `${slashMark()}<span>Lock $SLASH</span>` },
      { value: 'hype', label: `${discMark('HYPE')}<span>Stake HYPE</span>` },
    ], {
      value: f.what, label: 'Action', cls: 'chips--seg chips--slide',
      onChange: (v) => { if (v === f.what) return; f.what = v; renderPanel(false); $('#panel .chips--slide [tabindex="0"]')?.focus({ preventScroll: true }); },
    });
    return { ...inner, nodes: [pick.el, ...inner.nodes] };
  },

  lockHyde() {
    if (stakeOn()) return stakeForm();
    const f = state.forms.lock;
    const free = () => state.snap?.hyde ?? 0;
    const side = h('span', { class: 'tok tok--static', html: `${slashMark()}<span class="tok__s">$SLASH</span>` });
    const sizes = chips(LOCK.sizes.map((s) => ({ value: s, label: kSize(s) })), {
      value: f.size, label: 'Size', cls: 'chips--in', onChange: (v) => { f.size = v; refresh(); },
    });
    const amt = amountField({ label: 'You lock', value: '0', fixed: true, id: 'amt', extra: sizes.el, side });
    amt.box.querySelector('.field__usd').textContent = 'Stays in your private balance';
    const fit = () => LOCK.sizes.filter((s) => s <= free()).at(-1);
    amt.av.max.addEventListener('click', () => { const s = fit(); if (!s) return; f.size = s; sizes.set(s); refresh(); });
    const terms = chips(LOCK.terms.map((t) => ({ value: t.hours, label: lockTime(t.hours), sub: `${times(t.weight)} weight` })), {
      value: f.hours, label: 'Duration', cls: 'chips--2', onChange: (v) => { f.hours = v; refresh(); },
    });
    const perk = h('p', { class: 'perk' });
    const sum = summary({ keys: ['Unlocks', 'Weight'] });
    const btn = primary();
    btn.classList.add('btn--flow'); // stays after the summary: a floating button would hide its rows on a phone
    btn.addEventListener('click', submit);
    function refresh() {
      amt.av.t.textContent = 'Available';
      amt.av.v.textContent = state.connected ? num(free(), 0) + ' $SLASH' : '';
      amt.av.max.hidden = !state.connected || !fit();
      const a = f.size ?? 0;
      amt.input.classList.toggle('is-ph', !a);
      amt.input.textContent = a ? num(a, 0) : '0';
      setMeter('good');
      const term = LOCK.terms.find((t) => t.hours === f.hours);
      const big = a >= LOCK.perkMin;
      perk.classList.toggle('is-on', big || hasPerk());
      const txt = hasPerk() && !big ? 'Your lock already opens Hyperliquid accounts at 0% fees.' : `${kSize(LOCK.perkMin)} or more opens Hyperliquid accounts at 0% fees.`;
      const ph = `${icon('check', 'ic--sm perk__ic')}<span>${txt}</span>`;
      if (perk.innerHTML !== ph) perk.innerHTML = ph;
      sum.set('Unlocks', fmtDate((Math.floor(Date.now() / 3600e3) + 1 + f.hours) * 3600e3));
      sum.set('Weight', times(term.weight));
      let label = a ? `Lock ${num(a, 0)} $SLASH for ${lockTime(f.hours)}` : 'Pick a size', dis = !a;
      if (!canLock) { label = 'Opens at launch'; dis = true; }
      else if (a && state.connected && a > free()) { label = veiled() ? 'Check amount' : 'Not enough $SLASH'; dis = true; }
      paintButton(btn, 'lock', { label, disabled: dis });
      paintSees([
        ['Who locked', 'Never shows', 'safe'],
        ['Size', '', 'mask'],
        ['Unlock date', '', 'mask'],
        ['Crowd you hide in', 'Grows with each lock', 'safe'],
      ]);
    }
    function submit() {
      if (!state.connected) return openConnect(btn);
      if (btn.disabled || !f.size) return;
      const { size, hours } = f;
      run('lock', (onStatus) => client.lock({ size, hours }, { onStatus }), {
        pendingLabel: 'Locking', doneLabel: () => `Locked for ${lockTime(hours)}`,
      });
    }
    return { nodes: [amt.box, terms.el, perk, sum.el, btn], refresh, first: sizes.el.querySelector('[tabindex="0"]') };
  },
};

// ---------- pay many ----------
// One line per person: "address or name, amount". With no amount on any line, a total is split evenly.
// Each send goes out in parts when its size needs it, like a single send.
function parseMany(text, token, total) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = lines.map((l) => {
    const m = l.match(/^(.+?)[\s,;]+([0-9]*\.?[0-9]+)$/);
    const to = (m ? m[1] : l).replace(/[\s,;]+$/, '');
    return { to, amount: m ? parseFloat(m[2]) : null, ok: client.resolve(to).ok };
  });
  const even = rows.length > 0 && rows.every((r) => r.amount == null);
  if (even) {
    const dp = T[token]?.dp ?? 2;
    const each = Math.floor((total / rows.length) * 10 ** dp) / 10 ** dp;
    rows.forEach((r) => { r.amount = each; });
  }
  for (const r of rows) r.ok = r.ok && r.amount > 0;
  return { rows, even, bad: rows.filter((r) => !r.ok).length, sum: rows.reduce((s, r) => s + (r.ok ? r.amount : 0), 0) };
}
function sendMany(whoGrp, ask) {
  const f = state.forms.send;
  const t = () => T[f.token];
  const box = h('div', {
    class: 'many', contenteditable: 'plaintext-only', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Who gets paid', spellcheck: 'false', id: 'many',
    'data-ph': client.demo ? 'One line per person: address or name, amount\nmara.hl, 250\n0x7f3a...c21e, 120' : 'One line per person: address, amount\n0x7f3a...c21e, 250\n0x91be...04d2, 120',
  });
  box.textContent = f.list;
  box.addEventListener('input', () => { f.list = box.innerText; refresh(); });
  const tokGrp = h('div', { class: 'grp' }, h('div', { class: 'grp__h' }, h('span', {}, 'Token')),
    tokenButton(f.token, { label: 'Token', onPick: (s) => { f.token = s; f.amount = ''; renderPanel(false); } }));
  const total = amountField({
    label: 'Total, split evenly', id: 'amt', value: f.amount, dp: () => t().dp, onInput: (v) => { f.amount = v; refresh(); }, onEnter: submit,
    side: h('span', { class: 'tok tok--static', html: `${mk(f.token)}<span class="tok__s">${esc(sym(f.token))}</span>` }),
  });
  total.av.max.addEventListener('click', () => { f.amount = String(priv(f.token)); total.set(f.amount); refresh(); });
  const line = h('p', { class: 'many__sum' }, h('span'), h('span'));
  const adv = adviceRow();
  const sum = summary({ keys: ['People', 'In all', 'Fee'], onPay: () => refresh() });
  const btn = primary();
  btn.addEventListener('click', submit);
  function refresh() {
    const p = parseMany(f.list, f.token, parseAmt(f.amount));
    total.box.hidden = !p.even;
    total.av.t.textContent = 'Available';
    total.av.v.textContent = state.connected ? tokenAmt(priv(f.token), t()) + ' ' + sym(f.token) : '';
    total.av.max.hidden = !state.connected;
    total.usd(parseAmt(f.amount) * t().price);
    line.firstChild.textContent = p.rows.length ? `${p.rows.length - p.bad} ready` : '';
    line.lastChild.textContent = p.bad ? `${p.bad} to fix` : '';
    line.lastChild.className = p.bad ? 'is-bad' : '';
    const split = p.rows.filter((r) => r.ok && client.anonymity(r.amount, f.token).level !== 'good').length;
    setMeter(split ? 'fair' : 'good');
    adv.set(split ? `${split} of these go out in parts, so each one stays private.` : '');
    sum.set('People', String(p.rows.length - p.bad));
    sum.set('In all', `<span class="num">${tokenAmt(p.sum, t())} ${esc(sym(f.token))}</span>`);
    sum.set('Fee', `${feeHtml('send')} <span class="sum__dim">each</span>`);
    let label = `Send to ${p.rows.length - p.bad} people`, dis = false;
    if (!p.rows.length) { label = 'Paste who gets paid'; dis = true; }
    else if (p.bad) { label = p.even && !(parseAmt(f.amount) > 0) ? 'Enter the total' : 'Fix the lines first'; dis = true; }
    else if (p.sum > priv(f.token) + 1e-9) { label = lacks(f.token); dis = true; }
    else if (p.sum > room('send', f.token, p.rows.length - p.bad) + 1e-9) { label = 'Leave room for the fee'; dis = true; }
    paintButton(btn, 'send', { label, disabled: dis });
    paintSees([['Sender', 'Never shows', 'safe'], ['Receivers', '', 'mask'], ['Amounts', '', 'mask'], ['Token', '', 'mask']]);
  }
  function submit() {
    if (!state.connected) return openConnect(btn);
    if (btn.disabled) return;
    // The list is written out with each amount, so a retry sends only the lines still in it.
    const first = parseMany(f.list, f.token, parseAmt(f.amount));
    f.list = first.rows.map((r) => `${r.to}, ${r.amount}`).join('\n');
    f.amount = '';
    const token = f.token, all = first.rows.length;
    run('send', async (onStatus) => {
      const rows = parseMany(f.list, token, 0).rows;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        state.busy = { tab: 'send', phase: 'pending', label: `Sending ${all - rows.length + i + 1} of ${all}` };
        if (state.tab === 'send') form?.refresh();
        const an = client.anonymity(r.amount, token);
        try {
          await client.send({ to: r.to, token, amount: r.amount, parts: an.level === 'good' ? 1 : an.parts, payInHyde: state.payHyde }, {});
        } catch (e) {
          const done = all - rows.length + i;
          if (done) e.message = `Sent to ${done} of ${all}. ${e.message}`;
          throw e;
        }
        f.list = rows.slice(i + 1).map((x) => `${x.to}, ${x.amount}`).join('\n');
        if (state.tab === 'send' && $('#many')) $('#many').textContent = f.list;
      }
      onStatus({ state: 'done' });
    }, { pendingLabel: 'Sending', doneLabel: () => `Sent to ${all} people` });
  }
  return { nodes: [whoGrp, box, line, tokGrp, total.box, adv.row, sum.el, btn, ask], refresh, first: box };
}

// ---------- pay links ----------
// /app/#pay?to=<address or name>&amt=<amount>&token=<symbol> opens a send with these filled in.
function payFromHash() {
  const m = location.hash.match(/^#pay\?(.*)$/);
  if (!m || !on('payLinks')) return false;
  const p = new URLSearchParams(m[1]);
  const f = state.forms.send;
  f.many = false;
  f.to = String(p.get('to') ?? '').trim().slice(0, 140); // a hyde: address is 133 characters
  f.amount = clean(String(p.get('amt') ?? ''), 8);
  const t = BASE.find((x) => x.symbol === String(p.get('token') ?? '').toUpperCase());
  if (t) f.token = keyOf(t);
  f.parts = 1;
  state.tab = 'send';
  history.replaceState(null, '', tabUrl('send'));
  return true;
}
addEventListener('hashchange', () => { if (payFromHash()) { setTab('send', { nav: 'none' }); toast('Payment filled in. Check it, then send.', { kind: 'info' }); } });

// Money in a link: links.js (flags claimLinks, linkCode, envelope, payQr).
const moneyLinks = mountLinks({
  client, h, sheet, toast, chips, textField, icon, spinner, T, BASE, keyOf, sym, tokenAmt, parseAmt, clean, on, ago,
  qr: (text) => qrSvg(text, { label: 'QR code of the link' }),
  openConnect: (el) => openConnect(el), connected: () => state.connected, priv: (k) => priv(k),
  onClaimed: () => { state.snap = client.snapshot(); renderBalance(); form?.refresh(); },
});

// Proof of payment: receipts.js (flag receipts).
const receipts = mountReceipts({ client, h, sheet, toast, spinner, icon, T, sym, tokenAmt, on, shortAddr });

function payLinkSheet(opener) {
  const g = { to: client.address() ?? '', amt: '', token: 'USDC' };
  const to = textField({ id: 'plTo', label: 'Pay to', placeholder: client.demo ? 'Address or name.hl' : 'Your address', value: g.to, onInput: (v) => { g.to = v; paint(); }, onEnter: () => {} });
  const amt = textField({
    id: 'plAmt', label: 'Amount', placeholder: 'Optional', value: '',
    onInput: () => { const v = clean(amt.input.value, 8); if (v !== amt.input.value) amt.input.value = v; g.amt = v; paint(); }, onEnter: () => {},
  });
  amt.input.inputMode = 'decimal';
  const tk = chips(BASE.filter((t) => !t.launchpad).map((t) => ({ value: keyOf(t), label: esc(t.symbol) })), { value: g.token, label: 'Token', onChange: (v) => { g.token = v; paint(); } });
  const out = h('p', { class: 'paylink__out', 'aria-live': 'polite' });
  const copy = h('button', { type: 'button', class: 'btn btn--uv btn--big' }, 'Copy link');
  // flag payQr: the same link as a QR code, for a payment in person
  const code = on('payQr') ? h('div', { class: 'lnk__qr', role: 'img', 'aria-label': 'QR code of the payment link' }) : null;
  const link = () => {
    const u = new URL(location.href);
    u.searchParams.delete('tab');
    u.hash = 'pay?' + new URLSearchParams({ to: g.to.trim(), ...(parseAmt(g.amt) > 0 ? { amt: g.amt } : {}), token: T[g.token]?.symbol ?? 'USDC' });
    return u.href;
  };
  function paint() {
    const ok = client.resolve(g.to).ok;
    out.textContent = ok ? link() : client.demo ? 'Enter your address or name first.' : 'Enter your address first.';
    copy.disabled = !ok;
    if (code) { code.hidden = !ok; if (ok) code.innerHTML = qrSvg(link(), { label: 'QR code of the payment link' }); }
  }
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(link()); toast('Link copied. Whoever opens it can pay you privately.', { kind: 'done' }); }
    catch { toast('Copy the link from the box.', { kind: 'info' }); }
  });
  paint();
  sheet({ title: 'Ask for a payment', opener, body: [h('div', { class: 'paylink' }, to.box, amt.box, h('div', { class: 'grp' }, h('div', { class: 'grp__h' }, h('span', {}, 'Token')), tk.el), out, code, copy)] });
}

// ---------- plans: repeat buys and orders at a price ----------
const planner = createPlans({
  client,
  canRun: () => state.connected && !(state.busy && state.busy.phase !== 'done'),
  onChange: (what, p, extra) => {
    renderPlans();
    if (what === 'ran') {
      syncTokens();
      const got = extra?.toToken, out = extra?.outAmount;
      const tail = out != null && got ? ` +${tokenAmt(out, T[got])} ${sym(got)}.` : '';
      toast(p.kind === 'dca' ? `Repeat buy ${p.done} of ${p.times} done.${tail}` : `Order filled.${tail}`, { kind: 'done' });
    }
    if (what === 'failed' && p.status === 'paused') toast(`Plan paused: ${p.note}`, { kind: 'error' });
  },
});
const everyText = (ms) => (ms >= 86400e3 ? (ms === 86400e3 ? 'day' : `${ms / 86400e3} days`) : `${ms / 3600e3} h`);
function inText(t) {
  const m = Math.max(0, Math.round((t - Date.now()) / 60e3));
  if (m < 1) return 'now';
  if (m < 60) return `in ${m} min`;
  return `in ${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}`;
}
function renderPlans() {
  const sec = $('#plansSec');
  const list = state.connected ? planner.list() : [];
  sec.hidden = !list.length;
  if (!list.length) return;
  $('#plansN').textContent = String(list.length);
  $('#plansNote').hidden = !list.some((p) => p.status === 'on' && !p.hold);
  $('#plans').replaceChildren(...list.map((p) => {
    const s = p.token.symbol, unit = p.side === 'sell' ? s : sym(p.pay);
    const title = p.kind === 'dca' ? `Buy ${s} every ${everyText(p.every)}` : `${p.side === 'sell' ? 'Sell' : 'Buy'} ${s} at $${sig(p.price, 4)}`;
    let sub;
    if (p.note && p.status !== 'done') sub = esc(p.note);
    else if (p.kind === 'dca') sub = p.status === 'done' ? `${p.times} of ${p.times} done` : `${p.done} of ${p.times} done${p.status === 'on' ? ', next ' + inText(p.nextAt) : ', paused'}`;
    else sub = p.status === 'done' ? 'Filled' : p.status === 'paused' ? 'Paused' : (p.last ? `Now $${sig(p.last, 4)}` : 'Reading the price') + (p.hold ? ', set' : '');
    const li = h('li', { class: 'row pl' + (p.status === 'done' ? ' is-done' : '') });
    li.innerHTML = `<span class="pl__main"><span class="pl__t"></span><span class="pl__s${p.note && p.status !== 'done' ? ' is-warn' : ''}"><span class="num amt">${esc(sig(p.amount, 6))} ${esc(unit)}</span>, ${sub}</span></span><span class="pl__r"></span>`;
    li.querySelector('.pl__t').textContent = title;
    const r = li.querySelector('.pl__r');
    const act = (label, fn, aria) => r.append(h('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'aria-label': aria, onclick: fn }, label));
    if (p.status === 'on') act('Pause', () => planner.pause(p.id), `Pause: ${title}`);
    if (p.status === 'paused') act('Resume', () => planner.resume(p.id), `Resume: ${title}`);
    act(p.status === 'done' ? 'Clear' : 'Stop', () => planner.cancel(p.id), `${p.status === 'done' ? 'Clear' : 'Stop'}: ${title}`);
    return li;
  }));
}
setInterval(() => { if (!$('#plansSec').hidden) renderPlans(); }, 30e3);

// Tab change: the panel and the public card settle in.
const SETTLE = [{ opacity: 0, filter: 'blur(3px)', transform: 'translateY(3px)' }, { opacity: 1, filter: 'blur(0px)', transform: 'none' }];
// An action that is not open yet: one line and a button that says so, no form to fill for nothing.
const SOON = { swap: 'Private swaps open soon. Buy and sell any token in the Buy tab today.', trade: 'Slash accounts open soon.', lock: '$SLASH locks open at launch.' };
const isSoon = (tab) => tab in SOON && !(tab === 'lock' && stakeOn()) && ((tab === 'lock' && !canLock) ||(state.connected && client.features?.()?.[tab] === false));
function soonPanel(tab) {
  const real = builders[tab]();
  const btn = primary();
  return {
    soon: true,
    nodes: [h('p', { class: 'soon' }, SOON[tab]), btn],
    refresh() { real.refresh(); paintButton(btn, tab, { label: 'Opens soon', disabled: true }); btn.disabled = true; },
  };
}
function paintSoon() {
  for (const b of document.querySelectorAll('.tabs [data-tab]')) {
    const soon = isSoon(b.dataset.tab);
    b.classList.toggle('is-soon', soon);
    if (soon) b.title = 'Opens soon'; else b.removeAttribute('title');
  }
}
function renderPanel(animate) {
  closePop(false);
  const panel = $('#panel');
  paintSoon();
  const built = isSoon(state.tab) ? soonPanel(state.tab) : builders[state.tab]();
  // "From" and "into" travel as one pair: stacked on a phone, side by side on a computer.
  const nodes = [...built.nodes];
  const i = nodes.findIndex((n, k) => n?.classList?.contains('field--amt') && nodes[k + 1]?.classList?.contains('seam') && nodes[k + 2]?.classList?.contains('field--into'));
  if (i >= 0) nodes.splice(i, 3, h('div', { class: 'pair' }, nodes[i], nodes[i + 1], nodes[i + 2]));
  const body = h('div', { class: 'panel__body' + (built.picking ? ' is-picking' : '') }, actHead(state.tab), nodes);
  panel.replaceChildren(body);
  form = built;
  // Public locks are not private: no Private badge on their card.
  $('#sees .badge').hidden = state.tab === 'lock' && stakeOn();
  built.refresh();
  if (animate && !reduceMotion()) for (const el of [body, seesList]) el.animate(SETTLE, { duration: 160, easing: E });
}

// ---------- empty states ----------
const EMPTY_IC = {
  cut: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="3" cy="8" r="1.5"/><path d="M5.5 8h2"/><path d="M10 8h1"/><circle cx="13" cy="8" r="1.5" fill="currentColor"/></svg>',
  clock: icon('clock'),
  lock: icon('lock'),
};
// icon, one line, then the buttons that lead out of it. actions: [label, onClick, 'uv'?]
function emptyState({ ic, line, actions }) {
  const li = h('li', { class: 'empty-st' });
  li.innerHTML = `<span class="empty-ic">${EMPTY_IC[ic]}</span><span class="empty-l"></span>`;
  li.querySelector('.empty-l').textContent = line;
  const row = h('span', { class: 'empty-a' });
  for (const [label, fn, kind] of actions) row.append(h('button', { type: 'button', class: 'btn btn--sm ' + (kind === 'uv' ? 'btn--uv' : 'btn--ghost'), onclick: fn }, label));
  li.append(row);
  return li;
}
function goTab(name) {
  setTab(name);
  const el = form?.first;
  requestAnimationFrame(() => { $('#actions').scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); el?.focus({ preventScroll: true }); });
}
// Receive: the wallet address is where others send.
async function receive() {
  const a = client.address();
  if (!a) return openConnect();
  if (depositAddrOn()) return depositAddressSheet($('#receive'));
  try { await navigator.clipboard.writeText(a); toast('Address copied. Anyone can send to it.', { kind: 'done', ms: 2600 }); }
  catch { toast(`Your address: ${shortAddr(a)}. Copy it from the wallet menu.`, { kind: 'info' }); }
}
// Deposit address (release flag 'receiveAddr'): a plain address that anyone can pay. What arrives moves into
// the private balance in allowed sizes; a rest below the smallest size waits for the next payment.
function depositAddrOn() { return featureOn('receiveAddr') && typeof client.receiveInfo === 'function'; }
async function depositAddressSheet(opener) {
  const qr = h('div', { class: 'dep__qr', 'aria-busy': 'true' });
  const val = h('code', { class: 'dep__v mono' }, ' ');
  const COPY = `${icon('copy')}<span>Copy address</span>`;
  const copy = h('button', { type: 'button', class: 'btn btn--uv btn--big sheet__go dep__go', html: COPY, disabled: true });
  const list = h('ul', { class: 'dep__list', 'aria-live': 'polite' });
  const s = sheet({
    title: 'Your deposit address',
    opener,
    body: [
      h('p', { class: 'dep__how' }, 'Send HYPE or USDC here from any exchange or wallet. It moves into your private balance by itself.'),
      h('div', { class: 'dep__card' }, qr, h('div', { class: 'dep__row' }, val)),
      copy,
      h('div', { class: 'dep__h' }, h('span', {}, 'On the way')),
      list,
      h('p', { class: 'dep__note' }, 'Anyone can see what this address receives. Nobody can see where it goes next, or link it to your wallet.'),
    ],
  });
  let info;
  try { info = await client.receiveInfo(); } catch { info = null; }
  if (!s.panel.isConnected) return;
  if (!info) { s.close(); toast('Your deposit address is not ready yet.', { kind: 'info' }); return; }
  val.textContent = info.address;
  qr.innerHTML = qrSvg(info.address, { label: 'Deposit address as a QR code' });
  qr.removeAttribute('aria-busy');
  copy.disabled = false;
  let copyT = 0;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(info.address);
      copy.innerHTML = `${icon('check')}<span>Copied</span>`;
      clearTimeout(copyT);
      copyT = setTimeout(() => { if (copy.isConnected) copy.innerHTML = COPY; }, 1400);
    } catch { toast('Select the address and copy it.', { kind: 'info' }); }
  });
  copy.focus({ preventScroll: true });
  const amt = (v, k) => `${tokenAmt(v, T[k])} ${esc(sym(k))}`;
  list.replaceChildren(...(info.arrivals.length ? info.arrivals.map((a) => {
    const li = h('li', { class: 'dep__item' });
    const sub = [a.moving > 0 ? `${amt(a.moving, a.key)} moving in` : '', a.left > 0 ? `${amt(a.left, a.key)} waits for more` : '', a.setAside > 0 ? `${amt(a.setAside, a.key)} held back` : ''].filter(Boolean).join(', ');
    li.innerHTML = `<span class="dep__amt num">${amt(a.amount, a.key)}</span><span class="dep__sub">${sub}</span>`;
    return li;
  }) : [h('li', { class: 'dep__none' }, 'Nothing on the way.')]));
}
$('#addMoney').addEventListener('click', () => goTab('deposit'));
$('#receive').addEventListener('click', receive);

// ---------- accounts ----------
const acctEls = new Map();
// Wave dots. Dots from `prev` up to `sent` arrive with a short drop.
function pips(sent, total, prev = sent) {
  return `<span class="pips" aria-hidden="true">${Array.from({ length: total }, (_, i) => `<i${i < sent ? (i >= prev ? ' class="on in"' : ' class="on"') : ''}></i>`).join('')}</span>`;
}
// A point cut loose from the wallet: two dots, the thread between them cut.
const CUT = `<svg class="cut" viewBox="0 0 28 12" aria-hidden="true"><line class="cut__full" x1="3" y1="6" x2="24" y2="6"/><line class="cut__a" x1="3" y1="6" x2="11" y2="6"/><line class="cut__b" x1="16" y1="6" x2="24" y2="6"/><circle class="cut__o" cx="3" cy="6" r="1.6"/><circle class="cut__p" cx="24" cy="6" r="2.6"/></svg>`;
function snapThread(svg) {
  if (reduceMotion()) return;
  const q = (c) => svg.querySelector(c);
  q('.cut__p').animate([{ transform: 'translateX(-21px)' }, { transform: 'translateX(1px)', offset: 0.8 }, { transform: 'none' }], { duration: 280, easing: E });
  q('.cut__full').animate([{ transform: 'scaleX(0)', opacity: 1 }, { transform: 'scaleX(1)', opacity: 1, offset: 0.62 }, { transform: 'scaleX(1)', opacity: 1, offset: 0.7 }, { transform: 'scaleX(1)', opacity: 0, offset: 0.71 }, { opacity: 0 }], { duration: 300, easing: 'linear' });
  for (const c of ['.cut__a', '.cut__b']) q(c).animate([{ opacity: 0, transform: 'scaleX(1.3)' }, { opacity: 0, transform: 'scaleX(1.3)', offset: 0.7 }, { opacity: 1, transform: 'scaleX(1.3)', offset: 0.71 }, { opacity: 1, transform: 'none' }], { duration: 300, easing: E });
}
function renderAccounts() {
  const ul = $('#accts');
  $('#acctsN').textContent = state.connected && state.accounts.length ? String(state.accounts.length) : '';
  if (state.loading) {
    acctEls.clear();
    ul.replaceChildren(...[0, 1].map(() => h('li', { class: 'row row--skel', 'aria-hidden': 'true', html: '<i class="sk sk--s"></i><i class="sk sk--m"></i><i class="sk sk--btn"></i>' })));
    return;
  }
  if (!state.connected || !state.accounts.length) {
    acctEls.clear();
    const empty = state.connected
      ? emptyState({
        ic: 'cut', line: 'No Slash account yet. Open one and nobody can link it to your wallet.',
        actions: [['Open account', () => goTab('trade')]],
      })
      : emptyState({ ic: 'cut', line: 'Connect a wallet to see your Slash accounts.', actions: [['Connect', (e) => openConnect(e.currentTarget)]] });
    ul.replaceChildren(empty);
    return;
  }
  if (ul.querySelector('.empty-st, .row--skel')) ul.replaceChildren();
  for (const a of [...state.accounts].reverse()) {
    let li = acctEls.get(a.n);
    if (!li) {
      li = h('li', { class: 'row acct' });
      li.innerHTML = `
        ${CUT}
        <span class="acct__main"><span class="acct__balw">${mark('USDC')}<span class="acct__bal num amt"></span></span><span class="acct__sub mono"></span></span>
        <span class="acct__pnl num amt"></span>
        <span class="acct__acts"><button type="button" class="btn btn--ghost btn--sm acct__open" data-act="trade">Trade</button><button type="button" class="icon-btn acct__back" data-act="back" title="Move to private balance" aria-label="Move to private balance">${icon('down', 'ic--sm')}</button><button type="button" class="icon-btn acct__key" data-act="key" title="Export key" aria-label="Export key">${icon('key', 'ic--sm')}</button></span>`;
      li.dataset.n = a.n;
      acctEls.set(a.n, li);
      if (ul.firstChild) ul.prepend(li); else ul.append(li);
      if (!reduceMotion() && (ul.children.length > 1 || a.funding)) {
        li.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: E });
        snapThread(li.querySelector('.cut'));
      }
    }
    tick(li.querySelector('.acct__bal'), a.balance, (v) => withUnit(num(v, 2), 'USDC'));
    const sub = li.querySelector('.acct__sub');
    const pnl = li.querySelector('.acct__pnl');
    li.classList.toggle('is-funding', a.funding);
    if (a.back) {
      sub.innerHTML = `<span>#${a.n}</span>${pips(a.back.sent, a.back.total)}<span>To private balance</span>`;
    } else if (a.funding) {
      const prev = Math.min(+(li.dataset.sent ?? a.wave.sent), a.wave.sent);
      sub.innerHTML = `<span>#${a.n}</span>${pips(a.wave.sent, a.wave.total, prev)}<span>${a.wave.sent ? `Part ${a.wave.sent} of ${a.wave.total}` : 'Starting'}</span>`;
      li.dataset.sent = a.wave.sent;
      pnl.textContent = '';
    } else {
      sub.innerHTML = `<span>#${a.n}</span><span></span>`;
      sub.lastChild.textContent = shortAddr(a.address);
      tick(pnl, a.pnl, signedUsd);
      pnl.classList.toggle('is-neg', a.pnl < 0);
    }
    const link = li.querySelector('.acct__open');
    link.setAttribute('aria-label', `Trade with account ${a.n}`);
    link.toggleAttribute('aria-disabled', a.funding);
    link.tabIndex = a.funding ? -1 : 0;
    const keyBtn = li.querySelector('.acct__key');
    keyBtn.toggleAttribute('aria-disabled', a.funding);
    keyBtn.tabIndex = a.funding ? -1 : 0;
    const backBtn = li.querySelector('.acct__back');
    backBtn.toggleAttribute('aria-disabled', a.funding || !!a.back);
    backBtn.tabIndex = a.funding || a.back ? -1 : 0;
  }
}

// ---------- trading view and key export ----------
const acctOf = (n) => state.accounts.find((a) => String(a.n) === String(n));
$('#accts').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  const li = b?.closest('.acct');
  if (!b || !li || b.getAttribute('aria-disabled') !== null) return;
  const a = acctOf(li.dataset.n);
  if (!a || a.funding) return;
  if (b.dataset.act === 'key') exportKey(a, b);
  else if (b.dataset.act === 'back') openBack(a, b);
  else openTrade(a, b);
});
$('#tradeLink').addEventListener('click', (e) => { e.preventDefault(); openTrade(null, e.currentTarget); });
// Launches (flag 'launchpad'): a full view over the app with one history entry (#launches, #launches/<id>, #launches/new), so Back closes it.
let lpView = null;
const lpHash = () => /^#launches(\/|$)/.test(location.hash);
async function openLaunches(opener, at = null) {
  if (lpView || !featureOn('launchpad')) return;
  try {
    const { openLaunchpad } = await import('./launchpad.js');
    if (lpView) return;
    const route = at ?? (lpHash() ? location.hash.replace(/^#launches\/?/, '') : '');
    if (!lpHash()) history.pushState(null, '', tabUrl(state.tab) + '#launches' + (route ? '/' + route : ''));
    report.setPage('launches');
    const view = lpView = openLaunchpad({
      client, route, opener,
      connected: () => state.connected,
      openConnect: (el) => openConnect(el),
      exportKey: (n) => exportKey({ n }),
      onRoute: (r) => { if (lpView === view || !lpView) history.replaceState(null, '', tabUrl(state.tab) + '#launches' + (r ? '/' + r : '')); },
      onClose: () => { report.setPage('app'); if (lpView === view) { lpView = null; if (lpHash()) history.back(); } },
    });
  } catch (e) { report.fail('launches', e?.message); toast('Launches did not open. Try again.', { kind: 'error' }); }
}
$('#lpLink').addEventListener('click', (e) => { e.preventDefault(); openLaunches(e.currentTarget); });
addEventListener('popstate', () => { if (lpView && !lpHash()) { const v = lpView; lpView = null; v.close(); } });
// The trading view takes one history entry (#trade), so Back closes it.
let term = null, termGo = null;
addEventListener('popstate', () => {
  if (term && location.hash !== '#trade') { const v = term; term = null; v.close(); }
  else if (!term && location.hash === '#trade') history.replaceState(null, '', tabUrl(state.tab));
  const t = new URLSearchParams(location.search).get('tab');
  if (termGo) { const g = termGo; termGo = null; leaveTerm(g); }
  else if (TABS.includes(t) && t !== state.tab) setTab(t, { nav: 'none' });
});
// From the trading view: a page of the app, or 'accounts' (open an account, after connecting the wallet).
function leaveTerm(tab) {
  if (tab !== 'accounts') return goTab(tab === 'wallet' ? 'deposit' : tab);
  goTab('trade');
  if (!state.connected) openConnect();
}
// a: the account to trade with; none: the first ready one, else view only.
async function openTrade(a = null, opener) {
  if (term) return;
  if (!a) a = state.connected ? state.accounts.find((x) => !x.funding && client.accountKey(x.n)) ?? null : null;
  const key = a ? client.accountKey(a.n) : null;
  if (a && !key) { window.open('https://app.hyperliquid.xyz/trade', '_blank', 'noopener'); return; }
  try {
    const [{ createHL }, { openTerminal }] = await Promise.all([import('./hl.js'), import('./terminal.js')]);
    if (term) return;
    const ready = a ? state.accounts.filter((x) => !x.funding) : [];
    report.setPage('terminal');
    const view = term = openTerminal({
      hl: createHL({ key }),
      account: a,
      accounts: ready.map((x) => ({ n: x.n, address: x.address })),
      makeHL: (n) => { const k = client.accountKey(n); return k ? createHL({ key: k }) : null; },
      onNavigate: (tab) => {
        // the tab opens once the view's history entry is gone
        if (location.hash === '#trade') termGo = tab;
        view?.close?.();
        if (!termGo) leaveTerm(tab);
      },
      onClose: () => {
        report.setPage('app');
        if (term === view) { term = null; if (location.hash === '#trade') history.back(); }
        opener?.focus?.({ preventScroll: true });
      },
      onExportKey: a ? (n) => exportKey(acctOf(n ?? a.n) ?? a) : null,
      onMoveBack: a ? (n) => openBack(acctOf(n ?? a.n) ?? a) : null,
      // liquidation shield: USDC from the private balance into an account, one private move
      topUp: a && client.topUpAccount ? (n, amount, o) => client.topUpAccount({ n, amount }, o) : undefined,
      // rotation: a fresh account funded in waves from the private balance
      openAccount: a ? (amount, o) => client.openHydeAccount({ amount, parts: 2 }, o).then((x) => ({ n: x.n, address: x.address })) : undefined,
      // withdrawals from an account feed the privacy check, kept in this browser only
      onWithdrawn: (n, to, amount) => store.set('outs', JSON.stringify([...outsOf(), { n, to, amount, at: Date.now() }].slice(-50))),
    });
    if (location.hash !== '#trade') history.pushState(null, '', tabUrl(state.tab) + '#trade');
  } catch (e) { report.fail('trade', e?.message); toast('Trading did not open. Try again.', { kind: 'error' }); }
}
function exportKey(a, opener) {
  const key = client.accountKey(a.n);
  if (!key) { toast('This account has no key to export yet.', { kind: 'info' }); return; }
  const val = h('code', { class: 'keyx__v mono is-hidden', 'aria-hidden': 'true' }, key);
  const eye = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Show key', 'aria-pressed': 'false', html: icon('eye') });
  eye.addEventListener('click', () => {
    const hidden = val.classList.toggle('is-hidden');
    val.setAttribute('aria-hidden', String(hidden));
    eye.innerHTML = icon(hidden ? 'eye' : 'eyeOff');
    eye.setAttribute('aria-label', hidden ? 'Show key' : 'Hide key');
    eye.setAttribute('aria-pressed', String(!hidden));
  });
  const COPY = `${icon('copy')}<span>Copy key</span>`;
  const copy = h('button', { type: 'button', class: 'btn btn--uv btn--big sheet__go keyx__go', html: COPY });
  let copyT = 0;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(key);
      copy.innerHTML = `${icon('check')}<span>Copied</span>`;
      clearTimeout(copyT);
      copyT = setTimeout(() => { if (copy.isConnected) copy.innerHTML = COPY; }, 1400);
    } catch { val.classList.remove('is-hidden'); val.setAttribute('aria-hidden', 'false'); toast('Select the key and copy it.', { kind: 'info' }); }
  });
  sheet({
    title: `Account #${a.n} key`,
    opener,
    body: [
      h('p', { class: 'keyx__warn', html: `${icon('alert', 'ic--sm')}<span>Anyone with this key controls this account. Never share it.</span>` }),
      h('div', { class: 'keyx__row' }, val, eye),
      h('p', { class: 'keyx__how' }, 'Import it in Rabby or MetaMask, then connect on Hyperliquid to trade from any device.'),
      copy,
    ],
  });
}

// Back to the private balance: USDC leaves Hyperliquid, then joins the private balance in allowed sizes.
// Below the smallest size stays with the account and goes with the next move.
function openBack(a, opener) {
  const t = T.USDC;
  let info = null, val = '', out = null, seq = 0, busy = false, qT = 0;
  const side = h('span', { class: 'tok tok--static', html: `${mark('USDC')}<span class="tok__s">USDC</span>` });
  const amt = amountField({ label: 'You move', id: 'backAmt', value: '', dp: () => 2, onInput: (v) => { val = v; ask(); }, onEnter: () => go.click(), side });
  amt.av.max.addEventListener('click', () => { if (!info) return; val = String(info.free); amt.set(val); ask(); amt.input.focus(); });
  const into = intoField({ label: 'Into your private balance', tag: tag('Private', 'uv') });
  const sum = summary({ keys: ['Transfer fee', 'Parts', 'Stays on account'] });
  const go = h('button', { type: 'button', class: 'btn btn--uv btn--big sheet__go' });
  go.innerHTML = '<span class="btn__in"></span>';
  const s = sheet({ title: `Account #${a.n} to private balance`, opener, body: [amt.box, seam(), into.box, sum.el, go] });
  function paint() {
    const v = parseAmt(val), min = t.sizes?.[0] ?? 10;
    amt.av.t.textContent = 'On Hyperliquid';
    amt.av.v.textContent = info ? `${tokenAmt(info.free, t)} USDC` : '';
    amt.av.max.hidden = !info;
    amt.usd(v);
    const total = (out ?? 0) + (info?.home ?? 0);
    const p = client.backPlan(total), inBal = p.pieces.reduce((x, y) => x + y, 0);
    into.set(out == null && v > 0 ? '' : typed(inBal, t), 'USDC');
    sum.set('Transfer fee', v > 0 && out != null ? `${tokenAmt(Math.max(0, v - out), t)} USDC` : '-');
    sum.set('Parts', p.pieces.length ? `${p.pieces.length} within minutes` : '-');
    sum.set('Stays on account', total > 0 ? `${tokenAmt(p.leftover, t)} USDC` : '-');
    let label = 'Move to private balance', dis = false;
    if (busy) { label = 'Moving'; dis = true; }
    else if (!info) { label = 'Loading'; dis = true; }
    else if (v > info.free + 1e-9) { label = 'More than this account holds'; dis = true; }
    else if (!(v > 0) && !(info.home >= min)) { label = 'Enter an amount'; dis = true; }
    else if (v > 0 && out == null) { label = 'Getting the price'; dis = true; }
    else if (!p.pieces.length) { label = `Minimum ${min} USDC`; dis = true; }
    const html = busy || label === 'Loading' || label === 'Getting the price' ? `${spinner()}<span>${esc(label)}</span>` : esc(label);
    if (go.firstChild.innerHTML !== html) go.firstChild.innerHTML = html;
    go.disabled = dis;
  }
  function ask() {
    const v = parseAmt(val), my = ++seq;
    out = v > 0 ? null : 0;
    paint();
    clearTimeout(qT);
    if (!(v > 0) || (info && v > info.free + 1e-9)) return;
    qT = setTimeout(() => client.backQuote(a.n, v).then((q) => { if (my === seq) { out = q.out; paint(); } }, (e) => { if (my === seq) { out = 0; paint(); toast(e.message, { kind: 'error', key: 'back-q' }); } }), 350);
  }
  client.backInfo(a.n).then((r) => { info = r; paint(); }, (e) => { toast(e.message, { kind: 'error' }); s.close(); });
  go.addEventListener('click', async () => {
    if (go.disabled) return;
    const amount = parseAmt(val);
    busy = true; paint();
    try {
      await client.moveBack({ n: a.n, amount }, {
        onStatus: (st) => {
          if (st.state === 'pending') { s.close(); toast(`Moving USDC to your private balance${st.total > 1 ? ` in ${st.total} parts` : ''}.`, { kind: 'info' }); }
          if (st.state === 'done' && st.id) toast('USDC from your Slash account is back in your private balance.', { kind: 'done' });
        },
      });
    } catch (e) { busy = false; if (go.isConnected) paint(); toast(e.message || 'Something went wrong.', { kind: 'error' }); }
  });
  paint();
}

// ---------- public locks (flag 'stake') ----------
// $SLASH locked from the wallet itself, for a set time. Rewards stream per wallet, not per lock.
const STAKE_OPTS = [{ id: 0, days: 7, weight: 1 }, { id: 1, days: 30, weight: 1.5 }, { id: 2, days: 90, weight: 2 }];
const stakeOpts = () => (state.stake?.options?.length ? state.stake.options : STAKE_OPTS);
const fin = (v) => (Number.isFinite(v) ? v : 0);
const slashTxt = (v, dp = 0) => `${num(fin(v), dp, 0)} $SLASH`;
// Daily reward of a weighted stake `mine` out of `total`.
const shareDay = (mine, total) => (total > 0 ? (fin(state.stake?.ratePerDay) * mine) / total : 0);
let stakeKey = '', stakeSeq = 0;
async function loadStake() {
  if (!stakeOn()) return;
  // Only the latest read lands: an older one may have started before the wallet connected.
  const seq = ++stakeSeq;
  let s;
  try { s = await client.stakeInfo(); } catch { return; }
  if (seq !== stakeSeq) return;
  state.stake = s;
  renderLocks();
  if (state.tab !== 'lock' || !form) return;
  // The durations come from the pool: build the chips again when they change.
  const key = stakeOpts().map((o) => o.id + ':' + o.days + ':' + o.weight).join();
  if (key !== stakeKey) { stakeKey = key; if (!state.busy) renderPanel(false); } else form.refresh();
}
setInterval(() => { if (stakeOn() && !document.hidden) loadStake(); }, 30e3);

function stakeForm() {
  const f = state.forms.lock;
  if (!stakeOpts().some((o) => o.id === f.opt)) f.opt = stakeOpts()[Math.min(1, stakeOpts().length - 1)].id;
  stakeKey = stakeOpts().map((o) => o.id + ':' + o.days + ':' + o.weight).join();
  const bal = () => fin(state.stake?.wallet);
  const side = h('span', { class: 'tok tok--static', html: `${slashMark()}<span class="tok__s">$SLASH</span>` });
  const amt = amountField({ label: 'You lock', value: f.amount, dp: () => 4, id: 'amt', side, onInput: (v) => { f.amount = v; refresh(); }, onEnter: submit });
  amt.box.querySelector('.field__usd').textContent = 'From your wallet';
  amt.av.max.addEventListener('click', () => { const v = Math.floor(bal() * 1e4) / 1e4; if (!(v > 0)) return; f.amount = String(v); amt.set(f.amount); refresh(); });
  const terms = chips(stakeOpts().map((o) => ({ value: o.id, label: `${num(o.days, 0)} days`, sub: `${times(o.weight)} weight` })), {
    value: f.opt, label: 'Duration', cls: 'chips--2', onChange: (v) => { f.opt = Number(v); refresh(); },
  });
  const sum = summary({ keys: ['Unlocks', 'Weight', 'Total locked', 'Paid to locks a day', 'Your share a day'] });
  const btn = primary();
  btn.classList.add('btn--flow');
  btn.addEventListener('click', submit);
  function refresh() {
    const s = state.stake;
    const o = stakeOpts().find((x) => x.id === f.opt) ?? stakeOpts()[0];
    const a = parseAmt(f.amount);
    amt.av.t.textContent = 'In your wallet';
    amt.av.v.textContent = state.connected ? slashTxt(bal()) : '';
    amt.av.max.hidden = !state.connected || !(bal() > 0);
    setMeter('good');
    sum.set('Unlocks', fmtDate(Date.now() + o.days * 86400e3));
    sum.set('Weight', times(o.weight));
    sum.set('Total locked', `<span class="num">${slashTxt(s?.totalLocked)}</span>`);
    // No rewards running right now: say when, not a row of zeros.
    const paid = fin(s?.ratePerDay) > 0;
    sum.set('Paid to locks a day', paid ? `<span class="num">${slashTxt(s.ratePerDay)}</span>` : 'Starts soon');
    // Your share once this lock joins: what you hold weighted, plus this amount at its weight.
    const add = a > 0 ? a * o.weight : 0;
    const mine = fin(s?.weighted) + add;
    sum.set('Your share a day', paid ? `<span class="num amt">≈ ${slashTxt(shareDay(mine, fin(s?.totalWeighted) + add), 2)}</span>` : 'Starts soon');
    let label = a > 0 ? `Lock ${num(a, 4, 0)} $SLASH for ${num(o.days, 0)} days` : 'Enter an amount', dis = !(a > 0);
    if (state.connected && s && !s.live) { label = 'Opens soon'; dis = true; }
    else if (a > 0 && state.connected && a > bal()) { label = veiled() ? 'Check amount' : 'Not enough $SLASH'; dis = true; }
    paintButton(btn, 'lock', { label, disabled: dis });
    // These locks are public: say so plainly.
    paintSees([
      ['Who locked', state.connected ? shortAddr(client.address()) : 'Your wallet', state.connected ? 'addr' : 'public'],
      ['Amount', a > 0 ? slashTxt(a, 4) : 'What you lock', a > 0 ? 'amount' : 'public'],
      ['Unlock date', fmtDate(Date.now() + o.days * 86400e3), 'public'],
    ]);
  }
  function submit() {
    if (!state.connected) return openConnect(btn);
    if (btn.disabled) return;
    const amount = f.amount, o = stakeOpts().find((x) => x.id === f.opt);
    run('lock', (onStatus) => client.stakeLock({ amount, optionId: o.id }, { onStatus }), {
      pendingLabel: 'Locking', doneLabel: () => `Locked for ${num(o.days, 0)} days`,
    }).finally(loadStake);
  }
  return { nodes: [amt.box, terms.el, sum.el, btn], refresh, first: amt.input };
}

// One row button that runs a wallet action and shows its state in place.
function rowAction(r, label, busyLabel, fn, okText) {
  const b = h('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, label);
  b.addEventListener('click', async () => {
    b.disabled = true;
    b.textContent = busyLabel;
    try { await fn((s) => { b.textContent = s.state === 'signing' ? 'Confirm in your wallet' : busyLabel; }); toast(okText, { kind: 'done' }); }
    catch (e) { toast(e.message || 'Something went wrong.', { kind: 'error' }); b.disabled = false; b.textContent = label; }
    loadStake();
  });
  r.append(b);
  return b;
}
function renderStakeLocks(ul) {
  const s = state.stake;
  const open = (s?.locks ?? []).filter((l) => !l.withdrawn);
  $('#locksN').textContent = state.connected && open.length ? String(open.length) : '';
  if (state.connected && !s) {
    ul.replaceChildren(h('li', { class: 'row row--skel', 'aria-hidden': 'true', html: '<i class="sk sk--s"></i><i class="sk sk--m"></i><i class="sk sk--btn"></i>' }));
    return;
  }
  const earned = fin(s?.earned);
  if (!state.connected || (!open.length && !(earned > 0))) {
    ul.replaceChildren(state.connected
      ? emptyState({ ic: 'lock', line: 'You have no $SLASH locks yet.', actions: [['Lock $SLASH', () => goTab('lock')]] })
      : emptyState({ ic: 'lock', line: 'Connect a wallet to see your locks.', actions: [['Connect', (e) => openConnect(e.currentTarget)]] }));
    return;
  }
  // Rewards build up per wallet: one total, one Claim.
  const top = h('li', { class: 'row lk lk--earn' });
  top.innerHTML = `
    <span class="acct__main"><span class="acct__balw">${slashMark()}<span class="acct__bal num amt"></span></span><span class="acct__sub"></span></span>
    <span class="lk__r"></span>`;
  top.querySelector('.acct__bal').replaceChildren(...withUnit(num(earned, 2, 0), '$SLASH'));
  const day = shareDay(fin(s.weighted), fin(s.totalWeighted));
  top.querySelector('.acct__sub').textContent = day > 0 ? `Rewards to claim, about ${num(day, 2, 0)} a day` : 'Rewards to claim';
  const claim = rowAction(top.querySelector('.lk__r'), 'Claim', 'Claiming', (onStatus) => client.stakeClaim({ onStatus }), 'Rewards are in your wallet.');
  claim.disabled = !(earned > 0);
  ul.replaceChildren(top, ...[...open].reverse().map((l) => {
    const li = h('li', { class: 'row lk' });
    const over = Date.now() >= l.unlockAt;
    li.innerHTML = `
      <span class="acct__main"><span class="acct__balw">${slashMark()}<span class="acct__bal num amt"></span></span><span class="acct__sub"></span></span>
      <span class="lk__r"></span>`;
    li.querySelector('.acct__bal').replaceChildren(...withUnit(num(l.amount, 2, 0), '$SLASH'));
    li.querySelector('.acct__sub').textContent = `${num(l.days, 0)} days, ${times(l.weight)} weight, ${over ? 'open now' : 'until ' + fmtDate(l.unlockAt)}`;
    const r = li.querySelector('.lk__r');
    if (over) rowAction(r, 'Withdraw', 'Withdrawing', (onStatus) => client.stakeWithdraw({ id: l.id }, { onStatus }), 'Your $SLASH is back in your wallet.');
    else r.append(h('span', { class: 'lk__s' }, 'Locked'));
    return li;
  }));
}

// ---------- private staking (flag 'staking') ----------
// HYPE from the private balance becomes kHYPE that earns Kinetiq staking yield, held for one private note.
// Unstaking returns HYPE to the private balance after the yield fee.
let hypeTerms = null;
function hypeStakeForm() {
  const f = state.forms.lock;
  hypeTerms ??= client.hypeStakeTerms?.() ?? null;
  const t = () => hypeTerms ?? { rate: 0, burnShare: 0.15, minStake: 0.1 };
  const side = h('span', { class: 'tok tok--static', html: `${discMark('HYPE')}<span class="tok__s">HYPE</span>` });
  const amt = amountField({ label: 'You stake', value: f.hype, dp: () => 4, id: 'amt', side, onInput: (v) => { f.hype = v; refresh(); }, onEnter: submit });
  amt.box.querySelector('.field__usd').textContent = 'From your private balance';
  amt.av.max.addEventListener('click', async () => { const v = Math.floor((await roomNow('stake', 'HYPE', 1)) * 1e4) / 1e4; if (!(v > 0)) return; f.hype = String(v); amt.set(f.hype); refresh(); });
  const into = intoField({ label: 'You hold', tag: tag('Private', 'uv'), side: h('span', { class: 'tok tok--static', html: `${discMark('KHYPE')}<span class="tok__s">kHYPE</span>` }) });
  const adv = adviceRow();
  const sum = summary({ keys: ['Earns', 'Unstake', 'Yield fee'] });
  sum.el.classList.add('sum--stake');
  const btn = primary();
  btn.classList.add('btn--flow');
  btn.addEventListener('click', submit);
  function refresh() {
    const a = parseAmt(f.hype);
    amt.av.t.textContent = 'Available';
    amt.av.v.textContent = state.connected ? `${num(priv('HYPE'), 4, 0)} HYPE` : '';
    amt.av.max.hidden = !state.connected || !(priv('HYPE') > 0);
    into.set(!(a > 0) ? '0' : t().rate > 0 ? num(a * t().rate, 4, 0) : '–', 'kHYPE');
    into.foot.textContent = 'About, at today\'s price. Grows in value as Kinetiq validators earn';
    setMeter('good');
    sum.set('Earns', 'Kinetiq staking yield');
    sum.set('Unstake', 'Any time, to your private balance');
    sum.set('Yield fee', `${num(t().burnShare * 100, 0)}% of gains when you unstake`);
    adv.set(state.connected && !(priv('HYPE') > 0) ? 'Stake from your private balance. Add HYPE first.' : '', 'Deposit', () => { state.forms.deposit.token = 'HYPE'; setTab('deposit', { focus: true }); });
    let label = a > 0 ? `Stake ${num(a, 4, 0)} HYPE` : 'Enter an amount', dis = !(a > 0);
    if (a > 0 && a < t().minStake) { label = `Stake ${num(t().minStake, 4, 0)} HYPE or more`; dis = true; }
    else if (a > 0 && state.connected && a > room('stake', 'HYPE', 1) + 1e-9) { label = veiled() ? 'Check amount' : 'Not enough HYPE'; dis = true; }
    paintButton(btn, 'lock', { label, disabled: dis });
    paintSees([
      ['Who staked', 'Never shows', 'safe'],
      ['Your wallet', 'Never linked to the stake', 'safe'],
      ['Amount', 'Seen, not tied to you', 'public'],
      ['Crowd you hide in', 'Grows with each stake', 'safe'],
    ]);
  }
  function submit() {
    if (!state.connected) return openConnect(btn);
    if (btn.disabled) return;
    const amount = f.hype;
    let ok = false;
    // run() keeps a refusal to itself: the amount stays only when the stake did not go through.
    run('lock', (onStatus) => client.stakeHype({ amount }, { onStatus }).then((r) => { ok = true; return r; }), {
      pendingLabel: 'Staking', doneLabel: () => 'Staked',
    }).then(() => { if (ok) f.hype = ''; renderHypeStakes(); form?.refresh(); });
  }
  return { nodes: [amt.box, seam(), into.box, adv.row, sum.el, btn], refresh, first: amt.input };
}

function renderHypeStakes() {
  const sec = $('#stakesSec');
  if (!sec) return;
  sec.hidden = !hypeStakeOn() || !state.connected;
  if (sec.hidden) return;
  const ul = $('#stakes');
  const list = client.hypeStakesNow?.() ?? [];
  $('#stakesN').textContent = list.length ? String(list.length) : '';
  if (!list.length) {
    ul.replaceChildren(emptyState({ ic: 'lock', line: 'No stake yet. Stake HYPE and earn while it stays private.', actions: [['Stake HYPE', () => { state.forms.lock.what = 'hype'; goTab('lock'); }]] }));
    return;
  }
  ul.replaceChildren(...[...list].reverse().map((s) => {
    const li = h('li', { class: 'row lk' });
    li.innerHTML = `
      <span class="acct__main"><span class="acct__balw">${discMark('KHYPE')}<span class="acct__bal num amt"></span></span><span class="acct__sub"></span></span>
      <span class="lk__r"></span>`;
    li.querySelector('.acct__bal').replaceChildren(...withUnit(num(s.khype, 4, 0), 'kHYPE'));
    li.querySelector('.acct__sub').textContent = s.value > 0 ? `Staked ${num(s.hype, 4, 0)} HYPE, worth ≈ ${num(s.value, 4, 0)} HYPE now` : `Staked ${num(s.hype, 4, 0)} HYPE`;
    const b = h('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, 'Unstake');
    b.addEventListener('click', async () => {
      b.disabled = true;
      b.textContent = 'Unstaking';
      try {
        await client.unstakeHype({ id: s.id }, { onStatus: (st) => { b.textContent = st.state === 'signing' ? 'Confirm in your wallet' : 'Unstaking'; } });
        toast('Your HYPE is back in your private balance.', { kind: 'done' });
      } catch (e) { toast(e.message || 'Something went wrong.', { kind: 'error' }); b.disabled = false; b.textContent = 'Unstake'; }
      renderHypeStakes();
    });
    li.querySelector('.lk__r').append(b);
    return li;
  }));
}

// ---------- my locks ----------
// Length of a private lock: 1 hour, 6 hours, 24 hours, 7 days.
function lockTime(hours) { return hours >= 48 && hours % 24 === 0 ? `${hours / 24} days` : hours === 1 ? '1 hour' : `${hours} hours`; }
function renderLocks() {
  renderHypeStakes();
  const ul = $('#locks');
  if (stakeOn()) return renderStakeLocks(ul);
  $('#locksN').textContent = state.connected && state.locks.length ? String(state.locks.length) : '';
  if (state.loading) {
    ul.replaceChildren(h('li', { class: 'row row--skel', 'aria-hidden': 'true', html: '<i class="sk sk--s"></i><i class="sk sk--m"></i><i class="sk sk--btn"></i>' }));
    return;
  }
  if (!state.connected || !state.locks.length) {
    ul.replaceChildren(state.connected
      ? emptyState({ ic: 'lock', line: 'No lock yet. Lock $SLASH and nobody sees that you hold it.', actions: [['Lock $SLASH', () => goTab('lock')]] })
      : emptyState({ ic: 'lock', line: 'Connect a wallet to see your locks.', actions: [['Connect', (e) => openConnect(e.currentTarget)]] }));
    return;
  }
  ul.replaceChildren(...[...state.locks].reverse().map((l) => {
    const li = h('li', { class: 'row lk' });
    const over = Date.now() >= l.unlockAt;
    li.innerHTML = `
      <span class="acct__main"><span class="acct__balw">${slashMark()}<span class="acct__bal num amt"></span></span><span class="acct__sub"></span></span>
      <span class="lk__r"></span>`;
    li.querySelector('.acct__bal').replaceChildren(...withUnit(num(l.size, 0), '$SLASH'));
    li.querySelector('.acct__sub').textContent = `${lockTime(l.hours)}, ${times(l.weight)} weight, ${over ? 'open now' : 'until ' + fmtDate(l.unlockAt)}`;
    const r = li.querySelector('.lk__r');
    const act = (label, fn) => r.append(h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: fn }, label));
    if (l.share > 0) act('Claim', () => client.claim({ id: l.id }).catch((e) => toast(e.message, { kind: 'error' })));
    if (over) act('Unlock', () => client.unlock({ id: l.id }).catch((e) => toast(e.message, { kind: 'error' })));
    return li;
  }));
}

// ---------- history ----------
const KIND = {
  deposit: (e) => ['Deposit', `+${tokenAmt(e.amount, T[e.token])}`, sym(e.token)],
  send: (e) => [`Send to ${e.to.startsWith('0x') ? shortAddr(e.to) : e.to}`, `-${tokenAmt(e.amount, T[e.token])}`, sym(e.token)],
  swap: (e) => [`Swap ${sym(e.token)} to ${sym(e.toToken)}`, `+${tokenAmt(e.outAmount, T[e.toToken])}`, sym(e.toToken)],
  buy: (e) => [`Buy ${sym(e.toToken)}`, `+${tokenAmt(e.outAmount, T[e.toToken])}`, sym(e.toToken)],
  sell: (e) => [`Sell ${sym(e.token)}`, `+${tokenAmt(e.outAmount, T[e.toToken])}`, sym(e.toToken)],
  trade: (e) => [`Slash account${e.account ? ' #' + e.account : ''}`, `-${tokenAmt(e.amount, T[e.token])}`, sym(e.token)],
  back: (e) => [`From Slash account #${e.account}`, `+${tokenAmt(e.amount, T[e.token])}`, sym(e.token)],
  withdraw: (e) => [`Withdraw to ${shortAddr(e.to)}`, `-${tokenAmt(e.amount, T[e.token])}`, sym(e.token)],
  lock: (e) => [`Lock for ${lockTime(e.hours ?? e.days * 24)}`, `-${num(e.amount, 0)}`, '$SLASH'],
  unlock: (e) => ['Unlock', `+${num(e.amount, 0)}`, '$SLASH'],
  claim: (e) => ['Lock reward claimed', `+${num(e.amount, 0)}`, '$SLASH'],
  reward: (e) => ['Lock rewards', `+${num(e.amount, 2, 0)}`, '$SLASH'],
  stake: (e) => ['Stake', `-${num(e.amount, 4, 0)}`, 'HYPE'],
  unstake: (e) => ['Unstake', `+${num(e.amount, 4, 0)}`, 'HYPE'],
};
const wavesSeen = new Map(); // history id -> parts already shown
function statusHtml(e) {
  switch (e.status) {
    case 'pending': if (e.wave) wavesSeen.set(e.id, 0); return e.wave ? `${pips(0, e.wave.total)}<span>${e.kind === 'trade' ? 'Opening' : 'Starting'}</span>`
      : e.readyAt ? `${spinner()}<span>Clears in</span><span class="mono" data-ready="${e.readyAt}">${clock(e.readyAt - Date.now())}</span>` : `${spinner()}<span>Pending</span>`;
    case 'in-batch': return `<span>In batch</span><span class="mono" data-batch></span>`;
    case 'wave': {
      const prev = Math.min(wavesSeen.get(e.id) ?? e.wave.sent, e.wave.sent);
      wavesSeen.set(e.id, e.wave.sent);
      return `${pips(e.wave.sent, e.wave.total, prev)}<span>Part ${e.wave.sent} of ${e.wave.total}</span>`;
    }
    case 'error': return `<span class="st--err">Failed</span>`;
    default: return '';
  }
}
// ---------- privacy check: read from the user's own history, in this tab only ----------
const outsOf = () => { try { return JSON.parse(store.get('outs') || '[]'); } catch { return []; } };
function renderCheck() {
  const sec = $('#pc');
  sec.hidden = !featureOn('score') || !state.connected || state.loading;
  if (sec.hidden) return;
  const sizes = Object.fromEntries(TOKENS.map((t) => [keyOf(t), t.sizes || []]));
  const crowd = (a, t) => { try { return client.anonymity(a, t).level; } catch { return 'good'; } };
  const r = privacyCheck({ history: state.history, accounts: state.accounts, wallet: client.address(), outs: outsOf(), crowd, sizes });
  $('#pcGrade').dataset.level = r.grade;
  $('#pcV').textContent = { good: 'Good', fair: 'Fair', weak: 'Weak' }[r.grade];
  const rows = r.items.slice(0, 5).map((i) => h('li', { class: 'pc__r is-' + i.level }, h('span', { class: 'pc__t' }, i.title), h('span', { class: 'pc__f' }, i.fix)));
  if (!rows.length) rows.push(h('li', { class: 'pc__r' }, h('span', { class: 'pc__t' }, 'No weak spot found'), h('span', { class: 'pc__f' }, 'Keep amounts round and leave time between in and out.')));
  rows.push(h('li', { class: 'pc__n' }, 'Checked on this device. Only you see it.'));
  $('#pcList').replaceChildren(...rows);
}

function renderHistory() {
  syncTokens();
  const n = state.history.length;
  $('#histN').textContent = state.connected && n ? String(n) : '';
  const ul = $('#histList');
  if (!state.connected || !n) {
    ul.replaceChildren(state.connected
      ? emptyState({ ic: 'clock', line: 'No activity yet. Only you can see this list.', actions: [['Add money', () => goTab('deposit')], ['Receive', receive]] })
      : emptyState({ ic: 'clock', line: 'Connect a wallet to see your history.', actions: [['Connect', (e) => openConnect(e.currentTarget)]] }));
    return;
  }
  ul.replaceChildren(...state.history.map((e) => {
    const [title, amount, unit] = KIND[e.kind](e);
    const li = h('li', { class: 'row hrow is-' + e.status });
    li.innerHTML = `
      ${e.token === 'HYDE' ? slashMark() : mk(['swap', 'buy', 'sell'].includes(e.kind) ? e.toToken : e.token)}
      <span class="hrow__main"><span class="hrow__t"></span><span class="hrow__time">${ago(e.at)}</span></span>
      <span class="hrow__r"><span class="hrow__amt num amt"></span><span class="hrow__st">${statusHtml(e)}</span></span>`;
    li.querySelector('.hrow__t').textContent = title;
    li.querySelector('.hrow__amt').replaceChildren(...withUnit(amount, unit));
    const proof = receipts.button(e);
    if (proof) li.querySelector('.hrow__main').append(proof);
    return li;
  }));
  tickBatch();
}
const histBtn = $('#histBtn');
histBtn.addEventListener('click', () => {
  const body = $('#hist');
  const open = histBtn.getAttribute('aria-expanded') !== 'true';
  histBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    body.hidden = false;
    if (!reduceMotion()) body.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: E });
  } else if (reduceMotion()) body.hidden = true;
  else {
    const anim = body.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 140, easing: E });
    anim.onfinish = () => { if (histBtn.getAttribute('aria-expanded') === 'false') body.hidden = true; };
  }
});

// ---------- batch countdown ----------
function tickBatch() {
  const left = clock(client.nextBatchAt() - Date.now());
  $$('[data-batch]').forEach((el) => { if (el.textContent !== left) el.textContent = left; });
  $$('[data-ready]').forEach((el) => { const v = clock(Number(el.dataset.ready) - Date.now()); if (el.textContent !== v) el.textContent = v; });
}
setInterval(tickBatch, 1000);
setInterval(() => { if (state.connected) $$('.hrow__time').forEach((el, i) => { const e = state.history[i]; if (e) el.textContent = ago(e.at); }); }, 30000);

// ---------- veil (hide amounts) ----------
const veilBtn = $('#veil');
const SCRAMBLE = '#%&@*+=?/<>'; // the landing set without digits, so no false balance shows
let scanRaf = 0;
const paintFig = () => figEl.replaceChildren(...figFmt(state.snap?.totalUsd ?? 0));
function veiled() { return document.documentElement.classList.contains('veiled'); }
// A uv line sweeps the balance. Hiding: each digit turns into a bar as the line passes.
// Showing: each bar drops, the digit scrambles for a moment, then settles.
function scanFigure(on) {
  cancelAnimationFrame(scanRaf);
  const line = $('.scan');
  line.style.opacity = 0;
  const fig = figEl;
  fig.classList.remove('is-scan');
  $$('.c', fig).forEach((c) => c.classList.remove('x', 's'));
  if (reduceMotion() || !fig.isConnected) { fig.classList.toggle('is-red', on); paintFig(); return; }
  fig.classList.add('is-scan');
  fig.classList.remove('is-red');
  paintFig();
  const w = fig.scrollWidth;
  const dur = 300;
  if (!on) $$('.c', fig).forEach((c) => c.classList.add('x'));
  const t0 = performance.now();
  const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    const x = ease(p) * w;
    line.style.transform = `translateX(${x}px)`;
    line.style.opacity = p < 1 ? 1 : 0;
    for (const c of fig.querySelectorAll('.c')) {
      const mid = c.offsetLeft + c.offsetWidth / 2;
      const past = mid <= x;
      if (on) { if (past && !c.classList.contains('x')) c.classList.add('x'); continue; }
      if (!past) continue;
      if (c.classList.contains('x')) { c.classList.remove('x'); if (!c.classList.contains('fig__p') && !c.classList.contains('c--s')) { c.dataset.o = c.textContent; c.dataset.t = now; c.classList.add('s'); } }
      if (c.classList.contains('s')) {
        if (now - c.dataset.t > 140) { c.classList.remove('s'); c.textContent = c.dataset.o; }
        else c.textContent = SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0];
      }
    }
    if (p < 1 || fig.querySelector('.c.s')) scanRaf = requestAnimationFrame(step);
    else { fig.classList.remove('is-scan'); fig.classList.toggle('is-red', on); paintFig(); }
  };
  scanRaf = requestAnimationFrame(step);
}
function setVeil(on, { sweep = true } = {}) {
  document.documentElement.classList.toggle('veiled', on);
  veilBtn.setAttribute('aria-pressed', String(on));
  veilBtn.setAttribute('aria-label', on ? 'Show amounts' : 'Hide amounts');
  veilBtn.innerHTML = on ? icon('eyeOff') : icon('eye');
  store.set('veil', on ? '1' : null);
  figEl.setAttribute('aria-label', on ? 'Private balance hidden' : 'Private balance ' + usd(state.snap?.totalUsd ?? 0));
  form?.refresh();
  if (sweep) scanFigure(on); else { figEl.classList.toggle('is-red', on); paintFig(); }
}
veilBtn.addEventListener('click', () => setVeil(!veiled()));

// ---------- live updates from the client ----------
client.on((what) => {
  if (!state.connected) return;
  if (what === 'balances') { state.snap = client.snapshot(); renderBalance(); form?.refresh(); }
  if (what === 'yield') { state.snap = client.snapshot(); renderEarned(); }
  if (what === 'accounts') { state.accounts = client.accountsNow(); renderAccounts(); renderCheck(); if (state.tab === 'trade') form?.refresh(); }
  if (what === 'history') { state.history = client.historyNow(); renderHistory(); renderCheck(); }
  if (what === 'stakes') { hypeTerms = client.hypeStakeTerms?.() ?? hypeTerms; renderHypeStakes(); if (state.tab === 'lock') form?.refresh(); }
    if (what === 'locks') { state.locks = client.locksNow(); renderLocks(); if (state.tab === 'trade' || state.tab === 'lock') form?.refresh(); }
  if (what === 'stake') loadStake();
});

// ---------- global keys ----------
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const t = $('#toasts').firstElementChild;
    if (t && !document.activeElement?.closest('.pop')) t.dismiss?.();
  }
});

function renderAll(animate = false) {
  document.body.classList.toggle('is-connected', state.connected);
  renderWallet();
  renderBalance(animate);
  renderAccounts();
  renderLocks();
  renderPlans();
  renderHistory();
  renderCheck();
  // Connecting tells which actions are open: swap the form for the notice, or back.
  if (form && isSoon(state.tab) !== !!form.soon) renderPanel(false); else { paintSoon(); form?.refresh(); }
  if (!state.connected && !state.loading) setMeter('good');
  desk?.refresh();
}

// ---------- private trading desk (portfolio, orders, watchlist, token page) ----------
// The Buy panel with a token picked: to buy it, or to sell it from the private balance.
function goBuy(t, side = 'buy') {
  const f = state.forms.buy;
  f.side = side; f.amount = ''; f.result = null;
  if (t && side === 'sell') { syncTokens(); const k = TOKENS.find((x) => x.address && String(x.address).toLowerCase() === t.address); f.sell = k ? keyOf(k) : null; }
  else if (t) { f.token = t; f.query = ''; f.found = undefined; if (t.pay) f.pay = t.pay; }
  setTab('buy', { focus: true });
  $('#actions').scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
}
const desk = mountDesk({
  client, T, TOKENS, keyOf, syncTokens, goBuy, veiled,
  connected: () => state.connected,
  priv: (k) => priv(k),
  openConnect: (el) => openConnect(el),
});

// ---------- boot ----------
mountBackdrop($('#fieldBg'));
setVeil(store.get('veil') === '1', { sweep: false });
if (matchMedia('(min-width: 1200px)').matches) { histBtn.setAttribute('aria-expanded', 'true'); $('#hist').hidden = false; }
// /app/#trade opens the trading view for everyone: with the first ready account, else view only.
const deepTrade = location.hash === '#trade';
const deepLaunch = lpHash() ? location.hash : null;
const payLink = payFromHash();
const claimAt = location.hash; // a money link, read before the tab sets the address
setTab(state.tab, { nav: 'replace' });
if (payLink) toast('Payment filled in. Check it, then send.', { kind: 'info' });
moneyLinks.fromHash(claimAt);
receipts.fromHash(claimAt);
const liveNums = mountLive({ client, on });
liveNums.start();
planner.start();
// A feature whose time comes while the app is open shows without a reload.
let flagKey = FLAGS.map(on).join();
setInterval(() => {
  const k = FLAGS.map(on).join();
  if (k === flagKey) return;
  flagKey = k;
  liveNums.repaint();
  renderPlans();
  if ((state.tab === 'buy' || state.tab === 'send' || state.tab === 'lock') && !state.busy) renderPanel(false);
  renderLocks();
  loadStake();
}, 30e3);
if (deepTrade) history.replaceState(null, '', tabUrl(state.tab));
renderAll();
loadStake();
requestAnimationFrame(() => document.body.classList.add('is-ready'));
const booting = store.get('connected') === '1' ? connect() : null;
if (deepTrade) Promise.resolve(booting).then(() => openTrade());
// /app/#launches opens the launches view (once the flag is on).
if (deepLaunch) { history.replaceState(null, '', tabUrl(state.tab)); openLaunches(null, deepLaunch.replace(/^#launches\/?/, '')); }
