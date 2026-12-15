# Solveur poker

Solveur GTO pour le Texas Hold'em, heads-up postflop (flop, turn, river). Tout le calcul se fait dans le navigateur : pas de serveur, pas d'installation.

**En ligne :** https://hugozobel-boop.github.io/solveur_poker/

## Ce que fait la version actuelle

- Spots **postflop en heads-up**, à partir du flop, du turn ou de la river
- Déroulé de la main : on choisit une action, puis la carte suivante, et les ranges se resserrent toutes seules
- Situations préflop 6-max préremplies (ranges approximatives), profondeur de tapis et ante réglables
- Board cliquable, ranges modifiables à la souris, préréglages de tailles de mise
- Matrice 13x13 colorée par action, fréquences, EV par combo et par action
- Exploitabilité affichée en % du pot

Pas encore : résolution du préflop, pots à trois joueurs ou plus, ICM, rake.

Ordres de grandeur dans le navigateur : river en moins d'une seconde, turn en 10 à 45 s, flop de tournoi à tapis court (pot 3-bet, 30 bb) en 30 s environ. Un flop à 100 bb avec des ranges larges demande plusieurs minutes et environ 1 Go de mémoire.

## Utiliser en local

Ouvre `index.html` dans un navigateur, ou lance `npm start`.

## Tests

```
npm test
```

Les tests vérifient l'évaluateur de mains, le parseur de ranges, et comparent les deux moteurs à un spot dont la solution théorique est connue (nuts + air contre bluffcatcher, mise pot : 37,5 % de bluffs, 50 % de calls).

## Organisation

| Fichier | Rôle |
|---|---|
| `engine/engine.c` | Moteur principal en C : arbre flop/turn/river, Discounted CFR vectoriel, meilleure réponse |
| `engine/engine.wasm` | Le même moteur compilé pour le navigateur |
| `src/engine_wasm.js` | Le moteur compilé, encodé pour être chargé par la page (fichier généré) |
| `src/solver.js` | Parseur de ranges, évaluateur, et moteur JavaScript de secours (river seulement) |
| `src/app.js` | Interface |
| `index.html` | Page et styles |
| `test/`, `engine/wasm_test.js` | Tests des deux moteurs |

Pour recompiler le moteur :

```
clang --target=wasm32 -O3 -msimd128 -nostdlib -fno-builtin -Wl,--no-entry -Wl,--export-dynamic -Wl,-z,stack-size=1048576 -o engine/engine.wasm engine/engine.c
```

## Syntaxe des ranges

`QQ+`, `22-66`, `AKs`, `AKo`, `AK`, `ATs+`, `A5s-A2s`, `T9s-76s`, `KQo:0.5` (poids), `AhKh` (combo précis), séparés par des virgules.

## Comment ça marche

L'algorithme est Discounted CFR (Brown & Sandholm, 2019). À chaque itération, chaque joueur parcourt l'arbre avec toute sa range d'un coup, mesure le regret de chaque action pour chaque main, et ajuste sa stratégie. La stratégie moyenne converge vers l'équilibre de Nash. Les showdowns sont évalués en O(n log n) grâce à un tri des mains par force, avec prise en compte des cartes bloquées.

## Feuille de route

1. Revue de main : saisir une main jouée et voir, à chaque décision, l'EV de chaque option
2. Préflop tournoi par profondeur de tapis : push/fold calculé, import de ranges
3. Moteur plus rapide (symétries de couleurs, plusieurs coeurs) et flops précalculés
