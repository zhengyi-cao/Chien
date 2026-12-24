# 🦅 Aigle géant à Toulouse

Jeu Windows : un aigle géant (22 m d'envergure) vole dans la vraie ville de Toulouse. Départ face à la basilique Saint-Sernin.

## Installer
1. Télécharger [Promenade-a-Toulouse-Installation.exe](https://github.com/zhengyi-cao/Chien/releases/latest/download/Promenade-a-Toulouse-Installation.exe).
2. Double-cliquer dessus. Si Windows avertit : « Informations complémentaires », puis « Exécuter quand même » (l'application n'est pas signée).
3. Au premier lancement, coller un jeton gratuit [Cesium ion](https://ion.cesium.com) (repris automatiquement si le jeu de Bussy est installé). Il reste uniquement sur l'ordinateur.

## Commandes
| Touche | Action |
|---|---|
| ⬆️ | décoller et avancer |
| ⬇️ | descendre jusqu'au sol (encore une fois depuis un toit : rejoindre la rue) |
| ⬅️ ➡️ | tourner |
| A / Q | monter / descendre |
| Maj | voler vite |
| Espace | crier |
| F | cracher du feu |
| X / W | crotte / pipi |
| V, C, B, P, H | vue du ciel, caméra, éviter les immeubles, passants, aide |

## Compiler
GitHub compile l'installateur à chaque modification de ce dossier (`.github/workflows/toulouse.yml`) et le publie dans les *Releases*.
Pour compiler soi-même sous Windows, copier d'abord `vendor/` (racine du dépôt) dans `toulouse/app/vendor/`, puis `npm ci` et `npm run dist`.

## Crédits
- Ville 3D : Google Photorealistic 3D Tiles via Cesium ion. Moteur : CesiumJS (Apache 2.0).
- Aigle, crottes et flaques : modèles originaux (`outils/`).
- Passants : pack *Ultimate Modular Men* de Quaternius (CC0).
- Emplacements des lieux et décor d'essai (`test/toulouse.json`) : Overture Maps / © contributeurs OpenStreetMap (ODbL).
