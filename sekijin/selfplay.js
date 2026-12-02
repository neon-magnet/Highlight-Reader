// AI同士の対局で先手・後手のバランスを測る: node selfplay.js [局数] [思考ms]
const S = require('./engine.js');
const games = +process.argv[2] || 20, ms = +process.argv[3] || 150;
const res = { 0: 0, 1: 0, 2: 0 }, reasons = {}; let plies = 0;
for (let i = 0; i < games; i++) {
  const g = new S.Game(); const ai = new S.AI();
  while (g.winner === -1) {
    const r = ai.bestMove(g, { timeMs: ms, noise: g.ply < 8 ? 60 : 15 });
    g.play(r.move);
  }
  res[g.winner]++; reasons[g.reason] = (reasons[g.reason] || 0) + 1; plies += g.ply;
  process.stdout.write(`#${i + 1} ${['先手', '後手', '引分'][g.winner]} ${g.ply}手 ${g.reason}\n`);
}
console.log(`先手勝 ${res[0]} / 後手勝 ${res[1]} / 引分 ${res[2]}  平均 ${(plies / games).toFixed(1)}手`, reasons);
