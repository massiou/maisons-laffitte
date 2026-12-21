// Validation structurelle GeoJSON et garde-fou contre les chutes brutales de volume.
export function validateSnapshot(data, previous) {
  if (!data || data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw Error('FeatureCollection invalide');
  const position = p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
  const nested = (p, depth) => depth === 0 ? position(p) : Array.isArray(p) && p.length > 0 && p.every(x => nested(x, depth-1));
  const depths = { Point:0, MultiPoint:1, LineString:1, MultiLineString:2, Polygon:2, MultiPolygon:3 };
  const geometry = g => !!g && (g.type === 'GeometryCollection' ? Array.isArray(g.geometries) && g.geometries.every(geometry) : Object.hasOwn(depths,g.type) && nested(g.coordinates,depths[g.type]));
  const seen = new Set();
  for (const f of data.features) {
    if (!f || f.type !== 'Feature' || !geometry(f.geometry) || !f.properties || typeof f.properties !== 'object' || Array.isArray(f.properties)) throw Error('Feature ou géométrie invalide');
    const key = JSON.stringify([f.geometry,f.properties]);
    if (seen.has(key)) console.warn('Doublon exact détecté');
    seen.add(key);
  }
  const n = previous?.features?.length || 0;
  if (n && !data.features.length) throw Error('Réponse vide après collecte non vide');
  if (n >= 10 && data.features.length < n * 0.5) throw Error('Chute de volume supérieure à 50 %');
  return data;
}
