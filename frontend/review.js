// Review dashboard over the data written by scripts/analyze_games.py.
(() => {
const $ = (id) => document.getElementById(id);
const DATA = window.REVIEW_DATA;
if (!DATA) {
  $('view').innerHTML = window.CHESS && window.CHESS.hosted
    ? '<p>This page fills in once your games are here.</p><p class="acts"><a class="glass-btn primary" href="/import">Import your chess.com games</a> <a class="glass-btn" href="/help">How it works</a></p>'
    : '<p>No analysis data yet. Run <code>python3 scripts/analyze_games.py</code>, then reload.</p>';
  $('filters').hidden = true;
  $('board-panel').hidden = true;
  return;
}

const WIKI = 'https://upload.wikimedia.org/wikipedia/commons/';
const PIECES = {
  K: '4/42/Chess_klt45.svg', Q: '1/15/Chess_qlt45.svg', R: '7/72/Chess_rlt45.svg',
  B: 'b/b1/Chess_blt45.svg', N: '7/70/Chess_nlt45.svg', P: '4/45/Chess_plt45.svg',
  k: 'f/f0/Chess_kdt45.svg', q: '4/47/Chess_qdt45.svg', r: 'f/ff/Chess_rdt45.svg',
  b: '9/98/Chess_bdt45.svg', n: 'e/ef/Chess_ndt45.svg', p: 'c/c7/Chess_pdt45.svg',
};
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const START = 'rnbqkbnrpppppppp' + '.'.repeat(32) + 'PPPPPPPPRNBQKBNR';
const RED = '#ef4444', GREEN = '#22c55e', AMBER = '#f59e0b';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const winProb = (cp) => 100 / (1 + Math.exp(-0.00368208 * Math.max(-2000, Math.min(2000, cp))));
const pct = (x) => `${Math.round(x)}%`;
const signed = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1);
const { gameId } = Bookmarks;
const date = (t) => new Date(t * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

// ---------- board ----------
// A board is an array of 64 chars, a8 first. FEN letters, '.' for empty.
const sq = (s) => (8 - +s[1]) * 8 + s.charCodeAt(0) - 97;
const isWhite = (p) => p !== '.' && p === p.toUpperCase();

function play(board, uci) {
  const b = board.slice(), from = sq(uci), to = sq(uci.slice(2));
  const p = b[from], kind = p.toLowerCase();
  if (kind === 'p' && from % 8 !== to % 8 && b[to] === '.') b[to + (isWhite(p) ? 8 : -8)] = '.';   // en passant
  if (kind === 'k' && Math.abs(from - to) === 2) {
    const [rf, rt] = to > from ? [to + 1, to - 1] : [to - 2, to + 1];
    b[rt] = b[rf]; b[rf] = '.';
  }
  b[to] = uci[4] ? (isWhite(p) ? uci[4].toUpperCase() : uci[4]) : p;
  b[from] = '.';
  return b;
}

function boardAt(ucis, n) {
  let b = START.split('');
  for (let i = 0; i < n; i++) b = play(b, ucis[i]);
  return b;
}

const STEPS = {
  n: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]],
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
};
STEPS.q = STEPS.k = [...STEPS.b, ...STEPS.r];

function attacks(b, from) {
  const p = b[from], kind = p.toLowerCase(), x = from % 8, y = from >> 3, out = [];
  const steps = kind === 'p' ? [[1, isWhite(p) ? -1 : 1], [-1, isWhite(p) ? -1 : 1]] : STEPS[kind];
  for (const [dx, dy] of steps) {
    let cx = x + dx, cy = y + dy;
    while (cx >= 0 && cx < 8 && cy >= 0 && cy < 8) {
      out.push(cy * 8 + cx);
      if (b[cy * 8 + cx] !== '.' || 'pnk'.includes(kind)) break;
      cx += dx; cy += dy;
    }
  }
  return out;
}

// UCI to SAN for a single engine move.
function san(board, uci) {
  const from = sq(uci), to = sq(uci.slice(2)), p = board[from], kind = p.toUpperCase(), dest = uci.slice(2, 4);
  if (kind === 'K' && Math.abs(from - to) === 2) return to > from ? 'O-O' : 'O-O-O';
  const takes = board[to] !== '.' || (kind === 'P' && from % 8 !== to % 8) ? 'x' : '';
  if (kind === 'P') return (takes ? uci[0] + 'x' : '') + dest + (uci[4] ? '=' + uci[4].toUpperCase() : '');
  const rivals = board.flatMap((q, i) => (q === p && i !== from && attacks(board, i).includes(to) ? [i] : []));
  const which = !rivals.length ? '' : rivals.every((i) => i % 8 !== from % 8) ? uci[0] : rivals.every((i) => i >> 3 !== from >> 3) ? uci[1] : uci.slice(0, 2);
  return kind + which + takes + dest;
}

// Pieces attacked while undefended, or attacked by something cheaper.
function loose(b) {
  const by = Array.from({ length: 64 }, () => []);
  b.forEach((p, i) => { if (p !== '.') attacks(b, i).forEach((t) => by[t].push(p)); });
  return b.map((p, i) => {
    if (p === '.' || p.toLowerCase() === 'k') return -1;
    const foes = by[i].filter((q) => isWhite(q) !== isWhite(p)), friends = by[i].length - foes.length;
    const cheapest = Math.min(...foes.map((q) => VAL[q.toLowerCase()]));
    return foes.length && (!friends || cheapest < VAL[p.toLowerCase()]) ? i : -1;
  }).filter((i) => i >= 0);
}

function drawBoard(board, { flip, arrows = [], rings = [], last, sel = -1, dots = [] }) {
  const at = (i) => { const x = i % 8, y = i >> 3; return flip ? [7 - x, 7 - y] : [x, y]; };
  let s = '<svg viewBox="0 0 80 80" role="img" aria-label="Chess position">';
  for (let i = 0; i < 64; i++) {
    const [x, y] = at(i), light = ((i % 8) + (i >> 3)) % 2 === 0;
    s += `<rect x="${x * 10}" y="${y * 10}" width="10" height="10" fill="${light ? '#e2e8f0' : '#64748b'}"/>`;
    if (last && (i === sq(last) || i === sq(last.slice(2)))) s += `<rect x="${x * 10}" y="${y * 10}" width="10" height="10" fill="#3b82f6" opacity=".35"/>`;
    const ink = light ? '#475569' : '#e2e8f0';
    if (y === 7) s += `<text x="${x * 10 + 9.6}" y="79.4" font-size="2" text-anchor="end" fill="${ink}">${'abcdefgh'[i % 8]}</text>`;
    if (x === 0) s += `<text x=".4" y="${y * 10 + 2.2}" font-size="2" fill="${ink}">${8 - (i >> 3)}</text>`;
  }
  if (sel >= 0) { const [x, y] = at(sel); s += `<rect x="${x * 10}" y="${y * 10}" width="10" height="10" fill="${GREEN}" opacity=".45"/>`; }
  for (const i of rings) { const [x, y] = at(i); s += `<circle cx="${x * 10 + 5}" cy="${y * 10 + 5}" r="4.5" fill="none" stroke="${AMBER}" stroke-width=".8"/>`; }
  board.forEach((p, i) => { if (p !== '.') { const [x, y] = at(i); s += `<image data-sq="${i}" href="${WIKI + PIECES[p]}" x="${x * 10 + 0.8}" y="${y * 10 + 0.8}" width="8.4" height="8.4"/>`; } });
  for (const i of dots) { const [x, y] = at(i); s += `<circle cx="${x * 10 + 5}" cy="${y * 10 + 5}" r="1.5" fill="${GREEN}" opacity=".8"/>`; }
  for (const [uci, color] of arrows) {
    const [ax, ay] = at(sq(uci)).map((v) => v * 10 + 5), [bx, by] = at(sq(uci.slice(2))).map((v) => v * 10 + 5);
    const len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len;
    const hx = bx - ux * 3.5, hy = by - uy * 3.5;
    s += `<g opacity=".8" fill="${color}" stroke="${color}"><line x1="${ax}" y1="${ay}" x2="${hx}" y2="${hy}" stroke-width="1.5"/>`
      + `<polygon stroke="none" points="${bx},${by} ${hx - uy * 2},${hy + ux * 2} ${hx + uy * 2},${hy - ux * 2}"/></g>`;
  }
  $('rboard').innerHTML = s + '</svg>';
}

// ---------- data ----------
const ids = new Map();
const GAMES = DATA.games.slice().sort((a, b) => b.t - a.t);
for (const g of GAMES) {
  g.ucis = g.u.split(' '); g.sans = g.s.split(' '); g.bests = g.best.split(' ');
  g.exp = 1 / (1 + 10 ** ((g.or - g.r) / 400));
  g.blundered = g.m.some((m) => m.kind === 'allowed');
  // For each of my opening moves: position id and win probability given up.
  g.mine = [];
  let b = START.split('');
  const sign = g.c === 'w' ? 1 : -1;
  for (let i = 0; i < g.ucis.length && i + 1 < g.ev.length; i++) {
    if ((i % 2 === 0) === (g.c === 'w')) {
      const k = b.join('') + g.c;
      if (!ids.has(k)) ids.set(k, ids.size);
      const known = g.ev[i] != null && g.ev[i + 1] != null;
      const drop = known && g.bests[i] !== g.ucis[i] ? winProb(sign * g.ev[i]) - winProb(sign * g.ev[i + 1]) : 0;
      g.mine.push({ i, pos: ids.get(k), drop });
    }
    b = play(b, g.ucis[i]);
  }
}

function stats(gs) {
  const n = gs.length;
  if (!n) return null;
  const mean = (f) => gs.reduce((a, g) => a + f(g), 0) / n;
  const diff = mean((g) => g.res - g.exp);
  const sd = Math.sqrt(gs.reduce((a, g) => a + (g.res - g.exp - diff) ** 2, 0) / Math.max(1, n - 1));
  return { n, score: 100 * mean((g) => g.res), diff: 100 * diff, err: 200 * sd / Math.sqrt(n),
    loss: 100 * mean((g) => (g.loss ? 1 : 0)), bl: 100 * mean((g) => (g.blundered ? 1 : 0)) };
}

const fams = {};
GAMES.forEach((g) => { fams[g.fam] = (fams[g.fam] || 0) + 1; });
$('f-fam').innerHTML = '<option value="">All openings</option>' + Object.entries(fams).sort((a, b) => b[1] - a[1])
  .map(([f, n]) => `<option value="${esc(f)}">${esc(f)} (${n})</option>`).join('');

const state = { find: '', bookmarks: null, tab: 'openings', sort: 'n', dir: -1, by: 'fam', path: [], theme: '', shown: 60, move: 10 };
let games = GAMES;

function currentFilters() {
  const period = $('f-period').value;
  let from = 0, to = Infinity;
  if (period === 'custom') {
    if ($('f-from').value) from = new Date($('f-from').value + 'T00:00').getTime() / 1000;
    if ($('f-to').value) to = new Date($('f-to').value + 'T23:59:59').getTime() / 1000;
  } else if (period) from = Date.now() / 1000 - period * 86400;
  return { color: $('f-color').value, tc: $('f-tc').value, fam: $('f-fam').value, from, to };
}

const select = ({ color, tc, fam, from, to }) => GAMES.filter((g) => (!color || g.c === color) && (!tc || g.tc === tc) && (!fam || g.fam === fam) && g.t >= from && g.t <= to);

function applyFilters() {
  $('custom-dates').hidden = $('f-period').value !== 'custom';
  games = select(currentFilters());
  state.shown = 60;
  render();
}

// ---------- views ----------
const cls = (s) => (s.diff > s.err ? 'good' : s.diff < -s.err ? 'bad' : '');

function tiles() {
  const s = stats(games), all = stats(GAMES);
  if (!s) { $('tiles').innerHTML = ''; return; }
  const cmp = (v, a) => (games.length === GAMES.length ? '' : ` (${pct(a)} overall)`);
  $('tiles').innerHTML = [
    [s.n.toLocaleString(), 'games'],
    [pct(s.score), 'score' + cmp(s.score, all.score)],
    [`<span class="${cls(s)}" style="font-size:inherit">${signed(s.diff)}</span>`, `points vs Elo expectation, ±${s.err.toFixed(1)}`],
    [pct(s.loss), `down 2+ points of material by move ${DATA.moves}` + cmp(s.loss, all.loss)],
    [pct(s.bl), 'had an opening blunder' + cmp(s.bl, all.bl)],
  ].map(([v, l]) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`).join('');
}

function groupBy(gs, f) {
  const m = new Map();
  gs.forEach((g) => { const k = f(g); if (!m.has(k)) m.set(k, []); m.get(k).push(g); });
  return m;
}

const COLS = [['n', 'Games'], ['score', 'Score'], ['diff', 'vs Elo'], ['loss', 'Lost material'], ['bl', 'Blundered']];

function openingsView() {
  let html = `<p>How you do in each opening you play. Click a row to see its variations and filter every page to it. <a href="/help#numbers">What the numbers mean</a></p>
    <p class="muted">"vs Elo" is score minus what the ratings predict. It is colored only when the gap is larger than chance (95%).</p>
    <div class="chips"><button class="chip ${state.by === 'fam' ? 'on' : ''}" data-by="fam">Families</button><button class="chip ${state.by === 'name' ? 'on' : ''}" data-by="name">Variations</button></div>`;
  for (const [c, label] of [['w', 'As White'], ['b', 'As Black']]) {
    const gs = games.filter((g) => g.c === c);
    if (!gs.length) continue;
    const min = gs.length > 300 ? 10 : gs.length > 60 ? 3 : 1;
    const rows = [...groupBy(gs, (g) => g[state.by])].map(([name, x]) => ({ name, fam: x[0].fam, ...stats(x) })).filter((r) => r.n >= min)
      .sort((a, b) => state.dir * (a[state.sort] - b[state.sort]) || b.n - a.n);
    html += `<h2>${label}</h2><div class="scroll"><table><tr><th>Opening</th>${COLS.map(([k, l]) => `<th data-sort="${k}" class="${state.sort === k ? 'on' : ''}">${l}${state.sort === k ? (state.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr>`
      + rows.map((r) => `<tr class="click" tabindex="0" data-fam="${esc(r.fam)}" data-c="${c}"><td>${esc(r.name)}</td><td>${r.n}</td><td>${pct(r.score)}</td><td class="${cls(r)}">${signed(r.diff)} <span class="muted">±${r.err.toFixed(0)}</span></td><td>${pct(r.loss)}</td><td>${pct(r.bl)}</td></tr>`).join('')
      + `</table></div>${min > 1 ? `<p class="muted">Openings with fewer than ${min} games are hidden.</p>` : ''}`;
  }
  return html;
}

const LINES = [["Queen's Gambit", 'w', 'd4 d5 c4'], ["King's Gambit", 'w', 'e4 e5 f4'], ['vs Caro-Kann', 'w', 'e4 c6'], ['vs Englund', 'w', 'd4 e5'],
  ['London', 'w', 'd4 d5 Bf4'], ['London vs ...Nf6', 'w', 'd4 Nf6 Bf4'], ['vs 1.d4 c5', 'w', 'd4 c5'],
  ['Scandinavian', 'b', 'e4 d5 exd5 Qxd5'], ['Italian', 'b', 'e4 e5 Nf3 Nc6 Bc4'], ['Italian with ...Be7', 'b', 'e4 e5 Nf3 Nc6 Bc4 Be7'], ['vs 1.d4', 'b', 'd4 d5'], ['vs London', 'b', 'd4 d5 Bf4']];
const HOSTED = !!(window.CHESS && window.CHESS.hosted);

// The lines to drill. Each needs games behind it, and on a shared copy people play other openings,
// so there the ones each player meets most are added.
const PRESETS = LINES.filter(([, c, path]) => GAMES.filter((g) => g.c === c && g.s.startsWith(path + ' ')).length >= (HOSTED ? 20 : 1));
if (HOSTED) {
  for (const [, gs] of [...groupBy(GAMES, (g) => g.fam + g.c)].sort((a, b) => b[1].length - a[1].length)) {
    if (PRESETS.length >= 14 || gs.length < 3) break;
    const { c, fam } = gs[0], path = usualMoves(gs).join(' ');
    if (!path || PRESETS.some((p) => p[1] === c && p[2] === path)) continue;
    PRESETS.push([PRESETS.some((p) => p[0] === fam) ? `${fam} (${c === 'w' ? 'White' : 'Black'})` : fam, c, path]);
  }
}

// The moves most of these games begin with.
function usualMoves(gs) {
  const path = [];
  let left = gs;
  while (path.length < 10) {
    const [san, next] = [...groupBy(left.filter((g) => g.sans.length > path.length + 1), (g) => g.sans[path.length])].sort((a, b) => b[1].length - a[1].length)[0] || [];
    if (!san || next.length < 0.6 * gs.length) break;
    path.push(san);
    left = next;
  }
  return path;
}

function numbered(sans, start = 0) {
  return sans.map((s, k) => { const i = start + k; return (i % 2 === 0 ? `${i / 2 + 1}. ` : k === 0 ? `${(i + 1) / 2}... ` : '') + s; }).join(' ');
}

function treeColor() { return $('f-color').value || state.treeColor || 'w'; }

function treeView() {
  const c = treeColor(), path = state.path, d = path.length;
  const gs = games.filter((g) => g.c === c && path.every((s, i) => g.sans[i] === s));
  const mine = (d % 2 === 0) === (c === 'w'), sign = c === 'w' ? 1 : -1;
  const kids = [...groupBy(gs.filter((g) => g.sans.length > d), (g) => g.sans[d])].map(([san, x]) => {
    const g = x[0], ev = g.ev[d + 1], prev = g.ev[d];
    return { san, ...stats(x), ev: ev == null ? null : winProb(sign * ev),
      drop: mine && ev != null && prev != null && g.bests[d] !== g.ucis[d] ? winProb(sign * prev) - winProb(sign * ev) : null };
  }).sort((a, b) => b.n - a.n);
  let html = `<p>Walk through your openings move by move. Click a move to see what was played next and how those games went.</p>
    <div class="chips">${PRESETS.map(([l, pc, p], i) => `<button class="chip ${pc === c && p === path.join(' ') ? 'on' : ''}" data-preset="${i}">${esc(l)}</button>`).join('')}</div>
    <p>Playing ${c === 'w' ? 'White' : 'Black'}: <button class="chip" data-depth="0">Start</button> ${path.map((s, i) => `<button class="chip" data-depth="${i + 1}">${i % 2 === 0 ? i / 2 + 1 + '. ' : ''}${esc(s)}</button>`).join(' ')}</p>
    <h2>${gs.length} games. ${mine ? 'Your move' : "Opponent's move"}</h2>`;
  if (!kids.length) return html + '<p class="muted">No games continue from here.</p>';
  html += `<div class="scroll"><table><tr><th>Move</th><th>Games</th><th>Your score</th><th>vs Elo</th><th>Engine win chance</th>${mine ? '<th>Given up</th>' : ''}<th>Lost material</th></tr>`
    + kids.map((k) => `<tr class="click" tabindex="0" data-san="${esc(k.san)}"><td>${esc(k.san)}</td><td>${k.n}</td><td>${pct(k.score)}</td><td class="${k.n > 7 ? cls(k) : ''}">${signed(k.diff)} <span class="muted">±${k.n > 7 ? k.err.toFixed(0) : '?'}</span></td><td>${k.ev == null ? '' : pct(k.ev)}</td>${mine ? `<td class="${k.drop >= 10 ? 'bad' : ''}">${k.drop == null ? 'best' : k.drop < 1 ? '0' : '−' + Math.round(k.drop)}</td>` : ''}<td>${pct(k.loss)}</td></tr>`).join('')
    + '</table></div><p class="muted">"Given up" is win probability lost against the engine\'s best move, in points.</p>';
  return html;
}

function repeated(games, minDrop = 5) {
  const reached = new Map(), seen = new Map();
  for (const g of games) for (const { i, pos, drop } of g.mine) {
    reached.set(pos, (reached.get(pos) || 0) + 1);
    if (drop < minDrop) continue;
    const k = pos + g.ucis[i];
    if (!seen.has(k)) seen.set(k, { g, i, pos, drop, n: 0 });
    seen.get(k).n++;
  }
  const min = games.length > 1000 ? 4 : games.length > 100 ? 3 : 2;
  return [...seen.values()].filter((x) => x.n >= min).map((x) => ({ ...x, reached: reached.get(x.pos) })).sort((a, b) => b.n * b.drop - a.n * a.drop);
}

function mistakesView() {
  const rep = repeated(games).slice(0, 15);
  const all = games.flatMap((g) => g.m.filter((m) => m.kind === 'allowed').map((m) => ({ g, m })));
  const themes = [...groupBy(all, (x) => x.m.theme)].sort((a, b) => b[1].length - a[1].length);
  const list = all.filter((x) => !state.theme || x.m.theme === state.theme);
  return `<p>Where your openings go wrong. Click one to see it on the board, then turn on <b>Show threats and tactics</b> to see why. <a href="/drill" data-to="drill">Practice them in Drill</a></p>
    <h2>Repeated</h2><p class="muted">Same position, same move, ranked by how often times how costly. Points are win chance: 20 points means going from 50% to 30%.</p>`
    + (rep.map((x) => `<button class="item" data-game="${GAMES.indexOf(x.g)}" data-ply="${x.i}"><b>${esc(x.g.sans[x.i])}</b> played ${x.n} of ${x.reached} times, gives up <span class="bad">${Math.round(x.drop)} points</span> each time
      <div class="line">${esc(numbered(x.g.sans.slice(0, x.i)) || 'Starting position')}</div></button>`).join('') || '<p class="muted">None in this selection.</p>')
    + `<h2>All opening blunders (${all.length})</h2><div class="chips"><button class="chip ${state.theme ? '' : 'on'}" data-theme="">All</button>${themes.map(([t, x]) => `<button class="chip ${state.theme === t ? 'on' : ''}" data-theme="${esc(t)}">${esc(t)} ${x.length}</button>`).join('')}</div>`
    + list.slice(0, state.shown).map(({ g, m }) => `<button class="item" data-game="${GAMES.indexOf(g)}" data-ply="${m.p}"><b>${esc(numbered([m.s], m.p))}</b> ${esc(m.theme)}, <span class="bad">−${m.d}</span>${m.seen ? ' <span class="muted">already threatened</span>' : ''}
      <div class="line">${esc(g.name)}, ${date(g.t)}, ${g.tc} vs ${esc(g.opp)}</div></button>`).join('') + more(list.length);
}

const more = (n) => (n > state.shown ? `<p style="margin-top:.8rem"><button class="glass-btn" data-more="1">Show more (${n - state.shown} left)</button></p>` : '');

function gamesView() {
  return `<p>Every game you imported. Click one to replay it from your first opening blunder.</p><p><input id="find" class="glass-input" type="search" placeholder="Game ID, chess.com link, opponent, opening or date" value="${esc(state.find)}" aria-label="Find a game"></p><div id="game-rows">${gameRows()}</div>`;
}

function gameRows() {
  const found = Bookmarks.findGames(state.find, games, GAMES);
  if (!found.length) return '<p class="muted">No games found.</p>';
  return `<div class="scroll"><table><tr><th>Opening</th><th>Date</th><th>Color</th><th>Type</th><th>Opponent</th><th>Result</th><th>First blunder</th></tr>`
    + found.slice(0, state.shown).map((g) => {
      const m = g.m.find((x) => x.kind === 'allowed');
      return `<tr class="click" tabindex="0" data-game="${GAMES.indexOf(g)}" data-ply="${m ? m.p : 0}"><td>${esc(g.name)}</td><td>${date(g.t)}</td><td>${g.c === 'w' ? 'White' : 'Black'}</td><td>${g.tc}</td><td>${esc(g.opp)} ${g.or}</td><td class="${g.res === 1 ? 'good' : g.res === 0 ? 'bad' : ''}">${g.res === 1 ? 'Won' : g.res === 0 ? 'Lost' : 'Draw'}</td><td>${m ? esc(numbered([m.s], m.p)) : ''}</td></tr>`;
    }).join('') + '</table></div>' + more(found.length);
}

function bookmarksView() {
  if (!state.bookmarks) { loadBookmarks(); return '<p class="muted">Loading…</p>'; }
  if (typeof state.bookmarks === 'string') return `<p class="bad">${esc(state.bookmarks)}</p>`;
  if (!state.bookmarks.length) return '<p>No bookmarks yet. Press <b>Bookmark</b> under any board, in a drill, or on the Board page to save a position with a note.</p>';
  return state.bookmarks.map((b) => {
    const g = b.game && GAMES.find((x) => gameId(x) === b.game);
    return `<div class="item bookmark"><div class="note">${esc(b.note) || '<span class="muted">No note</span>'}</div>
      <div class="line">${esc(b.title || 'Position')}${b.game ? `, game ${esc(b.game)}` : ''}, saved ${date(b.created / 1000)}</div>
      <div class="line">${esc(Bookmarks.describe(b))}</div>
      <p class="acts">${g ? `<button class="glass-btn" data-mark="game" data-id="${esc(b.id)}">Show in game</button>` : ''}<a class="glass-btn" href="${esc(Bookmarks.analyzerUrl(b))}" target="chess-analyzer">Analyze</a>
        <button class="glass-btn" data-mark="edit" data-id="${esc(b.id)}">Edit note</button><button class="glass-btn" data-mark="delete" data-id="${esc(b.id)}">Delete</button></p></div>`;
  }).join('');
}

async function loadBookmarks() {
  try { state.bookmarks = await Bookmarks.load(); } catch (e) { state.bookmarks = e.message; }
  if (state.tab === 'bookmarks') render();
}

async function bookmarkAction(action, id) {
  const b = state.bookmarks.find((x) => x.id === id);
  if (action === 'edit') Bookmarks.edit(b);
  else if (action === 'delete') {
    if (confirm('Delete this bookmark and its note?')) await Bookmarks.remove(id).catch((e) => alert(e.message));
  } else {
    // A drill or analysis line can leave the game, so stop where it does.
    const g = GAMES.find((x) => gameId(x) === b.game);
    let n = 0;
    while (n < b.ply && b.moves[n] === g.sans[n]) n++;
    open(g, n);
  }
}

// ---------- progress ----------
// How often I get through the first N moves without a blunder, over a rolling window of games.
const WINDOW = 100, SHOWN = 400, MARKS = [5, 8, 10, 15];

// Oldest first. Games that ended before move N without a blunder say nothing, so they are left out.
function survival(gs, n) {
  const out = [];
  for (const g of gs) {
    const bad = g.m.some((m) => m.kind === 'allowed' && (m.p >> 1) < n);
    if (bad || g.ucis.length >= 2 * n) out.push({ t: g.t, ok: !bad });
  }
  return out.reverse();
}

function rolling(xs) {
  const out = [];
  let ok = 0;
  xs.forEach((x, i) => {
    ok += x.ok - (i >= WINDOW ? xs[i - WINDOW].ok : 0);
    if (i >= WINDOW - 1) out.push({ t: x.t, v: 100 * ok / WINDOW });
  });
  return out;
}

async function loadBegan() {
  state.began = 0;    // 0: loaded, but no drills yet
  try {
    const { days } = await (await fetch('/drill-progress')).json(), first = Object.keys(days || {}).sort()[0];
    if (first) state.began = new Date(first + 'T00:00').getTime() / 1000;
  } catch { /* the server is off; the chart works without it */ }
  if (state.tab === 'progress') render();
}

const PLOT = { w: 320, h: 130, l: 36, r: 8, t: 8, b: 20 };
const plotX = (i, n) => PLOT.l + (n < 2 ? 0 : i / (n - 1)) * (PLOT.w - PLOT.l - PLOT.r);
const plotY = (v) => PLOT.t + (1 - v / 100) * (PLOT.h - PLOT.t - PLOT.b);

function lineChart(points, label, k) {
  const n = points.length, first = state.began ? points.findIndex((p) => p.t >= state.began) : -1, end = points[n - 1];
  const at = (i) => `${plotX(i, n).toFixed(1)},${plotY(points[i].v).toFixed(1)}`;
  return `<svg viewBox="0 0 ${PLOT.w} ${PLOT.h}" data-plot="${k}" role="img" aria-label="${esc(label)}: ${pct(points[0].v)} at the start of the chart, ${pct(end.v)} now">
    ${[0, 50, 100].map((v) => `<line class="grid" x1="${PLOT.l}" x2="${PLOT.w - PLOT.r}" y1="${plotY(v)}" y2="${plotY(v)}"/><text x="${PLOT.l - 5}" y="${plotY(v) + 3}" text-anchor="end">${v}%</text>`).join('')}
    <text x="${PLOT.l}" y="${PLOT.h - 4}">${date(points[0].t)}</text><text x="${PLOT.w - PLOT.r}" y="${PLOT.h - 4}" text-anchor="end">${date(end.t)}</text>
    ${first > 0 ? `<line class="began" x1="${plotX(first, n)}" x2="${plotX(first, n)}" y1="${PLOT.t}" y2="${plotY(0)}"/><text x="${plotX(first, n) - 4}" y="${plotY(0) - 5}" text-anchor="end">Drills began</text>` : ''}
    <polyline class="trend" points="${points.map((_, i) => at(i)).join(' ')}"/>
    <circle class="dot" cx="${plotX(n - 1, n)}" cy="${plotY(end.v)}" r="4"/>
    <g class="cross" visibility="hidden"><line y1="${PLOT.t}" y2="${plotY(0)}"/><circle class="dot" r="4"/></g></svg>`;
}

function progressView() {
  if (state.began === undefined) loadBegan();
  const n = state.move, groups = [['All games', games]];
  [...groupBy(games, (g) => g.fam + g.c).values()].sort((a, b) => b.filter(lately).length - a.filter(lately).length)
    .forEach((gs) => groups.push([`${gs[0].fam} (${gs[0].c === 'w' ? 'White' : 'Black'})`, gs]));
  const rows = [];
  for (const [label, gs] of groups) {
    const xs = survival(gs, n), points = rolling(xs);
    if (!points.length) continue;
    const before = state.began ? points.filter((p) => p.t < state.began).pop() : null;
    rows.push({ label, points: points.slice(-SHOWN), now: points[points.length - 1].v, before, since: state.began ? xs.filter((x) => x.t >= state.began).length : 0 });
    if (rows.length === 7) break;
  }
  state.plots = rows;
  if (!rows.length) return `<p>These filters leave fewer than ${WINDOW} games, which is too few to show a trend. Clear a filter to see it.</p>`;
  return `<p>How often you get through move ${n} without a blunder, over your last ${WINDOW} games in each opening.</p>
    <div class="chips">${MARKS.map((m) => `<button class="chip ${m === n ? 'on' : ''}" data-move="${m}">Move ${m}</button>`).join('')}</div>
    <div class="scroll"><table><tr><th>Opening</th>${state.began ? '<th>When drills began</th>' : ''}<th>Now</th>${state.began ? '<th>Games since</th>' : ''}</tr>
    ${rows.map((r) => `<tr><td>${esc(r.label)}</td>${state.began ? `<td>${r.before ? pct(r.before.v) : ''}</td>` : ''}<td><b>${pct(r.now)}</b></td>${state.began ? `<td>${r.since}</td>` : ''}</tr>`).join('')}</table></div>
    <p class="muted">${state.began ? `Drills began ${date(state.began)}. ` : ''}Luck alone can move these by about 10 points, so look for a lasting change.</p>
    <div class="plots">${rows.map((r, k) => `<figure><figcaption>${esc(r.label)} <b>${pct(r.now)}</b></figcaption>${lineChart(r.points, r.label, k)}<div class="tip muted">${covers(r.points)}</div></figure>`).join('')}</div>`;
}
const covers = (points) => `From your last ${points.length + WINDOW - 1} games`;    // each point looks back over a window
const lately = (g) => g.t > GAMES[0].t - 31536000;

// The point under the pointer, with its value below the chart.
function hoverPlot(e) {
  const svg = e.target.closest('svg[data-plot]');
  document.querySelectorAll('.plots svg').forEach((s) => {
    if (s === svg) return;
    s.querySelector('.cross').setAttribute('visibility', 'hidden');
    s.nextElementSibling.textContent = covers(state.plots[s.dataset.plot].points);
  });
  if (!svg) return;
  const { points } = state.plots[svg.dataset.plot], box = svg.getBoundingClientRect(), n = points.length;
  const x = (e.clientX - box.left) / box.width * PLOT.w;
  const i = Math.max(0, Math.min(n - 1, Math.round((x - PLOT.l) / (PLOT.w - PLOT.l - PLOT.r) * (n - 1)))), p = points[i], cross = svg.querySelector('.cross');
  const line = cross.querySelector('line'), dot = cross.querySelector('circle');
  line.setAttribute('x1', plotX(i, n)); line.setAttribute('x2', plotX(i, n));
  dot.setAttribute('cx', plotX(i, n)); dot.setAttribute('cy', plotY(p.v));
  cross.setAttribute('visibility', 'visible');
  svg.nextElementSibling.textContent = `${pct(p.v)} over the ${WINDOW} games up to ${date(p.t)}`;
}
$('view').addEventListener('pointermove', hoverPlot);
$('view').addEventListener('pointerleave', hoverPlot);

function render() {
  tiles();
  document.querySelectorAll('#tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
  const own = state.tab === 'chat' || state.tab === 'drill';    // these tabs draw themselves
  $('tiles').hidden = own || state.tab === 'bookmarks' || state.tab === 'progress';
  $('filters').hidden = state.tab === 'bookmarks';
  $('chat').hidden = state.tab !== 'chat';
  $('drill').hidden = state.tab !== 'drill';
  $('view').hidden = own;
  document.body.classList.toggle('drilling', state.tab === 'drill');
  if (state.tab === 'drill') window.Drill.enter();
  if (own) return;
  if (state.tab === 'bookmarks') { $('view').innerHTML = bookmarksView(); return; }
  $('view').innerHTML = !games.length ? '<p>No games match these filters.</p>'
    : { openings: openingsView, tree: treeView, mistakes: mistakesView, games: gamesView, progress: progressView }[state.tab]();
}

// ---------- replay ----------
// cur.line, when set, is an engine line branching off the game at cur.ply.
let cur = { g: GAMES[0], ply: 0, flip: false, line: null, step: 0 };

function open(g, ply) { cur = { g, ply, flip: g.c === 'b', line: null, step: 0 }; drawReplay(); }

function lineLink(label, sans, kind) {
  return `<button data-line="${kind}">${label}</button> ${esc(sans)}`;
}

function drawReplay() {
  const { g, ply, line, step } = cur, on = $('threats').checked;
  let board = boardAt(g.ucis, ply), last = ply ? g.ucis[ply - 1] : null, arrows = [], hint = '';
  const before = g.m.find((m) => m.p === ply), after = g.m.find((m) => m.p === ply - 1);
  if (line) {
    if (line.skip) board = play(board, g.ucis[ply]);
    for (let i = 0; i < step; i++) { board = play(board, line.ucis[i]); last = line.ucis[i]; }
    hint = `${esc(line.label)}, move ${step} of ${line.ucis.length}. <button data-line="exit">Back to game</button>`;
  } else {
    if (before) hint += `<div>You played <b class="bad">${esc(numbered([before.s], ply))}</b> here (win chance ${before.wb}% to ${before.wa}%).${on ? '' : ' What would you play instead?'}</div>`;
    const small = !before && g.mine.find((x) => x.i === ply && x.drop >= 5);
    if (small) hint += `<div>You played <b>${esc(numbered([g.sans[ply]], ply))}</b> here, giving up ${Math.round(small.drop)} points.</div>`;
    if (on) {
      const best = ply < g.bests.length && g.bests[ply] !== '-' ? g.bests[ply] : '';
      if (before) {
        if (before.tu) { arrows.push([before.tu, RED]); hint += `<div><span class="dot" style="background:${RED}"></span>Opponent threatens ${esc(before.ts)}</div>`; }
        arrows.push([before.bu.split(' ')[0], GREEN]);
        hint += `<div><span class="dot" style="background:${GREEN}"></span>${lineLink('Best line', before.best, 'best')}</div>`
          + (before.ru ? `<div>${lineLink(before.kind === 'allowed' ? 'What it allowed' : 'After your move', before.ref, 'ref')} <span class="muted">(${esc(before.theme)}${before.seen ? ', already threatened' : ''})</span></div>` : '');
      } else if (after && after.ru) {
        arrows.push([after.ru.split(' ')[0], RED]);
        hint += `<div><span class="dot" style="background:${RED}"></span>${esc(after.theme)}: ${esc(after.ref)}</div>`;
      } else if (best) {
        arrows.push([best, GREEN]);
        hint += `<div><span class="dot" style="background:${GREEN}"></span>Engine's move</div>`;
      } else hint += `<div class="muted">No engine data past move ${DATA.moves}.</div>`;
    }
  }
  const rings = on ? loose(board) : [];
  if (rings.length) hint += `<div><span class="dot" style="background:${AMBER}"></span>Loose or underprotected pieces</div>`;
  drawBoard(board, { flip: cur.flip, arrows, rings, last });
  $('hint').innerHTML = hint;
  $('game-title').innerHTML = `<b>${esc(g.name)}</b><br><span class="muted">${g.c === 'w' ? 'White' : 'Black'} vs ${esc(g.opp)} (${g.or}), ${date(g.t)}, ${g.tc}, ${g.res === 1 ? 'won' : g.res === 0 ? 'lost' : 'draw'} · <a href="${esc(g.id)}" target="_blank" rel="noopener">game ${esc(gameId(g))}</a></span>`;
  $('replay-analyze').href = Bookmarks.analyzerUrl(replayPlace());
  const mark = {}; g.m.forEach((m) => { mark[m.p] = m.kind === 'allowed' ? 'err' : 'miss'; });
  $('movelist').innerHTML = g.sans.map((s, i) => `${i % 2 === 0 ? `<span class="muted">${i / 2 + 1}.</span>` : ''}<button data-goto="${i + 1}" class="${mark[i] || ''} ${i + 1 === ply ? 'cur' : ''}">${esc(s)}</button>`).join('');
}

const placeInGame = (g) => ({ game: gameId(g), title: g.name, flip: g.c === 'b' });
const replayPlace = () => ({ ...placeInGame(cur.g), moves: cur.g.sans, ply: cur.ply });

function nav(cmd) {
  if (cmd === 'flip') cur.flip = !cur.flip;
  else if (cur.line) cur.step = { start: 0, end: cur.line.ucis.length, prev: Math.max(0, cur.step - 1), next: Math.min(cur.line.ucis.length, cur.step + 1) }[cmd];
  else cur.ply = { start: 0, end: cur.g.ucis.length, prev: Math.max(0, cur.ply - 1), next: Math.min(cur.g.ucis.length, cur.ply + 1) }[cmd];
  drawReplay();
}

// ---------- events ----------
$('filters').addEventListener('change', applyFilters);
$('f-clear').onclick = () => { ['f-color', 'f-tc', 'f-fam', 'f-period', 'f-from', 'f-to'].forEach((i) => { $(i).value = ''; }); applyFilters(); };
// at: this address is already the current one, so tidy it instead of adding a step to the browser's history.
function goTab(tab, at) {
  const left = state.tab === 'drill';
  state.tab = tab;
  state.shown = 60;
  if (tab === 'bookmarks') state.bookmarks = null;    // may have changed in another tab
  if (location.protocol === 'file:') history.replaceState(null, '', `#${tab}`);
  else if (at) history.replaceState(null, '', at);
  else if (location.pathname !== `/${tab}`) history.pushState(null, '', `/${tab}`);
  render();
  if (left && tab !== 'drill') { window.Drill.leave(); drawReplay(); }    // the drill was using the board
}
$('tabs').onclick = (e) => {
  if (!e.target.dataset.tab || e.metaKey || e.ctrlKey || e.shiftKey) return;    // let the browser open a new tab
  e.preventDefault();
  goTab(e.target.dataset.tab);
};
$('replay-bookmark').onclick = () => Bookmarks.edit(replayPlace());
$('view').addEventListener('input', (e) => {
  if (e.target.id !== 'find') return;
  state.find = e.target.value;
  state.shown = 60;
  $('game-rows').innerHTML = gameRows();
});
document.addEventListener('bookmarks-changed', (e) => { state.bookmarks = e.detail; if (state.tab === 'bookmarks') render(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.tab === 'bookmarks') loadBookmarks(); });
$('drill-back').onclick = () => goTab('drill');
$('threats').onchange = drawReplay;
$('board-panel').addEventListener('click', (e) => {
  const d = e.target.dataset;
  if (d.nav) nav(d.nav);
  else if (d.goto) { cur.ply = +d.goto; cur.line = null; drawReplay(); }
  else if (d.line === 'exit') { cur.line = null; drawReplay(); }
  else if (d.line) {
    const m = cur.g.m.find((x) => x.p === cur.ply);
    cur.line = d.line === 'best' ? { label: 'Best line', ucis: m.bu.split(' ') } : { label: 'After your move', ucis: m.ru.split(' '), skip: true };
    cur.step = d.line === 'best' ? 1 : 0;
    drawReplay();
  }
});

function treeGo(path) {
  state.path = path;
  render();
  const g = games.find((x) => x.c === treeColor() && path.every((s, i) => x.sans[i] === s));
  if (g) open(g, path.length);
}

$('view').addEventListener('click', (e) => {
  const el = e.target.closest('[data-sort],[data-by],[data-fam],[data-preset],[data-depth],[data-san],[data-theme],[data-more],[data-game],[data-mark],[data-move],[data-to]');
  if (!el) return;
  const d = el.dataset;
  if (d.to) { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); goTab(d.to); }
  else if (d.mark) bookmarkAction(d.mark, d.id);
  else if (d.move) { state.move = +d.move; render(); }
  else if (d.sort) { state.dir = state.sort === d.sort ? -state.dir : -1; state.sort = d.sort; render(); }
  else if (d.by) { state.by = d.by; render(); }
  else if (d.fam) { $('f-fam').value = d.fam; $('f-color').value = d.c; state.by = 'name'; applyFilters(); }
  else if (d.preset) {
    const [, c, p] = PRESETS[d.preset];
    state.treeColor = c;
    if ($('f-color').value && $('f-color').value !== c) $('f-color').value = c;
    $('f-fam').value = '';
    applyFilters();
    treeGo(p.split(' '));
  }
  else if (d.depth) treeGo(state.path.slice(0, +d.depth));
  else if (d.san) treeGo([...state.path, d.san]);
  else if ('theme' in d) { state.theme = d.theme; state.shown = 60; render(); }
  else if (d.more) { state.shown += 100; render(); }
  else if (d.game) open(GAMES[d.game], +d.ply);
});

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input:not([type=checkbox]), select, textarea') || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (state.tab === 'drill') return;
  if (e.key === 'ArrowLeft') nav('prev');
  else if (e.key === 'ArrowRight') nav('next');
  else if (e.key === 't' || e.key === 'T') { $('threats').checked = !$('threats').checked; drawReplay(); }
  else if (e.key === 'Enter' && e.target.matches('tr')) e.target.click();
  else return;
  e.preventDefault();
});

render();
const firstBad = GAMES.find((g) => g.blundered);
if (firstBad) open(firstBad, firstBad.m.find((m) => m.kind === 'allowed').p);
else drawReplay();

// /drill opens a tab; /games?game=ID&ply=N opens a game. Older links put the same things after review.html#.
function route() {
  const old = location.hash.slice(1), tab = old || location.pathname.slice(1), q = new URLSearchParams(old || location.search);
  const g = tab !== 'drill' && q.has('game') && GAMES.find((x) => gameId(x) === q.get('game'));
  if (g) {
    const ply = Math.max(0, Math.min(g.ucis.length, Number(q.get('ply')) || 0));
    state.find = q.get('game');
    goTab('games', `/games?game=${state.find}&ply=${ply}`);
    open(g, ply);
  } else if (document.querySelector(`#tabs [data-tab="${CSS.escape(tab)}"]`)) goTab(tab, `/${tab}`);    // drill.js adds its position
}
window.addEventListener('hashchange', route);
window.addEventListener('popstate', route);
window.addEventListener('load', route);    // after drill.js and chat.js

window.name = 'chess-review';    // the analyzer's Back to drill link returns to this tab

// Used by chat.js and drill.js.
window.Review = {
  DATA, GAMES, currentFilters, applyFilters, select, stats, groupBy, repeated, numbered, boardAt, attacks, loose, sq, winProb, date, esc, open,
  START, PRESETS, RED, play, san, drawBoard, goTab, placeInGame, tab: () => state.tab, games: () => games,
  current: () => ({ game: GAMES.indexOf(cur.g), ply: cur.ply, in_engine_line: !!cur.line }),
  setThreats: (on) => { $('threats').checked = on; },
};
})();
