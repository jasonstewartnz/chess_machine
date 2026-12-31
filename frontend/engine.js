// Stockfish for the board and the drills. Engine.analyze(fen) gives
// { score, bestMove, pv, line }, with score from White's side, or null if it can't.
//
// On your own computer the app server runs Stockfish. Hosted, each browser runs its own copy,
// searching a fixed number of positions so that a slow computer gives the same answer, only later.
window.Engine = (() => {
  const NODES = 300000;
  const FILE = '/stockfish/stockfish-19-lite-single.js';
  const PATIENCE = 60000;    // ms before a stuck engine is replaced
  let worker = null, queue = Promise.resolve();

  const oneEach = (fen) => { const board = fen.split(' ')[0]; return board.split('K').length === 2 && board.split('k').length === 2; };

  function boot() {
    return new Promise((ready, fail) => {
      const w = new Worker(FILE);
      const timer = setTimeout(() => { w.terminate(); fail(new Error('Stockfish did not start')); }, PATIENCE);
      w.onerror = () => { clearTimeout(timer); w.terminate(); fail(new Error('Stockfish did not load')); };
      w.onmessage = (e) => { if (String(e.data).startsWith('uciok')) { clearTimeout(timer); ready(w); } };
      w.postMessage('uci');
    });
  }

  // Score in an info line for the side to move: centipawns, or +-(10000 - moves to mate).
  function parseScore(words) {
    const i = words.indexOf('score');
    if (i < 0) return null;
    const value = Number(words[i + 2]);
    return words[i + 1] === 'cp' ? value : value > 0 ? 10000 - value : -(10000 + value);
  }

  function search(w, fen) {
    return new Promise((done, fail) => {
      const sign = fen.split(' ')[1] === 'b' ? -1 : 1, found = { score: null, bestMove: null, pv: null };
      const stop = (why) => { clearTimeout(timer); w.terminate(); worker = null; fail(new Error(why)); };
      const timer = setTimeout(() => stop('Stockfish took too long'), PATIENCE);
      w.onerror = () => stop('Stockfish stopped');
      w.onmessage = (e) => {
        const line = String(e.data), words = line.split(' ');
        if (words[0] === 'info' && !line.includes('bound')) {
          const score = parseScore(words);
          if (score === null) return;
          found.score = sign * score;
          if (words.includes('pv')) found.pv = words.slice(words.indexOf('pv') + 1).join(' ').trim();
        } else if (words[0] === 'bestmove') {
          clearTimeout(timer);
          if (words[1] !== '(none)') found.bestMove = words[1];
          done(found);
        }
      };
      w.postMessage('ucinewgame');    // same position, same answer, whatever came before
      w.postMessage(`position fen ${fen}`);
      w.postMessage(`go nodes ${NODES}`);
    });
  }

  async function inBrowser(fen) {
    if (!oneEach(fen)) return null;    // Stockfish crashes without both kings
    worker = worker || await boot();
    const found = await search(worker, fen);
    const res = found.pv ? await fetch(`/san-line?${new URLSearchParams({ fen, line: found.pv.split(' ').slice(0, 20).join(' ') })}`).catch(() => null) : null;
    return { ...found, line: res && res.ok ? (await res.json()).line : '' };
  }

  async function onServer(fen) {
    const res = await fetch('/analyze?fen=' + encodeURIComponent(fen));
    return res.ok ? res.json() : null;
  }

  // One search at a time, in the order asked.
  function analyze(fen) {
    if (!(window.CHESS && window.CHESS.hosted)) return onServer(fen).catch(() => null);
    const turn = queue.then(() => inBrowser(fen)).catch((e) => { console.error(e); return null; });
    queue = turn;
    return turn;
  }

  return { analyze };
})();
