// Bookmarks with notes, plus links between the pages. Loaded by both index.html and review.html.
//
// A place is { moves: [SAN], ply, game, title, flip } or, when the moves aren't known, { fen, ... }.
// game is the chess.com game ID. Bookmarks live in chesscom_games/bookmarks.json.
window.Bookmarks = (() => {
  const importLink = document.getElementById('nav-import');
  if (importLink) importLink.hidden = !(window.CHESS && window.CHESS.hosted);
  const welcome = document.getElementById('welcome');
  if (welcome) welcome.hidden = !(window.CHESS && window.CHESS.hosted && !window.CHESS.games);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const numbered = (sans) => sans.map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}. ` : '') + s).join(' ');
  const describe = (p) => (p.fen ? 'Custom position' : numbered(p.moves.slice(0, p.ply)) || 'Starting position');
  const spot = (p) => p.fen || p.moves.slice(0, p.ply).join(' ');

  // The file is always read again before a change, so two open tabs can't overwrite each other's notes.
  async function load() {
    const res = await fetch('/api/bookmarks').catch(() => null);
    if (!res || !res.ok) throw new Error("Can't reach your bookmarks. Restart the app server and try again.");
    return (await res.json()).items || [];
  }

  async function change(edit) {
    const items = edit(await load());
    const res = await fetch('/api/bookmarks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items }) }).catch(() => null);
    if (!res || !res.ok) throw new Error("Couldn't save. Is the app server running?");
    document.dispatchEvent(new CustomEvent('bookmarks-changed', { detail: items }));
  }

  const remove = (id) => change((items) => items.filter((b) => b.id !== id));

  function analyzerUrl(p) {
    const q = new URLSearchParams(p.fen ? { fen: p.fen } : { moves: p.moves.join(' '), ply: p.ply });
    if (p.game) q.set('game', p.game);
    if (p.title) q.set('title', p.title);
    if (p.flip) q.set('flip', '1');
    if (p.drill) q.set('drill', '1');
    return `/?${q}`;
  }

  let dialog = null;
  // Opens the note editor for a place, or for its existing bookmark if it has one.
  async function edit(place) {
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'glass-panel bookmark-dialog';
      document.body.append(dialog);
    }
    let old = null, problem = '';
    try { old = (await load()).find((b) => (place.id ? b.id === place.id : spot(b) === spot(place))); } catch (e) { problem = e.message; }
    dialog.innerHTML = `<form method="dialog">
      <h2>${old ? 'Edit bookmark' : 'Bookmark this position'}</h2>
      <p class="muted">${esc(place.title || '')}<br>${esc(describe(place))}</p>
      <textarea class="glass-input" rows="5" placeholder="What do you want to remember?" aria-label="Note">${old ? esc(old.note) : ''}</textarea>
      <p class="bad" ${problem ? '' : 'hidden'}>${esc(problem)}</p>
      <p class="acts"><button class="glass-btn primary" value="save">Save</button><button class="glass-btn" value="cancel" formnovalidate>Cancel</button></p>
    </form>`;
    const form = dialog.querySelector('form'), note = dialog.querySelector('textarea'), error = dialog.querySelector('.bad');
    form.onsubmit = async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;    // closes the dialog
      e.preventDefault();
      const text = note.value.trim(), now = Date.now();
      try {
        await change((items) => {
          const same = old && items.find((b) => b.id === old.id);
          if (same) return items.map((b) => (b === same ? { ...b, note: text, updated: now } : b));
          return [{ ...place, id: `${now}-${Math.random().toString(36).slice(2, 7)}`, note: text, created: now }, ...items];
        });
        dialog.close();
      } catch (err) {    // keep the note on screen so it isn't lost
        error.textContent = err.message;
        error.hidden = false;
      }
    };
    note.onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(form.querySelector('[value=save]')); };
    dialog.showModal();
    note.focus();
  }

  const gameId = (g) => g.id.split('/').pop();
  const won = (g) => (g.res === 1 ? 'won' : g.res === 0 ? 'lost' : 'draw');
  // Every word has to match the opponent, opening, date (2026-10-07), time control, color or result.
  // A game ID or chess.com link finds that one game among all of them, whatever the filters.
  function findGames(query, games, all = games) {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean), id = (query.match(/\d{6,}/) || [])[0];
    if (id) return all.filter((g) => gameId(g) === id);
    return games.filter((g) => {
      const d = new Date(g.t * 1000), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const text = `${g.opp} ${g.name} ${g.fam} ${day} ${g.tc} ${g.c === 'w' ? 'white' : 'black'} ${won(g)}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }

  return { load, remove, edit, analyzerUrl, describe, findGames, gameId, won, esc };
})();
