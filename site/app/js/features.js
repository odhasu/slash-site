// Release flags of the app and the terminal. The one map lives in /launch.js (HYDE_FEATURES), loaded before
// the app. A feature shows once its time (ISO, UTC) has passed; ?demo shows them all.
// To release one: node scripts/release.mjs <name>, then deploy.
export const FEATURES = globalThis.HYDE_FEATURES || {};

const demo = () => { try { return /[?&]demo(=|&|$)/.test(globalThis.location?.search || ''); } catch { return false; } };

export function featureOn(name, now = Date.now()) {
  if (demo()) return true;
  const at = Date.parse(FEATURES[name] || '');
  return Number.isFinite(at) && now >= at;
}
export const isOn = (name) => featureOn(name);
export const anyOn = () => Object.keys(FEATURES).some(isOn);
// Calls fn once each time a feature turns on while the page is open.
export function onRelease(fn) {
  let was = Object.keys(FEATURES).filter(isOn).join();
  setInterval(() => { const now = Object.keys(FEATURES).filter(isOn).join(); if (now !== was) { was = now; fn(); } }, 30e3);
}
