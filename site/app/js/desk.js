// Private trading desk: portfolio, private snipes, exits (take-profit and stop), watchlist and trending.
// Everything is worked out in this page. Costs and orders are kept in this browser, sealed with the wallet's
// own key when the client gives one. An order with a limit is signed ahead and also runs while the tab is
// closed (client.armOrder): the chain never fills it past its limit. Other orders run while the tab is open.
import { $, h, num, usd, sig, tokenAmt, shortAddr, toast, mark, chips, sheet, spinner, icon, morph } from './ui.js';
import { FEATURES, isOn, onRelease } from './features.js';
import { applyTrade, unrealized, levelPrice, priceToMcap, mcapText } from './market.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const lc = (a) => String(a || '').toLowerCase();
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || '').trim());
const chg = (c) => (c == null || !Number.isFinite(c) ? '' : (c >= 0 ? '+' : '-') + num(Math.abs(c), 1) + '%');
const signed = (v) => (v >= 0 ? '+$' : '-$') + num(Math.abs(v), Math.abs(v) < 1 ? 4 : 2);
const price$ = (p) => (p > 0 ? '$' + sig(p, 4) : '');
const parse = (s) => { const v = parseFloat(String(s).replace(/,/g, '')); return Number.isFinite(v) ? v : 0; };
export const STAR = '<svg class="ic" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.9l1.8 3.8 4.1.5-3 2.8.8 4.1L8 11.1l-3.7 2 .8-4.1-3-2.8 4.1-.5z"/></svg>';
const LS = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// ctx: { client, connected(), priv(key), T, TOKENS, keyOf, syncTokens, openConnect(el), goBuy(token, side), veiled() }
export function mountDesk(ctx) {
  const { client } = ctx;
  const section = $('#desk');
  if (!section) return { refresh() {} };
  const can = (m) => typeof client[m] === 'function';

  // ---------- notes kept in this browser ----------
  let vault = { book: {}, seen: [], orders: [] }, vaultFor = null, vaultKey = null, saveT = 0;
  let watch = LS.get('hyde.watch') ?? []; // [{ address, symbol, name, launchpad }]
  async function openVault() {
    const addr = lc(client.address?.());
    if (!addr || addr === vaultFor) return;
    vaultFor = addr;
    vault = { book: {}, seen: [], orders: [] };
    vaultKey = can('deskKey') ? await client.deskKey().catch(() => null) : null;
    const raw = LS.get('hyde.desk.' + addr);
    try {
      if (raw?.ct && vaultKey) {
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(raw.iv) }, vaultKey, unb64(raw.ct));
        vault = { ...vault, ...JSON.parse(new TextDecoder().decode(pt)) };
      } else if (raw?.plain) vault = { ...vault, ...raw.plain };
    } catch {}
    // an order cut by a closed tab is armed again
    for (const o of vault.orders) {
      if (o.status === 'firing') { o.status = 'armed'; o.note = ''; }
      // the tab closed while it was signing: sign it at the next round
      if (o.arming || /^Signing/.test(o.note ?? '')) { o.resign = o.status === 'armed' && !o.hold; o.note = ''; }
      o.arming = false;
    }
    syncBook();
    paint();
  }
  function save() {
    clearTimeout(saveT);
    const addr = vaultFor;
    saveT = setTimeout(async () => {
      if (!addr || addr !== vaultFor) return;
      if (!vaultKey) return LS.set('hyde.desk.' + addr, { plain: vault });
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, vaultKey, new TextEncoder().encode(JSON.stringify(vault)));
      LS.set('hyde.desk.' + addr, { iv: b64(iv), ct: b64(ct) });
    }, 250);
  }
  // Cost basis from the history: each done buy and sell, once.
  const usdOf = (k) => ctx.T[k]?.price ?? 0;
  function syncBook() {
    if (!vaultFor) return;
    const seen = new Set(vault.seen);
    let changed = false;
    for (const e of [...client.historyNow()].reverse()) {
      if (e.kind !== 'buy' && e.kind !== 'sell') continue;
      if (!(e.status === 'done' || (e.kind === 'sell' && e.readyAt))) continue;
      const id = e.id + '@' + e.at;
      if (seen.has(id)) continue;
      seen.add(id);
      applyTrade(vault.book, e, usdOf);
      changed = true;
    }
    if (changed) { vault.seen = [...seen].slice(-500); save(); }
  }

  // ---------- token helpers ----------
  const keyOfAddr = (a) => { const t = ctx.TOKENS.find((x) => x.address && lc(x.address) === lc(a)); return t ? ctx.keyOf(t) : null; };
  const asToken = (t) => ({ address: lc(t.address), symbol: t.symbol, name: t.name, launchpad: t.launchpad, priceUsd: t.priceUsd ?? t.price ?? 0, ...(t.pay ? { pay: t.pay } : {}) });
  const market = new Map(); // address -> { at, m }
  async function marketOf(t, maxAge = 12e3) {
    const a = lc(t.address), hit = market.get(a);
    if (hit && Date.now() - hit.at < maxAge) return hit.m;
    const m = await client.tokenMarket(asToken(t));
    market.set(a, { at: Date.now(), m });
    return m;
  }
  const priceOf = (t) => market.get(lc(t.address))?.m?.priceUsd ?? t.priceUsd ?? t.price ?? 0;
  const payPrice = (p) => ctx.T[p]?.price ?? (p === 'USDC' ? 1 : 0);

  // A private sale of `amount`, in the pay token the coin trades against.
  async function sellToken(t, amount, slippage = 1, onStatus) {
    let pay = t.pay ?? 'HYPE';
    const q = await client.quoteBuy({ side: 'sell', token: asToken(t), pay, amount, slippage });
    if (q?.warning) {
      if (q.pay && q.pay !== pay) pay = q.pay;
      else throw Object.assign(new Error(q.warning), { code: 'input' });
    }
    return client.buy({ side: 'sell', token: asToken(t), pay, amount, slippage }, { onStatus });
  }

  // ---------- holdings ----------
  function holdings() {
    ctx.syncTokens();
    const out = [];
    for (const t of ctx.TOKENS) {
      const k = ctx.keyOf(t), qty = ctx.priv(k);
      if (!(qty > 0)) continue;
      const lp = !!t.launchpad && isAddr(t.address);
      const p = lp ? priceOf(t) : t.price ?? 0;
      out.push({ t, k, qty, lp, price: p, ...unrealized(lp ? vault.book[k] : null, qty, p), change: lp ? market.get(lc(t.address))?.m?.change24h ?? null : null });
    }
    return out.sort((a, b) => b.value - a.value);
  }
  let pricing = 0;
  async function refreshPrices() {
    if (!ctx.connected() || !isOn('portfolio') || pricing) return;
    pricing = 1;
    try { await Promise.all(holdings().filter((x) => x.lp).map((x) => marketOf(x.t, 10e3).catch(() => null))); } finally { pricing = 0; }
    paint();
  }

  // ---------- quick sells: a first click arms, a second click sells ----------
  let armed = null, armT = 0; // { k, pct }
  const selling = new Map(); // key -> label
  function quickSell(x, pct, btn) {
    if (!armed || armed.k !== x.k || armed.pct !== pct) {
      armed = { k: x.k, pct };
      clearTimeout(armT);
      armT = setTimeout(() => { armed = null; paint(); }, 3500);
      paint();
      section.querySelector(`[data-sell="${CSS.escape(x.k)}:${pct}"]`)?.focus();
      return;
    }
    armed = null;
    const qty = ctx.priv(x.k), amount = pct === 100 ? qty : +(qty * pct / 100).toPrecision(12);
    selling.set(x.k, 'Selling');
    paint();
    sellToken(x.t, amount, 1).then((e) => {
      toast(`Sold ${tokenAmt(amount, x.t)} ${x.t.symbol} privately.${e?.readyAt ? ' Arriving once it clears.' : ''}`, { kind: 'done' });
    }, (e) => toast(e?.message || 'Could not sell. Try again.', { kind: 'error' })).finally(() => { selling.delete(x.k); paint(); });
  }

  // ---------- orders: snipes and exits ----------
  const orders = () => vault.orders;
  const live = () => orders().filter((o) => o.status === 'armed' || o.status === 'firing');
  const newId = () => Math.random().toString(36).slice(2, 10);
  // Signs the order now so it also runs while this tab is closed; else it runs in this tab.
  async function addOrder(o) {
    o = { id: newId(), at: Date.now(), status: 'armed', note: 'Signing', tries: 0, ...o, arming: true };
    vault.orders.unshift(o); save(); view = 'orders'; paint();
    const away = await armAway(o);
    o.arming = false; o.note = ''; save(); paint(); tick(true);
    return away;
  }
  function cancel(o) { if (o.hold) client.cancelOrder(o.hold); o.status = 'cancelled'; o.note = ''; o.hold = null; save(); paint(); }
  // A limit buy is sent when its pay buys at least amount / price tokens: it never pays more than its price.
  const legsOf = (o) => o.kind === 'snipe' ? [{ when: 'listed', price: o.maxPrice }] : o.kind === 'limit' ? [{ when: 'below', price: o.maxPrice }]
    : [...(o.above > 0 ? [{ when: 'above', price: o.above }] : []), ...(o.below > 0 ? [{ when: 'below', price: o.below }] : [])];
  async function armAway(o) {
    // A snipe without a max price has no limit to sign: it runs in this tab.
    if (!can('armOrder') || (o.kind !== 'exit' && !(o.maxPrice > 0))) return false;
    try {
      const m = await marketOf(o.token, 4000);
      let side = 'buy', pay = o.pay, amount = o.amount;
      if (o.kind === 'exit') {
        const k = keyOfAddr(o.token.address), held = k ? ctx.priv(k) : 0;
        side = 'sell'; pay = o.token.pay ?? 'HYPE'; amount = o.pct >= 100 ? held : +(held * o.pct / 100).toPrecision(12);
      }
      const r = await client.armOrder({ side, token: o.token, pay, amount, slippage: o.slip, now: m?.priceUsd, legs: legsOf(o) });
      Object.assign(o, { hold: r.id, lifeMs: r.lifeMs, signed: amount });
      return true;
    } catch { return false; }
  }
  // A signed order: read where it is; sign it again when it is no longer held.
  async function stepHeld(o) {
    let s;
    try { s = await client.orderState(o.hold); } catch { return; }
    const legs = s?.legs ?? [], sent = legs.find((l) => l.state === 'sent');
    if (sent) {
      const what = o.kind !== 'exit' ? 'Bought' : sent.when === 'above' ? 'Took profit' : 'Stopped out';
      finish(o, 'done', what);
      toast(`${o.token.symbol}: ${what.toLowerCase()} privately.`, { kind: 'done' });
    } else if (legs.some((l) => l.state === 'failed')) finish(o, 'failed', 'Could not fill. Set it again.');
    else if (legs.length && legs.every((l) => l.state === 'spent')) finish(o, 'done', 'Your balance moved. Order closed');
    // Cancelled in another tab or device.
    else if (legs.length && legs.every((l) => l.state === 'cancelled')) { o.hold = null; finish(o, 'cancelled', ''); }
    else if (!s || legs.some((l) => l.state === 'stale' || l.state === 'expired')) {
      // No longer held and the tokens it would sell are gone: it filled (or they moved) while nobody watched.
      // A buy: the pay it would spend is gone.
      const k = o.kind === 'exit' ? keyOfAddr(o.token.address) : o.pay;
      if (k && o.signed > 0 && ctx.priv(k) < o.signed * 0.99) return finish(o, 'done', 'Your balance moved. Order closed');
      o.hold = null; o.arming = true; o.note = 'Signing again'; paint();
      await armAway(o);
      o.arming = false; o.note = ''; save();
    } else o.note = o.kind === 'snipe' ? 'Waiting for listing' : 'Watching the price';
  }
  const dur = (ms) => (ms >= 2 * 86400e3 ? `${Math.round(ms / 86400e3)} days` : ms >= 2 * 3600e3 ? `${Math.round(ms / 3600e3)} hours` : `${Math.max(1, Math.round(ms / 60e3))} minutes`);
  function finish(o, status, note) { o.status = status; o.note = note; o.doneAt = Date.now(); save(); paint(); }
  const retryable = (e) => ['slippage', 'network', 'expired', 'refused'].includes(e?.code);

  async function stepSnipe(o) {
    const m = await marketOf(o.token, 2500).catch(() => null);
    if (!m) { o.note = 'Waiting for the coin to appear'; return; }
    if (!m.listed) { o.note = m.curve ? `On the launch curve, ${Math.round(m.curve.progress * 100)}% to listing` : 'Waiting for listing'; return; }
    if (ctx.priv(o.pay) < o.amount - 1e-9) { o.note = `Listed. Add ${o.pay} to your private balance to buy`; return; }
    const q = await client.quoteBuy({ side: 'buy', token: o.token, pay: o.pay, amount: o.amount, slippage: o.slip }).catch(() => null);
    if (!q) { o.note = 'Listed, waiting for a price'; return; }
    if (q.warning) { if (!(q.pay && q.pay !== o.pay)) finish(o, 'failed', q.warning); else o.note = `Listed. It trades in ${q.pay}: set a new snipe in ${q.pay}`; return; }
    const px = q.receive > 0 ? (o.amount * payPrice(o.pay)) / q.receive : Infinity;
    if (o.maxPrice > 0 && px > o.maxPrice) { o.note = `Listed at ${price$(px)}, above your limit`; return; }
    o.status = 'firing'; o.note = 'Buying'; save(); paint();
    try {
      const e = await client.buy({ side: 'buy', token: o.token, pay: o.pay, amount: o.amount, slippage: o.slip });
      finish(o, 'done', `Bought ${tokenAmt(e?.outAmount ?? q.receive, { dp: 0 })} ${o.token.symbol}`);
      toast(`${o.kind === 'limit' ? 'Limit buy' : 'Snipe'} filled: ${o.token.symbol} is in your private balance.`, { kind: 'done' });
    } catch (e) {
      if (retryable(e) && ++o.tries < 3) { o.status = 'armed'; o.note = 'Price moved, trying again'; save(); }
      else { finish(o, 'failed', e?.message || 'Could not buy.'); toast(`${o.kind === 'limit' ? 'Limit buy' : 'Snipe'} on ${o.token.symbol} stopped. ${e?.message ?? ''}`, { kind: 'error' }); }
    }
  }
  async function stepExit(o) {
    const k = keyOfAddr(o.token.address);
    const held = k ? ctx.priv(k) : 0;
    if (!(held > 0)) { finish(o, 'done', 'Nothing left to sell'); return; }
    const m = await marketOf(o.token, 4000).catch(() => null);
    const px = m?.priceUsd;
    if (!(px > 0)) { o.note = 'Waiting for a price'; return; }
    o.last = px;
    const up = o.above > 0 && px >= o.above, down = o.below > 0 && px <= o.below;
    if (!up && !down) { o.note = `Now ${price$(px)}`; return; }
    const amount = o.pct >= 100 ? held : +(held * o.pct / 100).toPrecision(12);
    o.status = 'firing'; o.note = up ? 'Taking profit' : 'Stopping out'; save(); paint();
    try {
      await sellToken(o.token, amount, o.slip);
      finish(o, 'done', `${up ? 'Took profit' : 'Stopped out'} at ${price$(px)}`);
      toast(`${o.token.symbol}: sold ${o.pct}% privately at ${price$(px)}.`, { kind: 'done' });
    } catch (e) {
      if (retryable(e) && ++o.tries < 3) { o.status = 'armed'; o.note = 'Price moved, trying again'; save(); }
      else { finish(o, 'failed', e?.message || 'Could not sell.'); toast(`Exit on ${o.token.symbol} stopped. ${e?.message ?? ''}`, { kind: 'error' }); }
    }
  }
  let ticking = false;
  async function tick(force = false) {
    if (ticking || !ctx.connected() || !vaultFor) return;
    ticking = true;
    try {
      for (const o of live()) {
        if (o.status !== 'armed' || o.arming || (!force && o.nextAt > Date.now())) continue;
        if (o.kind === 'snipe' && !isOn('snipe')) continue;
        if (o.kind !== 'snipe' && !isOn('exits')) continue;
        if (o.resign) { o.resign = false; o.arming = true; o.note = 'Signing again'; paint(); await armAway(o); o.arming = false; o.note = ''; save(); }
        try { await (o.hold ? stepHeld(o) : o.kind === 'exit' ? stepExit(o) : stepSnipe(o)); } catch {}
        o.nextAt = Date.now() + (o.hold ? 10000 : o.kind === 'snipe' ? 3000 : 5000) * Math.max(1, live().length / 3);
      }
    } finally { ticking = false; }
    if (view === 'orders') paintOrders();
  }
  setInterval(tick, 1500);
  // Leaving the page stops the orders that run in this tab: say so before the tab closes.
  addEventListener('beforeunload', (e) => { if (ctx.connected() && live().some((o) => !o.hold && (o.kind === 'snipe' ? isOn('snipe') : isOn('exits')))) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- watchlist ----------
  const starred = (a) => watch.some((w) => w.address === lc(a));
  function toggleStar(t) {
    const a = lc(t.address);
    watch = starred(a) ? watch.filter((w) => w.address !== a) : [{ address: a, symbol: t.symbol, name: t.name, launchpad: t.launchpad }, ...watch].slice(0, 50);
    LS.set('hyde.watch', watch);
    paint();
    page?.paintStar?.();
    // a new star shows its price now, not at the next refresh
    if (starred(a) && !market.has(a) && t.priceUsd > 0) market.set(a, { at: 0, m: { priceUsd: t.priceUsd, change24h: t.change24h ?? null } });
    if (starred(a)) marketOf(t, 15e3).then(() => { if (view === 'watch') paint(); }, () => {});
    return starred(a);
  }
  let trend = null, trendAt = 0, trendBusy = false;
  async function loadTrending() {
    if (trendBusy || (trend && Date.now() - trendAt < 60e3) || !can('trending')) return;
    trendBusy = true;
    try { trend = await client.trending(); trendAt = Date.now(); } catch { trend ??= []; } finally { trendBusy = false; }
    if (view === 'watch') paint();
  }
  async function loadWatchPrices() {
    await Promise.all(watch.map((w) => marketOf(w, 15e3).catch(() => null)));
    if (view === 'watch') paint();
  }

  // ---------- token page ----------
  let page = null;
  function openToken(t, opener) {
    if (!isOn('tokenPage')) return ctx.goBuy(asToken(t), 'buy');
    import('./token-page.js').then(({ openTokenPage }) => {
      page?.close?.();
      page = openTokenPage({ ctx, token: asToken(t), desk: api, opener, onClose: () => { page = null; } });
    }, () => toast('This page did not open. Try again.', { kind: 'error' }));
  }

  // ---------- views ----------
  const VIEWS = [
    { id: 'portfolio', label: 'Portfolio', on: () => isOn('portfolio') },
    { id: 'orders', label: 'Orders', on: () => isOn('snipe') || isOn('exits') },
    { id: 'watch', label: 'Watchlist', on: () => isOn('watchlist') },
  ];
  let view = LS.get('hyde.desk.view') ?? 'portfolio';
  const tabsEl = h('div', { class: 'dk-tabs', role: 'tablist', 'aria-label': 'Private trading' });
  const actsEl = h('div', { class: 'dk-acts' });
  const body = h('div', { class: 'dk-body', role: 'tabpanel' });
  section.replaceChildren(h('div', { class: 'dk-h' }, tabsEl, actsEl), body);

  let paintQ = 0, shownView = view;
  function paint() { if (!paintQ) paintQ = requestAnimationFrame(() => { paintQ = 0; paintNow(); }); }
  function paintNow() {
    const views = VIEWS.filter((v) => v.on());
    section.hidden = !views.length;
    if (!views.length) return;
    if (!views.some((v) => v.id === view)) view = views[0].id;
    tabsEl.replaceChildren(...views.map((v) => {
      const n = v.id === 'orders' ? live().length : v.id === 'watch' ? watch.length : 0;
      const b = h('button', { type: 'button', role: 'tab', class: 'dk-tab', 'aria-selected': String(v.id === view), tabindex: v.id === view ? '0' : '-1' }, v.label, n ? h('span', { class: 'dk-tab__n num' }, String(n)) : null);
      b.addEventListener('click', () => { view = v.id; LS.set('hyde.desk.view', view); paint(); if (view === 'watch') { loadTrending(); loadWatchPrices(); } if (view === 'portfolio') refreshPrices(); });
      return b;
    }));
    actsEl.replaceChildren();
    if (view === 'orders' && isOn('exits')) actsEl.append(limitBtn());
    if (view === 'orders' && isOn('snipe')) actsEl.append(h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: (e) => snipeForm(null, e.currentTarget) }, 'New snipe'));
    // a new tab eases the list to its height and fades it in; a refresh of the same tab does not
    const fresh = view !== shownView;
    shownView = view;
    morph(fresh ? body : null, () => { if (view === 'portfolio') paintPortfolio(); else if (view === 'orders') paintOrders(); else paintWatch(); });
  }
  tabsEl.addEventListener('keydown', (e) => {
    const bs = [...tabsEl.querySelectorAll('.dk-tab')], i = bs.indexOf(document.activeElement);
    if (i < 0 || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    const j = (i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length;
    bs[j].click(); tabsEl.querySelectorAll('.dk-tab')[j]?.focus();
  });

  const empty = (line, action) => h('div', { class: 'empty-st dk-empty' }, h('span', { class: 'empty-ic', html: icon('lock') }), h('span', { class: 'empty-l' }, line), action ? h('span', { class: 'empty-a' }, action) : null);
  const connectBtn = () => h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: (e) => ctx.openConnect(e.currentTarget) }, 'Connect');
  const starBtn = (t) => {
    const on = starred(t.address);
    const b = h('button', { type: 'button', class: 'dk-star', 'aria-pressed': String(on), 'aria-label': (on ? 'Remove ' : 'Star ') + t.symbol, html: STAR });
    b.addEventListener('click', (e) => { e.stopPropagation(); toggleStar(t); });
    return b;
  };
  const tokMain = (t, sub) => {
    const m = h('span', { class: 'trow__main' }, h('span', { class: 'trow__s' }, t.symbol), h('span', { class: 'trow__n' }, sub ?? (t.launchpad ? `${t.name} on ${t.launchpad}` : t.name)));
    return [h('span', { html: mark(t.symbol, !t.launchpad) }).firstChild ?? '', m];
  };

  function paintPortfolio() {
    if (!ctx.connected()) return body.replaceChildren(empty('Connect a wallet to see your private tokens.', connectBtn()));
    const rows = holdings();
    if (!rows.length) return body.replaceChildren(empty('No tokens in your private balance yet.', h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => ctx.goBuy(null, 'buy') }, 'Buy a token')));
    const total = rows.reduce((a, x) => a + x.value, 0);
    const withCost = rows.filter((x) => x.pnl != null);
    const pnl = withCost.reduce((a, x) => a + x.pnl, 0), cost = withCost.reduce((a, x) => a + x.cost, 0);
    const realized = Object.values(vault.book).reduce((a, p) => a + (p.realized || 0), 0);
    const head = h('dl', { class: 'dk-sum' },
      h('div', {}, h('dt', {}, 'Value'), h('dd', { class: 'num amt' }, usd(total))),
      h('div', {}, h('dt', {}, 'Open gain'), h('dd', { class: 'num amt ' + (withCost.length ? (pnl >= 0 ? 'is-up' : 'is-dn') : '') }, withCost.length ? `${signed(pnl)}${cost > 0 ? ' ' + chg((pnl / cost) * 100) : ''}` : '–')),
      h('div', {}, h('dt', {}, 'Taken'), h('dd', { class: 'num amt ' + (realized ? (realized >= 0 ? 'is-up' : 'is-dn') : '') }, realized ? signed(realized) : '–')),
    );
    const list = h('ul', { class: 'dk-list', 'aria-label': 'Your private tokens' });
    for (const x of rows) {
      const li = h('li', { class: 'dk-row' + (x.lp ? ' dk-row--lp' : '') });
      const main = h(x.lp && isOn('tokenPage') ? 'button' : 'div', { class: 'dk-row__t', ...(x.lp && isOn('tokenPage') ? { type: 'button', 'aria-label': `Open ${x.t.symbol}` } : {}) }, ...tokMain(x.t, `${tokenAmt(x.qty, x.t)} ${x.t.symbol}`));
      main.querySelector('.trow__n')?.classList.add('num', 'amt');
      if (main.tagName === 'BUTTON') main.addEventListener('click', () => openToken({ ...x.t, priceUsd: x.price }, main));
      const val = h('span', { class: 'dk-row__v' },
        // A coin whose price is still loading shows "…", not "–" (no price).
        h('span', { class: 'num amt' }, x.price > 0 ? usd(x.value) : x.lp && !market.has(lc(x.t.address)) ? '…' : '–'),
        h('span', { class: 'dk-row__p num amt ' + (x.pnl == null ? '' : x.pnl >= 0 ? 'is-up' : 'is-dn') }, x.pnl == null ? (x.lp ? price$(x.price) : '') : `${signed(x.pnl)}${x.pct != null ? ' ' + chg(x.pct * 100) : ''}`));
      const day = h('span', { class: 'dk-row__c num ' + (x.change == null ? '' : x.change >= 0 ? 'is-up' : 'is-dn') }, chg(x.change));
      li.append(main, day, val);
      if (x.lp) {
        const acts = h('div', { class: 'dk-row__a' });
        if (selling.has(x.k)) acts.append(h('span', { class: 'dk-busy', html: `${spinner()}<span>${selling.get(x.k)}</span>` }));
        else for (const p of [25, 50, 100]) {
          const on = armed?.k === x.k && armed.pct === p;
          const b = h('button', { type: 'button', class: 'dk-pill' + (on ? ' is-armed' : ''), 'data-sell': `${x.k}:${p}`, 'aria-label': on ? `Confirm: sell ${p}% of ${x.t.symbol}` : `Sell ${p}% of ${x.t.symbol}` }, on ? `Sell ${p}%` : `${p}%`);
          b.addEventListener('click', () => quickSell(x, p, b));
          acts.append(b);
        }
        if (isOn('exits')) acts.append(h('button', { type: 'button', class: 'dk-pill dk-pill--ghost', onclick: (e) => exitForm(x.t, e.currentTarget) }, 'Exit'));
        if (isOn('watchlist')) acts.append(starBtn(x.t));
        li.append(acts);
      }
      list.append(li);
    }
    body.replaceChildren(head, list, h('p', { class: 'dk-note' }, armed ? 'Click again to sell privately.' : 'Costs and gains are kept in this browser only.'));
  }

  function orderLine(o) {
    const t = o.token;
    const what = o.kind === 'limit' ? `Buy with ${num(o.amount, 6, 0)} ${o.pay} at ${price$(o.maxPrice)} or lower`
      : o.kind === 'snipe'
      ? `Buy with ${num(o.amount, 6, 0)} ${o.pay}${o.maxPrice > 0 ? `, up to ${price$(o.maxPrice)}` : ''}`
      : `Sell ${o.pct}%${o.above > 0 ? ` above ${price$(o.above)}` : ''}${o.above > 0 && o.below > 0 ? ' or' : ''}${o.below > 0 ? ` below ${price$(o.below)}` : ''}`;
    const li = h('li', { class: 'dk-row dk-ord', 'data-st': o.status });
    const main = h('div', { class: 'dk-row__t' }, ...tokMain(t, what));
    const st = { armed: o.note || (o.kind === 'snipe' ? 'Watching' : 'Watching the price'), firing: o.note, done: o.note || 'Done', failed: o.note || 'Stopped', cancelled: 'Cancelled' }[o.status];
    const tabOnly = o.status === 'armed' && !o.hold && !o.arming;
    const right = h('span', { class: 'dk-ord__s' }, o.status === 'firing' || o.arming ? h('span', { html: spinner() }) : null,
      tabOnly ? h('span', { html: icon('clock', 'ic--xs'), title: 'Runs in this tab only', 'aria-label': 'Runs in this tab only' }) : null, h('span', {}, st));
    li.append(h('span', { class: 'dk-ord__k' }, o.kind === 'snipe' ? 'Snipe' : o.kind === 'limit' ? 'Limit' : 'Exit'), main, right);
    if (o.status === 'armed') li.append(h('button', { type: 'button', class: 'dk-pill dk-pill--ghost', 'aria-label': `Cancel ${o.kind} on ${t.symbol}`, onclick: () => cancel(o) }, 'Cancel'));
    else if (o.status !== 'firing') li.append(h('button', { type: 'button', class: 'dk-pill dk-pill--ghost', 'aria-label': 'Clear', onclick: () => { vault.orders = vault.orders.filter((x) => x !== o); save(); paint(); } }, 'Clear'));
    return li;
  }
  function paintOrders() {
    if (view !== 'orders') return;
    if (!ctx.connected()) return body.replaceChildren(empty('Connect a wallet to set private orders.', connectBtn()));
    const list = orders().filter((o) => (o.kind === 'snipe' ? isOn('snipe') : isOn('exits')));
    const away = live().filter((o) => o.hold), here = live().some((o) => !o.hold);
    const life = Math.min(...away.map((o) => o.lifeMs || 6 * 3600e3));
    const text = here ? 'Orders marked with a clock run in this tab only. Keep it open until they fill.'
      : away.length ? `Orders keep running with this tab closed, for about ${dur(life)}. Come back before then to keep them set.`
      : 'Orders keep running with this tab closed.';
    const note = h('p', { class: 'dk-note' + (here ? ' dk-note--warn' : ''), html: `${icon('clock', 'ic--xs')}<span>${text}</span>` });
    if (!list.length) {
      const act = h('span', {}, ...(isOn('exits') ? [limitBtn()] : []), ...(isOn('snipe') ? [h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: (e) => snipeForm(null, e.currentTarget) }, 'New snipe')] : []));
      return body.replaceChildren(empty(isOn('snipe') ? 'No orders yet. Snipe a coin before it lists, set a limit buy, or set an exit from your portfolio.' : 'No orders yet. Set a limit buy, or set an exit from your portfolio.', act), note);
    }
    const ul = h('ul', { class: 'dk-list' }, ...list.map(orderLine));
    body.replaceChildren(ul, note);
  }
  function limitBtn() {
    return h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: (e) => snipeForm(null, e.currentTarget, true) }, 'New limit buy');
  }

  function marketRow(t, right, { rank } = {}) {
    const li = h('li', { class: 'dk-row dk-row--m' });
    const main = h('button', { type: 'button', class: 'dk-row__t', 'aria-label': `Open ${t.symbol}` }, ...(rank ? [h('span', { class: 'dk-rank num' }, String(rank))] : []), ...tokMain(t));
    main.addEventListener('click', () => openToken(t, main));
    li.append(main, right, starBtn(t));
    return li;
  }
  const pxCells = (p, c) => h('span', { class: 'dk-row__v' }, h('span', { class: 'num' }, price$(p) || '–'), h('span', { class: 'dk-row__p num ' + (c == null ? '' : c >= 0 ? 'is-up' : 'is-dn') }, chg(c)));
  function paintWatch() {
    const parts = [];
    parts.push(h('div', { class: 'dk-sub' }, h('span', {}, 'Starred'), h('span', {}, '24h')));
    if (!watch.length) parts.push(h('p', { class: 'dk-note' }, 'Star a token to keep it here.'));
    else parts.push(h('ul', { class: 'dk-list' }, ...watch.map((w) => { const m = market.get(w.address)?.m; return marketRow(w, pxCells(m?.priceUsd, m?.change24h)); })));
    parts.push(h('div', { class: 'dk-sub' }, h('span', {}, 'Trending'), h('span', {}, 'Last hour')));
    if (!trend) parts.push(h('ul', { class: 'dk-list' }, ...[0, 1, 2].map(() => h('li', { class: 'dk-row dk-row--sk', 'aria-hidden': 'true' }, h('span', { class: 'sk trow__skm' }), h('span', { class: 'sk trow__skl' })))));
    else if (!trend.length) parts.push(h('p', { class: 'dk-note' }, 'Nothing is trading right now.'));
    else parts.push(h('ol', { class: 'dk-list' }, ...trend.slice(0, 10).map((t, i) => marketRow(t, h('span', { class: 'dk-row__v' }, h('span', { class: 'num' }, t.recentUsd ? '$' + kfmt(t.recentUsd) : '–'), h('span', { class: 'dk-row__p num' }, price$(t.priceUsd))), { rank: i + 1 }))));
    body.replaceChildren(...parts);
  }
  const kfmt = (v) => (v >= 1e6 ? num(v / 1e6, 2, 0) + 'M' : v >= 1e3 ? num(v / 1e3, 1, 0) + 'k' : num(v, 0));

  // ---------- forms ----------
  // shorthand(): true lets "k / M / B" follow the number (a market cap).
  function field({ label, placeholder, value = '', decimal = true, id, unit, shorthand = () => false }) {
    const box = h('div', { class: 'field field--txt dk-f' });
    const input = h('input', { class: 'field__in field__in--txt' + (decimal ? ' num' : ''), id, type: 'text', inputmode: decimal ? 'decimal' : 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', placeholder, value });
    const hint = h('span', { class: 'field__hint' }, unit ?? '');
    if (decimal) input.addEventListener('input', () => {
      let v = input.value;
      // a market cap: commas group thousands; one k / M / B ends it
      if (shorthand()) { const m = v.replace(/,/g, '').match(/^([^kmbKMB]*)([kmbKMB])?/); v = m[1].replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1') + (m[2] ? m[2].toLowerCase() === 'k' ? 'k' : m[2].toUpperCase() : ''); }
      else v = v.replace(/,/g, '.').replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
      if (v !== input.value) input.value = v;
    });
    box.append(h('label', { class: 'field__lab', for: id }, label), input, hint);
    return { box, input, hint, get: () => parse(input.value) };
  }
  const slipChips = (val, set, list = [1, 3, 5, 10]) => chips(list.map((v) => ({ value: v, label: v + '%' })), { value: val, label: 'Slippage', cls: 'slip', onChange: set });
  const grp = (title, ...kids) => h('div', { class: 'grp' }, h('div', { class: 'grp__h' }, h('span', {}, title)), ...kids);

  async function snipeForm(preset, opener, limit = false) {
    if (!ctx.connected()) return ctx.openConnect(opener);
    const f = { token: preset ? asToken(preset) : null, pay: 'HYPE', slip: 5, found: undefined };
    const pick = h('div', { class: 'grp' });
    const list = h('ul', { class: 'tlist', 'aria-label': 'Coins before listing' });
    const addr = field({ label: 'Token', placeholder: 'Paste a token address', decimal: false, id: 'snAddr' });
    addr.box.classList.add('field--find');
    let seq = 0;
    addr.input.addEventListener('input', () => {
      const v = addr.input.value.trim(), n = ++seq;
      if (!isAddr(v)) { addr.hint.textContent = ''; return; }
      addr.hint.innerHTML = spinner();
      client.findToken(v).then((r) => {
        if (n !== seq) return;
        addr.hint.textContent = '';
        f.token = r?.token ? asToken(r.token) : { address: lc(v), symbol: shortAddr(v), name: 'Not listed yet', launchpad: null, priceUsd: 0 };
        paintPick(); refresh();
      }, () => { if (n === seq) addr.hint.textContent = 'Try again'; });
    });
    function paintPick() {
      if (f.token) {
        const row = h('div', { class: 'pick' }, ...tokMain(f.token));
        row.append(h('button', { type: 'button', class: 'link link--uv pick__x', onclick: () => { f.token = null; paintPick(); refresh(); } }, 'Change'));
        return pick.replaceChildren(row);
      }
      pick.replaceChildren(...(limit ? [addr.box] : [addr.box, h('div', { class: 'grp__h' }, h('span', {}, 'On the launch curve'), h('span', {}, 'To listing')), list]));
    }
    paintPick();
    client.buyTokens().then((ts) => {
      const cv = (ts || []).filter((t) => t.curve);
      list.replaceChildren(...(cv.length ? cv.map((t) => {
        const b = h('button', { type: 'button', class: 'trow' }, ...tokMain(t), h('span', { class: 'trow__r' }, h('span', { class: 'trow__p num' }, Math.round(t.curve.progress * 100) + '%')));
        b.addEventListener('click', () => { f.token = asToken(t); paintPick(); refresh(); amt.input.focus(); });
        return h('li', {}, b);
      }) : [h('li', { class: 'dk-note' }, 'No coin is on its launch curve right now. Paste an address.')]));
    }, () => list.replaceChildren(h('li', { class: 'dk-note' }, 'Could not load the coins. Paste an address.')));
    const pay = chips(['HYPE', 'USDC'].filter((p) => ctx.T[p]).map((p) => ({ value: p, label: p })), { value: f.pay, label: 'Pay with', cls: 'chips--seg', onChange: (v) => { f.pay = v; refresh(); } });
    const amt = field({ label: 'Spend', placeholder: '0', id: 'snAmt', unit: '' });
    const max = field({ label: limit ? 'Buy at or below' : 'Max price', placeholder: limit ? '0' : 'Any', id: 'snMax', unit: 'USD' });
    const slip = slipChips(f.slip, (v) => { f.slip = v; });
    const avail = h('p', { class: 'dk-note num amt' });
    const go = h('button', { type: 'button', class: 'btn btn--uv btn--big sheet__go' }, h('span', { class: 'btn__in' }, 'Arm private snipe'));
    function refresh() {
      amt.hint.textContent = f.pay;
      avail.textContent = `Available ${tokenAmt(ctx.priv(f.pay), ctx.T[f.pay])} ${f.pay}`;
      const a = amt.get();
      let why = '';
      if (!f.token) why = 'Pick a coin';
      else if (!(a > 0)) why = 'Enter an amount';
      else if (a > ctx.priv(f.pay) + 1e-9) why = `Not enough ${f.pay}`;
      else if (limit && !(max.get() > 0)) why = 'Set a price';
      else if (limit && priceOf(f.token) > 0 && max.get() >= priceOf(f.token)) why = 'Set a price under the price now';
      go.disabled = !!why;
      go.firstChild.textContent = why || `${limit ? 'Set limit buy' : 'Arm snipe'} on ${f.token.symbol}`;
    }
    amt.input.addEventListener('input', refresh); max.input.addEventListener('input', refresh);
    const s = sheet({
      title: limit ? 'Private limit buy' : 'Private snipe', opener,
      body: [pick, grp('Pay with', pay.el), amt.box, avail, max.box, grp('Slippage', slip.el),
        h('p', { class: 'dk-note', html: `${icon('clock', 'ic--xs')}<span>${limit ? 'It buys when the price drops to your level. It never pays more, and it also runs with this tab closed.' : 'It buys the moment the coin lists. With a max price, it never pays more and it also runs with this tab closed.'}</span>` }), go],
    });
    s.panel.classList.add('dk-sheet');
    go.addEventListener('click', async () => {
      if (go.disabled) return;
      const sym = f.token.symbol;
      s.close();
      const away = await addOrder({ kind: limit ? 'limit' : 'snipe', token: f.token, pay: f.pay, amount: amt.get(), maxPrice: max.get(), slip: f.slip });
      toast(`${limit ? 'Limit buy set' : 'Snipe armed'} on ${sym}. ${away ? 'You can close this tab.' : 'Keep this tab open.'}`, { kind: 'done' });
    });
    refresh();
  }

  function exitForm(t, opener) {
    if (!ctx.connected()) return ctx.openConnect(opener);
    const tk = asToken(t), k = keyOfAddr(tk.address);
    // Levels are typed as a price or as a market cap (price x total supply); the order always gets the exact price.
    const f = { pct: 100, slip: 3, unit: 'price', up: 0, dn: 0 };
    const now = priceOf(tk);
    const mk = () => market.get(lc(tk.address))?.m;
    const supplyOf = () => { const m = mk(); return m?.supply > 0 ? m.supply : m?.mcapUsd > 0 && m?.priceUsd > 0 ? m.mcapUsd / m.priceUsd : 0; };
    const isMc = () => f.unit === 'mcap';
    const mc$ = (p, n = 3) => { const v = priceToMcap(p, supplyOf()); return v > 0 ? '$' + mcapText(v, n) : ''; };
    const pct = chips([25, 50, 100].map((v) => ({ value: v, label: v + '%' })), { value: f.pct, label: 'Part to sell', cls: 'chips--pct', onChange: (v) => { f.pct = v; refresh(); } });
    const unit = chips([{ value: 'price', label: 'Price' }, { value: 'mcap', label: 'Market cap' }], { value: f.unit, label: 'Set levels by', cls: 'chips--seg ex-unit', onChange: (v) => setUnit(v) });
    const lvl = (label, id, mult, key) => {
      const fl = field({ label, placeholder: now > 0 ? sig(now * mult, 4) : '0', id, unit: 'USD', shorthand: isMc });
      const sub = h('p', { class: 'ex-sub num', id: id + 'Sub', 'aria-live': 'polite' });
      fl.input.addEventListener('input', () => { f[key] = levelPrice(fl.input.value, f.unit, supplyOf()); refresh(); });
      fl.input.setAttribute('aria-describedby', id + 'Sub');
      return { ...fl, sub, mult, key, el: h('div', { class: 'ex-lvl' }, fl.box, sub) };
    };
    const up = lvl('Sell above', 'exUp', 2, 'up'), dn = lvl('Sell below', 'exDn', 0.5, 'dn');
    const slip = slipChips(f.slip, (v) => { f.slip = v; }, [1, 3, 5, 10, 20]);
    const stat = (t) => { const dd = h('dd', { class: 'num' }); return { el: h('div', {}, h('dt', {}, t), dd), dd }; };
    const sPx = stat('Price'), sMc = stat('Market cap'), sHold = stat('You hold');
    sHold.dd.classList.add('amt');
    const sum = h('p', { class: 'ex-sum', 'aria-live': 'polite' });
    const away = can('armOrder');
    const go = h('button', { type: 'button', class: 'btn btn--uv btn--big sheet__go' }, h('span', { class: 'btn__in' }, 'Set exit'));
    // The other unit keeps the same level: the typed price stays exact, the text shows it in the new unit.
    function setUnit(v) {
      if (v === 'mcap' && !(supplyOf() > 0)) { unit.set('price'); return; }
      f.unit = v;
      for (const x of [up, dn]) {
        x.hint.textContent = isMc() ? 'Mcap' : 'USD';
        x.input.placeholder = now > 0 ? (isMc() ? mcapText(priceToMcap(now * x.mult, supplyOf()), 3) || '0' : sig(now * x.mult, 4)) : '0';
        x.input.inputMode = 'decimal';
        if (f[x.key] > 0) x.input.value = isMc() ? mcapText(priceToMcap(f[x.key], supplyOf()), 4) : String(+f[x.key].toPrecision(6));
      }
      refresh();
    }
    const lvlText = (p) => (isMc() ? mc$(p) : price$(p));
    function refresh() {
      const a = f.up, b = f.dn, held = k ? ctx.priv(k) : 0, p = priceOf(tk), sup = supplyOf();
      sPx.dd.textContent = price$(p) || '–';
      sMc.dd.textContent = mc$(p) || '–';
      sHold.dd.textContent = `${tokenAmt(held, ctx.T[k])} ${tk.symbol}`;
      unit.el.hidden = !(sup > 0);
      for (const x of [up, dn]) {
        const v = f[x.key], t = !(v > 0) ? '' : isMc() ? price$(v) : mc$(v) && mc$(v) + ' mcap';
        x.sub.textContent = t ? '≈ ' + t : '';
      }
      const what = isMc() ? 'mcap' : 'price';
      let why = '';
      if (!(held > 0)) why = 'Nothing to sell';
      else if (!(a > 0) && !(b > 0)) why = isMc() ? 'Set a market cap' : 'Set a price';
      else if (a > 0 && b > 0 && b >= a) why = 'Below must be under above';
      else if (a > 0 && now > 0 && a <= now) why = `Above must be over the ${what} now`;
      else if (b > 0 && now > 0 && b >= now) why = `Below must be under the ${what} now`;
      go.disabled = !!why;
      go.firstChild.textContent = why || `Sell ${f.pct}% of ${tk.symbol}`;
      const legs = [a > 0 ? `reaches <b>${lvlText(a)}</b>` : '', b > 0 ? `drops to <b>${lvlText(b)}</b>` : ''].filter(Boolean);
      sum.hidden = !!why;
      if (!why) sum.innerHTML = `Sells <b>${f.pct}%</b> of ${esc(tk.symbol)} if ${isMc() ? 'mcap' : 'the price'} ${legs.join(' or ')}.`;
    }
    const s = sheet({
      title: `Exit ${tk.symbol}`, opener,
      body: [h('dl', { class: 'dk-sum ex-now' }, sPx.el, sMc.el, sHold.el), grp('Part to sell', pct.el), grp('Sell when', unit.el, up.el, dn.el), grp('Slippage', slip.el), sum,
        h('p', { class: 'dk-note ex-note', html: `${icon('clock', 'ic--xs')}<span>${away ? 'Runs even when you are away.' : 'Keep this page open until it sells.'} It never sells under your level minus the slippage, so in a fast drop a stop with a small slippage may not fill.</span>` }), go],
    });
    s.panel.classList.add('dk-sheet', 'ex-sheet');
    go.addEventListener('click', async () => {
      if (go.disabled) return;
      s.close();
      const armed = await addOrder({ kind: 'exit', token: tk, pct: f.pct, above: f.up, below: f.dn, slip: f.slip });
      toast(`Exit set on ${tk.symbol}. ${armed ? 'It runs even when you are away.' : 'Keep this page open until it sells.'}`, { kind: 'done' });
    });
    refresh();
    // the supply comes with the market data: the market cap view turns on once it is known
    marketOf(tk).then(() => refresh(), () => {});
  }

  // ---------- life cycle ----------
  client.on((what) => {
    if (what === 'connect') { if (!ctx.connected()) { vaultFor = null; vault = { book: {}, seen: [], orders: [] }; } }
    if (what === 'history') syncBook();
    if (what === 'balances' || what === 'history') paint();
  });
  setInterval(() => { if (document.visibilityState === 'visible') { refreshPrices(); if (view === 'watch' && isOn('watchlist')) { loadWatchPrices(); loadTrending(); } } }, 15e3);
  onRelease(paint);

  const api = {
    // after connect, disconnect or a balance change
    refresh() {
      if (ctx.connected()) openVault().then(() => { refreshPrices(); tick(true); });
      else { vaultFor = null; vault = { book: {}, seen: [], orders: [] }; }
      paint();
    },
    open(t, opener) { openToken(t, opener); },
    toggleStar, starred, snipeForm, exitForm, sellToken, marketOf, priceOf,
    position(t) { const k = keyOfAddr(t.address); if (!k) return null; const q = ctx.priv(k); return { k, qty: q, ...unrealized(vault.book[k], q, priceOf(t)) }; },
    keyOfAddr,
  };
  paint();
  if (view === 'watch' && isOn('watchlist')) { loadTrending(); loadWatchPrices(); }
  return api;
}

export { FEATURES };
