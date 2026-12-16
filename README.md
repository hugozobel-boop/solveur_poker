# Solveur poker

Solveur GTO pour le Texas Hold'em, heads-up postflop (flop, turn, river). Tout le calcul se fait dans le navigateur : pas de serveur, pas d'installation.

**En ligne :** https://hugozobel-boop.github.io/solveur_poker/

## Ce que fait la version actuelle

Outil d'étude pour le **tournoi 6-max, en jetons (sans ICM)**.

- **Import d'une main Winamax** : tu colles l'historique, l'outil remplit tes cartes, ta position, le préflop et le flop, rejoue les actions et dresse le bilan
- **Parcours d'une main à la main** : cartes, position, tapis, préflop siège par siège, flop, puis le solveur te dit quoi jouer avec ta main à chaque décision
- **Bilan de la main** : chaque décision comparée au solveur, avec l'EV perdue
- **Ligne d'actions préflop** : une colonne par décision, toutes les options visibles, on peut reprendre la main à n'importe quel endroit
- **Table visuelle** : pot au centre, tapis restants et mises de chaque joueur, cote à payer
- Tapis différents pour toi et ton adversaire (le calcul utilise le plus petit des deux), ante de 1 bb toujours comptée
- **Push/fold calculé** (15 bb et moins) et **3-bet à tapis** face à une relance (25 bb et moins) : équilibres tapis ou fold, avec ou sans ante
- **Ranges préflop par profondeur de tapis** : largeurs calées sur des solutions publiées (voir Sources)
- Calcul **postflop en heads-up**, une street à la fois, dans le navigateur
- Matrice 13x13 colorée par action, fréquences, EV par combo et par action

### Comment le calcul postflop est organisé

Chaque street est calculée au moment où tu y arrives, à partir des ranges qui restent à ce point de la main.

- **Flop** : tailles de mise détaillées au flop ; le turn et la river sont simulés avec une seule taille et un échantillon de cartes (16 turns et 12 rivers par défaut, réglable). C'est ce qui ramène le calcul de plusieurs minutes à moins d'une minute, au prix d'un écart moyen d'environ 10 % sur les fréquences du flop par rapport au calcul avec toutes les cartes.
- **Turn** : recalculé avec toutes les rivers.
- **River** : recalculée, immédiate.

Ordres de grandeur : flop d'un pot 3-bet en 10 s, flop d'une relance payée par la BB en une minute environ, turn en quelques secondes à 30 s.

### Limites

Pas d'ICM, pas de pot à trois joueurs ou plus après le flop, pas de limp ni de 4-bet au préflop. La largeur des ranges préflop vient de solutions publiées, mais le choix des mains à l'intérieur de chaque largeur est une approximation, comme la défense de la BB avec ante. Le push/fold suppose des tapis égaux et un seul payeur. En BB, le modèle de 3-bet à tapis ne tient pas compte de l'option de simple call. Le lecteur Winamax a été écrit d'après le format connu et testé sur des mains reconstituées (dossier `samples/`), pas encore sur un grand nombre d'historiques réels.

## Sources

- Largeurs des ranges d'ouverture, de 3-bet et de défense sans ante, de 12 à 200 bb : SolvePoker, « NLHE preflop, one stack depth at a time », https://solvepoker.app/nlhe-stack-depth, données sous licence CC BY 4.0. Les valeurs sont interpolées entre les profondeurs et adaptées (positions manquantes, ante).
- Largeurs d'ouverture de tournoi avec ante à 20 et 40 bb : GTO Ranges+, chiffres publiés par ThinkGTO, https://thinkgto.com/charts.

## Utiliser en local

Ouvre `index.html` dans un navigateur, ou lance `npm start`.

## Tests

```
npm test
```

Les tests vérifient l'évaluateur de mains, le parseur de ranges, comparent les deux moteurs à un spot dont la solution théorique est connue (nuts + air contre bluffcatcher, mise pot : 37,5 % de bluffs, 50 % de calls), et comparent le push/fold aux valeurs de référence en heads-up (à 10 bb, la SB pousse environ 58 % et la BB paie environ 37 %).

## Organisation

| Fichier | Rôle |
|---|---|
| `engine/engine.c` | Moteur principal en C : arbre flop/turn/river, Discounted CFR vectoriel, meilleure réponse |
| `engine/engine.wasm` | Le même moteur compilé pour le navigateur |
| `src/engine_wasm.js` | Le moteur compilé, encodé pour être chargé par la page (fichier généré) |
| `src/nash.js` | Push/fold et 3-bet à tapis, avec la table d'équités préflop des 169 classes de mains |
| `engine/eqgen.c` | Générateur de cette table d'équités (simulation) |
| `src/winamax.js` | Lecteur d'historiques de mains Winamax |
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

1. Vérifier le lecteur Winamax sur de vrais historiques et l'élargir (limps, 4-bets)
2. Ranges préflop main par main issues d'un solveur préflop, à la place des approximations
3. Affiner l'échantillonnage des cartes pour réduire l'écart sur le flop
