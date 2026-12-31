#!/usr/bin/env python3
"""Download every finished game for a chess.com player via the public API.

Usage: python3 chesscom_download.py USERNAME [-o OUTDIR] [--max-games N] [--tc rapid,blitz]

Output:
  OUTDIR/monthly/YYYY-MM.json   raw API response per month
  OUTDIR/USERNAME.pgn           all games, oldest first
  OUTDIR/USERNAME.jsonl         one JSON game object per line

No login or dependencies needed. Safe to re-run: finished months are cached.
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API = "https://api.chess.com/pub/player"


def fetch(url, user, tries=6):
    headers = {"User-Agent": f"chesscom-download/1.0 (username: {user})"}
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            if e.code != 429 and e.code < 500:
                raise
            error = e
        except (urllib.error.URLError, OSError, ValueError) as e:
            error = e
        if attempt < tries - 1:
            wait = 2 ** (attempt + 1)
            print(f"  {error}; retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
    raise error


def is_complete(path, year, month):
    """True if the cached file was saved after its month had fully ended."""
    if not path.exists():
        return False
    month_end = datetime(year + month // 12, month % 12 + 1, 1, tzinfo=timezone.utc)
    saved = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)
    return saved > month_end + timedelta(days=2)


def write_atomic(path, text):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def main():
    ap = argparse.ArgumentParser(description="Download all chess.com games for a player")
    ap.add_argument("username")
    ap.add_argument("-o", "--outdir", type=Path, default=Path("chesscom_games"))
    ap.add_argument("--max-games", type=int, help="only the latest N games (default: all)")
    ap.add_argument("--tc", help="comma-separated: bullet,blitz,rapid,daily (default: all)")
    args = ap.parse_args()

    user = args.username.strip().lower()
    monthly = args.outdir / "monthly"

    try:
        url = f"{API}/{urllib.parse.quote(user, safe='')}/games/archives"
        archives = sorted(fetch(url, user)["archives"])
    except urllib.error.HTTPError as e:
        sys.exit(f"No such player: {user}" if e.code == 404 else f"chess.com returned {e}")

    monthly.mkdir(parents=True, exist_ok=True)
    games = []
    wanted = set(args.tc.split(",")) if args.tc else None
    # Newest month first, so that --max-games can stop early.
    for i, url in enumerate(reversed(archives), 1):
        year, month = map(int, url.rstrip("/").split("/")[-2:])
        path = monthly / f"{year}-{month:02d}.json"
        if is_complete(path, year, month):
            data, note = json.loads(path.read_text(encoding="utf-8")), " (cached)"
        else:
            data, note = fetch(url, user), ""
            write_atomic(path, json.dumps(data))
        games += [g for g in data["games"] if not wanted or g.get("time_class") in wanted]
        print(f"[{i}/{len(archives)}] {year}-{month:02d}: {len(data['games'])} games{note}")
        if args.max_games and len(games) >= args.max_games:
            break

    games.sort(key=lambda g: g.get("end_time", 0))
    if args.max_games:
        games = games[-args.max_games:]
    if not games:
        sys.exit("No finished games found for that player and those time controls.")
    pgns = [g["pgn"].strip() for g in games if g.get("pgn")]
    write_atomic(args.outdir / f"{user}.pgn", "".join(p + "\n\n\n" for p in pgns))
    write_atomic(args.outdir / f"{user}.jsonl", "".join(json.dumps(g) + "\n" for g in games))

    print(f"\n{len(games)} games saved to {args.outdir.resolve()}")
    if len(pgns) < len(games):
        print(f"{len(games) - len(pgns)} had no PGN from the API; they are in the .jsonl only")


if __name__ == "__main__":
    main()
