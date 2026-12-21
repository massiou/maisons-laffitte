// Collecte résiliente : les fichiers valides précédents sont conservés en cas d'échec.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSnapshot } from './validate-snapshot.mjs';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { LAYERS, commune } = require(path.join(root, 'js/data.js'));
const out = path.join(root, 'data');
fs.mkdirSync(out, { recursive: true });
function read(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function atomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
const old = read(path.join(out, 'meta.json')) || {};
const meta = { genere_le: new Date().toISOString(), couches: { ...old.couches } };
async function collect(id, load) {
  const file = path.join(out, id + '.geojson');
  const previous = read(file);
  const prior = (old.couches || {})[id] || {};
  const attempted = new Date().toISOString();
  try {
    const data = await load();
    validateSnapshot(data, previous);
    atomic(file, data);
    meta.couches[id] = { objets: data.features.length, collecte_le: attempted, tentative_le: attempted };
    console.log('ok', id, data.features.length);
  } catch (e) {
    meta.couches[id] = { objets: previous?.features?.length ?? null, collecte_le: prior.collecte_le || (!prior.erreur && prior.objets != null ? old.genere_le : null), tentative_le: attempted, erreur: String(e.message || e), conserve: !!previous };
    console.error('ERR', id, e.message, previous ? '(ancien fichier conservé)' : '(aucun fichier précédent)');
  }
}
await collect('commune', commune);
for (const L of LAYERS) if (L.live) await collect(L.id, () => L.live());
atomic(path.join(out, 'meta.json'), meta);
