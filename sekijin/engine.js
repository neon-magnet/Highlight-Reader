/* 積陣 (Sekijin) — ルールエンジンとAI
 * ブラウザ（window.Sekijin）と Node（module.exports）の両方で動く。
 *
 * 駒の表現: 整数 owner*8 + type   (type 1..6, owner 0=先手/黒, 1=後手/白)
 * 盤: 49マスそれぞれが「下→上」の配列（最大3段）
 */
(function (root) {
  'use strict';

  const N = 7;
  const SQ = N * N;
  const MAX_H = 3;
  const PLY_LIMIT = 300; // この手数に達したら引き分け

  // type 定義
  const KANAME = 1, EI = 2, SEKI = 3, SOU = 4, TSUBASA = 5, HEI = 6;

  // 方向は「前 = dy:-1」で書く（後手は反転）。r = 基本距離
  const TYPES = {
    [KANAME]:  { name: '要', read: 'かなめ', value: 0, noBonus: true,
      dirs: [[0,-1,1],[1,-1,1],[1,0,1],[1,1,1],[0,1,1],[-1,1,1],[-1,0,1],[-1,-1,1]] },
    [EI]:      { name: '衛', read: 'えい', value: 500,
      dirs: [[0,-1,1],[1,0,1],[0,1,1],[-1,0,1],[1,-1,1],[-1,-1,1]] },
    [SEKI]:    { name: '斥', read: 'せき', value: 420,
      dirs: [[1,-1,1],[1,1,1],[-1,1,1],[-1,-1,1]] },
    [SOU]:     { name: '槍', read: 'そう', value: 450,
      dirs: [[0,-1,2]] },
    [TSUBASA]: { name: '翼', read: 'よく', value: 480,
      dirs: [[1,0,2],[-1,0,2],[1,-1,1],[-1,-1,1]] },
    [HEI]:     { name: '兵', read: 'へい', value: 160,
      dirs: [[0,-1,1],[1,-1,1],[-1,-1,1]] },
  };

  const pc = (owner, type) => owner * 8 + type;
  const ownerOf = p => p >> 3;
  const typeOf = p => p & 7;
  const rc = sq => [Math.floor(sq / N), sq % N];
  const idx = (r, c) => r * N + c;

  // ---------- Zobrist ----------
  let seed = 0x9e3779b9;
  function rnd32() { // xorshift
    seed ^= seed << 13; seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5; seed >>>= 0;
    return seed >>> 0;
  }
  const Z1 = [], Z2 = [];
  for (let i = 0; i < SQ * MAX_H * 16; i++) { Z1.push(rnd32()); Z2.push(rnd32()); }
  const ZSIDE1 = rnd32(), ZSIDE2 = rnd32();
  const zi = (sq, lvl, p) => (sq * MAX_H + lvl) * 16 + p;

  // ---------- 局面 ----------
  function initialBoard() {
    const b = Array.from({ length: SQ }, () => []);
    const back = [SOU, SEKI, EI, KANAME, EI, SEKI, SOU];
    const front = [TSUBASA, HEI, HEI, HEI, HEI, HEI, TSUBASA];
    for (let c = 0; c < N; c++) {
      b[idx(6, c)].push(pc(0, back[c]));
      b[idx(5, c)].push(pc(0, front[c]));
      b[idx(0, c)].push(pc(1, back[N - 1 - c]));
      b[idx(1, c)].push(pc(1, front[N - 1 - c]));
    }
    return b;
  }

  class Game {
    constructor() {
      this.board = initialBoard();
      this.side = 0;
      this.ply = 0;
      this.winner = -1;      // -1 未決着, 0/1 勝者, 2 引き分け
      this.reason = '';
      this.history = [];     // {move, winner, reason}
      this.posCount = new Map();
      this.h1 = 0; this.h2 = 0;
      this.rehash();
      this.posCount.set(this.key(), 1);
    }
    clone() {
      const g = Object.create(Game.prototype);
      g.board = this.board.map(s => s.slice());
      g.side = this.side; g.ply = this.ply; g.winner = this.winner; g.reason = this.reason;
      g.history = this.history.slice();
      g.posCount = new Map(this.posCount);
      g.h1 = this.h1; g.h2 = this.h2;
      return g;
    }
    rehash() {
      let a = 0, b = 0;
      for (let s = 0; s < SQ; s++) {
        const st = this.board[s];
        for (let l = 0; l < st.length; l++) { a ^= Z1[zi(s, l, st[l])]; b ^= Z2[zi(s, l, st[l])]; }
      }
      if (this.side) { a ^= ZSIDE1; b ^= ZSIDE2; }
      this.h1 = a >>> 0; this.h2 = b >>> 0;
    }
    key() { return this.h1 + ':' + this.h2; }

    top(sq) { const s = this.board[sq]; return s.length ? s[s.length - 1] : 0; }

    // 指定マスの駒の合法手（mover = side）
    movesFrom(sq, out) {
      const st = this.board[sq];
      if (!st.length) return out;
      const p = st[st.length - 1];
      const own = ownerOf(p), t = typeOf(p);
      const def = TYPES[t];
      const bonus = def.noBonus ? 0 : st.length - 1;
      const fwd = own === 0 ? 1 : -1;
      const [r0, c0] = rc(sq);
      for (const [dx, dy, r] of def.dirs) {
        const R = r + bonus;
        const ddx = dx * fwd, ddy = dy * fwd;
        let rr = r0, cc = c0;
        for (let k = 0; k < R; k++) {
          rr += ddy; cc += ddx;
          if (rr < 0 || rr >= N || cc < 0 || cc >= N) break;
          const to = idx(rr, cc);
          const ts = this.board[to];
          if (!ts.length) { out.push({ from: sq, to, cap: 0, stack: false }); continue; }
          const tp = ts[ts.length - 1];
          if (ownerOf(tp) === own) {
            // 味方への積み: 3段未満・要は登れない・要の上には積めない
            if (ts.length < MAX_H && t !== KANAME && typeOf(tp) !== KANAME)
              out.push({ from: sq, to, cap: 0, stack: true });
          } else {
            out.push({ from: sq, to, cap: tp, stack: false });
          }
          break; // 駒は飛び越えられない
        }
      }
      return out;
    }

    legalMoves() {
      const out = [];
      if (this.winner !== -1) return out;
      for (let s = 0; s < SQ; s++) {
        const st = this.board[s];
        if (st.length && ownerOf(st[st.length - 1]) === this.side) this.movesFrom(s, out);
      }
      return out;
    }

    // 探索用の高速 make/unmake（勝敗判定は戻り値: 勝者 or -1）
    makeFast(m) {
      const fs = this.board[m.from], ts = this.board[m.to];
      const p = fs.pop();
      this.h1 ^= Z1[zi(m.from, fs.length, p)]; this.h2 ^= Z2[zi(m.from, fs.length, p)];
      if (m.cap) {
        const c = ts.pop();
        this.h1 ^= Z1[zi(m.to, ts.length, c)]; this.h2 ^= Z2[zi(m.to, ts.length, c)];
      }
      this.h1 ^= Z1[zi(m.to, ts.length, p)]; this.h2 ^= Z2[zi(m.to, ts.length, p)];
      ts.push(p);
      this.h1 ^= ZSIDE1; this.h2 ^= ZSIDE2;
      this.h1 >>>= 0; this.h2 >>>= 0;
      const mover = this.side;
      this.side ^= 1;
      if (m.cap && typeOf(m.cap) === KANAME) return mover;
      if (isTowerWin(ts, m.to, mover)) return mover;
      return -1;
    }
    unmakeFast(m) {
      this.side ^= 1;
      const fs = this.board[m.from], ts = this.board[m.to];
      const p = ts.pop();
      this.h1 ^= Z1[zi(m.to, ts.length, p)]; this.h2 ^= Z2[zi(m.to, ts.length, p)];
      if (m.cap) {
        this.h1 ^= Z1[zi(m.to, ts.length, m.cap)]; this.h2 ^= Z2[zi(m.to, ts.length, m.cap)];
        ts.push(m.cap);
      }
      this.h1 ^= Z1[zi(m.from, fs.length, p)]; this.h2 ^= Z2[zi(m.from, fs.length, p)];
      fs.push(p);
      this.h1 ^= ZSIDE1; this.h2 ^= ZSIDE2;
      this.h1 >>>= 0; this.h2 >>>= 0;
    }

    // 対局用: 合法性チェック付きで手を指し、終局判定まで行う
    play(m) {
      if (this.winner !== -1) throw new Error('対局は終了しています');
      const legal = this.legalMoves().find(x => x.from === m.from && x.to === m.to);
      if (!legal) throw new Error('不正な手です');
      const mover = this.side;
      const w = this.makeFast(legal);
      this.ply++;
      let winner = -1, reason = '';
      if (w !== -1) {
        winner = w;
        reason = legal.cap && typeOf(legal.cap) === KANAME ? '要を討ち取った' : '敵陣最奥に三段の塔を築いた';
      } else {
        const k = this.key();
        const n = (this.posCount.get(k) || 0) + 1;
        this.posCount.set(k, n);
        if (n >= 3) { winner = 2; reason = '同一局面3回（千日手）'; }
        else if (this.legalMoves().length === 0) { winner = mover; reason = '相手に指せる手がない'; }
        else if (this.ply >= PLY_LIMIT) { winner = 2; reason = PLY_LIMIT + '手に到達'; }
      }
      this.winner = winner; this.reason = reason;
      this.history.push({ move: legal, mover, winner, reason });
      return legal;
    }
  }

  function isTowerWin(ts, to, mover) {
    if (ts.length !== MAX_H) return false;
    const row = Math.floor(to / N);
    if (row !== (mover === 0 ? 0 : N - 1)) return false;
    for (let i = 0; i < ts.length; i++) if (ownerOf(ts[i]) !== mover) return false;
    return true;
  }

  // ---------- 評価関数（手番側から見た値） ----------
  function evaluate(g) {
    let score = 0;
    const B = g.board;
    for (let s = 0; s < SQ; s++) {
      const st = B[s];
      const h = st.length;
      if (!h) continue;
      const row = Math.floor(s / N), col = s % N;
      const topOwner = ownerOf(st[h - 1]);
      for (let l = 0; l < h; l++) {
        const p = st[l], o = ownerOf(p), t = typeOf(p);
        let v = TYPES[t].value;
        if (l < h - 1 && topOwner !== o) v = v * 0.6; // 敵に封じられている駒
        if (l === h - 1) {
          if (t !== KANAME) v += 35 * (h - 1);          // 高さボーナス
          const adv = o === 0 ? (N - 1 - row) : row;   // 前進度
          if (t === HEI) v += 12 * adv;
          v += 6 * (3 - Math.abs(3 - col));             // 中央
        }
        score += o === 0 ? v : -v;
      }
      // 塔の進捗: 敵陣最奥列に自分だけの2段塔
      if (h === 2 && ownerOf(st[0]) === topOwner && ownerOf(st[1]) === topOwner) {
        if ((topOwner === 0 && row === 0) || (topOwner === 1 && row === N - 1))
          score += topOwner === 0 ? 120 : -120;
      }
    }
    // 要の周囲の守り
    for (let s = 0; s < SQ; s++) {
      const st = B[s]; if (!st.length) continue;
      const p = st[st.length - 1];
      if (typeOf(p) !== KANAME) continue;
      const o = ownerOf(p); const [r, c] = rc(s);
      let guard = 0;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || rr >= N || cc < 0 || cc >= N) continue;
        const t2 = B[idx(rr, cc)];
        if (t2.length && ownerOf(t2[t2.length - 1]) === o) guard++;
      }
      score += (o === 0 ? 1 : -1) * 18 * Math.min(guard, 4);
    }
    return g.side === 0 ? score : -score;
  }

  // ---------- 探索 ----------
  const WIN = 100000;
  class AI {
    constructor() { this.tt = new Map(); this.killers = []; }

    order(g, moves, ttMove, ply) {
      const k = this.killers[ply];
      for (const m of moves) {
        let s = 0;
        if (ttMove && m.from === ttMove.from && m.to === ttMove.to) s = 1e7;
        else if (m.cap) s = 1e6 + (typeOf(m.cap) === KANAME ? 1e5 : TYPES[typeOf(m.cap)].value) * 10
          - TYPES[typeOf(g.top(m.from))].value;
        else if (k && k.some(x => x.from === m.from && x.to === m.to)) s = 5e5;
        else if (m.stack) s = 1000;
        m._s = s;
      }
      moves.sort((a, b) => b._s - a._s);
      return moves;
    }

    quiesce(g, alpha, beta, ply) {
      this.nodes++;
      const stand = evaluate(g);
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      if (ply > 40) return stand;
      const moves = this.order(g, g.legalMoves().filter(m => m.cap), null, ply);
      for (const m of moves) {
        const w = g.makeFast(m);
        const sc = w !== -1 ? WIN - ply : -this.quiesce(g, -beta, -alpha, ply + 1);
        g.unmakeFast(m);
        if (sc >= beta) return sc;
        if (sc > alpha) alpha = sc;
      }
      return alpha;
    }

    search(g, depth, alpha, beta, ply) {
      if (this.stop) return 0;
      if ((++this.nodes & 1023) === 0 && Date.now() > this.deadline) { this.stop = true; return 0; }
      if (depth <= 0) return this.quiesce(g, alpha, beta, ply);

      const key = g.h1;
      const ent = this.tt.get(key);
      let ttMove = null;
      if (ent && ent.h2 === g.h2) {
        ttMove = ent.move;
        if (ent.depth >= depth && ply > 0) {
          if (ent.flag === 0) return ent.score;
          if (ent.flag === 1 && ent.score >= beta) return ent.score;
          if (ent.flag === 2 && ent.score <= alpha) return ent.score;
        }
      }
      const moves = g.legalMoves();
      if (!moves.length) return -(WIN - ply); // 指す手がない = 負け
      this.order(g, moves, ttMove, ply);
      const a0 = alpha;
      let best = -Infinity, bestMove = moves[0];
      for (const m of moves) {
        const w = g.makeFast(m);
        let sc;
        if (w !== -1) sc = WIN - ply - 1;
        else sc = -this.search(g, depth - 1, -beta, -alpha, ply + 1);
        g.unmakeFast(m);
        if (this.stop) return 0;
        if (sc > best) { best = sc; bestMove = m; }
        if (sc > alpha) alpha = sc;
        if (alpha >= beta) {
          if (!m.cap) {
            const k = this.killers[ply] || (this.killers[ply] = []);
            k.unshift({ from: m.from, to: m.to }); if (k.length > 2) k.pop();
          }
          break;
        }
      }
      const flag = best <= a0 ? 2 : best >= beta ? 1 : 0;
      if (this.tt.size > 400000) this.tt.clear();
      this.tt.set(key, { h2: g.h2, depth, score: best, flag, move: { from: bestMove.from, to: bestMove.to } });
      return best;
    }

    // opts: {timeMs, maxDepth, noise}  noise: 0なら最善手、>0 で同点付近からランダム
    bestMove(game, opts = {}) {
      const g = game.clone();
      const timeMs = opts.timeMs ?? 1000, maxDepth = opts.maxDepth ?? 30, noise = opts.noise ?? 0;
      this.deadline = Date.now() + timeMs;
      this.stop = false; this.nodes = 0; this.killers = [];
      const root = g.legalMoves();
      if (!root.length) return null;
      let best = root[0], bestScore = 0, depthDone = 0, scored = root.map(m => ({ m, s: 0 }));
      for (let d = 1; d <= maxDepth; d++) {
        const cur = [];
        let alpha = -Infinity;
        this.order(g, root, best, 0);
        for (const m of root) {
          const w = g.makeFast(m);
          let sc;
          if (w !== -1) sc = WIN;
          else if (noise > 0) sc = -this.search(g, d - 1, -Infinity, Infinity, 1); // 全手の正確値
          else sc = -this.search(g, d - 1, -Infinity, -alpha, 1);
          g.unmakeFast(m);
          if (this.stop) break;
          cur.push({ m, s: sc });
          if (sc > alpha) alpha = sc;
        }
        if (this.stop && d > 1) break;
        cur.sort((a, b) => b.s - a.s);
        if (cur.length) { scored = cur; best = cur[0].m; bestScore = cur[0].s; depthDone = d; }
        if (bestScore >= WIN - 100) break;
        if (this.stop) break;
      }
      let pick = best;
      if (noise > 0 && bestScore < WIN - 100) {
        const cand = scored.filter(x => x.s >= bestScore - noise && x.s > -(WIN - 100));
        if (cand.length) pick = cand[Math.floor(Math.random() * cand.length)].m;
      }
      return { move: { from: pick.from, to: pick.to }, score: bestScore, depth: depthDone, nodes: this.nodes };
    }
  }

  const api = { N, SQ, MAX_H, PLY_LIMIT, TYPES, KANAME, EI, SEKI, SOU, TSUBASA, HEI,
    Game, AI, evaluate, ownerOf, typeOf, rc, idx, pc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sekijin = api;
})(typeof self !== 'undefined' ? self : this);
