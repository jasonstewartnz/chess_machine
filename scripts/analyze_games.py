#!/usr/bin/env python3
"""Find early material losses and opening blunders in downloaded chess.com games.

    pip install chess
    python3 scripts/chesscom_download.py USERNAME     # new games
    python3 scripts/analyze_games.py                  # evaluates only new positions

Reads   chesscom_games/USERNAME.jsonl
Caches  chesscom_games/analysis/evals.db         one row per unique position; resumable
Writes  chesscom_games/analysis/review-data.js   loaded by frontend/review.html

Two passes:
  1. Material (no engine): first point in the opening where I'm down 2+ points
     and don't get it back over the next two full moves.
  2. Engine: win-probability change of each of my opening moves, so the loss can be
     pinned on the move that caused it, and labelled with the tactic that punished it.
"""
import argparse
import io
import json
import os
import re
import shlex
import shutil
import sqlite3
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

try:
    import chess
    import chess.pgn
except ImportError:
    sys.exit("Missing dependency: pip install chess")

ROOT = Path(__file__).resolve().parent.parent
GAMES = ROOT / "chesscom_games"
VALUE = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
MATE = 10000
BLUNDER = 15      # win-probability points lost (Lichess's blunder threshold)
MATERIAL = 2      # points down that count as a material loss


# ---------- engine ----------

def find_engine():
    if os.environ.get("STOCKFISH"):
        return shlex.split(os.environ["STOCKFISH"])
    mac = ROOT / "bin/stockfish/stockfish-macos-m1-apple-silicon"
    if mac.exists() and sys.platform == "darwin":
        return [str(mac)]
    found = shutil.which("stockfish")
    return [found] if found else None


class Engine:
    def __init__(self, cmd):
        self.p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.send("uci")
        self.until("uciok")
        self.send("setoption name Hash value 32")
        self.send("isready")
        self.until("readyok")

    def send(self, line):
        self.p.stdin.write(line + "\n")
        self.p.stdin.flush()

    def until(self, token):
        lines = []
        while True:
            line = self.p.stdout.readline()
            if not line:
                raise RuntimeError("engine exited unexpectedly")
            if line.startswith(token):
                return lines
            lines.append(line)

    def evaluate(self, key, nodes):
        """(score in centipawns for the side to move, principal variation)."""
        self.send(f"position fen {key} 0 1")
        self.send(f"go nodes {nodes}")
        cp, pv = None, ""
        for line in self.until("bestmove"):
            t = line.split()
            if "score" in t and "pv" in t and "lowerbound" not in t and "upperbound" not in t:
                i = t.index("score")
                v = int(t[i + 2])
                cp = v if t[i + 1] == "cp" else (MATE - abs(v)) * (1 if v > 0 else -1)
                pv = " ".join(t[t.index("pv") + 1:][:10])
        return cp, pv


def eval_chunk(cmd, keys, nodes):
    engine = Engine(cmd)
    try:
        return [(k, *engine.evaluate(k, nodes)) for k in keys]
    finally:
        engine.p.kill()


class Evals:
    """Cache of position -> (cp, pv)."""

    def __init__(self, path, cmd, nodes, workers):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.execute("pragma journal_mode=truncate")
        self.db.execute("create table if not exists evals(fen text primary key, cp int, pv text)")
        self.cmd, self.nodes, self.workers = cmd, nodes, workers
        self.map = {k: (cp, pv) for k, cp, pv in self.db.execute("select * from evals")}

    def ensure(self, keys, label):
        todo = [k for k in dict.fromkeys(keys) if k not in self.map]
        print(f"{label}: {len(todo)} new positions to evaluate")
        if not todo:
            return
        if not self.cmd:
            sys.exit("No Stockfish found. Set STOCKFISH=/path/to/stockfish")
        chunks = [todo[i:i + 400] for i in range(0, len(todo), 400)]
        start, done = time.time(), 0
        with ProcessPoolExecutor(self.workers) as pool:
            for f in as_completed([pool.submit(eval_chunk, self.cmd, c, self.nodes) for c in chunks]):
                rows = f.result()
                with self.db:
                    self.db.executemany("insert or replace into evals values(?,?,?)", rows)
                self.map.update((k, (cp, pv)) for k, cp, pv in rows)
                done += len(rows)
                left = (time.time() - start) / done * (len(todo) - done)
                print(f"\r  {done}/{len(todo)}  ~{left:.0f}s left   ", end="", flush=True)
        print()


# ---------- helpers ----------

def key(board):
    return " ".join(board.fen().split()[:4])


def win_prob(cp):
    return 100 / (1 + 10 ** (-max(-2000, min(2000, cp)) * 0.00368208 / 2.302585))


def balance(board, me):
    return sum(VALUE[p.piece_type] * (1 if p.color == me else -1) for p in board.piece_map().values())


def null_key(board):
    """Position if I passed: whatever the engine plays here is the opponent's threat."""
    if board.is_check():
        return None
    b = board.copy(stack=False)
    b.push(chess.Move.null())
    return key(b) if b.is_valid() and any(b.legal_moves) else None


def line_san(board, pv, n=6):
    b, out = board.copy(stack=False), []
    for u in pv.split()[:n]:
        m = chess.Move.from_uci(u)
        if m not in b.legal_moves:
            break
        out.append(b.san(m))
        b.push(m)
    return " ".join(out)


def opening_name(url, sans, headers_eco):
    """(family, full name). Queen's/King's Gambit are grouped by the moves, so that
    the Slav, Albin etc. count as Queen's Gambit games."""
    slug = re.split(r"-\d+\.|\.\.\.|-with-", url.split("/openings/")[-1])[0] if "/openings/" in url else ""
    name = slug.replace("-", " ").strip() or headers_eco or "Unknown"
    name = re.sub(r"\b(Queen|King|Bishop|Alekhine|Petrov|Anderssen|Bird|Larsen)s\b", r"\1's", name)
    w, b = sans[0:3:2], sans[1:4:2]
    if set(w) == {"d4", "c4"} and "d5" in b[:2]:
        return "Queen's Gambit", name
    if w == ["e4", "f4"] and b[:1] == ["e5"]:
        return "King's Gambit", name
    m = re.match(r".*?\b(Defense|Opening|Game|Attack|Gambit|System)\b", name)
    return (m.group(0) if m else name), name


# ---------- classification ----------

NAMES = {chess.PAWN: "pawn", chess.KNIGHT: "knight", chess.BISHOP: "bishop",
         chess.ROOK: "rook", chess.QUEEN: "queen", chess.KING: "king"}


def classify(before, mine, pv, cp_after):
    """Label the tactic in the opponent's refutation `pv` of my move `mine`."""
    me = before.turn
    b = before.copy(stack=False)
    b.push(mine)
    moves = [chess.Move.from_uci(u) for u in pv.split()]
    if not moves or moves[0] not in b.legal_moves:
        return "Positional"
    if cp_after >= MATE - 100:                       # score is for the opponent here
        return "Mating attack"
    start = balance(b, me)
    first = moves[0]
    king = b.king(me)
    weak = chess.F2 if me else chess.F7
    home = king in ((chess.E1, chess.D1) if me else (chess.E8, chess.D8))
    line, t = [], b.copy(stack=False)
    for m in moves[:6]:
        if m not in t.legal_moves:
            break
        line.append((m, t.piece_type_at(m.from_square), t.piece_at(m.to_square)))
        t.push(m)
    lost = start - balance(t, me)
    if home and any(m.to_square == weak for m, _, _ in line[0:3:2]):
        return "f2/f7 attack"
    if lost < MATERIAL:
        return "Drops a pawn" if lost == 1 else "Positional"
    after = b.copy(stack=False)
    captured = b.piece_at(first.to_square)
    mover = b.piece_type_at(first.from_square)
    after.push(first)
    if captured and VALUE[captured.piece_type] >= 3:
        if first.to_square == mine.to_square:
            return "Moved piece to attacked square"
        return "Left a piece hanging"
    # Fork: the piece that just moved hits two targets and wins one of them.
    targets = []
    for sq in after.attacks(first.to_square):
        p = after.piece_at(sq)
        if p and p.color == me and (p.piece_type == chess.KING or VALUE[p.piece_type] > VALUE[mover]
                                    or (p.piece_type != chess.PAWN and not after.attackers(me, sq))
                                    or (p.piece_type == chess.PAWN and mover == chess.QUEEN
                                        and not after.attackers(me, sq))):
            targets.append(sq)
    wins = len(line) > 2 and line[2][0].to_square in targets
    if len(targets) >= 2 and wins:
        return f"{NAMES[mover].capitalize()} fork" if mover != chess.QUEEN else "Queen double attack"
    if mover == chess.PAWN and targets:
        return "Pawn push hits a piece"
    # Pin: my piece pinned to the king is what falls.
    if len(line) > 2 and line[2][2] and after.is_pinned(me, line[2][0].to_square):
        return "Pinned piece"
    if targets and wins:
        return "Piece attacked and trapped"
    return "Other tactic"


# ---------- per game ----------

def parse(line, user):
    g = json.loads(line)
    if g.get("rules") != "chess" or not g.get("pgn"):
        return None
    pgn = chess.pgn.read_game(io.StringIO(g["pgn"]))
    if pgn is None or pgn.errors or "FEN" in pgn.headers:
        return None
    white = g["white"]["username"].lower() == user
    mine, opp = (g["white"], g["black"]) if white else (g["black"], g["white"])
    r = mine["result"]
    res = 1 if r == "win" else 0 if r in ("resigned", "checkmated", "timeout", "abandoned", "lose") else 0.5
    ucis, sans, clocks, b = [], [], [], pgn.board()
    for node in pgn.mainline():
        ucis.append(node.move.uci())
        sans.append(b.san(node.move))
        clocks.append(node.clock())
        b.push(node.move)
    fam, name = opening_name(pgn.headers.get("ECOUrl", ""), sans, pgn.headers.get("ECO"))
    return {"id": g["url"], "t": g["end_time"], "tc": g["time_class"], "ctl": g["time_control"],
            "c": "w" if white else "b", "r": mine["rating"], "or": opp["rating"], "opp": opp["username"],
            "res": res, "how": opp["result"] if res == 1 else r, "fam": fam, "name": name,
            "ucis": ucis, "sans": sans, "clocks": clocks}


def boards(game, plies):
    b = chess.Board()
    yield b
    for u in game["ucis"][:plies]:
        b.push_uci(u)
        yield b


def material_loss(game, plies):
    """(ply of the losing capture, points down) for the first lasting deficit, or None."""
    me = chess.WHITE if game["c"] == "w" else chess.BLACK
    bal = [balance(b, me) for b in boards(game, plies + 4)]
    for i in range(1, min(len(bal), plies + 1)):
        window = bal[i:i + 5]
        if max(window) <= -MATERIAL and bal[i] < bal[i - 1]:
            return i - 1, -max(window)
    return None


def spent(game, i):
    """Seconds I spent on ply i, from clock comments."""
    c, ctl = game["clocks"], game["ctl"]
    if "/" in ctl or c[i] is None:
        return None
    base, _, inc = ctl.partition("+")
    prev = c[i - 2] if i >= 2 else float(base)
    return None if prev is None else round(max(0, prev - c[i] + float(inc or 0)), 1)


def find_mistakes(game, ev, plies):
    """My opening moves that lost BLUNDER+ points of win probability."""
    me = game["c"] == "w"
    bs = [b.copy(stack=False) for b in boards(game, plies)]
    out = []
    for i in range(len(bs) - 1):
        if (bs[i].turn == chess.WHITE) != me:
            continue
        a, z = ev.map.get(key(bs[i])), ev.map.get(key(bs[i + 1]))
        if not a or not z or a[0] is None or z[0] is None:
            continue
        before, after = win_prob(a[0]), 100 - win_prob(z[0])
        if before - after < BLUNDER or a[1].split()[0] == game["ucis"][i]:
            continue
        out.append((i, bs[i], a, z, before, after))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--user", help="default: the .jsonl file in chesscom_games/")
    ap.add_argument("--moves", type=int, default=15, help="opening length in full moves (default 15)")
    ap.add_argument("--nodes", type=int, default=20000, help="engine nodes per position (default 20000)")
    ap.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    ap.add_argument("--games-dir", type=Path, default=GAMES, help="where the .jsonl is (default chesscom_games/)")
    ap.add_argument("--out-dir", type=Path, help="where to write the results (default: analysis/ in the games folder)")
    args = ap.parse_args()
    out_dir = args.out_dir or args.games_dir / "analysis"

    files = [args.games_dir / f"{args.user.lower()}.jsonl"] if args.user else sorted(args.games_dir.glob("*.jsonl"))
    if len(files) != 1 or not files[0].exists():
        sys.exit(f"Expected one .jsonl in {args.games_dir}; run chesscom_download.py or pass --user")
    user, plies = files[0].stem, args.moves * 2

    with open(files[0], encoding="utf-8") as f:
        lines = f.readlines()
    games = [g for g in (parse(l, user) for l in lines) if g and len(g["ucis"]) >= 2]
    print(f"{user}: {len(games)} standard games ({len(lines) - len(games)} skipped)")

    ev = Evals(out_dir / "evals.db", find_engine(), args.nodes, args.workers)
    ev.ensure((key(b) for g in games for b in boards(g, plies) if any(b.legal_moves)), "Openings")

    found = [find_mistakes(g, ev, plies) for g in games]
    ev.ensure((k for ms in found for m in ms if (k := null_key(m[1]))), "Threats")

    out = []
    for g, ms in zip(games, found):
        mistakes = []
        for i, b, a, z, before, after in ms:
            mine = chess.Move.from_uci(g["ucis"][i])
            nxt = b.copy(stack=False)
            nxt.push(mine)
            nk = null_key(b)
            threat = ev.map.get(nk, (None, ""))
            tb = b.copy(stack=False)
            if nk:
                tb.push(chess.Move.null())
            # Same refutation was already threatened before I moved.
            seen = bool(threat[1]) and threat[1].split()[0] == z[1].split()[0] if z[1] else False
            mistakes.append({
                "p": i, "d": round(before - after), "wb": round(before), "wa": round(after),
                "k": key(b), "u": g["ucis"][i], "s": g["sans"][i],
                "kind": "allowed" if after < 45 else "missed",
                "theme": classify(b, mine, z[1], z[0]),
                "seen": seen, "sec": spent(g, i),
                "best": line_san(b, a[1]), "bu": " ".join(a[1].split()[:5]),
                "ref": line_san(nxt, z[1]), "ru": " ".join(z[1].split()[:6]),
                "tu": threat[1].split()[0] if threat[1] else "",
                "ts": line_san(tb, threat[1], 3) if nk else "",
            })
        evs, best = [], []
        for n, b in enumerate(boards(g, plies)):
            e = ev.map.get(key(b))
            evs.append(None if not e or e[0] is None else e[0] if b.turn else -e[0])   # White's view
            best.append(e[1].split()[0] if e and e[1] else "")
        loss = material_loss(g, plies)
        cause = None
        if loss:
            near = [m for m in mistakes if loss[0] - 7 <= m["p"] <= loss[0]]
            cause = max(near, key=lambda m: m["d"])["p"] if near else None
        out.append({k: g[k] for k in ("id", "t", "tc", "ctl", "c", "r", "or", "opp", "res", "how", "fam", "name")}
                   | {"u": " ".join(g["ucis"]), "s": " ".join(g["sans"]), "ev": evs, "best": " ".join(b or "-" for b in best),
                      "loss": {"p": loss[0], "n": loss[1], "cause": cause} if loss else None, "m": mistakes})

    data = {"user": user, "generated": int(time.time()), "moves": args.moves, "games": out}
    if not out:
        sys.exit("None of those games could be analyzed.")
    # Replaced in one step, so a page loading right now never gets half a file.
    path, temp = out_dir / "review-data.js", out_dir / "review-data.tmp"
    temp.write_text("window.REVIEW_DATA=" + json.dumps(data, separators=(",", ":")) + ";\n", encoding="utf-8")
    temp.replace(path)
    print(f"Wrote {path} ({path.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
