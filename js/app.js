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

/* ---------- filtres : accessible en fauteuil, ouvert maintenant ---------- */
const filters = { pmr: false, ouvert: false };
let activeCategory = null;
const PMR_LAYERS = ['arrets', 'sport', 'irve', 'pharmacies', 'sante', 'commerces', 'restos', 'services', 'pratique', 'jeux'];
const OPEN_LAYERS = ['pharmacies', 'sante', 'commerces', 'restos', 'services'];
function filtered(L, data) {
  if (L.type !== 'circle' || (!filters.pmr && !filters.ouvert && (!activeCategory || activeCategory.layer !== L.id))) return data;
  const now = new Date();
  return fc(data.features.filter(f => {
    const p = f.properties;
    if (activeCategory && activeCategory.layer === L.id && (f.geometry.type !== 'Point' || !activeCategory.pick(p))) return false;
    if (filters.pmr && PMR_LAYERS.includes(L.id) && !/oui|partiel/.test(accessibilite(p, L.id))) return false;
    if (filters.ouvert && OPEN_LAYERS.includes(L.id)) { const e = etatOuverture(p.opening_hours, now); if (!e || !e.ouvert) return false; }
    return true;
  }));
}
function applyFilters() {
  let n = 0;
  for (const L of LAYERS) {
    const s = state[L.id];
    if (!s || !s.data || !map.getSource(L.id)) continue;
    const d = filtered(L, s.data);
    map.getSource(L.id).setData(d);
    if (s.on && L.type === 'circle') n += d.features.length;
  }
  return n;
}
let openTimer = null;
async function toggleFilter(k) {
  filters[k] = !filters[k];
  refreshUI();
  const need = k === 'ouvert' ? OPEN_LAYERS : PMR_LAYERS;
  if (filters[k] && !need.some(id => (state[id] || {}).on)) {
    // rien d'affiché qui soit concerné : on montre les lieux utiles
    await Promise.all((k === 'ouvert' ? ['pharmacies', 'commerces', 'restos'] : ['arrets', 'pharmacies', 'commerces']).map(id => setLayer(L_(id), true, true)));
  }
  const n = applyFilters();
  if (current && current.refreshResults) current.refreshResults();
  clearInterval(openTimer);
  if (filters.ouvert) openTimer = setInterval(() => { applyFilters(); if (current && current.refreshResults) current.refreshResults(); }, 60000);
  if (filters[k]) toast(k === 'ouvert' ? `${n} lieux affichés : seuls les lieux ouverts en ce moment, d’après leurs horaires OpenStreetMap.` : `${n} lieux affichés : accessibles en fauteuil, totalement ou en partie, quand l’information existe.`, 4500);
  else toast(k === 'ouvert' ? 'Filtre « ouvert maintenant » retiré' : 'Filtre « accessible » retiré', 1800);
}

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
  map.addSource(L.id, { type: 'geojson', data: filtered(L, data) });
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
  $('#chips').innerHTML = `<button class="chip filt" type="button" data-f="pmr" aria-pressed="${filters.pmr}" style="--c:#1d4ed8">${icon('accessibility', 17)}Accessible</button>
    <button class="chip filt" type="button" data-f="ouvert" aria-pressed="${filters.ouvert}" style="--c:#0f7a55">${icon('clock', 17)}Ouvert maintenant</button><span class="chipsep"></span>` + GROUPS.map(g => {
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
$('#chips').addEventListener('click', e => {
  const b = e.target.closest('[data-g]'); if (b) toggleGroup(b.dataset.g);
  const f = e.target.closest('[data-f]'); if (f) toggleFilter(f.dataset.f);
});
function refreshUI() {
  document.querySelectorAll('[data-f]').forEach(b => b.setAttribute('aria-pressed', !!filters[b.dataset.f]));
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
// Mesure volontaire, locale, sans adresse, identifiant ni transmission.
function recordUsage(kind) {
  try {
    if(localStorage.getItem('ml.usage.enabled')!=='yes')return;
    const counts=JSON.parse(localStorage.getItem('ml.usage.counts')||'{}');
    counts[kind]=(Number(counts[kind])||0)+1;
    localStorage.setItem('ml.usage.counts',JSON.stringify(counts));
  } catch {}
}
function usagePanel(el) {
  const draw=()=>{
    let enabled=false,counts={};
    try { enabled=localStorage.getItem('ml.usage.enabled')==='yes';counts=JSON.parse(localStorage.getItem('ml.usage.counts')||'{}'); }catch{}
    el.innerHTML=`<h3>Statistiques locales facultatives</h3><p class="note">Aucune transmission. Compteurs de catégories de vues uniquement, sans adresse ni recherche. Désactivé par défaut.</p><label><input type="checkbox" id="usage-opt" ${enabled?'checked':''}> Activer mes compteurs locaux</label><p class="small">${enabled?Object.entries(counts).map(([k,v])=>esc(k)+': '+esc(v)).join(' · '):'Mesure désactivée'}</p><button class="btn ghost" id="usage-clear">Effacer les compteurs</button>`;
    el.querySelector('#usage-opt').onchange=e=>{try{localStorage.setItem('ml.usage.enabled',e.target.checked?'yes':'no');if(!e.target.checked)localStorage.removeItem('ml.usage.counts');}catch{}draw();};
    el.querySelector('#usage-clear').onclick=()=>{try{localStorage.removeItem('ml.usage.counts');}catch{}draw();};
  };draw();
}
function show(view, opt = {}) {
  if (current && current !== view && current.onLeave) current.onLeave();
  recordUsage(view === HOME ? 'accueil' : view === QUARTIER_ENTRY ? 'quartier' : view.category ? 'categorie' : view.title === 'Adresse' ? 'adresse' : 'autre');
  if (current && !opt.replace) stack.push(current);
  activeCategory = view.category || null;
  applyFilters();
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
function goHome() { stack.length = 0; if (current && current.onLeave) current.onLeave(); current = null; show(HOME, { replace: true, snap: 'half' }); }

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


/* ---------- accueil : infos pratiques de la mairie ---------- */
function municipalFreshness(releve, now = new Date()) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(releve || '');
  if (!m) return true;
  const d = new Date(+m[3], +m[2]-1, +m[1]);
  return !Number.isFinite(+d) || now - d > 30 * 86400000 || d > now;
}
let metaPromise;
function snapshotMeta() {
  return metaPromise || (metaPromise = fetch('data/meta.json', { cache: 'no-cache' }).then(r => {
    if (!r.ok) throw Error('metadata'); return r.json();
  }).catch(() => null));
}
function freshnessLabel(meta, id) {
  const c = meta && meta.couches && meta.couches[id];
  if (!c) return 'Date de collecte inconnue';
  const date = c.collecte_le || (!c.erreur && c.objets != null ? meta.genere_le : null);
  const d = date && new Date(date);
  const label = d && Number.isFinite(+d) ? 'Collecte : ' + d.toLocaleDateString('fr-FR') : 'Date de collecte inconnue';
  return label + (c.erreur ? ' · dernière tentative en échec' : '') + (d && Date.now()-d > 14*86400000 ? ' · à actualiser' : '');
}
function fillFreshness(el) {
  snapshotMeta().then(meta => { if (el.isConnected) el.querySelectorAll('[data-freshness]').forEach(n => { n.textContent = freshnessLabel(meta, n.dataset.freshness); }); });
}
const WASTE_URL='https://www.saintgermainbouclesdeseine.fr/vivre-ici/gerer-mes-dechets/collecte-des-dechets/collectes-de-la-commune-de-maisons-laffitte/';
const PARK_URL='https://www.maisonslaffitte.fr/Stationnement/10102/';
function wasteLinks() {
  return `<p><a href="${WASTE_URL}" target="_blank" rel="noopener">Calendrier officiel personnalisé par adresse (Boucles_tri)</a></p><h3>Déchetteries accessibles aux habitants</h3><ul class="list"><li><div><span class="t"><b>Chambourcy</b><small>4 route de Mantes · badge préalable</small><a href="https://www.saintgermainbouclesdeseine.fr/vivre-ici/gerer-mes-dechets/les-dechetteries/la-dechetterie-intercommunale/" target="_blank" rel="noopener">Horaires et accès</a></span></div></li><li><div><span class="t"><b>SITRU — Carrières-sur-Seine</b><small>2 rue de l’Union · carte préalable</small><a href="https://www.saintgermainbouclesdeseine.fr/vivre-ici/gerer-mes-dechets/les-dechetteries/la-dechetterie-du-sitru/" target="_blank" rel="noopener">Horaires et accès</a></span></div></li></ul><p class="note">Source : agglomération, consultée le 21/12/2026.</p>`;
}
const PRACTICAL_WASTE={title:'Déchets et tri',render(el){
  el.innerHTML=`<div class="card"><button class="btn" id="waste-address">Consulter les déchets à mon adresse</button><p class="note">Les jours de collecte sont confirmés par le service officiel.</p>${wasteLinks()}</div><div class="card"><button class="btn ghost" id="waste-tri">Points de tri sur la carte</button></div>`;
  el.querySelector('#waste-address').onclick=()=>{const a=savedAddress();if(a)addressView(a.lon,a.lat,a.label,{cle:a.cle});else q.focus();};
  el.querySelector('#waste-tri').onclick=()=>openHomeCategory('Points de tri');
}};
const PRACTICAL_PARK={title:'Stationnement',render(el){
  el.innerHTML=`<div class="card"><h3>Stationnement en ville</h3><p>Zones orange et verte : payantes du lundi au samedi, avec gratuité le dimanche et les jours fériés. Zone orange : 30 minutes gratuites par jour et par plaque, après identification. Zone verte : gratuite en août.</p><h3>Zone bleue</h3><p>Disque obligatoire selon la signalisation : rue de la Digue, chemin de la Digue, rue du Maréchal Galliéni et parking du centre aquatique / Gilbert Roques.</p><p>Les limites exactes, tarifs et durées sont à vérifier sur place.</p><a href="${PARK_URL}" target="_blank" rel="noopener">Plan et règles officiels de la mairie</a><p class="note">Source municipale consultée le 21/12/2026. Aucune disponibilité en temps réel.</p></div>`;
}};
const PRACTICAL_WORKS={title:'Travaux et perturbations',render(el){
  el.innerHTML=`<div class="card"><p>Consultez les annonces officielles avant votre déplacement. Aucun flux géolocalisé de travaux n’est intégré actuellement.</p><ul class="list">${VILLE.liens.filter(l=>/travaux|flash/i.test(l.titre)).map(l=>`<li><a href="${esc(l.url)}" target="_blank" rel="noopener"><span class="t"><b>${esc(l.titre)}</b></span>${icon('external-link',16)}</a></li>`).join('')}</ul></div>`;
}};
function pratiqueCard(el) {
  const m = prochainMarche(), E = VILLE.encombrants;
  const quand = m ? (m.enCours ? 'Aujourd’hui, jusqu’en début d’après-midi' : m.aujourdhui ? 'Aujourd’hui, le matin' : jourLong(m.date) + ', le matin') : '';
  const enc = E.zones.map(z => { const d = prochaineMensuelle(z.rang, E.jour); return `${z.nom} : ${d ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '–'}`; }).join(' · ');
  const deee = prochaineMensuelle(VILLE.deee.rang, VILLE.deee.jour, new Date(), VILLE.deee.sauf);
  el.innerHTML = `<p class="note">${municipalFreshness(VILLE.releve) ? 'Informations à vérifier : relevé ancien ou inconnu. ' : ''}Dates calculées selon les règles habituelles ; exceptions et jours fériés à confirmer auprès de la mairie.</p><ul class="list">
    <li><button type="button" id="gomarche">${bub('shopping-basket', '#be185d')}<span class="t"><b>Marché du centre-ville</b><small>${esc(quand)} · mercredi et samedi</small></span>${icon('chevron-right', 18)}</button></li>
    <li><div>${bub('trash-2', '#0e7490', true)}<span class="t"><b>Encombrants</b><small>${esc(enc)} · <a href="${esc(VILLE.encombrants.page)}" target="_blank" rel="noopener">Règles officielles</a></small></span></div></li>
    <li><div>${bub('recycle', '#4d7c0f', true)}<span class="t"><b>DEEE et déchets toxiques</b><small>${deee ? esc(jourLong(deee)) + ', 9 h à 13 h, place de l’église Saint-Nicolas' : '–'} · <a href="${esc(VILLE.deee.page)}" target="_blank" rel="noopener">Source officielle</a></small></span></div></li>
    <li><a href="${esc(VILLE.mairie.page)}" target="_blank" rel="noopener">${bub('landmark', '#12355b', true)}<span class="t"><b>Mairie, ${esc(VILLE.mairie.adresse)}</b><small>${esc(VILLE.mairie.horaires)} · ${esc(VILLE.mairie.tel)}</small></span>${icon('external-link', 16)}</a></li>
    ${VILLE.liens.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${bub(l.icon, '#7a5c3e', true)}<span class="t"><b>${esc(l.titre)}</b><small>${esc(l.note)}</small></span>${icon('external-link', 16)}</a></li>`).join('')}</ul>
    <p class="note">Informations publiées par la mairie sur <a href="${esc(VILLE.site)}" target="_blank" rel="noopener">maisonslaffitte.fr</a>, relevées le ${esc(VILLE.releve)}.</p>`;
  el.querySelector('#gomarche').addEventListener('click', async () => {
    try {
      const j = await Q.geocode(VILLE.marche.requete), f = j.features && j.features[0];
      if (f) return addressView(f.geometry.coordinates[0], f.geometry.coordinates[1], VILLE.marche.lieu, { cle: f.properties.id });
    } catch (e) {}
    window.open(VILLE.marche.page, '_blank', 'noopener');
  });
}
/* ---------- vue : accueil ---------- */
const HOME_ACTIONS = [
  { id: 'proximite', title: 'Autour de moi', desc: 'Santé, commerces et services proches', icon: 'map-pin', color: '#12355b' },
  { id: 'quartier', title: 'Mon quartier', desc: 'Les informations utiles à votre adresse', icon: 'house', color: '#0f8a5f' },
  { id: 'pratique', title: 'Vie pratique', desc: 'Marché, déchets et services publics', icon: 'recycle', color: '#0e7490' },
  { id: 'mobilite', title: 'Se déplacer', desc: 'Transports, vélo et itinéraires', icon: 'bus', color: '#1d4ed8' }
];
function openHomeCategory(label) {
  const cat = CATEGORIES.find(c => c.label === label);
  if (cat) show(categoryView(cat), { snap: 'half' });
}
const LOCAL_ADDRESS = 'ml.address.v1', LOCAL_PLACES = 'ml.places.v1';
function readLocal(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function writeLocal(key, value) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); return true; } catch { toast('Stockage local indisponible.'); return false; } }
function savedAddress() {
  const a = readLocal(LOCAL_ADDRESS, null);
  return a && Number.isFinite(a.lon) && Number.isFinite(a.lat) && Math.abs(a.lon)<=180 && Math.abs(a.lat)<=90 && typeof a.label === 'string' ? a : null;
}
function savedPlaces() {
  const p = readLocal(LOCAL_PLACES, []);
  return Array.isArray(p) ? p.filter(x => x && typeof x.title === 'string' && typeof x.hash === 'string' && /^lieu-[a-z0-9-]+@-?\d+\.\d+,-?\d+\.\d+$/.test(x.hash)) : [];
}
const QUARTIER_ENTRY = { title: 'Mon quartier', render(el) {
  const a = savedAddress(), places = savedPlaces();
  el.innerHTML = `<div class="hero"><h1>Mon quartier</h1><p>Votre adresse et vos lieux utiles, enregistrés uniquement dans ce navigateur.</p></div>
    ${a ? `<div class="card"><h3>Mon adresse</h3><p>${esc(a.label)}</p><div class="row"><button class="btn" id="saved-open">Voir mon quartier</button><button class="btn ghost" id="saved-remove">Supprimer</button></div></div>` : ''}
    <div class="row"><button class="btn" type="button" id="home-address">${a ? 'Changer d’adresse' : 'Rechercher une adresse'}</button><button class="btn ghost" type="button" id="home-map">Choisir sur la carte</button></div>
    <div class="sec">Mes lieux favoris</div><div class="card"><ul class="list" id="saved-places">${places.map((p,i) => `<li><div><span class="t"><button class="btn ghost" data-open="${i}">${esc(p.title)}</button></span><button class="btn ghost" data-share="${i}">Partager</button><button class="btn ghost" data-remove="${i}" aria-label="Retirer ${esc(p.title)}">Retirer</button></div></li>`).join('') || '<li><div>Aucun favori. Enregistrez un lieu depuis sa fiche.</div></li>'}</ul></div>`;
  el.querySelector('#home-address').addEventListener('click', () => q.focus());
  el.querySelector('#home-map').addEventListener('click', () => { if (mobile()) snap('peek'); else hidePanel(true); });
  el.querySelector('#saved-open')?.addEventListener('click', () => addressView(a.lon,a.lat,a.label,{cle:a.cle}));
  el.querySelector('#saved-remove')?.addEventListener('click', () => { if(writeLocal(LOCAL_ADDRESS,null)) show(QUARTIER_ENTRY,{replace:true}); });
  el.querySelector('#saved-places').addEventListener('click', e => {
    const b = e.target.closest('[data-remove],[data-share],[data-open]');
    if (!b) return;
    if (b.dataset.open != null) { const p=places[+b.dataset.open]; setHash(p.hash); routeHash(); }
    else if (b.dataset.share != null) { const p=places[+b.dataset.share]; partager(p.hash,p.title); }
    else if(writeLocal(LOCAL_PLACES,places.filter((_,i)=>i!==+b.dataset.remove))) show(QUARTIER_ENTRY,{replace:true});
  });
} };
function homeActionView(id) {
  const action = HOME_ACTIONS.find(a => a.id === id);
  const labels = id === 'mobilite' ? ['Arrêts et gare', 'Stationnement vélo', 'Bornes de recharge'] :
    id === 'pratique' ? ['Points de tri', 'Toilettes publiques', 'Points d’eau', 'Mairie'] :
    ['Pharmacies', 'Médecins', 'Défibrillateurs', 'Boulangeries', 'Commerces', 'Aires de jeux', 'Bibliothèques'];
  return { title: action.title, render(el) {
    el.innerHTML = `<div class="hero"><h1>${esc(action.title)}</h1><p>${esc(action.desc)}.</p></div>
      ${id === 'proximite' ? '<button class="btn" type="button" id="home-locate">Utiliser ma position</button><p class="note">Sans localisation, les résultats utilisent l’adresse affichée ou le centre de la carte.</p>' : ''}
      <div class="sec">Trouver un lieu</div><div class="card"><ul class="list">${labels.map(label => {
        const c = CATEGORIES.find(x => x.label === label); if (!c) return '';
        const L = L_(c.layer);
        return `<li><button type="button" data-cat="${esc(label)}">${bub(L.icon, L.color)}<span class="t"><b>${esc(label)}</b></span>${icon('chevron-right', 18)}</button></li>`;
      }).join('')}</ul></div>
      ${id === 'pratique' || id === 'mobilite' ? '<div class="card"><div class="row"><button class="btn ghost" data-practical="waste">Déchets et tri</button><button class="btn ghost" data-practical="park">Stationnement</button><button class="btn ghost" data-practical="works">Travaux et perturbations</button></div></div>' : ''}
      ${id === 'pratique' ? '<div class="sec">Au quotidien</div><div class="card" id="home-pratique"></div>' : ''}
      ${id === 'mobilite' ? '<p class="note">Choisissez un lieu pour calculer un itinéraire à pied ou en voiture.</p>' : ''}`;
    el.addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (b) openHomeCategory(b.dataset.cat); });
    el.querySelectorAll('[data-practical]').forEach(b=>b.onclick=()=>show({waste:PRACTICAL_WASTE,park:PRACTICAL_PARK,works:PRACTICAL_WORKS}[b.dataset.practical],{snap:'half'}));
    const locate = el.querySelector('#home-locate');
    if (locate) locate.addEventListener('click', () => document.getElementById('locate').click());
    const pratique = el.querySelector('#home-pratique');
    if (pratique) pratiqueCard(pratique);
  } };
}
const HOME = { title: 'Maisons-Laffitte', render(el) {
  el.innerHTML = `
    <div class="hero"><h1>Votre ville au quotidien</h1>
      <p>Trouvez les services utiles, explorez votre quartier et préparez vos déplacements.</p>
    </div>
    <div class="sec">Que souhaitez-vous faire ?</div>
    <div class="card"><ul class="list" id="home-actions">
      ${HOME_ACTIONS.map(a => `<li><button type="button" data-action="${a.id}">${bub(a.icon, a.color)}<span class="t"><b>${esc(a.title)}</b><small>${esc(a.desc)}</small></span>${icon('chevron-right', 18)}</button></li>`).join('')}
    </ul></div>
    <div class="sec">Accès rapides</div>
    <div class="card"><ul class="list" id="home-quick">${['Pharmacies', 'Défibrillateurs', 'Arrêts et gare', 'Aires de jeux'].map(label => `<li><button type="button" data-cat="${esc(label)}"><span class="t"><b>${esc(label)}</b></span>${icon('chevron-right', 18)}</button></li>`).join('')}</ul></div>
    <div class="sec">Explorer la carte</div>
    <div class="hero"><div class="stats" id="stats">
        <div class="stat"><b>–</b><span>habitants</span></div><div class="stat"><b>–</b><span>km²</span></div><div class="stat"><b>${LAYERS.length}</b><span>couches</span></div>
      </div></div>
    
    <div class="tiles">${GROUPS.map(g => `<button class="tile" type="button" data-g="${g.id}" style="--c:${esc(L_(g.layers[0]).color)}" aria-pressed="${groupOn(g)}">${bub(g.icon, L_(g.layers[0]).color)}${esc(g.label)}</button>`).join('')}
      <button class="tile" type="button" id="alllayers" style="--c:#12355b">${bub('layers', '#12355b', true)}Toutes les couches</button></div>
    <div class="sec">Balades guidées</div>
    <div class="card"><ul class="list" id="balades">${BALADES.map(b => `<li><button type="button" data-b="${b.id}">${bub('footprints', '#0f8a5f')}<span class="t"><b>${esc(b.titre)}</b><small>${esc(b.duree)} · ${b.etapes.length} étapes</small></span>${icon('chevron-right', 18)}</button></li>`).join('')}
      <li><button type="button" id="go1950">${bub('history', '#7a5c3e')}<span class="t"><b>La ville en 1950</b><small>Comparer les photos aériennes d’hier et d’aujourd’hui</small></span>${icon('chevron-right', 18)}</button></li></ul></div>
    <div class="sec">Au quotidien</div>
    <div class="card" id="pratique"></div>
    <div class="sec">En direct</div>
    <div id="live"></div>
    <div class="sec">À propos</div>
    <div class="card"><ul class="list"><li><button type="button" id="gosrc">${bub('info', '#12355b', true)}<span class="t"><b>Sources des données</b><small>${LAYERS.length} couches, toutes publiques et ouvertes</small></span>${icon('chevron-right', 18)}</button></li></ul></div>
    <p class="foot">Données : IGN, Géoportail de l’urbanisme, Géorisques, Île-de-France Mobilités, Éducation nationale, ministère des Sports, Géo’DAE, Hub’Eau, DVF, INSEE, © contributeurs OpenStreetMap. Icônes Lucide.</p>`;
  el.querySelector('#home-actions').addEventListener('click', e => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    if (b.dataset.action === 'quartier') {
      show(QUARTIER_ENTRY, { snap: 'half' });
    } else {
      show(homeActionView(b.dataset.action), { snap: 'half' });
    }
  });
  el.querySelector('#home-quick').addEventListener('click', e => {
    const b = e.target.closest('[data-cat]');
    if (b) openHomeCategory(b.dataset.cat);
  });
  el.querySelector('.tiles').addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) toggleGroup(b.dataset.g); });
  $('#alllayers').addEventListener('click', () => show(LAYERS_VIEW, { snap: 'full' }));
  $('#balades').addEventListener('click', e => {
    const b = e.target.closest('[data-b]');
    if (b) { const x = BALADES.find(y => y.id === b.dataset.b); setHash('balade-' + x.id); show(baladeView(x), { snap: 'half' }); }
    if (e.target.closest('#go1950')) { if (!map2) toggleCompare(); if (mobile()) snap('peek'); }
  });
  pratiqueCard($('#pratique'));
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
  const hash = 'lieu-' + L.id + '@' + ll[0].toFixed(5) + ',' + ll[1].toFixed(5);
  return { title: L.label, render(el) {
    setHash(hash);
    const rws = rows.filter(([k, v]) => (L.type !== 'circle' || !['Adresse', 'Horaires', 'Téléphone'].includes(k)) && v !== '' && v !== null && v !== undefined && !(typeof v === 'number' && isNaN(v)));
    const address = p.adresse || [p['addr:housenumber'], p['addr:street']].filter(Boolean).join(' ');
    const phone = String(p.phone || p['contact:phone'] || p.telephone || p.tel || '').trim();
    const tel = phone.replace(/[\s().-]/g, '');
    const ouv = p.opening_hours ? etatOuverture(p.opening_hours) : null;
    const acc = accessibilite(p, L.id);
    const accTxt = { oui: 'Accessible en fauteuil', partiel: 'Accès partiel en fauteuil', non: 'Non accessible en fauteuil' }[acc];
    el.innerHTML = `
      <div class="hero" style="display:flex;gap:12px;align-items:center">${bub(L.icon, L.color)}<div><h1 style="font-size:21px">${esc(title)}</h1><p>${esc(L.label)}</p></div></div>
      ${ouv || accTxt ? `<div class="facts" style="margin-top:0">${ouv ? `<span class="pill ${ouv.ouvert ? 'ok' : 'alerte'}">${icon('clock', 14)}${esc(ouv.texte)}</span>` : ''}${accTxt ? `<span class="pill ${acc === 'non' ? '' : 'info'}">${icon('accessibility', 14)}${esc(accTxt)}</span>` : ''}</div>` : ''}
      ${rws.length ? `<div class="card"><dl class="kv">${rws.map(([k, v]) => {
        const val = v && typeof v === 'object' && v.href ? (safeUrl(v.href) ? `<a href="${esc(v.href)}" target="_blank" rel="noopener">${esc(v.text)} ${icon('arrow-up-right', 14).replace('class="ic"', 'class="ic" style="display:inline;vertical-align:-2px"')}</a>` : '') : esc(v);
        return val ? `<dt>${esc(k)}</dt><dd>${val}</dd>` : '';
      }).join('')}${L.type !== 'circle' && p.opening_hours && !ouv ? `<dt>Horaires</dt><dd>${esc(p.opening_hours)}</dd>` : ''}</dl></div>` : ''}
      ${L.type === 'circle' ? `<div class="card"><h3>Informations pratiques</h3><dl class="kv"><dt>Adresse</dt><dd>${esc(address || 'Non renseignée')}</dd><dt>Horaires</dt><dd>${esc(p.opening_hours || 'Non renseignés')}</dd><dt>Accessibilité</dt><dd>${esc(accTxt || 'Non renseignée')}</dd><dt>Téléphone</dt><dd>${/^\+?\d{3,15}$/.test(tel) ? `<a href="tel:${esc(tel)}">${esc(phone)}</a>` : esc(phone || 'Non renseigné')}</dd></dl></div>` : ''}
      <div class="card"><h3>${bub('route', '#1d4ed8', true)}Y aller</h3>
        <div class="row"><div class="seg" id="rseg" role="group" aria-label="Mode de déplacement"><button type="button" data-p="pedestrian" aria-pressed="false">${icon('footprints', 15)} À pied</button><button type="button" data-p="car" aria-pressed="false">${icon('car-front', 15)} En voiture</button></div></div>
        <p class="note" id="rinfo">Depuis ${pin ? 'l’adresse affichée' : me ? 'votre position' : 'votre position (autorisation demandée)'}. Tracé par l’IGN. Les obstacles et l’accessibilité du trajet en fauteuil ne sont pas vérifiés.</p>
        <p class="note"><a href="https://www.google.com/maps/dir/?api=1&destination=${ll[1]},${ll[0]}&travelmode=transit" target="_blank" rel="noopener">En transports en commun (Google Maps)</a></p></div>
      <div class="row" style="margin:4px 0 12px">
        <button class="btn" type="button" id="toaddr">${icon('house', 18)}Tout sur cet endroit</button>
        <button class="btn ghost" type="button" id="favorite">Enregistrer ce lieu</button>
        <button class="btn ghost" type="button" id="share">${icon('share-2', 18)}Partager</button>
        <button class="btn ghost" type="button" id="report">${icon('flag', 18)}Signaler une erreur</button>
      </div>
      <p class="note">Source : <a href="${esc(safeUrl(L.url))}" target="_blank" rel="noopener">${esc(L.src)}</a> · ${esc(L.lic)} · <span data-freshness="${esc(L.id)}">Date de collecte inconnue</span></p>`;
    fillFreshness(el);
    $('#toaddr').addEventListener('click', () => addressView(ll[0], ll[1], null, { fromClick: true }));
    const fav = el.querySelector('#favorite');
    const favLabel = () => { fav.textContent = savedPlaces().some(p=>p.hash===hash) ? 'Retirer des favoris' : 'Enregistrer ce lieu'; };
    favLabel();
    fav.addEventListener('click', () => { const p=savedPlaces(); if(writeLocal(LOCAL_PLACES,p.some(x=>x.hash===hash)?p.filter(x=>x.hash!==hash):[...p,{hash,title:String(title)}])) favLabel(); });
    $('#share').addEventListener('click', () => partager(hash, title));
    $('#report').addEventListener('click', () => show(reportView(ll, `${L.label} : ${title}`, L.src === 'OpenStreetMap'), { snap: 'full' }));
    $('#rseg').addEventListener('click', e => {
      const b = e.target.closest('[data-p]'); if (!b) return;
      el.querySelectorAll('#rseg button').forEach(x => x.setAttribute('aria-pressed', x === b));
      tracer(ll, b.dataset.p, document.getElementById('rinfo'));
    });
  }, onLeave: () => { select(null); clearRoute(); } };
}

/* ---------- itinéraires (IGN) ---------- */
function clearRoute() { if (map.getSource('route')) map.getSource('route').setData(fc([])); }
function origine() {
  if (pin) { const c = pin.getLngLat(); return Promise.resolve([c.lng, c.lat]); }
  if (me) { const c = me.getLngLat(); return Promise.resolve([c.lng, c.lat]); }
  return new Promise((ok, ko) => {
    if (!navigator.geolocation) return ko(new Error('geo'));
    navigator.geolocation.getCurrentPosition(pos => { placeMe([pos.coords.longitude, pos.coords.latitude], false); ok([pos.coords.longitude, pos.coords.latitude]); }, ko, { enableHighAccuracy: true, timeout: 10000 });
  });
}
let routeVersion=0;
async function tracer(dest, profil, info) {
  const version=++routeVersion;
  clearRoute();
  if (info) info.textContent = 'Calcul de l’itinéraire…';
  try {
    const from = await origine();
    const j = await Q.itineraire(from, dest, profil);
    if(version!==routeVersion || (info && !info.isConnected))return;
    map.getSource('route').setData(fc([{ type: 'Feature', properties: { profil }, geometry: j.geometry }]));
    map.fitBounds(bounds(j.geometry), { padding: 60, maxZoom: 17, duration: 900 });
    const min = Number.isFinite(j.duration) && j.duration > 0 ? Math.max(1,Math.round(j.duration/60)) : profil === 'pedestrian' ? walk(j.distance / 1.3) : null;
    if (info) info.textContent = `${distTxt(j.distance)} · ${min===null?'durée inconnue': 'environ '+min+' min'} ${profil === 'pedestrian' ? 'à pied' : 'en voiture'}, depuis ${pin ? 'l’adresse affichée' : 'votre position'}.`;
  } catch (e) {
    if (version===routeVersion && info && info.isConnected) info.textContent = 'Itinéraire indisponible (position refusée ou service IGN injoignable).';
  }
}

/* ---------- partage ---------- */
function setHash(h) { try { history.replaceState(null, '', '#' + h); } catch (e) {} }
async function partager(hash, titre) {
  const url = location.origin + location.pathname + '#' + hash;
  try {
    if (navigator.share) { await navigator.share({ title: titre + ' · Maisons-Laffitte en cartes', url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Lien copié dans le presse-papiers'); }
  catch (e) { toast(url, 8000); }
}

/* ---------- signalement (note OpenStreetMap) ---------- */
function reportView(ll, contexte, osm) {
  return { title: 'Signaler une erreur', render(el) {
    if (!osm) { el.innerHTML = `<div class="card"><h3>Signaler au producteur</h3><p>Cette donnée ne provient pas d’OpenStreetMap. Consultez sa source officielle pour demander une correction.</p><button class="btn" id="report-source">Voir les sources</button></div>`; el.querySelector('#report-source').onclick=()=>show(SOURCES_VIEW,{snap:'full'}); return; }
    el.innerHTML = `
      <div class="hero"><h1 style="font-size:21px">Une information est fausse ou manque ?</h1>
        <p>Votre message est déposé comme <b>note publique</b> sur OpenStreetMap, à cet endroit précis. Les contributeurs bénévoles de la carte la vérifient et corrigent. ${osm ? '' : 'Pour ce type de donnée (source officielle), la note sert de signalement : la correction dépend du producteur indiqué en bas de la fiche.'}</p></div>
      <div class="card">
        <label class="field">Qu’est-ce qui ne va pas ?<textarea id="rtxt" rows="5" maxlength="1500" placeholder="Exemple : cette pharmacie a fermé ; l’entrée est rue X ; les horaires ont changé…" style="min-height:120px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--soft);color:var(--ink);font:inherit;font-size:16px;resize:vertical"></textarea></label>
        <p class="note">N’indiquez pas d’informations personnelles : la note est visible par tous, sans compte.</p>
        <label class="field"><input type="checkbox" id="rconsent"> Je comprends que le texte et la position seront publics.</label><div class="row" style="margin-top:10px"><button class="btn" type="button" id="rsend">${icon('flag', 18)}Envoyer la note</button></div>
        <p class="note" id="rres"></p></div>`;
    $('#rsend').addEventListener('click', async () => {
      if (!el.querySelector('#rconsent').checked) { el.querySelector('#rres').textContent='Confirmez la publication publique.'; return; }
      const t = $('#rtxt').value.trim();
      if (t.length < 10) { $('#rres').textContent = 'Décrivez le problème en quelques mots (10 caractères minimum).'; return; }
      $('#rsend').disabled = true; $('#rres').textContent = 'Envoi…';
      try {
        const j = await Q.noteOSM(ll[0], ll[1], `${t}\n\nSignalé via « Maisons-Laffitte en cartes »`);
        if (!el.isConnected) return;
        const id = j && j.properties && j.properties.id;
        $('#rres').innerHTML = `Merci, la note est publiée${id ? ` : <a href="https://www.openstreetmap.org/note/${encodeURIComponent(id)}" target="_blank" rel="noopener">voir la note n° ${esc(id)}</a>` : '.'}`;
      } catch (e) { if (!el.isConnected) return; $('#rres').textContent = 'Envoi impossible pour le moment. Réessayez plus tard.'; $('#rsend').disabled = false; }
    });
  } };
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
  { id: 'sport', label: 'Équipement sportif', pick: () => true, sub: p => p.type },
  { id: 'sante', label: 'Professionnel de santé', pick: () => true },
  { id: 'commerces', label: 'Commerce', pick: () => true },
  { id: 'services', label: 'Service', pick: () => true },
  { id: 'tri', label: 'Point de tri', pick: () => true }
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
    </div>
    <div class="row noprint" style="margin:2px 0 4px">
      <button class="btn" type="button" id="asave">Enregistrer comme mon adresse</button>
      <button class="btn ghost" type="button" id="ashare">${icon('share-2', 17)}Partager</button>
      <button class="btn ghost" type="button" id="aprint">${icon('printer', 17)}Imprimer</button>
      <button class="btn ghost" type="button" id="areport">${icon('flag', 17)}Signaler</button>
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
    <p class="note">Affiche sur la carte la zone accessible à pied, par le réseau des rues (IGN).</p><p id="isostatus" role="status"></p><ul class="list" id="isoplaces"></ul></div>`;
  h += `<div class="card"><h3>${bub('map-pin', '#d0202f', true)}Services de mon quartier</h3><ul class="list" id="near"><li><div><span class="t"><small>Calcul en cours…</small></span></div></li></ul>
    <p class="note">Distances à vol d’oiseau, temps de marche estimé. La carte scolaire n’est pas publiée : l’école la plus proche n’est pas forcément celle du secteur.</p></div>`;
  h += '<div class="card" id="prixcard" hidden></div>';
  h += `<div class="card" id="dechets"><h3>${bub('recycle', '#4d7c0f', true)}Déchets</h3><div class="skel"></div></div>`;
  h += '<div class="card" id="quartier" hidden></div>';
  h += '<div class="card" id="projets" hidden></div>';
  h += '<div class="card" id="ventes" hidden></div>';
  h += `<p class="note printonly">Fiche éditée le ${new Date().toLocaleDateString('fr-FR')} sur Maisons-Laffitte en cartes, à partir de données publiques ouvertes (IGN, Géoportail de l’urbanisme, Géorisques, IDFM, Éducation nationale, INSEE, DVF, OpenStreetMap).</p>`;
  el.innerHTML = h;
  const hashA = 'adresse@' + lon.toFixed(5) + ',' + lat.toFixed(5);
  setHash(hashA);
  const save = el.querySelector('#asave');
  const same = () => { const a=savedAddress(); return a && a.lon===lon && a.lat===lat; };
  const saveLabel = () => { save.textContent = same() ? 'Retirer mon adresse' : 'Enregistrer comme mon adresse'; };
  saveLabel();
  save.addEventListener('click', () => { if(writeLocal(LOCAL_ADDRESS,same()?null:{lon,lat,label,cle:opt.cle||null})) saveLabel(); });
  $('#ashare').addEventListener('click', () => partager(hashA, label));
  $('#aprint').addEventListener('click', () => window.print());
  $('#areport').addEventListener('click', () => show(reportView(ll, 'Adresse : ' + label, true), { snap: 'full' }));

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
  let isoVersion=0;
  el.querySelector('#isoseg').addEventListener('click', async e => {
    const b2=e.target.closest('[data-m]'); if(!b2)return;
    const version=++isoVersion, on=b2.getAttribute('aria-pressed')!=='true';
    const status=el.querySelector('#isostatus'), list=el.querySelector('#isoplaces');
    el.querySelectorAll('#isoseg button').forEach(x=>x.setAttribute('aria-pressed',on&&x===b2));
    map.getSource('iso').setData(fc([])); list.replaceChildren(); status.textContent='';
    if(!on)return;
    status.textContent='Calcul en cours…';
    try {
      const j=await Q.isochrone(lon,lat,+b2.dataset.m);
      if(!el.isConnected||version!==isoVersion)return;
      if(!j.geometry||!['Polygon','MultiPolygon'].includes(j.geometry.type))throw Error('iso');
      map.getSource('iso').setData(fc([{type:'Feature',properties:{},geometry:j.geometry}]));
      map.fitBounds(bounds(j.geometry),{padding:40,duration:900});
      const ids=[...new Set(NEAR.map(n=>n.id))];
      const data=await Promise.allSettled(ids.map(id=>loadLayer(L_(id))));
      if(!el.isConnected||version!==isoVersion)return;
      const matches=[];
      data.forEach((r,i)=>{if(r.status==='fulfilled')for(const f of r.value.features)if(f.geometry.type==='Point'&&inGeom(f.geometry.coordinates,j.geometry))matches.push({f,L:L_(ids[i]),d:dist(ll,f.geometry.coordinates)});});
      matches.sort((a,b)=>a.d-b.d);
      status.textContent=matches.length+' lieux recensés dans la zone IGN'+(data.some(r=>r.status==='rejected')?' (sources partielles)':'')+(matches.length>40?' — 40 premiers affichés':'')+'.';
      list.innerHTML=matches.slice(0,40).map((x,i)=>`<li><button type="button" data-iso="${i}"><span class="t"><b>${esc(nameOf(x.f.properties,x.L))}</b><small>${esc(x.L.label)}</small></span><span class="d">${distTxt(x.d)}</span></button></li>`).join('');
      list.onclick=e=>{const b=e.target.closest('[data-iso]');if(b){const x=matches[+b.dataset.iso];openPlace(x.f,x.L);}};
    } catch(err) {
      if(!el.isConnected||version!==isoVersion)return;
      status.textContent='Zone IGN indisponible. Consultez les distances estimées ci-dessous.';
      el.querySelectorAll('#isoseg button').forEach(x=>x.setAttribute('aria-pressed','false'));
    }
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
  showQuartier(ll, el);
  showProjets(ll, el);
  showVentes(ll, el);
  showDechets(ll, label, byId, el);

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
/* ---------- fiche adresse : quartier, projets, déchets ---------- */
async function showQuartier(ll, el) {
  try {
    const iris = await loadLayer(L_('iris'));
    const card = el.querySelector('#quartier'); if (!card) return;
    const q = iris.features.find(f => inGeom(ll, f.geometry));
    if (!q) return;
    const p = q.properties, all = iris.features.map(f => f.properties).filter(x => x.population);
    const tot = all.reduce((s, x) => s + x.population, 0);
    const moy = k => tot ? Math.round(all.reduce((s, x) => s + (x[k] || 0) * x.population, 0) / tot) : null;
    const bar = (v, m, lab) => v == null ? '' : `<div style="margin:8px 0"><div class="row" style="justify-content:space-between"><span class="small">${lab}</span><span class="small"><b>${v} %</b> <span class="muted">(ville : ${m} %)</span></span></div>
      <div style="height:8px;border-radius:4px;background:var(--soft);overflow:hidden;margin-top:4px"><div style="height:100%;width:${Math.min(100, v * 2.5)}%;background:#12355b;border-radius:4px"></div></div></div>`;
    card.hidden = false;
    card.innerHTML = `<h3>${bub('grid-2x2', '#4b5563', true)}Quartier ${esc(p.nom_iris || '')}</h3>
      ${p.population ? `<p style="margin:0"><span class="big" style="font-size:26px">${fmt(p.population)}</span> <span class="muted">habitants, ${tot ? Math.round(100 * p.population / tot) : '–'} % de la ville</span></p>` : '<p class="muted small" style="margin:0">Chiffres de population disponibles après la collecte hebdomadaire.</p>'}
      ${bar(p.part_0_14, moy('part_0_14'), 'Moins de 15 ans')}${bar(p.part_65p, moy('part_65p'), '65 ans et plus')}
      <p class="note">INSEE, recensement ${esc(p.millesime || '')}, découpage IRIS (IGN).</p>`;
  } catch (e) {}
}
async function showProjets(ll, el) {
  try {
    const d = await loadLayer(L_('permis'));
    const card = el.querySelector('#projets'); if (!card) return;
    const near = d.features.map(f => ({ f, d: dist(ll, f.geometry.coordinates) })).filter(x => x.d < 300).sort((a, b) => String(b.f.properties.date).localeCompare(String(a.f.properties.date)));
    card.hidden = false;
    card.innerHTML = `<h3>${bub('hammer', '#b45309', true)}Projets autour (300 m)</h3>` + (near.length
      ? `<ul class="list" id="projlist">${near.slice(0, 6).map((x, i) => `<li><button type="button" data-k="${i}">${bub('hammer', '#b45309')}<span class="t"><b>${esc(x.f.properties.nom)}</b><small>${esc(x.f.properties.adresse || 'Parcelle ' + x.f.properties.parcelle)} · ${x.f.properties.date ? new Date(x.f.properties.date).toLocaleDateString('fr-FR') : ''}${x.f.properties.etat ? ' · ' + esc(x.f.properties.etat) : ''}</small></span><span class="d">${distTxt(x.d)}</span></button></li>`).join('')}</ul>
         ${near.length > 6 ? `<p class="note">Et ${near.length - 6} autre(s) : activez la couche « Permis » pour tout voir.</p>` : ''}`
      : '<p class="muted small" style="margin:0">Aucun permis délivré dans les trois dernières années à moins de 300 m.</p>') +
      '<p class="note">Permis de construire, d’aménager et de démolir délivrés (Sitadel, ministère de la Transition écologique).</p>';
    const ul = card.querySelector('#projlist');
    if (ul) ul.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) openPlace(near[+b.dataset.k].f, L_('permis')); });
  } catch (e) {}
}
async function showVentes(ll, el) {
  try {
    const d = await loadLayer(L_('ventes'));
    const card = el.querySelector('#ventes'); if (!card) return;
    const near = d.features.map(f => ({ f, d: dist(ll, f.geometry.coordinates) })).filter(x => x.d < 400).sort((a, b) => String(b.f.properties.date).localeCompare(String(a.f.properties.date)));
    card.hidden = false;
    const m2 = near.map(x => x.f.properties.prix_m2).sort((a, b) => a - b);
    const med = m2.length >= 5 ? m2[Math.floor(m2.length / 2)] : null;
    card.innerHTML = `<h3>${bub('house', '#be123c', true)}Ventes de logements autour (400 m)</h3>` + (near.length
      ? `${med ? `<p style="margin:0 0 6px"><b>${Math.round(med).toLocaleString('fr-FR')} €/m²</b> <span class="muted small">prix médian de ${near.length} ventes sur 5 ans</span></p>` : `<p class="muted small" style="margin:0 0 6px">${near.length} vente(s) sur 5 ans, trop peu pour un prix médian fiable.</p>`}
         <ul class="list" id="ventlist">${near.slice(0, 5).map((x, i) => { const p = x.f.properties; return `<li><button type="button" data-k="${i}">${bub('house', '#be123c')}<span class="t"><b>${esc(p.logement)} · ${esc(p.surface)} m²${p.pieces ? ' · ' + esc(p.pieces) + ' p.' : ''} · ${Number(p.prix).toLocaleString('fr-FR')} €</b><small>${new Date(p.date).toLocaleDateString('fr-FR')} · ${Number(p.prix_m2).toLocaleString('fr-FR')} €/m²</small></span><span class="d">${distTxt(x.d)}</span></button></li>`; }).join('')}</ul>
         ${near.length > 5 ? `<p class="note">Et ${near.length - 5} autre(s) : activez la couche « Ventes de logements » pour tout voir.</p>` : ''}`
      : '<p class="muted small" style="margin:0">Aucune vente de logement enregistrée à moins de 400 m sur cinq ans.</p>') +
      '<p class="note">Ventes réelles passées (DVF, DGFiP), pas des annonces. Les ventes récentes mettent plusieurs mois à apparaître. Un prix dépend de l’état du bien, de l’étage, du terrain : à lire comme un ordre de grandeur.</p>';
    const ul = card.querySelector('#ventlist');
    if (ul) ul.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) openPlace(near[+b.dataset.k].f, L_('ventes')); });
  } catch (e) {}
}
// Calendrier de collecte : data/collecte.json (rempli à partir des calendriers de l'agglomération)
const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const BYDAY = { lundi: 'MO', mardi: 'TU', mercredi: 'WE', jeudi: 'TH', vendredi: 'FR', samedi: 'SA', dimanche: 'SU' };

const jourLong = d => d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
function zoneEnc() { let z = 'ville'; try { z = localStorage.getItem('zoneEnc') || 'ville'; } catch (e) {} return VILLE.encombrants.zones.find(x => x.id === z) || VILLE.encombrants.zones[0]; }
function encombrantsHtml() {
  const E = VILLE.encombrants, z = zoneEnc();
  const d = prochaineMensuelle(z.rang, E.jour), x = prochaineMensuelle(VILLE.deee.rang, VILLE.deee.jour, new Date(), VILLE.deee.sauf);
  return `<div class="seg" role="group" aria-label="Zone de collecte des encombrants" style="margin:10px 0 6px">${E.zones.map(o => `<button type="button" data-z="${o.id}" aria-pressed="${o.id === z.id}">Zone ${esc(o.nom)}</button>`).join('')}</div>
    <dl class="kv"><dt>Encombrants</dt><dd><b>${d ? esc(jourLong(d)) : '–'}</b><br><span class="small">${z.rang === 2 ? '2e' : '4e'} mercredi du mois, ${esc(z.secteurs)}</span></dd>
    <dt>DEEE et toxiques</dt><dd><b>${x ? esc(jourLong(x)) : '–'}</b><br><span class="small">${esc(VILLE.deee.heures)}, ${esc(VILLE.deee.lieu)} (3e samedi, sauf juillet et août)</span></dd></dl>
    <p class="note">${esc(E.regle)} Les limites des zones ne sont pas publiées en carte : repérez votre secteur sur le calendrier de l’agglomération. Source : <a href="${esc(E.page)}" target="_blank" rel="noopener">maisonslaffitte.fr</a>, relevé le ${esc(VILLE.releve)}.</p>`;
}
async function showDechets(ll, label, byId, el) {
  const card = el.querySelector('#dechets'); if (!card) return;
  const head = card.querySelector('h3').outerHTML;
  let sect = null, meta = null;
  try {
    meta = await Q.collecte();
    const rue = norm(String(label).replace(/^\d+\s*(bis|ter)?\s*/i, '').replace(/,?\s*\d{5}.*$/, ''));
    sect = (meta.secteurs || []).find(s => (s.rues || []).some(r => norm(r) === rue)) || null;
  } catch (e) {}
  let tri = null;
  try { const t = await loadLayer(L_('tri')); tri = nearest(t, () => true, ll); } catch (e) {}
  if (!card.isConnected) return;
  let h = head;
  if (sect) {
    h += `<p style="margin:0 0 6px"><span class="pill info">Secteur ${esc(sect.nom)}</span></p><dl class="kv">${(sect.collectes || []).map(c => `<dt>${esc(c.type)}</dt><dd>${esc(c.jours ? c.jours.join(', ') : c.regle || '')}${c.heure ? ' · ' + esc(c.heure) : ''}</dd>`).join('')}</dl>
      <div class="row" style="margin-top:10px"><button class="btn ghost" type="button" id="ics">${icon('calendar-plus', 17)}Ajouter à mon agenda</button></div>
      <p class="note">${esc(meta.source || 'Calendrier de l’agglomération Saint Germain Boucles de Seine')}${meta.maj ? ', mis à jour le ' + esc(meta.maj) : ''}. Les jours fériés peuvent décaler la collecte.</p>`;
  } else {
    h += `<p class="small" style="margin:0 0 8px">Le calendrier de collecte n’est pas publié en données ouvertes. Il est disponible dans l’application <b>boucle_tri</b> de l’agglomération Saint Germain Boucles de Seine, ou sur <a href="https://www.saintgermainbouclesdeseine.fr/" target="_blank" rel="noopener">son site</a>.</p>`;
  }
  h += `<div id="encomb">${encombrantsHtml()}</div>${wasteLinks()}`;
  if (!tri) h += '<p class="note">Aucun point de tri disponible dans les données cartographiques ; consultez le service officiel.</p>';
  if (tri) {
    const p = tri.f.properties, acc = Object.keys(p).filter(k => k.startsWith('recycling:') && p[k] === 'yes').map(k => k.slice(10));
    h += `<ul class="list" style="margin-top:6px"><li><button type="button" id="trinear">${bub('recycle', '#4d7c0f')}<span class="t"><b>Point de tri le plus proche</b><small>${esc(acc.join(', ') || 'conteneur')}</small></span><span class="d">${distTxt(tri.d)}<br>${walk(tri.d)} min</span></button></li></ul>`;
  }
  card.innerHTML = h;
  const enc = card.querySelector('#encomb');
  enc.addEventListener('click', e => { const z = e.target.closest('[data-z]'); if (!z) return; try { localStorage.setItem('zoneEnc', z.dataset.z); } catch (x) {} enc.innerHTML = encombrantsHtml(); });
  const b = card.querySelector('#trinear'); if (b) b.addEventListener('click', () => openPlace(tri.f, L_('tri')));
  const ics = card.querySelector('#ics'); if (ics) ics.addEventListener('click', () => telechargerIcs(sect, label));
}
function telechargerIcs(sect, label) {
  const d0 = new Date(), stamp = d0.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const ymd = x => `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`;
  const ev = [];
  const codes = Object.values(BYDAY), wd = x => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][x.getDay()];
  // Première date qui respecte la règle (sinon les agendas ajoutent une collecte fantôme aujourd'hui)
  const premiere = ok => { for (let k = 0; k < 70; k++) { const x = new Date(d0); x.setDate(d0.getDate() + k); if (ok(x)) return x; } return d0; };
  (sect.collectes || []).forEach((c, i) => {
    let rule = null, start = d0;
    if (c.jours && c.jours.length) {
      const days = c.jours.map(j => BYDAY[norm(j)]).filter(Boolean);
      rule = 'FREQ=WEEKLY;BYDAY=' + days.join(',');
      start = premiere(x => days.includes(wd(x)));
    } else if (c.mensuel && codes.includes(BYDAY[norm(c.mensuel.jour)])) {
      const j = BYDAY[norm(c.mensuel.jour)], n = +c.mensuel.rang;
      rule = `FREQ=MONTHLY;BYDAY=${n}${j}`;
      start = premiere(x => wd(x) === j && Math.ceil(x.getDate() / 7) === n);
    }
    if (!rule) return;
    ev.push(['BEGIN:VEVENT', `UID:collecte-${norm(sect.nom).replace(/ /g, '-')}-${i}@maisons-laffitte-carte`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(start)}`, `RRULE:${rule}`,
      `SUMMARY:${c.type} (sortir la veille au soir)`, `DESCRIPTION:Secteur ${sect.nom} – ${label}`, 'END:VEVENT'].join('\r\n'));
  });
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maisons-Laffitte en cartes//FR', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = 'collecte-maisons-laffitte.ics';
  document.body.appendChild(a); a.click(); a.remove();
  toast('Calendrier téléchargé : ouvrez-le pour l’ajouter à votre agenda.');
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
    <div class="card"><ul class="list">${LAYERS.map(L => `<li><div>${bub(L.icon, L.color, true)}<span class="t"><b>${esc(L.label)}</b><small><a href="${esc(safeUrl(L.url))}" target="_blank" rel="noopener">${esc(L.src)}</a> · ${esc(L.lic)}</small><small data-freshness="${esc(L.id)}">Date de collecte inconnue</small></span><span class="d">${s(L.id).err ? esc(s(L.id).err) : s(L.id).count != null ? fmt(s(L.id).count) : ''}</span></div></li>`).join('')}</ul></div>
    <div class="card"><h3>${bub('info', '#12355b', true)}Aussi utilisés</h3><p class="small" style="margin:0">Fonds de plan, adresses, isochrones et cadastre : IGN (Géoplateforme). Risques à l’adresse : Géorisques. Seine et eau potable : Hub’Eau. Horaires en temps réel : PRIM, Île-de-France Mobilités.</p></div>
    <div class="card"><h3>${bub('code-xml', '#12355b', true)}Partager ou intégrer cette carte</h3>
      <p class="small" style="margin:0 0 8px">Le lien et le code reprennent la vue actuelle et les couches affichées. Le code s’insère dans n’importe quel site (mairie, association, journal de quartier).</p>
      <label class="field">Lien vers cette vue<input id="vuelink" readonly></label>
      <label class="field">Code d’intégration<textarea id="embedcode" readonly rows="3" style="padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--soft);color:var(--ink);font:13px/1.4 ui-monospace,monospace;resize:vertical"></textarea></label>
      <div class="row"><button class="btn ghost" type="button" id="copylink">${icon('link', 17)}Copier le lien</button><button class="btn ghost" type="button" id="copyembed">${icon('copy', 17)}Copier le code</button></div></div>
    <div class="card"><h3>${bub('triangle-alert', '#b45309', true)}Pas encore ouvert</h3><p class="small" style="margin:0">Calendrier de collecte des déchets par rue, carte scolaire, arbres de la ville, stationnement, liste des travaux, agenda municipal. La commune ne publie aucun jeu de données sur data.gouv.fr.</p></div>
    <div class="card"><h3>${bub('landmark', '#12355b', true)}Site officiel de la ville</h3><p class="small" style="margin:0">Marché, encombrants, collecte des DEEE, horaires de la mairie et liens vers les travaux viennent de <a href="${esc(VILLE.site)}" target="_blank" rel="noopener">maisonslaffitte.fr</a>. Ce sont des informations publiées par la mairie, pas des données ouvertes : elles ont été relevées à la main le ${esc(VILLE.releve)} et peuvent changer.</p></div>`;
  const usage=document.createElement('div'); usage.className='card'; el.appendChild(usage); usagePanel(usage);
  fillFreshness(el);
  $('#vuelink').value = urlVue(false);
  $('#embedcode').value = `<iframe src="${urlVue(true)}" width="100%" height="480" style="border:0;border-radius:12px" loading="lazy" title="Carte de Maisons-Laffitte"></iframe>`;
  const copie = async (v, msg) => { try { await navigator.clipboard.writeText(v); toast(msg); } catch (e) { toast('Sélectionnez le texte et copiez-le.'); } };
  $('#copylink').addEventListener('click', () => copie($('#vuelink').value, 'Lien copié'));
  $('#copyembed').addEventListener('click', () => copie($('#embedcode').value, 'Code d’intégration copié'));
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
let items = [], sel = -1, qT, searchVersion = 0;
function normalizeSearch(t) { return t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function searchCategories(t) {
  const n = normalizeSearch(t);
  const intent = { ouvert: /\b(?:ouvert(?:e|es|s)?|maintenant)\b/.test(n), pmr: /\b(?:pmr|accessible|fauteuil)\b/.test(n) };
  return CATEGORIES.filter(c => c.re.test(t.toLowerCase()) || c.re.test(n))
    .filter(c => (!intent.ouvert || OPEN_LAYERS.includes(c.layer)) && (!intent.pmr || PMR_LAYERS.includes(c.layer)))
    .slice(0, 2).map(c => ({ cat: c, intent, label: c.label, sub: 'Catégorie · liste triée par distance' + (intent.ouvert ? ' · ouvert maintenant' : '') + (intent.pmr ? ' · accessible' : ''), L: L_(c.layer) }));
}

function localMatches(t) {
  const n = normalizeSearch(t), out = [];
  for (const L of LAYERS) {
    const s = state[L.id]; if (!s || !s.data || L.type === 'fill') continue;
    for (const f of s.data.features) {
      const name = f.properties.nom || f.properties.name;
      if (name && f.geometry.type === 'Point' && normalizeSearch(String(name)).includes(n)) out.push({ label: name, sub: L.label, L, f });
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
  const version = ++searchVersion;
  items = []; sel = -1; renderSugg();
  clearB.hidden = !q.value;
  const t = q.value.trim();
  if (t.length < 3) { items = []; renderSugg(); return; }
  qT = setTimeout(async () => {
    const cats = searchCategories(t);
    items = cats; sel = -1; renderSugg();
    const loc = localMatches(t);
    let api = [];
    try {
      const j = await Q.search(/maisons/i.test(t) ? t : t + ' Maisons-Laffitte');
      api = (j.results || []).filter(r2 => /maisons-laffitte/i.test(r2.city || r2.fulltext || ''))
        .map(r2 => ({ label: r2.fulltext.replace(/, 78600 Maisons-Laffitte$/, ''), full: r2.fulltext, sub: KIND[r2.kind] || (r2.kind ? r2.kind.charAt(0).toUpperCase() + r2.kind.slice(1) : 'Adresse'), lon: r2.x, lat: r2.y, kind: r2.kind }));
    } catch (e) {}
    if (version !== searchVersion || q.value.trim() !== t || document.activeElement !== q) return;
    items = [...cats, ...loc, ...api].slice(0, 8); sel = -1; renderSugg();
  }, 200);
});
q.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); renderSugg(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); renderSugg(); e.preventDefault(); }
  if (e.key === 'Escape') { ++searchVersion; clearTimeout(qT); items = []; renderSugg(); }
});
q.addEventListener('blur', () => setTimeout(() => { items = []; renderSugg(); }, 200));
clearB.addEventListener('click', () => { ++searchVersion; clearTimeout(qT); q.value = ''; clearB.hidden = true; items = []; renderSugg(); q.focus(); });
sugg.addEventListener('pointerdown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); choose(items[+li.dataset.i]); } });
$('#search').addEventListener('submit', async e => {
  e.preventDefault();
  if (items.length) return choose(items[Math.max(0, sel)]);
  const cats = searchCategories(q.value.trim());
  if (cats.length) return choose(cats[0]);
  try {
    const j = await Q.geocode(q.value);
    const f = j.features && j.features[0];
    if (f) choose({ label: f.properties.label, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], cle: f.properties.id, kind: 'housenumber' });
    else toast('Adresse introuvable à Maisons-Laffitte.');
  } catch (err) { toast('Recherche indisponible pour le moment.'); }
});
async function choose(it) {
  if (!it) return;
  ++searchVersion; clearTimeout(qT); items = []; renderSugg(); q.value = it.full || it.label; q.blur(); clearB.hidden = false;
  if (it.cat) { q.value = it.label; for (const k of ['ouvert', 'pmr']) if (it.intent && it.intent[k] && !filters[k]) await toggleFilter(k); return show(categoryView(it.cat), { snap: 'half' }); }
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
$('#compare').innerHTML = icon('history', 21);
$('#compare').addEventListener('click', toggleCompare);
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
  navigator.geolocation.getCurrentPosition(pos => placeMe([pos.coords.longitude, pos.coords.latitude], true),
    () => toast('Position refusée ou indisponible.'), { enableHighAccuracy: true, timeout: 10000 });
});
function placeMe(ll, fly) {
  if (me) me.remove();
  const d = document.createElement('div'); d.className = 'me';
  me = new maplibregl.Marker({ element: d }).setLngLat(ll).addTo(map);
  if (fly) map.flyTo({ center: ll, zoom: 16.5, speed: 1.4 });
}

/* ---------- vue : résultats d'une catégorie ---------- */
function categoryView(cat) {
  const L = L_(cat.layer);
  let reference = null, refresh = null;
  return { title: cat.label, category: cat, refreshResults() { if (refresh) refresh(); }, render(el) {
    el.innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
    (async () => {
      await setLayer(L, true, true);
      const data = (state[L.id] || {}).data;
      if (!el.isConnected) return;
      if (!data) { el.innerHTML = '<p class="muted">Source momentanément indisponible.</p>'; return; }
      if (!reference || (reference === 'adresse' && !pin) || (reference === 'position' && !me)) reference = pin ? 'adresse' : me ? 'position' : 'carte';
      const center = map.getCenter();
      const ref = reference === 'adresse' && pin ? [pin.getLngLat().lng, pin.getLngLat().lat] : reference === 'position' && me ? [me.getLngLat().lng, me.getLngLat().lat] : [center.lng, center.lat];
      const draw = () => {
      if (!el.isConnected) return;
      const now = new Date();
      const list = data.features.filter(f => f.geometry.type === 'Point' && cat.pick(f.properties))
        .map(f => ({ f, d: dist(ref, f.geometry.coordinates), o: etatOuverture(f.properties.opening_hours, now) }))
        .filter(x => !filters.ouvert || !OPEN_LAYERS.includes(L.id) || (x.o && x.o.ouvert))
        .filter(x => !filters.pmr || !PMR_LAYERS.includes(L.id) || /oui|partiel/.test(accessibilite(x.f.properties, L.id)))
        .sort((a, b) => a.d - b.d);
      el.innerHTML = `<label for="catref">Distance depuis</label><select id="catref"><option value="carte" ${reference === 'carte' ? 'selected' : ''}>Centre de la carte</option>${pin ? `<option value="adresse" ${reference === 'adresse' ? 'selected' : ''}>Adresse affichée</option>` : ''}${me ? `<option value="position" ${reference === 'position' ? 'selected' : ''}>Ma position</option>` : ''}</select><p class="note">Distances à vol d’oiseau ; temps de marche estimés.</p><p class="muted small" style="margin:0 0 10px">${list.length} résultat${list.length > 1 ? 's' : ''}, du plus proche au plus loin de ${reference === 'adresse' ? 'l’adresse affichée' : reference === 'position' ? 'votre position' : 'le centre de la carte'}.${filters.ouvert || filters.pmr ? ' Filtres actifs : ' + [filters.ouvert ? 'ouvert maintenant' : '', filters.pmr ? 'accessible' : ''].filter(Boolean).join(', ') + '.' : ''}</p>
        <div class="card"><ul class="list" id="catlist">${list.slice(0, 60).map((x, i) => `<li><button type="button" data-k="${i}">${bub(L.icon, L.color)}<span class="t"><b>${esc(nameOf(x.f.properties, L))}</b><small>${x.o ? `<span style="color:${x.o.ouvert ? 'var(--ok)' : 'var(--warn)'}">${esc(x.o.texte)}</span>` : esc(L.label)}</small></span><span class="d">${distTxt(x.d)}<br>${walk(x.d)} min</span></button></li>`).join('') || '<li><div><span class="t"><small>Aucun résultat.</small></span></div></li>'}</ul></div>
        <p class="note">Source : ${esc(L.src)}. Les lieux absents peuvent être ajoutés sur OpenStreetMap.</p>`;
      el.querySelector('#catref').addEventListener('change', e => { reference = e.target.value; show(current, { replace: true }); });
      el.querySelector('#catlist').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) openPlace(list[+b.dataset.k].f, L); });
      if (list.length) map.fitBounds(bounds({ type: 'MultiPoint', coordinates: [ref, ...list.slice(0, 6).map(x => x.f.geometry.coordinates)] }), { padding: 70, maxZoom: 16.5, duration: 900 });
      };
      refresh = draw; draw();
    })();
  } };
}

/* ---------- balades guidées ---------- */
let stepMarkers = [];
function baladeView(b) {
  return { title: 'Balade', render(el) {
    el.innerHTML = `<div class="hero"><h1 style="font-size:23px">${esc(b.titre)}</h1><p>${esc(b.resume)}</p>
        <div class="facts"><span class="pill info">${icon('footprints', 14)}${esc(b.duree)}</span><span class="pill" id="bdist">${icon('route', 14)}calcul…</span></div></div>
      <div class="card"><ul class="list" id="steps">${b.etapes.map((s, i) => `<li><button type="button" data-k="${i}"><span class="bub" style="--c:#0f8a5f;font-weight:800">${i + 1}</span><span class="t"><b>${esc(s.nom)}</b><small style="white-space:normal">${esc(s.texte)}</small></span></button></li>`).join('')}</ul></div>
      <p class="note">Itinéraire piéton calculé par l’IGN entre les étapes.</p>`;
    stepMarkers.forEach(m => m.remove());
    stepMarkers = b.etapes.map((s, i) => { const d = document.createElement('div'); d.className = 'step'; d.textContent = i + 1; return new maplibregl.Marker({ element: d }).setLngLat(s.ll).addTo(map); });
    el.querySelector('#steps').addEventListener('click', e => { const x = e.target.closest('[data-k]'); if (x) map.flyTo({ center: b.etapes[+x.dataset.k].ll, zoom: 17, speed: 1.3 }); });
    (async () => {
      const coords = []; let total = 0;
      for (let i = 0; i < b.etapes.length - 1; i++) {
        try { const j = await Q.itineraire(b.etapes[i].ll, b.etapes[i + 1].ll, 'pedestrian'); coords.push(...j.geometry.coordinates); total += j.distance; }
        catch (e) { coords.push(b.etapes[i].ll, b.etapes[i + 1].ll); }
      }
      if (!el.isConnected) return;
      map.getSource('route').setData(fc([{ type: 'Feature', properties: { profil: 'pedestrian' }, geometry: { type: 'LineString', coordinates: coords } }]));
      map.fitBounds(bounds({ type: 'LineString', coordinates: coords }), { padding: 60, duration: 1000 });
      const bd = document.getElementById('bdist'); if (bd && total) bd.innerHTML = icon('route', 14) + distTxt(total);
    })();
  }, onLeave: () => { stepMarkers.forEach(m => m.remove()); stepMarkers = []; clearRoute(); } };
}

/* ---------- comparaison 1950 / aujourd'hui ---------- */
let map2 = null;
const HIST_TILES = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS.1950-1965&STYLE=BDORTHOHISTORIQUE&TILEMATRIXSET=PM_0_18&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/png';
function syncMap2() {
  if (!map2) return;
  map2.setPadding(map.getPadding());
  map2.jumpTo({ center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() });
}
function setSwipe(x) {
  const w = innerWidth, px = Math.max(40, Math.min(w - 40, x));
  document.documentElement.style.setProperty('--swipe', px + 'px');
}
function toggleCompare() {
  const on = !map2;
  $('#compare').setAttribute('aria-pressed', on);
  $('#swipe').hidden = !on;
  if (!on) { map2.remove(); map2 = null; $('#map2').hidden = true; map.off('move', syncMap2); return; }
  $('#map2').hidden = false;
  map2 = new maplibregl.Map({ container: 'map2', interactive: false, attributionControl: false,
    style: { version: 8, sources: { h: { type: 'raster', tiles: [HIST_TILES], tileSize: 256, maxzoom: 18, attribution: 'IGN, photographies aériennes 1950-1965' } },
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#d9d5cc' } }, { id: 'h', type: 'raster', source: 'h' }] } });
  setSwipe(innerWidth / 2 + (mobile() ? 0 : 200));
  map.on('move', syncMap2); syncMap2();
  if (map.getZoom() < 14) map.easeTo({ zoom: 15 });
  toast('Faites glisser la poignée : à gauche 1950-1965, à droite aujourd’hui.', 4000);
}
(() => {
  const h = $('#swipeh'); let drag = false;
  h.addEventListener('pointerdown', e => { drag = true; h.setPointerCapture(e.pointerId); });
  h.addEventListener('pointermove', e => { if (drag) setSwipe(e.clientX); });
  h.addEventListener('pointerup', () => { drag = false; });
  h.addEventListener('keydown', e => {
    const cur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--swipe')) || innerWidth / 2;
    if (e.key === 'ArrowLeft') setSwipe(cur - 40); if (e.key === 'ArrowRight') setSwipe(cur + 40);
  });
})();

/* ---------- partage de la vue, intégration ---------- */
function urlVue(embed) {
  const c = map.getCenter();
  const couches = LAYERS.filter(L => (state[L.id] || {}).on).map(L => L.id).join(',');
  const u = new URL(location.origin + location.pathname);
  u.searchParams.set('vue', `${c.lng.toFixed(5)},${c.lat.toFixed(5)},${map.getZoom().toFixed(1)}`);
  if (couches) u.searchParams.set('couches', couches);
  if (embed) u.searchParams.set('embed', '1');
  return u.toString();
}
const params = new URLSearchParams(location.search);
const EMBED = params.get('embed') === '1';
if (EMBED) {
  document.body.classList.add('embed');
  const a = document.createElement('a');
  a.className = 'embedlink'; a.target = '_blank'; a.rel = 'noopener';
  a.innerHTML = icon('arrow-up-right', 16) + 'Ouvrir la carte complète';
  a.href = location.origin + location.pathname + location.search.replace(/[?&]embed=1/, '').replace(/^&/, '?');
  document.body.appendChild(a);
}

/* ---------- application installable ---------- */
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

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
  map.addSource('route', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 } });
  map.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1d4ed8', 'line-width': 4.5 } });
  map.addSource('sel', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': 22, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#d0202f', 'circle-stroke-width': 3, 'circle-stroke-opacity': 0.9 } });
  try {
    const c = await commune();
    map.getSource('commune').setData(c);
    const g = c.features[0].geometry;
    const outer = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map(p => p[0]);
    map.getSource('mask').setData(fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-10, 40], [15, 40], [15, 55], [-10, 55], [-10, 40]], ...outer] } }]));
    updatePadding();
    if (location.hash.length <= 1 && !params.get('vue')) map.fitBounds(bounds(g), { padding: 30, duration: 0 });
  } catch (e) { toast('Contour communal indisponible.'); }
  const vue = (params.get('vue') || '').split(',').map(Number);
  if (vue.length === 3 && vue.every(x => !isNaN(x))) map.jumpTo({ center: [vue[0], vue[1]], zoom: vue[2] });
  const demandees = (params.get('couches') || '').split(',').filter(id => L_(id));
  for (const L of LAYERS) if (demandees.length ? demandees.includes(L.id) : L.on) setLayer(L, true, true);
  if (location.hash.length > 1) routeHash();
});
function routeHash() {
  let h; try { h = decodeURIComponent(location.hash); } catch { return; }
  const m = h.match(/^#adresse-(-?\d+)_(\d+)-(-?\d+)_(\d+)$/);
  if (m) return addressView(+(m[1] + '.' + m[2]), +(m[3] + '.' + m[4]), null, { fromClick: true });
  const a = h.match(/^#adresse@(-?[\d.]+),(-?[\d.]+)$/);
  if (a) return addressView(+a[1], +a[2], null, { fromClick: true });
  const l = h.match(/^#lieu-([a-z-]+)@(-?[\d.]+),(-?[\d.]+)$/);
  if (l && L_(l[1])) {
    const L = L_(l[1]), ll = [+l[2], +l[3]];
    setLayer(L, true, true).then(() => {
      const d = (state[L.id] || {}).data;
      const f = d && d.features.filter(x => x.geometry.type === 'Point').map(x => ({ x, k: dist(ll, x.geometry.coordinates) })).sort((p, q2) => p.k - q2.k)[0];
      if (f && f.k < 30) openPlace(f.x, L); else addressView(ll[0], ll[1], null, { fromClick: true });
    });
  }
  const b2 = h.match(/^#balade-([a-z-]+)$/);
  if (b2) { const b = BALADES.find(x => x.id === b2[1]); if (b) show(baladeView(b), { snap: 'half' }); }
}

renderChips();
show(HOME, { replace: true });
requestAnimationFrame(() => snap(current === HOME ? 'half' : 'peek'));
}
