importScripts('engine.js');
const ai = new Sekijin.AI();
onmessage = e => {
  const { id, moves, opts } = e.data;
  const g = new Sekijin.Game();
  for (const m of moves) g.play(m);
  postMessage({ id, result: ai.bestMove(g, opts) });
};
