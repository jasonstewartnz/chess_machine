// Imports a player's chess.com games and shows how it's going.
(() => {
const $ = (id) => document.getElementById(id);
const status = $('import-status'), go = $('import-go');
let timer = null;

const hosted = window.CHESS.hosted;
document.querySelectorAll('.hosted-only').forEach((el) => { el.hidden = !hosted; });
document.querySelectorAll('.local-only').forEach((el) => { el.hidden = hosted; });
$('import-user').textContent = window.CHESS.user;

// The scripts print "120/4000  ~95s left".
function progress(message) {
  const m = /^(\d+)\/(\d+)\s+~(\d+)s left/.exec(message || '');
  if (!m) return '';
  const minutes = Math.max(1, Math.ceil(m[3] / 60));
  return ` ${Math.floor(100 * m[1] / m[2])}% done, about ${minutes} minute${minutes === 1 ? '' : 's'} left.`;
}

function show(job) {
  const busy = ['waiting', 'downloading', 'analyzing'].includes(job.stage);
  go.disabled = busy;
  if (job.username && !$('import-name').value) $('import-name').value = job.username;
  if (!hosted && window.CHESS.games && job.username) {    // this computer's games are this player's
    $('import-title').textContent = go.textContent = 'Get my latest games';
    $('import-name').readOnly = true;
  }
  status.className = job.stage === 'failed' ? 'bad' : '';
  status.textContent = {
    none: '',
    waiting: job.ahead ? `Waiting for ${job.ahead === 1 ? 'one other import' : `${job.ahead} other imports`} to finish.` : 'Starting…',
    downloading: 'Downloading your games from chess.com…',
    analyzing: `Checking your openings with Stockfish.${progress(job.message)} You can close this page; it keeps going.`,
    done: 'Your games are ready. ',
    failed: `The import didn't finish. ${job.message || ''}`,
  }[job.stage];
  if (job.stage === 'done') {
    const link = document.createElement('a');
    link.href = '/openings';
    link.textContent = 'See your openings';
    status.append(link);
  }
  clearTimeout(timer);
  if (busy) timer = setTimeout(check, 4000);
}

async function check() {
  const res = await fetch('/api/import').catch(() => null);
  if (res && res.ok) show(await res.json());
  else timer = setTimeout(check, 10000);
}

$('import-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  go.disabled = true;
  const res = await fetch('/api/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    username: $('import-name').value.trim(), limit: Number($('import-limit').value),
    times: [...document.querySelectorAll('[name=tc]:checked')].map((x) => x.value) }) }).catch(() => null);
  const reply = res && await res.json().catch(() => null);
  if (res && res.ok && reply) { show(reply); return; }
  go.disabled = false;
  status.className = 'bad';
  status.textContent = (reply && reply.error && reply.error.message) || "Couldn't reach the server. Try again.";
});

check();
})();
