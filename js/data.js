/* Maisons-Laffitte en cartes : accès aux données ouvertes.
 * Ce fichier ne touche pas au DOM : il est utilisé par le site (navigateur)
 * et par scripts/snapshot.mjs (Node 18+) qui fige les couches dans data/.
 */
const ML = { insee: '78358', nom: 'Maisons-Laffitte', cp: '78600', centre: [2.1456, 48.9469] };

const API = {
  geo: 'https://geo.api.gouv.fr',
  geopf: 'https://data.geopf.fr',
  apicarto: 'https://apicarto.ign.fr/api',
  georisques: 'https://georisques.gouv.fr/api/v1',
  hubeau: 'https://hubeau.eaufrance.fr/api',
  tabular: 'https://tabular-api.data.gouv.fr/api/resources',
  edu: 'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-annuaire-education/records',
  sport: 'https://equipements.sports.gouv.fr/api/explore/v2.1/catalog/datasets/data-es/records',
  idfm: 'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/arrets-lignes/records',
  prim: 'https://prim.iledefrance-mobilites.fr/marketplace',
  overpass: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ]
};

// Ressources data.gouv.fr interrogées via l'API tabulaire
const RES = {
  dae: 'edb6a9e1-2f16-4bbf-99e7-c3eb6b90794c',   // Géo'DAE, base nationale des défibrillateurs
  irve: 'eb76d20a-8501-400e-b336-d85724de5435'   // Fichier consolidé des bornes de recharge
};

// Station hydrométrique la plus proche en service (Hub'Eau)
const SEINE = { code: 'F712000102', nom: 'La Seine à Chatou (barrage, aval)' };

/* ---------- outils ---------- */
const store = {
  get(k) { try { const v = JSON.parse(localStorage.getItem(k)); if (v && v.exp > Date.now()) return v.d; } catch (e) {} return null; },
  set(k, d, h) { try { localStorage.setItem(k, JSON.stringify({ d, exp: Date.now() + h * 3600e3 })); } catch (e) {} }
};
async function getJSON(url, opt) {
  const r = await fetch(url, opt);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const memo = {};
// Dans le navigateur, un échec peut être retenté ; pendant la collecte, on ne retente pas (sinon chaque couche OSM relancerait la même série d'essais).
function once(key, fn) { return memo[key] || (memo[key] = fn().catch(e => { if (typeof window !== 'undefined') delete memo[key]; throw e; })); }
async function cached(key, hours, fn) {
  const c = store.get('mlc:' + key);
  if (c) return c;
  const d = await fn();
  store.set('mlc:' + key, d, hours);
  return d;
}
const fc = features => ({ type: 'FeatureCollection', features });
const pt = (lon, lat, props) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [+lon, +lat] }, properties: props });
const num = v => (v === null || v === undefined || v === '' ? NaN : +String(v).replace(',', '.'));

// Priorité aux fichiers figés par la collecte (data/*.geojson), sinon appel direct à l'API.
async function snapshotOr(id, live, hours) {
  return once(id, async () => {
    if (typeof window !== 'undefined') {
      try {
        const r = await fetch('data/' + id + '.geojson', { cache: 'no-cache' });
        if (r.ok) { const j = await r.json(); if (j && j.features) { j._snapshot = true; return j; } }
      } catch (e) {}
    }
    if (!live) throw new Error('Disponible après la collecte (scripts/collecte.py)');
    return cached(id, hours || 24, live);
  });
}

async function odsAll(base, where, max) {
  let out = [], off = 0;
  for (;;) {
    const j = await getJSON(`${base}?where=${encodeURIComponent(where)}&limit=100&offset=${off}`);
    out = out.concat(j.results || []);
    off += 100;
    if (off >= j.total_count || !(j.results || []).length || off >= (max || 2000)) break;
  }
  return out;
}
async function tabularAll(rid, filter) {
  let u = `${API.tabular}/${rid}/data/?${filter}&page_size=50`, out = [];
  while (u) { const j = await getJSON(u); out = out.concat(j.data || []); u = j.links && j.links.next; }
  return out;
}
// Les serveurs Overpass publics sont souvent saturés : on essaie plusieurs instances, deux fois.
async function overpass(q) {
  let err;
  const node = typeof window === 'undefined'; // la collecte peut se permettre d'attendre plus longtemps
  for (let round = 0; round < (node ? 6 : 2); round++) {
    for (const ep of API.overpass) {
      try {
        const r = await fetch(ep + '?data=' + encodeURIComponent(q));
        const t = await r.text();
        if (r.ok && t.trim().startsWith('{')) { const j = JSON.parse(t); if (j.elements) return j; }
        err = new Error('Overpass ' + r.status);
      } catch (e) { err = e; }
    }
    await new Promise(res => setTimeout(res, node ? 30000 : 4000));
  }
  throw err;
}
function osmFC(json) {
  const feats = [];
  for (const e of json.elements) {
    const t = e.tags || {};
    const p = Object.assign({}, t, { osm: e.type + '/' + e.id });
    if (e.type === 'node') feats.push(pt(e.lon, e.lat, p));
    else if (e.geometry) {
      const cs = e.geometry.filter(Boolean).map(g => [g.lon, g.lat]);
      if (cs.length < 2) continue;
      const a = cs[0], b = cs[cs.length - 1];
      const closed = cs.length > 3 && a[0] === b[0] && a[1] === b[1];
      const area = closed && (t.leisure || t.landuse || t.area === 'yes');
      feats.push({ type: 'Feature', geometry: area ? { type: 'Polygon', coordinates: [cs] } : { type: 'LineString', coordinates: cs }, properties: p });
    } else if (e.center) feats.push(pt(e.center.lon, e.center.lat, p));
  }
  return fc(feats);
}

/* ---------- requêtes OpenStreetMap ---------- */
const AREA = `area["ref:INSEE"="${ML.insee}"]["boundary"="administrative"]->.a;`;
const Q_POI = `[out:json][timeout:90];${AREA}(
nwr(area.a)["amenity"~"^(pharmacy|doctors|dentist|clinic|hospital|veterinary)$"];
nwr(area.a)["healthcare"];
nwr(area.a)["shop"];
nwr(area.a)["amenity"~"^(restaurant|cafe|bar|pub|fast_food|ice_cream)$"];
nwr(area.a)["leisure"="playground"];
nwr(area.a)["amenity"~"^(toilets|drinking_water|bicycle_parking|recycling|marketplace|townhall|post_office|library|police|fire_station|community_centre|social_facility|arts_centre|theatre|cinema)$"];
nwr(area.a)["historic"];
nwr(area.a)["tourism"~"^(museum|attraction|viewpoint|artwork)$"];
);out center tags;`;
const Q_LINES = `[out:json][timeout:90];${AREA}(
way(area.a)["highway"="cycleway"];
way(area.a)["cycleway"~"^(lane|track|share_busway)$"];
way(area.a)["cycleway:both"~"^(lane|track)$"];
way(area.a)["cycleway:left"~"^(lane|track)$"];
way(area.a)["cycleway:right"~"^(lane|track)$"];
way(area.a)["bicycle"="designated"];
way(area.a)["highway"="bridleway"];
way(area.a)["horse"="designated"];
way(area.a)["leisure"~"^(park|garden|nature_reserve)$"];
);out geom tags;`;

// Mêmes filtres que Q_POI et Q_LINES, appliqués à l'extrait Geofabrik pendant la collecte.
const POI_AMENITY = /^(pharmacy|doctors|dentist|clinic|hospital|veterinary|restaurant|cafe|bar|pub|fast_food|ice_cream|toilets|drinking_water|bicycle_parking|recycling|marketplace|townhall|post_office|library|police|fire_station|community_centre|social_facility|arts_centre|theatre|cinema)$/;
const isPOItags = t => POI_AMENITY.test(t.amenity || '') || !!t.healthcare || !!t.shop || t.leisure === 'playground' || !!t.historic || /^(museum|attraction|viewpoint|artwork)$/.test(t.tourism || '');
const isLineTags = t => t.highway === 'cycleway' || /^(lane|track|share_busway)$/.test(t.cycleway || '') ||
  ['cycleway:both', 'cycleway:left', 'cycleway:right'].some(k => /^(lane|track)$/.test(t[k] || '')) ||
  t.bicycle === 'designated' || t.highway === 'bridleway' || t.horse === 'designated' || /^(park|garden|nature_reserve)$/.test(t.leisure || '');
function ringIn(p, ring) {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
const inCommune = (p, g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some(r => ringIn(p, r[0]));
function centre(g) {
  const ring = g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0][0] : g.type === 'MultiLineString' ? g.coordinates[0] : null;
  if (!ring || !ring.length) return null;
  return [ring.reduce((s, c) => s + c[0], 0) / ring.length, ring.reduce((s, c) => s + c[1], 0) / ring.length];
}
// Collecte (Node) : lit l'extrait OpenStreetMap préparé par osmium (variable OSM_GEOJSONSEQ).
async function osmLocal(kind) {
  const fs = require('fs');
  const c = (await commune()).features[0].geometry;
  const feats = [];
  for (const line of fs.readFileSync(process.env.OSM_GEOJSONSEQ, 'utf8').split('\n')) {
    const s = line.replace(/^\x1e/, '').trim();
    if (!s) continue;
    const f = JSON.parse(s), t = f.properties || {}, g = f.geometry;
    if (!g) continue;
    const p = Object.assign({}, t, { osm: String(t['@type'] || '') + '/' + String(t['@id'] || '') });
    delete p['@type']; delete p['@id'];
    const ctr = centre(g);
    if (!ctr || !inCommune(ctr, c)) continue;
    if (kind === 'poi' && isPOItags(t)) feats.push(pt(ctr[0], ctr[1], p));
    if (kind === 'lignes' && g.type !== 'Point' && isLineTags(t)) feats.push({ type: 'Feature', geometry: g, properties: p });
  }
  return fc(feats);
}
const osmFromFile = () => typeof process !== 'undefined' && process.env && process.env.OSM_GEOJSONSEQ;
const osmPOI = () => snapshotOr('osm-poi', async () => osmFromFile() ? osmLocal('poi') : osmFC(await overpass(Q_POI)), 24);
const osmLines = () => snapshotOr('osm-lignes', async () => osmFromFile() ? osmLocal('lignes') : osmFC(await overpass(Q_LINES)), 24);
const osmPick = (src, pred) => async () => fc((await src()).features.filter(f => pred(f.properties)));

/* ---------- référentiels ---------- */
const commune = () => snapshotOr('commune', async () => {
  const j = await getJSON(`${API.geo}/communes/${ML.insee}?format=geojson&geometry=contour&fields=nom,code,population,surface`);
  return j.type === 'Feature' ? fc([j]) : j;
}, 24 * 30);

async function gpu(ep, geom) {
  return getJSON(`${API.apicarto}/gpu/${ep}?geom=${encodeURIComponent(JSON.stringify(geom))}`);
}
const gpuCommune = ep => once('gpu-' + ep, async () => cached('gpu-' + ep, 24 * 7, async () => {
  const c = await commune();
  return gpu(ep, c.features[0].geometry);
}));

/* ---------- catalogue des couches ----------
 * type : circle | line | fill ; live : chargement direct ; etl : seulement après collecte
 */
const MODES = { Bus: 'Bus', RapidTransit: 'RER', LocalTrain: 'Train', RegionalRail: 'Train', Tramway: 'Tram', Metro: 'Métro', Funicular: 'Funiculaire' };
const isHealth = p => /^(doctors|dentist|clinic|hospital)$/.test(p.amenity || '') || (p.healthcare && p.healthcare !== 'pharmacy' && p.amenity !== 'pharmacy');
const SERVICES = /^(townhall|post_office|library|police|fire_station|community_centre|social_facility|arts_centre|theatre|cinema|marketplace)$/;

const LAYERS = [
  // --- Se repérer
  { id: 'plu', icon: 'scroll-text', theme: 'Urbanisme', label: 'Zonage du PLU', type: 'fill', color: '#7a5c3e', opacity: 0.28,
    fillColor: ['match', ['get', 'typezone'], 'U', '#d9826b', 'AUc', '#e8a87c', 'AUs', '#e8a87c', 'AU', '#e8a87c', 'A', '#e3c77a', 'N', '#6fa77f', 'Nh', '#6fa77f', '#b9b0a3'],
    src: 'Géoportail de l’urbanisme (API Carto IGN)', url: 'https://www.geoportail-urbanisme.gouv.fr/', lic: 'Licence Ouverte',
    live: async () => fc((await gpuCommune('zone-urba')).features.filter(f => String(f.properties.partition || '').startsWith('DU_' + ML.insee))),
    popup: p => [p.libelle + (p.libelong ? ' – ' + p.libelong : ''), [['Type de zone', p.typezone], ['Règlement', p.urlfic ? { href: p.urlfic, text: 'Lire le règlement (PDF)' } : '']]] },
  { id: 'ppri', icon: 'waves', theme: 'Urbanisme', label: 'Zone inondable et cavités (PPR)', type: 'fill', color: '#1f6fb2', opacity: 0.3,
    src: 'Servitudes PM1 du Géoportail de l’urbanisme', url: 'https://www.georisques.gouv.fr/', lic: 'Licence Ouverte',
    live: async () => fc((await gpuCommune('assiette-sup-s')).features.filter(f => f.properties.suptype === 'pm1')),
    popup: p => [/Seine/i.test(p.nomass || '') ? 'Plan de prévention du risque inondation de la Seine' : /cavit/i.test(p.nomass || '') ? 'Périmètre de risque lié aux anciennes carrières' : 'Plan de prévention des risques', [['Servitude', p.nomsuplitt || p.nomass], ['Règlement', p.urlreg ? { href: p.urlreg, text: 'Voir le document' } : '']]] },
  { id: 'patrimoine-protege', icon: 'castle', theme: 'Urbanisme', label: 'Monuments et sites protégés', type: 'fill', color: '#8e3b8a', opacity: 0.18,
    src: 'Servitudes AC1 / AC2 du Géoportail de l’urbanisme', url: 'https://www.geoportail-urbanisme.gouv.fr/', lic: 'Licence Ouverte',
    live: async () => fc((await gpuCommune('assiette-sup-s')).features.filter(f => /^ac[12]$/.test(f.properties.suptype))),
    popup: p => [p.nomsuplitt || p.nomass || 'Protection patrimoniale', [['Type', p.suptype === 'ac1' ? 'Abords de monument historique' : 'Site inscrit ou classé']]] },
  { id: 'bruit', icon: 'volume-2', theme: 'Urbanisme', label: 'Secteurs affectés par le bruit', type: 'fill', color: '#c45a12', opacity: 0.16,
    src: 'Informations du PLU (API Carto IGN)', url: 'https://www.geoportail-urbanisme.gouv.fr/', lic: 'Licence Ouverte',
    live: async () => fc((await gpuCommune('info-surf')).features.filter(f => String(f.properties.typeinf) === '14')),
    popup: p => [p.libelle || 'Secteur affecté par le bruit', [['Précision', p.txt || '']]] },
  { id: 'iris', icon: 'grid-2x2', theme: 'Urbanisme', label: 'Quartiers (IRIS)', type: 'fill', color: '#4b5563', opacity: 0.04,
    src: 'IGN, contours IRIS (Géoplateforme)', url: 'https://geoservices.ign.fr/irisge', lic: 'Licence Ouverte',
    live: async () => getJSON(`${API.geopf}/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=STATISTICALUNITS.IRISGE:iris_ge&outputFormat=application/json&CQL_FILTER=code_insee=%27${ML.insee}%27`),
    popup: p => [p.nom_iris || 'Quartier', [['Code IRIS', p.code_iris], ['Habitants', p.population], ['Part des moins de 15 ans', p.part_0_14 ? p.part_0_14 + ' %' : ''], ['Part des 65 ans et plus', p.part_65p ? p.part_65p + ' %' : '']]] },

  // --- Se déplacer
  { id: 'arrets', icon: 'bus', theme: 'Se déplacer', label: 'Arrêts de bus et gare', type: 'circle', color: '#12355b', on: true,
    src: 'Île-de-France Mobilités, arrêts et lignes associées', url: 'https://prim.iledefrance-mobilites.fr/fr/jeux-de-donnees/arrets-lignes', lic: 'Licence Mobilités IDFM',
    live: async () => {
      const rows = await odsAll(API.idfm, `code_insee="${ML.insee}"`);
      const g = {};
      for (const r of rows) {
        const k = r.stop_name;
        const s = g[k] || (g[k] = { nom: r.stop_name, lon: 0, lat: 0, n: 0, lignes: {}, ids: [] });
        s.lon += num(r.stop_lon); s.lat += num(r.stop_lat); s.n++;
        if (!s.ids.includes(r.stop_id)) s.ids.push(r.stop_id);
        s.lignes[r.id] = { id: r.id, nom: r.shortname || r.route_long_name, mode: MODES[r.mode] || r.mode };
      }
      return fc(Object.values(g).map(s => pt(s.lon / s.n, s.lat / s.n, {
        nom: s.nom, ids: s.ids.join(','), lignes: JSON.stringify(Object.values(s.lignes)),
        modes: [...new Set(Object.values(s.lignes).map(l => l.mode))].join(', ')
      })));
    },
    popup: p => [p.nom, [['Desserte', JSON.parse(p.lignes || '[]').map(l => l.mode + ' ' + l.nom).join(' · ')]]] },
  { id: 'cyclable', icon: 'bike', theme: 'Se déplacer', label: 'Aménagements cyclables', type: 'line', color: '#0f8a5f',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmLines, p => p.highway === 'cycleway' || /lane|track|share_busway/.test([p.cycleway, p['cycleway:both'], p['cycleway:left'], p['cycleway:right']].join(' ')) || p.bicycle === 'designated'),
    popup: p => [p.name || 'Aménagement cyclable', [['Type', p.highway === 'cycleway' ? 'Piste cyclable' : 'Bande ou voie partagée']]] },
  { id: 'cavalier', icon: 'route', theme: 'Se déplacer', label: 'Pistes cavalières', type: 'line', color: '#9a6b2f', dash: [2, 1.5],
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmLines, p => p.highway === 'bridleway' || p.horse === 'designated'),
    popup: p => [p.name || 'Piste cavalière', [['Usage', 'Réservée ou ouverte aux chevaux']]] },
  { id: 'velo-parking', icon: 'square-parking', theme: 'Se déplacer', label: 'Stationnement vélo', type: 'circle', color: '#38a37a',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => p.amenity === 'bicycle_parking'),
    popup: p => ['Stationnement vélo', [['Places', p.capacity], ['Type', p.bicycle_parking], ['Couvert', p.covered === 'yes' ? 'oui' : '']]] },
  { id: 'irve', icon: 'plug-zap', theme: 'Se déplacer', label: 'Bornes de recharge', type: 'circle', color: '#2a9d8f',
    src: 'Fichier consolidé des bornes de recharge (data.gouv.fr)', url: 'https://www.data.gouv.fr/datasets/fichier-consolide-des-bornes-de-recharge-pour-vehicules-electriques/', lic: 'Licence Ouverte',
    live: async () => {
      const rows = await tabularAll(RES.irve, `code_insee_commune__exact=${ML.insee}`);
      const g = {};
      for (const r of rows) {
        let xy = r.coordonneesXY;
        if (typeof xy === 'string') { try { xy = JSON.parse(xy); } catch (e) { xy = null; } }
        if (!xy || xy.length < 2) continue;
        const k = r.id_station_itinerance || r.nom_station;
        const s = g[k] || (g[k] = { nom: r.nom_station, adresse: r.adresse_station, operateur: r.nom_operateur, lon: +xy[0], lat: +xy[1], pdc: 0, kw: 0, gratuit: r.gratuit, horaires: r.horaires });
        s.pdc++; s.kw = Math.max(s.kw, num(r.puissance_nominale) || 0);
      }
      return fc(Object.values(g).map(s => pt(s.lon, s.lat, s)));
    },
    popup: p => [p.nom, [['Adresse', p.adresse], ['Points de charge', p.pdc], ['Puissance max', p.kw ? p.kw + ' kW' : ''], ['Opérateur', p.operateur], ['Horaires', p.horaires]]] },

  // --- Santé et urgences
  { id: 'dae', icon: 'heart-pulse', theme: 'Santé et urgences', label: 'Défibrillateurs', type: 'circle', color: '#d0202f', on: true,
    src: 'Géo’DAE, base nationale des défibrillateurs', url: 'https://www.data.gouv.fr/datasets/geodae-base-nationale-des-defibrillateurs/', lic: 'Licence Ouverte',
    live: async () => fc((await tabularAll(RES.dae, `c_com_insee__exact=${ML.insee}`))
      .filter(r => !isNaN(num(r.c_lat_coor1)))
      .map(r => pt(num(r.c_long_coor1), num(r.c_lat_coor1), {
        nom: r.c_nom, adresse: [r.c_adr_num, r.c_adr_voie].filter(Boolean).join(' '), acces: [r.c_acc, r.c_acc_lib, r.c_acc_etg ? 'étage ' + r.c_acc_etg : ''].filter(Boolean).join(' – '),
        etat: r.c_etat_fonct, dispo: r.c_dispo_horaires || r.c_disp_complt || ''
      }))),
    popup: p => [p.nom || 'Défibrillateur', [['Adresse', p.adresse], ['Accès', p.acces], ['Disponibilité', p.dispo], ['État', p.etat]]] },
  { id: 'pharmacies', icon: 'pill', theme: 'Santé et urgences', label: 'Pharmacies', type: 'circle', color: '#16a34a',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => p.amenity === 'pharmacy'),
    popup: p => [p.name || 'Pharmacie', [['Adresse', [p['addr:housenumber'], p['addr:street']].filter(Boolean).join(' ')], ['Horaires', p.opening_hours], ['Téléphone', p.phone || p['contact:phone']]]] },
  { id: 'sante', icon: 'stethoscope', theme: 'Santé et urgences', label: 'Médecins et soins', type: 'circle', color: '#65a30d',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, isHealth),
    popup: p => [p.name || 'Professionnel de santé', [['Spécialité', p['healthcare:speciality'] || p.healthcare || p.amenity], ['Adresse', [p['addr:housenumber'], p['addr:street']].filter(Boolean).join(' ')], ['Téléphone', p.phone || p['contact:phone']]]] },

  // --- Écoles et sport
  { id: 'ecoles', icon: 'school', theme: 'Écoles, sport, loisirs', label: 'Écoles, collèges, lycées', type: 'circle', color: '#e0a100', on: true,
    src: 'Annuaire de l’Éducation nationale', url: 'https://data.education.gouv.fr/explore/dataset/fr-en-annuaire-education/', lic: 'Licence Ouverte',
    live: async () => fc((await odsAll(API.edu, `code_commune="${ML.insee}"`))
      .filter(r => r.latitude && r.etat !== 'FERME')
      .map(r => pt(r.longitude, r.latitude, {
        nom: r.nom_etablissement, type: r.type_etablissement, statut: r.statut_public_prive, adresse: r.adresse_1,
        tel: r.telephone, web: r.web, maternelle: +r.ecole_maternelle || 0, elementaire: +r.ecole_elementaire || 0
      }))),
    popup: p => [p.nom, [['Type', p.type + (p.type === 'Ecole' ? (p.maternelle && p.elementaire ? ' maternelle et élémentaire' : p.maternelle ? ' maternelle' : p.elementaire ? ' élémentaire' : '') : '')], ['Statut', p.statut], ['Adresse', p.adresse], ['Téléphone', p.tel], ['Site', p.web ? { href: p.web, text: 'Site de l’établissement' } : '']]] },
  { id: 'sport', icon: 'dumbbell', theme: 'Écoles, sport, loisirs', label: 'Équipements sportifs', type: 'circle', color: '#7c3aed',
    src: 'Data ES, ministère des Sports', url: 'https://equipements.sports.gouv.fr/', lic: 'Licence Ouverte',
    live: async () => fc((await odsAll(API.sport, `new_code="${ML.insee}"`))
      .filter(r => r.equip_coordonnees && r.equip_coordonnees.lat)
      .map(r => pt(r.equip_coordonnees.lon, r.equip_coordonnees.lat, {
        nom: r.inst_nom, equipement: r.equip_nom, type: r.equip_type_name, famille: r.equip_type_famille,
        acces_libre: r.equip_acc_libre, pmr: r.equip_pmr_acc
      }))),
    popup: p => [p.equipement || p.nom, [['Installation', p.nom], ['Type', p.type], ['Accès libre', p.acces_libre === 'true' || p.acces_libre === true ? 'oui' : p.acces_libre === 'false' || p.acces_libre === false ? 'non' : ''], ['Accessible PMR', p.pmr === 'true' || p.pmr === true ? 'oui' : '']]] },
  { id: 'jeux', icon: 'baby', theme: 'Écoles, sport, loisirs', label: 'Aires de jeux', type: 'circle', color: '#f97316',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => p.leisure === 'playground'),
    popup: p => [p.name || 'Aire de jeux', [['Âge', p.min_age ? p.min_age + ' ans et plus' : '']]] },

  // --- Vie quotidienne
  { id: 'commerces', icon: 'shopping-bag', theme: 'Vie quotidienne', label: 'Commerces', type: 'circle', color: '#db2777',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => !!p.shop),
    popup: p => [p.name || 'Commerce', [['Type', p.shop], ['Horaires', p.opening_hours], ['Adresse', [p['addr:housenumber'], p['addr:street']].filter(Boolean).join(' ')]]] },
  { id: 'restos', icon: 'utensils', theme: 'Vie quotidienne', label: 'Restaurants et cafés', type: 'circle', color: '#b45309',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => /^(restaurant|cafe|bar|pub|fast_food|ice_cream)$/.test(p.amenity || '')),
    popup: p => [p.name || 'Restaurant', [['Cuisine', p.cuisine], ['Horaires', p.opening_hours]]] },
  { id: 'services', icon: 'building-2', theme: 'Vie quotidienne', label: 'Services publics et culture', type: 'circle', color: '#0e7490',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => SERVICES.test(p.amenity || '')),
    popup: p => [p.name || 'Service', [['Type', p.amenity], ['Horaires', p.opening_hours], ['Téléphone', p.phone || p['contact:phone']]]] },
  { id: 'tri', icon: 'recycle', theme: 'Vie quotidienne', label: 'Points de tri et conteneurs', type: 'circle', color: '#4d7c0f',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => p.amenity === 'recycling'),
    popup: p => [p.name || 'Point de tri', [['Accepte', Object.keys(p).filter(k => k.startsWith('recycling:') && p[k] === 'yes').map(k => k.slice(10)).join(', ')]]] },
  { id: 'pratique', icon: 'droplets', theme: 'Vie quotidienne', label: 'Toilettes et fontaines', type: 'circle', color: '#0284c7',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => p.amenity === 'toilets' || p.amenity === 'drinking_water'),
    popup: p => [p.amenity === 'toilets' ? 'Toilettes publiques' : 'Point d’eau potable', [['Accès fauteuil', p.wheelchair === 'yes' ? 'oui' : ''], ['Payant', p.fee === 'yes' ? 'oui' : p.fee === 'no' ? 'non' : '']]] },

  // --- Nature et patrimoine
  { id: 'parcs', icon: 'trees', theme: 'Nature et patrimoine', label: 'Parcs et jardins', type: 'fill', color: '#2f7d4a', opacity: 0.35,
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmLines, p => /^(park|garden|nature_reserve)$/.test(p.leisure || '')),
    popup: p => [p.name || 'Espace vert', [['Type', p.leisure === 'park' ? 'Parc' : p.leisure === 'garden' ? 'Jardin' : 'Espace naturel']]] },
  { id: 'patrimoine', icon: 'landmark', theme: 'Nature et patrimoine', label: 'Patrimoine et curiosités', type: 'circle', color: '#8e3b8a',
    src: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', lic: 'ODbL',
    live: osmPick(osmPOI, p => !!p.historic || /^(museum|attraction|viewpoint|artwork)$/.test(p.tourism || '')),
    popup: p => [p.name || 'Patrimoine', [['Type', p.historic || p.tourism], ['Protection', p.heritage ? 'Monument protégé' : ''], ['En savoir plus', p.wikipedia ? { href: 'https://fr.wikipedia.org/wiki/' + encodeURIComponent(String(p.wikipedia).replace(/^fr:/, '')), text: 'Wikipédia' } : '']]] },

  // --- Couches produites par la collecte (scripts/collecte.py)
  { id: 'dvf', icon: 'euro', theme: 'Logement (après collecte)', label: 'Prix de vente au m² par secteur', type: 'fill', color: '#9f1239', opacity: 0.45, etl: true,
    fillColor: ['interpolate', ['linear'], ['coalesce', ['get', 'prix_m2'], 0], 0, '#f3f4f6', 4000, '#fde2e4', 7000, '#f08a9b', 10000, '#9f1239'],
    src: 'DVF (DGFiP) agrégé par section cadastrale', url: 'https://www.data.gouv.fr/datasets/demandes-de-valeurs-foncieres-geolocalisees/', lic: 'Licence Ouverte',
    popup: p => ['Section ' + p.section, [['Prix médian', p.prix_m2 ? Math.round(p.prix_m2).toLocaleString('fr-FR') + ' €/m²' : 'trop peu de ventes'], ['Appartements', p.prix_m2_appart ? Math.round(p.prix_m2_appart).toLocaleString('fr-FR') + ' €/m²' : ''], ['Maisons', p.prix_m2_maison ? Math.round(p.prix_m2_maison).toLocaleString('fr-FR') + ' €/m²' : ''], ['Ventes prises en compte', p.n_ventes], ['Période', p.periode]]] },
  { id: 'accidents', icon: 'triangle-alert', theme: 'Logement (après collecte)', label: 'Accidents de la route (5 ans)', type: 'circle', color: '#111827', etl: true,
    src: 'Fichier BAAC, ONISR', url: 'https://www.data.gouv.fr/datasets/bases-de-donnees-annuelles-des-accidents-corporels-de-la-circulation-routiere-annees-de-2005-a-2024/', lic: 'Licence Ouverte',
    popup: p => ['Accident corporel', [['Date', p.date], ['Adresse', p.adresse], ['Luminosité', p.lumiere]]] }
];

// Chargement d'une couche (fichier figé, sinon API)
function loadLayer(L) { return snapshotOr(L.id, L.live || null, L.hours || 24); }

/* ---------- requêtes ponctuelles (fiche adresse, direct) ---------- */
const Q = {
  search: (text) => getJSON(`${API.geopf}/geocodage/completion?text=${encodeURIComponent(text)}&terr=78&type=StreetAddress,PositionOfInterest&maximumResponses=8`),
  geocode: (text) => getJSON(`${API.geopf}/geocodage/search?q=${encodeURIComponent(text)}&citycode=${ML.insee}&limit=1`),
  reverse: (lon, lat) => getJSON(`${API.geopf}/geocodage/reverse?lon=${lon}&lat=${lat}&limit=1`),
  parcelle: (lon, lat) => getJSON(`${API.apicarto}/cadastre/parcelle?geom=${encodeURIComponent(JSON.stringify({ type: 'Point', coordinates: [lon, lat] }))}`),
  parcellesAutour: (lon, lat, m) => {
    const dLat = m / 110540, dLon = m / (111320 * Math.cos(lat * Math.PI / 180));
    const box = { type: 'Polygon', coordinates: [[[lon - dLon, lat - dLat], [lon + dLon, lat - dLat], [lon + dLon, lat + dLat], [lon - dLon, lat + dLat], [lon - dLon, lat - dLat]]] };
    return getJSON(`${API.apicarto}/cadastre/parcelle?geom=${encodeURIComponent(JSON.stringify(box))}`);
  },
  parcelleParId: (idu) => getJSON(`${API.apicarto}/cadastre/parcelle?code_insee=${idu.slice(0, 5)}&section=${idu.slice(8, 10)}&numero=${idu.slice(10, 14)}`),
  banLookup: (cle) => getJSON(`https://plateforme.adresse.data.gouv.fr/lookup/${encodeURIComponent(cle)}`),
  gpuPoint: (ep, lon, lat) => gpu(ep, { type: 'Point', coordinates: [lon, lat] }),
  risques: (lon, lat) => getJSON(`${API.georisques}/resultats_rapport_risque?latlon=${lon},${lat}`),
  catnat: () => getJSON(`${API.georisques}/gaspar/catnat?code_insee=${ML.insee}&page_size=50`),
  isochrone: (lon, lat, minutes) => getJSON(`${API.geopf}/navigation/isochrone?resource=bdtopo-valhalla&point=${lon},${lat}&costValue=${minutes * 60}&costType=time&profile=pedestrian&geometryFormat=geojson`),
  seine: () => getJSON(`${API.hubeau}/v2/hydrometrie/observations_tr?code_entite=${SEINE.code}&grandeur_hydro=H&size=300&sort=desc&fields=date_obs,resultat_obs`),
  eau: () => getJSON(`${API.hubeau}/v1/qualite_eau_potable/resultats_dis?code_commune=${ML.insee}&size=60&sort=desc&fields=date_prelevement,libelle_parametre,resultat_alphanumerique,libelle_unite,limite_qualite_parametre,conclusion_conformite_prelevement,conformite_limites_bact_prelevement,conformite_limites_pc_prelevement,nom_distributeur,nom_uge`),
  passages: (ref, key, proxy) => getJSON(`${proxy || API.prim}/stop-monitoring?MonitoringRef=${encodeURIComponent(ref)}`, key ? { headers: { apikey: key } } : undefined)
};

/* Parcelle d'une adresse.
 * Le point d'adresse (entrée) tombe souvent sur la voie : rue non cadastrée, ou avenue du Parc
 * qui est elle-même une immense parcelle. On classe donc les parcelles voisines :
 * on écarte les voies et les bandes de terrain (forme très allongée, ou moins de 50 m²),
 * puis on prend la plus proche de l'entrée. */
function classerParcelles(features, lon, lat) {
  const kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
  const P = c => [(c[0] - lon) * kx, (c[1] - lat) * ky];
  const segD = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
  };
  return features.map(f => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    let A = 0, per = 0, d = Infinity, inside = false;
    for (const poly of polys) {
      const r = poly[0].map(P);
      let a = 0;
      for (let i = 0; i < r.length - 1; i++) {
        a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
        per += Math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1]);
        d = Math.min(d, segD([0, 0], r[i], r[i + 1]));
      }
      A += Math.abs(a) / 2;
      if (ringIn([0, 0], r)) inside = true;
    }
    const compacite = per ? 4 * Math.PI * A / (per * per) : 0;
    const voie = compacite < 0.15 || (f.properties.contenance || A) < 50;
    return { f, dist: inside ? 0 : d, voie, compacite };
  }).sort((a, b) => (a.voie - b.voie) || (a.dist - b.dist));
}

// Raccourcis de la barre de catégories
const GROUPS = [
  { id: 'transports', label: 'Transports', icon: 'bus', layers: ['arrets', 'cyclable', 'velo-parking', 'irve'] },
  { id: 'ecoles', label: 'Écoles', icon: 'school', layers: ['ecoles'] },
  { id: 'sante', label: 'Santé', icon: 'heart-pulse', layers: ['dae', 'pharmacies', 'sante'] },
  { id: 'commerces', label: 'Commerces', icon: 'shopping-bag', layers: ['commerces', 'restos'] },
  { id: 'loisirs', label: 'Sport et loisirs', icon: 'dumbbell', layers: ['sport', 'jeux'] },
  { id: 'balades', label: 'Balades', icon: 'trees', layers: ['parcs', 'cavalier', 'patrimoine'] },
  { id: 'pratique', label: 'Pratique', icon: 'recycle', layers: ['services', 'tri', 'pratique'] },
  { id: 'urbanisme', label: 'Urbanisme', icon: 'scroll-text', layers: ['plu'] },
  { id: 'risques', label: 'Risques', icon: 'waves', layers: ['ppri', 'bruit'] },
  { id: 'prix', label: 'Prix', icon: 'euro', layers: ['dvf'] }
];

// Identifiant PRIM (SIRI) à partir d'un identifiant d'arrêt IDFM
function monitoringRef(stopId) {
  const m = String(stopId).match(/monomodalStopPlace:(\d+)/);
  if (m) return `STIF:StopArea:SP:${m[1]}:`;
  const n = String(stopId).match(/(\d+)$/);
  return n ? `STIF:StopPoint:Q:${n[1]}:` : null;
}

if (typeof module !== 'undefined') module.exports = { ML, API, LAYERS, GROUPS, loadLayer, commune, Q, fc, classerParcelles };
