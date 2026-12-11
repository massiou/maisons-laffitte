/* Maisons-Laffitte en cartes : interface (carte plein écran, panneau à vues, feuille glissante sur mobile). */
{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';
const fmt = n => Number(n).toLocaleString('fr-FR');
const mobile = () => matchMedia('(max-width: 760px)').matches;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const darkMq = matchMedia('(prefers-color-scheme: dark)');
const setDark = () => document.documentElement.classList.toggle('dark', darkMq.matches);
setDark(); darkMq.addEventListener('change', setDark);
const L_ = id => LAYERS.find(l => l.id === id);
const nameOf = (p, L) => p.nom || p.name || p.equipement || p.libelle || (L ? L.label : 'Lieu');

let toastT;
function toast(msg, ms) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || 3600);
}
const bub = (name, color, soft) => `<span class="bub${soft ? ' soft' : ''}" style="--c:${esc(color)}">${icon(name, soft ? 18 : 18)}</span>`;

/* ---------- géométrie ---------- */
function dist(a, b) {
  const R = 6371e3, r = Math.PI / 180;
  const h = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function inGeom(p, g) {
  if (!g) return false;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some(rings => ringIn(p, rings[0]) && !rings.slice(1).some(h => ringIn(p, h)));
}
const walk = m => Math.max(1, Math.round(m * 1.3 / 75));
const distTxt = m => (m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km');
function bounds(g) {
  const cs = [];
  const walkC = c => (typeof c[0] === 'number' ? cs.push(c) : c.forEach(walkC));
  walkC(g.coordinates);
  return [[Math.min(...cs.map(c => c[0])), Math.min(...cs.map(c => c[1]))], [Math.max(...cs.map(c => c[0])), Math.max(...cs.map(c => c[1]))]];
}

/* ---------- carte ---------- */
const PLAN_STYLE = 'https://data.geopf.fr/annexes/ressources/vectorTiles/styles/PLAN.IGN/standard.json';
const WMTS = (layer, style, format) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=${encodeURIComponent(style)}&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=${format}`;
const FALLBACK_STYLE = { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap' } }, layers: [{ id: 'osm', type: 'raster', source: 'osm' }] };

const map = new maplibregl.Map({
  container: 'map', style: PLAN_STYLE, center: ML.centre, zoom: 13.4, minZoom: 11, maxZoom: 19.5,
  attributionControl: { compact: true, customAttribution: 'IGN-F/Géoplateforme · données publiques ouvertes · © contributeurs OpenStreetMap' }
});
map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: false }), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
let styleFailed = false, styleReady = false;
map.once('style.load', () => { styleReady = true; });
function fallbackStyle() {
  if (styleFailed || styleReady) return;
  styleFailed = true; map.setStyle(FALLBACK_STYLE); toast('Plan IGN indisponible : fond OpenStreetMap affiché.');
}
map.on('error', e => { if (!e.sourceId) fallbackStyle(); });
setTimeout(fallbackStyle, 10000);

const state = {};
const overlay = { fill: [], line: [], point: [] };
const LAYER_IDS = L => L.type === 'fill' ? [L.id + '-f', L.id + '-l'] : [L.id + (L.type === 'line' ? '-l' : '-s')];
const interactive = () => [...overlay.point, ...overlay.line, ...overlay.fill].filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');

// Pictogrammes ronds dessinés une fois, à partir des icônes Lucide
const iconDone = {};
function makeIcon(id, color, name) {
  if (iconDone[id]) return iconDone[id];
  return (iconDone[id] = (async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
      <circle cx="32" cy="34" r="23" fill="#0f1b2a" opacity=".18"/>
      <circle cx="32" cy="31" r="22" fill="${color}" stroke="#fff" stroke-width="4"/>
      <g transform="translate(19.5 18.5) scale(1.04)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</g></svg>`;
    const img = new Image(64, 64);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
    if (!map.hasImage(id)) map.addImage(id, ctx.getImageData(0, 0, 64, 64), { pixelRatio: 2 });
  })());
}

function beforeFor(kind) {
  if (kind === 'fill') return overlay.line[0] || overlay.point[0] || 'parcel-f';
  if (kind === 'line') return overlay.point[0] || 'parcel-f';
  return 'sel';
}
async function addToMap(L, data) {
  if (L.type === 'circle') {
    await makeIcon('ic-' + L.id, L.color, L.icon);
    if (L.id === 'arrets') await makeIcon('ic-arrets-train', '#d0202f', 'train-front');
  }
  if (map.getSource(L.id)) return;
  map.addSource(L.id, { type: 'geojson', data });
  if (L.type === 'fill') {
    const b = beforeFor('fill');
    map.addLayer({ id: L.id + '-f', type: 'fill', source: L.id, paint: { 'fill-color': L.fillColor || L.color, 'fill-opacity': L.opacity ?? 0.25 } }, b);
    map.addLayer({ id: L.id + '-l', type: 'line', source: L.id, paint: { 'line-color': L.color, 'line-width': 1, 'line-opacity': 0.6 } }, b);
    overlay.fill.push(L.id + '-f');
  } else if (L.type === 'line') {
    const paint = { 'line-color': L.color, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.8, 17, 5], 'line-opacity': 0.9 };
    if (L.dash) paint['line-dasharray'] = L.dash;
    map.addLayer({ id: L.id + '-l', type: 'line', source: L.id, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint }, beforeFor('line'));
    overlay.line.push(L.id + '-l');
  } else {
    const img = L.id === 'arrets'
      ? ['case', ['any', ['in', 'RER', ['get', 'modes']], ['in', 'Train', ['get', 'modes']]], 'ic-arrets-train', 'ic-arrets']
      : 'ic-' + L.id;
    map.addLayer({ id: L.id + '-s', type: 'symbol', source: L.id, layout: {
      'icon-image': img, 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.62, 14.5, 0.8, 17, 1],
      'icon-allow-overlap': true, 'icon-ignore-placement': true } }, beforeFor('point'));
    overlay.point.push(L.id + '-s');
  }
}

async function setLayer(L, on, quiet) {
  const s = state[L.id] || (state[L.id] = {});
  s.on = on;
  if (on && !s.data) {
    s.loading = true; refreshUI();
    try { s.data = await loadLayer(L); s.count = s.data.features.length; s.err = null; }
    catch (e) {
      s.err = L.etl ? 'après collecte' : 'indisponible'; s.on = false;
      if (!quiet) toast(L.label + ' : ' + (L.etl ? 'couche produite par la collecte hebdomadaire.' : L.src === 'OpenStreetMap' ? 'serveurs OpenStreetMap saturés, réessayez dans un moment.' : 'source momentanément indisponible.'), 5000);
    }
    s.loading = false;
  }
  if (s.on && s.data && !map.getSource(L.id)) await addToMap(L, s.data);
  for (const id of LAYER_IDS(L)) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', s.on ? 'visible' : 'none');
  refreshUI();
}

/* ---------- catégories ---------- */
const groupOn = g => g.layers.every(id => (state[id] || {}).on);
function renderChips() {
  $('#chips').innerHTML = GROUPS.map(g => {
    const c = L_(g.layers[0]).color;
    return `<button class="chip" type="button" data-g="${g.id}" style="--c:${esc(c)}" aria-pressed="${groupOn(g)}">${icon(g.icon, 17)}${esc(g.label)}</button>`;
  }).join('');
}
function toggleGroup(id) {
  const g = GROUPS.find(x => x.id === id);
  const on = !groupOn(g);
  g.layers.forEach(l => setLayer(L_(l), on));
  if (on) toast(g.label + ' affichés sur la carte', 1800);
}
$('#chips').addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) toggleGroup(b.dataset.g); });
function refreshUI() {
  document.querySelectorAll('[data-g]').forEach(b => {
    const g = GROUPS.find(x => x.id === b.dataset.g);
    b.setAttribute('aria-pressed', groupOn(g));
  });
  document.querySelectorAll('[data-layer]').forEach(inp => {
    const s = state[inp.dataset.layer] || {};
    inp.checked = !!s.on;
    const n = inp.closest('.lrow') && inp.closest('.lrow').querySelector('.n');
    if (n) { n.classList.toggle('err', !!s.err); n.textContent = s.loading ? '…' : s.err ? s.err : s.count != null ? fmt(s.count) : ''; }
  });
}

/* ---------- panneau et vues ---------- */
const sheet = $('#sheet'), body = $('#view'), head = $('#sheethead');
const stack = [];
let current = null;
function show(view, opt = {}) {
  if (current && !opt.replace) stack.push(current);
  current = view;
  head.innerHTML = (stack.length ? `<button class="icbtn" type="button" id="hb" aria-label="Retour">${icon('chevron-left', 22)}</button>` : '') +
    `<h2>${esc(view.title)}</h2><button class="icbtn" type="button" id="hx" aria-label="Réduire le panneau">${icon('x', 20)}</button>`;
  const b = $('#hb'); if (b) b.addEventListener('click', back);
  $('#hx').addEventListener('click', () => (mobile() ? snap('peek') : hidePanel(true)));
  // Conteneur neuf à chaque vue : les écouteurs et les réponses tardives d'une vue quittée ne touchent plus rien.
  const inner = document.createElement('div');
  inner.className = opt.back ? 'view-back' : 'view-in';
  body.replaceChildren(inner);
  body.scrollTop = 0;
  view.render(inner);
  hidePanel(false);
  if (mobile() && opt.snap) snap(opt.snap);
}
function back() {
  const v = stack.pop(); if (!v) return;
  if (current && current.onLeave) current.onLeave();
  current = null;
  show(v, { replace: true, back: true });
}
function goHome() { stack.length = 0; if (current && current.onLeave) current.onLeave(); current = null; show(HOME, { replace: true, snap: 'peek' }); }

// Bureau : panneau masquable
function hidePanel(h) {
  if (mobile()) return;
  sheet.classList.toggle('hidden', h);
  $('#reopen').hidden = !h;
  updatePadding();
}
$('#reopen').innerHTML = icon('layers', 18) + 'Afficher le panneau';
$('#reopen').addEventListener('click', () => hidePanel(false));

// Mobile : feuille glissante avec trois positions
let snapName = 'peek';
function snapY(name) {
  const H = sheet.offsetHeight;
  return name === 'full' ? 0 : name === 'half' ? Math.round(H * 0.42) : H - 126;
}
function snap(name) {
  if (!mobile()) return;
  snapName = name;
  sheet.style.setProperty('--y', snapY(name) + 'px');
  updatePadding();
}
(() => {
  let y0 = 0, t0 = 0, start = 0, dragging = false, moved = false;
  const down = e => {
    if (!mobile()) return;
    if (e.target.closest('button') && e.currentTarget !== $('#grab')) return;
    dragging = true; moved = false; y0 = e.clientY; t0 = performance.now();
    start = snapY(snapName); sheet.classList.add('dragging');
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = e => {
    if (!dragging) return;
    const dy = e.clientY - y0; if (Math.abs(dy) > 4) moved = true;
    sheet.style.setProperty('--y', Math.max(0, start + dy) + 'px');
  };
  const up = e => {
    if (!dragging) return;
    dragging = false; sheet.classList.remove('dragging');
    const dy = e.clientY - y0, v = dy / Math.max(1, performance.now() - t0);
    if (!moved) { snap(snapName === 'peek' ? 'half' : snapName === 'half' ? 'full' : 'peek'); return; }
    const y = start + dy, opts = ['full', 'half', 'peek'];
    let best = opts.reduce((a, b) => Math.abs(snapY(a) - y) < Math.abs(snapY(b) - y) ? a : b);
    if (v > 0.6) best = snapName === 'full' ? 'half' : 'peek';
    if (v < -0.6) best = snapName === 'peek' ? 'half' : 'full';
    snap(best);
  };
  for (const el of [$('#grab'), head]) {
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  $('#grab').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); snap(snapName === 'full' ? 'peek' : 'full'); } });
})();
function updatePadding() {
  if (!map.loaded()) return;
  if (mobile()) {
    const vis = sheet.offsetHeight - snapY(snapName);
    map.setPadding({ top: 120, bottom: Math.min(vis, innerHeight * 0.6), left: 0, right: 0 });
  } else {
    map.setPadding({ top: 70, bottom: 0, right: 0, left: sheet.classList.contains('hidden') ? 0 : sheet.offsetWidth + 16 });
  }
}
addEventListener('resize', () => { if (mobile()) snap(snapName); else { sheet.classList.remove('hidden'); updatePadding(); } });

/* ---------- vue : accueil ---------- */
const HOME = { title: 'Maisons-Laffitte', render(el) {
  el.innerHTML = `
    <div class="hero"><h1>La ville en un coup d’œil</h1>
      <p>Transports, écoles, santé, urbanisme, risques : cherchez une adresse ou touchez la carte.</p>
      <div class="stats" id="stats">
        <div class="stat"><b>–</b><span>habitants</span></div><div class="stat"><b>–</b><span>km²</span></div><div class="stat"><b>${LAYERS.length}</b><span>couches</span></div>
      </div></div>
    <div class="sec">Explorer</div>
    <div class="tiles">${GROUPS.map(g => `<button class="tile" type="button" data-g="${g.id}" style="--c:${esc(L_(g.layers[0]).color)}" aria-pressed="${groupOn(g)}">${bub(g.icon, L_(g.layers[0]).color)}${esc(g.label)}</button>`).join('')}
      <button class="tile" type="button" id="alllayers" style="--c:#12355b">${bub('layers', '#12355b', true)}Toutes les couches</button></div>
    <div class="sec">En direct</div>
    <div id="live"></div>
    <div class="sec">À propos</div>
    <div class="card"><ul class="list"><li><button type="button" id="gosrc">${bub('info', '#12355b', true)}<span class="t"><b>Sources des données</b><small>${LAYERS.length} couches, toutes publiques et ouvertes</small></span>${icon('chevron-right', 18)}</button></li></ul></div>
    <p class="foot">Données : IGN, Géoportail de l’urbanisme, Géorisques, Île-de-France Mobilités, Éducation nationale, ministère des Sports, Géo’DAE, Hub’Eau, DVF, INSEE, © contributeurs OpenStreetMap. Icônes Lucide.</p>`;
  el.querySelector('.tiles').addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) toggleGroup(b.dataset.g); });
  $('#alllayers').addEventListener('click', () => show(LAYERS_VIEW, { snap: 'full' }));
  $('#gosrc').addEventListener('click', () => show(SOURCES_VIEW, { snap: 'full' }));
  commune().then(c => {
    const p = c.features[0].properties, st = document.getElementById('stats');
    if (st && p.population) st.children[0].querySelector('b').textContent = fmt(p.population);
    if (st && p.surface) st.children[1].querySelector('b').textContent = (p.surface / 100).toFixed(2).replace('.', ',');
  }).catch(() => {});
  renderLive(document.getElementById('live'));
} };

/* ---------- vue : couches ---------- */
const LAYERS_VIEW = { title: 'Couches', render(el) {
  const themes = {};
  for (const L of LAYERS) (themes[L.theme] = themes[L.theme] || []).push(L);
  const ortho = map.getLayer('ortho') && map.getLayoutProperty('ortho', 'visibility') === 'visible';
  const cad = map.getLayer('cadastre') && map.getLayoutProperty('cadastre', 'visibility') === 'visible';
  el.innerHTML = `
    <div class="card"><h3>${bub('map', '#12355b', true)}Fond de carte</h3>
      <div class="row"><div class="seg" role="group" aria-label="Fond de carte"><button type="button" data-fond="plan" aria-pressed="${!ortho}">Plan IGN</button><button type="button" data-fond="photo" aria-pressed="${ortho}">Photo aérienne</button></div></div>
      <div class="lrow" style="margin-top:6px"><span class="t"><b>Cadastre</b><small>Contours des parcelles, à partir du zoom de quartier</small></span><label class="switch" style="--c:#12355b"><input type="checkbox" id="cad" ${cad ? 'checked' : ''} aria-label="Cadastre"><i></i></label></div></div>
    ${Object.entries(themes).map(([t, ls]) => `<div class="sec">${esc(t)}</div><div class="card">${ls.map(L => `
      <div class="lrow">${bub(L.icon, L.color, true)}<span class="t"><b>${esc(L.label)}</b><small>${esc(L.src)}</small></span><span class="n"></span>
        <label class="switch" style="--c:${esc(L.color)}"><input type="checkbox" data-layer="${L.id}" aria-label="${esc(L.label)}"><i></i></label></div>`).join('')}</div>`).join('')}`;
  el.addEventListener('change', e => {
    const id = e.target.dataset.layer;
    if (id) setLayer(L_(id), e.target.checked);
    if (e.target.id === 'cad') setCadastre(e.target.checked);
  });
  el.querySelectorAll('[data-fond]').forEach(b => b.addEventListener('click', () => {
    setFond(b.dataset.fond);
    el.querySelectorAll('[data-fond]').forEach(x => x.setAttribute('aria-pressed', x === b));
  }));
  refreshUI();
} };
function setFond(f) {
  if (map.getLayer('ortho')) map.setLayoutProperty('ortho', 'visibility', f === 'photo' ? 'visible' : 'none');
  $('#basemap').setAttribute('aria-pressed', f === 'photo');
}
function setCadastre(on) { if (map.getLayer('cadastre')) map.setLayoutProperty('cadastre', 'visibility', on ? 'visible' : 'none'); }

/* ---------- vue : lieu ---------- */
function placeView(f, L, at) {
  const p = f.properties;
  const ll = f.geometry.type === 'Point' ? f.geometry.coordinates : at;
  const [title, rows] = L.popup(p);
  select(ll);
  return { title: L.label, render(el) {
    const rws = rows.filter(([, v]) => v !== '' && v !== null && v !== undefined && !(typeof v === 'number' && isNaN(v)));
    el.innerHTML = `
      <div class="hero" style="display:flex;gap:12px;align-items:center">${bub(L.icon, L.color)}<div><h1 style="font-size:21px">${esc(title)}</h1><p>${esc(L.label)}</p></div></div>
      ${rws.length ? `<div class="card"><dl class="kv">${rws.map(([k, v]) => {
        const val = v && typeof v === 'object' && v.href ? (safeUrl(v.href) ? `<a href="${esc(v.href)}" target="_blank" rel="noopener">${esc(v.text)} ${icon('arrow-up-right', 14).replace('class="ic"', 'class="ic" style="display:inline;vertical-align:-2px"')}</a>` : '') : esc(v);
        return val ? `<dt>${esc(k)}</dt><dd>${val}</dd>` : '';
      }).join('')}</dl></div>` : ''}
      <div class="row" style="margin:4px 0 12px">
        <a class="btn" href="https://www.google.com/maps/dir/?api=1&destination=${ll[1]},${ll[0]}&travelmode=walking" target="_blank" rel="noopener">${icon('navigation', 18)}Itinéraire</a>
        <button class="btn ghost" type="button" id="toaddr">${icon('house', 18)}Tout sur cet endroit</button>
      </div>
      <p class="note">Source : <a href="${esc(safeUrl(L.url))}" target="_blank" rel="noopener">${esc(L.src)}</a> · ${esc(L.lic)}</p>`;
    $('#toaddr').addEventListener('click', () => addressView(ll[0], ll[1], null, { fromClick: true }));
  }, onLeave: () => select(null) };
}
function openPlace(f, L, at) {
  const v = placeView(f, L, at);
  const ll = f.geometry.type === 'Point' ? f.geometry.coordinates : at;
  map.flyTo({ center: ll, zoom: Math.max(map.getZoom(), 16), speed: 1.3, curve: 1.4, essential: true });
  show(v, { snap: 'half' });
}

// Sélection : anneau qui pulse autour du lieu choisi
let pulseRaf = null;
function select(ll) {
  if (!map.getSource('sel')) return;
  map.getSource('sel').setData(fc(ll ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: ll } }] : []));
  cancelAnimationFrame(pulseRaf);
  if (!ll || reduced) return;
  const t0 = performance.now();
  const tick = t => {
    const k = ((t - t0) % 1600) / 1600;
    map.setPaintProperty('sel', 'circle-radius', 18 + k * 16);
    map.setPaintProperty('sel', 'circle-stroke-opacity', 1 - k);
    pulseRaf = requestAnimationFrame(tick);
  };
  pulseRaf = requestAnimationFrame(tick);
}

/* ---------- vue : adresse ---------- */
const NEAR = [
  { id: 'ecoles', label: 'École maternelle', pick: p => p.type === 'Ecole' && p.maternelle },
  { id: 'ecoles', label: 'École élémentaire', pick: p => p.type === 'Ecole' && p.elementaire },
  { id: 'ecoles', label: 'Collège', pick: p => /Coll/.test(p.type) },
  { id: 'ecoles', label: 'Lycée', pick: p => /Lyc/.test(p.type) },
  { id: 'arrets', label: 'Arrêt de transport', pick: () => true, sub: p => JSON.parse(p.lignes || '[]').map(l => l.mode + ' ' + l.nom).join(' · ') },
  { id: 'dae', label: 'Défibrillateur', pick: () => true, sub: p => p.acces },
  { id: 'pharmacies', label: 'Pharmacie', pick: () => true },
  { id: 'jeux', label: 'Aire de jeux', pick: () => true },
  { id: 'irve', label: 'Borne de recharge', pick: () => true, sub: p => p.kw ? p.kw + ' kW' : '' },
  { id: 'sport', label: 'Équipement sportif', pick: () => true, sub: p => p.type }
];
function nearest(data, pick, ll) {
  let best = null, bd = Infinity;
  for (const f of data.features) {
    if (f.geometry.type !== 'Point' || !pick(f.properties)) continue;
    const d = dist(ll, f.geometry.coordinates);
    if (d < bd) { bd = d; best = f; }
  }
  return best ? { f: best, d: bd } : null;
}
let pin;
function setParcel(f) {
  if (!map.getSource('parcel')) return;
  map.getSource('parcel').setData(fc(f ? [f] : []));
}
function addressView(lon, lat, label, opt = {}) {
  const ll = [lon, lat];
  if (pin) pin.remove();
  const el0 = document.createElement('div'); el0.className = 'pin'; el0.innerHTML = '<i></i>';
  pin = new maplibregl.Marker({ element: el0, anchor: 'bottom' }).setLngLat(ll).addTo(map);
  select(null); setParcel(null);
  if (map.getSource('iso')) map.getSource('iso').setData(fc([]));
  map.flyTo({ center: ll, zoom: Math.max(map.getZoom(), 17), speed: 1.3, curve: 1.4, essential: true });
  try { history.replaceState(null, '', '#adresse-' + lon.toFixed(5).replace('.', '_') + '-' + lat.toFixed(5).replace('.', '_')); } catch (e) {}
  const view = { title: 'Adresse', render: el => renderAddress(el, lon, lat, label, opt), onLeave: () => { if (pin) pin.remove(); pin = null; setParcel(null); if (map.getSource('iso')) map.getSource('iso').setData(fc([])); } };
  const replace = current && current.title === 'Adresse';
  show(view, { snap: 'half', replace });
}

async function renderAddress(el, lon, lat, label, opt) {
  const ll = [lon, lat];
  el.innerHTML = '<div class="skel" style="width:70%;height:22px"></div><div class="skel" style="width:45%"></div><div class="skel" style="height:90px;border-radius:18px"></div><div class="skel" style="height:140px;border-radius:18px"></div>';
  const ok = r => (r && r.status === 'fulfilled' ? r.value : null);
  const [rev, ban, autour, zone, sup, presc, info, risk, cat, com] = await Promise.allSettled([
    label ? Promise.resolve(null) : Q.reverse(lon, lat),
    opt.cle ? Q.banLookup(opt.cle) : Promise.resolve(null),
    Q.parcellesAutour(lon, lat, 35), Q.gpuPoint('zone-urba', lon, lat), Q.gpuPoint('assiette-sup-s', lon, lat),
    Q.gpuPoint('prescription-surf', lon, lat), Q.gpuPoint('info-surf', lon, lat), Q.risques(lon, lat), once('catnat', Q.catnat), commune()
  ]);
  if (!el.isConnected) return; // l'utilisateur est passé à autre chose
  if (!label) { const r = ok(rev); label = r && r.features && r.features[0] ? r.features[0].properties.label : `Point ${lat.toFixed(5)}, ${lon.toFixed(5)}`; }
  const c = ok(com), dedans = c ? inGeom(ll, c.features[0].geometry) : true;

  // Parcelle : base adresse si elle la connaît, sinon parcelle la plus proche de l'entrée (hors voies)
  let cands = [], source = '';
  const b = ok(ban);
  if (b && b.parcelles && b.parcelles.length) {
    const got = await Promise.allSettled(b.parcelles.slice(0, 3).map(id => Q.parcelleParId(id)));
    if (!el.isConnected) return;
    cands = got.map(ok).filter(x => x && x.features && x.features[0]).map(x => x.features[0]);
    source = 'Parcelle rattachée à l’adresse dans la Base Adresse Nationale.';
  }
  if (!cands.length && ok(autour) && ok(autour).features) {
    const ranked = classerParcelles(ok(autour).features, lon, lat);
    const contient = ranked.find(r => r.dist === 0 && !r.voie);
    cands = (opt.fromClick && contient ? [contient, ...ranked.filter(r => r !== contient)] : ranked).filter(r => !r.voie).slice(0, 3).map(r => r.f);
    source = opt.fromClick && contient ? 'Parcelle sous le point touché.' : 'Parcelle la plus proche de l’entrée (les voies sont écartées). Vérifiez le contour rouge sur la carte.';
  }
  const parcelTxt = f => `Parcelle ${f.properties.section} ${f.properties.numero} · ${fmt(f.properties.contenance)} m²`;

  const z = ok(zone) && ok(zone).features ? ok(zone).features.map(f => f.properties) : [];
  const sups = ok(sup) && ok(sup).features ? ok(sup).features.map(f => f.properties) : [];
  const pr = ok(presc) && ok(presc).features ? [...new Set(ok(presc).features.map(f => f.properties.libelle).filter(Boolean))] : [];
  const inf = ok(info) && ok(info).features ? ok(info).features.map(f => f.properties) : [];
  const ppri = sups.filter(s => s.suptype === 'pm1');
  const mh = sups.filter(s => /^ac[12]$/.test(s.suptype));
  const bruit = inf.filter(i => String(i.typeinf) === '14');
  const r = ok(risk);
  const risques = r ? [...Object.values(r.risquesNaturels || {}), ...Object.values(r.risquesTechnologiques || {})].filter(x => x && x.present) : [];
  const statut = s => { s = String(s || '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };

  const m1 = String(label).match(/^(.*?),?\s+(\d{5}\s+.*)$/);
  let h = `<div class="addr-hero"><h1>${esc(m1 ? m1[1] : label)}</h1>${m1 ? `<p class="muted" style="margin:2px 0 0;font-weight:600">${esc(m1[2])}</p>` : ''}
    <p class="sub" id="parcelsub">${cands[0] ? esc(parcelTxt(cands[0])) : 'Parcelle non trouvée'}</p>
    ${cands.length > 1 ? `<div class="row small" style="margin-top:6px" id="altparc"><span class="muted">Autres parcelles proches :</span>${cands.map((f, i) => `<button type="button" class="pill${i === 0 ? ' info' : ''}" data-i="${i}">${esc(f.properties.section + ' ' + f.properties.numero)}</button>`).join('')}</div>` : ''}
    ${source ? `<p class="note">${esc(source)}</p>` : ''}
    <div class="facts">
      ${!dedans ? '<span class="pill alerte">Hors de Maisons-Laffitte</span>' : ''}
      ${z[0] ? `<span class="pill info">Zone ${esc(z[0].libelle)}</span>` : ''}
      ${ppri.some(s => /Seine/i.test(s.nomass)) ? `<span class="pill alerte">${icon('waves', 14)}Zone inondable (PPRI)</span>` : ''}
      ${ppri.some(s => /cavit/i.test(s.nomass)) ? '<span class="pill alerte">Anciennes carrières</span>' : ''}
      ${mh.length ? `<span class="pill">${icon('castle', 14)}Abords protégés</span>` : ''}
      ${bruit.length ? `<span class="pill">${icon('volume-2', 14)}Secteur bruyant</span>` : ''}
    </div></div>`;

  h += `<div class="card"><h3>${bub('scroll-text', '#7a5c3e', true)}Urbanisme</h3>`;
  if (z.length) {
    h += `<p style="margin:0 0 6px"><b>Zone ${esc(z[0].libelle)}</b>${z[0].libelong ? ' · ' + esc(z[0].libelong) : ''}</p>`;
    if (safeUrl(z[0].urlfic)) h += `<p style="margin:0 0 8px"><a href="${esc(z[0].urlfic)}" target="_blank" rel="noopener">Lire le règlement de la zone</a></p>`;
  } else h += '<p class="muted" style="margin:0 0 6px">Zonage du PLU non trouvé à ce point.</p>';
  if (mh.length) h += `<p class="small" style="margin:6px 0"><span class="muted">Protection patrimoniale :</span> ${esc([...new Set(mh.map(s => s.nomsuplitt || s.nomass))].slice(0, 3).join(' ; '))}</p>`;
  if (bruit.length) h += `<p class="small" style="margin:6px 0"><span class="muted">Bruit :</span> ${esc(bruit[0].libelle)}</p>`;
  if (pr.length) h += `<p class="small" style="margin:6px 0"><span class="muted">Prescriptions :</span> ${esc(pr.slice(0, 6).join(' ; '))}</p>`;
  h += `<p class="note"><a href="https://www.geoportail-urbanisme.gouv.fr/map/#tile=1&lon=${lon}&lat=${lat}&zoom=18" target="_blank" rel="noopener">Ouvrir sur le Géoportail de l’urbanisme</a></p></div>`;

  h += `<div class="card"><h3>${bub('shield-alert' in ICONS ? 'shield-alert' : 'waves', '#1f6fb2', true)}Risques</h3>`;
  if (r) {
    h += risques.length ? '<dl class="kv">' + risques.map(x => {
      const st = x.libelleStatutAdresse || x.libelleStatutCommune || '';
      const fort = /existant|moyen|fort|élevé|significatif/i.test(st) && !/non connu|faible/i.test(st);
      return `<dt>${fort ? '<span style="color:var(--warn)">●</span> ' : ''}${esc(x.libelle)}</dt><dd>${esc(statut(x.libelleStatutAdresse || x.libelleStatutCommune))}</dd>`;
    }).join('') + '</dl>' : '<span class="pill ok">Aucun risque recensé à cette adresse</span>';
    if (safeUrl(r.url)) h += `<p class="note"><a href="${esc(r.url)}" target="_blank" rel="noopener">Rapport complet sur Géorisques</a></p>`;
  } else h += '<p class="muted">Géorisques ne répond pas pour le moment.</p>';
  const cn = ok(cat);
  if (cn && cn.results) h += `<p class="note">${cn.results} arrêtés de catastrophe naturelle pour la commune depuis 1982.</p>`;
  h += '</div>';

  h += `<div class="card"><h3>${bub('footprints', '#0f8a5f', true)}À pied d’ici</h3>
    <div class="row"><div class="seg" id="isoseg" role="group" aria-label="Zone accessible à pied"><button type="button" data-m="5" aria-pressed="false">5 min</button><button type="button" data-m="10" aria-pressed="false">10 min</button><button type="button" data-m="15" aria-pressed="false">15 min</button></div></div>
    <p class="note">Affiche sur la carte la zone accessible à pied, par le réseau des rues (IGN).</p></div>`;
  h += `<div class="card"><h3>${bub('map-pin', '#d0202f', true)}Le plus proche</h3><ul class="list" id="near"><li><div><span class="t"><small>Calcul en cours…</small></span></div></li></ul>
    <p class="note">Distances à vol d’oiseau, temps de marche estimé. La carte scolaire n’est pas publiée : l’école la plus proche n’est pas forcément celle du secteur.</p></div>`;
  h += '<div class="card" id="prixcard" hidden></div>';
  el.innerHTML = h;

  const pickParcel = i => {
    const f = cands[i]; if (!f) return;
    setParcel(f);
    document.getElementById('parcelsub').textContent = parcelTxt(f);
    el.querySelectorAll('#altparc [data-i]').forEach(b2 => b2.classList.toggle('info', +b2.dataset.i === i));
    showPrix(f);
  };
  setParcel(cands[0] || null);
  const alt = document.getElementById('altparc');
  if (alt) alt.addEventListener('click', e => { const b2 = e.target.closest('[data-i]'); if (b2) { pickParcel(+b2.dataset.i); map.fitBounds(bounds(cands[+b2.dataset.i].geometry), { padding: 80, maxZoom: 18.5 }); } });
  document.getElementById('isoseg').addEventListener('click', async e => {
    const b2 = e.target.closest('[data-m]'); if (!b2) return;
    const on = b2.getAttribute('aria-pressed') !== 'true';
    el.querySelectorAll('#isoseg button').forEach(x => x.setAttribute('aria-pressed', on && x === b2));
    if (!on) { map.getSource('iso').setData(fc([])); return; }
    try {
      const j = await Q.isochrone(lon, lat, +b2.dataset.m);
      map.getSource('iso').setData(fc([{ type: 'Feature', properties: {}, geometry: j.geometry }]));
      map.fitBounds(bounds(j.geometry), { padding: 40, duration: 900 });
    } catch (err) { toast('Calcul d’itinéraire indisponible pour le moment.'); }
  });

  // Plus proches (couches chargées sans les afficher)
  const ids = [...new Set(NEAR.map(n => n.id))];
  const datas = await Promise.allSettled(ids.map(id => loadLayer(L_(id))));
  if (!el.isConnected) return;
  const byId = {}; ids.forEach((id, i) => { if (datas[i].status === 'fulfilled') byId[id] = datas[i].value; });
  const found = [];
  for (const n of NEAR) {
    const d = byId[n.id]; if (!d) continue;
    const res = nearest(d, n.pick, ll); if (res) found.push({ n, ...res });
  }
  const near = document.getElementById('near');
  if (near) {
    near.innerHTML = found.map((x, i) => {
      const L = L_(x.n.id), p = x.f.properties, sub = x.n.sub ? x.n.sub(p) : '';
      return `<li><button type="button" data-k="${i}">${bub(L.icon, L.color)}<span class="t"><b>${esc(nameOf(p, L))}</b><small>${esc(x.n.label)}${sub ? ' · ' + esc(sub) : ''}</small></span><span class="d">${distTxt(x.d)}<br>${walk(x.d)} min</span></button></li>`;
    }).join('') || '<li><div><span class="t"><small>Données indisponibles.</small></span></div></li>';
    near.addEventListener('click', e => { const b2 = e.target.closest('[data-k]'); if (b2) { const x = found[+b2.dataset.k]; openPlace(x.f, L_(x.n.id)); } });
  }
  showPrix(cands[0]);

  async function showPrix(parcel) {
    const card = document.getElementById('prixcard'); if (!card) return;
    try {
      const dvf = await loadLayer(L_('dvf'));
      const pt0 = parcel ? centroid(parcel.geometry) : ll;
      const s = dvf.features.find(f => inGeom(pt0, f.geometry));
      if (!s) { card.hidden = true; return; }
      const q2 = s.properties;
      card.hidden = false;
      card.innerHTML = `<h3>${bub('euro', '#9f1239', true)}Prix de vente du secteur</h3>
        ${q2.prix_m2 ? `<p class="big">${fmt(Math.round(q2.prix_m2))} €/m²</p><p class="note">Médiane de ${esc(q2.n_ventes)} ventes, section ${esc(q2.section)}, ${esc(q2.periode)} (DVF).${q2.prix_m2_appart ? ' Appartements : ' + fmt(q2.prix_m2_appart) + ' €/m².' : ''}${q2.prix_m2_maison ? ' Maisons : ' + fmt(q2.prix_m2_maison) + ' €/m².' : ''}</p>`
          : `<p class="muted" style="margin:0">Trop peu de ventes dans la section ${esc(q2.section)} (${esc(q2.n_ventes)}) pour publier un prix fiable.</p>`}`;
    } catch (e) { card.hidden = true; }
  }
}
function centroid(g) {
  const ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
  return [ring.reduce((s, c) => s + c[0], 0) / ring.length, ring.reduce((s, c) => s + c[1], 0) / ring.length];
}

/* ---------- vue : sources ---------- */
const SOURCES_VIEW = { title: 'Sources des données', render(el) {
  const s = id => state[id] || {};
  el.innerHTML = `
    <p class="muted" style="margin:0 0 12px">Toutes les couches viennent de données publiques ouvertes, figées chaque semaine par la collecte ou interrogées en direct.</p>
    <div class="row" style="margin-bottom:12px"><button class="btn ghost" type="button" id="countall">${icon('sparkles', 18)}Compter les objets de chaque couche</button></div>
    <div class="card"><ul class="list">${LAYERS.map(L => `<li><div>${bub(L.icon, L.color, true)}<span class="t"><b>${esc(L.label)}</b><small><a href="${esc(safeUrl(L.url))}" target="_blank" rel="noopener">${esc(L.src)}</a> · ${esc(L.lic)}</small></span><span class="d">${s(L.id).err ? esc(s(L.id).err) : s(L.id).count != null ? fmt(s(L.id).count) : ''}</span></div></li>`).join('')}</ul></div>
    <div class="card"><h3>${bub('info', '#12355b', true)}Aussi utilisés</h3><p class="small" style="margin:0">Fonds de plan, adresses, isochrones et cadastre : IGN (Géoplateforme). Risques à l’adresse : Géorisques. Seine et eau potable : Hub’Eau. Horaires en temps réel : PRIM, Île-de-France Mobilités.</p></div>
    <div class="card"><h3>${bub('triangle-alert', '#b45309', true)}Pas encore ouvert</h3><p class="small" style="margin:0">Calendrier de collecte des déchets, carte scolaire, arbres de la ville, stationnement, travaux, agenda municipal, marchés. La commune ne publie aucun jeu de données sur data.gouv.fr.</p></div>`;
  $('#countall').addEventListener('click', async () => {
    $('#countall').textContent = 'Chargement…';
    await Promise.allSettled(LAYERS.map(async L => {
      const st = state[L.id] || (state[L.id] = {});
      if (st.data) return;
      try { st.data = await loadLayer(L); st.count = st.data.features.length; st.err = null; } catch (e) { st.err = L.etl ? 'après collecte' : 'indisponible'; }
    }));
    if (current === SOURCES_VIEW) show(SOURCES_VIEW, { replace: true });
  });
} };

/* ---------- en direct ---------- */
function prefs() { try { return JSON.parse(localStorage.getItem('ml-prefs') || '{}'); } catch (e) { return {}; } }
function savePrefs(p) { try { localStorage.setItem('ml-prefs', JSON.stringify(p)); } catch (e) {} }
function spark(vals) {
  if (vals.length < 2) return '';
  const W = 340, H = 64, min = Math.min(...vals), max = Math.max(...vals), rg = (max - min) || 1;
  const pts = vals.map((v, i) => [(i / (vals.length - 1) * W).toFixed(1), (H - 6 - (v - min) / rg * (H - 14)).toFixed(1)]);
  const line = pts.map(p => p.join(',')).join(' ');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="sg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#1f6fb2" stop-opacity=".28"/><stop offset="1" stop-color="#1f6fb2" stop-opacity="0"/></linearGradient></defs><polygon points="0,${H} ${line} ${W},${H}" fill="url(#sg)"/><polyline points="${line}" fill="none" stroke="#1f6fb2" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}
const ago = d => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : new Date(d).toLocaleDateString('fr-FR'); };
function renderLive(box) {
  box.innerHTML = `
    <div class="card" id="c-seine"><h3>${bub('waves', '#1f6fb2', true)}Niveau de la Seine</h3><div class="skel"></div></div>
    <div class="card" id="c-tc"><h3>${bub('train-front', '#d0202f', true)}Prochains départs</h3><div class="skel"></div></div>
    <div class="card" id="c-eau"><h3>${bub('droplet', '#0284c7', true)}Eau du robinet</h3><div class="skel"></div></div>`;
  const put = (id, html) => { const c = document.getElementById(id); if (c) c.innerHTML = c.querySelector('h3').outerHTML + html; };

  Q.seine().then(j => {
    const d = (j.data || []).filter(o => Date.now() - new Date(o.date_obs) < 48 * 3600e3).reverse();
    const last = d[d.length - 1]; if (!last) throw new Error('vide');
    const delta = last.resultat_obs - d[0].resultat_obs;
    const trend = Math.abs(delta) < 20 ? ['Stable', ''] : delta > 0 ? ['En hausse', 'alerte'] : ['En baisse', 'ok'];
    put('c-seine', `<div class="row" style="justify-content:space-between"><span class="big">${(last.resultat_obs / 1000).toFixed(2).replace('.', ',')} m</span><span class="pill ${trend[1]}">${trend[0]} · ${delta > 0 ? '+' : ''}${Math.round(delta / 10)} cm en 48 h</span></div>
      ${spark(d.map(o => o.resultat_obs))}
      <p class="note">${esc(SEINE.nom)}, relevé ${esc(ago(last.date_obs))}. <a href="https://www.vigicrues.gouv.fr/" target="_blank" rel="noopener">Vigilance crues</a></p>`);
  }).catch(() => put('c-seine', '<p class="muted small" style="margin:0">Mesures indisponibles pour le moment (Hub’Eau).</p>'));

  Q.eau().then(j => {
    const rows = j.data || []; if (!rows.length) throw new Error('vide');
    const date = rows[0].date_prelevement, same = rows.filter(x => x.date_prelevement === date);
    const keep = /nitrates|chlore libre|titre hydrotim|escherichia|coliformes/i;
    const conf = rows[0].conformite_limites_bact_prelevement === 'C' && rows[0].conformite_limites_pc_prelevement === 'C';
    put('c-eau', `<div class="row"><span class="pill ${conf ? 'ok' : 'alerte'}">${conf ? 'Conforme' : 'Voir le détail'}</span><span class="muted small">prélèvement du ${new Date(date).toLocaleDateString('fr-FR')}</span></div>
      <dl class="kv" style="margin-top:8px">${same.filter(x => keep.test(x.libelle_parametre)).slice(0, 5).map(x => `<dt>${esc(x.libelle_parametre)}</dt><dd>${esc(x.resultat_alphanumerique)} ${esc(x.libelle_unite && x.libelle_unite !== 'SANS OBJET' ? x.libelle_unite : '')}</dd>`).join('')}</dl>
      <p class="note">${esc(rows[0].conclusion_conformite_prelevement || '')} Contrôle sanitaire de l’ARS, via Hub’Eau.</p>`);
  }).catch(() => put('c-eau', '<p class="muted small" style="margin:0">Résultats indisponibles pour le moment.</p>'));

  loadLayer(L_('arrets')).then(arrets => {
    const stops = arrets.features.map(f => f.properties).sort((a, b) => /RER|Train/.test(b.modes) - /RER|Train/.test(a.modes) || a.nom.localeCompare(b.nom, 'fr'));
    const pf = prefs();
    put('c-tc', `<label class="field">Arrêt<select id="stop">${stops.map((s, i) => `<option value="${i}" ${pf.stop === s.nom ? 'selected' : ''}>${esc(s.nom)} · ${esc(s.modes)}</option>`).join('')}</select></label>
      <details ${pf.key || pf.proxy ? '' : 'open'}><summary>Clé d’accès PRIM ${pf.key ? '(enregistrée)' : ''}</summary>
        <p class="note">Les horaires en temps réel d’Île-de-France Mobilités demandent une clé gratuite (prim.iledefrance-mobilites.fr). Elle reste dans votre navigateur.</p>
        <label class="field">Clé API<input id="pkey" type="password" value="${esc(pf.key || '')}" autocomplete="off"></label>
        <label class="field">Relais (facultatif)<input id="pproxy" type="url" placeholder="https://…" value="${esc(pf.proxy || '')}"></label></details>
      <div class="row" style="margin-top:10px"><button class="btn" type="button" id="go">${icon('clock', 18)}Afficher les départs</button></div><div id="deps"></div>`);
    const go = async () => {
      const s = stops[+$('#stop').value];
      const key = $('#pkey').value.trim(), proxy = $('#pproxy').value.trim().replace(/\/$/, '');
      savePrefs({ stop: s.nom, key, proxy });
      if (!key && !proxy) { $('#deps').innerHTML = '<p class="note">Ajoutez votre clé PRIM, ou l’adresse d’un relais qui la détient.</p>'; return; }
      $('#deps').innerHTML = '<div class="skel"></div><div class="skel"></div>';
      const lignes = JSON.parse(s.lignes || '[]');
      const refs = [...new Set(s.ids.split(',').map(monitoringRef).filter(Boolean))];
      const res = await Promise.allSettled(refs.map(r2 => Q.passages(r2, key, proxy)));
      const visits = [];
      for (const x of res) {
        if (x.status !== 'fulfilled') continue;
        for (const dl of (((x.value || {}).Siri || {}).ServiceDelivery || {}).StopMonitoringDelivery || []) for (const v of (dl.MonitoredStopVisit || [])) {
          const mvj = v.MonitoredVehicleJourney || {}, call = mvj.MonitoredCall || {};
          const t = call.ExpectedDepartureTime || call.ExpectedArrivalTime || call.AimedDepartureTime || call.AimedArrivalTime;
          const lid = (((mvj.LineRef && mvj.LineRef.value) || '').match(/C\d+/) || [''])[0];
          const l = lignes.find(x2 => x2.id.endsWith(lid));
          const dest = (mvj.DestinationName && mvj.DestinationName[0] && mvj.DestinationName[0].value) || '';
          if (t) visits.push({ t: new Date(t), ligne: l ? l.nom : lid, mode: l ? l.mode : '', dest });
        }
      }
      if (!visits.length) { $('#deps').innerHTML = `<p class="note">${res.some(x => x.status === 'rejected') ? 'Pas de réponse de PRIM (clé invalide, ou navigateur bloqué : utilisez un relais).' : 'Aucun départ annoncé pour le moment.'}</p>`; return; }
      visits.sort((a, b) => a.t - b.t);
      $('#deps').innerHTML = '<ul class="dep">' + visits.slice(0, 10).map(v => {
        const m = Math.max(0, Math.round((v.t - Date.now()) / 60000));
        return `<li><span class="ln" style="background:${/RER|Train/.test(v.mode) ? '#d0202f' : '#12355b'}">${esc(v.ligne)}</span><span class="to">${esc(v.dest)}</span><span class="in">${m < 1 ? 'à quai' : m + ' min'}</span></li>`;
      }).join('') + '</ul>';
    };
    $('#go').addEventListener('click', go);
    if (pf.key || pf.proxy) go();
  }).catch(() => put('c-tc', '<p class="muted small" style="margin:0">Liste des arrêts indisponible pour le moment.</p>'));
}

/* ---------- recherche ---------- */
const KIND = { housenumber: 'Adresse', street: 'Rue', locality: 'Lieu-dit', municipality: 'Commune' };
const q = $('#q'), sugg = $('#sugg'), clearB = $('#clear');
clearB.innerHTML = icon('x', 18);
let items = [], sel = -1, qT;
function localMatches(t) {
  const n = t.toLowerCase(), out = [];
  for (const L of LAYERS) {
    const s = state[L.id]; if (!s || !s.data || L.type === 'fill') continue;
    for (const f of s.data.features) {
      const name = f.properties.nom || f.properties.name;
      if (name && f.geometry.type === 'Point' && String(name).toLowerCase().includes(n)) out.push({ label: name, sub: L.label, L, f });
      if (out.length > 3) return out;
    }
  }
  return out;
}
function renderSugg() {
  sugg.hidden = !items.length;
  sugg.innerHTML = items.map((it, i) => `<li role="option" aria-selected="${i === sel}" data-i="${i}">${it.L ? bub(it.L.icon, it.L.color) : bub('map-pin', '#12355b', true)}<span><b>${esc(it.label)}</b><small>${esc(it.sub)}</small></span></li>`).join('');
}
q.addEventListener('input', () => {
  clearTimeout(qT);
  clearB.hidden = !q.value;
  const t = q.value.trim();
  if (t.length < 3) { items = []; renderSugg(); return; }
  qT = setTimeout(async () => {
    const loc = localMatches(t);
    let api = [];
    try {
      const j = await Q.search(/maisons/i.test(t) ? t : t + ' Maisons-Laffitte');
      api = (j.results || []).filter(r2 => /maisons-laffitte/i.test(r2.city || r2.fulltext || ''))
        .map(r2 => ({ label: r2.fulltext.replace(/, 78600 Maisons-Laffitte$/, ''), full: r2.fulltext, sub: KIND[r2.kind] || (r2.kind ? r2.kind.charAt(0).toUpperCase() + r2.kind.slice(1) : 'Adresse'), lon: r2.x, lat: r2.y, kind: r2.kind }));
    } catch (e) {}
    items = [...loc, ...api].slice(0, 8); sel = -1; renderSugg();
  }, 200);
});
q.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); renderSugg(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); renderSugg(); e.preventDefault(); }
  if (e.key === 'Escape') { items = []; renderSugg(); }
});
q.addEventListener('blur', () => setTimeout(() => { items = []; renderSugg(); }, 200));
clearB.addEventListener('click', () => { q.value = ''; clearB.hidden = true; items = []; renderSugg(); q.focus(); });
sugg.addEventListener('pointerdown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); choose(items[+li.dataset.i]); } });
$('#search').addEventListener('submit', async e => {
  e.preventDefault();
  if (items.length) return choose(items[Math.max(0, sel)]);
  try {
    const j = await Q.geocode(q.value);
    const f = j.features && j.features[0];
    if (f) choose({ label: f.properties.label, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], cle: f.properties.id, kind: 'housenumber' });
    else toast('Adresse introuvable à Maisons-Laffitte.');
  } catch (err) { toast('Recherche indisponible pour le moment.'); }
});
async function choose(it) {
  if (!it) return;
  items = []; renderSugg(); q.value = it.full || it.label; q.blur(); clearB.hidden = false;
  if (it.L) { await setLayer(it.L, true, true); return openPlace(it.f, it.L); }
  let { lon, lat } = it, cle = it.cle, label = it.full || it.label;
  if (!cle && it.kind === 'housenumber') {
    try { const j = await Q.geocode(label); const f = j.features && j.features[0]; if (f) { [lon, lat] = f.geometry.coordinates; cle = f.properties.id; label = f.properties.label; } } catch (e) {}
  }
  addressView(lon, lat, label, { cle });
}

/* ---------- interactions carte ---------- */
const tip = $('#tip');
map.on('mousemove', e => {
  const ids = interactive().filter(id => !id.endsWith('-f'));
  const f = ids.length ? map.queryRenderedFeatures(e.point, { layers: ids })[0] : null;
  map.getCanvas().style.cursor = f ? 'pointer' : '';
  if (f && !mobile()) {
    const L = L_(f.source);
    tip.textContent = nameOf(f.properties, L);
    tip.style.left = e.originalEvent.clientX + 'px'; tip.style.top = e.originalEvent.clientY + 'px';
    tip.hidden = false;
  } else tip.hidden = true;
});
map.on('mouseout', () => { tip.hidden = true; });
map.on('click', e => {
  tip.hidden = true;
  const ids = interactive();
  const pad = mobile() ? 12 : 6;
  const hits = ids.length ? map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ids }) : [];
  const f = hits.find(h => !h.layer.id.endsWith('-f')) || hits[0];
  const at = [e.lngLat.lng, e.lngLat.lat];
  if (f) {
    const L = L_(f.source);
    // Retrouve l'objet d'origine (les propriétés rendues par la carte sont aplaties)
    const near1 = (a, b) => Math.abs(a[0] - b[0]) < 1e-5 && Math.abs(a[1] - b[1]) < 1e-5;
    const full = (f.geometry.type === 'Point' && state[L.id] && state[L.id].data && state[L.id].data.features.find(x => x.geometry.type === 'Point' && near1(x.geometry.coordinates, f.geometry.coordinates))) || f;
    openPlace(full, L, at);
  } else addressView(at[0], at[1], null, { fromClick: true });
});

/* ---------- boutons flottants ---------- */
$('#basemap').innerHTML = icon('satellite', 21);
$('#basemap').addEventListener('click', () => {
  const on = $('#basemap').getAttribute('aria-pressed') !== 'true';
  setFond(on ? 'photo' : 'plan');
  if (current === LAYERS_VIEW) show(LAYERS_VIEW, { replace: true });
});
$('#locate').innerHTML = icon('locate-fixed', 21);
let me;
$('#locate').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('La localisation n’est pas disponible sur cet appareil.');
  toast('Recherche de votre position…', 2000);
  navigator.geolocation.getCurrentPosition(pos => {
    const ll = [pos.coords.longitude, pos.coords.latitude];
    if (me) me.remove();
    const d = document.createElement('div'); d.className = 'me';
    me = new maplibregl.Marker({ element: d }).setLngLat(ll).addTo(map);
    map.flyTo({ center: ll, zoom: 16.5, speed: 1.4 });
  }, () => toast('Position refusée ou indisponible.'), { enableHighAccuracy: true, timeout: 10000 });
});

/* ---------- démarrage ---------- */
map.on('load', async () => {
  map.addSource('ortho', { type: 'raster', tiles: [WMTS('ORTHOIMAGERY.ORTHOPHOTOS', 'normal', 'image/jpeg')], tileSize: 256, maxzoom: 19, attribution: 'IGN-F/Géoplateforme' });
  map.addLayer({ id: 'ortho', type: 'raster', source: 'ortho', layout: { visibility: 'none' } });
  map.addSource('cadastre', { type: 'raster', tiles: [WMTS('CADASTRALPARCELS.PARCELLAIRE_EXPRESS', 'PCI vecteur', 'image/png')], tileSize: 256, minzoom: 14, maxzoom: 19 });
  map.addLayer({ id: 'cadastre', type: 'raster', source: 'cadastre', minzoom: 14, layout: { visibility: 'none' } });
  map.addSource('mask', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'mask', type: 'fill', source: 'mask', paint: { 'fill-color': '#0f1b2a', 'fill-opacity': 0.12 } });
  map.addSource('iso', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'iso-f', type: 'fill', source: 'iso', paint: { 'fill-color': '#0f8a5f', 'fill-opacity': 0.14 } });
  map.addLayer({ id: 'iso-l', type: 'line', source: 'iso', paint: { 'line-color': '#0f8a5f', 'line-width': 2.2, 'line-dasharray': [2, 1] } });
  map.addSource('parcel', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'parcel-f', type: 'fill', source: 'parcel', paint: { 'fill-color': '#d0202f', 'fill-opacity': 0.14 } });
  map.addLayer({ id: 'parcel-l', type: 'line', source: 'parcel', paint: { 'line-color': '#d0202f', 'line-width': 2.6 } });
  map.addSource('commune', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'commune-l', type: 'line', source: 'commune', paint: { 'line-color': '#12355b', 'line-width': 2.4, 'line-opacity': 0.75 } });
  map.addSource('sel', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': 22, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#d0202f', 'circle-stroke-width': 3, 'circle-stroke-opacity': 0.9 } });
  try {
    const c = await commune();
    map.getSource('commune').setData(c);
    const g = c.features[0].geometry;
    const outer = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map(p => p[0]);
    map.getSource('mask').setData(fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-10, 40], [15, 40], [15, 55], [-10, 55], [-10, 40]], ...outer] } }]));
    updatePadding();
    if (location.hash.length <= 1) map.fitBounds(bounds(g), { padding: 30, duration: 0 });
  } catch (e) { toast('Contour communal indisponible.'); }
  for (const L of LAYERS) if (L.on) setLayer(L, true, true);
  if (location.hash.length > 1) routeHash();
});
function routeHash() {
  const m = location.hash.match(/^#adresse-(-?\d+)_(\d+)-(-?\d+)_(\d+)$/);
  if (m) addressView(+(m[1] + '.' + m[2]), +(m[3] + '.' + m[4]), null, { fromClick: true });
}

renderChips();
show(HOME, { replace: true });
requestAnimationFrame(() => snap('peek'));
}
