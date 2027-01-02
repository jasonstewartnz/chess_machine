# Chess Machine ♟️🤖

A professional-grade chess engine and analysis tool built with a **Common Lisp** backend and a modern **Vanilla JS** frontend.

![Chess Machine Interface](images/chessboard.png)

## Features

### 🎮 Game Mode
*   **Full Rule Enforcement**: Accurate move validation, including strict ray-casting for sliding pieces (Bishops, Rooks, Queens).
*   **Game Status Tracking**: Automatic detection of turns and game states.
*   **Material Analysis**: Real-time display of captured pieces and material advantage.

### 🔍 Explore Mode
*   **Custom Setups**: Add or remove pieces using a specialized piece palette.
*   **Free Manipulation**: Drag pieces anywhere on the board to analyze specific positions or puzzles.
*   **Atomic Interaction**: Drag pieces off-board to remove them instantly.
*   **Smooth Playback**: Switch from Explore to Game Mode at any time to play from your custom position.

### 🛠 Technical Highlights
*   **Backend**: SBCL-powered Lisp server using `Hunchentoot` for high-performance API handling.
*   **Frontend**: Ultra-clean Glassmorphism UI with responsive CSS Grid layouts.
*   **Position Management**: Full **FEN (Forsyth-Edwards Notation)** support for importing and exporting positions.
*   **Performance**: Optimistic UI updates ensure that dragging and dropping feels instantaneous.

## Getting Started

1.  Ensure you have **SBCL** and **Quicklisp** installed.
2.  Run the server:
    ```bash
    sbcl --script start.lisp
    ```
3.  Open http://localhost:8080 in your browser.

## Reviewing Your chess.com Games

```bash
python3 -m pip install chess                       # once
python3 scripts/chesscom_download.py USERNAME      # fetch new games
python3 scripts/analyze_games.py                   # evaluate new positions only
```

After the first time, the app's **Import** page does both: press **Get my latest games**.

Then open **Openings**, **Games** or **Drill** in the app. Each tab has its own address, such as http://localhost:8080/drill. `python3 scripts/opening_report.py --since 2026-01-01` prints the same findings as text. Games and cached evaluations live in `chesscom_games/` (gitignored).

Every game keeps its chess.com ID: find one in the **Games** tab, or open `/games?game=ID&ply=N`. **Bookmark** saves a position with a note to `chesscom_games/bookmarks.json`.

The **Drill** tab quizzes you on positions from those games, with replies drawn from what your opponents really played. Progress is saved in `chesscom_games/drill-progress.json`. **Spot the signs** mixes tactical and quiet positions: you name the warning signs (`frontend/signs.js` finds them), then say whether there is a tactic.

The **Progress** tab charts how often you get through the opening without a blunder, over a rolling 100 games.

The **Chat** tab answers questions about your games using the Claude API. Set `ANTHROPIC_API_KEY` in the shell that starts the server. The server listens on localhost only; don't open it to others with `CHESS_HOST`, because without `CHESS_HOSTED=1` there is no sign-in.

## Sharing It With Friends

[deploy/README.md](deploy/README.md) sets up a hosted copy with Google sign-in for a list of people, each with their own games and drills. `python3 tests/test_hosted.py` checks that users are kept apart.

## License
MIT
