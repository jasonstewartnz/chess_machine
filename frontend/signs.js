// Warning signs that a position may hold a tactic, for both sides. Used by the drill's "Spot the signs" mode.
// A sign is { kind, white, text, at: squares to mark, line: [from, to] or null }. white: which side it is a problem for.
(() => {
const R = window.Review;
if (!R) return;

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const KINDS = { loose: 'Loose piece', line: 'Two on a line', king: 'Exposed king', change: 'Something just changed' };
const HINTS = {
  loose: 'A knight, bishop or rook that nothing defends, or any piece that can be taken for a gain.',
  line: 'Two pieces on one file, rank or diagonal, where a bishop, rook or queen can aim through both.',
  king: 'With queens still on, a king that has lost pawns in front of it or has left its back rank.',
  change: 'The last move took something, made a new attack, opened a line, or stopped defending a piece.',
};
const white = (p) => p !== '.' && p === p.toUpperCase();
const val = (p) => VAL[p.toLowerCase()];
const name = (i) => 'abcdefgh'[i % 8] + (8 - (i >> 3));
const piece = (b, i) => `${name(i)} ${NAMES[b[i].toLowerCase()]}`;
const slides = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] };
slides.q = [...slides.b, ...slides.r];

// Squares of the pieces on either side that attack or defend a square.
function reach(b, sq) {
  const by = { true: [], false: [] };
  b.forEach((p, i) => { if (p !== '.' && i !== sq && R.attacks(b, i).includes(sq)) by[white(p)].push(i); });
  return by;
}

function looseSigns(b) {
  const out = [];
  b.forEach((p, i) => {
    const kind = p.toLowerCase();
    if (p === '.' || kind === 'k') return;
    const by = reach(b, i), foes = by[!white(p)], friends = by[white(p)];
    const cheaper = foes.some((f) => val(b[f]) < val(p));
    const cornered = kind === 'r' && [0, 7, 56, 63].includes(i);    // a rook that hasn't moved is rarely a target
    if (foes.length && !friends.length) out.push({ i, text: `The ${piece(b, i)} is attacked and undefended`, hit: true });
    else if (cheaper) out.push({ i, text: `The ${piece(b, i)} is attacked by a cheaper piece`, hit: true });
    else if (!friends.length && !'pq'.includes(kind) && !cornered) out.push({ i, text: `The ${piece(b, i)} is undefended` });
  });
  return out.map(({ i, text, hit }) => ({ kind: 'loose', white: white(b[i]), text, at: [i], line: null, hit: !!hit }));
}

// A long-range piece with something worth hitting behind the first piece in its way.
function lineSigns(b) {
  const out = [];
  b.forEach((p, i) => {
    const steps = slides[p.toLowerCase()];
    if (!steps) return;
    for (const [dx, dy] of steps) {
      const hit = [];
      for (let x = i % 8 + dx, y = (i >> 3) + dy; x >= 0 && x < 8 && y >= 0 && y < 8 && hit.length < 2; x += dx, y += dy) if (b[y * 8 + x] !== '.') hit.push(y * 8 + x);
      const [a, z] = hit;
      if (z === undefined || white(b[z]) === white(p) || b[a].toLowerCase() === 'p' || b[z].toLowerCase() === 'p') continue;
      const worth = val(b[z]) > val(p) || !reach(b, z)[white(b[z])].length;
      if (!worth) continue;
      const mine = white(b[a]) === white(p);
      if (mine && R.attacks(b, a).includes(z)) continue;    // it already attacks the target itself
      const text = mine ? `The ${piece(b, i)} attacks the ${piece(b, z)} if the ${piece(b, a)} moves away`
        : b[a].toLowerCase() === 'k' ? `The ${piece(b, i)} hits the king, with the ${piece(b, z)} behind it`
        : `The ${piece(b, i)} looks through the ${piece(b, a)} to the ${piece(b, z)}`;
      out.push({ kind: 'line', white: white(b[z]), text, at: [a, z], line: [i, z] });
    }
  });
  return [...out, ...lineUps(b, out)];
}

// Two valuable pieces lined up, with a long-range piece one safe move from pinning or skewering them.
function lineUps(b, already) {
  const out = [];
  b.forEach((p, i) => {
    const steps = slides[p.toLowerCase()];
    if (!steps || p.toLowerCase() === 'q') return;
    for (const t of R.attacks(b, i)) {
      if (b[t] !== '.') continue;
      const c = R.play(b, name(i) + name(t)), by = reach(c, t), guards = by[!white(p)];
      if (guards.length && (!by[white(p)].length || guards.some((g) => val(c[g]) < val(p)))) continue;    // they would just take it
      for (const [dx, dy] of steps) {
        const hit = [];
        for (let x = t % 8 + dx, y = (t >> 3) + dy; x >= 0 && x < 8 && y >= 0 && y < 8 && hit.length < 2; x += dx, y += dy) if (c[y * 8 + x] !== '.') hit.push(y * 8 + x);
        const [a, z] = hit;
        if (z === undefined || [a, z].some((q) => white(c[q]) === white(p) || val(c[q]) <= val(p))) continue;
        if ([...already, ...out].some((s) => s.at.includes(a) && s.at.includes(z))) continue;
        out.push({ kind: 'line', white: white(c[z]), text: `The ${piece(c, a)} and ${piece(c, z)} are lined up, and the ${piece(b, i)} can get at them from ${name(t)}`, at: [a, z], line: [t, z] });
      }
    }
  });
  return out;
}

function kingSigns(b) {
  const out = [];
  for (const w of [true, false]) {
    const k = b.indexOf(w ? 'K' : 'k'), x = k % 8, y = k >> 3, up = w ? -1 : 1, home = y === (w ? 7 : 0), own = w ? 'P' : 'p';
    if (!b.some((p) => p !== '.' && white(p) !== w && p.toLowerCase() === 'q')) continue;    // little to fear without queens
    const files = [x - 1, x, x + 1].filter((f) => f >= 0 && f < 8);
    const pawn = (f, n) => Array.from({ length: n }, (_, j) => y + up * (j + 1)).some((r) => r >= 0 && r < 8 && b[r * 8 + f] === own);
    const side = `${w ? 'White' : 'Black'}'s king`;
    let text = '';
    if (!home) text = `${side} has left its back rank`;
    else if (x >= 3 && x <= 5) { if (!pawn(x, 6)) text = `${side} is in the middle with no pawn in front of it`; }
    else if (files.filter((f) => !pawn(f, 2)).length) {
      const gap = files.filter((f) => !pawn(f, 2)).map((f) => 'abcdefgh'[f]);
      text = `${side} has no pawn cover on the ${gap.join(' and ')} file${gap.length > 1 ? 's' : ''}`;
    }
    if (text) out.push({ kind: 'king', white: w, text, at: [k], line: null });
  }
  return out;
}

const same = (s) => `${s.kind}${s.at}${s.line}`;

// What the last move did: prev is the board before it.
function changeSigns(b, prev, last, san, now) {
  if (!last) return [];
  const from = R.sq(last), to = R.sq(last.slice(2)), mover = white(b[to]), out = [];
  const old = new Set([...looseSigns(prev), ...lineSigns(prev)].map(same));
  const add = (text, at, line = null, side = !mover) => out.push({ kind: 'change', white: side, text: `${san} ${text}`, at, line });
  if (prev[to] !== '.') add(`captured on ${name(to)}`, [to]);
  const hits = R.attacks(b, to).filter((t) => b[t] !== '.' && white(b[t]) !== mover && b[t].toLowerCase() !== 'k'
    && !R.attacks(prev, from).includes(t) && (val(b[t]) > val(b[to]) || !reach(b, t)[!mover].length));
  if (hits.length) add(`attacks the ${hits.map((t) => piece(b, t)).join(' and the ')}`, hits);
  for (const s of now) {
    if (s.kind === 'king' || old.has(same(s)) || s.at.includes(to)) continue;
    if (s.kind === 'line' && b[s.line[0]] !== '.' && s.line[0] !== to) add(`opened a line: ${s.text[0].toLowerCase()}${s.text.slice(1)}`, s.at, s.line, s.white);
    else if (s.kind === 'loose' && s.white === mover) add(`left the ${piece(b, s.at[0])} without enough cover`, s.at, null, mover);
  }
  return out;
}

function find(b, prev, last, san) {
  const now = [...looseSigns(b).sort((x, y) => y.hit - x.hit), ...lineSigns(b), ...kingSigns(b)];
  return [...now, ...(prev ? changeSigns(b, prev, last, san, now) : [])];
}

const material = (b, w) => b.reduce((n, p) => n + (p === '.' || p.toLowerCase() === 'k' ? 0 : white(p) === w ? val(p) : -val(p)), 0);

// What a line wins for the side that starts it, in pawns, and the squares it takes on. null: it stops in the middle of an exchange.
function wins(b, line) {
  const w = white(b[R.sq(line[0] || 'a1')]), before = material(b, w), hot = [];
  let n = 0, took = false;
  for (; n < line.length && (n < 6 || took || b[R.sq(line[n].slice(2))] !== '.'); n++) {
    const to = R.sq(line[n].slice(2));
    took = b[to] !== '.';
    if (took && n % 2 === 0) hot.push(to);
    b = R.play(b, line[n]);
  }
  return { gain: took && n === line.length ? null : material(b, w) - before, hot, n };
}

window.Signs = { KINDS, HINTS, find, wins };
})();
