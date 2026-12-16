// eqgen.c : table d'équités préflop à tapis entre les 169 classes de mains (simulation Monte-Carlo).
// usage : eqgen <échantillons par paire> <part> <nb de parts> <fichier de sortie>
// Classe k = i*13+j, rangs décroissants (0 = As) : i==j paire, i<j assortie, i>j dépareillée (comme la matrice du site).
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#define B5 371293
static int straight_high(int m) { for (int h = 12; h >= 4; h--) if (((m >> (h - 4)) & 31) == 31) return h; return (m & 0x100F) == 0x100F ? 3 : -1; }
static int top_ranks(int m, int k, int sa, int sb) { int v = 0, c = 0; for (int r = 12; r >= 0 && c < k; r--) if (((m >> r) & 1) && r != sa && r != sb) { v = v * 13 + r; c++; } return v; }
static int eval7(const int *cs) {
  int rc[13] = {0}, scn[4] = {0}, sm[4] = {0}, mask = 0;
  for (int i = 0; i < 7; i++) { int r = cs[i] >> 2, s = cs[i] & 3; rc[r]++; scn[s]++; sm[s] |= 1 << r; mask |= 1 << r; }
  int fs = -1; for (int s = 0; s < 4; s++) if (scn[s] >= 5) fs = s;
  if (fs >= 0) { int sh = straight_high(sm[fs]); if (sh >= 0) return 8 * B5 + sh; }
  int quad = -1, trips[3], nt = 0, pairs[4], np = 0;
  for (int r = 12; r >= 0; r--) { if (rc[r] == 4) quad = r; else if (rc[r] == 3) trips[nt++] = r; else if (rc[r] == 2) pairs[np++] = r; }
  if (quad >= 0) return 7 * B5 + quad * 13 + top_ranks(mask, 1, quad, -1);
  if (nt && (nt > 1 || np)) { int a = nt > 1 ? trips[1] : -1, b = np ? pairs[0] : -1; return 6 * B5 + trips[0] * 13 + (a > b ? a : b); }
  if (fs >= 0) return 5 * B5 + top_ranks(sm[fs], 5, -1, -1);
  int sh = straight_high(mask); if (sh >= 0) return 4 * B5 + sh;
  if (nt) return 3 * B5 + trips[0] * 169 + top_ranks(mask, 2, trips[0], -1);
  if (np >= 2) return 2 * B5 + pairs[0] * 169 + pairs[1] * 13 + top_ranks(mask, 1, pairs[0], pairs[1]);
  if (np) return B5 + pairs[0] * 2197 + top_ranks(mask, 3, pairs[0], -1);
  return top_ranks(mask, 5, -1, -1);
}
static uint64_t rs;
static inline uint32_t rnd(void) { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return (uint32_t)(rs >> 32); }
static int cmb[169][12][2], ncmb[169];
int main(int argc, char **argv) {
  if (argc < 5) return 1;
  int N = atoi(argv[1]), part = atoi(argv[2]), parts = atoi(argv[3]);
  rs = 0x9E3779B97F4A7C15ULL * (uint64_t)(part + 7);
  for (int i = 0; i < 13; i++) for (int j = 0; j < 13; j++) {
    int k = i * 13 + j, hi = 12 - (i < j ? i : j), lo = 12 - (i < j ? j : i);
    for (int a = 0; a < 4; a++) for (int b = 0; b < 4; b++) {
      if (i == j) { if (a < b) { cmb[k][ncmb[k]][0] = hi * 4 + a; cmb[k][ncmb[k]++][1] = hi * 4 + b; } }
      else if ((i < j) == (a == b)) { cmb[k][ncmb[k]][0] = hi * 4 + a; cmb[k][ncmb[k]++][1] = lo * 4 + b; }
    }
  }
  FILE *f = fopen(argv[4], "w");
  for (int x = 0; x < 169; x++) {
    if (x % parts != part) continue;
    for (int y = x; y < 169; y++) {
      double win = 0; int n = 0;
      while (n < N) {
        const int *h1 = cmb[x][rnd() % ncmb[x]], *h2 = cmb[y][rnd() % ncmb[y]];
        if (h1[0] == h2[0] || h1[0] == h2[1] || h1[1] == h2[0] || h1[1] == h2[1]) continue;
        uint64_t used = (1ULL << h1[0]) | (1ULL << h1[1]) | (1ULL << h2[0]) | (1ULL << h2[1]);
        int c1[7], c2[7];
        for (int b = 0; b < 5;) { int c = rnd() % 52; if (used >> c & 1) continue; used |= 1ULL << c; c1[b] = c2[b] = c; b++; }
        c1[5] = h1[0]; c1[6] = h1[1]; c2[5] = h2[0]; c2[6] = h2[1];
        int s1 = eval7(c1), s2 = eval7(c2);
        win += s1 > s2 ? 1 : s1 == s2 ? 0.5 : 0; n++;
      }
      fprintf(f, "%d %d %.5f\n", x, y, x == y ? 0.5 : win / N);
    }
  }
  fclose(f);
  return 0;
}
