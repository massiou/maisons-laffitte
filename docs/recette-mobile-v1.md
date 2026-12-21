# Recette mobile — #27

À exécuter sur une prévisualisation de la branche, en Chrome Android et Safari iOS (ou émulation puis appareils réels). Tester 320, 375, 390 et 760 px, portrait et paysage, ainsi que desktop.

| ID | GIVEN | WHEN | THEN |
|---|---|---|---|
| M01 | Accueil sans hash | Ouverture à 375 px | Panneau à mi-hauteur, quatre usages accessibles par défilement, carte visible |
| M02 | Accueil | Autour de moi puis Pharmacies | Liste triée, carte affichant la catégorie, retour disponible |
| M03 | Recherche | Saisir pharmacie ouverte puis valider | Filtre ouvert actif, horaires inconnus exclus |
| M04 | Recherche lente | Saisir deux requêtes rapidement | Aucune réponse obsolète ne remplace la dernière |
| M05 | Liste | Activer puis retirer Accessible | Liste et carte se mettent à jour |
| M06 | Liste avec adresse et position | Changer référence | Tri et libellé de référence cohérents |
| M07 | Fiche avec données manquantes | Ouvrir un lieu | Champs inconnus explicites, aucun lien téléphone invalide |
| M08 | Fiche avec téléphone valide | Toucher le numéro | Action tel disponible |
| M09 | Clavier virtuel ouvert | Saisir puis sélectionner une adresse | Suggestions et actions accessibles, pas de débordement horizontal |
| M10 | Géolocalisation refusée | Utiliser ma position | Message explicite, carte et recherche utilisables |
| M11 | Lien profond lieu/adresse/balade | Recharger | Vue correspondante accessible |
| M12 | Panneau mobile | Glisser et utiliser retour | Panneau utilisable aux trois positions |
| M13 | API indisponible | Ouvrir une catégorie | Message d’indisponibilité, retour utilisable |
| M14 | Fiche | Partager puis calculer itinéraire | Actions existantes fonctionnelles |

## Résultats de cette livraison

- Analyse syntaxique JavaScript : réussie.
- Tests isolés de recherche : pharmacie ouverte, faire mes courses, médecin accessible, aire de jeux, gare, requête inconnue : réussis.
- Tests navigateur et appareils : NON EXÉCUTÉS. Ne pas considérer la recette comme validée.
