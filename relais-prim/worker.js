// Relais Cloudflare Worker pour les horaires en temps réel d'Île-de-France Mobilités (PRIM).
// Il garde la clé API côté serveur : les habitants n'ont rien à saisir.
// Déploiement : créer un Worker, coller ce fichier, ajouter la variable secrète PRIM_KEY,
// puis indiquer l'adresse du Worker dans « En direct > Relais » (ou en dur dans js/app.js).

const ALLOWED = ['stop-monitoring', 'general-message'];

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Headers': 'apikey',
      'Access-Control-Allow-Methods': 'GET, OPTIONS'
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/+/, '');
    if (!ALLOWED.includes(route)) return new Response('Not found', { status: 404, headers: cors });
    const upstream = `https://prim.iledefrance-mobilites.fr/marketplace/${route}${url.search}`;
    const r = await fetch(upstream, { headers: { apikey: env.PRIM_KEY }, cf: { cacheTtl: 20 } });
    return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=20' } });
  }
};
