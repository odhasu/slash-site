// Plans: repeat buys and orders at a price, run by this tab with the same private buy as the Buy tab.
// Repeat buys run only while the app is open. An order at a price is signed here and held outside the tab when
// the client can (armOrder), so it also fills while the app is closed; this tab signs it again when it lapses.
// Plans are kept in localStorage, per wallet, so they pick up again when the app opens.
//
// A plan: { id, kind: 'dca' | 'limit', wallet, side, token: { address, symbol, name, launchpad, priceUsd }, pay, amount, slippage,
//   dca:   every (ms), times, done, nextAt
//   limit: price (USD for one token: buy at or below, sell at or above), last (last price seen), checkAt
//   status: 'on' | 'paused' | 'done', note (one short line), at (made) }
// A buy that came due while the app was closed runs once when it opens again: missed buys are not stacked.

const KEY = 'hyde.plans';
const supported = (plan) => plan?.kind === 'dca' || plan?.kind === 'limit';
const RETRY_MS = 60e3;  // a failed move tries again after a minute
const CHECK_MS = 15e3;  // an order at a price reads the price every 15 s
const PAUSE = new Set(['funds', 'input', 'rejected']); // the user must act: the plan waits

export function createPlans({ client, canRun = () => true, onChange = () => {}, now = () => Date.now(), storage = globalThis.localStorage } = {}) {
  let plans = read();
  let running = false, timer = 0;

  function read() { try { const v = JSON.parse(storage?.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter(supported) : []; } catch { return []; } }
  function save() { try { storage?.setItem(KEY, JSON.stringify(plans)); } catch {} }
  const me = () => String(client.address?.() ?? '').toLowerCase();
  const find = (id) => plans.find((p) => p.id === id);
  const changed = (what, plan, extra) => { save(); onChange(what, plan, extra); };

  // USD price of one token, from a quote of this plan's size.
  function priceOf(p, q) {
    const pay = client.tokens().find((t) => (t.key ?? t.symbol) === p.pay);
    const usd = pay?.price ?? 0;
    if (!q || !(q.receive > 0) || !(usd > 0)) return null;
    return p.side === 'sell' ? (q.receive * usd) / p.amount : (p.amount * usd) / q.receive;
  }

  async function runOne(p) {
    const args = { side: p.side, token: p.token, pay: p.pay, amount: p.amount, slippage: p.slippage };
    try {
      const entry = await client.buy(args, {});
      if (p.kind === 'dca') {
        p.done += 1;
        const t = now();
        p.nextAt = p.nextAt + p.every > t ? p.nextAt + p.every : t + p.every;
        if (p.done >= p.times) p.status = 'done';
      } else p.status = 'done';
      p.note = '';
      changed('ran', p, entry);
    } catch (e) {
      if (PAUSE.has(e.code)) { p.status = 'paused'; p.note = e.message || 'Paused.'; }
      else { p.note = e.message || 'Could not run. Trying again.'; if (p.kind === 'dca') p.nextAt = now() + RETRY_MS; else p.checkAt = now() + RETRY_MS; }
      changed('failed', p, e);
    }
  }

  // An order at a price is signed once and held outside this tab, so it also fills while the app is closed.
  // It stays held while its proof is good (lifeMs); this tab signs it again when it is no longer held.
  const canHold = () => typeof client.armOrder === 'function';
  const spendKey = (p) => (p.side === 'sell' ? 'T:' + String(p.token.address).toLowerCase() : 'P:' + p.pay);
  const WAIT_NOTE = 'Waits for your other order on this balance. Until then it runs while Slash is open.';
  async function armHeld(p, px) {
    // Two held orders cannot spend the same balance: the next one is set once the other ends.
    if (plans.some((x) => x !== p && x.hold && x.status === 'on' && x.wallet === p.wallet && spendKey(x) === spendKey(p))) {
      if (p.note !== WAIT_NOTE) { p.note = WAIT_NOTE; changed('price', p); }
      return;
    }
    try {
      const r = await client.armOrder({ side: p.side, token: p.token, pay: p.pay, amount: p.amount, slippage: p.slippage, now: px,
        legs: [{ when: p.side === 'sell' ? 'above' : 'below', price: p.price }] });
      Object.assign(p, { hold: r.id, heldUntil: now() + (r.lifeMs || 0), signedBal: spendBal(p), note: '' });
    } catch (e) {
      if (e.reason === 'busy') { p.note = WAIT_NOTE; p.checkAt = now() + 5 * RETRY_MS; }
      else if (PAUSE.has(e.code)) { p.status = 'paused'; p.note = e.message || 'Paused.'; }
      else { p.note = e.message || 'Could not set it. Trying again.'; p.checkAt = now() + RETRY_MS; }
      changed('failed', p, e);
    }
  }
  // Returns true when the held order filled.
  async function stepHeld(p) {
    let s;
    try { s = await client.orderState(p.hold); } catch { return false; }
    const legs = s?.legs ?? [];
    const sent = legs.find((l) => l.state === 'sent');
    if (sent) { Object.assign(p, { status: 'done', note: '', hold: null, txHash: sent.txHash ?? null }); changed('ran', p, null); return true; }
    if (legs.some((l) => l.state === 'failed')) { Object.assign(p, { status: 'paused', note: 'Could not fill at this price. Resume to set it again.', hold: null }); changed('failed', p); return false; }
    // Gone: it may have filled and been forgotten while nobody watched. If what it spends is gone, take it as filled:
    // signing it again could buy twice.
    if (!s) {
      try { await client.balances?.(); } catch {}
      if (p.signedBal != null && spendBal(p) < p.signedBal - p.amount * 0.99) { Object.assign(p, { status: 'done', note: '', hold: null }); changed('ran', p, null); return true; }
    }
    // No longer held (proof too old, or the balance it spends moved): sign it again on the next pass.
    if (!s || legs.some((l) => ['stale', 'expired', 'spent', 'cancelled'].includes(l.state))) { p.hold = null; p.checkAt = 0; save(); }
    return false;
  }
  // The private balance this order spends: the pay of a buy, the token of a sale.
  function spendBal(p) {
    const priv = client.snapshot?.()?.priv ?? {};
    if (p.side !== 'sell') return priv[p.pay] ?? 0;
    const a = String(p.token.address).toLowerCase(), t = client.tokens().find((x) => String(x.address ?? '').toLowerCase() === a);
    return priv[t ? t.key ?? t.symbol : a] ?? priv[a] ?? 0;
  }
  const unhold = (p) => { if (p.hold) client.cancelOrder?.(p.hold); p.hold = null; };

  // One pass: at most one move per pass, so two plans never spend the same balance at once.
  async function tick() {
    if (running || !me() || !canRun()) return;
    running = true;
    try {
      for (const p of plans) {
        if (p.status !== 'on' || p.wallet !== me()) continue;
        if (p.kind === 'dca') {
          if (now() < p.nextAt) continue;
          await runOne(p);
          return;
        }
        if (now() < (p.checkAt ?? 0)) continue;
        p.checkAt = now() + CHECK_MS;
        if (p.hold) {
          if (await stepHeld(p)) return;
          if (p.hold) { try { const q = await client.quoteBuy({ side: p.side, token: p.token, pay: p.pay, amount: p.amount, slippage: p.slippage }); const px = q?.warning ? null : priceOf(p, q); if (px != null) p.last = px; } catch {} changed('price', p); continue; }
        }
        let q = null;
        try { q = await client.quoteBuy({ side: p.side, token: p.token, pay: p.pay, amount: p.amount, slippage: p.slippage }); } catch {}
        if (q?.warning) { p.note = q.warning; changed('price', p); continue; }
        const px = priceOf(p, q);
        if (px == null) continue;
        p.last = px;
        const hit = p.side === 'sell' ? px >= p.price : px <= p.price;
        if (!hit) { if (canHold()) await armHeld(p, px); changed('price', p); continue; }
        await runOne(p);
        return;
      }
    } finally { running = false; }
  }

  return {
    // The plans of the connected wallet, newest first.
    list: () => plans.filter((p) => p.wallet === me()).slice().reverse().map((p) => ({ ...p, token: { ...p.token } })),
    active: () => plans.some((p) => p.wallet === me() && p.status === 'on'),
    running: () => running,
    add(plan) {
      const wallet = me();
      if (!wallet) throw Object.assign(new Error('Connect a wallet first.'), { code: 'input' });
      if (!supported(plan)) throw Object.assign(new Error('Choose a supported order type.'), { code: 'input' });
      if (!(plan.amount > 0)) throw Object.assign(new Error('Enter an amount.'), { code: 'input' });
      const t = now();
      const p = { id: 'P' + t.toString(36) + Math.random().toString(36).slice(2, 6), wallet, status: 'on', note: '', at: t, slippage: 1, ...plan };
      if (p.kind === 'dca') Object.assign(p, { side: 'buy', done: 0, nextAt: t });
      else { if (!(p.price > 0)) throw Object.assign(new Error('Enter a price.'), { code: 'input' }); Object.assign(p, { checkAt: 0, last: null }); }
      plans.push(p);
      changed('add', p);
      queueMicrotask(tick);
      return { ...p };
    },
    cancel(id) { const p = find(id); if (!p) return; unhold(p); plans = plans.filter((x) => x !== p); changed('cancel', p); },
    pause(id) { const p = find(id); if (p?.status === 'on') { unhold(p); p.status = 'paused'; p.note = ''; changed('pause', p); } },
    resume(id) {
      const p = find(id);
      if (p?.status !== 'paused') return;
      p.status = 'on'; p.note = '';
      if (p.kind !== 'limit' && p.nextAt < now()) p.nextAt = now();
      else p.checkAt = 0;
      changed('resume', p);
      queueMicrotask(tick);
    },
    // Done plans leave the list.
    clearDone() { const n = plans.length; plans = plans.filter((p) => !(p.wallet === me() && p.status === 'done')); if (plans.length !== n) changed('clear'); },
    tick,
    start(ms = 5000) { clearInterval(timer); timer = setInterval(tick, ms); tick(); },
    stop() { clearInterval(timer); },
  };
}
