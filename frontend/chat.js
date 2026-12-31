// Chat about the games on the review page. Claude calls the tools below, which only read
// data already computed by scripts/analyze_games.py; it is told never to analyze positions itself.
(() => {
const R = window.Review;
if (!R) return;
const $ = (id) => document.getElementById(id);

const MODEL = 'claude-sonnet-5-6';
const MAX_TOKENS = 8000;    // includes the model's thinking
const MAX_ROUNDS = 10;      // tool rounds per question

// Must stay identical for a whole conversation (the API rejects edited history),
// so anything that changes, like the filters, goes in the user message instead.
const SYSTEM = `You are the chess coach inside a player's game review app. The player is "${R.DATA.user}" on chess.com. Address them as "you".

Data: ${R.GAMES.length} games, ${R.date(R.GAMES[R.GAMES.length - 1].t)} to ${R.date(R.GAMES[0].t)}. Stockfish checked the first ${R.DATA.moves} moves of every game. Nothing later in a game has been analyzed.

Accuracy rules:
- Do not work out chess yourself. Every move, line, evaluation, threat and statistic you state must come from a tool result in this conversation. You may explain in words why a returned line works, using the position returned with it.
- If the tools don't cover something, say so plainly.
- vs_elo is score minus what the ratings predict, in points, and margin is its 95% margin. Only call an opening strong or weak when vs_elo is larger than the margin. Say when a sample is small.
- points_given_up is win probability lost against the engine's best move.
- Tactic themes are assigned by simple rules and are sometimes wrong. "Positional" is a catch-all.

Tools: filters you leave out follow the page's current filters, which each message states. Pass "all" to ignore one. Wherever a tool takes a game, you can also pass its chess.com ID, the long number in a chess.com link or in one of this app's links.

Links: the player may paste a link from this app, such as /drill?game=ID&ply=N or /games?game=ID&ply=N. You don't need to open it: the page message says which position it is. Look that position up with get_position, or with explore_line when only its moves are given.

Show positions: whenever you mention a specific position or mistake, link it as [short label](pos:GAME:PLY) using the game and ply values from tool results, for example [3.fxe5](pos:120:4). Clicking it opens the replay board there. Use show_on_board only when asked to show something, or for the one position the answer centers on.

Style: direct and short. Lead with the answer. Plain sentences and short bullets, with bold for the key point. No headings or tables. When giving advice, say what to play instead or what to check before moving.`;

const FILTERS = {
  color: { type: 'string', enum: ['white', 'black', 'all'], description: 'Color the player had.' },
  time_control: { type: 'string', enum: ['bullet', 'blitz', 'rapid', 'daily', 'all'] },
  opening: { type: 'string', description: 'Opening family or part of a variation name, e.g. "King\'s Gambit", or "all".' },
  since: { type: 'string', description: 'First date, YYYY-MM-DD, or "all" to ignore the page\'s dates.' },
  until: { type: 'string', description: 'Last date, YYYY-MM-DD.' },
  result: { type: 'string', enum: ['won', 'lost', 'drawn', 'all'] },
};
const tool = (name, description, properties, required = []) => ({ name, description, input_schema: { type: 'object', properties, required } });

const TOOLS = [
  tool('get_stats', 'Results and opening mistake rates, for all matching games together and split by a grouping.',
    { ...FILTERS, group_by: { type: 'string', enum: ['opening', 'variation', 'color', 'time_control', 'year', 'month', 'none'] },
      sort: { type: 'string', enum: ['games', 'best', 'worst'], description: 'Order by games (default) or by vs_elo.' },
      min_games: { type: 'integer', description: 'Hide smaller groups. Default 5.' }, limit: { type: 'integer', description: 'Default 15.' } }),
  tool('get_repeated_mistakes', 'Inaccurate moves the player keeps making in the same opening position, ranked by how often times how costly.',
    { ...FILTERS, min_points: { type: 'number', description: 'Least win probability lost per time. Default 5; 15 is a blunder.' }, limit: { type: 'integer', description: 'Default 10.' } }),
  tool('get_blunders', 'Opening blunders grouped by the tactic that punished them, with how many were already threatened, typical time spent, and example positions.',
    { ...FILTERS, theme: { type: 'string', description: 'Only this theme, as named in an earlier result.' }, limit: { type: 'integer', description: 'Number of examples. Default 8.' } }),
  tool('explore_line', 'What happens after a sequence of moves from the start: results and engine evaluation for each move played next.',
    { ...FILTERS, moves: { type: 'array', items: { type: 'string' }, description: 'Moves in standard notation, both sides, e.g. ["e4","e5","f4"]. Empty for the first move.' } }, ['moves']),
  tool('get_position', 'One position in one game: evaluation, engine move, and if the player erred there, the threat, best line and punishment. Leave out game and ply for the position on the board now.',
    { game: { type: 'integer', description: 'A game value from a tool result, or a chess.com game ID.' }, ply: { type: 'integer', description: 'Half-moves already played.' } }),
  tool('show_on_board', 'Open a position on the replay board beside the chat.',
    { game: { type: 'integer' }, ply: { type: 'integer' }, show_threats: { type: 'boolean', description: 'Turn on arrows for the threat and best move.' } }, ['game', 'ply']),
];

// ---------- tools ----------
const round = (x) => Math.round(x * 10) / 10;
const clamp = (n, d, max) => Math.min(max, Math.max(1, Number.isInteger(n) ? n : d));

function gamesFor(input) {
  const f = R.currentFilters();
  if (input.color) f.color = { white: 'w', black: 'b' }[input.color] || '';
  if (input.time_control) f.tc = input.time_control === 'all' ? '' : input.time_control;
  if (input.since) { f.from = 0; if (input.since !== 'all') f.from = day(input.since, 'T00:00'); else f.to = Infinity; }
  if (input.until && input.until !== 'all') f.to = day(input.until, 'T23:59:59');
  if (input.opening) f.fam = '';
  let gs = R.select(f);
  if (input.opening && input.opening !== 'all') {
    const q = input.opening.toLowerCase();
    const exact = gs.filter((g) => g.fam.toLowerCase() === q);
    gs = exact.length ? exact : gs.filter((g) => g.name.toLowerCase().includes(q) || g.fam.toLowerCase().includes(q));
  }
  if (input.result && input.result !== 'all') gs = gs.filter((g) => g.res === { won: 1, lost: 0, drawn: 0.5 }[input.result]);
  if (!gs.length) throw new Error('No games match. Loosen the filters, or call get_stats with opening "all" to see opening names.');
  return gs;
}

function day(s, time) {
  const t = new Date(s + time).getTime() / 1000;
  if (Number.isNaN(t)) throw new Error(`Bad date: ${s}`);
  return t;
}

function row(gs) {
  const s = R.stats(gs);
  return { games: s.n, score_pct: round(s.score), vs_elo: round(s.diff), margin: s.n > 7 ? round(s.err) : 'too few games',
    lost_material_pct: round(s.loss), blundered_pct: round(s.bl) };
}

const bestAt = (g, ply) => (g.bests[ply] && g.bests[ply] !== '-' ? R.san(R.boardAt(g.ucis, ply), g.bests[ply]) : null);
const lineTo = (g, ply) => R.numbered(g.sans.slice(0, ply)) || 'starting position';
const ref = (g, ply) => ({ game: R.GAMES.indexOf(g), ply });

const byId = (id) => R.GAMES.find((g) => Bookmarks.gameId(g) === String(id));

function getGame(input) {
  const g = R.GAMES[input.game] || byId(input.game);
  if (!g) throw new Error(`No game ${input.game} in the player's analyzed games.`);
  if (!Number.isInteger(input.ply) || input.ply < 0 || input.ply > g.ucis.length) throw new Error(`ply must be 0 to ${g.ucis.length} for this game.`);
  return g;
}

const RUN = {
  get_stats(input) {
    const gs = gamesFor(input);
    const by = { opening: (g) => g.fam, variation: (g) => g.name, color: (g) => (g.c === 'w' ? 'white' : 'black'), time_control: (g) => g.tc,
      year: (g) => new Date(g.t * 1000).getFullYear(), month: (g) => new Date(g.t * 1000).toISOString().slice(0, 7) }[input.group_by];
    const out = { total: row(gs) };
    if (by) {
      const min = clamp(input.min_games, 5, 1e6);
      const rows = [...R.groupBy(gs, by)].filter(([, x]) => x.length >= min).map(([name, x]) => ({ name, ...row(x) }));
      const time = input.group_by === 'year' || input.group_by === 'month';
      rows.sort(time ? (a, b) => (a.name < b.name ? 1 : -1) : input.sort === 'best' ? (a, b) => b.vs_elo - a.vs_elo : input.sort === 'worst' ? (a, b) => a.vs_elo - b.vs_elo : (a, b) => b.games - a.games);
      const limit = clamp(input.limit, 15, 50);
      out.groups = rows.slice(0, limit);
      if (rows.length > limit) out.groups_not_shown = rows.length - limit;
    }
    return out;
  },

  get_repeated_mistakes(input) {
    const gs = gamesFor(input);
    const rows = R.repeated(gs, input.min_points || 5);
    return { games: gs.length, repeated: rows.slice(0, clamp(input.limit, 10, 30)).map((x) => {
      const m = x.g.m.find((y) => y.p === x.i);
      return { ...ref(x.g, x.i), color: x.g.c === 'w' ? 'white' : 'black', position_after: lineTo(x.g, x.i), played: x.g.sans[x.i], times: x.n, times_position_reached: x.reached,
        points_given_up: round(x.drop), engine_move: bestAt(x.g, x.i), ...(m && { best_line: m.best, punished_by: m.ref, theme: m.theme }) };
    }) };
  },

  get_blunders(input) {
    const gs = gamesFor(input);
    const all = gs.flatMap((g) => g.m.filter((m) => m.kind === 'allowed').map((m) => ({ g, m })));
    const list = input.theme ? all.filter((x) => x.m.theme.toLowerCase() === input.theme.toLowerCase()) : all;
    const median = (v) => (v.length ? v.sort((a, b) => a - b)[v.length >> 1] : null);
    return { games: gs.length, blunders: all.length,
      themes: [...R.groupBy(all, (x) => x.m.theme)].sort((a, b) => b[1].length - a[1].length).map(([theme, x]) => ({ theme, count: x.length,
        already_threatened_pct: Math.round(100 * x.filter((y) => y.m.seen).length / x.length), median_seconds_spent: median(x.map((y) => y.m.sec).filter((s) => s != null)) })),
      most_recent_examples: list.slice(0, clamp(input.limit, 8, 25)).map(({ g, m }) => ({ ...ref(g, m.p), date: R.date(g.t), opening: g.name, played: R.numbered([m.s], m.p), theme: m.theme,
        points_given_up: m.d, best_line: m.best, punished_by: m.ref, already_threatened: m.seen, seconds_spent: m.sec })) };
  },

  explore_line(input) {
    const path = (input.moves || []).map((s) => s.replace(/^\d+\.+\s*/, '').replace(/[!?]+$/, ''));
    const all = gamesFor(input).filter((g) => path.every((s, i) => g.sans[i] && g.sans[i].replace(/[+#]/, '') === s.replace(/[+#]/, '')));
    if (!all.length) throw new Error('No matching games reached that line.');
    const d = path.length, out = { line: R.numbered(path) || 'starting position' };
    for (const c of ['w', 'b']) {
      const gs = all.filter((g) => g.c === c);
      if (!gs.length) continue;
      const mine = (d % 2 === 0) === (c === 'w'), sign = c === 'w' ? 1 : -1;
      out[c === 'w' ? 'as_white' : 'as_black'] = { ...row(gs), ...ref(gs[0], d), whose_move: mine ? 'player' : 'opponent', engine_move: bestAt(gs[0], d),
        next_moves: [...R.groupBy(gs.filter((g) => g.sans.length > d), (g) => g.sans[d])].sort((a, b) => b[1].length - a[1].length).slice(0, 12).map(([move, x]) => {
          const g = x[0], ev = g.ev[d + 1], prev = g.ev[d], me = mine && g.mine.find((y) => y.i === d);
          return { move, ...row(x), your_win_chance_after: ev == null ? null : round(R.winProb(sign * ev)),
            ...(me && prev != null && ev != null && { points_given_up: Math.max(0, round(me.drop)) }), ...ref(g, d + 1) };
        }) };
    }
    return out;
  },

  get_position(input) {
    const now = R.current();
    if (now.in_engine_line && input.game == null) throw new Error('The board is showing an engine line, not a game position. Ask the player to press "Back to game".');
    const at = input.game == null ? now : input;
    const g = getGame(at), { ply } = at, board = R.boardAt(g.ucis, ply), sign = g.c === 'w' ? 1 : -1;
    const m = g.m.find((x) => x.p === ply), last = g.m.find((x) => x.p === ply - 1), me = g.mine.find((x) => x.i === ply);
    const rows = [];
    for (let i = 0; i < 64; i += 8) rows.push(board.slice(i, i + 8).join('').replace(/\.+/g, (s) => s.length));
    const name = (i) => board[i] + 'abcdefgh'[i % 8] + (8 - (i >> 3));
    return { ...ref(g, ply), opening: g.name, date: R.date(g.t), opponent_rating: g.or, result: { 1: 'won', 0: 'lost' }[g.res] || 'drawn', you_play: g.c === 'w' ? 'white' : 'black',
      moves_so_far: lineTo(g, ply), pieces_fen: rows.join('/'), to_move: ply % 2 === 0 ? 'white' : 'black', move_played_here: g.sans[ply] || null,
      your_win_chance: g.ev[ply] == null ? 'not analyzed' : round(R.winProb(sign * g.ev[ply])), engine_move: bestAt(g, ply),
      ...(me && me.drop >= 1 && { points_given_up_by_move_played: round(me.drop) }),
      ...(m && { mistake_here: { best_line: m.best, opponent_was_threatening: m.ts || null, punished_by: m.ref, theme: m.theme, already_threatened: m.seen, seconds_spent: m.sec } }),
      ...(last && { your_last_move_was_a_mistake: { played: last.s, should_have_played: last.best, punished_by: last.ref, theme: last.theme } }),
      loose_or_underprotected: R.loose(board).map(name) };
  },

  show_on_board(input) {
    const g = getGame(input);
    if (input.show_threats) R.setThreats(true);
    R.open(g, input.ply);
    return { shown: lineTo(g, input.ply) };
  },
};

const DOING = { get_stats: 'Checking results', get_repeated_mistakes: 'Finding repeated mistakes', get_blunders: 'Reviewing blunders', explore_line: 'Exploring the line', get_position: 'Reading the position', show_on_board: 'Setting up the board' };

function runTool(block) {
  try {
    if (!Object.hasOwn(RUN, block.name)) throw new Error(`Unknown tool ${block.name}`);
    return { type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(RUN[block.name](block.input || {})) };
  } catch (e) {
    return { type: 'tool_result', tool_use_id: block.id, content: String(e.message || e), is_error: true };
  }
}

// ---------- conversation ----------
let messages = [], abort = null;

// With a key of the player's own, the browser calls Claude directly, so the key never reaches
// the app server. Otherwise the server on this computer adds its key.
const KEY = 'chat-api-key';
const stored = (get) => { try { return get(); } catch { return null; } };
let key = stored(() => sessionStorage.getItem(KEY)) || stored(() => localStorage.getItem(KEY)) || '';
let serverReady = false;

async function ask(signal) {
  const headers = { 'content-type': 'application/json' };
  if (key) Object.assign(headers, { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' });
  const res = await fetch(key ? 'https://api.anthropic.com/v1/messages' : '/api/chat', { method: 'POST', signal, headers,
    ...(key && { credentials: 'omit', referrerPolicy: 'no-referrer' }),
    body: JSON.stringify({ model: MODEL, max_tokens: MAX_TOKENS, system: SYSTEM, tools: TOOLS, messages }) });
  const data = await res.json().catch(() => null);
  if (res.status === 401 && key) throw new Error("Anthropic didn't accept that API key. Forget it below and enter another.");
  if (!res.ok) throw new Error((data && data.error && data.error.message) || `The server returned ${res.status}.`);
  return data;
}

// A drill can leave the game it came from, and then only its moves identify the position.
function describePlace(g, ply, then) {
  if (g && !then.length) return `game ${R.GAMES.indexOf(g)}, ply ${ply} (after ${lineTo(g, ply)})`;
  return `the position after ${R.numbered([...(g ? g.sans.slice(0, ply) : []), ...then])}`;
}

// Links to this app, and chess.com game IDs, in what the player wrote.
function linked(text) {
  const out = [];
  for (const [url] of text.matchAll(/\/(?:drill|games)\?[^\s)\]>"]+/g)) {
    const q = new URLSearchParams(url.split('?')[1]), g = byId(q.get('game')), preset = R.PRESETS.find(([l]) => l === q.get('line'));
    const then = (q.get('then') || '').replace(/[+#]/g, ' ').split(' ').filter(Boolean), ply = Number(q.get('ply')) || 0;
    if (g && ply >= 0 && ply <= g.ucis.length) out.push(describePlace(g, ply, then));
    else if (preset) out.push(describePlace(null, 0, [...preset[2].split(' '), ...then]));
    else if (q.get('game')) out.push(`game ${q.get('game')}, which isn't among the analyzed games`);
  }
  if (!out.length) for (const [id] of text.matchAll(/\b\d{8,}\b/g)) if (byId(id)) out.push(`game ${R.GAMES.indexOf(byId(id))}, with no particular position`);
  return out;
}

function context(text) {
  const f = $('filters'), label = (id) => $(id).selectedOptions[0].textContent;
  const dates = $('f-period').value === 'custom' ? `${$('f-from').value || 'start'} to ${$('f-to').value || 'today'}` : label('f-period');
  const now = R.current(), drill = window.Drill && window.Drill.current(), links = linked(text);
  return `<page>Today: ${new Date().toDateString()}. Filters: ${label('f-color')}; ${label('f-tc')}; ${label('f-fam')}; ${dates}. `
    + `${now.in_engine_line ? 'Board: stepping through an engine line from' : 'Board:'} game ${now.game}, ply ${now.ply}.`
    + (drill ? ` Paused drill, which is what "this drill" means: ${describePlace(drill.g, drill.ply, drill.then)}.` : '')
    + (links.length ? ` Linked in the message below: ${links.join('; ')}.` : '') + '</page>';
}

async function send(text) {
  const start = messages.length;
  messages.push({ role: 'user', content: [{ type: 'text', text: context(text) }, { type: 'text', text }] });
  bubble('you', R.esc(text));
  const reply = bubble('claude', '<span class="muted">Thinking…</span>');
  const status = reply.firstChild;
  abort = new AbortController();
  busy(true);
  let said = '';
  const show = (extra = '') => { reply.innerHTML = markdown(said) + extra; if (extra) reply.append(status); scroll(); };
  try {
    for (let n = 0; ; n++) {
      const r = await ask(abort.signal);
      messages.push({ role: 'assistant', content: r.content });   // unchanged, thinking blocks included
      const words = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n').trim();
      if (words) said += (said ? '\n\n' : '') + words;
      const calls = r.content.filter((b) => b.type === 'tool_use');
      if (r.stop_reason !== 'tool_use' || !calls.length) {
        if (r.stop_reason === 'refusal') throw new Error('Claude declined to answer that.');
        if (r.stop_reason === 'max_tokens') {
          if (calls.length) throw new Error('The answer was cut off. Try a narrower question.');
          said += '\n\n*Cut off at the length limit.*';
        }
        if (!said) throw new Error('Claude returned no answer. Try again.');
        break;
      }
      if (n >= MAX_ROUNDS) throw new Error('That took too many lookups. Try a narrower question.');
      status.textContent = [...new Set(calls.map((c) => DOING[c.name] || c.name))].join(', ') + '…';
      show(' ');
      messages.push({ role: 'user', content: calls.map(runTool) });
    }
    show();
  } catch (e) {
    messages.length = start;   // drop the failed exchange; everything before it is untouched
    const why = e.name === 'AbortError' ? 'Stopped.' : e instanceof TypeError ? (key ? "Can't reach Claude. Check your connection." : "Can't reach the app server. Is it running?") : e.message;
    reply.innerHTML = `${markdown(said)}<p class="bad">${R.esc(why)}</p>`;
    if (!$('chat-input').value) $('chat-input').value = text;
  }
  abort = null;
  busy(false);
  scroll();
}

// ---------- display ----------
function markdown(text) {
  const inline = (s) => R.esc(s)
    .replace(/\[([^\]]+)\]\(pos:(\d+):(\d+)\)/g, (all, label, g, p) => (R.GAMES[g] && +p <= R.GAMES[g].ucis.length ? `<button class="pos" data-g="${g}" data-p="${p}">${label}</button>` : label))
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  let html = '', list = '';
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:([-*•])|\d+[.)])\s+(.*)/);
    const kind = item ? (item[1] ? 'ul' : 'ol') : '';
    if (kind !== list) { html += (list ? `</${list}>` : '') + (kind ? `<${kind}>` : ''); list = kind; }
    if (item) html += `<li>${inline(item[2])}</li>`;
    else if (line.trim()) html += /^#+\s/.test(line) ? `<p><b>${inline(line.replace(/^#+\s/, ''))}</b></p>` : `<p>${inline(line)}</p>`;
  }
  return html + (list ? `</${list}>` : '');
}

function bubble(who, html) {
  $('chat-empty').hidden = true;
  const el = document.createElement('div');
  el.className = `msg ${who}`;
  el.innerHTML = html;
  $('chat-log').append(el);
  scroll();
  return el;
}

const scroll = () => { $('chat-log').scrollTop = $('chat-log').scrollHeight; };
function busy(on) { $('chat-send').textContent = on ? 'Stop' : 'Send'; $('chat-new').disabled = on; }

function submit(text) {
  text = text.trim();
  if (!text || abort || !(key || serverReady)) return;
  $('chat-input').value = '';
  send(text);
}

$('chat-form').addEventListener('submit', (e) => { e.preventDefault(); if (abort) abort.abort(); else submit($('chat-input').value); });
$('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit($('chat-input').value); } });
$('chat-new').addEventListener('click', () => { messages = []; $('chat-log').querySelectorAll('.msg').forEach((m) => m.remove()); $('chat-empty').hidden = false; $('chat-input').focus(); });
$('chat').addEventListener('click', (e) => {
  const d = e.target.dataset;
  if (d.g) R.open(R.GAMES[d.g], +d.p);
  else if (d.ask) submit(d.ask);
});

function setup(problem = '') {
  const hosted = window.CHESS && window.CHESS.hosted;
  $('chat-setup').textContent = problem;
  $('chat-setup').hidden = !problem;
  $('chat-key').hidden = !!key || serverReady || !hosted;
  $('chat-key-set').hidden = !key;
  $('chat-form').hidden = !key && !serverReady;
}

$('chat-key').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chat-key-input').value.trim();
  if (!/^sk-ant-[\w-]{20,}$/.test(text)) { setup("That doesn't look like a Claude API key. They start with sk-ant-."); return; }
  key = text;
  $('chat-key-input').value = '';
  stored(() => ($('chat-key-keep').checked ? localStorage : sessionStorage).setItem(KEY, key));
  setup();
  $('chat-input').focus();
});
$('chat-key-forget').addEventListener('click', () => {
  key = '';
  stored(() => sessionStorage.removeItem(KEY));
  stored(() => localStorage.removeItem(KEY));
  setup();
});

if (window.CHESS && window.CHESS.hosted) setup();
else fetch('/api/chat').then((r) => r.json()).then((s) => { serverReady = s.ready; return s.ready ? '' : 'Set ANTHROPIC_API_KEY and restart the server to use chat.'; })
  .catch(() => 'Chat needs the app server. Start it and open http://localhost:8080/chat.')
  .then(setup);
})();
