# Solveur poker

Solveur GTO pour le Texas Hold'em, heads-up postflop. Tout le calcul se fait dans le navigateur : pas de serveur, pas d'installation.

**En ligne :** https://hugozobel-boop.github.io/solveur_poker/

## Ce que fait la version actuelle

- Spots **river** en heads-up, ranges contre ranges
- Board, pot, tapis, tailles de mise et de relance au choix
- Matrice 13x13 colorée par action, fréquences, EV par combo et par action
- Navigation dans l'arbre de mises
- Exploitabilité affichée en % du pot

Pas encore : turn, flop, rake, pots multiway.

## Utiliser en local

Ouvre `index.html` dans un navigateur, ou lance `npm start`.

## Tests

```
npm test
```

Les tests vérifient l'évaluateur de mains, le parseur de ranges, et comparent le solveur à un spot dont la solution théorique est connue (nuts + air contre bluffcatcher, mise pot : 37,5 % de bluffs, 50 % de calls).

## Organisation

| Fichier | Rôle |
|---|---|
| `src/solver.js` | Moteur : évaluateur 7 cartes, parseur de ranges, arbre de mises, Discounted CFR vectoriel, meilleure réponse |
| `src/app.js` | Interface |
| `index.html` | Page et styles |
| `test/solver.test.js` | Tests du moteur |

## Syntaxe des ranges

`QQ+`, `22-66`, `AKs`, `AKo`, `AK`, `ATs+`, `A5s-A2s`, `T9s-76s`, `KQo:0.5` (poids), `AhKh` (combo précis), séparés par des virgules.

## Comment ça marche

L'algorithme est Discounted CFR (Brown & Sandholm, 2019). À chaque itération, chaque joueur parcourt l'arbre avec toute sa range d'un coup, mesure le regret de chaque action pour chaque main, et ajuste sa stratégie. La stratégie moyenne converge vers l'équilibre de Nash. Les showdowns sont évalués en O(n log n) grâce à un tri des mains par force, avec prise en compte des cartes bloquées.

## Feuille de route

1. Turn + river
2. Flop, avec moteur en Rust compilé en WebAssembly
3. Rake, sauvegarde de spots, ranges préflop 6-max intégrées
