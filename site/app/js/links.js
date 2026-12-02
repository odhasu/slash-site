// Money in a link (flag claimLinks), with a passcode or a riddle (flag linkCode) and shares (flag envelope).
// The link holds its own private account. Its seed sits after the # of the link, which a browser never sends,
// so only the people who hold the link can open it. The links a wallet makes are kept in this browser, sealed
// with the wallet's own key, so the sender can copy them again or take the money back.
//
// Link: /app/#claim=<secret>[&q=<riddle>]
//   secret = 'p' + base64url(seed)                         open link
//          = 'c' + base64url(salt 16 | iv 12 | sealed seed) locked: the seed is sealed with the passcode
const enc = new TextEncoder();
const b64u = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
// A passcode is read the same way however it is typed: case, spaces at the ends and runs of spaces do not count.
const norm = (code) => String(code).trim().toLowerCase().replace(/\s+/g, ' ');
async function codeKey(code, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(norm(code)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function lockSeed(seed, code) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await codeKey(code, salt), seed));
  return 'c' + b64u(new Uint8Array([...salt, ...iv, ...ct]));
}
export async function unlockSeed(secret, code) {
  const raw = unb64u(secret.slice(1));
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(16, 28) }, await codeKey(code, raw.subarray(0, 16)), raw.subarray(28))); }
  catch { return null; }
}
export function parseClaim(hash) {
  const m = /^#claim=([pc][A-Za-z0-9_-]{20,200})(?:&q=([^&]*))?$/.exec(hash || '');
  if (!m) return null;
  let q = '';
  try { q = m[2] ? decodeURIComponent(m[2]).slice(0, 200) : ''; } catch {}
  return { secret: m[1], locked: m[1][0] === 'c', riddle: q, seed: m[1][0] === 'p' ? unb64u(m[1].slice(1)) : null };
}
const linkUrl = (secret, riddle) => {
  const u = new URL('/app/', location.href);
  u.hash = 'claim=' + secret + (riddle ? '&q=' + encodeURIComponent(riddle) : '');
  return u.href;
};

export function mountLinks(x) {
  const { client, h, sheet, toast, chips, textField, icon, spinner, T, BASE, keyOf, sym, tokenAmt, parseAmt, clean, on, openConnect, connected, priv, ago } = x;

  // ---------- the links of this wallet, sealed in this browser ----------
  const slot = () => 'hyde.links.' + String(client.address() || '').toLowerCase();
  async function loadMine() {
    try {
      const raw = JSON.parse(localStorage.getItem(slot()) || 'null');
      const key = await client.deskKey?.();
      if (!raw || !key) return [];
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(raw.iv) }, key, unb64u(raw.ct));
      return JSON.parse(new TextDecoder().decode(pt));
    } catch { return []; }
  }
  async function saveMine(list) {
    const key = await client.deskKey?.();
    if (!key) return false;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(list.slice(0, 200)))));
    try { localStorage.setItem(slot(), JSON.stringify({ iv: b64u(iv), ct: b64u(ct) })); return true; } catch { return false; }
  }

  const tokens = () => BASE.filter((t) => !t.launchpad);
  const statusText = { open: 'Not claimed yet', some: 'Partly claimed', claimed: 'Claimed', back: 'Taken back' };
  const btn = (label, cls = 'btn btn--uv btn--big') => h('button', { type: 'button', class: cls }, label);
  function busy(b, label) { b.disabled = true; b.dataset.mode = 'busy'; b.innerHTML = `${spinner()}<span>${label}</span>`; }
  function idle(b, label) { b.disabled = false; delete b.dataset.mode; b.textContent = label; }
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg, { kind: 'done' }); }
    catch { toast('Copy the link from the box.', { kind: 'info' }); }
  }
  function linkBox(url) {
    const box = h('p', { class: 'paylink__out lnk__url' }, url);
    const c = btn('Copy link');
    c.addEventListener('click', () => copy(url, 'Link copied.'));
    const qr = on('payQr') && x.qr ? h('div', { class: 'lnk__qr', html: x.qr(url), role: 'img', 'aria-label': 'QR code of the link' }) : null;
    return [box, qr, c].filter(Boolean);
  }

  // ---------- make a link ----------
  function createSheet(opener) {
    if (!connected()) return openConnect(opener);
    const g = { token: tokens().some((t) => keyOf(t) === 'USDC') ? 'USDC' : keyOf(tokens()[0]), amt: '', shares: 1, code: '', riddle: '', fee: null };
    const amt = textField({ id: 'lkAmt', label: 'Amount', placeholder: '0', value: '', onInput: () => {}, onEnter: () => go.click() });
    amt.input.inputMode = 'decimal';
    amt.input.addEventListener('input', () => { const v = clean(amt.input.value, T[g.token]?.dp ?? 6); if (v !== amt.input.value) amt.input.value = v; g.amt = v; paint(); });
    const tk = chips(tokens().map((t) => ({ value: keyOf(t), label: sym(keyOf(t)) })), { value: g.token, label: 'Token', onChange: (v) => { g.token = v; g.fee = null; fee(); paint(); } });
    const grp = (title, el) => h('div', { class: 'grp' }, h('div', { class: 'grp__h' }, h('span', {}, title)), el);
    const sh = on('envelope') ? chips([1, 2, 3, 5, 10].map((n) => ({ value: n, label: n === 1 ? 'One' : String(n) })), { value: 1, label: 'Shares', onChange: (v) => { g.shares = v; paint(); } }) : null;
    const code = on('linkCode') ? textField({ id: 'lkCode', label: 'Passcode', placeholder: 'Optional', value: '', onInput: (v) => { g.code = v; paint(); }, onEnter: () => {} }) : null;
    const riddle = on('linkCode') ? textField({ id: 'lkQ', label: 'Riddle', placeholder: 'Optional, its answer is the passcode', value: '', onInput: (v) => { g.riddle = v.slice(0, 200); paint(); }, onEnter: () => {} }) : null;
    if (riddle) riddle.box.hidden = true;
    const each = h('p', { class: 'lnk__each', 'aria-live': 'polite' });
    const warn = h('p', { class: 'lnk__note' });
    const go = btn('Create link');
    go.classList.add('sheet__go');
    async function fee() { const t = g.token; const f = await client.linkFee(t).catch(() => null); if (t === g.token) { g.fee = f; paint(); } }
    function paint() {
      const a = parseAmt(g.amt), n = g.shares, f = g.fee ?? 0, t = T[g.token];
      const need = a + f * n;
      if (riddle) riddle.box.hidden = !g.code;
      each.textContent = a > 0 ? (n > 1 ? `${n} people each get ${tokenAmt(a / n, t)} ${sym(g.token)}.` : `They get ${tokenAmt(a, t)} ${sym(g.token)}.`) + (g.fee != null ? ` Fee ${tokenAmt(f * n, t)} ${sym(g.token)}, paid now.` : '') : '';
      warn.textContent = g.code
        ? (g.riddle ? 'Anyone with the link who solves the riddle can claim it. A short answer can be guessed: use a phrase for real money.' : 'The link alone opens nothing. Send the passcode another way.')
        : (n > 1 ? 'One link, first come first served. Drop it in a group chat.' : 'Anyone who has the link can claim it, like cash. Until then you can take it back.');
      let label = 'Create link', dis = false;
      if (!(a > 0)) { label = 'Enter an amount'; dis = true; }
      else if (need > priv(g.token) + 1e-9) { label = `Not enough ${sym(g.token)}`; dis = true; }
      else if (g.code && norm(g.code).length < 4) { label = 'Passcode: 4 characters or more'; dis = true; }
      if (!go.dataset.mode) { go.textContent = label; go.disabled = dis; }
    }
    const body = h('div', { class: 'paylink' }, amt.box, grp('Token', tk.el), sh && grp('Split into shares', sh.el), code?.box, riddle?.box, each, warn, go);
    go.addEventListener('click', async () => {
      if (go.disabled) return;
      const a = parseAmt(g.amt), token = g.token, n = g.shares, pass = g.code, q = g.code ? g.riddle : '';
      const seed = crypto.getRandomValues(new Uint8Array(32));
      busy(go, n > 1 ? 'Filling the shares' : 'Creating link');
      try {
        const secret = pass ? await lockSeed(seed, pass) : 'p' + b64u(seed);
        await client.linkFund({ seed, token, amount: a, shares: n }, { onStatus: (s) => { if (s.state === 'wave') busy(go, `Share ${s.sent} of ${s.total}`); } });
        const url = linkUrl(secret, q);
        const mine = await loadMine();
        mine.unshift({ id: b64u(crypto.getRandomValues(new Uint8Array(6))), seed: b64u(seed), url, token, amount: a, shares: n, locked: !!pass, at: Date.now(), status: 'open' });
        const kept = await saveMine(mine);
        body.replaceChildren(
          h('p', { class: 'lnk__big' }, `${tokenAmt(a, T[token])} ${sym(token)}`),
          h('p', { class: 'lnk__each' }, n > 1 ? `In ${n} shares. Whoever opens the link first claims one.` : 'In the link. Whoever opens it can claim it.'),
          ...linkBox(url),
          h('p', { class: 'lnk__note' }, (pass ? 'Send the passcode another way. ' : '') + (kept ? 'You find it again under Your links, where you can take it back.' : 'Copy it now. This browser does not keep it.')),
        );
      } catch (e) {
        idle(go, 'Create link');
        toast(e?.message || 'Could not create the link. Try again.', { kind: 'error' });
        paint();
      }
    });
    fee();
    paint();
    sheet({ title: 'Send money as a link', opener, body: [body] });
    amt.input.focus();
  }

  // ---------- the links of this wallet ----------
  async function mineSheet(opener) {
    if (!connected()) return openConnect(opener);
    const list = h('div', { class: 'lnk__list' }, h('p', { class: 'lnk__note' }, 'Loading your links.'));
    sheet({ title: 'Your links', opener, body: [h('div', { class: 'paylink' }, list)] });
    const mine = await loadMine();
    if (!mine.length) { list.replaceChildren(h('p', { class: 'lnk__note' }, 'No links yet. Links you make show here, in this browser only.')); return; }
    list.replaceChildren(...mine.map((l) => row(l, mine)));
  }
  function row(l, mine) {
    const st = h('span', { class: 'tag' + (l.status === 'open' || l.status === 'some' ? ' tag--uv' : '') }, statusText[l.status] ?? '');
    const el = h('div', { class: 'lnk__row' },
      h('div', { class: 'lnk__m' },
        h('span', { class: 'lnk__amt' }, `${tokenAmt(l.amount, T[l.token])} ${sym(l.token)}`),
        h('span', { class: 'lnk__sub' }, [l.shares > 1 ? `${l.shares} shares` : '', l.locked ? 'passcode' : '', ago(l.at)].filter(Boolean).join(', ')),
      ), st);
    const acts = h('div', { class: 'lnk__acts' });
    if (l.status === 'open' || l.status === 'some') {
      const c = btn('Copy link', 'btn btn--ghost btn--sm');
      c.addEventListener('click', () => copy(l.url, 'Link copied.'));
      const back = btn('Take back', 'btn btn--ghost btn--sm');
      back.addEventListener('click', async () => {
        busy(back, 'Taking back');
        try {
          const r = await client.linkClaim(unb64u(l.seed), { to: 'me', all: true });
          l.status = r.amount > 0 ? 'back' : 'claimed';
          toast(r.amount > 0 ? `${tokenAmt(r.amount, T[r.token])} ${sym(r.token)} back in your private balance.` : 'This link was claimed already.', { kind: 'done' });
        } catch (e) {
          if (/empty/i.test(e?.message || '')) { l.status = 'claimed'; toast('This link was claimed already.', { kind: 'info' }); }
          else { idle(back, 'Take back'); toast(e?.message || 'Could not take it back. Try again.', { kind: 'error' }); return; }
        }
        await saveMine(mine);
        el.replaceWith(row(l, mine));
      });
      acts.append(c, back);
      el.append(acts);
      // What is left in the link, read once when the list opens.
      client.linkOpen(unb64u(l.seed)).then((left) => {
        if (!left) { l.status = 'claimed'; saveMine(mine); el.replaceWith(row(l, mine)); return; }
        if (l.shares > 1 && left.shares < l.shares && l.status !== 'some') { l.status = 'some'; saveMine(mine); st.textContent = `${left.shares} of ${l.shares} left`; }
      }).catch(() => {});
    }
    return el;
  }

  // ---------- open a link ----------
  const claimedKey = (seed) => 'hyde.claimedLink.' + b64u(seed).slice(0, 16);
  function claimSheet(link) {
    const body = h('div', { class: 'paylink' });
    let seed = link.seed;
    const s = sheet({ title: 'Money for you', body: [body] });
    function loading() { body.replaceChildren(h('p', { class: 'lnk__note lnk__wait', html: `${spinner()}<span>Opening the link.</span>` })); }
    function locked() {
      const code = textField({ id: 'lkIn', label: 'Passcode', placeholder: link.riddle ? 'The answer' : 'From the sender', value: '', onInput: () => {}, onEnter: () => go.click() });
      const go = btn('Open');
      go.classList.add('sheet__go');
      go.addEventListener('click', async () => {
        if (!code.input.value.trim()) return code.input.focus();
        busy(go, 'Opening');
        const out = await unlockSeed(link.secret, code.input.value);
        if (!out) { idle(go, 'Open'); code.box.classList.add('is-bad'); code.hint.textContent = 'Not the passcode'; code.input.select(); return; }
        seed = out; read();
      });
      body.replaceChildren(
        link.riddle ? h('p', { class: 'lnk__riddle' }, link.riddle) : h('p', { class: 'lnk__each' }, 'This link is locked. Enter the passcode the sender gave you.'),
        code.box, go);
      code.input.focus();
    }
    async function read() {
      loading();
      let left = null;
      try { left = await client.linkOpen(seed); }
      catch { body.replaceChildren(h('p', { class: 'lnk__note' }, 'Could not open the link. Check your connection and try again.')); return; }
      let done = false;
      try { done = !!localStorage.getItem(claimedKey(seed)); } catch {}
      if (!left) { body.replaceChildren(h('p', { class: 'lnk__big' }, 'Empty'), h('p', { class: 'lnk__each' }, 'Someone claimed this link already, or the sender took it back.')); return; }
      if (done && left.shares > 0) { body.replaceChildren(h('p', { class: 'lnk__big' }, 'Claimed'), h('p', { class: 'lnk__each' }, `You took your share. ${left.shares} left for the others.`)); return; }
      offer(left);
    }
    function offer(left) {
      const t = T[left.token];
      const me = btn(connected() ? 'Claim to my private balance' : 'Connect and claim');
      me.classList.add('sheet__go');
      const to = textField({ id: 'lkTo', label: 'To', placeholder: 'Wallet address, 0x…', value: '', onInput: (v) => { toBtn.disabled = !/^0x[0-9a-fA-F]{40}$/.test(v); }, onEnter: () => toBtn.click() });
      const toBtn = btn('Claim to this wallet', 'btn btn--ghost btn--big');
      toBtn.disabled = true;
      const claim = async (dest, b, label) => {
        busy(b, 'Claiming');
        try {
          const r = await client.linkClaim(seed, { to: dest });
          try { localStorage.setItem(claimedKey(seed), '1'); } catch {}
          pending = null;
          body.replaceChildren(h('p', { class: 'lnk__big' }, `${tokenAmt(r.amount, T[r.token] ?? t)} ${r.symbol}`),
            h('p', { class: 'lnk__each' }, dest === 'me' ? 'Claimed. It is in your private balance.' : 'Claimed. It is on its way to that wallet.'));
          x.onClaimed?.();
        } catch (e) { idle(b, label); toast(e?.message || 'Could not claim. Try again.', { kind: 'error' }); }
      };
      me.addEventListener('click', async () => {
        if (!connected()) { waiting = true; s.close(false); await openConnect(me); return; }
        claim('me', me, 'Claim to my private balance');
      });
      toBtn.addEventListener('click', () => { if (!toBtn.disabled) claim(to.input.value.trim(), toBtn, 'Claim to this wallet'); });
      body.replaceChildren(
        h('p', { class: 'lnk__big' }, `${tokenAmt(left.share, t)} ${left.symbol}`),
        h('p', { class: 'lnk__each' }, left.shares > 1 ? `One share of ${left.shares} left. First come, first served.` : 'Someone sent you this privately. Claim it before anyone else who has the link.'),
        me,
        h('p', { class: 'lnk__note' }, 'You pay nothing to claim. To a wallet, a small fee comes out of the amount.'),
        h('p', { class: 'lnk__each lnk__or' }, 'Or claim straight to a wallet'),
        to.box, toBtn);
    }
    if (link.locked) locked(); else read();
    return s;
  }

  // The link in the address bar opens the claim sheet once, then leaves the bar.
  let pending = null, waiting = false;
  function fromHash(hash = location.hash) {
    if (!on('claimLinks')) return false;
    const link = parseClaim(typeof hash === 'string' ? hash : location.hash);
    if (!link) return false;
    if (location.hash.startsWith('#claim=')) history.replaceState(null, '', location.pathname + location.search);
    pending = link;
    claimSheet(link);
    return true;
  }
  addEventListener('hashchange', fromHash);

  return {
    fromHash,
    // After a wallet connects from the claim sheet, the same link opens again.
    afterConnect() { if (waiting && pending && on('claimLinks')) { waiting = false; claimSheet(pending); } },
    // The two entries of the Send panel.
    buttons() {
      if (!on('claimLinks')) return null;
      const a = h('button', { type: 'button', class: 'link link--uv' }, 'Send money as a link');
      a.addEventListener('click', (e) => createSheet(e.currentTarget));
      const b = h('button', { type: 'button', class: 'link' }, 'Your links');
      b.addEventListener('click', (e) => mineSheet(e.currentTarget));
      return h('div', { class: 'panel__more lnk__more' }, a, b);
    },
  };
}
