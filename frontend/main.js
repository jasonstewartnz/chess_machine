const API_BASE = '';

const PIECE_IMAGES = {
  'white-king': 'https://upload.wikimedia.org/wikipedia/commons/4/42/Chess_klt45.svg',
  'white-queen': 'https://upload.wikimedia.org/wikipedia/commons/1/15/Chess_qlt45.svg',
  'white-rook': 'https://upload.wikimedia.org/wikipedia/commons/7/72/Chess_rlt45.svg',
  'white-bishop': 'https://upload.wikimedia.org/wikipedia/commons/b/b1/Chess_blt45.svg',
  'white-knight': 'https://upload.wikimedia.org/wikipedia/commons/7/70/Chess_nlt45.svg',
  'white-pawn': 'https://upload.wikimedia.org/wikipedia/commons/4/45/Chess_plt45.svg',
  'black-king': 'https://upload.wikimedia.org/wikipedia/commons/f/f0/Chess_kdt45.svg',
  'black-queen': 'https://upload.wikimedia.org/wikipedia/commons/4/47/Chess_qdt45.svg',
  'black-rook': 'https://upload.wikimedia.org/wikipedia/commons/f/ff/Chess_rdt45.svg',
  'black-bishop': 'https://upload.wikimedia.org/wikipedia/commons/9/98/Chess_bdt45.svg',
  'black-knight': 'https://upload.wikimedia.org/wikipedia/commons/e/ef/Chess_ndt45.svg',
  'black-pawn': 'https://upload.wikimedia.org/wikipedia/commons/c/c7/Chess_pdt45.svg',
};

const PIECE_VALUES = { 'pawn': 1, 'knight': 3, 'bishop': 3, 'rook': 5, 'queen': 9, 'king': 0 };
const INITIAL_COUNTS = {
  'white-pawn': 8, 'white-knight': 2, 'white-bishop': 2, 'white-rook': 2, 'white-queen': 1,
  'black-pawn': 8, 'black-knight': 2, 'black-bishop': 2, 'black-rook': 2, 'black-queen': 1
};
const EMOJIS = {
  'white-pawn': '♙', 'white-knight': '♘', 'white-bishop': '♗', 'white-rook': '♖', 'white-queen': '♕',
  'black-pawn': '♟', 'black-knight': '♞', 'black-bishop': '♝', 'black-rook': '♜', 'black-queen': '♛'
};

let gameState = null;
let selectedSquare = null;
let legalMoves = [];
let currentMode = 'game';
let selectedPalettePiece = null; // {color, type}

const boardEl = document.getElementById('chessboard');
const statusEl = document.getElementById('status-indicator');
const resetBtn = document.getElementById('reset-btn');
const undoBtn = document.getElementById('undo-btn');
const whiteScoreEl = document.getElementById('white-score');
const blackScoreEl = document.getElementById('black-score');
// dropdown for mode selection
const modeSelect = document.getElementById('mode-select');
const whitePalette = document.getElementById('white-palette');
const blackPalette = document.getElementById('black-palette');
const playerInfos = document.querySelectorAll('.player-info');
const fenInput = document.getElementById('fen-input');
const copyFenBtn = document.getElementById('copy-fen-btn');
const loadFenBtn = document.getElementById('load-fen-btn');
const clearBoardBtn = document.getElementById('clear-board-btn');

let draggedPiece = null; // {source: 'board'|'palette', sq: number, color: string, type: string}

// Show/hide explore UI elements
function applyMode(mode) {
  const explore = mode === 'explore';
  // palettes
  whitePalette.style.display = explore ? 'flex' : 'none';
  blackPalette.style.display = explore ? 'flex' : 'none';
  // hide scores in explore mode
  playerInfos.forEach(info => {
    const score = info.querySelector('.score-display');
    if (score) score.style.display = explore ? 'none' : 'inline';
  });
  
  clearBoardBtn.style.display = explore ? 'inline-block' : 'none';
  
  if (!explore) {
    selectedPalettePiece = null;
    renderPalettes();
  }
}

function renderPalettes() {
  whitePalette.innerHTML = '';
  blackPalette.innerHTML = '';
  
  const types = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
  
  ['white', 'black'].forEach(color => {
    const container = color === 'white' ? whitePalette : blackPalette;
    types.forEach(type => {
      const btn = document.createElement('div');
      btn.className = 'palette-piece';
      if (selectedPalettePiece && selectedPalettePiece.color === color && selectedPalettePiece.type === type) {
        btn.classList.add('selected');
      }
      
      const img = document.createElement('img');
      img.src = PIECE_IMAGES[`${color}-${type}`];
      btn.appendChild(img);
      
      btn.draggable = true;
      btn.addEventListener('dragstart', (e) => {
        draggedPiece = { source: 'palette', color, type };
        e.dataTransfer.setData('text/plain', ''); // Required for some browsers
        btn.classList.add('dragging');
      });
      btn.addEventListener('dragend', () => {
        btn.classList.remove('dragging');
      });

      btn.onclick = () => {
        if (selectedPalettePiece && selectedPalettePiece.color === color && selectedPalettePiece.type === type) {
          selectedPalettePiece = null;
        } else {
          selectedPalettePiece = { color, type };
        }
        renderPalettes();
      };
      container.appendChild(btn);
    });
  });
}
function renderCoordinates() {
  const ranksCoord = document.getElementById('ranks-coord');
  const filesCoord = document.getElementById('files-coord');
  
  ranksCoord.innerHTML = '';
  filesCoord.innerHTML = '';
  
  for (let r = 8; r >= 1; r--) {
    const el = document.createElement('div');
    el.textContent = r;
    ranksCoord.appendChild(el);
  }
  
  const files = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  files.forEach(f => {
    const el = document.createElement('div');
    el.textContent = f;
    filesCoord.appendChild(el);
  });
}

renderPalettes();
renderCoordinates();

// Toggle mode on button click
modeSelect.addEventListener('change', async () => {
  const newMode = modeSelect.value; // 'game' or 'explore'
  await fetch(`${API_BASE}/set-mode?mode=${newMode}`, {method: 'POST'});
  // keep dropdown in sync (value already set)
  currentMode = newMode;
  applyMode(newMode);
  fetchState();
});

async function fetchState() {
  try {
    const res = await fetch(`${API_BASE}/state?t=${Date.now()}`);
    gameState = await res.json();
    // keep UI mode in sync with server response
    if (gameState.mode && gameState.mode !== currentMode) {
      currentMode = gameState.mode;
      modeSelect.value = currentMode;
      applyMode(currentMode);
    }
    renderBoard();
    updateStatus();
    updateCaptured();
    if (gameState.fen) {
      fenInput.value = gameState.fen;
    }
  } catch (err) {
    console.error('Failed to fetch state', err);
    statusEl.textContent = 'Server offline';
  }
}



async function fetchLegalMoves(sq) {
  try {
    const res = await fetch(`${API_BASE}/legal-moves?sq=${sq}`);
    const data = await res.json();
    if (selectedSquare !== sq) return;    // already moved or picked another piece
    legalMoves = data.moves || [];
    markMoves();
  } catch (err) {
    console.error(err);
  }
}

// Marks the selected piece and its moves in place. Redrawing the board here would
// remove the piece being dragged and cancel the drag.
function markMoves() {
  [...boardEl.children].forEach((el, i) => {
    el.classList.toggle('selected', i === selectedSquare);
    el.classList.toggle('valid-move', legalMoves.includes(i));
  });
}

async function makeMove(from, to) {
  try {
    const res = await fetch(`${API_BASE}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `from=${from}&to=${to}`
    });
    const data = await res.json();
    if (data.success) {
      gameState = data.state;
      selectedSquare = null;
      legalMoves = [];
      renderBoard();
      updateStatus();
      updateCaptured();
      sideMoves.push(data.san);
      updateMoveDisplay();
      positionChanged();
    }
  } catch (err) {
    console.error(err);
  }
}

async function movePieceExplore(from, to) {
  const piece = gameState.board[from];
  if (!piece) return;
  
  // Optimistic update
  const oldBoard = [...gameState.board];
  gameState.board[to] = piece;
  gameState.board[from] = null;
  selectedSquare = null;
  legalMoves = [];
  renderBoard();

  try {
    const res = await fetch(`${API_BASE}/move-piece-explore?from=${from}&to=${to}`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      fetchState();
    }
  } catch (err) {
    gameState.board = oldBoard;
    renderBoard();
    console.error(err);
  }
}

async function resetGame() {
  try {
    const res = await fetch(`${API_BASE}/reset`, { method: 'POST' });
    gameState = await res.json();
    selectedSquare = null;
    legalMoves = [];
    renderBoard();
    updateStatus();
    unloadGame();
    fromStart = true;
    positionChanged();
  } catch (err) {
    console.error(err);
  }
}

async function undoGame() {
  try {
    const res = await fetch(`${API_BASE}/undo`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      gameState = data.state;
      selectedSquare = null;
      legalMoves = [];
      renderBoard();
      updateStatus();
      sideMoves.pop();
      updateMoveDisplay();
      positionChanged();
    }
  } catch (err) {
    console.error(err);
  }
}

async function placePiece(sq, color, type) {
  // Optimistic update
  const oldBoard = [...gameState.board];
  gameState.board[sq] = { color, type };
  renderBoard();

  try {
    const res = await fetch(`${API_BASE}/place-piece?sq=${sq}&color=${color}&type=${type}`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      fetchState();
    }
  } catch (err) {
    gameState.board = oldBoard;
    renderBoard();
    console.error(err);
  }
}

async function removePiece(sq) {
  try {
    const res = await fetch(`${API_BASE}/remove-piece?sq=${sq}`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      fetchState();
    }
  } catch (err) {
    console.error(err);
  }
}

async function clearBoard() {
  try {
    const res = await fetch(`${API_BASE}/clear-board`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      fetchState();
    }
  } catch (err) {
    console.error(err);
  }
}

function updateStatus() {
  if (!gameState) return;
  const status = gameState.status || 'active';
  const color = gameState.activeColor === 'white' ? 'White' : 'Black';
  if (status === 'checkmate') {
    statusEl.innerHTML = `<strong style="color: #ff4757">Checkmate! ${color === 'White' ? 'Black' : 'White'} wins!</strong>`;
  } else if (status === 'stalemate') {
    statusEl.innerHTML = `<strong>Stalemate! Draw.</strong>`;
  } else if (status === 'check') {
    statusEl.innerHTML = `${color} to move <strong style="color: #ff4757">(Check!)</strong>`;
  } else {
    statusEl.innerHTML = `${color} to move`;
  }
}

// Update captured piece display for game mode
function updateCaptured() {
  if (!gameState) return;
  const material = gameState.material || {};
  const counts = {};
  
  // material may be an array of [key, value] pairs or an object
  if (Array.isArray(material)) {
    material.forEach(pair => {
      const key = typeof pair[0] === 'string' ? pair[0].toLowerCase() : '';
      const val = pair[1];
      counts[key] = val;
    });
  } else {
    Object.entries(material).forEach(([k, v]) => {
      counts[k.toLowerCase()] = v;
    });
  }

  if (currentMode !== 'game') {
    whiteScoreEl.innerHTML = '';
    blackScoreEl.innerHTML = '';
    return;
  }

  let wScoreTotal = 0;
  let bScoreTotal = 0;
  let whiteMissing = ''; // pieces captured by Black (shown at top)
  let blackMissing = ''; // pieces captured by White (shown at bottom)

  for (const [pieceKey, initialCount] of Object.entries(INITIAL_COUNTS)) {
    const currentCount = counts[pieceKey] || 0;
    const parts = pieceKey.split('-');
    const pColor = parts[0];
    const pType = parts[1];
    const val = PIECE_VALUES[pType] * currentCount;

    if (pColor === 'white') wScoreTotal += val;
    else bScoreTotal += val;

    const missingCount = initialCount - currentCount;
    if (missingCount > 0) {
      const emoji = EMOJIS[pieceKey];
      if (pColor === 'white') {
        whiteMissing += emoji.repeat(missingCount);
      } else {
        blackMissing += emoji.repeat(missingCount);
      }
    }
  }

  const diff = wScoreTotal - bScoreTotal;
  // Top panel (Black) shows white pieces captured by Black
  blackScoreEl.innerHTML = `<span style="font-size: 1.2rem; margin-right: 5px;">${whiteMissing}</span> <span style="color: #94a3b8">${diff < 0 ? `+${Math.abs(diff)}` : ''}</span>`;
  // Bottom panel (White) shows black pieces captured by White
  whiteScoreEl.innerHTML = `<span style="font-size: 1.2rem; margin-right: 5px;">${blackMissing}</span> <span style="color: #94a3b8">${diff > 0 ? `+${diff}` : ''}</span>`;
}


function renderBoard() {
  boardEl.innerHTML = '';
  if (!gameState) return;

  for (let i = 0; i < 64; i++) {
    const sqEl = document.createElement('div');
    sqEl.className = 'square';
    
    // x, y calculation: x is i % 8, y is floor(i / 8)
    const x = i % 8;
    const y = Math.floor(i / 8);
    const isLight = (x + y) % 2 === 0;
    sqEl.classList.add(isLight ? 'light' : 'dark');

    if (selectedSquare === i) sqEl.classList.add('selected');
    if (legalMoves.includes(i)) sqEl.classList.add('valid-move');

    const piece = gameState.board[i];
    if (piece) {
      const pEl = document.createElement('div');
      const pieceKey = `${piece.color}-${piece.type}`;
      pEl.className = `piece ${pieceKey}`;
      pEl.style.backgroundImage = `url(${PIECE_IMAGES[pieceKey]})`;
      
      // Cursor & Turn enforcement
      const isTurn = currentMode === 'explore' || piece.color === (gameState.activeColor || 'white');
      pEl.style.cursor = isTurn ? 'grab' : 'default';
      pEl.draggable = isTurn;
      
      pEl.addEventListener('dragstart', (e) => {
        draggedPiece = { source: 'board', sq: i, color: piece.color, type: piece.type };
        e.dataTransfer.setData('text/plain', i);
        selectedSquare = i;
        if (currentMode === 'game') fetchLegalMoves(i);
        setTimeout(() => pEl.classList.add('dragging'), 0);
      });

      pEl.addEventListener('dragend', () => {
        pEl.classList.remove('dragging');
        sqEl.classList.remove('drag-over');
        selectedSquare = null;
        legalMoves = [];
        markMoves();
      });

      sqEl.appendChild(pEl);
    }

    // Square Drop Handling
    sqEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      sqEl.classList.add('drag-over');
    });

    sqEl.addEventListener('dragleave', () => {
      sqEl.classList.remove('drag-over');
    });

    sqEl.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation(); // Prevent the document-level removal listener from firing
      sqEl.classList.remove('drag-over');
      if (!draggedPiece) return;

      if (draggedPiece.source === 'palette') {
        placePiece(i, draggedPiece.color, draggedPiece.type);
      } else if (draggedPiece.source === 'board') {
        if (currentMode === 'explore') {
          movePieceExplore(draggedPiece.sq, i);
        } else {
          makeMove(draggedPiece.sq, i);
        }
      }
      draggedPiece = null;
      selectedSquare = null;
      legalMoves = [];
    });

    // Click support
    sqEl.addEventListener('click', () => {
      if (currentMode === 'explore' && selectedPalettePiece) {
        placePiece(i, selectedPalettePiece.color, selectedPalettePiece.type);
        return;
      }

      if (currentMode === 'explore' && !selectedPalettePiece && gameState.board[i]) {
        removePiece(i);
        return;
      }

      if (selectedSquare === i) {
        selectedSquare = null;
        legalMoves = [];
        renderBoard();
      } else if (gameState && gameState.board[i] && gameState.board[i].color === (gameState.activeColor || 'white')) {
        selectedSquare = i;
        fetchLegalMoves(i);
      } else if (selectedSquare !== null) {
        if (legalMoves.includes(i)) {
          makeMove(selectedSquare, i);
        } else {
          selectedSquare = null;
          legalMoves = [];
          renderBoard();
        }
      }
    });

    boardEl.appendChild(sqEl);
  }
}

resetBtn.addEventListener('click', resetGame);
// On a loaded game, Undo steps back through it like ←.
undoBtn.addEventListener('click', () => (gameMoveCount ? previousMove() : undoGame()));
clearBoardBtn.addEventListener('click', clearBoard);

// Drag OFF board to remove (Explore mode)
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  if (currentMode === 'explore' && draggedPiece && draggedPiece.source === 'board') {
    // If we dropped on something that isn't a square, remove it
    if (!e.target.closest('.square')) {
      removePiece(draggedPiece.sq);
    }
  }
  draggedPiece = null;
});

copyFenBtn.addEventListener('click', () => {
  fenInput.select();
  document.execCommand('copy');
  const originalText = copyFenBtn.textContent;
  copyFenBtn.textContent = 'Copied!';
  setTimeout(() => copyFenBtn.textContent = originalText, 2000);
});

async function loadFen(fen) {
  if (!fen) return;
  try {
    const res = await fetch(`${API_BASE}/load-fen?fen=${encodeURIComponent(fen)}`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      gameState = data.state;
      selectedSquare = null;
      legalMoves = [];
      renderBoard();
      updateStatus();
      updateCaptured();
      unloadGame();
      fromStart = false;
      positionChanged();
    } else {
      alert('Invalid FEN');
    }
  } catch (err) {
    console.error(err);
  }
}

loadFenBtn.addEventListener('click', () => loadFen(fenInput.value.trim()));

// Shows a place (see bookmarks.js): loads its moves, goes to the position after ply of
// them, and analyzes each position along the way.
async function openPlace({ moves = [], ply = 0, fen = '', title = '', game = '', flip = false }) {
  await fetch(`${API_BASE}/set-mode?mode=game`, { method: 'POST' });
  if (fen) await loadFen(fen);
  else {
    await resetGame();
    if (moves.length) {
      const pgn = moves.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ` : '') + san).join(' ');
      await loadPgn(`[Event "Review"]\n\n${pgn}`);
      await selectGame(0);
    }
  }
  source = { title, game };
  showSource();
  setFlip(flip);
  autoAnalyze = true;
  if (fen) await fetchState();
  if (fen) runAnalysis();
  else await goToMove(ply);
}

// /?moves=...&ply=..., from the review page.
function openFromLink(params) {
  return openPlace({
    moves: (params.get('moves') || '').split(' ').filter(Boolean), ply: Number(params.get('ply')) || 0, fen: params.get('fen') || '',
    title: params.get('title') || '', game: params.get('game') || '', flip: params.has('flip'),
  });
}

// PGN Navigation
const pgnInput = document.getElementById('pgn-input');
const loadPgnBtn = document.getElementById('load-pgn-btn');
const navControls = document.getElementById('nav-controls');
const prevMoveBtn = document.getElementById('prev-move-btn');
const nextMoveBtn = document.getElementById('next-move-btn');
const moveIndexDisplay = document.getElementById('move-index');

const pgnFileInput = document.getElementById('pgn-file-input');
const browsePgnBtn = document.getElementById('browse-pgn-btn');
const gameListContainer = document.getElementById('game-list-container');
const gameList = document.getElementById('game-list');

let gameMoveCount = 0;
let currentMoveIndex = -1;

browsePgnBtn.addEventListener('click', () => pgnFileInput.click());

pgnFileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    loadPgn(e.target.result);
  };
  reader.readAsText(file);
});

loadPgnBtn.addEventListener('click', () => {
  loadPgn(pgnInput.value);
});

async function loadPgn(pgnText) {
  if (!pgnText) return;
  try {
    const res = await fetch(`${API_BASE}/load-pgn`, {
      method: 'POST',
      body: pgnText
    });
    const data = await res.json();
    if (data.success) {
      renderGameList(data.games);
      gameListContainer.style.display = 'block';
      navControls.style.display = 'none'; // Hide nav until game selected
    }
  } catch (err) {
    console.error(err);
  }
}

function renderGameList(games) {
  gameList.innerHTML = '';
  games.forEach(g => {
    const li = document.createElement('li');
    li.className = 'game-item';
    const white = g.headers.white || 'Unknown';
    const black = g.headers.black || 'Unknown';
    const result = g.headers.result || '*';
    const date = g.headers.date || '';
    
    li.innerHTML = `
      <div>${esc(white)} vs ${esc(black)}</div>
      <span class="meta">${esc(result)} | ${esc(date)}</span>
    `;
    li.onclick = () => selectGame(g.index);
    gameList.appendChild(li);
  });
}

async function selectGame(index) {
  try {
    const res = await fetch(`${API_BASE}/select-game?index=${index}`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      gameMoveCount = data.moveCount;
      currentMoveIndex = -1;
      sideMoves = [];
      loadedMoves = data.moves || [];
      fromStart = true;
      source = {};
      showSource();
      gameListContainer.style.display = 'none';
      updateMoveDisplay();
      await fetchState();
    }
  } catch (err) {
    console.error(err);
  }
}

// SAN of moves I've made by hand since leaving the loaded game. Undo and ← take these back first.
let sideMoves = [];
let loadedMoves = [];       // SAN of the loaded game
let fromStart = false;      // the moves above lead here from the starting position
let source = {};            // { title, game } when opened from the review page
let autoAnalyze = false;    // analyze every position; on when opened from a drill

// Shows the loaded game after n moves.
async function goToMove(n) {
  try {
    if (sideMoves.length || n < currentMoveIndex + 1) {
      await fetch(`${API_BASE}/reset`, { method: 'POST' });
      currentMoveIndex = -1;
      sideMoves = [];
    }
    while (currentMoveIndex + 1 < n) {
      const res = await fetch(`${API_BASE}/game-move?index=${currentMoveIndex + 1}`, { method: 'POST' });
      if (!(await res.json()).success) break;
      currentMoveIndex++;
    }
  } catch (err) {
    console.error(err);
  }
  updateMoveDisplay();
  await fetchState();
  positionChanged();
}

async function previousMove() {
  if (sideMoves.length) await undoGame();
  else if (currentMoveIndex >= 0) await goToMove(currentMoveIndex);
}

async function nextMove() {
  if (!sideMoves.length && currentMoveIndex < gameMoveCount - 1) await goToMove(currentMoveIndex + 2);
}

prevMoveBtn.addEventListener('click', previousMove);
nextMoveBtn.addEventListener('click', nextMove);
document.addEventListener('keydown', (e) => {
  if (!(gameMoveCount || sideMoves.length) || document.querySelector('dialog[open]') || e.target.matches('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowLeft') previousMove();
  else if (e.key === 'ArrowRight') nextMove();
  else return;
  e.preventDefault();
});

function updateMoveDisplay() {
  const side = sideMoves.length;
  navControls.style.display = gameMoveCount || side ? 'flex' : 'none';
  moveIndexDisplay.textContent = gameMoveCount ? `${currentMoveIndex + 1} / ${gameMoveCount}${side ? ` +${side}` : ''}` : `${side}`;
  nextMoveBtn.disabled = side > 0 || currentMoveIndex >= gameMoveCount - 1;
  prevMoveBtn.disabled = !side && currentMoveIndex < 0;
  const list = document.getElementById('moves-history');
  list.replaceChildren();
  loadedMoves.forEach((san, i) => {
    if (i % 2 === 0) list.append(`${i / 2 + 1}.`);
    const button = document.createElement('button');
    button.textContent = san;
    button.classList.toggle('current', i === currentMoveIndex);
    button.onclick = () => goToMove(i + 1);
    list.append(button);
  });
  if (side) {
    const line = document.createElement('div');
    line.className = 'side-moves';
    line.textContent = gameMoveCount ? `Your line: ${sideMoves.join(' ')}` : sideMoves.join(' ');
    list.append(line);
  }
}

// Forget the loaded game, for when the board is set some other way.
function unloadGame() {
  gameMoveCount = 0;
  currentMoveIndex = -1;
  sideMoves = [];
  loadedMoves = [];
  source = {};
  showSource();
  updateMoveDisplay();
}

// Where the position came from, with a way back to the review page.
function showSource() {
  const el = document.getElementById('source');
  el.hidden = !source.title;
  el.replaceChildren();
  if (!source.title) return;
  el.append(source.title);
  if (source.game) {
    const link = document.createElement('a');
    link.href = `/games?game=${encodeURIComponent(source.game)}`;
    link.textContent = `game ${source.game}`;
    el.append(', ', link);
  }
}

function setFlip(on) {
  document.querySelector('.board-container').classList.toggle('flipped', on);
}
document.getElementById('flip-btn').addEventListener('click', () => {
  setFlip(!document.querySelector('.board-container').classList.contains('flipped'));
});

document.getElementById('bookmark-btn').addEventListener('click', () => {
  const place = { ...source, flip: document.querySelector('.board-container').classList.contains('flipped') };
  if (!fromStart || currentMode === 'explore') place.fen = gameState.fen;
  else {
    const played = loadedMoves.slice(0, currentMoveIndex + 1);
    // On the game itself keep the rest of it too; on my own line keep that line.
    place.moves = sideMoves.length ? [...played, ...sideMoves] : loadedMoves;
    place.ply = played.length + sideMoves.length;
  }
  Bookmarks.edit(place);
});

// The old evaluation no longer applies.
function positionChanged() {
  document.getElementById('best-line').hidden = true;
  clearBestMoveHighlight();
  fenInput.value = gameState.fen;
  if (autoAnalyze) runAnalysis();
}

const analyzeBtn = document.getElementById('analyze-btn');
const evalFill = document.getElementById('eval-fill');
const evalText = document.getElementById('eval-text');

analyzeBtn.addEventListener('click', () => {
  runAnalysis();
});

async function runAnalysis() {
  const fen = gameState.fen;
  analyzeBtn.disabled = true;
  analyzeBtn.textContent = 'Analyzing...';
  try {
    const data = await Engine.analyze(fen);
    if (data && gameState.fen === fen) {    // the board may have moved on
      updateEvalBar(data.score);
      highlightBestMove(data.bestMove);
      const line = document.getElementById('best-line');
      line.hidden = !data.line;
      line.textContent = data.line ? `Best line (${evalText.textContent}): ${data.line}` : '';
    }
  } catch (err) {
    console.error(err);
  } finally {
    if (gameState.fen === fen) {
      analyzeBtn.disabled = false;
      analyzeBtn.textContent = 'Analyze position';
    }
  }
}

function updateEvalBar(score) {
  if (score === null) return;
  // score is in centipawns. +100 = 1 pawn up for white.
  // We'll map this to a percentage where 50% is 0.0, 100% is +10.0, 0% is -10.0
  let pawns = score / 100;
  let displayScore = pawns.toFixed(1);
  if (pawns > 0) displayScore = '+' + displayScore;
  if (Math.abs(score) > 9000) displayScore = `${score < 0 ? '-' : ''}M${10000 - Math.abs(score)}`;   // forced mate
  
  evalText.textContent = displayScore;
  
  // Cap at +/- 10
  let capped = Math.max(-10, Math.min(10, pawns));
  let percentage = 50 + (capped * 5); // 50 + 50 = 100%, 50 - 50 = 0%
  evalFill.style.height = `${percentage}%`;
}

function highlightBestMove(moveStr) {
  clearBestMoveHighlight();
  if (!moveStr) return;
  
  // moveStr is like "e2e4"
  const fromFile = moveStr.charCodeAt(0) - 97;
  const fromRank = 8 - parseInt(moveStr[1]);
  const toFile = moveStr.charCodeAt(2) - 97;
  const toRank = 8 - parseInt(moveStr[3]);
  
  const fromSq = fromRank * 8 + fromFile;
  const toSq = toRank * 8 + toFile;
  
  const squares = document.querySelectorAll('.square');
  squares[fromSq].classList.add('best-move-from');
  squares[toSq].classList.add('best-move-to');
}

function clearBestMoveHighlight() {
  document.querySelectorAll('.best-move-from, .best-move-to').forEach(el => {
    el.classList.remove('best-move-from', 'best-move-to');
  });
}

// ---------- load a game ----------
const { esc } = Bookmarks;
const resultsEl = document.getElementById('game-results');
const searchEl = document.getElementById('game-search');
const savedEl = document.getElementById('from-bookmarks');
let myGames = null;      // loaded when the search is first used, since the file is large
let savedPlaces = [];

function loadMyGames() {
  resultsEl.innerHTML = '<p class="muted">Loading your games…</p>';
  const script = document.createElement('script');
  script.src = '/api/review-data';
  script.onload = () => {
    if (!window.REVIEW_DATA) { script.onerror(); return; }
    myGames = window.REVIEW_DATA.games.slice().sort((a, b) => b.t - a.t);
    showMyGames();
  };
  script.onerror = () => {
    script.remove();
    resultsEl.innerHTML = window.CHESS && window.CHESS.hosted ? '<p class="muted">None of your games are here yet. <a href="/import">Import them</a>.</p>'
      : '<p class="muted">No games found. Run scripts/analyze_games.py first.</p>';
  };
  document.head.append(script);
}

function showMyGames() {
  const found = Bookmarks.findGames(searchEl.value, myGames), shown = found.slice(0, 50);
  resultsEl.innerHTML = shown.map((g) => `<button class="item" data-game="${myGames.indexOf(g)}">${esc(g.name)}
    <div class="line">${g.c === 'w' ? 'White' : 'Black'} vs ${esc(g.opp)} (${g.or}), ${new Date(g.t * 1000).toLocaleDateString()}, ${g.tc}, ${Bookmarks.won(g)} · ${esc(Bookmarks.gameId(g))}</div></button>`).join('')
    + (found.length > shown.length ? `<p class="muted">${shown.length} of ${found.length.toLocaleString()} shown. Add a word to narrow it down.</p>` : found.length ? '' : '<p class="muted">No games match.</p>');
}

async function showSavedPlaces() {
  try {
    savedPlaces = await Bookmarks.load();
    savedEl.innerHTML = savedPlaces.map((b, i) => `<button class="item bookmark" data-place="${i}"><div class="note">${esc(b.note) || '<span class="muted">No note</span>'}</div>
      <div class="line">${esc(b.title || 'Position')}${b.game ? ` · ${esc(b.game)}` : ''}</div><div class="line">${esc(Bookmarks.describe(b))}</div></button>`).join('')
      || '<p class="muted">No bookmarks yet. Press Bookmark above to save this position.</p>';
  } catch (err) {
    savedEl.innerHTML = `<p class="bad">${esc(err.message)}</p>`;
  }
}

function pick(place) {
  history.replaceState(null, '', Bookmarks.analyzerUrl(place));    // so a reload reopens it
  window.scrollTo(0, 0);
  return openPlace(place);
}

document.getElementById('load-from').addEventListener('click', (e) => {
  const { from } = e.target.dataset;
  if (!from) return;
  document.querySelectorAll('#load-from .chip').forEach((c) => c.classList.toggle('on', c === e.target));
  ['games', 'bookmarks', 'pgn'].forEach((name) => { document.getElementById(`from-${name}`).hidden = name !== from; });
  if (from === 'bookmarks') showSavedPlaces();
});
document.addEventListener('bookmarks-changed', () => { if (!savedEl.hidden) showSavedPlaces(); });
searchEl.addEventListener('focus', () => { if (!myGames) loadMyGames(); }, { once: true });
searchEl.addEventListener('input', () => { if (myGames) showMyGames(); });
searchEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && resultsEl.querySelector('.item')) resultsEl.querySelector('.item').click(); });
resultsEl.addEventListener('click', (e) => {
  const item = e.target.closest('[data-game]');
  if (!item) return;
  const g = myGames[item.dataset.game];
  pick({ moves: g.s.split(' '), ply: 0, title: g.name, game: Bookmarks.gameId(g), flip: g.c === 'b' });
});
savedEl.addEventListener('click', (e) => {
  const item = e.target.closest('[data-place]');
  if (item) pick(savedPlaces[item.dataset.place]);
});

// Initial load
applyMode(currentMode);
const linkParams = new URLSearchParams(location.search);
if (linkParams.has('drill')) {    // opened from a drill, so offer the way back to it
  document.getElementById('drill-back').hidden = false;
  document.querySelector('#tabs [data-tab=drill]').target = 'chess-review';
}
if (linkParams.has('moves') || linkParams.has('fen')) openFromLink(linkParams);
else fetchState();
