/* Cache folder, shared with inferrd.
   The same folder inferrd. uses (an external drive, say) holds copies of
   what Where? downloads, in inferrd.'s own format, so each app reads what
   the other kept: one file per request, 'IFC1', a 4-byte length, a JSON
   header ({ k: request key, t: saved at, s: status, h: headers }), then the
   body; named by the SHA-256 of the key, under <rule>/<first 2 hex>/.
   Keys match inferrd.'s: map tiles 'GET <url less api=>' under tiles/,
   other requests '<METHOD> <url less ;key=>'. Needs Chrome or Edge (File
   System Access); without a folder, nothing changes.
   The browser keeps folder access per site, so the folder is chosen once
   here as well as in inferrd. */
'use strict';
const CACHE = { dir: null, pending: null, state: 'off', hits: 0, hitBytes: 0, saved: 0, savedBytes: 0, stale: 0, errors: 0 };
const CACHE_TILE_DAYS = 365;

function cacheIdb(mode, fn) {
  return new Promise((resolve, reject) => {
    const o = indexedDB.open('where-cache', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('kv');
    o.onerror = () => reject(o.error);
    o.onsuccess = () => {
      const tx = o.result.transaction('kv', mode), r = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(r && r.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
const cacheKeep = (h) => cacheIdb('readwrite', (st) => h ? st.put(h, 'dir') : st.delete('dir'));
const cacheKept = () => cacheIdb('readonly', (st) => st.get('dir')).catch(() => null);
async function cacheHash(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
async function cachePath(ruleId, key, create) {
  const h = await cacheHash(key);
  const sub = await (await CACHE.dir.getDirectoryHandle(ruleId, { create })).getDirectoryHandle(h.slice(0, 2), { create });
  return { sub, name: h.slice(2) + '.bin' };
}
async function cacheRead(ruleId, key) {
  if (!CACHE.dir) return null;
  try {
    const { sub, name } = await cachePath(ruleId, key, false);
    const buf = await (await (await sub.getFileHandle(name)).getFile()).arrayBuffer();
    const dv = new DataView(buf);
    if (buf.byteLength < 8 || dv.getUint32(0) !== 0x49464331) return null;
    const n = dv.getUint32(4), meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
    if (meta.k !== key) return null;
    return { meta, body: buf.slice(8 + n) };
  } catch (e) { if (e.name !== 'NotFoundError') cacheTrouble(e); return null; }
}
async function cacheWrite(ruleId, key, meta, body) {
  if (!CACHE.dir) return;
  try {
    const head = new TextEncoder().encode(JSON.stringify(Object.assign({ k: key, t: Date.now() }, meta)));
    const pre = new DataView(new ArrayBuffer(8)); pre.setUint32(0, 0x49464331); pre.setUint32(4, head.length);
    const { sub, name } = await cachePath(ruleId, key, true);
    const w = await (await sub.getFileHandle(name, { create: true })).createWritable();
    await w.write(new Blob([pre.buffer, head, body])); await w.close();
    CACHE.saved++; CACHE.savedBytes += body.byteLength; cacheShow();
  } catch (e) { cacheTrouble(e); }
}
const cacheFresh = (meta, days) => !days || Date.now() - meta.t < days * 864e5;
function cacheTrouble(e) {
  CACHE.errors++;
  if (/NotFound|NotAllowed|Security|InvalidState/.test(e.name)) {
    console.warn('[where cache] folder unavailable:', e.name, e.message);
    CACHE.pending = CACHE.dir; CACHE.dir = null; CACHE.state = e.name === 'NotAllowedError' ? 'allow' : 'missing'; cacheShow();
  } else console.warn('[where cache]', e);
}

// The key inferrd. gives a map tile, or null for a URL that isn't a basemap tile.
function tileKey(url) {
  if (url.startsWith('https://server.arcgisonline.com/')) return 'GET ' + url;
  if (url.startsWith('https://basemaps.linz.govt.nz/')) return 'GET ' + url.replace(/([?&])api=[^&]*&?/, '$1').replace(/[?&]$/, '');
  return null;
}
// A map tile as { blob } from the folder or the network; null if it can't be had.
async function cachedTile(url) {
  const key = CACHE.dir && tileKey(url);
  const hit = key ? await cacheRead('tiles', key) : null;
  const asBlob = (h) => new Blob([h.body], { type: (h.meta.h && h.meta.h['content-type']) || 'image/png' });
  if (hit && cacheFresh(hit.meta, CACHE_TILE_DAYS)) { CACHE.hits++; CACHE.hitBytes += hit.body.byteLength; cacheShow(); return asBlob(hit); }
  let res;
  try { res = await fetch(url); } catch (e) { if (hit) { CACHE.stale++; cacheShow(); return asBlob(hit); } throw e; }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const ct = res.headers.get('content-type') || '', buf = await res.arrayBuffer();
  if (key && /^image\//i.test(ct)) cacheWrite('tiles', key, { s: 200, h: { 'content-type': ct } }, buf);
  return new Blob([buf], { type: ct });
}
// A GET answered from the folder when fresh enough, as text. Keys in the URL
// path (;key=…) are left out of the cache key, as inferrd. does.
async function cachedText(url, ruleId, days, keep) {
  const key = 'GET ' + url.replace(/;key=[^/]*/, '');
  const hit = CACHE.dir ? await cacheRead(ruleId, key) : null;
  const dec = (h) => new TextDecoder().decode(h.body);
  if (hit && cacheFresh(hit.meta, days)) { CACHE.hits++; CACHE.hitBytes += hit.body.byteLength; cacheShow(); return dec(hit); }
  let res;
  try { res = await fetch(url); } catch (e) { if (hit) { CACHE.stale++; cacheShow(); return dec(hit); } throw e; }
  const buf = await res.arrayBuffer(), text = new TextDecoder().decode(buf);
  if (CACHE.dir && res.status === 200 && (!keep || keep(text))) cacheWrite(ruleId, key, { s: 200, h: { 'content-type': res.headers.get('content-type') || '' } }, buf);
  return text;
}

// Leaflet loads tiles as <img>, which fetch() never sees: hand it the
// folder's copy (or a fresh one, kept) as a blob URL.
if (window.L && L.TileLayer) {
  const tileCreate = L.TileLayer.prototype.createTile;
  L.TileLayer.prototype.createTile = function (coords, done) {
    if (!CACHE.dir) return tileCreate.call(this, coords, done);
    const url = this.getTileUrl(coords);
    if (!tileKey(url)) return tileCreate.call(this, coords, done);
    const tile = document.createElement('img');
    L.DomEvent.on(tile, 'load', L.Util.bind(this._tileOnLoad, this, done, tile));
    L.DomEvent.on(tile, 'error', L.Util.bind(this._tileOnError, this, done, tile));
    tile.alt = ''; tile.setAttribute('role', 'presentation');
    cachedTile(url).then((b) => {
      if (!b) { tile.src = url; return; }
      const src = URL.createObjectURL(b), free = () => URL.revokeObjectURL(src);
      tile.addEventListener('load', free, { once: true }); tile.addEventListener('error', free, { once: true });
      tile.src = src;
    }).catch(() => { tile.src = url; });
    return tile;
  };
}

/* Folder set-up: a kept folder needs the browser's leave again each visit. */
async function cacheUse(h) {
  try { for await (const _ of h.keys()) break; }
  catch (e) { CACHE.pending = h; CACHE.dir = null; CACHE.state = 'missing'; return cacheShow(); }
  CACHE.dir = h; CACHE.pending = null; CACHE.state = 'on'; cacheShow();
}
async function cacheStart() {
  if (!window.showDirectoryPicker) { document.getElementById('cacheSec').hidden = true; return; }
  const h = await cacheKept();
  if (!h) return cacheShow();
  const p = await h.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
  if (p === 'granted') return cacheUse(h);
  CACHE.pending = h; CACHE.state = 'allow'; cacheShow();
}
const cacheMb = (b) => b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(b >= 1e7 ? 0 : 1) + ' MB';
const escCache = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function cacheShowNow() {
  const $c = (id) => document.getElementById(id);
  if (!$c('cacheState')) return;
  const name = (CACHE.dir || CACHE.pending || {}).name;
  $c('cacheState').innerHTML = {
    off: 'Off: downloads aren\'t kept.',
    on: 'On: <strong>' + escCache(name) + '</strong>.',
    allow: 'The browser needs your leave to use <strong>' + escCache(name) + '</strong> again.',
    missing: '<strong>' + escCache(name) + '</strong> can\'t be found. Plug the drive in, then press Try again.'
  }[CACHE.state];
  $c('cacheChooseBtn').textContent = CACHE.state === 'off' ? 'Choose folder…' : 'Another folder…';
  $c('cacheAllowBtn').hidden = CACHE.state !== 'allow';
  $c('cacheRetryBtn').hidden = CACHE.state !== 'missing';
  $c('cacheForgetBtn').hidden = CACHE.state === 'off';
  $c('cacheSession').textContent = CACHE.hits + CACHE.saved + CACHE.stale
    ? `This visit: ${CACHE.hits} read from the folder (${cacheMb(CACHE.hitBytes)} not downloaded), ${CACHE.saved} downloaded and kept (${cacheMb(CACHE.savedBytes)})` + (CACHE.stale ? `, ${CACHE.stale} old copies used while offline` : '') + '.'
    : '';
}
// counts change on every tile: redraw the text at most a few times a second
let cacheShowT = 0;
function cacheShow() { if (!cacheShowT) cacheShowT = setTimeout(() => { cacheShowT = 0; cacheShowNow(); }, 250); }
document.getElementById('cacheChooseBtn').addEventListener('click', async () => {
  try {
    const h = await window.showDirectoryPicker({ id: 'inferrd-cache', mode: 'readwrite', startIn: 'desktop' });
    await cacheKeep(h); await cacheUse(h);
  } catch (e) { if (e.name !== 'AbortError') alert('Couldn\'t use that folder: ' + e.message); }
});
document.getElementById('cacheAllowBtn').addEventListener('click', async () => {
  const h = CACHE.pending;
  if (h && (await h.requestPermission({ mode: 'readwrite' })) === 'granted') cacheUse(h);
});
document.getElementById('cacheRetryBtn').addEventListener('click', async () => {
  const h = CACHE.pending; if (!h) return;
  const p = await h.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
  if (p === 'granted' || (await h.requestPermission({ mode: 'readwrite' }).catch(() => 'denied')) === 'granted') cacheUse(h);
});
document.getElementById('cacheForgetBtn').addEventListener('click', async () => {
  await cacheKeep(null); CACHE.dir = null; CACHE.pending = null; CACHE.state = 'off'; cacheShowNow();
});
cacheStart();
