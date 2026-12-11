#!/usr/bin/env python3
"""Veille du site officiel de la ville (maisonslaffitte.fr).

Le site recopie à la main quelques informations de la mairie (VILLE dans js/data.js).
Ce script relit chaque semaine les pages sources et vérifie que les phrases clés sont toujours
là (jours d'encombrants, collecte DEEE, jours de marché, horaires de la mairie).

Codes de sortie : 0 = tout est conforme, 1 = une information semble avoir changé,
                  2 = une page n'a pas pu être lue (réseau, adresse modifiée).
Écrit le rapport dans veille.md (et dans le résumé du job GitHub si disponible).
"""
import html, os, re, sys, time, unicodedata, urllib.request

BASE = "https://www.maisonslaffitte.fr"
UA = {"User-Agent": "maisons-laffitte-carte/1.0 (veille citoyenne, une requête par page et par semaine)"}

# (nom affiché, adresse, [(ce qui est vérifié, motif sur le texte normalisé)])
# Texte normalisé : minuscules, sans accents, "8 h 30" devient "8h30".
PAGES = [
    ("Encombrants (page Gérer vos déchets)", BASE + "/G%C3%A9rer-vos-d%C3%A9chets/10129/", [
        ("zone Ville : 2e mercredi", r"2e? mercredi du mois pour la zone ville"),
        ("zone Parc : 4e mercredi", r"4e? mercredi du mois pour la zone parc"),
    ]),
    ("Encombrants (page Déchets spécifiques)", BASE + "/D%C3%A9chets-sp%C3%A9cifiques/10131/", [
        ("secteurs 1 et 2 en zone Ville", r"secteur 1.{0,8}grand.maisons.{0,40}secteur 2.{0,8}longueil"),
        ("secteurs 3 et 4 en zone Parc", r"secteur 3.{0,8}albine.chateau.{0,40}secteur 4.{0,8}napoleon.charlemagne"),
    ]),
    ("Collecte DEEE et toxiques", BASE + "/D%C3%A9chets-sp%C3%A9cifiques/10131/D/6548/127/A1", [
        ("3e samedi du mois", r"3e samedi du mois"),
        ("place de l'église Saint-Nicolas", r"place de l.?eglise saint.nicolas"),
        ("de 9 h à 13 h", r"de 9h a 13h"),
        ("sauf juillet et août", r"sauf juillet.{0,3}aout"),
    ]),
    ("Marché", BASE + "/March%C3%A9s/10230/221", [
        ("mercredi", r"mercredi"),
        ("samedi", r"samedi"),
    ]),
    ("Horaires de la mairie", BASE + "/informations-de-la-mairie/10435/", [
        ("ouverture 8 h 30", r"8h30"),
        ("fermeture 17 h 30", r"17h30"),
        ("sauf état civil", r"sauf etat.civil"),
    ]),
    ("Horaires de l'état civil", BASE + "/Services+de+la+ville/10064/11111", [
        ("ouverture 8 h 45", r"8h45"),
        ("jeudi jusqu'à 19 h", r"jeudi de 13h30 a 19h"),
        ("samedi matin 8 h 45 à 12 h 15", r"samedi de 8h45 a 12h15"),
    ]),
]


def lire(url):
    derniere = None
    for essai in range(3):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            derniere = e
            time.sleep(3 * (essai + 1))
    raise RuntimeError(str(derniere))


def normaliser(page):
    t = re.sub(r"(?is)<(script|style|noscript)\b.*?</\1>", " ", page)
    t = re.sub(r"(?s)<[^>]+>", " ", t)
    t = html.unescape(t).replace(" ", " ").replace(" ", " ")
    t = unicodedata.normalize("NFD", t)
    t = "".join(c for c in t if unicodedata.category(c) != "Mn").lower()
    t = re.sub(r"(\d)\s*h\s*(\d{2})\b", r"\1h\2", t)   # 8 h 30 -> 8h30
    t = re.sub(r"(\d)\s*h\b", r"\1h", t)                # 13 h -> 13h
    t = re.sub(r"\b(\d)\s*(?:e|eme|ème|er)\b", r"\1e", t)  # 2ème -> 2e
    t = re.sub(r"[*_#|]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def main():
    lignes, changements, erreurs = [], 0, 0
    for nom, url, motifs in PAGES:
        try:
            texte = normaliser(lire(url))
        except RuntimeError as e:
            erreurs += 1
            lignes.append(f"- ❌ **{nom}** : page illisible ({e}). {url}")
            continue
        if len(texte) < 200:
            erreurs += 1
            lignes.append(f"- ❌ **{nom}** : page presque vide, le contenu est peut-être chargé par script. {url}")
            continue
        manquants = [lib for lib, motif in motifs if not re.search(motif, texte)]
        if manquants:
            changements += 1
            lignes.append(f"- ⚠️ **{nom}** : n'est plus retrouvé : {', '.join(manquants)}. {url}")
        else:
            lignes.append(f"- ✅ **{nom}** : conforme")
    titre = "Veille du site de la mairie"
    if erreurs:
        titre += " : lecture impossible"
    elif changements:
        titre += " : à vérifier"
    corps = f"## {titre}\n\n" + "\n".join(lignes) + (
        "\n\nSi une ligne est en ⚠️, ouvrez la page, vérifiez si la règle a changé et mettez à jour `VILLE` dans `js/data.js` "
        "(puis republiez le site). Il peut aussi s'agir d'une simple reformulation de la mairie.\n")
    print(corps)
    with open("veille.md", "w", encoding="utf-8") as f:
        f.write(corps)
    resume = os.environ.get("GITHUB_STEP_SUMMARY")
    if resume:
        with open(resume, "a", encoding="utf-8") as f:
            f.write(corps)
    return 2 if erreurs else (1 if changements else 0)


if __name__ == "__main__":
    sys.exit(main())
