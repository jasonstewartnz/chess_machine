// Drills built from my own games. Opponent replies are sampled from moves real opponents
// played against me in the same position; the engine only fills in when no game got there.
(() => {
const R = window.Review;
if (!R) return;
const $ = (id) => document.getElementById(id);
const { esc, winProb } = R;

const PASS = 10;            // giving up less than this many points of win chance is a pass
const NOTE = 5;             // passes, but worth showing the better move
const FOLLOW_UPS = 2;       // more of my moves after solving a mistake
const INTERVALS = [1, 3, 7, 21, 60];   // days until a solved position comes back
const DAY = 86400000;
const RARE_REST = 20;        // extra days before a position I've only ever reached once comes back
const ONE_OFFS = 1 / 6;       // share of new positions that I've only ever reached once
const RETRY_GAP = 8;         // other positions shown before a missed one returns

// ---------- rules ----------
// A state is { b: board array, w: white to move, c: castling rights, ep: square or -1 }.
const white = (p) => p !== '.' && p === p.toUpperCase();
const start = () => ({ b: R.START.split(''), w: true, c: 'KQkq', ep: -1 });

function step(s, uci) {
  const from = R.sq(uci), to = R.sq(uci.slice(2)), kind = s.b[from].toLowerCase();
  const lost = { 60: 'KQ', 4: 'kq', 63: 'K', 56: 'Q', 7: 'k', 0: 'q' };
  const gone = (lost[from] || '') + (lost[to] || '');
  return { b: R.play(s.b, uci), w: !s.w, c: [...s.c].filter((x) => !gone.includes(x)).join(''),
    ep: kind === 'p' && Math.abs(from - to) === 16 ? (from + to) / 2 : -1 };
}

const attacked = (b, sq, byWhite) => b.some((p, i) => p !== '.' && white(p) === byWhite && R.attacks(b, i).includes(sq));
const inCheck = (b, w) => attacked(b, b.indexOf(w ? 'K' : 'k'), !w);
const name = (i) => 'abcdefgh'[i % 8] + (8 - (i >> 3));

function legal(s) {
  const out = [];
  s.b.forEach((p, i) => {
    if (p === '.' || white(p) !== s.w) return;
    const kind = p.toLowerCase(), to = [];
    if (kind === 'p') {
      const d = s.w ? -8 : 8;
      if (s.b[i + d] === '.') {
        to.push(i + d);
        if (i >> 3 === (s.w ? 6 : 1) && s.b[i + 2 * d] === '.') to.push(i + 2 * d);
      }
      R.attacks(s.b, i).forEach((t) => { if (t === s.ep || (s.b[t] !== '.' && white(s.b[t]) !== s.w)) to.push(t); });
    } else R.attacks(s.b, i).forEach((t) => { if (s.b[t] === '.' || white(s.b[t]) !== s.w) to.push(t); });
    if (kind === 'k') {
      const safe = (...sqs) => sqs.every((q) => !attacked(s.b, q, !s.w)), empty = (...sqs) => sqs.every((q) => s.b[q] === '.');
      if (s.c.includes(s.w ? 'K' : 'k') && empty(i + 1, i + 2) && safe(i, i + 1, i + 2)) to.push(i + 2);
      if (s.c.includes(s.w ? 'Q' : 'q') && empty(i - 1, i - 2, i - 3) && safe(i, i - 1, i - 2)) to.push(i - 2);
    }
    for (const t of to) {
      const u = name(i) + name(t) + (kind === 'p' && (t < 8 || t > 55) ? 'q' : '');   // always promotes to a queen
      if (!inCheck(R.play(s.b, u), s.w)) out.push(u);
    }
  });
  return out;
}

function key(s) {
  const rows = [];
  for (let i = 0; i < 64; i += 8) rows.push(s.b.slice(i, i + 8).join('').replace(/\.+/g, (x) => x.length));
  return `${rows.join('/')} ${s.w ? 'w' : 'b'} ${s.c || '-'}`;
}
const fen = (s) => `${key(s)} ${s.ep < 0 ? '-' : name(s.ep)} 0 1`;

function fromMoves(ucis, n) {
  let s = start();
  for (let i = 0; i < n; i++) s = step(s, ucis[i]);
  return s;
}

function sanLine(s, ucis, n = 6) {
  const out = [];
  for (const u of ucis.slice(0, n)) {
    if (!legal(s).some((x) => x.slice(0, 4) === u.slice(0, 4))) break;
    out.push(R.san(s.b, u));
    s = step(s, u);
  }
  return out.join(' ');
}

// ---------- what my games know about a position ----------
let known = null;
function index() {
  if (known) return known;
  const evals = new Map(), replies = new Map(), errors = new Map(), reached = new Map();
  for (const g of R.GAMES) {
    let s = start();
    for (let i = 0; i < g.ev.length; i++) {
      const k = key(s);
      if (g.ev[i] != null && !evals.has(k)) evals.set(k, { cp: g.ev[i], best: g.bests[i] === '-' ? '' : g.bests[i] });
      if (i >= g.ucis.length) break;
      if (s.w !== (g.c === 'w')) {
        if (!replies.has(k)) replies.set(k, new Map());
        const m = replies.get(k), u = g.ucis[i];
        m.set(u, (m.get(u) || 0) + 1);
      } else {
        reached.set(k, (reached.get(k) || 0) + 1);
        const bad = g.m.find((x) => x.p === i);
        if (bad) errors.set(k, [...(errors.get(k) || []), bad]);
      }
      s = step(s, g.ucis[i]);
    }
  }
  return (known = { evals, replies, errors, reached });
}

const live = new Map();
async function engine(s) {
  const f = fen(s);
  if (!live.has(f)) {
    const r = await Engine.analyze(f);
    if (!r || r.score == null) return null;
    live.set(f, { cp: r.score, best: r.bestMove || '', pv: (r.pv || '').split(' ').filter(Boolean) });
  }
  return live.get(f);
}

const chance = (cp, me) => winProb(me ? cp : -cp);

// Compares two evaluations from the same source, since mixing sources would add noise.
async function grade(s, uci) {
  const after = step(s, uci), { evals } = index(), a = evals.get(key(s)), z = evals.get(key(after));
  if (a && a.best === uci) return { drop: 0, best: uci, exact: true };
  if (!legal(after).length) return { drop: inCheck(after.b, after.w) ? 0 : 50, best: uci, exact: inCheck(after.b, after.w) };
  if (a && a.best && z) return { drop: Math.max(0, chance(a.cp, s.w) - chance(z.cp, s.w)), best: a.best };
  const [x, y] = [await engine(s), await engine(after)];
  if (!x || !y) return { drop: null, best: a ? a.best : '' };
  return { drop: x.best === uci ? 0 : Math.max(0, chance(x.cp, s.w) - chance(y.cp, s.w)), best: x.best, exact: x.best === uci, pv: x.pv, reply: y.pv };
}

async function opponentMove(s) {
  const real = [...(index().replies.get(key(s)) || [])], ok = legal(s);
  const options = real.filter(([u]) => ok.includes(u) || ok.includes(u.slice(0, 4)));
  const total = options.reduce((a, [, n]) => a + n, 0);
  if (total) {
    let r = Math.random() * total;
    for (const [uci, n] of options) if ((r -= n) < 0) return { uci, n, total };
  }
  const e = await engine(s);
  return e && e.best ? { uci: e.best } : null;
}

// ---------- progress ----------
let progress = { items: {}, days: {} }, onServer = false;
const LOCAL = 'drill-progress';

async function loadProgress() {
  let saved = null;
  try {
    const r = await fetch('/drill-progress');
    if (r.ok) { saved = await r.json(); onServer = true; }
  } catch { /* opened as a file, or the server is off */ }
  if (!onServer) try { saved = JSON.parse(localStorage.getItem(LOCAL)); } catch { /* storage unavailable */ }
  progress = { items: {}, days: {}, ...saved };
  if (!run) restore();
  if (link) openLink();
  if (R.tab() === 'drill') enter(); else $('drill-back').hidden = !run;
}

async function saveProgress() {
  const body = JSON.stringify(progress);
  try {
    if (onServer) {
      const r = await fetch('/drill-progress', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      if (!r.ok) throw new Error();
    } else localStorage.setItem(LOCAL, body);
    $('drill-save').hidden = true;
  } catch { $('drill-save').hidden = false; }
}

function record(k, right) {
  const it = progress.items[k] || { box: 0, right: 0, wrong: 0 };
  it.box = right ? Math.min(INTERVALS.length, it.box + 1) : 0;
  it[right ? 'right' : 'wrong']++;
  it.due = right ? Date.now() + INTERVALS[it.box - 1] * DAY : Date.now();
  progress.items[k] = it;
  const today = new Date().toLocaleDateString('en-CA'), d = progress.days[today] || (progress.days[today] = { right: 0, wrong: 0 });
  d[right ? 'right' : 'wrong']++;
  saveProgress();
}

// ---------- choosing positions ----------
const recent = (g) => 0.5 ** ((Date.now() / 1000 - g.t) / 31536000);    // a year-old game counts half
const opening = (g) => g.fam + g.c;
const rare = (x) => x.reached < 2;

function problems(mode) {
  const items = new Map(), kind = mode === 'punish' ? 'missed' : 'allowed';
  const add = (g, i, d, m) => {
    const s = fromMoves(g.ucis, i), k = key(s);
    if (!items.has(k)) items.set(k, { k, s, g, ply: i, m, weight: 0, played: {} });   // games are newest first
    const it = items.get(k);
    it.weight += d * recent(g);
    it.played[g.sans[i]] = (it.played[g.sans[i]] || 0) + 1;
  };
  for (const g of R.games()) {
    g.m.forEach((m) => { if (m.kind === kind) add(g, m.p, m.d, m); });
    // Habits just under the blunder line count too, if they cost enough to fail the drill.
    if (kind === 'allowed') g.mine.forEach((x) => { if (x.drop >= PASS && !g.m.some((m) => m.p === x.i)) add(g, x.i, x.drop, null); });
  }
  const { reached } = index();
  for (const it of items.values()) {
    it.reached = reached.get(it.k);
    it.weight *= it.reached / (it.reached + 3);
  }
  return [...items.values()];
}

// Missing a mate is worth practicing even if that exact position never comes back.
const urgency = (m) => (!m || m.theme !== 'Mating attack' ? 1 : m.ref.includes('#') && !m.ref.includes(' ') ? 20 : 5);

// Sorting by this gives a random order where larger weights tend to come first.
const luck = (weight) => -Math.log(1 - Math.random()) / weight;

// A random order. Each draw picks an opening, as often as I play it, then a position in it, by weight.
function draws(items) {
  const share = new Map(), groups = new Map(), out = [];
  for (const g of R.games()) share.set(opening(g), (share.get(opening(g)) || 0) + recent(g));
  for (const it of items) {
    it.luck = luck(it.weight);
    const o = opening(it.g);
    if (!groups.has(o)) groups.set(o, []);
    groups.get(o).push(it);
  }
  groups.forEach((x) => x.sort((a, b) => b.luck - a.luck));    // drawn from the end
  let total = [...groups.keys()].reduce((a, o) => a + share.get(o), 0);
  while (groups.size) {
    let x = Math.random() * total, o;
    for (o of groups.keys()) if ((x -= share.get(o)) < 0) break;
    out.push(groups.get(o).pop());
    if (!groups.get(o).length) { groups.delete(o); total -= share.get(o); }
  }
  return out;
}

// Mostly positions I reach again and again, with one-offs mixed in.
function mixed(items) {
  const often = draws(items.filter((x) => !rare(x))).reverse();
  // The opening doesn't matter for a one-off. Squaring favors the real disasters among thousands of small slips.
  const once = items.filter(rare).map((x) => [x, luck(x.weight ** 2 * urgency(x.m))]).sort((a, b) => b[1] - a[1]).map(([x]) => x);
  const out = [];
  while (often.length || once.length) out.push((!often.length || (once.length && Math.random() < ONE_OFFS) ? once : often).pop());
  return out;
}

function queue(mode) {
  const now = Date.now(), all = problems(mode), at = (x) => progress.items[x.k];
  const back = (x) => at(x).due + (rare(x) ? RARE_REST * DAY : 0);
  const due = all.filter((x) => at(x) && back(x) <= now).sort((a, b) => back(a) - back(b));
  return { all, due, fresh: mixed(all.filter((x) => !at(x))), learned: all.filter((x) => at(x) && at(x).box >= 3).length };
}

// ---------- session ----------
const opts = { mode: 'mistakes', line: Math.min(1, R.PRESETS.length - 1), think: 5 };
let run = null;     // the running drill, or null on the setup screen
let timer = null;

const MODES = { mistakes: 'My mistakes', punish: 'Missed punishments', lines: 'Opening lines' };

// The running drill is also kept in this browser, so a reload or a second tab can pick it up.
const RUNNING = 'drill-running', FILTERS = ['f-color', 'f-tc', 'f-fam', 'f-period', 'f-from', 'f-to'];

function keep() {
  const { items, item: { s, g, ...item }, shown, view, sel, ...rest } = run;    // positions and games are rebuilt
  try {
    localStorage.setItem(RUNNING, JSON.stringify({ ...rest, item, game: g && g.id, line: item.label, think: opts.think, at: Date.now(),
      filters: FILTERS.map((i) => $(i).value) }));
  } catch { /* storage unavailable */ }
}
function forget() { try { localStorage.removeItem(RUNNING); } catch { /* storage unavailable */ } }

function restore() {
  try {
    const { game, line, think, at, filters, ...old } = JSON.parse(localStorage.getItem(RUNNING)) || {};
    if (!old.path) return;
    const g = game && R.GAMES.find((x) => x.id === game), pick = R.PRESETS.findIndex(([l]) => l === line);
    if (old.mode === 'lines' ? pick < 0 : !g) { forget(); return; }    // no longer in the data
    FILTERS.forEach((i, n) => { $(i).value = filters[n]; });
    R.applyFilters();
    Object.assign(opts, { mode: old.mode, think }, pick < 0 ? {} : { line: pick });
    if (g) Object.assign(old.item, { g, s: old.path[old.from].s });
    old.s = old.path[old.path.length - 1].s;
    const away = Date.now() - at, q = old.mode === 'lines' ? null : queue(old.mode);
    run = { ...old, view: null, sel: -1, since: old.since + away, unlock: old.unlock + away,
      items: q ? [...q.due, ...q.fresh].filter((x) => !old.seen.includes(x.k)) : [] };
    if (run.phase === 'grading') { run.phase = 'move'; run.last = run.path[run.path.length - 1].uci; }
    if (run.phase === 'result') run.shown = step(run.s, run.result.uci);
    if (run.phase === 'wait') theirTurn();
    else if (run.phase === 'move') startTimer();
  } catch { run = null; forget(); }
}

function setup() {
  clearInterval(timer);
  run = null;
  showAddress();
  const q = opts.mode === 'lines' ? null : queue(opts.mode), empty = q ? !q.due.length && !q.fresh.length : !R.PRESETS.length;
  $('drill-nav').innerHTML = '';
  const today = progress.days[new Date().toLocaleDateString('en-CA')];
  const about = { mistakes: 'Positions where you went wrong. The ones you reach often and lose most from come up most, in openings you play, with some one-off blunders mixed in.',
    punish: 'Your opponent slipped and you let them off. Find the move that keeps the advantage.',
    lines: `Play an opening from the start. Replies are drawn from what your opponents really played, as often as they played it.` }[opts.mode];
  $('drill-view').innerHTML = `
    <div class="chips">${Object.entries(MODES).map(([k, l]) => `<button class="chip ${opts.mode === k ? 'on' : ''}" data-mode="${k}">${l}</button>`).join('')}</div>
    <p class="muted">${about}${q ? ' Uses the filters above.' : ''}</p>
    ${q ? `<p><b>${q.due.length}</b> to review, <b>${q.fresh.length.toLocaleString()}</b> new, <b>${q.learned}</b> learned${today ? `. Today: ${today.right} right, ${today.wrong} wrong` : ''}</p>`
      : `<div class="chips">${R.PRESETS.map(([l, c], i) => `<button class="chip ${opts.line === i ? 'on' : ''}" data-line-pick="${i}">${esc(l.replace(/ \((White|Black)\)$/, ''))} <span class="muted">${c === 'w' ? 'White' : 'Black'}</span></button>`).join('')}</div>`}
    <p>Think first: <select id="drill-think" class="glass-btn" aria-label="Seconds before you can move">${[0, 5, 10, 20].map((n) => `<option value="${n}" ${opts.think === n ? 'selected' : ''}>${n ? n + ' seconds' : 'Off'}</option>`).join('')}</select>
      <span class="muted">Locks the board at critical moments.</span></p>
    <p style="margin-top:1rem"><button class="glass-btn primary" data-do="start" ${empty ? 'disabled' : ''}>Start</button></p>
    ${empty ? `<p class="muted">${q ? 'Nothing left here. Change the filters, or come back when reviews are due.' : 'Import more games to practice your openings.'}</p>` : ''}`;
  R.drawBoard(start().b, { flip: !q && !empty && R.PRESETS[opts.line][1] === 'b' });
}

function begin() {
  run = { mode: opts.mode, done: 0, right: 0, items: [], seen: [] };
  if (opts.mode !== 'lines') {
    const q = queue(opts.mode);
    run.items = [...q.due, ...q.fresh];
  }
  next();
}

// The address names the position being drilled: /drill?game=ID&ply=N, or ?line=London, plus the moves
// played since then. It is read once, at load, before the page can change it.
const link = location.pathname === '/drill' && /[?&](game|line)=/.test(location.search) ? new URLSearchParams(location.search) : null;

function showAddress() {
  if (location.protocol === 'file:') return;
  const q = new URLSearchParams();
  if (run) {
    if (run.item.g) { q.set('game', Bookmarks.gameId(run.item.g)); q.set('ply', run.from); } else q.set('line', run.item.label);
    const then = run.path.slice(run.from + 1).map((x) => x.san).join(' ');
    if (then) q.set('then', then);
  }
  history.replaceState(null, '', run ? `/drill?${q}` : '/drill');
}

function openLink() {
  const line = R.PRESETS.findIndex(([l]) => l === link.get('line')), ply = Number(link.get('ply'));
  const g = R.GAMES.find((x) => Bookmarks.gameId(x) === link.get('game'));
  const then = (link.get('then') || '').replace(/[+#]/g, ' ').split(' ').filter(Boolean);
  const same = run && run.path.slice(run.from + 1).map((x) => x.san).join(' ') === then.join(' ');
  if (line >= 0) {
    if (same && run.item.label === link.get('line')) return;    // a reload: already restored
    Object.assign(opts, { mode: 'lines', line });
    run = { mode: 'lines', done: 0, right: 0, items: [], seen: [] };
    startLine(then);
  } else if (g && Number.isInteger(ply) && ply >= 0 && ply < g.ucis.length && (ply % 2 === 0) === (g.c === 'w')) {
    if (same && run.item.g === g && run.from === ply) return;
    const s = fromMoves(g.ucis, ply), k = key(s);
    let mode = 'mistakes', item = null;
    for (const m of ['mistakes', 'punish']) if (!item && (item = problems(m).find((x) => x.k === k))) mode = m;
    // Any position from a game can be opened, but only my mistakes count towards progress.
    item = item ? { ...item, g, ply } : { k, s, g, ply, m: null, played: { [g.sans[ply]]: 1 }, extra: true };
    opts.mode = mode;
    const q = queue(mode);
    run = { mode, done: 0, right: 0, seen: [k], items: [...q.due, ...q.fresh].filter((x) => x.k !== k) };
    startAt(item, g, ply, then);
  }
}

function startLine(then) {
  const [label, c, path] = R.PRESETS[opts.line];
  startAt({ label, me: c === 'w' }, R.GAMES.find((x) => x.s.startsWith(path + ' ')), path.split(' ').length, then);
}

function next() {
  if (run.mode === 'lines') { startLine(); return; }
  const item = run.items.shift();
  if (!item) { stop(); return; }
  run.seen.push(item.k);
  startAt(item, item.g, item.ply);
}

// Sets up the position after the first n moves of g, plus any moves (SAN) played from there.
function startAt(item, g, n, then = []) {
  if (item.g) item.me = item.g.c === 'w';
  // path[i] is the position after i moves and the move that led to it.
  const path = [{ s: start(), uci: null, san: '' }];
  for (let i = 0; i < n; i++) path.push({ s: step(path[i].s, g.ucis[i]), uci: g.ucis[i], san: g.sans[i] });
  if (item.s) path[n].s = item.s;
  Object.assign(run, { item, path, from: n, counted: -1, s: path[n].s, me: item.me, moves: 0, last: path[n].uci, first: true, note: '', retry: false, slipped: false, offBook: 0, view: null });
  for (const san of then) {
    const u = legal(run.s).find((x) => R.san(run.s.b, x) === san);
    if (!u) break;
    if (run.s.w === run.me) run.moves++;
    advance(u, san);
    run.first = run.mode === 'lines';
  }
  if (run.s.w === run.me) myTurn(); else theirTurn();
}

// Critical: I've blundered here before, or the opponent just slipped.
function critical() {
  const { errors } = index();
  return (run.first && run.mode !== 'lines') || errors.has(key(run.s)) || run.slipped;
}

function advance(uci, san) {
  run.s = step(run.s, uci);
  run.path.push({ s: run.s, uci, san });
  run.last = uci;
}

// Look at an earlier position. null is the current one.
function look(i) {
  const now = run.path.length - (run.phase === 'result' || run.phase === 'grading' ? 0 : 1);   // an answered move sits after the path
  run.view = i === null || i >= now ? null : Math.max(0, i);
  run.sel = -1;
  draw();
}
const viewed = () => (run.view === null ? run.path.length - (run.phase === 'result' || run.phase === 'grading' ? 0 : 1) : run.view);
// For the analyzer and bookmarks: every move so far, and which position is on the board.
const place = () => ({ ...(run.item.g ? R.placeInGame(run.item.g) : { title: run.item.label, flip: !run.me }),
  moves: [...run.path.slice(1).map((x) => x.san), ...(run.phase === 'result' ? [run.result.san] : [])], ply: Math.min(viewed(), run.path.length - (run.phase === 'result' ? 0 : 1)) });
const canPlayFrom = () => run.view !== null && run.view >= run.from && run.path[run.view].s.w === run.me && ['move', 'result', 'over'].includes(run.phase);

function playFrom(i) {
  run.path.length = i + 1;
  Object.assign(run, { s: run.path[i].s, last: run.path[i].uci, moves: (i - run.from) >> 1, first: run.mode === 'lines' || i === run.from,
    note: '', retry: true, slipped: false, offBook: 0, reveal: false });
  myTurn();
}

function myTurn() {
  run.view = null;
  if (!legal(run.s).length) { finish(inCheck(run.s.b, run.s.w) ? 'Checkmate.' : 'Stalemate.'); return; }
  run.phase = 'move';
  run.sel = -1;
  run.result = null;
  run.since = Date.now();
  run.unlock = run.since + (critical() && !run.retry ? opts.think * 1000 : 0);
  startTimer();
  draw();
}

function startTimer() {
  clearInterval(timer);
  timer = setInterval(() => { if (Date.now() >= run.unlock) { clearInterval(timer); draw(); } else tick(); }, 200);
}

function tick() { const el = $('drill-count'); if (el) el.textContent = Math.ceil((run.unlock - Date.now()) / 1000); }

async function theirTurn() {
  const me = run;
  me.phase = 'wait';
  draw();
  const before = index().evals.get(key(me.s)), r = await opponentMove(me.s);
  await new Promise((ok) => setTimeout(ok, 350));
  if (run !== me || me.phase !== 'wait') return;
  if (!r) { finish(legal(me.s).length ? 'None of your games went further here.' : inCheck(me.s.b, me.s.w) ? 'Checkmate.' : 'Stalemate.'); return; }
  const san = R.san(me.s.b, r.uci);
  me.note = r.n ? `${san}: played by ${r.n} of ${r.total} of your opponents here.` : `${san}: engine reply, since none of your games reached this position.`;
  me.offBook = r.n ? 0 : (me.offBook || 0) + 1;
  advance(r.uci, san);
  const after = index().evals.get(key(me.s));
  me.slipped = !!(before && after) && chance(before.cp, !me.me) - chance(after.cp, !me.me) >= 15;
  myTurn();
}

async function tryMove(uci) {
  const me = run, s = me.s, took = (Date.now() - me.since) / 1000;
  Object.assign(me, { phase: 'grading', sel: -1 });
  me.shown = step(s, uci);
  me.last = uci;
  draw();
  const g = await grade(s, uci);
  if (run !== me || me.phase !== 'grading') return;
  const san = R.san(s.b, uci), pass = g.drop != null && g.drop < PASS;
  const at = me.path.length;
  if (g.drop != null && me.first && at > me.counted) {    // only the first try at each move counts
    me.counted = at;
    me.done++;
    if (pass) me.right++;
    if (me.mode !== 'lines' && !me.item.extra) {
      record(me.item.k, pass);
      if (!pass && !rare(me.item)) { me.items.splice(RETRY_GAP, 0, me.item); me.seen = me.seen.filter((k) => k !== me.item.k); }    // comes back later this session
    }
  }
  const past = me.first && me.item.m && s === me.item.s ? me.item.m : (index().errors.get(key(s)) || [])[0];
  const same = past && past.u === uci;
  const habit = me.first && me.item.played ? me.item.played[san] || 0 : +!!same;
  me.result = { ...g, uci, san, pass, took, past, same, habit,
    line: g.pv ? sanLine(s, g.pv) : past && past.best && past.bu.split(' ')[0] === g.best ? past.best : g.best ? R.san(s.b, g.best) : '',
    refute: pass ? [] : same ? past.ru.split(' ').filter(Boolean) : g.reply || [] };
  me.phase = 'result';
  draw();
  if (!pass && !me.result.refute.length && g.drop != null) {
    // Graded from saved evaluations, which don't include a line for this move.
    const e = await engine(me.shown);
    if (run === me && me.phase === 'result' && e) { me.result.refute = e.pv; draw(); }
  }
}

function proceed() {
  const { result } = run;
  advance(result.uci, result.san);
  run.moves++;
  run.first = run.mode === 'lines';
  run.retry = false;
  run.slipped = false;
  const over = run.mode === 'lines' ? run.path.length > R.DATA.moves * 2 || run.offBook >= 3 : run.moves > FOLLOW_UPS;
  if (!legal(run.s).length) finish(inCheck(run.s.b, run.s.w) ? 'Checkmate.' : 'Stalemate.');
  else if (over) finish(run.mode === 'lines' ? 'End of the line.' : 'Position complete.');
  else theirTurn();
}

function finish(text) {
  clearInterval(timer);
  run.phase = 'over';
  run.view = null;
  run.note = text;
  run.result = null;
  draw();
}

// ---------- display ----------
function draw() {
  keep();
  if (R.tab() !== 'drill') return;    // paused: another tab is using the board
  showAddress();
  const { phase, item, result: r } = run, locked = phase === 'move' && Date.now() < run.unlock;
  const past = run.view === null ? null : run.path[run.view];
  const shown = past ? past.s : phase === 'grading' || phase === 'result' ? run.shown : run.s, arrows = [];
  if (!past && r && !r.pass && r.refute.length) arrows.push([r.refute[0], R.RED]);
  const dots = phase === 'move' && run.sel >= 0 ? legal(run.s).filter((u) => R.sq(u) === run.sel).map((u) => R.sq(u.slice(2))) : [];
  R.drawBoard(shown.b, { flip: !run.me, last: past ? past.uci : run.last, arrows, sel: run.sel, dots });

  const wrong = item.played && Object.entries(item.played).sort((a, b) => b[1] - a[1]);
  let html = `<p class="muted">${run.mode === 'lines' ? esc(item.label) : `${esc(item.g.name)}, ${R.date(item.g.t)}, ${item.g.tc}`}. ${run.done ? `${run.right} of ${run.done} right this session` : ''}</p>
    <p class="line moves">${run.path.slice(1).map(({ san }, i) => `${i % 2 === 0 ? `${i / 2 + 1}. ` : ''}<button data-look="${i + 1}" class="${viewed() === i + 1 ? 'cur' : ''}">${esc(san)}</button>`).join(' ')}</p>`;
  if (phase !== 'result' && run.note) html += `<p>${esc(run.note)}</p>`;
  if (phase === 'move') {
    const ask = run.first && run.mode === 'punish' ? `You had a ${item.m.wb}% win chance here. Find the move that keeps it.`
      : run.first && run.mode === 'mistakes' && !item.extra ? `You went wrong here. Find a better move.`
      : run.slipped ? 'Your opponent just slipped. Punish it.' : 'Your move.';
    html += `<h2>${run.me ? 'White' : 'Black'} to play. ${ask}</h2>`;
    if (locked) html += `<div class="think"><b id="drill-count">${Math.ceil((run.unlock - Date.now()) / 1000)}</b><div>Before you move:<ul>
      <li>What does their last move attack?</li><li>Checks, captures and threats, for both sides</li><li>Is the square you're moving to safe?</li></ul></div></div>`;
  } else if (phase === 'wait') html += '<h2>Opponent is replying…</h2>';
  else if (phase === 'grading') html += '<h2>Checking…</h2>';
  else if (phase === 'result') {
    if (r.drop == null) html += `<h2>${esc(r.san)}: can't grade this one</h2><p>It isn't in your games, and the engine isn't reachable. Start the app server to check any move.${r.line ? ` The saved best move is <b>${esc(r.line)}</b>.` : ''}</p>`;
    else if (r.pass) html += `<h2 class="good">${esc(r.san)}: ${r.exact ? 'the best move' : 'good'}</h2>${r.exact || !r.line ? '' : `<p>${r.drop < NOTE ? 'Nearly as strong as the best move' : `It gives up ${Math.round(r.drop)} points`}. The engine's first choice is <b>${esc(r.line)}</b>.</p>`}`;
    else {
      html += `<h2 class="bad">${esc(r.san)}: gives up ${Math.round(r.drop)} points of win chance${r.habit > 1 ? `, and you've played it here ${r.habit} times` : r.habit ? ', and it is what you played in the game' : ''}</h2>`;
      if (r.refute.length) html += `<p>They answer <b>${esc(sanLine(run.shown, r.refute))}</b>${r.same ? ` (${esc(r.past.theme)}${r.past.seen ? ', already threatened before you moved' : ''})` : ''}.</p>`;
      if (run.reveal) html += `<p>Better: <b>${esc(r.line)}</b></p>`;
    }
    if (run.first && wrong && (r.pass || run.reveal)) html += `<p class="muted">In your games you played ${wrong.slice(0, 3).map(([m, n]) => `${esc(m)}${n > 1 ? ` (${n} times)` : ''}`).join(', ')} here.</p>`;
    html += `<p class="muted">You took ${r.took.toFixed(1)}s${run.first && item.m && item.m.sec != null ? `. In the game: ${item.m.sec}s` : ''}.</p>`;
  }
  const b = (act, label, primary) => `<button class="glass-btn ${primary ? 'primary' : ''}" data-do="${act}">${label}</button>`;
  let acts = '';
  if (phase === 'result') {
    if (r.pass) acts = b('proceed', 'Continue', true);
    else acts = b('retry', 'Try again', true) + (r.drop == null || run.reveal ? '' : b('reveal', 'Show better move'));
  }
  if (phase === 'over' || phase === 'result' || phase === 'move') acts += b('next', run.mode === 'lines' ? 'New game' : phase === 'over' ? 'Next position' : 'Skip', phase === 'over');
  if (item.g) acts += b('game', 'See the game');
  // Every move so far, opening at the position on the board.
  acts += `<a class="glass-btn" href="${esc(Bookmarks.analyzerUrl({ ...place(), drill: true }))}" target="chess-analyzer">Analyze</a>` + b('bookmark', 'Bookmark');
  $('drill-nav').innerHTML = `<button class="glass-btn" data-step="-1" aria-label="Back one move" ${viewed() ? '' : 'disabled'}>←</button>
    <button class="glass-btn" data-step="1" aria-label="Forward one move" ${past ? '' : 'disabled'}>→</button>`
    + (canPlayFrom() ? '<button class="glass-btn primary" data-replay="1">Play from here</button>' : '')
    + (past ? '<button class="glass-btn" data-look="">Back to current</button>' : '');
  $('drill-view').innerHTML = html + `<p class="acts">${acts}${b('stop', 'End')}</p>`;
}

// ---------- events ----------
function stop() { run = null; forget(); setup(); }

const ACTIONS = {
  start: begin, proceed, stop,
  next: () => next(),
  reveal: () => { run.reveal = true; draw(); },
  bookmark: () => Bookmarks.edit(place()),
  retry: () => { run.retry = true; run.last = null; myTurn(); },
  game: () => { const { g, ply } = run.item; R.goTab('games'); R.open(g, ply); },
};

$('drill').addEventListener('click', (e) => {
  const d = e.target.closest('button') ? e.target.closest('button').dataset : {};
  if (d.mode) { opts.mode = d.mode; setup(); }
  else if (d.linePick) { opts.line = +d.linePick; setup(); }
  else if (d.do) { if (d.do === 'next' || d.do === 'proceed' || d.do === 'start') { if (run) run.reveal = false; } ACTIONS[d.do](); }
});
function navClick(e) {
  const d = e.target.closest('button') ? e.target.closest('button').dataset : {};
  if (!run) return;
  if (d.step) look(viewed() + +d.step);
  else if ('look' in d) look(d.look ? +d.look : null);
  else if (d.replay) playFrom(run.view);
}
$('drill').addEventListener('click', navClick);
$('drill-nav').addEventListener('click', navClick);
document.addEventListener('keydown', (e) => {
  if (!run || R.tab() !== 'drill' || e.target.matches('input, select, textarea') || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  look(viewed() + (e.key === 'ArrowLeft' ? -1 : 1));
});
$('drill').addEventListener('change', (e) => { if (e.target.id === 'drill-think') opts.think = +e.target.value; });

// Click a piece then a square, or drag.
function squareAt(e) {
  const box = $('rboard').getBoundingClientRect();
  const x = Math.floor(8 * (e.clientX - box.left) / box.width), y = Math.floor(8 * (e.clientY - box.top) / box.height);
  if (x < 0 || x > 7 || y < 0 || y > 7) return -1;
  return run.me ? y * 8 + x : 63 - (y * 8 + x);
}
const ready = () => run && R.tab() === 'drill' && run.phase === 'move' && run.view === null && Date.now() >= run.unlock;

function moveTo(to) {
  const u = legal(run.s).find((x) => R.sq(x) === run.sel && R.sq(x.slice(2)) === to);
  if (u) tryMove(u);
  return !!u;
}

$('rboard').addEventListener('pointerdown', (e) => {
  if (!ready()) return;
  e.preventDefault();
  const i = squareAt(e);
  if (run.sel >= 0 && moveTo(i)) return;
  const p = run.s.b[i];
  run.sel = p && p !== '.' && white(p) === run.me ? i : -1;
  draw();
});
window.addEventListener('pointermove', (e) => {
  if (!e.buttons || !ready() || run.sel < 0) return;
  const svg = $('rboard').querySelector('svg'), piece = svg.querySelector(`[data-sq="${run.sel}"]`), box = svg.getBoundingClientRect();
  if (svg.lastChild !== piece) svg.append(piece);    // draw it above the others
  piece.setAttribute('x', 80 * (e.clientX - box.left) / box.width - 4.2);
  piece.setAttribute('y', 80 * (e.clientY - box.top) / box.height - 4.2);
  $('rboard').classList.add('dragging');
});
function drop(e) {
  $('rboard').classList.remove('dragging');
  if (!ready() || run.sel < 0) return;
  const i = e.type === 'pointerup' ? squareAt(e) : -1;
  if (i < 0 || i === run.sel || !moveTo(i)) draw();    // not a move: put the piece back
}
window.addEventListener('pointerup', drop);
window.addEventListener('pointercancel', drop);

// Switching tabs pauses the drill: its position is kept and time away isn't counted.
let leftAt = 0;
function enter() {
  $('drill-back').hidden = true;
  if (!run) { setup(); return; }
  if (leftAt && run.phase === 'move') {
    const away = Date.now() - Math.max(leftAt, run.since);
    run.since += away;
    run.unlock += away;
    startTimer();
  }
  leftAt = 0;
  draw();
}
function leave() {
  leftAt = Date.now();
  clearInterval(timer);
  $('drill-back').hidden = !run;
}

// Looking at another browser tab, such as the analyzer, pauses it too.
document.addEventListener('visibilitychange', () => {
  if (run && R.tab() === 'drill') (document.hidden ? leave : enter)();
});

// The position being drilled, for the chat.
const current = () => run && (run.item.g ? { g: run.item.g, ply: run.from, then: run.path.slice(run.from + 1).map((x) => x.san) }
  : { g: null, ply: 0, then: run.path.slice(1).map((x) => x.san) });

window.Drill = { enter, leave, current };
loadProgress();
})();
