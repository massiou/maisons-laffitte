/* Maisons-Laffitte en cartes : interface (carte, couches, fiche adresse, direct). */
{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';
const fmt = n => Number(n).toLocaleString('fr-FR');
let toastT;
function toast(msg, ms) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || 3500);
}

/* ---------- onglets ---------- */
const tabs = [...document.querySelectorAll('[role=tab]')];
function showTab(id) {
  $('#panel').scrollTop = 0;
  for (const t of tabs) {
    const on = t.id === id;
    t.setAttribute('aria-selected', on);
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  }
  if (id === 't-direct') renderDirect();
  if (id === 't-donnees') renderDonnees();
}
tabs.forEach(t => t.addEventListener('click', () => showTab(t.id)));
tabs.forEach((t, i) => t.addEventListener('keydown', e => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    n.focus(); showTab(n.id);
  }
}));

/* ---------- géométrie ---------- */
function dist(a, b) {
  const R = 6371e3, r = Math.PI / 180;
  const dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function inRing(p, ring) {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
function inGeom(p, g) {
  if (!g) return false;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some(rings => inRing(p, rings[0]) && !rings.slice(1).some(h => inRing(p, h)));
}
const walk = m => Math.max(1, Math.round(m * 1.3 / 75)); // ~75 m/min, détour moyen de 30 %
const distTxt = m => (m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km') + ' · ' + walk(m) + ' min';

/* ---------- carte ---------- */
const PLAN_STYLE = 'https://data.geopf.fr/annexes/ressources/vectorTiles/styles/PLAN.IGN/standard.json';
const WMTS = (layer, style, format) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=${encodeURIComponent(style)}&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=${format}`;
const FALLBACK_STYLE = {
  version: 8,
  sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap' } },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }]
};

const map = new maplibregl.Map({
  container: 'map', style: PLAN_STYLE, center: ML.centre, zoom: 13.6, minZoom: 11, maxZoom: 19,
  attributionControl: { compact: true, customAttribution: 'IGN-F/Géoplateforme · données publiques ouvertes · © contributeurs OpenStreetMap' }
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
let styleFailed = false;
function fallbackStyle() {
  if (styleFailed || map.isStyleLoaded()) return;
  styleFailed = true; map.setStyle(FALLBACK_STYLE); toast('Plan IGN indisponible : fond OpenStreetMap affiché.');
}
map.on('error', e => { if (!e.sourceId) fallbackStyle(); });
setTimeout(fallbackStyle, 10000);

const state = {}; // id -> { data, err, count, on }
const overlay = { fill: [], line: [], circle: [] };
const LAYER_IDS = L => L.type === 'fill' ? [L.id + '-f', L.id + '-l'] : [L.id + (L.type === 'line' ? '-l' : '-c')];

function beforeFor(kind) {
  if (kind === 'fill') return overlay.line[0] || overlay.circle[0] || 'commune-l';
  if (kind === 'line') return overlay.circle[0] || 'commune-l';
  return undefined;
}

function addToMap(L, data) {
  map.addSource(L.id, { type: 'geojson', data });
  if (L.type === 'fill') {
    const b = beforeFor('fill');
    map.addLayer({ id: L.id + '-f', type: 'fill', source: L.id, paint: { 'fill-color': L.fillColor || L.color, 'fill-opacity': L.opacity ?? 0.25 } }, b);
    map.addLayer({ id: L.id + '-l', type: 'line', source: L.id, paint: { 'line-color': L.color, 'line-width': 1, 'line-opacity': 0.7 } }, b);
    overlay.fill.push(L.id + '-f');
  } else if (L.type === 'line') {
    const paint = { 'line-color': L.color, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.6, 17, 4.5] };
    if (L.dash) paint['line-dasharray'] = L.dash;
    map.addLayer({ id: L.id + '-l', type: 'line', source: L.id, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint }, beforeFor('line'));
    overlay.line.push(L.id + '-l');
  } else {
    map.addLayer({ id: L.id + '-c', type: 'circle', source: L.id, paint: {
      'circle-color': L.color, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3.5, 15, 6, 18, 9],
      'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.6 } });
    overlay.circle.push(L.id + '-c');
  }
}

async function setLayer(L, on) {
  const s = state[L.id] || (state[L.id] = {});
  s.on = on;
  if (on && !s.data) {
    updateRow(L, 'chargement…');
    try {
      s.data = await loadLayer(L);
      s.count = s.data.features.length; s.err = null;
    } catch (e) {
      s.err = L.etl ? 'après collecte' : 'indisponible'; s.on = false;
      updateRow(L); toast(L.label + ' : ' + (L.etl ? 'couche produite par la collecte (voir README).' : L.src === 'OpenStreetMap' ? 'serveurs OpenStreetMap saturés, réessayez dans un moment.' : 'source momentanément indisponible.'), 5000);
      return;
    }
    if (!s.on) { updateRow(L); return; }
  }
  if (on && s.data && !map.getSource(L.id)) addToMap(L, s.data);
  for (const id of LAYER_IDS(L)) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  updateRow(L);
}

/* liste des couches */
function buildLayerList() {
  const themes = {};
  for (const L of LAYERS) (themes[L.theme] = themes[L.theme] || []).push(L);
  $('#layers').innerHTML = Object.entries(themes).map(([t, ls]) => `
    <div class="theme"><h3>${esc(t)}</h3>${ls.map(L => `
      <label class="layer${L.etl ? ' etl' : ''}" id="row-${L.id}">
        <input type="checkbox" data-layer="${L.id}" ${L.on ? 'checked' : ''}>
        <span class="sw ${L.type}" style="background:${esc(L.type === 'fill' ? L.color + '99' : L.color)}"></span>
        <span>${esc(L.label)}</span><span class="n"></span>
      </label>`).join('')}</div>`).join('');
  $('#layers').addEventListener('change', e => {
    const id = e.target.dataset.layer; if (!id) return;
    setLayer(LAYERS.find(l => l.id === id), e.target.checked);
  });
}
function updateRow(L, msg) {
  const row = document.getElementById('row-' + L.id); if (!row) return;
  const s = state[L.id] || {};
  const n = row.querySelector('.n');
  n.classList.toggle('err', !!s.err);
  n.textContent = msg || (s.err ? s.err : s.count != null ? fmt(s.count) : '');
  row.querySelector('input').checked = !!s.on;
}

/* fonds */
function setFond(f) {
  document.querySelectorAll('[data-fond]').forEach(b => b.setAttribute('aria-pressed', b.dataset.fond === f));
  if (map.getLayer('ortho')) map.setLayoutProperty('ortho', 'visibility', f === 'photo' ? 'visible' : 'none');
}
document.querySelectorAll('[data-fond]').forEach(b => b.addEventListener('click', () => setFond(b.dataset.fond)));
$('#cadastre').addEventListener('change', e => { if (map.getLayer('cadastre')) map.setLayoutProperty('cadastre', 'visibility', e.target.checked ? 'visible' : 'none'); });

map.on('load', async () => {
  map.addSource('ortho', { type: 'raster', tiles: [WMTS('ORTHOIMAGERY.ORTHOPHOTOS', 'normal', 'image/jpeg')], tileSize: 256, maxzoom: 19, attribution: 'IGN-F/Géoplateforme' });
  map.addLayer({ id: 'ortho', type: 'raster', source: 'ortho', layout: { visibility: 'none' } });
  map.addSource('cadastre', { type: 'raster', tiles: [WMTS('CADASTRALPARCELS.PARCELLAIRE_EXPRESS', 'PCI vecteur', 'image/png')], tileSize: 256, minzoom: 14, maxzoom: 19 });
  map.addLayer({ id: 'cadastre', type: 'raster', source: 'cadastre', minzoom: 14, layout: { visibility: 'none' } });
  map.addSource('commune', { type: 'geojson', data: fc([]) });
  map.addSource('mask', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'mask', type: 'fill', source: 'mask', paint: { 'fill-color': '#12355b', 'fill-opacity': 0.14 } });
  map.addLayer({ id: 'commune-l', type: 'line', source: 'commune', paint: { 'line-color': '#d0202f', 'line-width': 2.5, 'line-dasharray': [3, 1.5] } });
  map.addSource('iso', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'iso-f', type: 'fill', source: 'iso', paint: { 'fill-color': '#f5b700', 'fill-opacity': 0.18 } }, 'commune-l');
  map.addLayer({ id: 'iso-l', type: 'line', source: 'iso', paint: { 'line-color': '#c48f00', 'line-width': 2 } }, 'commune-l');
  try {
    const c = await commune();
    map.getSource('commune').setData(c);
    const g = c.features[0].geometry;
    const outer = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map(p => p[0]);
    map.getSource('mask').setData(fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-10, 40], [15, 40], [15, 55], [-10, 55], [-10, 40]], ...outer] } }]));
    const xs = outer.flat().map(p => p[0]), ys = outer.flat().map(p => p[1]);
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 24, duration: 0 });
  } catch (e) { toast('Contour communal indisponible.'); }
  for (const L of LAYERS) if (L.on) setLayer(L, true);
  if (location.hash.length > 1) routeHash();
});

/* popups et clics */
function rowsHTML(rows) {
  const r = rows.filter(([, v]) => v !== '' && v !== null && v !== undefined && !(typeof v === 'number' && isNaN(v)));
  if (!r.length) return '';
  return '<dl>' + r.map(([k, v]) => {
    const val = v && typeof v === 'object' && v.href ? (safeUrl(v.href) ? `<a href="${esc(safeUrl(v.href))}" target="_blank" rel="noopener">${esc(v.text)}</a>` : '') : esc(v);
    return val ? `<dt>${esc(k)}</dt><dd>${val}</dd>` : '';
  }).join('') + '</dl>';
}
let popup;
map.on('click', e => {
  const ids = [...overlay.circle, ...overlay.line, ...overlay.fill].filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
  const hits = ids.length ? map.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ids }) : [];
  const f = hits[0];
  const ll = f && f.geometry.type === 'Point' ? f.geometry.coordinates : [e.lngLat.lng, e.lngLat.lat];
  let html;
  if (f) {
    const L = LAYERS.find(l => l.id === f.source);
    const [title, rows] = L.popup(f.properties);
    html = `<div class="pop"><h4>${esc(title)}</h4>${rowsHTML(rows)}<p class="muted" style="font-size:12px;margin:6px 0 0">${esc(L.label)} · ${esc(L.src)}</p>`;
  } else html = '<div class="pop"><h4>Ce point</h4>';
  html += '<button class="linkbtn" type="button" id="pop-fiche">Voir la fiche de cet endroit</button></div>';
  if (popup) popup.remove();
  popup = new maplibregl.Popup({ maxWidth: '300px' }).setLngLat(ll).setHTML(html).addTo(map);
  const b = document.getElementById('pop-fiche');
  if (b) b.addEventListener('click', () => { popup.remove(); fiche(ll[0], ll[1]); });
});
map.on('mousemove', e => {
  const ids = [...overlay.circle, ...overlay.line].filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
  map.getCanvas().style.cursor = ids.length && map.queryRenderedFeatures(e.point, { layers: ids }).length ? 'pointer' : '';
});

/* ---------- recherche ---------- */
const KIND = { housenumber: 'Adresse', street: 'Rue', locality: 'Lieu-dit', municipality: 'Commune' };
const q = $('#q'), sugg = $('#sugg');
let items = [], sel = -1, qT;
function localMatches(t) {
  const n = t.toLowerCase(), out = [];
  for (const L of LAYERS) {
    const s = state[L.id]; if (!s || !s.data || L.type === 'fill') continue;
    for (const f of s.data.features) {
      const name = f.properties.nom || f.properties.name;
      if (name && f.geometry.type === 'Point' && String(name).toLowerCase().includes(n)) out.push({ label: name, sub: L.label, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] });
      if (out.length > 3) return out;
    }
  }
  return out;
}
function renderSugg() {
  sugg.hidden = !items.length;
  sugg.innerHTML = items.map((it, i) => `<li role="option" id="s${i}" aria-selected="${i === sel}" data-i="${i}">${esc(it.label)}<small>${esc(it.sub)}</small></li>`).join('');
}
q.addEventListener('input', () => {
  clearTimeout(qT);
  const t = q.value.trim();
  if (t.length < 3) { items = []; renderSugg(); return; }
  qT = setTimeout(async () => {
    const loc = localMatches(t);
    let api = [];
    try {
      const j = await Q.search(/maisons/i.test(t) ? t : t + ' Maisons-Laffitte');
      api = (j.results || []).filter(r => /maisons-laffitte/i.test(r.city || r.fulltext || ''))
        .map(r => ({ label: r.fulltext, sub: KIND[r.kind] || (r.kind ? r.kind.charAt(0).toUpperCase() + r.kind.slice(1) : 'Adresse'), lon: r.x, lat: r.y }));
    } catch (e) {}
    items = [...loc, ...api].slice(0, 8); sel = -1; renderSugg();
  }, 220);
});
q.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); renderSugg(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); renderSugg(); e.preventDefault(); }
  if (e.key === 'Escape') { items = []; renderSugg(); }
});
sugg.addEventListener('click', e => { const li = e.target.closest('li'); if (li) choose(items[+li.dataset.i]); });
$('#search').addEventListener('submit', async e => {
  e.preventDefault();
  if (items.length) return choose(items[Math.max(0, sel)]);
  try {
    const j = await Q.geocode(q.value);
    const f = j.features && j.features[0];
    if (f) choose({ label: f.properties.label, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] });
    else toast('Adresse introuvable à Maisons-Laffitte.');
  } catch (err) { toast('Recherche indisponible pour le moment.'); }
});
function choose(it) {
  if (!it) return;
  items = []; renderSugg(); q.value = it.label;
  fiche(it.lon, it.lat, it.label);
}

/* ---------- fiche adresse ---------- */
let marker;
const NEAR = [
  { id: 'ecoles', label: 'École maternelle', pick: p => p.type === 'Ecole' && p.maternelle },
  { id: 'ecoles', label: 'École élémentaire', pick: p => p.type === 'Ecole' && p.elementaire },
  { id: 'ecoles', label: 'Collège', pick: p => /Coll/.test(p.type) },
  { id: 'ecoles', label: 'Lycée', pick: p => /Lyc/.test(p.type) },
  { id: 'arrets', label: 'Arrêt de transport', pick: () => true, sub: p => JSON.parse(p.lignes || '[]').map(l => l.nom).join(', ') },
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

async function fiche(lon, lat, label) {
  showTab('t-adresse');
  const box = $('#fiche');
  box.innerHTML = '<div class="skel" style="width:70%"></div><div class="skel"></div><div class="skel" style="width:85%"></div>';
  if (marker) marker.remove();
  marker = new maplibregl.Marker({ color: '#d0202f' }).setLngLat([lon, lat]).addTo(map);
  map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 16) });
  map.getSource('iso') && map.getSource('iso').setData(fc([]));
  try { history.replaceState(null, '', '#adresse-' + lon.toFixed(5).replace('.', '_') + '-' + lat.toFixed(5).replace('.', '_')); } catch (e) {}

  const ll = [lon, lat];
  const [rev, parc, zone, sup, presc, info, risk, cat, com] = await Promise.allSettled([
    label ? Promise.resolve(null) : Q.reverse(lon, lat), Q.parcelle(lon, lat), Q.gpuPoint('zone-urba', lon, lat),
    Q.gpuPoint('assiette-sup-s', lon, lat), Q.gpuPoint('prescription-surf', lon, lat), Q.gpuPoint('info-surf', lon, lat),
    Q.risques(lon, lat), once('catnat', Q.catnat), commune()
  ]);
  const ok = r => r.status === 'fulfilled' ? r.value : null;
  if (!label) { const r = ok(rev); label = r && r.features && r.features[0] ? r.features[0].properties.label : `Point ${lat.toFixed(5)}, ${lon.toFixed(5)}`; }
  const c = ok(com);
  const dedans = c ? inGeom(ll, c.features[0].geometry) : true;
  const p = ok(parc) && ok(parc).features && ok(parc).features[0] ? ok(parc).features[0].properties : null;

  let h = `<div class="head"><h2>${esc(label)}</h2>`;
  if (p) h += `<p class="muted" style="margin:0">Parcelle ${esc(p.section)} ${esc(p.numero)} · ${fmt(p.contenance)} m²</p>`;
  if (!dedans) h += '<p><span class="badge alerte">Hors de Maisons-Laffitte</span></p>';
  h += '</div>';

  // urbanisme
  const z = ok(zone) && ok(zone).features ? ok(zone).features.map(f => f.properties) : [];
  const sups = ok(sup) && ok(sup).features ? ok(sup).features.map(f => f.properties) : [];
  const pr = ok(presc) && ok(presc).features ? [...new Set(ok(presc).features.map(f => f.properties.libelle).filter(Boolean))] : [];
  const inf = ok(info) && ok(info).features ? ok(info).features.map(f => f.properties) : [];
  const ppri = sups.filter(s => s.suptype === 'pm1');
  const mh = sups.filter(s => /^ac[12]$/.test(s.suptype));
  const bruit = inf.filter(i => String(i.typeinf) === '14');
  h += '<div class="card"><h3>Urbanisme</h3>';
  if (z.length) {
    const zz = z[0];
    h += `<p style="margin:0 0 6px"><span class="badge">Zone ${esc(zz.libelle)}</span>${esc(zz.libelong || '')}</p>`;
    if (safeUrl(zz.urlfic)) h += `<p style="margin:0 0 6px"><a href="${esc(zz.urlfic)}" target="_blank" rel="noopener">Règlement de la zone (PDF)</a></p>`;
  } else h += '<p class="muted">Zonage du PLU non trouvé à ce point.</p>';
  if (ppri.length) h += ppri.map(s => `<p style="margin:6px 0"><span class="badge alerte">${/Seine/i.test(s.nomass) ? 'Dans le périmètre du PPRI de la Seine' : /cavit/i.test(s.nomass) ? 'Périmètre d’anciennes carrières' : 'Plan de prévention des risques'}</span></p>`).join('');
  if (mh.length) h += `<p style="margin:6px 0"><span class="badge">Abords protégés</span>${esc([...new Set(mh.map(s => s.nomsuplitt || s.nomass))].slice(0, 3).join(' ; '))}</p>`;
  if (bruit.length) h += `<p style="margin:6px 0"><span class="badge">Secteur bruyant</span>${esc(bruit[0].libelle)}</p>`;
  if (pr.length) h += `<p class="muted" style="margin:6px 0 0;font-size:14px">Prescriptions du PLU : ${esc(pr.slice(0, 6).join(' ; '))}</p>`;
  h += `<p style="margin:8px 0 0;font-size:14px"><a href="https://www.geoportail-urbanisme.gouv.fr/map/#tile=1&lon=${lon}&lat=${lat}&zoom=18" target="_blank" rel="noopener">Ouvrir sur le Géoportail de l’urbanisme</a></p></div>`;

  // risques
  const r = ok(risk);
  h += '<div class="card"><h3>Risques</h3>';
  if (r) {
    const all = [...Object.values(r.risquesNaturels || {}), ...Object.values(r.risquesTechnologiques || {})].filter(x => x && x.present);
    h += all.length ? all.map(x => `<span class="badge${/existant|moyen|fort|élevé|significatif/i.test((x.libelleStatutAdresse || '') + ' ' + (x.libelleStatutCommune || '')) ? ' alerte' : ''}" title="${esc('Commune : ' + (x.libelleStatutCommune || '') + ' / adresse : ' + (x.libelleStatutAdresse || ''))}">${esc(x.libelle)}</span>`).join('')
      : '<span class="badge ok">Aucun risque recensé à cette adresse</span>';
    const statut = s => { s = String(s || '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
    h += '<dl class="kv" style="margin-top:6px">' + all.map(x => `<dt>${esc(x.libelle)}</dt><dd>${esc(statut(x.libelleStatutAdresse || x.libelleStatutCommune))}</dd>`).join('') + '</dl>';
    if (safeUrl(r.url)) h += `<p style="margin:8px 0 0;font-size:14px"><a href="${esc(r.url)}" target="_blank" rel="noopener">Rapport complet Géorisques</a></p>`;
  } else h += '<p class="muted">Géorisques ne répond pas pour le moment.</p>';
  const cn = ok(cat);
  if (cn && cn.results) h += `<p class="muted" style="margin:6px 0 0;font-size:14px">${cn.results} arrêtés de catastrophe naturelle pris pour la commune depuis 1982.</p>`;
  h += '</div>';

  // à proximité
  h += '<div class="card"><h3>Le plus proche</h3><ul class="near" id="near"><li><span></span><span class="muted">Calcul en cours…</span><span></span></li></ul>';
  h += '<p class="muted" style="font-size:13px;margin:8px 0 0">Distances à vol d’oiseau, temps de marche estimé. La carte scolaire n’est pas publiée en open data : l’école la plus proche n’est pas forcément celle du secteur.</p>';
  h += '<div class="row" style="margin-top:10px"><button class="btn" type="button" id="iso10">Où aller en 10 min à pied</button><button class="btn ghost" type="button" id="iso20">20 min</button></div></div>';
  h += '<div class="card" id="prix-card" hidden></div>';
  box.innerHTML = h;
  $('#iso10').addEventListener('click', () => iso(lon, lat, 10));
  $('#iso20').addEventListener('click', () => iso(lon, lat, 20));

  // plus proches (charge les couches nécessaires sans les afficher)
  const ids = [...new Set(NEAR.map(n => n.id))];
  const datas = await Promise.allSettled(ids.map(id => loadLayer(LAYERS.find(l => l.id === id))));
  const byId = {}; ids.forEach((id, i) => { if (datas[i].status === 'fulfilled') byId[id] = datas[i].value; });
  const li = [];
  for (const n of NEAR) {
    const d = byId[n.id]; if (!d) continue;
    const res = nearest(d, n.pick, ll); if (!res) continue;
    const pp = res.f.properties, L = LAYERS.find(l => l.id === n.id);
    const sub = n.sub ? n.sub(pp) : '';
    li.push(`<li><span class="dot" style="background:${esc(L.color)}"></span><span>${esc(n.label)} : <b>${esc(pp.nom || pp.name || pp.equipement || L.label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="d">${distTxt(res.d)}</span></li>`);
  }
  const near = document.getElementById('near');
  if (near) near.innerHTML = li.join('') || '<li><span></span><span class="muted">Données indisponibles.</span><span></span></li>';

  // prix immobiliers (si la collecte a produit data/dvf.geojson)
  try {
    const dvf = await loadLayer(LAYERS.find(l => l.id === 'dvf'));
    const s = dvf.features.find(f => inGeom(ll, f.geometry));
    const card = document.getElementById('prix-card');
    if (s && card) {
      const q2 = s.properties;
      card.hidden = false;
      card.innerHTML = `<h3>Prix de vente dans le secteur</h3><p class="big">${q2.prix_m2 ? fmt(Math.round(q2.prix_m2)) + ' €/m²' : '–'}</p>
        <p class="muted" style="margin:4px 0 0;font-size:14px">Médiane sur ${esc(q2.n_ventes)} ventes, section cadastrale ${esc(q2.section)}, ${esc(q2.periode)}. Source : DVF.</p>`;
    }
  } catch (e) {}
}

async function iso(lon, lat, minutes) {
  toast('Calcul de la zone accessible en ' + minutes + ' min à pied…');
  try {
    const j = await Q.isochrone(lon, lat, minutes);
    map.getSource('iso').setData(fc([{ type: 'Feature', properties: {}, geometry: j.geometry }]));
    const g = j.geometry;
    const cs = g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates.map(p => p[0]).flat() : [];
    if (cs.length) map.fitBounds([[Math.min(...cs.map(c => c[0])), Math.min(...cs.map(c => c[1]))], [Math.max(...cs.map(c => c[0])), Math.max(...cs.map(c => c[1]))]], { padding: 30 });
    toast('Zone jaune : accessible en ' + minutes + ' min à pied.');
  } catch (e) { toast('Calcul d’itinéraire indisponible.'); }
}

function routeHash() {
  const m = location.hash.match(/^#adresse-(-?\d+)_(\d+)-(-?\d+)_(\d+)$/);
  if (m) fiche(+(m[1] + '.' + m[2]), +(m[3] + '.' + m[4]));
}
window.addEventListener('hashchange', () => { if (map.loaded()) routeHash(); });

/* ---------- en direct ---------- */
let directDone = false;
function prefs() { try { return JSON.parse(localStorage.getItem('ml-prefs') || '{}'); } catch (e) { return {}; } }
function savePrefs(p) { try { localStorage.setItem('ml-prefs', JSON.stringify(p)); } catch (e) {} }

function spark(vals) {
  if (vals.length < 2) return '';
  const W = 340, H = 70, min = Math.min(...vals), max = Math.max(...vals), rg = (max - min) || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * W).toFixed(1)},${(H - 6 - (v - min) / rg * (H - 12)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="#1f6fb2" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>`;
}
const ago = d => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : new Date(d).toLocaleDateString('fr-FR'); };

async function renderDirect() {
  if (directDone) return; directDone = true;
  const box = $('#direct');
  box.innerHTML = `
    <div class="card" id="c-seine"><h3>Niveau de la Seine</h3><div class="skel"></div></div>
    <div class="card" id="c-tc"><h3>Prochains départs</h3><div class="skel"></div></div>
    <div class="card" id="c-eau"><h3>Eau du robinet</h3><div class="skel"></div></div>
    <div class="card"><h3>Pour aller plus loin</h3><ul class="srcs">
      <li><a href="https://www.vigicrues.gouv.fr/" target="_blank" rel="noopener">Vigicrues</a> : vigilance crues de la Seine</li>
      <li><a href="https://www.airparif.fr/" target="_blank" rel="noopener">Airparif</a> : qualité de l’air du jour</li>
      <li><a href="https://carto.airparif.bruitparif.fr/" target="_blank" rel="noopener">Carte air-bruit</a> : Airparif et Bruitparif</li>
      <li><a href="https://www.georisques.gouv.fr/mes-risques/connaitre-les-risques-pres-de-chez-moi" target="_blank" rel="noopener">Géorisques</a> : risques près de chez moi</li>
      <li><a href="https://www.iledefrance-mobilites.fr/info-trafic" target="_blank" rel="noopener">Info trafic IDFM</a> : RER A, ligne L, bus</li>
    </ul></div>`;

  // Seine
  Q.seine().then(j => {
    const d = (j.data || []).filter(o => Date.now() - new Date(o.date_obs) < 48 * 3600e3).reverse();
    const last = d[d.length - 1];
    if (!last) throw new Error('vide');
    const first = d[0], delta = last.resultat_obs - first.resultat_obs;
    $('#c-seine').innerHTML = `<h3>Niveau de la Seine</h3>
      <p class="big">${(last.resultat_obs / 1000).toFixed(2).replace('.', ',')} m</p>
      <p class="muted" style="margin:4px 0 0;font-size:14px">${esc(SEINE.nom)}, hauteur relevée ${esc(ago(last.date_obs))}. ${Math.abs(delta) < 20 ? 'Stable' : delta > 0 ? 'En hausse' : 'En baisse'} sur 48 h (${delta > 0 ? '+' : ''}${Math.round(delta / 10)} cm).</p>
      ${spark(d.map(o => o.resultat_obs))}
      <p style="margin:6px 0 0;font-size:14px"><a href="https://www.vigicrues.gouv.fr/" target="_blank" rel="noopener">Vigilance crues sur Vigicrues</a></p>`;
  }).catch(() => { $('#c-seine').innerHTML = '<h3>Niveau de la Seine</h3><p class="muted">Mesures indisponibles pour le moment (Hub’Eau).</p>'; });

  // Eau potable
  Q.eau().then(j => {
    const rows = j.data || [];
    if (!rows.length) throw new Error('vide');
    const date = rows[0].date_prelevement;
    const same = rows.filter(r => r.date_prelevement === date);
    const keep = /nitrates|chlore libre|titre hydrotim|escherichia|coliformes|ph /i;
    const conf = rows[0].conformite_limites_bact_prelevement === 'C' && rows[0].conformite_limites_pc_prelevement === 'C';
    $('#c-eau').innerHTML = `<h3>Eau du robinet</h3>
      <p style="margin:0 0 6px"><span class="badge ${conf ? 'ok' : ''}">${conf ? 'Conforme' : 'Voir le détail'}</span><span class="muted" style="font-size:14px">prélèvement du ${new Date(date).toLocaleDateString('fr-FR')}</span></p>
      <p style="margin:0 0 8px;font-size:14.5px">${esc(rows[0].conclusion_conformite_prelevement || '')}</p>
      <dl class="kv">${same.filter(r => keep.test(r.libelle_parametre + ' ')).slice(0, 6).map(r => `<dt>${esc(r.libelle_parametre)}</dt><dd>${esc(r.resultat_alphanumerique)} ${esc(r.libelle_unite && r.libelle_unite !== 'SANS OBJET' ? r.libelle_unite : '')}</dd>`).join('')}</dl>
      <p class="muted" style="margin:8px 0 0;font-size:13px">Contrôle sanitaire de l’ARS, via Hub’Eau.</p>`;
  }).catch(() => { $('#c-eau').innerHTML = '<h3>Eau du robinet</h3><p class="muted">Résultats indisponibles pour le moment.</p>'; });

  // Transports
  try {
    const arrets = await loadLayer(LAYERS.find(l => l.id === 'arrets'));
    const stops = arrets.features.map(f => f.properties).sort((a, b) => /gare|maisons-laffitte$/i.test(b.nom) - /gare|maisons-laffitte$/i.test(a.nom) || a.nom.localeCompare(b.nom, 'fr'));
    const pf = prefs();
    $('#c-tc').innerHTML = `<h3>Prochains départs</h3>
      <label class="field">Arrêt<select id="stop">${stops.map((s, i) => `<option value="${i}" ${pf.stop === s.nom ? 'selected' : ''}>${esc(s.nom)} (${esc(s.modes)})</option>`).join('')}</select></label>
      <details ${pf.key ? '' : 'open'}><summary style="cursor:pointer;font-size:14px">Clé d’accès PRIM ${pf.key ? '(enregistrée)' : '(nécessaire)'}</summary>
        <p class="muted" style="font-size:13px">Les horaires en temps réel d’Île-de-France Mobilités demandent une clé gratuite, à créer sur prim.iledefrance-mobilites.fr. Elle reste dans votre navigateur.</p>
        <label class="field">Clé API<input id="pkey" type="password" value="${esc(pf.key || '')}" autocomplete="off"></label>
        <label class="field">Relais (facultatif)<input id="pproxy" type="url" placeholder="https://…" value="${esc(pf.proxy || '')}"></label>
      </details>
      <div class="row" style="margin-top:8px"><button class="btn" type="button" id="go">Afficher les départs</button></div>
      <div id="deps"></div>`;
    const go = async () => {
      const s = stops[+$('#stop').value];
      const key = $('#pkey').value.trim(), proxy = $('#pproxy').value.trim().replace(/\/$/, '');
      savePrefs({ stop: s.nom, key, proxy });
      if (!key && !proxy) { $('#deps').innerHTML = '<p class="muted">Ajoutez votre clé PRIM, ou l’adresse d’un relais qui la détient, pour voir les départs.</p>'; return; }
      $('#deps').innerHTML = '<div class="skel"></div>';
      const lignes = JSON.parse(s.lignes || '[]');
      const refs = [...new Set(s.ids.split(',').map(monitoringRef).filter(Boolean))];
      const res = await Promise.allSettled(refs.map(r => Q.passages(r, key, proxy)));
      const visits = [];
      for (const x of res) {
        if (x.status !== 'fulfilled') continue;
        const del = (((x.value || {}).Siri || {}).ServiceDelivery || {}).StopMonitoringDelivery || [];
        for (const dl of del) for (const v of (dl.MonitoredStopVisit || [])) {
          const mvj = v.MonitoredVehicleJourney || {}, call = mvj.MonitoredCall || {};
          const t = call.ExpectedDepartureTime || call.ExpectedArrivalTime || call.AimedDepartureTime || call.AimedArrivalTime;
          const lref = (mvj.LineRef && mvj.LineRef.value) || '';
          const lid = (lref.match(/C\d+/) || [''])[0];
          const l = lignes.find(x2 => x2.id.endsWith(lid));
          const dest = (mvj.DestinationName && mvj.DestinationName[0] && mvj.DestinationName[0].value) || (call.DestinationDisplay && call.DestinationDisplay[0] && call.DestinationDisplay[0].value) || '';
          if (t) visits.push({ t: new Date(t), ligne: l ? l.mode + ' ' + l.nom : lid, dest });
        }
      }
      if (!visits.length) {
        const err = res.find(x => x.status === 'rejected');
        $('#deps').innerHTML = `<p class="muted">${err ? 'Pas de réponse de PRIM (clé invalide, ou navigateur bloqué : utilisez un relais, voir README).' : 'Aucun départ annoncé pour le moment.'}</p>`;
        return;
      }
      visits.sort((a, b) => a.t - b.t);
      $('#deps').innerHTML = '<table class="dep">' + visits.slice(0, 12).map(v => {
        const m = Math.max(0, Math.round((v.t - Date.now()) / 60000));
        return `<tr><td><b>${esc(v.ligne)}</b></td><td>${esc(v.dest)}</td><td class="t">${m < 1 ? 'à quai' : m + ' min'}</td></tr>`;
      }).join('') + '</table>';
    };
    $('#go').addEventListener('click', go);
    if (pf.key || pf.proxy) go();
  } catch (e) { $('#c-tc').innerHTML = '<h3>Prochains départs</h3><p class="muted">Liste des arrêts indisponible pour le moment.</p>'; }
}

/* ---------- données ---------- */
function renderDonnees() {
  const s = id => state[id] || {};
  $('#donnees').innerHTML = `
    <h2>Les données utilisées</h2>
    <p class="muted">Toutes les couches viennent de sources publiques ouvertes, interrogées directement ou figées chaque semaine par la collecte.</p>
    <div class="row" style="margin:10px 0 14px"><button class="btn" type="button" id="loadall">Compter toutes les couches</button></div>
    <ul class="srcs">${LAYERS.map(L => `<li><span class="st">${s(L.id).err ? esc(s(L.id).err) : s(L.id).count != null ? fmt(s(L.id).count) + ' objets' + (s(L.id).data && s(L.id).data._snapshot ? ' (figé)' : '') : L.etl ? 'après collecte' : 'non chargé'}</span>
      <b>${esc(L.label)}</b><br><a href="${esc(safeUrl(L.url))}" target="_blank" rel="noopener">${esc(L.src)}</a> <span class="muted">· ${esc(L.lic)}</span></li>`).join('')}
      <li><b>Adresses, géocodage, isochrones, fonds de plan</b><br><a href="https://geoservices.ign.fr/" target="_blank" rel="noopener">IGN, Géoplateforme</a> <span class="muted">· Licence Ouverte</span></li>
      <li><b>Risques à l’adresse, catastrophes naturelles</b><br><a href="https://www.georisques.gouv.fr/" target="_blank" rel="noopener">Géorisques (API)</a> <span class="muted">· Licence Ouverte</span></li>
      <li><b>Seine et eau potable</b><br><a href="https://hubeau.eaufrance.fr/" target="_blank" rel="noopener">Hub’Eau</a> <span class="muted">· Licence Ouverte</span></li>
      <li><b>Horaires en temps réel</b><br><a href="https://prim.iledefrance-mobilites.fr/" target="_blank" rel="noopener">PRIM, Île-de-France Mobilités</a> <span class="muted">· Licence Mobilités</span></li>
    </ul>
    <div class="card" style="margin-top:16px"><h3>Ce qui n’est pas encore ouvert</h3>
      <p style="font-size:14.5px;margin:0">Calendrier de collecte des déchets (agglomération), carte scolaire, arbres de la ville, stationnement et zones bleues, travaux, agenda municipal, marchés. La commune ne publie aucun jeu de données sur data.gouv.fr : ces informations pourraient être demandées à la mairie et à l’agglomération Saint Germain Boucles de Seine.</p></div>
    <p class="muted" style="font-size:13px">Les commerces, parcs et lieux pratiques viennent d’OpenStreetMap : chacun peut les compléter sur openstreetmap.org.</p>`;
  $('#loadall').addEventListener('click', async () => {
    $('#loadall').textContent = 'Chargement…';
    await Promise.allSettled(LAYERS.map(async L => {
      const st = state[L.id] || (state[L.id] = {});
      if (st.data) return;
      try { st.data = await loadLayer(L); st.count = st.data.features.length; st.err = null; } catch (e) { st.err = L.etl ? 'après collecte' : 'indisponible'; }
      updateRow(L);
    }));
    renderDonnees();
  });
}

buildLayerList();
}
