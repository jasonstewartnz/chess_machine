#!/usr/bin/env python3
"""Print an opening-mistake report from the data written by analyze_games.py.

    python3 scripts/opening_report.py [--since 2026-01-01] [--until ...] [--tc blitz,rapid]
                                      [--color w|b] [--family "King's Gambit"] [--top 12]
"""
import argparse
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "chesscom_games/analysis/review-data.js"


def load():
    text = DATA.read_text(encoding="utf-8")
    return json.loads(text[text.index("=") + 1:].rstrip().rstrip(";"))


def expected(g):
    return 1 / (1 + 10 ** ((g["or"] - g["r"]) / 400))


def stats(gs):
    """games, score %, score minus Elo expectation, its standard error, loss rate, blunder rate."""
    n = len(gs)
    diff = [g["res"] - expected(g) for g in gs]
    mean = sum(diff) / n
    se = (sum((d - mean) ** 2 for d in diff) / max(1, n - 1) / n) ** 0.5
    return (n, 100 * sum(g["res"] for g in gs) / n, 100 * mean, 100 * se,
            100 * sum(bool(g["loss"]) for g in gs) / n,
            100 * sum(any(m["kind"] == "allowed" for m in g["m"]) for g in gs) / n)


def table(title, groups, minimum, top):
    print(f"\n{title}\n{'':34}{'games':>6}{'score':>7}{'vs Elo':>13}{'lost mat.':>11}{'blundered':>11}")
    for name, gs in sorted(groups.items(), key=lambda x: -len(x[1]))[:top]:
        if len(gs) >= minimum:
            n, s, d, se, l, b = stats(gs)
            print(f"{name[:33]:34}{n:>6}{s:>6.0f}%{d:>+7.1f} ±{2 * se:<4.0f}{l:>10.0f}%{b:>10.0f}%")


def win_prob(cp):
    return 100 / (1 + 10 ** (-max(-2000, min(2000, cp)) * 0.00368208 / 2.302585))


def leaks(gs, plies, min_count=5, min_drop=5):
    """My moves from repeatedly reached positions, ranked by count x win probability lost."""
    import chess
    seen, reached = {}, Counter()
    for g in gs:
        b, ucis, sans, best = chess.Board(), g["u"].split(), g["s"].split(), g["best"].split()
        sign = 1 if g["c"] == "w" else -1
        for i, u in enumerate(ucis[:plies]):
            if b.turn == (sign == 1):
                k = " ".join(b.fen().split()[:4])
                reached[k] += 1
                if i + 1 < len(g["ev"]) and None not in (g["ev"][i], g["ev"][i + 1]) and best[i] not in ("-", u):
                    drop = win_prob(sign * g["ev"][i]) - win_prob(sign * g["ev"][i + 1])
                    ref = next((m["ref"] for m in g["m"] if m["p"] == i), "")
                    e = seen.setdefault((k, u), [0, drop, sans[:i], sans[i], b.san(chess.Move.from_uci(best[i])), ref, 0])
                    e[0] += 1
                    e[6] = max(e[6], g["t"])
            b.push_uci(u)
    rows = [(e[0], reached[k], *e[1:]) for (k, _), e in seen.items() if e[0] >= min_count and e[1] >= min_drop]
    return sorted(rows, key=lambda r: -r[0] * r[2])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--since")
    ap.add_argument("--until")
    ap.add_argument("--tc", help="comma-separated: bullet,blitz,rapid,daily")
    ap.add_argument("--color", choices=["w", "b"])
    ap.add_argument("--family")
    ap.add_argument("--top", type=int, default=12)
    a = ap.parse_args()
    ts = lambda s: datetime.fromisoformat(s).replace(tzinfo=timezone.utc).timestamp()
    data = load()
    games = [g for g in data["games"]
             if (not a.since or g["t"] >= ts(a.since)) and (not a.until or g["t"] < ts(a.until))
             and (not a.tc or g["tc"] in a.tc.split(",")) and (not a.color or g["c"] == a.color)
             and (not a.family or g["fam"] == a.family)]

    for color, label in (("w", "WHITE"), ("b", "BLACK")):
        gs = [g for g in games if g["c"] == color]
        if not gs:
            continue
        print(f"\n{'=' * 82}\n{label}: {len(gs)} games")
        lost = [g for g in gs if g["loss"]]
        kept = [g for g in gs if not g["loss"]]
        score = lambda x: 100 * sum(g["res"] for g in x) / len(x) if x else 0
        print(f"Down 2+ material by move {data['moves']}: {len(lost)} ({100 * len(lost) / len(gs):.0f}%), "
              f"score {score(lost):.0f}% vs {score(kept):.0f}% otherwise")
        fam, var = defaultdict(list), defaultdict(list)
        for g in gs:
            fam[g["fam"]].append(g)
            var[g["name"]].append(g)
        table("Openings", fam, 15, a.top)
        table("Variations", var, 15, a.top)

        first = [next((m for m in g["m"] if m["kind"] == "allowed"), None) for g in gs]
        first = [m for m in first if m]
        n = len(first)
        print(f"\nFirst opening blunder ({n} games), by what punished it")
        for t, c in Counter(m["theme"] for m in first).most_common():
            ms = [m for m in first if m["theme"] == t]
            print(f"  {t:32}{c:>5} {100 * c / n:>4.0f}%   already threatened: {100 * sum(m['seen'] for m in ms) / c:.0f}%")
        print("  by move number:", dict(sorted(Counter(m["p"] // 2 + 1 for m in first).items())))

        print("\nBiggest leaks: positions you keep reaching and the move you keep playing there")
        for n, reached, drop, sans, move, best, ref, last in leaks(gs, data["moves"] * 2)[:a.top]:
            line = " ".join((f"{i // 2 + 1}." if i % 2 == 0 else "") + s for i, s in enumerate(sans))
            when = datetime.fromtimestamp(last, timezone.utc).strftime("%Y-%m")
            print(f"  {move} in {n} of {reached}, -{drop:.0f} pts each, last {when}; better: {best}\n     {line}"
                  + (f"\n     punished by {ref}" if ref else ""))


if __name__ == "__main__":
    main()
