// Privacy check: reads the user's own history in this tab and lists the moves that can link them.
// Pure: nothing is fetched and nothing leaves the browser.
// privacyCheck({ history, accounts, wallet, outs, crowd, sizes, now })
//   history: client history entries; accounts: Hyde accounts; wallet: the connected address;
//   outs: [{ n, to, amount, at }] withdrawals made from Hyde accounts in the trading view;
//   crowd(amount, token): 'good' | 'fair' | 'weak' (how many people move that size); sizes: { token: [deposit sizes] }.
// Returns { grade: 'good' | 'fair' | 'weak', items: [{ rule, level: 'high' | 'medium', title, fix, at }] }.
const H = 3600e3, D = 24 * H;
const WINDOW = 30 * D;

export function span(ms) {
  if (ms < H) return `${Math.max(1, Math.round(ms / 60e3))} min`;
  if (ms < D) return `${Math.round(ms / H)} h`;
  return `${Math.round(ms / D)} days`;
}
const amt = (v, t) => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${t}`;
const same = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.005;
const lc = (s) => String(s || '').toLowerCase();

export function privacyCheck({ history = [], accounts = [], wallet = '', outs = [], crowd = () => 'good', sizes = {}, now = Date.now() } = {}) {
  const live = history.filter((e) => e.status !== 'error' && now - e.at <= WINDOW);
  const deps = live.filter((e) => e.kind === 'deposit');
  const moves = live.filter((e) => e.kind === 'withdraw' || e.kind === 'send');
  const me = lc(wallet);
  const items = [];
  const add = (rule, level, at, title, fix) => { if (!items.some((i) => i.title === title)) items.push({ rule, level, at, title, fix }); };

  for (const o of moves) {
    const before = deps.filter((d) => d.token === o.token && d.at <= o.at);
    const twin = before.find((d) => same(d.amount, o.amount));
    if (twin) add('amount', 'high', o.at, `${amt(o.amount, o.token)} out matches ${amt(twin.amount, o.token)} in`, 'Take out a different amount, or leave part of it in.');
    const last = before.reduce((x, d) => (!x || d.at > x.at ? d : x), null);
    if (last && o.at - last.at < D) {
      const gap = o.at - last.at;
      add('timing', gap < 2 * H ? 'high' : 'medium', o.at, `Out ${span(gap)} after your last deposit`, 'Wait a few days between money in and money out.');
    }
    if (me && lc(o.to) === me) add('address', 'high', o.at, 'Sent back to the wallet that deposited', 'Withdraw to a new wallet that has never touched this one.');
    const step = Math.min(...(sizes[o.token] || []));
    if (Number.isFinite(step) && step > 0 && Math.abs(o.amount / step - Math.round(o.amount / step)) > 1e-6) {
      add('size', 'medium', o.at, `${amt(o.amount, o.token)} is an exact amount`, `Round it to a multiple of ${amt(step, o.token)}.`);
    }
    const c = crowd(o.amount, o.token);
    if (c === 'weak' || c === 'fair') add('crowd', c === 'weak' ? 'high' : 'medium', o.at, `Few people move ${amt(o.amount, o.token)} at once`, 'Send it in waves, or in smaller parts over a few days.');
  }

  // a fresh account funded, then emptied to a wallet you already use
  const known = new Set([me, ...moves.map((o) => lc(o.to))].filter(Boolean));
  for (const a of accounts) {
    const funds = live.filter((e) => e.kind === 'trade' && String(e.account) === String(a.n));
    if (!funds.length) continue;
    const put = funds.reduce((t, e) => t + e.amount, 0), first = Math.min(...funds.map((e) => e.at));
    const out = outs.filter((x) => String(x.n) === String(a.n) && known.has(lc(x.to)) && x.at - first < 7 * D);
    const took = out.reduce((t, x) => t + x.amount, 0);
    if (out.length && took >= put * 0.8) add('fresh', 'high', Math.max(...out.map((x) => x.at)), `Account #${a.n} was filled, then emptied to a wallet you use`, 'Move profits back through your private balance first.');
  }

  items.sort((a, b) => (a.level === b.level ? b.at - a.at : a.level === 'high' ? -1 : 1));
  const grade = items.some((i) => i.level === 'high') ? 'weak' : items.length ? 'fair' : 'good';
  return { grade, items };
}
