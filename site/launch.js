// Release flags used by app/js/features.js.
// A feature shows from its time on (ISO, UTC). Releases are on demand: to release one, run
//   node scripts/release.mjs <name>
// which sets its time to now, then deploy. '2099-01-01T00:00:00Z' = not released. ?demo shows every feature.
window.HYDE_FEATURES = {
  stocks: '2026-01-01T00:00:00Z', // stock and other builder markets in the terminal: on since launch
  pnlCard: '2026-11-30T20:45:00Z', // share card of a position or trade: live
  exits: '2026-11-30T23:28:53Z', // private take-profit and stop on held tokens
  snipe: '2026-11-30T23:28:53Z', // private buy that fires when a coin lists
  split: '2026-12-01T15:20:00Z', // one order across several accounts
  scatter: '2099-01-01T00:00:00Z', // split legs each at their own leverage (up to the chosen one): liquidation prices spread out
  panic: '2026-12-01T21:00:00Z', // close everything on every account
  ghost: '2026-12-02T12:12:50Z', // TP and SL kept off the book
  portfolio: '2026-11-30T23:28:52Z', // private portfolio
  tokenPage: '2026-12-01T15:20:00Z', // token page: chart, stats, private ticket
  watchlist: '2026-12-01T15:20:00Z', // starred tokens and trending
  dca: '2099-01-01T00:00:00Z', // repeat buys
  limit: '2026-12-02T02:12:53Z', // buy or sell at a price
  shield: '2026-12-03T11:00:00Z', // margin alert and top up
  payLinks: '2026-12-02T20:00:00Z', // pay links and pay many
  install: '2026-12-03T16:00:00Z', // installable app
  poolStats: '2099-01-01T00:00:00Z', // public pool numbers
  twap: '2026-12-01T00:46:35Z', // private TWAP: uneven slices over several accounts, run by the open tab
  alerts: '2026-12-01T11:00:00Z', // price alerts kept in this browser
  score: '2026-12-03T08:00:00Z', // privacy check from your own history, in this browser
  rotate: '2026-12-02T18:00:00Z', // move a position to a fresh account
  stake: '2099-01-01T00:00:00Z', // public $SLASH locks that earn from the furnace
  staking: '2026-12-02T12:05:20Z', // private liquid staking: HYPE from the private balance earns as kHYPE
  locks: '2026-12-01T15:00:00Z', // private $SLASH locks on the live pool
  claimLinks: '2026-12-01T15:20:00Z', // money in a link: whoever opens it claims it, the sender can take it back
  linkCode: '2026-12-02T10:00:00Z', // a link locked with a passcode, or a riddle whose answer is the passcode
  envelope: '2026-12-02T12:00:00Z', // one link, several equal shares, first come first served
  receipts: '2026-12-02T16:00:00Z', // proof of payment: a link that shows one private send to its address, nothing else
  widget: '2026-12-02T20:00:00Z', // pay button any site can add (/widget.js); it opens a pay link, so payLinks must be on too
  payQr: '2026-12-02T03:20:00Z', // QR code of a pay link or a money link, for a payment in person
  launchpad: '2099-01-01T00:00:00Z', // sealed launches: secret bids, one price for all, pool opened at that price (needs its contracts deployed)
  receiveAddr: '2099-01-01T00:00:00Z', // a plain deposit address anyone can pay; what arrives moves into the private balance (needs its contracts deployed)
  corewriter: '2026-12-01T21:50:00Z', // perps route choice Classic / CoreWriter (Lab) in the order panel; choice only, orders unchanged
};
window.HYDE_ON = function (k) {
  if (/[?&]demo(=|&|$)/.test(location.search)) return true;
  var t = Date.parse((window.HYDE_FEATURES || {})[k] || '');
  return t === t && t <= Date.now();
};
// [data-feature="name"] elements stay hidden until that feature is on (checked again each minute).
(function () {
  // Home page only: a visitor who already connected a wallet goes straight to the app.
  // ?intro, or a link from one of our own pages, shows the story again.
  var me = document.currentScript;
  if (me && me.getAttribute('data-back') === '1') {
    try {
      var own = document.referrer && new URL(document.referrer).origin === location.origin;
      if (localStorage.getItem('hyde.connected') === '1' && !/[?&]intro/.test(location.search) && !own) location.replace('/app/');
    } catch (e) {}
  }
  function reveal() {
    document.querySelectorAll('[data-feature]').forEach(function (el) { if (el.hidden && window.HYDE_ON(el.getAttribute('data-feature'))) el.hidden = false; });
  }
  function startReveal() {
    reveal();
    setInterval(reveal, 60e3);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startReveal); else startReveal();
})();
