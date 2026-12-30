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
  const evals = new Map(), replies = new Map(), errors = new Map();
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
        const bad = g.m.find((x) => x.p === i);
        if (bad) errors.set(k, [...(errors.get(k) || []), bad]);
      }
      s = step(s, g.ucis[i]);
    }
  }
  return (known = { evals, replies, errors });
}

const live = new Map();
async function engine(s) {
  const f = fen(s);
  if (!live.has(f)) {
    const r = await fetch('/analyze?fen=' + encodeURIComponent(f)).then((x) => (x.ok ? x.json() : null)).catch(() => null);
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
  if (R.tab() === 'drill') setup();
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
function problems(mode) {
  const items = new Map(), kind = mode === 'punish' ? 'missed' : 'allowed';
  const add = (g, i, d, m) => {
    const s = fromMoves(g.ucis, i), k = key(s);
    if (!items.has(k)) items.set(k, { k, s, g, ply: i, m, weight: 0, played: {} });   // games are newest first
    const it = items.get(k);
    it.weight += d * 0.5 ** ((Date.now() / 1000 - g.t) / 31536000);   // a year-old mistake counts half
    it.played[g.sans[i]] = (it.played[g.sans[i]] || 0) + 1;
  };
  for (const g of R.games()) {
    g.m.forEach((m) => { if (m.kind === kind) add(g, m.p, m.d, m); });
    // Habits just under the blunder line count too, if they cost enough to fail the drill.
    if (kind === 'allowed') g.mine.forEach((x) => { if (x.drop >= PASS && !g.m.some((m) => m.p === x.i)) add(g, x.i, x.drop, null); });
  }
  return [...items.values()].sort((a, b) => b.weight - a.weight);
}

function queue(mode) {
  const now = Date.now(), all = problems(mode), at = (x) => progress.items[x.k];
  const due = all.filter((x) => at(x) && at(x).due <= now).sort((a, b) => at(a).due - at(b).due);
  return { all, due, fresh: all.filter((x) => !at(x)), learned: all.filter((x) => at(x) && at(x).box >= 3).length };
}

// ---------- session ----------
const opts = { mode: 'mistakes', line: 1, think: 5 };
let run = null;     // the running drill, or null on the setup screen
let timer = null;

const MODES = { mistakes: 'My mistakes', punish: 'Missed punishments', lines: 'Opening lines' };

function setup() {
  clearInterval(timer);
  run = null;
  const q = opts.mode === 'lines' ? null : queue(opts.mode);
  const today = progress.days[new Date().toLocaleDateString('en-CA')];
  const about = { mistakes: 'Positions where you went wrong, most costly and most repeated first.',
    punish: 'Your opponent slipped and you let them off. Find the move that keeps the advantage.',
    lines: `Play an opening from the start. Replies are drawn from what your opponents really played, as often as they played it.` }[opts.mode];
  $('drill-view').innerHTML = `
    <div class="chips">${Object.entries(MODES).map(([k, l]) => `<button class="chip ${opts.mode === k ? 'on' : ''}" data-mode="${k}">${l}</button>`).join('')}</div>
    <p class="muted">${about}${q ? ' Uses the filters above.' : ''}</p>
    ${q ? `<p><b>${q.due.length}</b> to review, <b>${q.fresh.length.toLocaleString()}</b> new, <b>${q.learned}</b> learned${today ? `. Today: ${today.right} right, ${today.wrong} wrong` : ''}</p>`
      : `<div class="chips">${R.PRESETS.map(([l, c], i) => `<button class="chip ${opts.line === i ? 'on' : ''}" data-line-pick="${i}">${esc(l)} <span class="muted">${c === 'w' ? 'White' : 'Black'}</span></button>`).join('')}</div>`}
    <p>Think first: <select id="drill-think" class="glass-btn" aria-label="Seconds before you can move">${[0, 5, 10, 20].map((n) => `<option value="${n}" ${opts.think === n ? 'selected' : ''}>${n ? n + ' seconds' : 'Off'}</option>`).join('')}</select>
      <span class="muted">Locks the board at critical moments.</span></p>
    <p style="margin-top:1rem"><button class="glass-btn primary" data-do="start" ${q && !q.due.length && !q.fresh.length ? 'disabled' : ''}>Start</button></p>
    ${q && !q.due.length && !q.fresh.length ? '<p class="muted">Nothing left here. Change the filters, or come back when reviews are due.</p>' : ''}`;
  R.drawBoard(start().b, { flip: opts.mode === 'lines' && R.PRESETS[opts.line][1] === 'b' });
}

function begin() {
  run = { mode: opts.mode, done: 0, right: 0, items: [] };
  if (opts.mode !== 'lines') {
    const q = queue(opts.mode);
    run.items = [...q.due, ...q.fresh];
  }
  next();
}

function next() {
  let item, s, history = [];
  if (run.mode === 'lines') {
    const [label, c, path] = R.PRESETS[opts.line], g = R.GAMES.find((x) => x.s.startsWith(path + ' '));
    const n = path.split(' ').length;
    s = fromMoves(g.ucis, n);
    history = g.sans.slice(0, n);
    item = { label, me: c === 'w' };
  } else {
    item = run.items.shift();
    if (!item) { run = null; setup(); return; }
    ({ s } = item);
    history = item.g.sans.slice(0, item.ply);
    item.me = item.g.c === 'w';
  }
  Object.assign(run, { item, s, history, me: item.me, moves: 0, last: item.g && item.ply ? item.g.ucis[item.ply - 1] : null, first: true, note: '', retry: false });
  if (s.w === run.me) myTurn(); else theirTurn();
}

// Critical: I've blundered here before, or the opponent just slipped.
function critical() {
  const { errors } = index();
  return (run.first && run.mode !== 'lines') || errors.has(key(run.s)) || run.slipped;
}

function myTurn() {
  if (!legal(run.s).length) { finish(inCheck(run.s.b, run.s.w) ? 'Checkmate.' : 'Stalemate.'); return; }
  run.phase = 'move';
  run.sel = -1;
  run.result = null;
  run.since = Date.now();
  run.unlock = run.since + (critical() && !run.retry ? opts.think * 1000 : 0);
  clearInterval(timer);
  timer = setInterval(() => { if (Date.now() >= run.unlock) { clearInterval(timer); draw(); } else tick(); }, 200);
  draw();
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
  me.history = [...me.history, san];
  me.s = step(me.s, r.uci);
  me.last = r.uci;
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
  if (g.drop != null && me.first && !me.retry) {
    me.done++;
    if (pass) me.right++;
    if (me.mode !== 'lines') {
      record(me.item.k, pass);
      if (!pass) me.items.splice(3, 0, me.item);    // comes back a few positions later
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
  run.history = [...run.history, result.san];
  run.s = step(run.s, result.uci);
  run.moves++;
  run.first = run.mode === 'lines';
  run.retry = false;
  run.slipped = false;
  const over = run.mode === 'lines' ? run.history.length >= R.DATA.moves * 2 || run.offBook >= 3 : run.moves > FOLLOW_UPS;
  if (!legal(run.s).length) finish(inCheck(run.s.b, run.s.w) ? 'Checkmate.' : 'Stalemate.');
  else if (over) finish(run.mode === 'lines' ? 'End of the line.' : 'Position complete.');
  else theirTurn();
}

function finish(text) {
  clearInterval(timer);
  run.phase = 'over';
  run.note = text;
  run.result = null;
  draw();
}

// ---------- display ----------
function draw() {
  const { phase, item, result: r } = run, locked = phase === 'move' && Date.now() < run.unlock;
  const shown = phase === 'grading' || phase === 'result' ? run.shown : run.s, arrows = [];
  if (r && !r.pass && r.refute.length) arrows.push([r.refute[0], R.RED]);
  const dots = phase === 'move' && run.sel >= 0 ? legal(run.s).filter((u) => R.sq(u) === run.sel).map((u) => R.sq(u.slice(2))) : [];
  R.drawBoard(shown.b, { flip: !run.me, last: run.last, arrows, sel: run.sel, dots });

  const wrong = item.played && Object.entries(item.played).sort((a, b) => b[1] - a[1]);
  let html = `<p class="muted">${run.mode === 'lines' ? esc(item.label) : `${esc(item.g.name)}, ${R.date(item.g.t)}, ${item.g.tc}`}. ${run.done ? `${run.right} of ${run.done} right this session` : ''}</p>
    <p class="line">${esc(R.numbered(run.history))}</p>`;
  if (phase !== 'result' && run.note) html += `<p>${esc(run.note)}</p>`;
  if (phase === 'move') {
    const ask = run.first && run.mode === 'punish' ? `You had a ${item.m.wb}% win chance here. Find the move that keeps it.`
      : run.first && run.mode === 'mistakes' ? `You went wrong here. Find a better move.`
      : run.slipped ? 'Your opponent just slipped. Punish it.' : 'Your move.';
    html += `<h2>${run.me ? 'White' : 'Black'} to play. ${ask}</h2>`;
    if (locked) html += `<div class="think"><b id="drill-count">${Math.ceil((run.unlock - Date.now()) / 1000)}</b><div>Before you move:<ul>
      <li>What does their last move attack?</li><li>Checks, captures and threats, for both sides</li><li>Is the square you're moving to safe?</li></ul></div></div>`;
  } else if (phase === 'wait') html += '<h2>Opponent is replying…</h2>';
  else if (phase === 'grading') html += '<h2>Checking…</h2>';
  else if (phase === 'result') {
    if (r.drop == null) html += `<h2>${esc(r.san)}: can't grade this one</h2><p>It isn't in your games, and the engine isn't reachable. Start the app server to check any move.${r.line ? ` The saved best move is <b>${esc(r.line)}</b>.` : ''}</p>`;
    else if (r.pass) html += `<h2 class="good">${esc(r.san)}: ${r.exact ? 'the best move' : 'good'}</h2>${r.exact || r.drop < NOTE ? '' : `<p>It gives up ${Math.round(r.drop)} points. The engine prefers <b>${esc(r.line)}</b>.</p>`}`;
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
  $('drill-view').innerHTML = html + `<p class="acts">${acts}${b('stop', 'End')}</p>`;
}

// ---------- events ----------
const ACTIONS = {
  start: begin, proceed, stop: setup,
  next: () => next(),
  reveal: () => { run.reveal = true; draw(); },
  retry: () => { run.retry = true; run.last = null; myTurn(); },
  game: () => { const { g, ply } = run.item; setup(); R.goTab('games'); R.open(g, ply); },
};

$('drill').addEventListener('click', (e) => {
  const d = e.target.closest('button') ? e.target.closest('button').dataset : {};
  if (d.mode) { opts.mode = d.mode; setup(); }
  else if (d.linePick) { opts.line = +d.linePick; setup(); }
  else if (d.do) { if (d.do === 'next' || d.do === 'proceed' || d.do === 'start') { if (run) run.reveal = false; } ACTIONS[d.do](); }
});
$('drill').addEventListener('change', (e) => { if (e.target.id === 'drill-think') opts.think = +e.target.value; });

// Click a piece then a square, or drag.
function squareAt(e) {
  const box = $('rboard').getBoundingClientRect();
  const x = Math.floor(8 * (e.clientX - box.left) / box.width), y = Math.floor(8 * (e.clientY - box.top) / box.height);
  if (x < 0 || x > 7 || y < 0 || y > 7) return -1;
  return run.me ? y * 8 + x : 63 - (y * 8 + x);
}
const ready = () => run && R.tab() === 'drill' && run.phase === 'move' && Date.now() >= run.unlock;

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
window.addEventListener('pointerup', (e) => {
  if (!ready() || run.sel < 0) return;
  const i = squareAt(e);
  if (i >= 0 && i !== run.sel) moveTo(i);
});

window.Drill = { enter: () => { if (run) draw(); else setup(); } };
loadProgress();
})();
