// Installable app: manifest, offline copy of the shell (sw.js), the install button where the browser offers it,
// and a calm notice while the device is offline. All behind the "install" release flag.
import { featureOn } from './features.js';

const ICON = {
  off: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l11 11M5.2 8.2a4 4 0 0 1 2.2-1.1M10.6 7.6a4 4 0 0 1 .9.6M2.6 5.8a7.5 7.5 0 0 1 2-1.3M8.6 3.6a7.5 7.5 0 0 1 4.8 2.2M8 11.5h0"/></svg>',
  get: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v7M5 6.8 8 9.8l3-3"/><path d="M3 11v1.5c0 .6.4 1 1 1h8c.6 0 1-.4 1-1V11"/></svg>',
};

function start() {
  const framed = (() => { try { return window.top !== window; } catch { return true; } })();
  const link = document.createElement('link');
  link.rel = 'manifest'; link.href = new URL('../manifest.webmanifest', import.meta.url).href;
  document.head.append(link);
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register(new URL('../sw.js', import.meta.url).href).catch(() => {});

  // offline: one quiet notice; a page that opened offline loads again once the connection is back
  const note = document.createElement('div');
  note.className = 'offline'; note.setAttribute('role', 'status'); note.hidden = true;
  note.innerHTML = `${ICON.off}<span><b>You are offline</b><span class="offline__s">Balances and prices come back when you reconnect.</span></span>`;
  document.body.append(note);
  const openedOffline = !navigator.onLine;
  const sync = () => { note.hidden = navigator.onLine; };
  addEventListener('offline', sync);
  addEventListener('online', () => { sync(); if (openedOffline) location.reload(); });
  sync();

  // install: only where the browser offers it, never inside the landing frame or once installed
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (framed || standalone) return;
  let offer = null;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'btn btn--ghost btn--sm install'; btn.id = 'install'; btn.hidden = true;
  btn.setAttribute('aria-label', 'Install Slash');
  btn.innerHTML = `${ICON.get}<span class="install__t">Install</span>`;
  const bar = document.querySelector('.bar__r');
  bar?.insertBefore(btn, bar.querySelector('.anchor'));
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; btn.hidden = false; });
  addEventListener('appinstalled', () => { offer = null; btn.hidden = true; });
  btn.addEventListener('click', async () => {
    if (!offer) return;
    const o = offer; offer = null; btn.hidden = true;
    try { await o.prompt(); await o.userChoice; } catch {}
  });
}

if (featureOn('install')) start();
