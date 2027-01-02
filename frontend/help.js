// Hides what only applies to the shared copy.
const hosted = window.CHESS.hosted;
document.getElementById('nav-import').hidden = !hosted;
document.querySelectorAll('.hosted-only').forEach((el) => { el.hidden = !hosted; });
