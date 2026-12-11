/* Where? — farm maps for printing.
   Left: page, inputs, paddock lines, title box, export, save. Right (on the
   map): layers. Everything is kept in this browser (localStorage) as you go;
   keys are kept apart from the project and never written to a project file. */
'use strict';
const VERSION = '0.1.4';
document.getElementById('ver').textContent = 'v' + VERSION;

const $ = (id) => document.getElementById(id);
const STORE = 'where-project', KEY_BM = 'where-linz-basemaps-key', KEY_LDS = 'where-lds-key';
const PAPER_MM = { A5: [148, 210], A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841] };
// Largest page image to build: Chrome/Edge allow 32767 a side and ~268 Mpx;
// stay well inside so the JPEG encode doesn't run out of memory. Full detail
// stops at 600 dpi: no printer shows more.
// a PNG is one canvas, so it stays within what browsers reliably give; a PDF is drawn in strips
const MAX_SIDE = 16384, MAX_AREA = { pdf: 180e6, png: 90e6 }, MAX_DPI = 600;
// Line colours come in ranges. Native birds is the default: toned down, but
// light or warm enough to read over pasture and bush with the dark edge
// every printed line gets.
const PALETTES = {
  birds: { name: 'Native birds', colours: [
    ['#f1ede2', 'Kererū breast'], ['#d9a93a', 'Hihi gold'], ['#c0703a', 'Kākā rust'], ['#a63c35', 'Kākāriki crown'],
    ['#8a5a7c', 'Kererū bronze'], ['#4f7cab', 'Takahē blue'], ['#3f8a86', 'Tūī sheen'], ['#8c9a46', 'Kea olive'], ['#23302f', 'Tūī black']] },
  whenua: { name: 'Whenua', colours: [
    ['#efe6d2', 'Cream'], ['#d8c7a0', 'Tussock'], ['#c8963e', 'Ochre'], ['#a65e3a', 'Clay'], ['#8c3b2f', 'Kōkōwai'],
    ['#9aae84', 'Sage'], ['#56703f', 'Moss'], ['#5a7186', 'River stone'], ['#3a3a38', 'Basalt']] },
  bright: { name: 'Bright', colours: [
    ['#ffffff', 'White'], ['#ffeb3b', 'Yellow'], ['#ff9800', 'Orange'], ['#e53935', 'Red'], ['#e040fb', 'Magenta'],
    ['#2979ff', 'Blue'], ['#00e5ff', 'Cyan'], ['#76ff03', 'Lime'], ['#000000', 'Black']] }
};
const INPUT_COLOURS = ['#c0703a', '#4f7cab', '#d9a93a', '#8a5a7c', '#3f8a86'];
const BOX_UNITS = 80, BOX_MIN_MM = 30;   // the title box is laid out 80 units wide, then scaled

/* ── Map ─────────────────────────────────────────────────────────────── */
const map = L.map('map', { zoomControl: true, maxZoom: 22, zoomSnap: 0.5 }).setView([-41, 173], 6);
for (const [name, z] of [['inputs', 410], ['parcels', 420], ['frame', 430], ['lines', 450], ['handles', 630]]) map.createPane(name).style.zIndex = z;
map.getPane('frame').style.pointerEvents = 'none';

const basemaps = {
  linz: L.tileLayer('https://basemaps.linz.govt.nz/v1/tiles/aerial/WebMercatorQuad/{z}/{x}/{y}.webp?api={k}', {
    k: () => localStorage.getItem(KEY_BM) || '', maxZoom: 22,
    attribution: '<a href="https://basemaps.linz.govt.nz/" target="_blank" rel="noopener">LINZ</a> CC BY 4.0' }),
  esri: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxNativeZoom: 19, maxZoom: 22, attribution: 'Esri, Maxar, Earthstar Geographics' })
};
const lineGroup = L.featureGroup().addTo(map);
const labelGroup = L.featureGroup().addTo(map);
let parcelLayer = null;
const inputs = [];   // { name, geojson, color, on, opacity, layer }

/* ── Project state ───────────────────────────────────────────────────── */
const DEFAULTS = () => ({
  title: '', subtitle: '', showDate: true, paper: 'A3', orient: 'p', customW: 400, customH: 300, margin: 8, detail: 'max',
  legend: {}, frame: null, frameAuto: true, box: { x: 0.03, y: 0.66, w: 0.38, on: true },
  basemap: localStorage.getItem(KEY_BM) ? 'linz' : 'esri', basemapOpacity: 1,
  parcels: { geojson: null, color: '#d9a93a', weight: 2, on: true, opacity: 1 },
  linesOn: true, labelsOn: true, frameOn: true
});
const P = DEFAULTS();
const style = { color: '#f1ede2', weight: 3, dash: '', opacity: 1 };
let paletteId = localStorage.getItem('where-palette') || 'birds';
const palette = () => (PALETTES[paletteId] || PALETTES.birds).colours;
let selected = null, selLabel = null, mode = '';

const dashArr = (dash, w) => dash === 'dash' ? `${w * 3},${w * 2}` : dash === 'dot' ? `1,${w * 2.2}` : null;
const lineKey = (l) => l.options.color + '|' + (l._dash || '');
function lineOpts(s) { return { color: s.color, weight: s.weight, dashArray: dashArr(s.dash, s.weight), lineCap: 'round', lineJoin: 'round', opacity: s.opacity ?? 1, pane: 'lines' }; }

/* ── Status ──────────────────────────────────────────────────────────── */
function status(id, msg, err) { const el = $(id); el.textContent = msg || ''; el.className = 'status-bar' + (msg ? ' on' : '') + (err ? ' err' : ''); }
function progress(frac, text) {
  $('progress').hidden = frac == null; if (frac == null) return;
  $('progBar').style.width = Math.round(frac * 100) + '%'; $('progText').textContent = text || '';
}

/* ── Page ────────────────────────────────────────────────────────────── */
function paperMM() {
  if (P.paper === 'custom') return [+P.customW || 400, +P.customH || 300];
  const [a, b] = PAPER_MM[P.paper]; return P.orient === 'l' ? [b, a] : [a, b];
}
function innerMM() { const [pw, ph] = paperMM(), m = +P.margin || 0; return [pw - 2 * m, ph - 2 * m]; }
const pageName = () => P.paper === 'custom' ? `${P.customW} × ${P.customH} mm` : `${P.paper} ${P.orient === 'l' ? 'landscape' : 'portrait'}`;
function syncPageControls() {
  $('paper').value = P.paper; $('orient').value = P.orient; $('margin').value = String(P.margin);
  $('customW').value = P.customW; $('customH').value = P.customH;
  $('customRow').hidden = P.paper !== 'custom'; $('orient').disabled = P.paper === 'custom';
}
$('paper').onchange = () => { P.paper = $('paper').value; syncPageControls(); refitFrame(); };
$('orient').onchange = () => { P.orient = $('orient').value; refitFrame(); };
$('margin').onchange = () => { P.margin = +$('margin').value; refitFrame(); };
for (const id of ['customW', 'customH']) $(id).onchange = () => {
  const v = Math.max(50, Math.min(2000, Math.round(+$(id).value || 0))); $(id).value = v;
  P[id] = v; refitFrame();
};

/* ── Basemap ─────────────────────────────────────────────────────────── */
function setBasemap(which) {
  if (which === 'linz' && !localStorage.getItem(KEY_BM)) {
    status('inStatus', 'Paste a LINZ Basemaps key under Keys to use the LINZ aerial photos. Showing Esri for now.', true);
    which = 'esri';
  }
  P.basemap = which;
  for (const [k, l] of Object.entries(basemaps)) { if (k === which) l.addTo(map); else map.removeLayer(l); }
  basemaps[which].setOpacity(P.basemapOpacity).bringToBack();
  nativeCache = null; updatePrintInfo(); renderLayers(); save();
}

/* ── Print area: always the page's shape, moved and resized on the map ── */
let frameRect = null, frameMask = null, frameHandles = [];
const z0 = (ll) => map.project(ll, 0), ll0 = (p) => map.unproject(p, 0);
function aspect() { const [w, h] = innerMM(); return w / h; }
// Grow a box to the page's shape around its centre (in Web Mercator, as it prints).
// inside: shrink to fit within the box instead (for fitting to the view).
function shapeTo(bounds, inside) {
  const A = aspect(), a = z0(bounds.getNorthWest()), b = z0(bounds.getSouthEast());
  let w = b.x - a.x, h = b.y - a.y; const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
  if ((w / h > A) !== !!inside) h = w / A; else w = h * A;
  return pxBounds(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2);
}
function pxBounds(x1, y1, x2, y2) { const nw = ll0([Math.min(x1, x2), Math.min(y1, y2)]), se = ll0([Math.max(x1, x2), Math.max(y1, y2)]); return L.latLngBounds(se.lat < nw.lat ? [se.lat, nw.lng] : [nw.lat, nw.lng], [nw.lat, se.lng]); }
function setFrame(bounds, auto = false, inside = false) {
  const b = shapeTo(bounds, inside);
  P.frame = [[b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]]; P.frameAuto = auto;
  drawFrame(); nativeCache = null; updatePrintInfo(); renderLayers(); save();
}
function refitFrame() { if (P.frame) setFrame(L.latLngBounds(P.frame), P.frameAuto); }
function maskRings(b) {
  return [[[-85, -180], [85, -180], [85, 360], [-85, 360]],
    [[b.getNorth(), b.getWest()], [b.getNorth(), b.getEast()], [b.getSouth(), b.getEast()], [b.getSouth(), b.getWest()]]];
}
function drawFrame() {
  for (const l of [frameRect, frameMask, ...frameHandles]) if (l) map.removeLayer(l);
  frameRect = frameMask = null; frameHandles = [];
  if (!P.frame) { placeBox(); return; }
  const b = L.latLngBounds(P.frame);
  frameMask = L.polygon(maskRings(b), { pane: 'frame', interactive: false, stroke: false, fillColor: '#000', fillOpacity: 0.32, pmIgnore: true, snapIgnore: true });
  frameRect = L.rectangle(b, { pane: 'frame', interactive: false, color: '#fff', weight: 2, dashArray: '8,6', fill: false, pmIgnore: true, snapIgnore: true });
  if (P.frameOn) {
    frameMask.addTo(map); frameRect.addTo(map);
    const corners = [b.getNorthWest(), b.getNorthEast(), b.getSouthEast(), b.getSouthWest()];
    corners.forEach((c, i) => {
      const h = L.marker(c, { pane: 'handles', draggable: true, pmIgnore: true, snapIgnore: true, keyboard: false,
        icon: L.divIcon({ className: 'fh ' + (i % 2 ? 'nesw' : 'nwse'), iconSize: [12, 12] }) });
      h.on('drag', (e) => resizeFrom(corners[(i + 2) % 4], e.target.getLatLng()));
      h.on('dragend', commitFrame);
      frameHandles.push(h.addTo(map));
    });
    const mv = L.marker(L.latLng(b.getNorth(), b.getCenter().lng), { pane: 'handles', draggable: true, pmIgnore: true, snapIgnore: true, keyboard: false,
      icon: L.divIcon({ className: 'fh mv', iconSize: null, html: '✥ print area' }) });
    let start = null;
    mv.on('dragstart', () => { start = { p: z0(mv.getLatLng()), a: z0(b.getNorthWest()), c: z0(b.getSouthEast()) }; });
    mv.on('drag', () => { const d = z0(mv.getLatLng()).subtract(start.p); liveFrame(pxBounds(start.a.x + d.x, start.a.y + d.y, start.c.x + d.x, start.c.y + d.y)); });
    mv.on('dragend', commitFrame);
    frameHandles.push(mv.addTo(map));
  }
  placeBox();
}
let live = null;
function liveFrame(b) { live = b; frameRect.setBounds(b); frameMask.setLatLngs(maskRings(b)); placeBox(b); }
function resizeFrom(fixed, moving) {
  const A = aspect(), F = z0(fixed), D = z0(moving);
  let w = Math.abs(D.x - F.x), h = Math.abs(D.y - F.y);
  if (w / h > A) h = w / A; else w = h * A;
  if (w < 1e-7) return;
  liveFrame(pxBounds(F.x, F.y, F.x + Math.sign(D.x - F.x || 1) * w, F.y + Math.sign(D.y - F.y || 1) * h));
}
function commitFrame() {
  if (!live) return;
  P.frame = [[live.getSouth(), live.getWest()], [live.getNorth(), live.getEast()]]; P.frameAuto = false; live = null;
  drawFrame(); nativeCache = null; updatePrintInfo(); save();
}
$('frameView').onclick = () => setFrame(map.getBounds().pad(-0.1), false, true);
$('frameFit').onclick = () => {
  const b = boundaryBounds();
  if (!b) { status('inStatus', 'Add a boundary file first, or use Fit to the view.', true); return; }
  setFrame(b.pad(0.03)); map.fitBounds(frameRect.getBounds(), { padding: [30, 30] });
};
function boundaryBounds() {
  const b = L.latLngBounds([]);
  for (const i of inputs) if (i.on) b.extend(i.layer.getBounds());
  if (!b.isValid() && parcelLayer) b.extend(parcelLayer.getBounds());
  return b.isValid() ? b : null;
}

/* ── Title box ───────────────────────────────────────────────────────── */
// One drawing routine for the screen and the print: laid out BOX_UNITS
// wide, u px to a unit. Returns its height in units.
function drawBlock(ctx, u, ox, oy, ctxInfo, draw) {
  const { groundW, scale, credits } = ctxInfo;
  const pad = 4, inner = BOX_UNITS - pad * 2, arrowW = 11;
  const font = (wt, sz) => `${wt} ${sz * u}px 'Inter Tight', sans-serif`;
  const X = (x) => ox + x * u, Y = (y) => oy + y * u;
  let y = pad;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.setLineDash([]);
  // north arrow, top right
  if (draw) {
    const cx = BOX_UNITS - pad - arrowW / 2, top = pad;
    ctx.beginPath(); ctx.moveTo(X(cx), Y(top + 3)); ctx.lineTo(X(cx + 3), Y(top + 11)); ctx.lineTo(X(cx), Y(top + 9)); ctx.closePath(); ctx.fillStyle = '#000'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(X(cx), Y(top + 3)); ctx.lineTo(X(cx - 3), Y(top + 11)); ctx.lineTo(X(cx), Y(top + 9)); ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.strokeStyle = '#000'; ctx.lineWidth = 0.25 * u; ctx.stroke();
    ctx.fillStyle = '#000'; ctx.font = font(700, 3); ctx.textAlign = 'center'; ctx.fillText('N', X(cx), Y(top + 2.4)); ctx.textAlign = 'left';
  }
  const textW = inner - arrowW - 2;
  const title = P.title.trim(), sub = P.subtitle.trim();
  if (title) {
    let sz = 7; ctx.font = font(700, sz);
    while (sz > 3.5 && ctx.measureText(title).width > textW * u) { sz -= 0.25; ctx.font = font(700, sz); }
    y += sz; if (draw) { ctx.fillStyle = '#000'; ctx.fillText(title, X(pad), Y(y)); }
    y += 1.2;
  }
  if (sub) {
    ctx.font = font(400, 3.4); y += 3.6;
    if (draw) { ctx.fillStyle = '#333'; ctx.fillText(fit(ctx, sub, textW * u), X(pad), Y(y)); }
    y += 1;
  }
  y = Math.max(y, pad + 12);
  // legend
  const rows = lineGroups().filter((g) => (P.legend[g.key] || '').trim()).map((g) => ({ g, text: P.legend[g.key].trim() }));
  if (parcelLayer && P.parcels.on) rows.push({ g: { color: P.parcels.color, dash: '', weight: P.parcels.weight, opacity: P.parcels.opacity }, text: 'Property boundaries' });
  ctx.font = font(400, 3.2);
  for (const r of rows) {
    y += 4.8;
    if (draw) {
      const ly = y - 1.1;
      // the same thin dark edge as on the map, so pale lines show on the white box
      const lw = Math.min(r.g.weight, 6) * 0.35;
      ctx.save(); ctx.lineCap = 'round'; const d = dashArr(r.g.dash, lw); ctx.setLineDash(d ? d.split(',').map((v) => +v * u) : []);
      ctx.beginPath(); ctx.moveTo(X(pad + 1.2), Y(ly)); ctx.lineTo(X(pad + 10.8), Y(ly));
      ctx.globalAlpha = 0.55 * (r.g.opacity ?? 1); ctx.strokeStyle = '#000'; ctx.lineWidth = (lw + 0.5) * u; ctx.stroke();
      ctx.globalAlpha = r.g.opacity ?? 1; ctx.strokeStyle = r.g.color; ctx.lineWidth = lw * u; ctx.stroke(); ctx.restore();
      ctx.fillStyle = '#000'; ctx.fillText(fit(ctx, r.text, (inner - 15) * u), X(pad + 15), Y(y));
    }
  }
  if (rows.length) y += 2.5;
  // scale bar: a round length near 30 units
  const mPerUnit = groundW * P.box.w / BOX_UNITS, target = 30 * mPerUnit;
  const pow = 10 ** Math.floor(Math.log10(target));
  const len = [1, 2, 5, 10].map((v) => v * pow).filter((v) => v <= target).pop() || pow;
  const bar = len / mPerUnit;
  y += 5.5;
  if (draw) {
    for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#fff' : '#000'; ctx.fillRect(X(pad + bar * i / 4), Y(y - 1.6), bar / 4 * u, 1.6 * u); }
    ctx.strokeStyle = '#000'; ctx.lineWidth = 0.2 * u; ctx.strokeRect(X(pad), Y(y - 1.6), bar * u, 1.6 * u);
    ctx.fillStyle = '#000'; ctx.font = font(400, 2.6);
    ctx.fillText('0', X(pad) - ctx.measureText('0').width / 2, Y(y - 2.4));
    const lab = len >= 1000 ? len / 1000 + ' km' : len + ' m';
    ctx.fillText(lab, X(pad + bar) - ctx.measureText(lab).width / 2, Y(y - 2.4));
  }
  y += 4.6;
  ctx.font = font(400, 2.7);
  if (draw) {
    const date = P.showDate ? ' · ' + new Date().toLocaleDateString('en-NZ', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    ctx.fillStyle = '#000'; ctx.fillText(fit(ctx, `1:${niceScale(scale).toLocaleString()} on ${P.paper === 'custom' ? pageName() : P.paper}${date}`, inner * u), X(pad), Y(y));
  }
  // credits, wrapped
  ctx.font = font(400, 2.1);
  for (const line of wrap(ctx, credits, inner * u)) { y += 3; if (draw) { ctx.fillStyle = '#555'; ctx.fillText(line, X(pad), Y(y)); } }
  return y + pad - 0.5;
}
function fit(ctx, s, w) { if (ctx.measureText(s).width <= w) return s; while (s.length > 1 && ctx.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; }
function wrap(ctx, s, w) { const out = []; let cur = ''; for (const word of s.split(' ')) { const t = cur ? cur + ' ' + word : word; if (ctx.measureText(t).width > w && cur) { out.push(cur); cur = word; } else cur = t; } if (cur) out.push(cur); return out; }
function credits() {
  return (P.basemap === 'linz' ? 'Aerial photos: LINZ Basemaps, CC BY 4.0.' : 'Aerial photos: Esri, Maxar, Earthstar Geographics.') +
    (parcelLayer && P.parcels.on ? ' Boundaries: LINZ NZ Primary Parcels, CC BY 4.0; not survey-accurate.' : '');
}
function frameFacts(b) {
  const c = b.getCenter(), groundW = L.latLng(c.lat, b.getWest()).distanceTo(L.latLng(c.lat, b.getEast()));
  return { groundW, scale: groundW / (innerMM()[0] / 1000), credits: credits() };
}
function boxFrame(ctx, u, ox, oy, h) {
  ctx.fillStyle = 'rgba(255,255,255,0.93)'; ctx.fillRect(ox, oy, BOX_UNITS * u, h * u);
  ctx.strokeStyle = '#000'; ctx.lineWidth = Math.max(1, 0.25 * u); ctx.setLineDash([]); ctx.strokeRect(ox, oy, BOX_UNITS * u, h * u);
}

const tbox = document.createElement('div'); tbox.id = 'tbox';
const tcv = document.createElement('canvas'); const rs = document.createElement('div'); rs.className = 'rs'; rs.title = 'Drag to resize';
tbox.append(tcv, rs); map.getContainer().append(tbox);
L.DomEvent.disableClickPropagation(tbox); L.DomEvent.disableScrollPropagation(tbox);
let boxHUnits = 40;
function placeBox(b) {
  b = b || (P.frame && L.latLngBounds(P.frame));
  tbox.classList.toggle('hide', !b || !P.box.on || !P.frameOn);
  if (!b || !P.box.on || !P.frameOn) return;
  const a = map.latLngToContainerPoint(b.getNorthWest()), c = map.latLngToContainerPoint(b.getSouthEast());
  const fw = c.x - a.x, fh = c.y - a.y, w = P.box.w * fw, u = w / BOX_UNITS;
  const ctx = tcv.getContext('2d'), facts = frameFacts(b);
  boxHUnits = drawBlock(ctx, u, 0, 0, facts, false);
  const h = boxHUnits * u, dpr = window.devicePixelRatio || 1;
  // keep the box inside the print area
  P.box.y = Math.max(0, Math.min(P.box.y, 1 - h / fh)); P.box.x = Math.max(0, Math.min(P.box.x, 1 - P.box.w));
  Object.assign(tbox.style, { left: a.x + P.box.x * fw + 'px', top: a.y + P.box.y * fh + 'px', width: w + 'px', height: h + 'px' });
  tcv.width = Math.max(1, Math.round(w * dpr)); tcv.height = Math.max(1, Math.round(h * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  boxFrame(ctx, u, 0, 0, boxHUnits); drawBlock(ctx, u, 0, 0, facts, true);
}
map.on('move zoom viewreset resize', () => placeBox(live));
{
  let drag = null;
  const frameSize = () => { const b = L.latLngBounds(P.frame), a = map.latLngToContainerPoint(b.getNorthWest()), c = map.latLngToContainerPoint(b.getSouthEast()); return [c.x - a.x, c.y - a.y]; };
  tbox.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    drag = { kind: e.target === rs ? 'size' : 'move', x: e.clientX, y: e.clientY, box: { ...P.box }, fs: frameSize() };
    tbox.setPointerCapture(e.pointerId);
  });
  tbox.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) / drag.fs[0], dy = (e.clientY - drag.y) / drag.fs[1];
    if (drag.kind === 'move') { P.box.x = drag.box.x + dx; P.box.y = drag.box.y + dy; }
    // the smallest box is 30 mm wide on paper, whatever the sheet (was 12% of the page, 48 mm at A2)
    else P.box.w = Math.max(Math.min(0.12, BOX_MIN_MM / innerMM()[0]), Math.min(0.95, drag.box.w + dx));
    placeBox();
  });
  tbox.addEventListener('pointerup', () => { if (drag) { drag = null; save(); } });
}
$('title').oninput = () => { P.title = $('title').value; placeBox(); save(); };
$('subtitle').oninput = () => { P.subtitle = $('subtitle').value; placeBox(); save(); };
$('showBox').onchange = () => { P.box.on = $('showBox').checked; placeBox(); save(); };
$('showDate').onchange = () => { P.showDate = $('showDate').checked; placeBox(); save(); };

/* ── Paddock lines ───────────────────────────────────────────────────── */
map.pm.setGlobalOptions({ snappable: true, snapDistance: 15, removeVertexOn: 'contextmenu' });
map.pm.setLang('en', { tooltips: { firstVertex: 'Click to start a line', continueLine: 'Click for the next corner', finishLine: 'Click the last corner again, or press Enter, to finish' } }, 'en');

function addLine(latlngs, s) {
  const l = L.polyline(latlngs, lineOpts(s));
  l._dash = s.dash || '';
  wireLine(l); lineGroup.addLayer(l); return l;
}
function wireLine(l) {
  l.on('click', (e) => { if (mode) return; L.DomEvent.stop(e); selectLine(l); });
  l.on('pm:edit', () => { refreshLines(); save(); });
}
function selectLine(l) {
  if (l) selectLabel(null);
  if (selected && selected !== l) selected.pm.disable();
  selected = l;
  if (l) {
    l.pm.enable({ snappable: true, snapDistance: 15, removeVertexOn: 'contextmenu', allowSelfIntersection: true });
    Object.assign(style, { color: l.options.color, weight: l.options.weight, dash: l._dash || '', opacity: l.options.opacity ?? 1 });
  }
  $('selBox').hidden = !l;
  $('styleFor').textContent = l ? 'Style of the selected line' : 'Style for new lines';
  renderStyle();
}
function applyStyleToSelected() {
  if (!selected) return;
  selected._dash = style.dash;
  selected.setStyle(lineOpts(style));
  refreshLines(); save();
}
function deleteSelected() {
  if (selLabel) { const m = selLabel; selectLabel(null); labelGroup.removeLayer(m); refreshLabels(); save(); return; }
  if (!selected) return;
  const l = selected; selectLine(null); lineGroup.removeLayer(l); refreshLines(); save();
}

function startDraw() {
  stopModes(); selectLine(null); mode = 'draw';
  map.pm.enableDraw('Line', { snappable: true, snapDistance: 15, continueDrawing: true, finishOn: null,
    pathOptions: lineOpts(style), templineStyle: { color: style.color, weight: style.weight }, hintlineStyle: { color: style.color, dashArray: '4,6', weight: 2 } });
  $('drawBtn').classList.add('on'); map.getContainer().classList.add('drawing');
}
function startLabel() {
  stopModes(); selectLine(null); mode = 'label';
  $('labelBtn').classList.add('on'); map.getContainer().classList.add('drawing');
}
function stopModes() {
  if (mode === 'draw') map.pm.disableDraw();
  mode = '';
  $('drawBtn').classList.remove('on'); $('labelBtn').classList.remove('on'); map.getContainer().classList.remove('drawing');
}
map.on('pm:create', (e) => {
  if (e.shape !== 'Line') return;
  const latlngs = e.layer.getLatLngs(); map.removeLayer(e.layer);
  if (latlngs.length >= 2) addLine(latlngs, style);
  refreshLines(); save();
});
map.on('click', (e) => {
  if (mode === 'label') {
    const text = (prompt('Label text (e.g. a paddock name):') || '').trim();
    if (text) { addLabel(e.latlng, { text, color: style.color, size: 14 }); refreshLabels(); save(); }
    return;
  }
  if (!mode) { selectLine(null); selectLabel(null); }
});

/* Lengths by colour and style: fence totals, and the legend names. */
function lineLength(l) { const ll = l.getLatLngs(); let m = 0; for (let i = 1; i < ll.length; i++) m += ll[i - 1].distanceTo(ll[i]); return m; }
const fmtLen = (m) => m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m';
function lineGroups() {
  const g = new Map();
  lineGroup.eachLayer((l) => {
    const k = lineKey(l);
    if (!g.has(k)) g.set(k, { key: k, color: l.options.color, dash: l._dash || '', weight: l.options.weight, opacity: l.options.opacity ?? 1, n: 0, m: 0 });
    const o = g.get(k); o.n++; o.m += lineLength(l); o.weight = Math.max(o.weight, l.options.weight);
  });
  return [...g.values()];
}
function swatchLine(o, w = 28) {
  const c = document.createElement('canvas'); c.width = w * 2; c.height = 16;
  const x = c.getContext('2d'); x.fillStyle = '#6f7d62'; x.fillRect(0, 0, w * 2, 16);
  x.lineCap = 'round'; x.lineWidth = Math.min(o.weight, 6) * 1.3; x.globalAlpha = o.opacity ?? 1;
  const d = dashArr(o.dash, x.lineWidth); if (d) x.setLineDash(d.split(',').map(Number));
  x.strokeStyle = o.color; x.beginPath(); x.moveTo(6, 8); x.lineTo(w * 2 - 6, 8); x.stroke();
  c.style.width = w + 'px'; c.style.height = '8px'; return c;
}
function refreshLines() {
  const groups = lineGroups(), box = $('totals'); box.innerHTML = '';
  renderLayers(); placeBox();
  if (!groups.length) return;
  const h = document.createElement('div'); h.className = 'subh'; h.textContent = 'Lines · name them for the legend'; box.append(h);
  for (const o of groups) {
    const row = document.createElement('div'); row.className = 'tot';
    const inp = document.createElement('input'); inp.type = 'text'; inp.placeholder = 'e.g. Fence'; inp.value = P.legend[o.key] || '';
    inp.style.cssText = 'border:1px solid var(--rule);padding:3px 6px;font:12.5px var(--font);min-width:0';
    inp.oninput = () => { P.legend[o.key] = inp.value; placeBox(); save(); };
    const b = document.createElement('b'); b.textContent = fmtLen(o.m); b.title = o.n + ' line' + (o.n > 1 ? 's' : '');
    row.append(swatchLine(o), inp, b); box.append(row);
  }
}

/* ── Labels ──────────────────────────────────────────────────────────── */
function labelIcon(d, sel) {
  const esc = d.text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return L.divIcon({ className: 'map-label' + (sel ? ' sel' : ''), iconSize: [0, 0], html: `<span style="color:${d.color};font-size:${d.size}px">${esc}</span>` });
}
function addLabel(latlng, d) {
  const m = L.marker(latlng, { icon: labelIcon(d), draggable: true, pmIgnore: true, snapIgnore: true, keyboard: false });
  m._d = d;
  m.on('click', (e) => { L.DomEvent.stop(e); if (!mode) selectLabel(m); });
  m.on('dblclick', (e) => { L.DomEvent.stop(e); const t = prompt('Label text:', d.text); if (t != null && t.trim()) { d.text = t.trim(); m.setIcon(labelIcon(d, selLabel === m)); refreshLabels(); save(); } });
  m.on('dragend', save);
  labelGroup.addLayer(m); return m;
}
function selectLabel(m) {
  if (selLabel && labelGroup.hasLayer(selLabel)) selLabel.setIcon(labelIcon(selLabel._d));
  selLabel = m;
  if (m) { if (selected) selectLine(null); m.setIcon(labelIcon(m._d, true)); style.color = m._d.color; renderStyle(); }
  refreshLabels();
}
function refreshLabels() {
  const box = $('labelList'); box.innerHTML = '';
  const ls = labelGroup.getLayers(); if (!ls.length) return;
  const h = document.createElement('div'); h.className = 'subh'; h.textContent = 'Labels · double-click one on the map to edit'; box.append(h);
  for (const m of ls) {
    const row = document.createElement('div'); row.className = 'in-row';
    row.innerHTML = `<i style="width:12px;height:12px;background:${m._d.color};border:1px solid rgba(0,0,0,.3)"></i>`;
    const s = document.createElement('span'); s.textContent = m._d.text; s.style.fontWeight = selLabel === m ? '600' : '';
    s.style.cursor = 'pointer'; s.onclick = () => { selectLabel(m); map.panTo(m.getLatLng()); };
    const size = document.createElement('select'); size.style.width = '76px';
    for (const [v, t] of [[11, 'Small'], [14, 'Medium'], [18, 'Large'], [24, 'Huge']]) size.add(new Option(t, v, false, m._d.size == v));
    size.onchange = () => { m._d.size = +size.value; m.setIcon(labelIcon(m._d, selLabel === m)); save(); };
    const x = document.createElement('button'); x.className = 'x'; x.textContent = '✕'; x.title = 'Delete label';
    x.onclick = () => { if (selLabel === m) selLabel = null; labelGroup.removeLayer(m); refreshLabels(); save(); };
    row.append(s, size, x); box.append(row);
  }
}

/* ── Style controls ──────────────────────────────────────────────────── */
function renderStyle() {
  const box = $('swatches'); box.innerHTML = '';
  const sel = $('paletteSel');
  if (!sel.options.length) for (const [id, p] of Object.entries(PALETTES)) sel.add(new Option(p.name, id));
  sel.value = paletteId;
  for (const [c, name] of palette()) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'sw' + (c === style.color ? ' on' : ''); b.style.background = c; b.title = name;
    b.onclick = () => setColour(c); box.append(b);
  }
  const cu = document.createElement('label'); cu.className = 'sw custom' + (palette().some(([c]) => c === style.color) ? '' : ' on'); cu.title = 'Any colour';
  const ci = document.createElement('input'); ci.type = 'color'; ci.value = style.color; ci.onchange = () => setColour(ci.value);
  cu.append(ci); box.append(cu);
  $('weightSel').value = String(style.weight); $('dashSel').value = style.dash;
  $('opaSel').value = style.opacity; $('opaVal').textContent = Math.round(style.opacity * 100) + '%';
}
function setColour(c) {
  style.color = c;
  if (selLabel) { selLabel._d.color = c; selLabel.setIcon(labelIcon(selLabel._d, true)); refreshLabels(); save(); }
  applyStyleToSelected(); renderStyle(); if (mode === 'draw') startDraw();
}
$('paletteSel').onchange = () => { paletteId = $('paletteSel').value; localStorage.setItem('where-palette', paletteId); renderStyle(); };
$('weightSel').onchange = () => { style.weight = +$('weightSel').value; applyStyleToSelected(); if (mode === 'draw') startDraw(); };
$('dashSel').onchange = () => { style.dash = $('dashSel').value; applyStyleToSelected(); if (mode === 'draw') startDraw(); };
$('opaSel').oninput = () => {
  style.opacity = +$('opaSel').value; $('opaVal').textContent = Math.round(style.opacity * 100) + '%';
  if (selected) { selected.setStyle({ opacity: style.opacity }); }
};
$('opaSel').onchange = () => { applyStyleToSelected(); if (mode === 'draw') startDraw(); };
$('drawBtn').onclick = () => mode === 'draw' ? stopModes() : startDraw();
$('labelBtn').onclick = () => mode === 'label' ? stopModes() : startLabel();
$('delSel').onclick = deleteSelected;
$('unsel').onclick = () => selectLine(null);

document.addEventListener('keydown', (e) => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const k = e.key;
  if (mode === 'draw' && k === 'Enter') { const d = map.pm.Draw.Line; if (d._layer && d._layer.getLatLngs().length >= 2) d._finishShape(); e.preventDefault(); }
  else if (mode === 'draw' && k === 'Backspace') { try { map.pm.Draw.Line._removeLastVertex(); } catch (_) {} e.preventDefault(); }
  else if (k === 'Escape') { stopModes(); selectLine(null); selectLabel(null); }
  else if ((k === 'Delete' || k === 'Backspace') && (selected || selLabel)) { deleteSelected(); e.preventDefault(); }
  else if (k === 'l' || k === 'L') startDraw();
  else if (k === 't' || k === 'T') startLabel();
});

/* ── Inputs: KML, KMZ, GeoJSON, GPX ──────────────────────────────────── */
async function readFile(f) {
  const name = f.name.replace(/\.(kml|kmz|geojson|json|gpx)$/i, '');
  const ext = (f.name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase();
  if (ext === 'kmz') {
    const zip = await JSZip.loadAsync(f);
    const kml = Object.values(zip.files).find((z) => /\.kml$/i.test(z.name));
    if (!kml) throw new Error('no KML inside ' + f.name);
    return { name, geojson: toGeoJSON.kml(new DOMParser().parseFromString(await kml.async('text'), 'text/xml')) };
  }
  const text = await f.text();
  if (ext === 'kml') return { name, geojson: toGeoJSON.kml(new DOMParser().parseFromString(text, 'text/xml')) };
  if (ext === 'gpx') return { name, geojson: toGeoJSON.gpx(new DOMParser().parseFromString(text, 'text/xml')) };
  const g = JSON.parse(text);
  if (g.where) throw new Error(f.name + ' is a Where? project: use Open project');
  return { name, geojson: g.type === 'FeatureCollection' ? g : { type: 'FeatureCollection', features: [g.type === 'Feature' ? g : { type: 'Feature', properties: {}, geometry: g }] } };
}
function addInput(d) {
  const inp = { name: d.name, geojson: d.geojson, color: d.color || INPUT_COLOURS[inputs.length % INPUT_COLOURS.length], on: d.on !== false, opacity: d.opacity ?? 1 };
  inp.layer = L.geoJSON(inp.geojson, { pane: 'inputs', interactive: false,
    style: () => ({ color: inp.color, weight: 2.5, fillOpacity: 0, opacity: inp.opacity }),
    pointToLayer: (f, ll) => L.circleMarker(ll, { pane: 'inputs', radius: 5, color: '#000', weight: 1, fillColor: inp.color, fillOpacity: 1, opacity: inp.opacity }) });
  if (inp.on) inp.layer.addTo(map);
  inputs.push(inp); return inp;
}
async function addFiles(files) {
  let last = null;
  for (const f of files) {
    try {
      const d = await readFile(f);
      if (!d.geojson.features?.length) throw new Error('nothing to map in ' + f.name);
      last = addInput(d);
    } catch (err) { status('inStatus', String(err.message || err), true); }
  }
  if (last) {
    const b = last.layer.getBounds();
    if (b.isValid()) {
      // the first boundary sets the print area, unless you've placed it yourself
      if (!P.frame || P.frameAuto) setFrame(b.pad(0.03));
      map.fitBounds(P.frame ? L.latLngBounds(P.frame) : b, { padding: [30, 30] });
    }
    status('inStatus', ''); renderInputs(); renderLayers(); save();
  }
}
function renderInputs() {
  const box = $('inputList'); box.innerHTML = '';
  for (const inp of inputs) {
    const row = document.createElement('div'); row.className = 'in-row';
    const s = document.createElement('span'); s.textContent = inp.name; s.title = inp.name; s.style.borderLeft = '3px solid ' + inp.color; s.style.paddingLeft = '6px';
    const b = inp.layer.getBounds();
    const fr = document.createElement('button'); fr.textContent = 'fit'; fr.title = 'Fit the print area to this'; fr.onclick = () => { setFrame(b.pad(0.03)); map.fitBounds(frameRect.getBounds(), { padding: [30, 30] }); };
    const pc = document.createElement('button'); pc.textContent = 'boundaries'; pc.title = 'Load property boundaries over this'; pc.onclick = () => loadParcels(b.pad(0.05));
    const x = document.createElement('button'); x.className = 'x'; x.textContent = '✕'; x.title = 'Remove';
    x.onclick = () => { map.removeLayer(inp.layer); inputs.splice(inputs.indexOf(inp), 1); renderInputs(); renderLayers(); save(); };
    row.append(s, fr, pc, x); box.append(row);
  }
}
const drop = $('drop');
$('fileIn').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); };

/* ── Property boundaries: LINZ NZ Primary Parcels (layer 50772) ──────── */
function makeParcelLayer() {
  if (parcelLayer) map.removeLayer(parcelLayer);
  parcelLayer = L.geoJSON(P.parcels.geojson, { pane: 'parcels', interactive: false,
    style: () => ({ color: P.parcels.color, weight: P.parcels.weight, opacity: P.parcels.opacity, fill: false }) });
  if (P.parcels.on) parcelLayer.addTo(map);
}
async function loadParcels(bounds) {
  const key = localStorage.getItem(KEY_LDS);
  if (!key) { status('inStatus', 'Paste a LINZ Data Service key under Keys first (free from data.linz.govt.nz).', true); $('keyLds').focus(); return; }
  bounds = bounds || (P.frame ? L.latLngBounds(P.frame).pad(0.05) : map.getBounds());
  const s = bounds.getSouth(), w = bounds.getWest(), n = bounds.getNorth(), e = bounds.getEast();
  const km2 = bounds.getSouthWest().distanceTo(bounds.getSouthEast()) * bounds.getSouthWest().distanceTo(bounds.getNorthWest()) / 1e6;
  if (km2 > 500) { status('inStatus', `That's ${Math.round(km2)} km²: make the print area smaller (500 km² at most).`, true); return; }
  status('inStatus', 'Loading property boundaries from LINZ…');
  const base = 'https://data.linz.govt.nz/services;key=' + encodeURIComponent(key) + '/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=layer-50772&outputFormat=application/json&srsName=EPSG:4326&count=10000&bbox=';
  try {
    const get = async (u) => {
      // kept in the cache folder for 30 days, only when it's a real answer
      const t = await cachedText(u, 'layers', 30, (x) => x.trim().startsWith('{') && /"features"\s*:\s*\[\s*\{/.test(x));
      if (t.trim().startsWith('<')) {        // WFS errors come back as XML
        const m = t.match(/<ows:ExceptionText>([\s\S]*?)<\/ows:ExceptionText>/);
        throw new Error(m ? m[1].trim() : 'LINZ refused the request');
      }
      return JSON.parse(t);
    };
    // WFS 2.0 takes EPSG:4326 boxes lat-first; if a server reads them the
    // other way it returns nothing, so try lon-first before giving up.
    let g = await get(base + [s, w, n, e].join(',') + ',urn:ogc:def:crs:EPSG::4326');
    if (!g.features?.length) g = await get(base + [w, s, e, n].join(',') + ',EPSG:4326');
    if (!g.features) throw new Error(g.message || 'LINZ sent no features');
    fixAxisOrder(g, bounds);
    const have = new Map((P.parcels.geojson?.features || []).map((f) => [f.id ?? f.properties?.id, f]));
    for (const f of g.features) have.set(f.id ?? f.properties?.id ?? Math.random(), { type: 'Feature', id: f.id, properties: { appellation: f.properties?.appellation, id: f.properties?.id }, geometry: f.geometry });
    P.parcels.geojson = { type: 'FeatureCollection', features: [...have.values()] };
    P.parcels.on = true; makeParcelLayer(); renderLayers(); placeBox(); save();
    status('inStatus', `${g.features.length} parcels loaded (${have.size} in all). LINZ NZ Primary Parcels, CC BY 4.0.` + (g.features.length >= 10000 ? ' That hit the 10,000 limit: make the print area smaller.' : ''));
  } catch (err) {
    status('inStatus', 'Could not load boundaries. LINZ said: ' + (err.message || err) + '. Check the Data Service key, and that it was made with access to query layer data (WFS).', true);
  }
}
// If the coordinates came back lat,lon, swap them.
function fixAxisOrder(g, b) {
  const f = g.features[0]; if (!f?.geometry) return;
  let c = f.geometry.coordinates; while (Array.isArray(c[0])) c = c[0];
  if (c[0] >= b.getWest() - 1 && c[0] <= b.getEast() + 1) return;
  const sw = (a) => Array.isArray(a[0]) ? a.map(sw) : [a[1], a[0]];
  for (const ft of g.features) if (ft.geometry) ft.geometry.coordinates = sw(ft.geometry.coordinates);
}
$('parcelBtn').onclick = () => loadParcels();

/* ── How fine is the imagery here? ───────────────────────────────────── */
// LINZ: the Basemaps attribution lists each imagery set, its outline and its
// priority; the set's title carries its ground resolution ("Gisborne 0.2m
// Rural Aerial Photos"). Take the set LINZ shows at the print area's centre.
// Esri: zoom 19.
let nativeCache = null, linzAttr = null;
async function nativeZoom() {
  if (nativeCache) return nativeCache;
  const c = L.latLngBounds(P.frame).getCenter();
  const zFor = (gsd) => Math.max(12, Math.min(22, Math.ceil(Math.log2(156543.034 * Math.cos(c.lat * Math.PI / 180) / gsd) - 0.05)));
  if (P.basemap === 'linz') {
    try {
      if (!linzAttr) linzAttr = await (await fetch('https://basemaps.linz.govt.nz/v1/tiles/aerial/WebMercatorQuad/attribution.json?api=' + encodeURIComponent(localStorage.getItem(KEY_BM)))).json();
      const cols = new Map((linzAttr.collections || []).map((x) => [x.id, x]));
      let best = null;
      for (const f of linzAttr.features || []) {
        const bb = f.bbox || bboxOf(f.geometry);
        if (!bb || c.lng < bb[0] || c.lng > bb[2] || c.lat < bb[1] || c.lat > bb[3]) continue;
        if (f.geometry && !inGeom(c, f.geometry)) continue;   // the box is loose; the outline decides
        const col = cols.get(f.collection); const t = col?.title || '';
        if (!/Aerial Photos/i.test(col?.summaries?.['linz:category'] || t)) continue;
        const m = t.match(/(\d+(?:\.\d+)?)\s?m\b/i); if (!m) continue;
        const pr = Math.max(...(col?.summaries?.['linz:priority'] || [0]));
        if (!best || pr > best.pr) best = { gsd: +m[1], title: t, pr };
      }
      if (best) return (nativeCache = { z: zFor(best.gsd), gsd: best.gsd, source: best.title });
    } catch (_) { /* fall through */ }
    return (nativeCache = { z: 19, gsd: null, source: 'LINZ aerial (resolution not found; assuming zoom 19)' });
  }
  return (nativeCache = { z: 19, gsd: null, source: 'Esri World Imagery (zoom 19)' });
}
function inGeom(p, g) {
  const ring = (r) => { let inside = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > p.lat) !== (yj > p.lat) && p.lng < (xj - xi) * (p.lat - yi) / (yj - yi) + xi) inside = !inside; } return inside; };
  const poly = (rs) => ring(rs[0]) && !rs.slice(1).some(ring);
  return g.type === 'Polygon' ? poly(g.coordinates) : g.type === 'MultiPolygon' ? g.coordinates.some(poly) : true;
}
function bboxOf(geom) {
  if (!geom) return null; let w = 180, s = 90, e = -180, n = -90;
  const walk = (a) => { if (typeof a[0] === 'number') { w = Math.min(w, a[0]); e = Math.max(e, a[0]); s = Math.min(s, a[1]); n = Math.max(n, a[1]); } else a.forEach(walk); };
  walk(geom.coordinates); return [w, s, e, n];
}

/* Work out the output: page and map pixel sizes, tile zoom, dpi. */
async function plan(kind = 'pdf') {
  const fb = L.latLngBounds(P.frame);
  const a = z0(fb.getNorthWest()), b = z0(fb.getSouthEast());
  const w0 = b.x - a.x, h0 = b.y - a.y;                    // print area in pixels at zoom 0
  const nat = await nativeZoom();
  const [pw, ph] = paperMM(), [iw] = innerMM(), m = +P.margin || 0;
  const full = w0 * 2 ** nat.z;
  let W = P.detail === 'max' ? Math.min(full, iw / 25.4 * MAX_DPI) : iw / 25.4 * +P.detail;
  // the whole page (with its margin) has to fit the browser's limits
  const pageW = W * pw / iw, pageH = W * pw / iw * ph / pw;
  const cap = Math.min(1, MAX_SIDE / Math.max(pageW, pageH), Math.sqrt(MAX_AREA[kind] / (pageW * pageH)));
  W = Math.floor(W * cap);
  const H = Math.round(W * h0 / w0), dpi = W / (iw / 25.4);
  const z = Math.min(nat.z, Math.max(0, Math.ceil(Math.log2(W / w0) - 1e-9)));
  const tl = map.project(fb.getNorthWest(), z), br = map.project(fb.getSouthEast(), z);
  const tiles = (Math.floor(br.x / 256) - Math.floor(tl.x / 256) + 1) * (Math.floor(br.y / 256) - Math.floor(tl.y / 256) + 1);
  const facts = frameFacts(fb);
  return { W, H, z, tl, br, tiles, nat, dpi, pw, ph, mx: Math.round(m / 25.4 * dpi),
    pageW: Math.round(pw / 25.4 * dpi), pageH: Math.round(ph / 25.4 * dpi),
    capped: P.detail === 'max' && W < full - 1, imageDpi: Math.min(W, full) / (iw / 25.4), ...facts };
}
const niceScale = (s) => { const p = 10 ** Math.floor(Math.log10(s) - 1); return Math.round(s / p) * p; };
let infoSeq = 0;
async function updatePrintInfo() {
  const box = $('printInfo'), seq = ++infoSeq;
  $('pdfBtn').disabled = $('pngBtn').disabled = !P.frame;
  if (!P.frame) { box.innerHTML = 'No print area yet.'; return; }
  box.textContent = 'Working out the detail…';
  const p = await plan('pdf'), q = await plan('png'); if (seq !== infoSeq) return;
  const mins = p.tiles / 1200;   // roughly 20 tiles a second
  box.innerHTML = `${pageName()} at about 1:${niceScale(p.scale).toLocaleString()}, ${(p.groundW / 1000).toFixed(2)} km across.<br>` +
    `${p.pageW.toLocaleString()} × ${p.pageH.toLocaleString()} px page, ${Math.round(p.dpi)} dpi; photos at zoom ${p.z}${p.nat.gsd ? ` (${p.nat.gsd} m)` : ''}, ${p.tiles.toLocaleString()} tiles` +
    (mins >= 1 ? `, about ${Math.ceil(mins)} min.` : '.') +
    (p.capped ? `<br><small>The photos hold more detail than this page can show at ${Math.round(p.dpi)} dpi: a bigger sheet would show more of it.</small>` : '') +
    (p.imageDpi < p.dpi - 1 ? `<br><small>The photos run out at about ${Math.round(p.imageDpi)} dpi here; lines and lettering stay sharp at ${Math.round(p.dpi)}.</small>` : '') +
    (q.dpi < p.dpi - 1 ? `<br><small>A PNG of this page comes out at ${Math.round(q.dpi)} dpi (one image that size is as much as browsers reliably manage); the PDF keeps ${Math.round(p.dpi)}.</small>` : '') +
    `<br><small>${p.nat.source}</small>`;
}
$('detail').onchange = () => { P.detail = $('detail').value; updatePrintInfo(); save(); };

/* ── Render the page ─────────────────────────────────────────────────── */
function tileUrl(z, x, y) {
  return P.basemap === 'linz'
    ? `https://basemaps.linz.govt.nz/v1/tiles/aerial/WebMercatorQuad/${z}/${x}/${y}.webp?api=${encodeURIComponent(localStorage.getItem(KEY_BM))}`
    : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
}
async function fetchTile(z, x, y) {
  for (let i = 0; i < 3; i++) {
    try { const b = await cachedTile(tileUrl(z, x, y)); return b ? await createImageBitmap(b) : null; } catch (_) {}
    await new Promise((res) => setTimeout(res, 400 * (i + 1)));
  }
  return null;
}
const fmtTime = (s) => s >= 90 ? Math.round(s / 60) + ' min' : Math.max(1, Math.round(s)) + ' s';
/* The page is drawn in horizontal strips, each on its own small canvas: one canvas of a whole
   A2 or A1 page at full detail is more memory than browsers will give, and they fail silently
   (an all-black image). A PDF takes the strips as separate images; a PNG needs one canvas. */
const STRIP_AREA = 24e6;
function strips(p) {
  const h = Math.max(256, Math.floor(STRIP_AREA / p.pageW)), out = [];
  for (let y = 0; y < p.pageH; y += h) out.push([y, Math.min(p.pageH, y + h)]);
  return out;
}
function stripTiles(p, y0, y1) {
  // the tile rows this strip of the page touches
  const s = p.W / (p.br.x - p.tl.x);
  const a = Math.max(0, y0 - p.mx), b = Math.min(p.H, y1 - p.mx);
  const jobs = []; if (b <= a) return jobs;
  const r0 = Math.floor((p.tl.y + a / s) / 256), r1 = Math.floor((p.tl.y + (b - 1) / s) / 256);
  for (let ty = r0; ty <= r1; ty++)
    for (let tx = Math.floor(p.tl.x / 256); tx <= Math.floor(p.br.x / 256); tx++) jobs.push([tx, ty]);
  return jobs;
}
function newCanvas(w, h) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('the browser would not make an image that large');
  return [cv, ctx];
}
// a canvas the browser couldn't back with memory reads as fully transparent
function checkCanvas(ctx) {
  if (ctx.getImageData(0, 0, 1, 1).data[3] === 0) throw new Error('the browser ran out of memory for an image this size');
}
async function drawPage(ctx, p, y0, y1, prog) {
  ctx.save(); ctx.translate(0, -y0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, y0, p.pageW, y1 - y0);
  ctx.save(); ctx.beginPath(); ctx.rect(p.mx, p.mx, p.W, p.H); ctx.clip(); ctx.translate(p.mx, p.mx);
  const s = p.W / (p.br.x - p.tl.x);                        // output px per tile px
  const X = (px) => Math.floor((px - p.tl.x) * s), Y = (py) => Math.floor((py - p.tl.y) * s);

  // 1 · aerial photos, 16 tiles at a time
  const jobs = stripTiles(p, y0, y1);
  ctx.globalAlpha = P.basemapOpacity; ctx.imageSmoothingQuality = 'high';
  const worker = async () => {
    while (jobs.length) {
      const [tx, ty] = jobs.shift();
      const img = await fetchTile(p.z, tx, ty);
      if (img) { const x0 = X(tx * 256), ty0 = Y(ty * 256); ctx.drawImage(img, x0, ty0, X((tx + 1) * 256) - x0, Y((ty + 1) * 256) - ty0); img.close(); } else prog.missing++;
      prog.tick();
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  ctx.globalAlpha = 1;

  // 2 · vectors. Widths given in screen px are treated as px at 96 dpi on paper.
  const k = p.dpi / 96;
  const pt = (ll) => { const q = map.project(ll, p.z); return [(q.x - p.tl.x) * s, (q.y - p.tl.y) * s]; };
  const path = (rings, close) => { ctx.beginPath(); for (const r of rings) { r.forEach((ll, i) => { const [x, y] = pt(ll); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (close) ctx.closePath(); } };
  const strokeGeo = (layer, color, weight, opacity, dash) => {
    if (layer.eachLayer) { layer.eachLayer((l) => strokeGeo(l, color, weight, opacity, dash)); return; }
    ctx.save(); ctx.globalAlpha = opacity; ctx.strokeStyle = color; ctx.lineWidth = weight * k; ctx.lineCap = ctx.lineJoin = 'round';
    ctx.setLineDash(dash ? dash.split(',').map((v) => +v * k) : []);
    if (layer instanceof L.Polygon) { path(flatRings(layer.getLatLngs()), true); ctx.stroke(); }
    else if (layer instanceof L.Polyline) { path(flatRings(layer.getLatLngs()), false); ctx.stroke(); }
    else if (layer instanceof L.CircleMarker) { const [x, y] = pt(layer.getLatLng()); ctx.beginPath(); ctx.arc(x, y, 5 * k, 0, 7); ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = k; ctx.strokeStyle = '#000'; ctx.stroke(); }
    ctx.restore();
  };
  for (const i of inputs) if (i.on) strokeGeo(i.layer, i.color, 2.5, i.opacity);
  if (parcelLayer && P.parcels.on) strokeGeo(parcelLayer, P.parcels.color, P.parcels.weight, P.parcels.opacity);
  if (P.linesOn) lineGroup.eachLayer((l) => {
    const w = l.options.weight, d = dashArr(l._dash, w), o = l.options.opacity ?? 1;
    strokeGeo(l, '#000', w + 1.5, 0.45 * o, d);          // dark edge so white and yellow read on pasture
    strokeGeo(l, l.options.color, w, o, d);
  });
  if (P.labelsOn) labelGroup.eachLayer((m) => {
    const [x, y] = pt(m.getLatLng()), fs = m._d.size * k;
    ctx.font = `600 ${fs}px 'Inter Tight', sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = fs * 0.22; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.strokeText(m._d.text, x, y);
    ctx.fillStyle = m._d.color; ctx.fillText(m._d.text, x, y);
  });

  // 3 · title box where it sits on the map; credits on their own if it's hidden
  if (P.box.on) {
    const u = P.box.w * p.W / BOX_UNITS, ox = P.box.x * p.W, oy = P.box.y * p.H;
    const h = drawBlock(ctx, u, ox, oy, p, false);
    boxFrame(ctx, u, ox, oy, h); drawBlock(ctx, u, ox, oy, p, true);
  } else {
    const fs = 2.2 * p.W / p.pw * (p.pw / (p.pw - 2 * (+P.margin || 0)));
    ctx.font = `400 ${fs}px 'Inter Tight', sans-serif`; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    const tw = ctx.measureText(p.credits).width;
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(p.W - tw - fs * 1.2, p.H - fs * 1.6, tw + fs * 1.2, fs * 1.6);
    ctx.fillStyle = '#333'; ctx.fillText(p.credits, p.W - fs * 0.6, p.H - fs * 0.3);
  }
  ctx.restore();
  if (p.mx > 0) { ctx.strokeStyle = '#000'; ctx.lineWidth = Math.max(1, p.dpi / 25.4 * 0.25); ctx.strokeRect(p.mx, p.mx, p.W, p.H); }
  ctx.restore();
}
function progressCounter(total) {
  const t0 = performance.now();
  const c = { done: 0, missing: 0, tick() {
    c.done++;
    const el = (performance.now() - t0) / 1000, left = c.done > 20 ? el / c.done * (total - c.done) : null;
    progress(Math.min(c.done / total, 1) * 0.9, `Fetching aerial photos: ${Math.min(c.done, total).toLocaleString()} of ${total.toLocaleString()} tiles` + (left != null && left > 0 ? `, about ${fmtTime(left)} to go` : ''));
  } };
  return c;
}
// PNG: the whole page on one canvas
async function renderPng() {
  const p = await plan('png');
  const [cv, ctx] = newCanvas(p.pageW, p.pageH);
  const prog = progressCounter(p.tiles);
  await drawPage(ctx, p, 0, p.pageH, prog);
  checkCanvas(ctx);
  return { cv, missing: prog.missing, p };
}
// PDF: strip by strip, each strip saved as a JPEG and placed on the page
async function renderPdf() {
  const p = await plan('pdf'), bands = strips(p);
  const total = bands.reduce((n, [a, b]) => n + stripTiles(p, a, b).length, 0);
  const prog = progressCounter(total);
  const doc = new jspdf.jsPDF({ orientation: p.pw > p.ph ? 'landscape' : 'portrait', unit: 'mm', format: [p.pw, p.ph] });
  const mmPerPx = p.ph / p.pageH;
  for (const [y0, y1] of bands) {
    const [cv, ctx] = newCanvas(p.pageW, y1 - y0);
    await drawPage(ctx, p, y0, y1, prog);
    checkCanvas(ctx);
    const blob = await toBlob(cv, 'image/jpeg', 0.92); cv.width = cv.height = 0;
    if (!blob) throw new Error('the image was too large to save');
    doc.addImage(new Uint8Array(await blob.arrayBuffer()), 'JPEG', 0, y0 * mmPerPx, p.pw, (y1 - y0) * mmPerPx, undefined, 'NONE');
  }
  doc.setProperties({ title: P.title || 'Farm map', subject: pageName(), creator: 'Where? v' + VERSION });
  try { doc.viewerPreferences({ PrintScaling: 'None' }); } catch (_) {}   // ask viewers to print at actual size
  return { doc, missing: prog.missing, p };
}
const flatRings = (ll) => Array.isArray(ll[0]) ? (ll[0] instanceof L.LatLng ? ll : ll.flatMap(flatRings)) : [ll];

const fileBase = () => (P.title.trim() || 'where-map').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase();
const toBlob = (cv, type, q) => new Promise((res) => cv.toBlob(res, type, q));
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
async function exportMap(kind) {
  if (!P.frame) return;
  stopModes(); selectLine(null); selectLabel(null);
  $('pdfBtn').disabled = $('pngBtn').disabled = true; status('outStatus', '');
  try {
    await document.fonts.load("700 20px 'Inter Tight'"); await document.fonts.load("400 20px 'Inter Tight'");
    const tag = '-' + (P.paper === 'custom' ? `${P.customW}x${P.customH}mm` : P.paper.toLowerCase());
    let missing, p;
    if (kind === 'png') {
      const r = await renderPng(); ({ missing, p } = r);
      progress(0.96, 'Saving the file…');
      const blob = await toBlob(r.cv, 'image/png'); r.cv.width = r.cv.height = 0;
      if (!blob) throw new Error('the image was too large to save');
      download(blob, fileBase() + tag + '.png');
    } else {
      const r = await renderPdf(); ({ missing, p } = r);
      progress(0.96, 'Saving the file…');
      r.doc.save(fileBase() + tag + '.pdf');
    }
    status('outStatus', `Saved: ${pageName()}, ${Math.round(p.dpi)} dpi.` + (missing ? ` ${missing} tiles didn't come back and are left white: try again.` : '') + ' Print at 100% / actual size.');
  } catch (err) {
    status('outStatus', 'Export failed: ' + (err.message || err) + '. Try a lower dpi or a smaller sheet.', true);
  } finally { progress(null); updatePrintInfo(); }
}
$('pdfBtn').onclick = () => exportMap('pdf');
$('pngBtn').onclick = () => exportMap('png');

/* ── Layers panel (right) ────────────────────────────────────────────── */
function renderLayers() {
  const body = $('lpBody'); body.innerHTML = '';
  const h = (t) => { const d = document.createElement('div'); d.className = 'lp-h'; d.textContent = t; body.append(d); };
  const row = ({ name, on, setOn, color, setColor, opacity, setOpacity }) => {
    const r = document.createElement('div'); r.className = 'lp-row' + (on ? '' : ' off');
    const eye = document.createElement('button'); eye.className = 'lp-eye'; eye.type = 'button'; eye.textContent = on ? '●' : '○'; eye.title = on ? 'Hide' : 'Show';
    eye.onclick = () => { setOn(!on); renderLayers(); placeBox(); save(); };
    let sw;
    if (setColor) { sw = document.createElement('input'); sw.type = 'color'; sw.className = 'lp-sw'; sw.value = color; sw.onchange = () => { setColor(sw.value); renderInputs(); placeBox(); save(); }; }
    else { sw = document.createElement('span'); sw.className = 'lp-sw none'; }
    const n = document.createElement('span'); n.className = 'lp-name'; n.textContent = name; n.title = name;
    let op;
    if (setOpacity) { op = document.createElement('input'); op.type = 'range'; op.min = 0.1; op.max = 1; op.step = 0.05; op.value = opacity; op.title = 'Opacity'; op.oninput = () => { setOpacity(+op.value); }; op.onchange = () => { placeBox(); save(); }; }
    else op = document.createElement('span');
    r.append(eye, sw, n, op); body.append(r);
  };
  h('On the map');
  row({ name: 'Labels', on: P.labelsOn, setOn: (v) => { P.labelsOn = v; v ? labelGroup.addTo(map) : map.removeLayer(labelGroup); } });
  row({ name: `Paddock lines (${lineGroup.getLayers().length})`, on: P.linesOn, setOn: (v) => { P.linesOn = v; v ? lineGroup.addTo(map) : map.removeLayer(lineGroup); } });
  if (P.parcels.geojson) row({ name: 'Property boundaries (LINZ)', on: P.parcels.on, setOn: (v) => { P.parcels.on = v; makeParcelLayer(); },
    color: P.parcels.color, setColor: (c) => { P.parcels.color = c; parcelLayer.setStyle({ color: c }); },
    opacity: P.parcels.opacity, setOpacity: (o) => { P.parcels.opacity = o; parcelLayer.setStyle({ opacity: o }); } });
  for (const i of inputs) row({ name: i.name, on: i.on, setOn: (v) => { i.on = v; v ? i.layer.addTo(map) : map.removeLayer(i.layer); },
    color: i.color, setColor: (c) => { i.color = c; i.layer.setStyle({ color: c, fillColor: c }); },
    opacity: i.opacity, setOpacity: (o) => { i.opacity = o; i.layer.setStyle({ opacity: o }); } });
  if (P.frame) row({ name: 'Print area and title box', on: P.frameOn, setOn: (v) => { P.frameOn = v; drawFrame(); } });
  h('Aerial photos');
  const rad = document.createElement('div'); rad.className = 'lp-radio';
  for (const [k, t] of [['linz', 'LINZ (NZ)'], ['esri', 'Esri (world)']]) {
    const l = document.createElement('label'); const r = document.createElement('input'); r.type = 'radio'; r.name = 'bm'; r.checked = P.basemap === k;
    r.onchange = () => setBasemap(k); l.append(r, t); rad.append(l);
  }
  body.append(rad);
  const op = document.createElement('input'); op.type = 'range'; op.min = 0.2; op.max = 1; op.step = 0.05; op.value = P.basemapOpacity; op.style.width = '100%'; op.title = 'Photo opacity: lighter photos make lines stand out';
  op.oninput = () => { P.basemapOpacity = +op.value; basemaps[P.basemap].setOpacity(P.basemapOpacity); }; op.onchange = save;
  body.append(op);
}
$('lpFold').onclick = () => $('lpanel').classList.toggle('folded');

/* ── Save / load ─────────────────────────────────────────────────────── */
function serialize() {
  const c = map.getCenter();
  const keep = ['title', 'subtitle', 'showDate', 'paper', 'orient', 'customW', 'customH', 'margin', 'detail', 'legend', 'frame', 'frameAuto', 'box',
    'basemap', 'basemapOpacity', 'linesOn', 'labelsOn', 'frameOn', 'parcels'];
  return { where: VERSION, ...Object.fromEntries(keep.map((k) => [k, P[k]])),
    view: { lat: c.lat, lng: c.lng, z: map.getZoom() },
    inputs: inputs.map(({ name, geojson, color, on, opacity }) => ({ name, geojson, color, on, opacity })),
    lines: lineGroup.getLayers().map((l) => ({ coords: l.getLatLngs().map((q) => [+q.lat.toFixed(7), +q.lng.toFixed(7)]), color: l.options.color, weight: l.options.weight, dash: l._dash || '', opacity: l.options.opacity ?? 1 })),
    labels: labelGroup.getLayers().map((m) => ({ lat: +m.getLatLng().lat.toFixed(7), lng: +m.getLatLng().lng.toFixed(7), ...m._d })) };
}
let saveT = 0, warnedQuota = false;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try { localStorage.setItem(STORE, JSON.stringify(serialize())); }
    catch (_) { if (!warnedQuota) { warnedQuota = true; status('outStatus', 'Too much to keep in this browser (big boundary layers?): use Save project so nothing is lost.', true); } }
  }, 300);
}
function load(d) {
  stopModes(); selectLine(null); selectLabel(null);
  lineGroup.clearLayers(); labelGroup.clearLayers();
  for (const i of inputs) map.removeLayer(i.layer); inputs.length = 0;
  const base = DEFAULTS();
  for (const k of Object.keys(base)) P[k] = d[k] ?? base[k];
  P.box = Object.assign(base.box, d.box || {}); P.parcels = Object.assign(base.parcels, d.parcels || {});
  for (const i of d.inputs || []) addInput(i);
  for (const l of d.lines || []) addLine(l.coords, l);
  for (const m of d.labels || []) addLabel([m.lat, m.lng], { text: m.text, color: m.color, size: m.size || 14 });
  P.linesOn ? lineGroup.addTo(map) : map.removeLayer(lineGroup);
  P.labelsOn ? labelGroup.addTo(map) : map.removeLayer(labelGroup);
  if (P.parcels.geojson) makeParcelLayer(); else if (parcelLayer) { map.removeLayer(parcelLayer); parcelLayer = null; }
  $('title').value = P.title; $('subtitle').value = P.subtitle; $('showBox').checked = P.box.on; $('showDate').checked = P.showDate; $('detail').value = P.detail;
  syncPageControls();
  if (d.view) map.setView([d.view.lat, d.view.lng], d.view.z);
  renderInputs(); refreshLabels();
  setBasemap(localStorage.getItem(KEY_BM) && d.basemap !== 'esri' ? 'linz' : 'esri');
  // a project always has a print area, so the page's shape shows from the start
  if (!P.frame) setFrame(map.getBounds().pad(-0.1), true, true); else refitFrame();
  refreshLines(); updatePrintInfo();
}
$('saveProj').onclick = () => download(new Blob([JSON.stringify(serialize())], { type: 'application/json' }), fileBase() + '.where.json');
$('openProj').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const d = JSON.parse(await f.text()); if (!d.where) throw new Error('not a Where? project'); load(d); map.fitBounds(P.frame, { padding: [30, 30] }); save(); }
  catch (err) { status('outStatus', 'Could not open: ' + (err.message || err), true); }
};
$('clearAll').onclick = () => {
  if (!confirm('Start a new map? Lines, labels and layers on this one will be cleared (save it first if you want to keep it).')) return;
  const c = map.getCenter(); load({ view: { lat: c.lat, lng: c.lng, z: map.getZoom() } }); save();
};

function linesGeoJSON() {
  return { type: 'FeatureCollection', features: lineGroup.getLayers().map((l) => ({ type: 'Feature',
    properties: { name: P.legend[lineKey(l)] || '', color: l.options.color, weight: l.options.weight, dash: l._dash || '', opacity: l.options.opacity ?? 1, length_m: Math.round(lineLength(l)) },
    geometry: { type: 'LineString', coordinates: l.getLatLngs().map((q) => [+q.lng.toFixed(7), +q.lat.toFixed(7)]) } })) };
}
$('expGeo').onclick = () => download(new Blob([JSON.stringify(linesGeoJSON(), null, 1)], { type: 'application/geo+json' }), fileBase() + '-lines.geojson');
$('expKml').onclick = () => {
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const kmlColor = (hex, o) => { const h = hex.replace('#', ''); return Math.round(o * 255).toString(16).padStart(2, '0') + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2); };
  const pm = linesGeoJSON().features.map((f, i) => `<Placemark><name>${esc(f.properties.name || 'Line ' + (i + 1))}</name><Style><LineStyle><color>${kmlColor(f.properties.color, f.properties.opacity)}</color><width>${f.properties.weight}</width></LineStyle></Style><LineString><tessellate>1</tessellate><coordinates>${f.geometry.coordinates.map((c) => c.join(',') + ',0').join(' ')}</coordinates></LineString></Placemark>`).join('\n');
  const lb = labelGroup.getLayers().map((m) => `<Placemark><name>${esc(m._d.text)}</name><Point><coordinates>${m.getLatLng().lng},${m.getLatLng().lat},0</coordinates></Point></Placemark>`).join('\n');
  download(new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(P.title || 'Where? lines')}</name>\n${pm}\n${lb}\n</Document></kml>`], { type: 'application/vnd.google-earth.kml+xml' }), fileBase() + '-lines.kml');
};

/* ── Keys ────────────────────────────────────────────────────────────── */
for (const [id, key] of [['keyBasemaps', KEY_BM], ['keyLds', KEY_LDS]]) {
  const el = $(id); el.value = localStorage.getItem(key) || '';
  el.onchange = () => {
    const v = el.value.trim(); v ? localStorage.setItem(key, v) : localStorage.removeItem(key);
    if (key === KEY_BM) { linzAttr = null; setBasemap(v ? 'linz' : 'esri'); basemaps.linz.redraw(); }
  };
}
$('aboutBtn').onclick = () => $('about').showModal();
map.on('moveend', save);

/* ── Start ───────────────────────────────────────────────────────────── */
let saved = null; try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (_) {}
load(saved || {});
renderStyle();
document.fonts.ready.then(() => placeBox());
