// Proof of payment (flag receipts). A private send keeps the opening of each note it paid (amount, token,
// receive key, blinding) in this browser. The sender shares it as a link; whoever opens the link checks on
// Elysium that these notes exist and pay the address named in it. It shows this payment only: never the
// sender, their balance or their other moves.
// Link: /app/#receipt=<base64url of { v: 1, to, items: [{ a, t, k, b }] }>
const b64u = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))));

export function parseReceipt(hash) {
  const m = /^#receipt=([A-Za-z0-9_-]{20,4000})$/.exec(hash || '');
  if (!m) return null;
  try {
    const rc = JSON.parse(unb64u(m[1]));
    if (rc?.v !== 1 || !Array.isArray(rc.items) || !rc.items.length || typeof rc.to !== 'string') return null;
    return rc;
  } catch { return null; }
}

export function mountReceipts({ client, h, sheet, toast, spinner, icon, T, sym, tokenAmt, on, shortAddr }) {
  const who = (to) => (/^hyde:/i.test(to) ? to.slice(0, 11) + '…' + to.slice(-4) : /^0x/i.test(to) ? shortAddr(to) : to);
  const url = (e) => {
    const u = new URL('/app/', location.href);
    u.hash = 'receipt=' + b64u(JSON.stringify({ v: 1, to: e.to, items: e.receipts }));
    return u.href;
  };

  function shareSheet(e, opener) {
    const link = url(e);
    const copy = h('button', { type: 'button', class: 'btn btn--uv btn--big sheet__go' }, 'Copy proof link');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(link); toast('Proof link copied.', { kind: 'done' }); }
      catch { toast('Copy the link from the box.', { kind: 'info' }); }
    });
    sheet({ title: 'Proof of payment', opener, body: [h('div', { class: 'paylink' },
      h('p', { class: 'lnk__big' }, `${tokenAmt(e.amount, T[e.token])} ${sym(e.token)}`),
      h('p', { class: 'lnk__each' }, `Paid to ${who(e.to)}.`),
      h('p', { class: 'lnk__note' }, 'Anyone who opens this link can check on Elysium that you paid this amount to this address. It shows this payment only: not your balance, not your other moves.'),
      h('p', { class: 'paylink__out' }, link),
      copy)] });
  }

  function checkSheet(rc) {
    const body = h('div', { class: 'paylink' }, h('p', { class: 'lnk__note lnk__wait', html: `${spinner()}<span>Checking the payment on Elysium.</span>` }));
    sheet({ title: 'Proof of payment', body: [body] });
    client.receiptCheck(rc).then((r) => {
      if (r.ok) {
        body.replaceChildren(
          h('p', { class: 'rcpt__ok', html: `${icon('check')}<span>Payment found</span>` }),
          h('p', { class: 'lnk__big' }, `${tokenAmt(r.amount, T[r.token] ?? { dp: 4 })} ${r.symbol}`),
          h('p', { class: 'lnk__each' }, `Paid to ${who(r.to)}${r.parts > 1 ? `, in ${r.parts} parts` : ''}.`),
          h('p', { class: 'lnk__note' }, 'Checked just now on Elysium. The payer stays private: this proof shows the payment, not who sent it.'),
        );
      } else {
        body.replaceChildren(
          h('p', { class: 'rcpt__bad' }, r.found ? `Only ${r.found} of ${r.parts} parts found` : 'Payment not found'),
          h('p', { class: 'lnk__each' }, r.found ? 'Part of this payment is not on Elysium, or it pays another address.' : 'This proof does not match a payment on Elysium. A payment sent a few seconds ago can take a minute to show: try again soon.'),
        );
      }
    }).catch(() => body.replaceChildren(h('p', { class: 'lnk__note' }, 'Could not check right now. Check your connection and try again.')));
  }

  function fromHash(hash = location.hash) {
    if (!on('receipts')) return false;
    const rc = parseReceipt(typeof hash === 'string' ? hash : location.hash);
    if (!rc) return false;
    if (location.hash.startsWith('#receipt=')) history.replaceState(null, '', location.pathname + location.search);
    checkSheet(rc);
    return true;
  }
  addEventListener('hashchange', fromHash);

  return {
    fromHash,
    // The Proof button of a history row: a private send that kept its openings.
    button(e) {
      if (!on('receipts') || e.kind !== 'send' || e.status !== 'done' || !e.receipts?.length || !e.to || /^A link/.test(e.to)) return null;
      const b = h('button', { type: 'button', class: 'hrow__proof link link--uv' }, 'Proof');
      b.addEventListener('click', (ev) => { ev.stopPropagation(); shareSheet(e, b); });
      return b;
    },
  };
}
