(function () {
  'use strict';
  const S = window.Sekijin;
  const { N, TYPES, ownerOf, typeOf, rc } = S;
  const $ = id => document.getElementById(id);
  const SIDE = ['黒（先手）', '白（後手）'];
  const COLS = ['一', '二', '三', '四', '五', '六', '七'];
  const LEVELS = {
    weak: { timeMs: 300, maxDepth: 2, noise: 150 },
    mid: { timeMs: 800, maxDepth: 30, noise: 20 },
    strong: { timeMs: 2500, maxDepth: 30, noise: 0 },
  };

  let game, selected = -1, targets = [], flipped = false, thinking = false, reqId = 0;

  // AIはWeb Workerで動かす（file:// などで使えなければメインスレッドで実行）
  let worker = null, pending = null;
  try {
    worker = new Worker('ai-worker.js');
    worker.onerror = () => { // 読み込めなかった場合は待機中の思考をローカルでやり直す
      worker = null;
      if (pending) { const p = pending; pending = null; setTimeout(() => p.resolve(localAI.bestMove(game, p.opts)), 30); }
    };
  } catch (e) { worker = null; }
  const localAI = new S.AI();

  function aiThink(opts) {
    const moves = game.history.map(h => ({ from: h.move.from, to: h.move.to }));
    const id = ++reqId;
    return new Promise(resolve => {
      if (worker) {
        pending = { resolve, opts };
        const handler = e => { if (e.data.id === id) { worker.removeEventListener('message', handler); pending = null; resolve(e.data.result); } };
        worker.addEventListener('message', handler);
        worker.postMessage({ id, moves, opts });
      } else {
        setTimeout(() => resolve(localAI.bestMove(game, opts)), 30);
      }
    }).then(r => (id === reqId ? r : null));
  }

  const mode = () => $('mode').value;
  function isHuman(side) {
    const m = mode();
    if (m === 'pvp') return true;
    if (m === 'aiai') return false;
    return m === 'ai1' ? side === 0 : side === 1;
  }

  function sqName(sq) { const [r, c] = rc(sq); return COLS[c] + (N - r); }
  function moveText(h) {
    const t = TYPES[h.pieceType].name;
    let s = `${h.mover === 0 ? '▲' : '△'}${t} ${sqName(h.move.from)}→${sqName(h.move.to)}`;
    if (h.move.cap) s += `（${TYPES[typeOf(h.move.cap)].name}取）`;
    else if (h.move.stack) s += '（積）';
    return s;
  }

  function newGame() {
    reqId++; thinking = false;
    game = new S.Game();
    selected = -1; targets = [];
    if (mode() === 'ai0') flipped = true; else if (mode() === 'ai1') flipped = false;
    render(); maybeAI();
  }

  function doMove(m) {
    const pieceType = typeOf(game.top(m.from));
    game.play(m);
    game.history[game.history.length - 1].pieceType = pieceType;
    selected = -1; targets = [];
    render(); maybeAI();
  }

  async function maybeAI() {
    if (game.winner !== -1 || isHuman(game.side)) return;
    thinking = true; render();
    const opts = LEVELS[$('level').value];
    const t0 = Date.now();
    const r = await aiThink(opts);
    if (!r) return; // 対局が切り替わった
    const wait = mode() === 'aiai' ? 400 : 150;
    await new Promise(res => setTimeout(res, Math.max(0, wait - (Date.now() - t0))));
    thinking = false;
    doMove(r.move);
  }

  function undo() {
    if (!game.history.length) return;
    reqId++; thinking = false;
    // 人間の手番まで戻す
    let moves = game.history.slice(0, -1);
    if (mode() === 'ai0' || mode() === 'ai1') {
      while (moves.length && !isHuman(moves.length % 2)) moves = moves.slice(0, -1);
    }
    const types = moves.map(h => h.pieceType);
    game = new S.Game();
    moves.forEach((h, i) => { game.play(h.move); game.history[i].pieceType = types[i]; });
    selected = -1; targets = [];
    render(); maybeAI();
  }

  function onCell(sq) {
    if (thinking || game.winner !== -1 || !isHuman(game.side)) { showStack(sq); return; }
    const t = targets.find(m => m.to === sq);
    if (selected !== -1 && t) { doMove(t); return; }
    const top = game.top(sq);
    if (top && ownerOf(top) === game.side) {
      selected = sq; targets = game.movesFrom(sq, []);
    } else { selected = -1; targets = []; }
    render(); showStack(sq);
  }

  function showStack(sq) {
    const st = game.board[sq];
    if (!st.length) { $('stackinfo').textContent = `${sqName(sq)}：空きマス`; return; }
    const parts = st.map((p, i) => `${i + 1}段目 ${ownerOf(p) ? '白' : '黒'}の${TYPES[typeOf(p)].name}`).reverse();
    let extra = '';
    if (sq === selected) extra = `　→ 動ける先 ${targets.length}か所`;
    $('stackinfo').textContent = `${sqName(sq)}：${parts.join(' ／ ')}${extra}`;
  }

  function render() {
    const board = $('board');
    board.innerHTML = '';
    const last = game.history.length ? game.history[game.history.length - 1].move : null;
    for (let vr = 0; vr < N; vr++) for (let vc = 0; vc < N; vc++) {
      const r = flipped ? N - 1 - vr : vr, c = flipped ? N - 1 - vc : vc;
      const sq = r * N + c;
      const cell = document.createElement('div');
      cell.className = 'cell';
      if (r === 0) cell.classList.add('camp1'); if (r === N - 1) cell.classList.add('camp0');
      if (last && (last.from === sq || last.to === sq)) cell.classList.add('last');
      if (sq === selected) cell.classList.add('sel');
      const t = targets.find(m => m.to === sq);
      if (t) cell.classList.add(t.cap ? 'tgt-cap' : t.stack ? 'tgt-stack' : 'tgt-move');
      const st = game.board[sq];
      if (st.length) {
        const p = st[st.length - 1];
        const el = document.createElement('div');
        const o = ownerOf(p);
        el.className = `piece o${o} lift${st.length}`;
        if (flipped) el.style.transform = o === 0 ? 'rotate(180deg)' : 'none';
        el.textContent = TYPES[typeOf(p)].name;
        cell.appendChild(el);
        if (st.length > 1) {
          const tier = document.createElement('div'); tier.className = 'tier';
          st.forEach(q => { const i = document.createElement('i'); i.className = 'o' + ownerOf(q); tier.appendChild(i); });
          cell.appendChild(tier);
          const h = document.createElement('div'); h.className = 'hnum'; h.textContent = st.length + '段';
          cell.appendChild(h);
        }
      }
      cell.title = sqName(sq);
      cell.addEventListener('click', () => onCell(sq));
      board.appendChild(cell);
    }
    $('cols').innerHTML = (flipped ? COLS.slice().reverse() : COLS).map(x => `<span>${x}</span>`).join('');

    const st = $('status'), sub = $('sub');
    st.classList.remove('thinking');
    if (game.winner === 2) { st.textContent = '引き分け'; sub.textContent = game.reason; }
    else if (game.winner !== -1) { st.textContent = `${SIDE[game.winner]}の勝ち`; sub.textContent = game.reason; }
    else if (thinking) { st.textContent = `${SIDE[game.side]}：AIが考え中…`; st.classList.add('thinking'); sub.textContent = `${game.ply + 1}手目`; }
    else {
      st.textContent = `${SIDE[game.side]}の番`;
      sub.textContent = `${game.ply + 1}手目` + (isHuman(game.side) ? '　動かす駒を選んでください' : '');
    }
    $('log').innerHTML = game.history.map(h => `<li>${moveText(h)}</li>`).join('');
    $('log').scrollTop = 1e9;
    $('undo').disabled = !game.history.length;
  }

  function pieceTable() {
    const desc = {
      1: '全方向に1マス。登れず、上にも積まれない。取られたら負け',
      2: '前・横・後ろ・斜め前に1マス',
      3: '斜め4方向に1マス',
      4: '前に2マス（まっすぐ突進）',
      5: '左右に2マス、斜め前に1マス',
      6: '前・斜め前に1マス',
    };
    const count = { 1: 1, 2: 2, 3: 2, 4: 2, 5: 2, 6: 5 };
    $('ptable').innerHTML = Object.keys(TYPES).map(k =>
      `<tr><td>${TYPES[k].name}</td><td>${TYPES[k].read}・各${count[k]}枚<br>${desc[k]}</td></tr>`).join('');
  }

  $('newgame').onclick = newGame;
  $('undo').onclick = undo;
  $('flip').onclick = () => { flipped = !flipped; render(); };
  $('mode').onchange = newGame;
  pieceTable();
  newGame();
})();
