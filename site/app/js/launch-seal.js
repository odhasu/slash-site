// Sealed launch bids: the price ladder, the deposit sizes, the commitment and the timelock seal.
// Pure helpers shared by hyde-client.js and hyde-client.real.js. The heavy parts (timelock, keccak) load on first use.
//
// A bid is (level, qty, salt). price(level) = minPrice + level * tickSize, in wei of HYPE per whole token (1e18 base units).
// qty is in token base units (18 decimals), so cost = price * qty / 1e18, rounded up.
// The deposit is the cost rounded UP to a standard size (1, 2 or 5 x 10^n wei): every bidder of one size looks the same.
// commitment = keccak256(abi.encode(uint256 id, address bidder, uint8 level, uint128 qty, bytes32 salt))
// sealed     = utf8 bytes of the armored timelock text of the plaintext "0x" + abi.encode(uint8 level, uint128 qty, bytes32 salt),
//              opened by the round of the launch (drandRound), a little after bidding ends.

export const LEVELS = 256;
// quicknet: one round every 3 s from genesis. Chain info is fixed, so sealing needs no network.
export const QUICKNET = {
  public_key: '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  period: 3,
  genesis_time: 1692803367,
  hash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  groupHash: 'f477d5c89f21a17c863a7f937c6a6d15859414d2be09cd448d4279af331c5d3e',
  schemeID: 'bls-unchained-g1-rfc9380',
  metadata: { beaconID: 'quicknet' },
};
const BEACON_URLS = ['https://api.drand.sh/', 'https://drand.cloudflare.com/'].map((u) => u + QUICKNET.hash);
const E18 = 10n ** 18n;

// ---------- ladder and sizes ----------
export const priceAt = (minPrice, tick, level) => BigInt(minPrice) + BigInt(level) * BigInt(tick);
export const costOf = (price, qty) => (BigInt(price) * BigInt(qty) + E18 - 1n) / E18;
// The smallest standard size (1, 2 or 5 x 10^n wei) at or above amount.
export function bucketFor(amount) {
  const a = BigInt(amount);
  if (a <= 1n) return 1n;
  for (let p = 1n; ; p *= 10n) for (const m of [1n, 2n, 5n]) if (m * p >= a) return m * p;
}
// The first round whose time is at or after bidEnd (unix seconds), and the time of a round (unix seconds).
export const roundFor = (bidEndSec) => Math.ceil((Number(bidEndSec) - QUICKNET.genesis_time) / QUICKNET.period) + 1;
export const roundTime = (round) => QUICKNET.genesis_time + (Number(round) - 1) * QUICKNET.period;

// The limits the chain checks on a new launch (p as sent to createLaunch, bidEnd and vestingSeconds in seconds).
// Returns one plain sentence for the first broken limit, or null.
export const LIMITS = { creatorMaxBps: 2000, vestMinDays: 30, penaltyMinBps: 2000, penaltyMaxBps: 5000, lpMaxBps: 10000, roundWindowSec: 3600 };
export function checkLaunch(p, nowSec = Math.floor(Date.now() / 1000)) {
  if (!String(p.name ?? '').trim()) return 'Enter a name.';
  if (!String(p.symbol ?? '').trim()) return 'Enter a symbol.';
  if (!(BigInt(p.totalSupply ?? 0) > 0n)) return 'Enter the total supply.';
  if (!(p.creatorBps >= 0 && p.creatorBps <= LIMITS.creatorMaxBps)) return 'Your share is 20% at most.';
  if (!(p.vestingSeconds >= LIMITS.vestMinDays * 86400)) return 'Your share unlocks over 30 days or more.';
  if (!(p.lpBps >= 0 && p.lpBps <= LIMITS.lpMaxBps)) return 'The pool share is between 0% and 100%.';
  if (!(p.penaltyBps >= LIMITS.penaltyMinBps && p.penaltyBps <= LIMITS.penaltyMaxBps)) return 'The penalty for unopened bids is between 20% and 50%.';
  if (!(BigInt(p.minPrice ?? 0) > 0n)) return 'Enter the lowest price.';
  if (!(BigInt(p.tickSize ?? 0) > 0n)) return 'Enter the price step.';
  if (!(Number(p.bidEnd) > nowSec)) return 'Bidding must end in the future.';
  const t = roundTime(p.drandRound);
  if (!(t >= Number(p.bidEnd) && t <= Number(p.bidEnd) + LIMITS.roundWindowSec)) return 'Pick the end time again.';
  return null;
}

// ---------- 18-decimal amounts as exact strings ----------
export function toWei(text) {
  const m = /^\s*(\d*)(?:\.(\d*))?\s*$/.exec(String(text ?? ''));
  if (!m || (!m[1] && !m[2])) return 0n;
  return BigInt(m[1] || '0') * E18 + BigInt(((m[2] || '') + '0'.repeat(18)).slice(0, 18));
}
export const fromWei = (v) => Number(BigInt(v)) / 1e18;

// ---------- encoding ----------
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const hex32 = (h) => { const s = String(h).replace(/^0x/, '').toLowerCase(); if (!/^[0-9a-f]{64}$/.test(s)) throw new Error('bad salt'); return s; };
const toBytes = (h) => Uint8Array.from(String(h).replace(/^0x/, '').match(/../g) ?? [], (b) => parseInt(b, 16));
const toHex = (b) => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const newSalt = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
export const encodePlain = (level, qty, salt) => '0x' + word(level) + word(qty) + hex32(salt);
export function decodePlain(h) {
  const s = String(h).replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{192}$/.test(s)) return null;
  const level = BigInt('0x' + s.slice(0, 64)), qty = BigInt('0x' + s.slice(64, 128));
  if (level >= BigInt(LEVELS) || qty >= 1n << 128n) return null;
  return { level: Number(level), qty, salt: '0x' + s.slice(128) };
}
let deps = null;
const keccak = async (h) => toHex((await (deps ??= import('./vendor/hl-deps.js'))).keccak_256(toBytes(h)));
export const commitmentOf = (id, bidder, level, qty, salt) => keccak('0x' + word(id) + word(bidder) + word(level) + word(qty) + hex32(salt));

// ---------- timelock ----------
let tl = null;
const lib = () => (tl ??= import('./vendor/tlock.js'));
const beacons = new Map();
const chainClient = {
  options: { disableBeaconVerification: false, noCache: false },
  chain: () => ({ baseUrl: BEACON_URLS[0], info: async () => QUICKNET }),
  info: async () => QUICKNET,
  async get(round) {
    if (beacons.has(round)) return beacons.get(round);
    let last = null;
    for (const u of BEACON_URLS) {
      try { const r = await fetch(`${u}/public/${round}`); if (r.ok) { const b = await r.json(); beacons.set(round, b); return b; } last = new Error('beacon ' + r.status); }
      catch (e) { last = e; }
    }
    throw last ?? new Error('beacon');
  },
  latest() { return this.get(Math.floor((Date.now() / 1000 - QUICKNET.genesis_time) / QUICKNET.period) + 1); },
};
// Seals the plaintext of a bid to `round`: the bytes to send as sealedBid (0x hex).
export async function seal(round, plainHex) {
  const { timelockEncrypt, Buffer } = await lib();
  const armored = await timelockEncrypt(Number(round), Buffer.from(String(plainHex), 'utf8'), chainClient);
  return toHex(new TextEncoder().encode(armored));
}
// Opens sealedBid bytes once its round has come: { level, qty, salt } or null when it does not read as a bid.
export async function unseal(sealedHex) {
  const { timelockDecrypt, Buffer } = await lib();
  const armored = new TextDecoder().decode(toBytes(sealedHex));
  const out = Buffer.from(await timelockDecrypt(armored, chainClient));
  const text = out.toString('utf8').trim();
  return decodePlain(/^0x[0-9a-fA-F]+$/.test(text) ? text : '0x' + out.toString('hex'));
}
