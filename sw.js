'use strict';
/* Keeps the app's own files on the phone or computer, so that it opens at once and does not wait for the internet.
   Only the files of this website are kept, never business data: that always comes fresh from the database.
   Each time the app opens, the newest version is fetched in the background; it is used from the next opening or after REFRESH. */
const BOX = 'apex-files-1', HOME = new URL('./', location).href, MORE = ['vendor/inter.woff2', 'vendor/excel.svg', 'vendor/pdf.svg', 'vendor/print.svg'];
const version = url => new URL(url).searchParams.get('v');
const files = html => [...html.matchAll(/(?:src|href)="([\w./-]+\.(?:js|css|svg)(?:\?v=\w+)?)"/g)].map(m => new URL(m[1], HOME).href);

/* a file is kept only when it is whole and is the version that the page asked for */
async function whole(url, r) {
  if (!r.ok || r.redirected) return false; const v = version(url); if (!v) return true;
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await r.clone().arrayBuffer()));
  return [...d].map(x => x.toString(16).padStart(2, '0')).join('').startsWith(v);
}

/* fetches a newer version completely before the page may use it; true when there was one */
let busy = null;
const refresh = () => busy ??= newest().finally(() => { busy = null; });
async function newest() {
  const box = await caches.open(BOX), r = await fetch(HOME, { cache: 'no-store' }), html = await r.clone().text();
  if (!r.ok || r.redirected || !html.includes('id="fLogin"')) throw new Error('This is not the app.'); /* for example the sign-in page of a hotel Wi-Fi */
  const old = await box.match(HOME), before = old ? await old.text() : ''; if (before === html) return false;
  const kept = (await box.keys()).map(k => k.url), need = new Set([...files(html), ...MORE.map(f => new URL(f, HOME).href), ...kept.filter(u => u !== HOME && !version(u))]);
  await Promise.all([...need].map(async u => {
    if (version(u) && kept.includes(u)) return; const f = await fetch(u, { cache: version(u) ? 'default' : 'no-cache' });
    if (!await whole(u, f)) throw new Error('Not complete: ' + u); await box.put(u, f);
  }));
  await box.put(HOME, r);
  const used = new Set([HOME, ...need, ...files(before)]); await Promise.all(kept.filter(u => !used.has(u)).map(u => box.delete(u)));
  return !!before;
}

async function page(q, later) {
  const box = await caches.open(BOX), have = await box.match(HOME);
  if (have && q.cache !== 'reload' && q.cache !== 'no-cache') { later(refresh().then(async is => { if (is) (await clients.matchAll({ includeUncontrolled: true })).forEach(c => c.postMessage('newer')); }).catch(() => {})); return have; }
  /* F5 asks for the newest version; without internet the kept one opens */
  try { await (have ? Promise.race([refresh(), new Promise((_, no) => setTimeout(no, 6000))]) : refresh()); } catch {}
  return await box.match(HOME) || fetch(q);
}
async function file(q) {
  const box = await caches.open(BOX), have = await box.match(q.url, { ignoreVary: true }); if (have) return have;
  const r = await fetch(q); if (/\.(js|css|svg|woff2)$/.test(new URL(q.url).pathname) && await whole(q.url, r)) await box.put(q.url, r.clone()); return r;
}

addEventListener('install', e => { skipWaiting(); e.waitUntil(refresh().catch(() => {})); });
addEventListener('fetch', e => {
  const q = e.request, u = new URL(q.url); if (q.method !== 'GET' || !u.href.startsWith(HOME) || u.searchParams.has('t') || u.pathname.includes('/android/')) return;
  if (q.mode !== 'navigate') return e.respondWith(file(q));
  const name = u.pathname.slice(new URL(HOME).pathname.length); if (name && name !== 'index.html') return;
  let done; e.waitUntil(new Promise(ok => { done = ok; })); let work = Promise.resolve(); e.respondWith(page(q, w => { work = w; }).finally(() => work.then(done, done)));
});
addEventListener('message', e => { if (e.data === 'refresh') e.waitUntil(refresh().catch(() => {}).then(() => e.ports[0]?.postMessage('done'))); });
