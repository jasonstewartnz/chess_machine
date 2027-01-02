#!/usr/bin/env python3
"""Copy a player's analyzed games from this computer to the hosted server.

    python3 scripts/send_to_server.py friend@gmail.com tporter519    # chesscom_games/friends/tporter519
    python3 scripts/send_to_server.py me@gmail.com                   # your own chesscom_games

EMAIL is the Google address the player signs in with. The server needs a "chess-machine" entry
in ~/.ssh/config (see deploy/README.md), or pass --server ubuntu@ADDRESS.

Sends the analysis, which includes the games. Bookmarks and drill progress go too, if the
player has none on the server yet; --replace overwrites them. The analysis that was there
before is kept beside it as analysis.previous.
"""
import argparse
import shlex
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
from contextlib import closing
from pathlib import Path

GAMES = Path(__file__).resolve().parent.parent / "chesscom_games"

# Runs inside the app's container, with the files arriving as a tar on stdin.
# Nothing is replaced until everything has arrived.
RECEIVE = r"""
set -e
d="/data/users/$1"
mkdir -p "$d"
t=$(mktemp -d "$d/.incoming.XXXXXX")
trap 'rm -rf "$t"' EXIT
tar -xzf - -C "$t"
test -s "$t/analysis/review-data.js" && test -s "$t/analysis/evals.db"
rm -rf "$d/analysis.previous"
if [ -e "$d/analysis" ]; then mv "$d/analysis" "$d/analysis.previous"; fi
mv "$t/analysis" "$d/analysis"
echo "Sent the games and analysis."
for f in bookmarks.json drill-progress.json; do
  if [ ! -e "$t/$f" ]; then continue; fi
  if [ -e "$d/$f" ] && [ "$2" != replace ]; then echo "Kept the $f already on the server."
  else mv "$t/$f" "$d/$f"; echo "Sent $f."; fi
done
"""


def folder_name(email):
    """Same as user-folder-name in engine/src/users.lisp."""
    safe = "abcdefghijklmnopqrstuvwxyz0123456789@._-"
    return "".join(c if c in safe else f"%{ord(c):04X}" for c in email)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("email", help="the Google address they sign in with")
    ap.add_argument("player", nargs="?", help="a folder in chesscom_games/friends/; leave out to send your own games")
    ap.add_argument("--server", default="chess-machine", help="SSH name or user@address (default chess-machine)")
    ap.add_argument("--replace", action="store_true", help="overwrite bookmarks and drill progress on the server")
    args = ap.parse_args()

    email = args.email.strip().lower()
    if email.count("@") != 1 or email.startswith("@") or email.endswith("@") or " " in email:
        sys.exit(f"{args.email} doesn't look like an email address.")
    source = GAMES / "friends" / args.player if args.player else GAMES
    analysis = source / "analysis"
    if not (analysis / "review-data.js").exists() or not (analysis / "evals.db").exists():
        sys.exit(f"No analysis in {source}. Run scripts/analyze_games.py for this player first.")

    folder = folder_name(email)
    receive = shlex.join(["sh", "-c", RECEIVE, "sh", folder, "replace" if args.replace else "keep"])
    remote = f"""cd ~/chess_machine/deploy || exit 1
if sudo docker compose top app | grep -qF {shlex.quote(f"/data/users/{folder}/")}; then
  echo 'This player has an import running on the server. Try again when it has finished.' >&2; exit 1
fi
sudo docker compose exec -T app {receive}"""

    print(f"Sending {source.name} to {args.server} for {email}…", flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        # A proper copy of the database, even if something is using it.
        copy = Path(tmp) / "evals.db"
        with closing(sqlite3.connect(analysis / "evals.db")) as a, closing(sqlite3.connect(copy)) as b:
            a.backup(b)
        bundle = Path(tmp) / "bundle.tar.gz"
        with tarfile.open(bundle, "w:gz") as tar:
            tar.add(analysis / "review-data.js", "analysis/review-data.js")
            tar.add(copy, "analysis/evals.db")
            for name in ("bookmarks.json", "drill-progress.json"):
                if (source / name).exists():
                    tar.add(source / name, name)
        with open(bundle, "rb") as f:
            done = subprocess.run(["ssh", args.server, remote], stdin=f)
    if done.returncode:
        sys.exit("Nothing was sent." if done.returncode == 255 else "The server didn't finish. See the message above.")
    print("Done. They'll see it the next time they load the site.")


if __name__ == "__main__":
    main()
