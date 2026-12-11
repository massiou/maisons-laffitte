#!/usr/bin/env python3
"""Collecte des données lourdes pour Maisons-Laffitte (Python 3.9+, sans dépendance).

Produit dans data/ :
  dvf.geojson        prix médians au m² par section cadastrale (DVF, 5 dernières années)
  ventes.geojson une vente de logement = un point : date, type, surface, pièces, prix (DVF)
  accidents.geojson  accidents corporels de la route (BAAC, 5 dernières années)
  iris.geojson       quartiers IRIS enrichis de la population (INSEE), si disponible

Chaque étape est indépendante : si une source ne répond pas, les autres continuent
et l'ancien fichier est conservé.

Usage : python3 scripts/collecte.py
"""
import csv, datetime, gzip, io, json, os, re, statistics, sys, urllib.request, zipfile
from collections import defaultdict

INSEE, DEP = "78358", "78"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
os.makedirs(DATA, exist_ok=True)
UA = {"User-Agent": "maisons-laffitte-carte/1.0 (projet citoyen open data)"}
MIN_VENTES = 5  # en dessous, pas de médiane publiée (fiabilité et respect des conditions DVF)


def get(url, timeout=120):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read()
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    return data


def get_json(url):
    return json.loads(get(url).decode("utf-8"))


def write(name, fc):
    with open(os.path.join(DATA, name), "w", encoding="utf-8") as f:
        json.dump(fc, f, ensure_ascii=False)
    print(f"ok   {name:20} {len(fc['features'])} objets")


def step(fn):
    try:
        fn()
    except Exception as e:  # une source en panne ne bloque pas les autres
        print(f"ERR  {fn.__name__}: {e}", file=sys.stderr)


# ---------------------------------------------------------------- DVF
def dvf():
    year = datetime.date.today().year
    rows, years = [], []
    for y in range(year, year - 8, -1):
        if len(years) == 5:
            break
        url = f"https://files.data.gouv.fr/geo-dvf/latest/csv/{y}/communes/{DEP}/{INSEE}.csv"
        try:
            txt = get(url).decode("utf-8")
        except Exception:
            continue
        years.append(y)
        rows += list(csv.DictReader(io.StringIO(txt)))
    if not rows:
        raise RuntimeError("aucun fichier DVF trouvé")

    # On ne garde que les ventes d'un seul logement (prix au m² fiable).
    muts = defaultdict(list)
    for r in rows:
        muts[r["id_mutation"]].append(r)
    prix = defaultdict(lambda: {"Appartement": [], "Maison": []})
    ventes = []
    for mid, rs in muts.items():
        if rs[0]["nature_mutation"] != "Vente":
            continue
        # un même logement peut apparaître sur plusieurs lignes (lots, cultures) : on dédoublonne
        logements = {(r["type_local"], r["surface_reelle_bati"]): r for r in rs if r["type_local"] in ("Appartement", "Maison")}
        if len(logements) != 1:
            continue
        r = next(iter(logements.values()))
        try:
            v, s = float(r["valeur_fonciere"]), float(r["surface_reelle_bati"])
        except (TypeError, ValueError):
            continue
        if s < 9 or v < 10000:
            continue
        m2 = v / s
        if not 1000 < m2 < 30000:
            continue
        prix[r["id_parcelle"][:10]][r["type_local"]].append(m2)
        try:
            lon, lat = round(float(r["longitude"]), 5), round(float(r["latitude"]), 5)
        except (TypeError, ValueError):
            continue
        try:
            pieces = int(float(r.get("nombre_pieces_principales") or 0)) or None
        except ValueError:
            pieces = None
        ventes.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": {
            "date": r["date_mutation"], "logement": r["type_local"], "surface": round(s),
            "pieces": pieces, "prix": round(v), "prix_m2": round(m2), "parcelle": r["id_parcelle"]}})

    sections = get_json(f"https://cadastre.data.gouv.fr/bundler/cadastre-etalab/communes/{INSEE}/geojson/sections")
    periode = f"{min(years)}-{max(years)}"
    feats = []
    for f in sections["features"]:
        sid = f["properties"]["id"]
        p = prix.get(sid, {"Appartement": [], "Maison": []})
        tous = p["Appartement"] + p["Maison"]
        med = lambda l: round(statistics.median(l)) if len(l) >= MIN_VENTES else None
        feats.append({"type": "Feature", "geometry": f["geometry"], "properties": {
            "section": f["properties"].get("code", sid[-2:]), "id": sid, "n_ventes": len(tous),
            "prix_m2": med(tous), "prix_m2_appart": med(p["Appartement"]), "prix_m2_maison": med(p["Maison"]),
            "periode": periode}})
    write("dvf.geojson", {"type": "FeatureCollection", "features": feats})
    # Les fichiers DVF ne contiennent ni nom ni coordonnée de personne : seulement le bien, sa date et son prix.
    ventes.sort(key=lambda f: f["properties"]["date"], reverse=True)
    write("ventes.geojson", {"type": "FeatureCollection", "features": ventes})


# ---------------------------------------------------------------- Accidents (BAAC)
LUM = {"1": "Plein jour", "2": "Crépuscule ou aube", "3": "Nuit sans éclairage public",
       "4": "Nuit, éclairage public non allumé", "5": "Nuit avec éclairage public"}


def accidents():
    ds = get_json("https://www.data.gouv.fr/api/1/datasets/bases-de-donnees-annuelles-des-accidents-corporels-de-la-circulation-routiere-annees-de-2005-a-2024/")
    res = []
    for r in ds["resources"]:
        m = re.search(r"(20\d\d)", r["title"])
        if m and re.match(r"^ca\w*ct", r["title"], re.I):
            res.append((int(m.group(1)), r["url"]))
    res = sorted(set(res), reverse=True)[:5]
    feats = []
    for y, url in res:
        raw = get(url)
        try:
            txt = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            txt = raw.decode("latin-1")
        sep = ";" if txt.split("\n", 1)[0].count(";") > txt.split("\n", 1)[0].count(",") else ","
        for r in csv.DictReader(io.StringIO(txt), delimiter=sep):
            r = {k.strip().strip('"').lower(): (v or "").strip().strip('"') for k, v in r.items() if k}
            if r.get("com") not in (INSEE, INSEE.lstrip("0")):
                continue
            try:
                lat, lon = float(r["lat"].replace(",", ".")), float(r["long"].replace(",", "."))
            except (KeyError, ValueError):
                continue
            feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": {
                "date": f"{r.get('jour', '').zfill(2)}/{r.get('mois', '').zfill(2)}/{r.get('an', y)}",
                "adresse": r.get("adr", ""), "lumiere": LUM.get(r.get("lum", ""), ""), "annee": y}})
    write("accidents.geojson", {"type": "FeatureCollection", "features": feats})


# ---------------------------------------------------------------- IRIS + population
# Base infracommunale « Évolution et structure de la population » de l'INSEE.
# L'adresse change à chaque millésime : mettez-la à jour ici ou via la variable INSEE_POP_URL.
INSEE_POP_URL = os.environ.get("INSEE_POP_URL", "https://www.insee.fr/fr/statistiques/fichier/8268806/base-ic-evol-struct-pop-2021_csv.zip")


def iris():
    path = os.path.join(DATA, "iris.geojson")
    if os.path.exists(path):
        fc = json.load(open(path, encoding="utf-8"))
    else:
        fc = get_json("https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature"
                      "&TYPENAMES=STATISTICALUNITS.IRISGE:iris_ge&outputFormat=application/json"
                      f"&CQL_FILTER=code_insee=%27{INSEE}%27")
    try:
        z = zipfile.ZipFile(io.BytesIO(get(INSEE_POP_URL, timeout=300)))
        name = next(n for n in z.namelist() if n.lower().endswith(".csv"))
        txt = z.read(name).decode("utf-8-sig", errors="replace")
        rd = csv.DictReader(io.StringIO(txt), delimiter=";")
        pop = {}
        for r in rd:
            if r.get("COM") != INSEE:
                continue
            pk = next(k for k in r if re.fullmatch(r"P\d\d_POP", k))
            pre = pk[:4]
            tot = float(r[pk] or 0)
            pop[r["IRIS"]] = {
                "population": round(tot),
                "part_0_14": round(100 * float(r.get(pre + "POP0014") or 0) / tot) if tot else None,
                "part_65p": round(100 * float(r.get(pre + "POP65P") or 0) / tot) if tot else None,
                "millesime": "20" + pk[1:3]}
        for f in fc["features"]:
            f["properties"].update(pop.get(f["properties"].get("code_iris"), {}))
    except Exception as e:
        print(f"note iris: population non ajoutée ({e})", file=sys.stderr)
    write("iris.geojson", fc)


if __name__ == "__main__":
    for fn in (dvf, accidents, iris):
        step(fn)
