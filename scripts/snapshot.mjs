// Fige toutes les couches interrogées en direct par le site dans data/<id>.geojson.
// Usage : node scripts/snapshot.mjs   (Node 18 ou plus récent)
// Le site lit ces fichiers en priorité : plus rapide, et insensible aux pannes des API.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { LAYERS, commune } = require(path.join(root, 'js/data.js'));
const out = path.join(root, 'data');
fs.mkdirSync(out, { recursive: true });

const meta = { genere_le: new Date().toISOString(), couches: {} };
const write = (id, fc) => {
  fs.writeFileSync(path.join(out, id + '.geojson'), JSON.stringify(fc));
  meta.couches[id] = { objets: fc.features.length };
  console.log(`ok   ${id.padEnd(20)} ${fc.features.length} objets`);
};

try { write('commune', await commune()); } catch (e) { console.error('ERR  commune', e.message); }

for (const L of LAYERS) {
  if (!L.live) continue;
  try {
    const fc = await L.live();
    const prev = path.join(out, L.id + '.geojson');
    if (!fc.features.length && fs.existsSync(prev) && JSON.parse(fs.readFileSync(prev, 'utf8')).features.length) {
      console.warn(`vide ${L.id} : réponse vide, ancien fichier conservé`);
      continue;
    }
    write(L.id, fc);
  } catch (e) {
    console.error(`ERR  ${L.id.padEnd(20)} ${e.message} (ancien fichier conservé s'il existe)`);
    meta.couches[L.id] = { erreur: e.message };
  }
}
fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 1));
