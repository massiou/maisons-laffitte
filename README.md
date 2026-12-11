# Maisons-Laffitte en cartes

Un site cartographique pour les habitants de Maisons-Laffitte (78), construit uniquement à partir de données publiques ouvertes. Il n'y a ni serveur ni base de données : c'est un site statique qui interroge directement les API publiques, avec une copie hebdomadaire des données en secours.

## Ce que fait le site

L'interface suit le modèle des applis de cartographie : carte plein écran, recherche et catégories en haut, panneau coulissant à gauche. Sur mobile, ce panneau devient une feuille qu'on fait glisser vers le haut. Chaque lieu a son pictogramme, et un clic ouvre sa fiche avec un lien d'itinéraire.

- **Carte** : 26 couches classées par thème, activables d'un geste depuis la barre de catégories, sur fond Plan IGN ou photo aérienne, avec le cadastre en option.
  - Urbanisme : zonage du PLU, zone inondable (PPRI) et anciennes carrières, monuments et sites protégés, secteurs bruyants, quartiers IRIS.
  - Se déplacer : arrêts de bus et gares, aménagements cyclables, pistes cavalières, stationnement vélo, bornes de recharge.
  - Santé et urgences : défibrillateurs, pharmacies, médecins.
  - Écoles, sport, loisirs : écoles, collèges, lycées, équipements sportifs, aires de jeux.
  - Vie quotidienne : commerces, restaurants, services publics, points de tri, toilettes et fontaines.
  - Nature et patrimoine : parcs et jardins, patrimoine.
  - Logement (après collecte) : prix au m² par section cadastrale, accidents de la route.
  - Ventes de logements : chaque vente réelle des cinq dernières années (date, type, surface, pièces, prix, prix au m²), et le prix médian autour d'une adresse dans la fiche adresse. Ce sont des ventes passées (DVF), pas des annonces.
  - Chantiers : permis de construire, d'aménager et de démolir délivrés depuis 2020 (Sitadel), placés sur leur parcelle.
- **Mon adresse** : on tape une adresse ou on clique sur la carte, et on obtient une fiche avec :
  - la parcelle, tracée en rouge sur la carte, et la zone du PLU, avec le lien vers son règlement ;
  - le PPRI, les protections patrimoniales et les secteurs bruyants ;
  - les risques à l'adresse (Géorisques) ;
  - les écoles, l'arrêt, le défibrillateur, la pharmacie et la borne les plus proches ;
  - le prix médian du secteur ;
  - la zone accessible en 5, 10 ou 15 minutes à pied.
- **Filtres** « Accessible » (fauteuil roulant, d'après OpenStreetMap, Île-de-France Mobilités et le fichier des bornes) et « Ouvert maintenant » (d'après les horaires OpenStreetMap).
- **Recherche par catégorie** : taper « boulangerie », « pharmacie » ou « défibrillateur » donne la liste triée par distance.
- **Fiche d'un lieu** : horaires, accessibilité, trajet à pied ou en voiture calculé par l'IGN et tracé sur la carte, partage, signalement d'une erreur (note OpenStreetMap publiée sans compte).
- **Fiche adresse, en plus** : stats du quartier (INSEE), projets autour (permis à moins de 300 m), point de tri le plus proche, impression propre, lien de partage.
- **Déchets** : le calendrier de collecte n'est pas ouvert. Le site renvoie vers l'appli boucle_tri de l'agglomération. Si un fichier `data/collecte.json` est déposé (format dans `docs/collecte-exemple.json`), la fiche affiche les jours de collecte de la rue et propose un fichier agenda (.ics).
- **Infos du site officiel de la ville** (accueil, rubrique « Au quotidien », et fiche adresse) : marché du mercredi et du samedi, dates des encombrants (zones Ville et Parc) et de la collecte DEEE, horaires de la mairie, liens vers les travaux et le flash info. Ce ne sont pas des données ouvertes : elles sont saisies à la main dans `VILLE` (`js/data.js`) avec leur date de relevé, et les prochaines dates sont calculées à partir de la règle (2e mercredi, 4e mercredi, 3e samedi).
- **Balades guidées** : trois parcours commentés (château et Parc, centre et Seine, hippodrome), avec étapes et itinéraire piéton.
- **La ville en 1950** : bouton en bas à droite, comparaison glissante entre les photos aériennes 1950-1965 de l'IGN et aujourd'hui.
- **Partager et intégrer** : chaque vue a une adresse (lieu, adresse, balade, cadrage, couches). L'onglet Données donne un code `<iframe>` pour intégrer la carte dans un autre site (mode `?embed=1`).
- **Appli installable** : le site peut s'ajouter à l'écran d'accueil (PWA) et garde en cache les fichiers déjà vus.
- **En direct** (sur l'accueil du panneau) : niveau de la Seine (Hub'Eau), dernier contrôle de l'eau du robinet, prochains départs en temps réel (avec une clé PRIM).
- **Sources des données** : la liste de chaque source, avec sa licence et le nombre d'objets chargés.

### Comment la parcelle d'une adresse est trouvée

La Base Adresse Nationale peut rattacher une adresse à sa parcelle. Quand elle le fait, le site utilise ce lien. À Maisons-Laffitte, aucun lien n'est renseigné.

Le site part alors du point d'entrée de l'adresse. Ce point tombe souvent sur la voie : une rue, qui n'est pas cadastrée, ou une avenue du Parc, qui est elle-même une très grande parcelle. Le site écarte donc les parcelles de voirie et les bandes de terrain (formes très allongées, ou moins de 50 m²), puis retient la parcelle la plus proche de l'entrée. Les deux suivantes sont proposées en un clic, et le contour retenu est tracé sur la carte pour vérification. Quand on touche la carte, c'est la parcelle sous le doigt qui est retenue.

Icônes : [Lucide](https://lucide.dev) (licence ISC), intégrées dans `js/icons.js`.

## Lancer le site sur son ordinateur

```bash
cd maisons-laffitte-carte
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

Il faut passer par un petit serveur local : en ouvrant `index.html` directement depuis le disque, le site fonctionne, mais il ne peut pas lire le dossier `data/`.

## Mettre le site en ligne gratuitement (GitHub Pages)

1. Créez un dépôt GitHub et poussez-y ce dossier.
2. Dans *Settings > Pages*, choisissez *Source : GitHub Actions*.
3. Dans l'onglet *Actions*, lancez « Collecte des données et publication ».

Le workflow tourne ensuite chaque lundi. Après une modification du code, relancez-le à la main depuis l'onglet *Actions* pour republier le site. Décochez « Recollecter les données » pour republier en une minute, sans refaire la collecte.

Pendant la collecte, les données OpenStreetMap viennent de l'extrait Île-de-France de Geofabrik, traité avec osmium. Les serveurs Overpass refusent souvent les machines de GitHub. Si l'extrait n'est pas disponible, la collecte se rabat sur Overpass. Il fige toutes les couches dans `data/` avec `scripts/snapshot.mjs`, calcule les couches lourdes avec `scripts/collecte.py`, enregistre le résultat, puis publie le site.

Pour lancer la collecte à la main :

```bash
node scripts/snapshot.mjs     # Node 18 ou plus récent
python3 scripts/collecte.py   # Python 3.9 ou plus récent, sans dépendance
```

## Comment les données sont chargées

Pour chaque couche, le site cherche d'abord `data/<couche>.geojson`. S'il ne le trouve pas, il interroge l'API en direct et garde la réponse 24 heures dans le navigateur.

Sans collecte, toutes les couches marchent sauf « Prix de vente » et « Accidents ». Ces deux-là demandent des fichiers trop lourds pour un navigateur, et les serveurs de fichiers de data.gouv.fr ne les autorisent pas depuis une page web.

Les serveurs OpenStreetMap (Overpass) sont souvent saturés. La collecte hebdomadaire évite ce problème aux visiteurs.

## Sources et licences

| Couche ou fonction | Source | Licence |
|---|---|---|
| Fond Plan IGN, photo aérienne, cadastre, géocodage, isochrones, contours IRIS | IGN, Géoplateforme | Licence Ouverte 2.0 |
| Contour de la commune | API Découpage administratif (geo.api.gouv.fr) | Licence Ouverte 2.0 |
| Zonage PLU, servitudes (PPRI, monuments), prescriptions, secteurs bruyants | Géoportail de l'urbanisme, via l'API Carto de l'IGN | Licence Ouverte 2.0 |
| Parcelle | API Carto, module cadastre | Licence Ouverte 2.0 |
| Risques à l'adresse, catastrophes naturelles | API Géorisques | Licence Ouverte 2.0 |
| Arrêts et lignes | Île-de-France Mobilités | Licence Mobilités IDFM |
| Départs en temps réel | PRIM, Île-de-France Mobilités (clé gratuite) | Licence Mobilités IDFM |
| Défibrillateurs | Géo'DAE (ministère de la Santé), API tabulaire data.gouv.fr | Licence Ouverte 2.0 |
| Bornes de recharge | Fichier consolidé IRVE, API tabulaire data.gouv.fr | Licence Ouverte 2.0 |
| Écoles, collèges, lycées | Annuaire de l'Éducation nationale | Licence Ouverte 2.0 |
| Équipements sportifs | Data ES, ministère des Sports | Licence Ouverte 2.0 |
| Niveau de la Seine, qualité de l'eau | Hub'Eau | Licence Ouverte 2.0 |
| Commerces, santé, parcs, pistes, patrimoine, tri, aires de jeux | OpenStreetMap (Overpass) | ODbL : citer la source, partager à l'identique |
| Prix immobiliers | DVF géolocalisées (DGFiP / Etalab) | Licence Ouverte 2.0 + conditions DVF |
| Accidents | Fichiers BAAC (ONISR) | Licence Ouverte 2.0 |
| Population par quartier | INSEE, base infracommunale | Licence Ouverte 2.0 |

### Quelques précautions

- **DVF** : les conditions d'utilisation interdisent la réidentification des personnes et l'indexation des données par les moteurs de recherche. Le site n'affiche donc que des médianes par section cadastrale, calculées sur au moins 5 ventes, jamais de vente individuelle.
- **OpenStreetMap** : la mention « © contributeurs OpenStreetMap » doit rester visible. Une base dérivée publiée doit l'être sous ODbL.
- **Écoles** : la carte scolaire n'est pas publiée. Le site indique l'école la plus proche, qui n'est pas forcément l'école de secteur, et il le dit.
- **Distances** : elles sont calculées à vol d'oiseau, et le temps de marche est estimé (75 m par minute avec 30 % de détour). L'isochrone, elle, suit le réseau piéton réel (IGN).

## Horaires en temps réel (PRIM)

1. Créez un compte gratuit sur <https://prim.iledefrance-mobilites.fr> et générez une clé.
2. Collez-la dans « En direct > Clé d'accès PRIM ». Elle reste dans votre navigateur.

Pour que les habitants n'aient rien à saisir, déployez le relais `relais-prim/worker.js` sur Cloudflare Workers (offre gratuite) avec la variable secrète `PRIM_KEY`. Indiquez ensuite son adresse dans le champ « Relais ».

## Ce qui manque (données non ouvertes)

- calendrier et secteurs de collecte des déchets (compétence de l'agglomération Saint Germain Boucles de Seine). Le site sait les afficher dès qu'ils sont fournis au format de `docs/collecte-exemple.json` ;
- carte scolaire ;
- limites cartographiques des secteurs de collecte (la mairie ne publie que leurs noms) ;
- arbres de la ville ;
- stationnement et zones bleues ;
- travaux ;
- agenda municipal ;
- marchés ;
- bureaux de vote. Le fichier national des contours existe, mais il est très lourd : ce sera une prochaine étape de la collecte.

La commune a une page sur data.gouv.fr, sans aucun jeu de données. Un modèle de courrier pour demander l'ouverture de ces données est dans `docs/demande-ouverture-donnees.md`.

Les commerces, parcs, aires de jeux et toilettes viennent d'OpenStreetMap : chacun peut les compléter sur openstreetmap.org, et ils apparaîtront sur le site à la collecte suivante.

## Organisation du code

```
index.html              page unique
css/style.css           styles (clair et sombre, mobile d'abord)
js/icons.js             icônes Lucide intégrées
js/data.js              sources, catalogue des couches, appels aux API (sans DOM, réutilisé par Node)
js/app.js               carte MapLibre, panneau, fiches, filtres, balades, comparaison 1950
sw.js                   cache hors ligne (appli installable)
manifest.webmanifest    description de l'appli installable
icons/                  icônes de l'appli
scripts/snapshot.mjs    fige les couches dans data/
scripts/collecte.py     DVF, accidents, population IRIS
relais-prim/worker.js   relais facultatif pour les horaires temps réel
.github/workflows/      collecte hebdomadaire et publication GitHub Pages
docs/                   courrier de demande d'ouverture, exemple de collecte.json
```

Pour ajouter une couche, ajoutez une entrée au tableau `LAYERS` de `js/data.js`. Elle doit avoir un identifiant, un thème, un type (`circle`, `line` ou `fill`), une couleur, une fonction `live()` qui renvoie un GeoJSON et une fonction `popup()`. Elle apparaît alors dans le panneau, dans la collecte et dans l'onglet Données.

## Veille du site de la mairie

Le workflow `veille-mairie.yml` s'exécute chaque lundi : il relit les pages de maisonslaffitte.fr dont le site reprend des informations (encombrants, DEEE, marché, horaires) et ouvre un ticket GitHub si une phrase clé n'y est plus. Si une page est illisible, le job échoue (GitHub envoie alors un e-mail). Il ne modifie rien : il prévient, et il faut mettre à jour `VILLE` dans `js/data.js`. Les exceptions ponctuelles (jour férié, collecte reportée) ne sont pas détectées. Le script se lance aussi à la main : `python3 scripts/veille_mairie.py`.

## Ce que le site ne peut pas faire (et pourquoi)

- **Annonces de logements en vente** : il n'existe pas de jeu de données ouvert des annonces. Les portails (SeLoger, Leboncoin, etc.) interdisent la reprise de leurs annonces. Le site montre à la place les ventes réelles passées (DVF), qui sont ouvertes.
- **Segments et traces Strava** : les conditions de l'API Strava interdisent d'afficher les données d'un utilisateur à d'autres personnes, même publiques, et la recherche de segments est réservée aux applications approuvées. Un site public ne peut donc pas les montrer. Les parcours de course, de vélo et de cheval viennent d'OpenStreetMap.

