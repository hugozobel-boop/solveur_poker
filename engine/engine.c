// engine.c : solveur postflop heads-up (départ flop, turn ou river), Discounted CFR vectoriel.
// Compile en natif (-DNATIVE, pour les tests) ou en WebAssembly autonome (sans libc).
#include <stdint.h>
#ifdef NATIVE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#define EXPORT
static void *zalloc(size_t nbytes) { void *p = calloc(1, nbytes ? nbytes : 1); if (!p) { fprintf(stderr, "plus de mémoire\n"); exit(1); } return p; }
static void arena_reset(void) {}
#else
#define EXPORT __attribute__((visibility("default")))
typedef unsigned long size_t;
extern unsigned char __heap_base;
static size_t heap_top = 0;
void *memset(void *d, int c, size_t n) { unsigned char *p = d; while (n--) *p++ = (unsigned char)c; return d; }
void *memcpy(void *d, const void *s, size_t n) { unsigned char *p = d; const unsigned char *q = s; while (n--) *p++ = *q++; return d; }
static int oom = 0;
static void *zalloc(size_t nbytes) {
  if (!heap_top) heap_top = (size_t)&__heap_base;
  size_t start = (heap_top + 15) & ~(size_t)15, end = start + nbytes;
  size_t have = (size_t)__builtin_wasm_memory_size(0) * 65536;
  if (end > have) {
    size_t pages = (end - have + 65535) / 65536;
    if (__builtin_wasm_memory_grow(0, pages) == (size_t)-1) { oom = 1; return (void *)0; }
  }
  heap_top = end;
  memset((void *)start, 0, nbytes);
  return (void *)start;
}
static void arena_reset(void) { heap_top = (size_t)&__heap_base; }
#endif

#define MAXH 1326
#define MAXA 6
enum { T_ACTION, T_CHANCE, T_FOLD, T_SHOW };
enum { K_FOLD, K_CHECK, K_CALL, K_BET, K_RAISE, K_ALLIN };

typedef struct Node Node;
struct Node {
  uint8_t type, player, nA, street, winner;
  uint8_t kind[MAXA];
  float c[2];
  float amt[MAXA];
  Node **kid;            // nA enfants (action) ou 52 (tirage, NULL si carte indisponible)
  float *regret, *ssum;  // nA * n[player]
  float cw;              // tirage : poids de chaque carte retenue
};
typedef struct { int nb; float bet[4]; int nr; float raise[3]; } StreetCfg;

// ---- entrée : tableau de flottants rempli par l'appelant ----
// [0]=nb cartes board, [1..5]=cartes, [6]=pot, [7]=tapis, [8]=seuil de all-in (tapis restant / pot, 0 = jamais), [9]=relances max, [10]=limite mémoire (Mo)
// [11..] trois blocs de 9 (flop, turn, river) : nb mises, 4 mises (% pot), nb relances, 3 relances (% pot)
// [38]=nombre de turns retenus (0 = tous), [39]=nombre de rivers retenues par turn (0 = toutes)
// [40]=n0, [41]=n1, puis à partir de [44] n0 puis n1 triplets (carte1, carte2, poids)
#define IN_MAX (44 + 2 * MAXH * 3)
static float INBUF[IN_MAX];
EXPORT float *in_buf(void) { return INBUF; }

static int nb0, board0[5], maxr, sub_card[2];
static float allin;   // 0 : jamais de all-in direct ; sinon proposé quand le tapis restant <= allin x pot
static float P, S, limit_mb;
static StreetCfg sc[3];
static int n[2];
static uint8_t hc1[2][MAXH], hc2[2][MAXH];
static float w0[2][MAXH];
static int16_t same[2][MAXH];
static int16_t blk[2][52][64];
static uint8_t nblk[2][52];
static int32_t *str_[2];
static uint16_t *ord_[2];
static Node *root;
static int iter_no;
static float disc_pos, disc_sum;
static double Z;
static int dealt[2];
static uint8_t used[52];
static float *SCR; static size_t scr_top, scr_cap;
static int dry, over; static double cnt_nodes, cnt_bytes;
static Node DUM; static Node *DUMK[52];

static inline float *push(size_t k) { float *p = SCR + scr_top; scr_top += k; return p; }

// ---- évaluateur 7 cartes ----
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

// ---- arbre ----
static Node *new_node(int type) {
  cnt_nodes++; cnt_bytes += sizeof(Node);
  if (dry) return &DUM;
  Node *x = zalloc(sizeof(Node)); x->type = (uint8_t)type; return x;
}
static Node *mk_action(int p, float c0, float c1, int raises, int st);
static Node *next_street(float c0, float c1, int st) {
  if (over) return &DUM;
  if (nb0 - 3 + st == 2) { Node *x = new_node(T_SHOW); if (!dry) { x->c[0] = c0; x->c[1] = c1; } return x; }
  Node *nd = new_node(T_CHANCE);
  Node **kids = DUMK;
  cnt_bytes += 52 * sizeof(Node *);
  if (!dry) { kids = zalloc(52 * sizeof(Node *)); nd->street = (uint8_t)st; nd->c[0] = c0; nd->c[1] = c1; nd->kid = kids; }
  // cartes possibles ; si un échantillon est demandé pour cette street, on en retient K, régulièrement espacées
  int avail[52], ncards = 0; for (int c = 0; c < 52; c++) if (!used[c]) avail[ncards++] = c;
  int K = sub_card[nb0 - 3 + st], off = 0; uint8_t keep[52] = {0};
  if (K <= 0 || K >= ncards) { K = ncards; for (int i = 0; i < ncards; i++) keep[avail[i]] = 1; }
  else {
    if (st > 0) { int sum = 0; for (int c = 0; c < 52; c++) if (used[c]) sum += c; off = sum % ncards; }   // décale d'un turn à l'autre
    for (int i = 0; i < K; i++) keep[avail[((int)((i + 0.5f) * ncards / K) + off) % ncards]] = 1;
    K = 0; for (int c = 0; c < 52; c++) K += keep[c];
  }
  if (!dry) nd->cw = ((float)ncards / K) / (float)(52 - nb0 - st - 4);
  ncards = K;
  for (int c = 0; c < 52; c++) {
    if (!keep[c]) continue;
    used[c] = 1;
    double n0 = cnt_nodes, b0 = cnt_bytes;
    Node *k = (c0 >= S - 1e-4f) ? next_street(c0, c1, st + 1) : mk_action(0, c0, c1, 0, st + 1);
    used[c] = 0;
    if (dry) { cnt_nodes += (cnt_nodes - n0) * (ncards - 1); cnt_bytes += (cnt_bytes - b0) * (ncards - 1); if (cnt_bytes > (double)limit_mb * 1048576.0) over = 1; break; }
    kids[c] = k;
  }
  return nd;
}
static Node *mk_action(int p, float c0, float c1, int raises, int st) {
  if (over) return &DUM;
  Node *nd = new_node(T_ACTION);
  float c[2] = {c0, c1}; int o = 1 - p, nA = 0;
  StreetCfg *s = &sc[nb0 - 3 + st];
  float amts[MAXA]; uint8_t kinds[MAXA]; Node *kids[MAXA];
  float cand[10]; int nc = 0;
  float pot = P + c0 + c1;
  int facing = c[o] > c[p] + 1e-4f;
  if (!facing) {
    kinds[nA] = K_CHECK; amts[nA] = c[p];
    kids[nA++] = p == 0 ? mk_action(1, c0, c1, raises, st) : next_street(c0, c1, st);
    if (c[p] < S - 1e-4f) {
      float rem = S - c[p];
      for (int i = 0; i < s->nb; i++) { float a = c[p] + pot * s->bet[i] / 100.f; if (a >= c[p] + 0.67f * rem) a = S; cand[nc++] = a; }
      if (allin > 0 && rem <= allin * pot) cand[nc++] = S;
    }
  } else {
    Node *f = new_node(T_FOLD); if (!dry) { f->winner = (uint8_t)o; f->c[0] = c0; f->c[1] = c1; }
    kinds[nA] = K_FOLD; amts[nA] = c[p]; kids[nA++] = f;
    float cc[2] = {c0, c1}; cc[p] = c[o];
    kinds[nA] = K_CALL; amts[nA] = c[o]; kids[nA++] = next_street(cc[0], cc[1], st);
    if (c[o] < S - 1e-4f) {
      float minTo = c[o] + (c[o] - c[p]); if (minTo > S) minTo = S;
      if (raises < maxr) for (int i = 0; i < s->nr; i++) {
        float a = c[o] + (P + 2 * c[o]) * s->raise[i] / 100.f; if (a < minTo) a = minTo; if (a >= c[o] + 0.67f * (S - c[o])) a = S; cand[nc++] = a;
      }
      if (allin > 0 && S - c[o] <= allin * (P + 2 * c[o])) cand[nc++] = S;
    }
  }
  for (int i = 1; i < nc; i++) { float v = cand[i]; int j = i - 1; while (j >= 0 && cand[j] > v) { cand[j + 1] = cand[j]; j--; } cand[j + 1] = v; }
  float last = -1;
  for (int i = 0; i < nc; i++) {
    float a = cand[i];
    if (a - last < 0.005f || a <= c[o] + 1e-4f) continue;
    if (nA == MAXA) { if (a < S - 1e-4f) continue; nA--; }   // garde toujours le all-in
    last = a;
    float nc2[2] = {c0, c1}; nc2[p] = a;
    kinds[nA] = a >= S - 1e-4f ? K_ALLIN : facing ? K_RAISE : K_BET; amts[nA] = a;
    kids[nA++] = mk_action(o, nc2[0], nc2[1], raises + 1, st);
  }
  cnt_bytes += nA * sizeof(Node *) + 2.0 * nA * n[p] * sizeof(float);
  if (cnt_bytes > (double)limit_mb * 1048576.0) over = 1;
  if (dry || over) return nd;
  nd->player = (uint8_t)p; nd->nA = (uint8_t)nA; nd->street = (uint8_t)st; nd->c[0] = c0; nd->c[1] = c1;
  nd->kid = zalloc(nA * sizeof(Node *));
  for (int a = 0; a < nA; a++) { nd->kid[a] = kids[a]; nd->kind[a] = kinds[a]; nd->amt[a] = amts[a]; }
  nd->regret = zalloc((size_t)nA * n[p] * sizeof(float));
  nd->ssum = zalloc((size_t)nA * n[p] * sizeof(float));
  return nd;
}

// ---- tables de force par tirage ----
static inline int runout_idx(void) {
  if (nb0 == 5) return 0;
  if (nb0 == 4) return dealt[0];
  return dealt[0] < dealt[1] ? dealt[0] * 52 + dealt[1] : dealt[1] * 52 + dealt[0];
}
static void fill_runout(int idx, const int *bd) {
  int cs[7]; for (int i = 0; i < 5; i++) cs[i] = bd[i];
  for (int p = 0; p < 2; p++) {
    int32_t *st = str_[p] + (size_t)idx * n[p]; uint16_t *od = ord_[p] + (size_t)idx * n[p];
    for (int h = 0; h < n[p]; h++) { cs[5] = hc1[p][h]; cs[6] = hc2[p][h]; st[h] = eval7(cs); od[h] = (uint16_t)h; }
    for (int gap = n[p] / 2; gap > 0; gap /= 2)
      for (int i = gap; i < n[p]; i++) { uint16_t v = od[i]; int j = i; while (j >= gap && st[od[j - gap]] > st[v]) { od[j] = od[j - gap]; j -= gap; } od[j] = v; }
  }
}
static void build_tables(void) {
  int slots = nb0 == 5 ? 1 : nb0 == 4 ? 52 : 2704;
  for (int p = 0; p < 2; p++) { str_[p] = zalloc((size_t)slots * n[p] * sizeof(int32_t)); ord_[p] = zalloc((size_t)slots * n[p] * sizeof(uint16_t)); }
  int bd[5]; uint8_t u[52] = {0};
  for (int i = 0; i < nb0; i++) { bd[i] = board0[i]; u[board0[i]] = 1; }
  if (nb0 == 5) { fill_runout(0, bd); return; }
  if (nb0 == 4) { for (int r = 0; r < 52; r++) if (!u[r]) { bd[4] = r; fill_runout(r, bd); } return; }
  for (int a = 0; a < 52; a++) if (!u[a]) for (int b = a + 1; b < 52; b++) if (!u[b]) { bd[3] = a; bd[4] = b; fill_runout(a * 52 + b, bd); }
}

// ---- valeurs terminales ----
static void terminal(const Node *nd, int p, const float *ro, float *out) {
  int o = 1 - p, np = n[p], no = n[o];
  float card[52]; for (int i = 0; i < 52; i++) card[i] = 0;
  float tot = 0;
  const uint8_t *oa = hc1[o], *ob = hc2[o], *pa = hc1[p], *pb = hc2[p];
  for (int j = 0; j < no; j++) { float r = ro[j]; if (r != 0) { tot += r; card[oa[j]] += r; card[ob[j]] += r; } }
  const int16_t *sm = same[p];
  if (nd->type == T_FOLD) {
    float pay = nd->winner == p ? P + nd->c[o] : -nd->c[p];
    for (int h = 0; h < np; h++) out[h] = pay * (tot - card[pa[h]] - card[pb[h]] + (sm[h] >= 0 ? ro[sm[h]] : 0));
    return;
  }
  int idx = runout_idx();
  const int32_t *sp = str_[p] + (size_t)idx * np, *so = str_[o] + (size_t)idx * no;
  const uint16_t *op = ord_[p] + (size_t)idx * np, *oo = ord_[o] + (size_t)idx * no;
  float win = P + nd->c[o], lose = -nd->c[p], tie = P * 0.5f;
  float cw[52]; for (int i = 0; i < 52; i++) cw[i] = 0;
  float cum = 0; int j = 0;
  for (int i = 0; i < np; i++) {
    int h = op[i]; int32_t s = sp[h];
    while (j < no && so[oo[j]] < s) { int k = oo[j]; float r = ro[k]; if (r != 0) { cum += r; cw[oa[k]] += r; cw[ob[k]] += r; } j++; }
    out[h] = cum - cw[pa[h]] - cw[pb[h]];   // W
  }
  for (int i = 0; i < 52; i++) cw[i] = 0;
  cum = 0; j = no - 1;
  for (int i = np - 1; i >= 0; i--) {
    int h = op[i]; int32_t s = sp[h];
    while (j >= 0 && so[oo[j]] > s) { int k = oo[j]; float r = ro[k]; if (r != 0) { cum += r; cw[oa[k]] += r; cw[ob[k]] += r; } j--; }
    float L = cum - cw[pa[h]] - cw[pb[h]], W = out[h];
    float valid = tot - card[pa[h]] - card[pb[h]] + (sm[h] >= 0 ? ro[sm[h]] : 0);
    out[h] = win * W + lose * L + tie * (valid - W - L);
  }
}

static void strategy(const Node *nd, const float *src, float *sig) {
  int nA = nd->nA, np = n[nd->player];
  float *sum = push(np);
  for (int h = 0; h < np; h++) sum[h] = 0;
  for (int a = 0; a < nA; a++) { const float *r = src + (size_t)a * np; for (int h = 0; h < np; h++) if (r[h] > 0) sum[h] += r[h]; }
  float u = 1.0f / nA;
  for (int a = 0; a < nA; a++) { const float *r = src + (size_t)a * np; float *s = sig + (size_t)a * np; for (int h = 0; h < np; h++) s[h] = sum[h] > 0 ? (r[h] > 0 ? r[h] / sum[h] : 0) : u; }
  scr_top -= np;
}

// mode 0 : itération CFR (mise à jour des regrets de p) ; 1 : valeur avec stratégies moyennes ; 2 : meilleure réponse de p
static void walk(Node *nd, int p, const float *rp, const float *ro, float *out, int mode) {
  int np = n[p], no = n[1 - p];
  if (nd->type >= T_FOLD) { terminal(nd, p, ro, out); return; }
  size_t mark = scr_top;
  if (nd->type == T_CHANCE) {
    float *tmp = push(np), *rp2 = push(np), *ro2 = push(no);
    for (int h = 0; h < np; h++) out[h] = 0;
    int st = nd->street, o = 1 - p;
    for (int c = 0; c < 52; c++) {
      Node *k = nd->kid[c]; if (!k) continue;
      if (rp) { memcpy(rp2, rp, np * sizeof(float)); for (int i = 0; i < nblk[p][c]; i++) rp2[blk[p][c][i]] = 0; }
      memcpy(ro2, ro, no * sizeof(float)); for (int i = 0; i < nblk[o][c]; i++) ro2[blk[o][c][i]] = 0;
      dealt[st] = c;
      walk(k, p, rp ? rp2 : 0, ro2, tmp, mode);
      for (int i = 0; i < nblk[p][c]; i++) tmp[blk[p][c][i]] = 0;
      for (int h = 0; h < np; h++) out[h] += tmp[h];
    }
    float inv = nd->cw;
    for (int h = 0; h < np; h++) out[h] *= inv;
    scr_top = mark; return;
  }
  int nA = nd->nA;
  if (nd->player == p) {
    float *sig = push((size_t)nA * np), *av = push((size_t)nA * np), *rp2 = push(np);
    if (mode != 2) strategy(nd, mode == 0 ? nd->regret : nd->ssum, sig);
    for (int a = 0; a < nA; a++) {
      if (mode == 0) for (int h = 0; h < np; h++) rp2[h] = rp[h] * sig[(size_t)a * np + h];
      walk(nd->kid[a], p, mode == 0 ? rp2 : 0, ro, av + (size_t)a * np, mode);
    }
    if (mode == 2) {
      for (int h = 0; h < np; h++) out[h] = av[h];
      for (int a = 1; a < nA; a++) { const float *v = av + (size_t)a * np; for (int h = 0; h < np; h++) if (v[h] > out[h]) out[h] = v[h]; }
    } else {
      for (int h = 0; h < np; h++) out[h] = 0;
      for (int a = 0; a < nA; a++) { const float *v = av + (size_t)a * np, *s = sig + (size_t)a * np; for (int h = 0; h < np; h++) out[h] += s[h] * v[h]; }
    }
    if (mode == 0) for (int a = 0; a < nA; a++) {
      float *rg = nd->regret + (size_t)a * np, *ss = nd->ssum + (size_t)a * np; const float *v = av + (size_t)a * np, *s = sig + (size_t)a * np;
      for (int h = 0; h < np; h++) { float r = rg[h]; r = r > 0 ? r * disc_pos : r * 0.5f; rg[h] = r + v[h] - out[h]; ss[h] = ss[h] * disc_sum + rp[h] * s[h]; }
    }
    scr_top = mark; return;
  }
  float *sig = push((size_t)nA * no), *ro2 = push(no), *tmp = push(np);
  strategy(nd, mode == 0 ? nd->regret : nd->ssum, sig);
  for (int h = 0; h < np; h++) out[h] = 0;
  for (int a = 0; a < nA; a++) {
    float any = 0;
    for (int h = 0; h < no; h++) { ro2[h] = ro[h] * sig[(size_t)a * no + h]; any += ro2[h]; }
    if (any <= 0 && mode == 0) continue;   // branche jamais atteinte par l'adversaire
    walk(nd->kid[a], p, rp, ro2, tmp, mode);
    for (int h = 0; h < np; h++) out[h] += tmp[h];
  }
  scr_top = mark;
}

// ---- API ----
static float OUT0[MAXH];
static void valid_root(int p, float *out) {
  int o = 1 - p; float card[52] = {0}, tot = 0;
  for (int j = 0; j < n[o]; j++) { tot += w0[o][j]; card[hc1[o][j]] += w0[o][j]; card[hc2[o][j]] += w0[o][j]; }
  for (int h = 0; h < n[p]; h++) out[h] = tot - card[hc1[p][h]] - card[hc2[p][h]] + (same[p][h] >= 0 ? w0[o][same[p][h]] : 0);
}
EXPORT double need_mb(void) { return cnt_bytes / 1048576.0; }
EXPORT double node_count(void) { return cnt_nodes; }
// renvoie 1 si prêt, -1 si l'arbre dépasse la limite mémoire, -2 si une range est vide, -3 si la mémoire manque
EXPORT int setup(void) {
  const float *in = INBUF;
  arena_reset();
  nb0 = (int)in[0]; for (int i = 0; i < 5; i++) board0[i] = (int)in[1 + i];
  P = in[6]; S = in[7]; allin = in[8]; maxr = (int)in[9]; limit_mb = in[10];
  for (int s = 0; s < 3; s++) { const float *b = in + 11 + s * 9; sc[s].nb = (int)b[0]; for (int i = 0; i < 4; i++) sc[s].bet[i] = b[1 + i]; sc[s].nr = (int)b[5]; for (int i = 0; i < 3; i++) sc[s].raise[i] = b[6 + i]; }
  sub_card[0] = (int)in[38]; sub_card[1] = (int)in[39];
  int cnt[2] = {(int)in[40], (int)in[41]}; const float *q = in + 44;
  for (int i = 0; i < 52; i++) used[i] = 0;
  for (int i = 0; i < nb0; i++) used[board0[i]] = 1;
  for (int p = 0; p < 2; p++) {
    n[p] = 0; for (int c = 0; c < 52; c++) nblk[p][c] = 0;
    for (int i = 0; i < cnt[p]; i++, q += 3) {
      int a = (int)q[0], b = (int)q[1]; float w = q[2];
      if (w <= 0 || used[a] || used[b] || a == b) continue;
      int h = n[p]++; hc1[p][h] = (uint8_t)a; hc2[p][h] = (uint8_t)b; w0[p][h] = w;
      blk[p][a][nblk[p][a]++] = (int16_t)h; blk[p][b][nblk[p][b]++] = (int16_t)h;
    }
  }
  if (!n[0] || !n[1]) return -2;
  for (int p = 0; p < 2; p++) for (int h = 0; h < n[p]; h++) {
    same[p][h] = -1; int a = hc1[p][h], b = hc2[p][h];
    for (int j = 0; j < n[1 - p]; j++) { int x = hc1[1 - p][j], y = hc2[1 - p][j]; if ((x == a && y == b) || (x == b && y == a)) { same[p][h] = (int16_t)j; break; } }
  }
  int slots = nb0 == 5 ? 1 : nb0 == 4 ? 52 : 2704;
  double table_bytes = (double)slots * (n[0] + n[1]) * 6.0;
  dry = 1; over = 0; cnt_nodes = 0; cnt_bytes = table_bytes;
  mk_action(0, 0, 0, 0, 0);
  if (over) return -1;
  dry = 0; cnt_nodes = 0; cnt_bytes = table_bytes;
  build_tables();
  root = mk_action(0, 0, 0, 0, 0);
  int mx = n[0] > n[1] ? n[0] : n[1];
  scr_cap = (size_t)mx * (2 * MAXA + 2) * 28; SCR = zalloc(scr_cap * sizeof(float)); scr_top = 0;
#ifndef NATIVE
  if (oom) { oom = 0; return -3; }
#endif
  iter_no = 0;
  valid_root(0, OUT0); Z = 0; for (int h = 0; h < n[0]; h++) Z += (double)w0[0][h] * OUT0[h];
  return Z > 0 ? 1 : -2;
}
EXPORT void iterate(int k) {
  for (int i = 0; i < k; i++) {
    iter_no++;
    float t = (float)iter_no, ta = t * __builtin_sqrtf(t);
    disc_pos = ta / (ta + 1); disc_sum = (t / (t + 1)) * (t / (t + 1));
    walk(root, 0, w0[0], w0[1], OUT0, 0);
    walk(root, 1, w0[1], w0[0], OUT0, 0);
  }
}
EXPORT int iterations(void) { return iter_no; }
// valeur moyenne du joueur p en jetons : best=0 stratégie moyenne, best=1 meilleure réponse
EXPORT double total_value(int p, int best) {
  walk(root, p, 0, w0[1 - p], OUT0, best ? 2 : 1);
  double s = 0; for (int h = 0; h < n[p]; h++) s += (double)w0[p][h] * OUT0[h];
  return s / Z;
}
EXPORT double exploitability(void) { return (total_value(0, 1) + total_value(1, 1) - P) / 2 / P * 100; }
EXPORT int hand_count(int p) { return n[p]; }

// ---- vue d'un noeud atteint par un chemin (indice d'action aux noeuds d'action, carte aux tirages) ----
static int32_t PATHBUF[64];
static float VOUT[32];
static float VREACH[2][MAXH], VSTRAT[MAXA * MAXH], VEV[MAXH], VEVACT[MAXA * MAXH], VWEIGHT[MAXH];
EXPORT int32_t *path_buf(void) { return PATHBUF; }
EXPORT float *view_buf(void) { return VOUT; }
EXPORT float *reach_ptr(int p) { return VREACH[p]; }
EXPORT float *strat_ptr(void) { return VSTRAT; }
EXPORT float *ev_ptr(void) { return VEV; }
EXPORT float *evact_ptr(void) { return VEVACT; }
EXPORT float *weight_ptr(void) { return VWEIGHT; }
// sortie VOUT : 0 type, 1 joueur, 2 nA, 3 pot, 4 c0, 5 c1, 6 gagnant, 7 cartes tirées, 8 mise de départ de la street,
// 9 tapis atteint, 12..17 nature des actions, 18..23 montants. Renvoie le type du noeud, ou -1 si le chemin est invalide.
EXPORT int view(int len) {
  Node *nd = root; float base = 0;
  for (int p = 0; p < 2; p++) for (int h = 0; h < n[p]; h++) VREACH[p][h] = w0[p][h];
  scr_top = 0;
  for (int i = 0; i < len; i++) {
    int x = PATHBUF[i];
    if (nd->type == T_ACTION) {
      if (x < 0 || x >= nd->nA) return -1;
      int p = nd->player, np = n[p];
      strategy(nd, nd->ssum, VSTRAT);
      for (int h = 0; h < np; h++) VREACH[p][h] *= VSTRAT[(size_t)x * np + h];
      nd = nd->kid[x];
    } else if (nd->type == T_CHANCE) {
      if (x < 0 || x >= 52 || !nd->kid[x]) return -1;
      for (int p = 0; p < 2; p++) for (int k = 0; k < nblk[p][x]; k++) VREACH[p][blk[p][x][k]] = 0;
      dealt[nd->street] = x; base = nd->c[0]; nd = nd->kid[x];
    } else return -1;
  }
  for (int i = 0; i < 32; i++) VOUT[i] = 0;
  VOUT[0] = nd->type; VOUT[1] = nd->player; VOUT[2] = nd->nA; VOUT[3] = P + nd->c[0] + nd->c[1];
  VOUT[4] = nd->c[0]; VOUT[5] = nd->c[1]; VOUT[6] = nd->winner; VOUT[7] = nd->street; VOUT[8] = base;
  VOUT[9] = nd->c[0] >= S - 1e-4f ? 1 : 0;
  if (nd->type != T_ACTION) return nd->type;
  int p = nd->player, o = 1 - p, np = n[p], nA = nd->nA;
  for (int a = 0; a < nA; a++) { VOUT[12 + a] = nd->kind[a]; VOUT[18 + a] = nd->amt[a]; }
  strategy(nd, nd->ssum, VSTRAT);
  float card[52]; for (int i = 0; i < 52; i++) card[i] = 0;
  float tot = 0;
  for (int j = 0; j < n[o]; j++) { float r = VREACH[o][j]; tot += r; card[hc1[o][j]] += r; card[hc2[o][j]] += r; }
  for (int h = 0; h < np; h++) VEV[h] = 0;
  for (int a = 0; a < nA; a++) {
    float *v = VEVACT + (size_t)a * np;
    walk(nd->kid[a], p, 0, VREACH[o], v, 1);
    for (int h = 0; h < np; h++) VEV[h] += VSTRAT[(size_t)a * np + h] * v[h];
  }
  for (int h = 0; h < np; h++) {
    float valid = tot - card[hc1[p][h]] - card[hc2[p][h]] + (same[p][h] >= 0 ? VREACH[o][same[p][h]] : 0);
    VWEIGHT[h] = valid * VREACH[p][h];
    if (valid > 1e-9f) { VEV[h] /= valid; for (int a = 0; a < nA; a++) VEVACT[(size_t)a * np + h] /= valid; }
    else { VEV[h] = __builtin_nanf(""); for (int a = 0; a < nA; a++) VEVACT[(size_t)a * np + h] = __builtin_nanf(""); }
  }
  return nd->type;
}

#ifdef NATIVE
static double now(void) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec + ts.tv_nsec * 1e-9; }
int main(int argc, char **argv) {
  if (argc < 3) { fprintf(stderr, "usage: engine spot.txt iterations [pas]\n"); return 1; }
  FILE *f = fopen(argv[1], "r"); if (!f) { perror(argv[1]); return 1; }
  int k = 0; while (k < IN_MAX && fscanf(f, "%f", &INBUF[k]) == 1) k++; fclose(f);
  int iters = atoi(argv[2]), step = argc > 3 ? atoi(argv[3]) : iters;
  double t0 = now(); int rc = setup();
  if (rc < 0) { printf("setup=%d besoin>%.0f Mo (limite %.0f)\n", rc, need_mb(), limit_mb); return 2; }
  printf("mains %d/%d  noeuds %.0f  mémoire %.0f Mo  préparation %.2fs\n", n[0], n[1], node_count(), need_mb(), now() - t0);
  t0 = now();
  for (int done = 0; done < iters;) { int c = step < iters - done ? step : iters - done; iterate(c); done += c; double t = now() - t0; printf("iter %4d  %.2fs (%.0f ms/iter)  expl %.3f %%pot\n", done, t, 1000 * t / done, exploitability()); fflush(stdout); }
  printf("EV OOP %.3f  EV IP %.3f\n", total_value(0, 0), total_value(1, 0));
  return 0;
}
#endif
