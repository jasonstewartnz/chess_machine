#!/usr/bin/env python3
"""Checks the hosted server: sign-in, and that two users can't see or change each other's things.

    python3 tests/test_hosted.py            # starts its own server on port 8080
    CHESS_SERVER="./chess-machine" python3 tests/test_hosted.py

Plays the part of Cloudflare Access with a throwaway key made by the openssl command.
"""
import base64
import http.server
import json
import os
import shlex
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP, AUD = "http://127.0.0.1:8080", "test-audience"
START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"


def openssl(*args, data=None):
    return subprocess.run(["openssl", *args], input=data, capture_output=True, check=True).stdout


def make_key(folder, name):
    key, cert = folder / f"{name}.key", folder / f"{name}.pem"
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", str(key), "-out", str(cert), "-subj", "/CN=test", "-days", "2")
    return key, cert.read_text()


b64 = lambda raw: base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def token(key, issuer, email, alg="RS256", **claims):
    head = b64(json.dumps({"alg": alg, "kid": "k1", "typ": "JWT"}).encode())
    body = b64(json.dumps({"iss": issuer, "aud": [AUD], "email": email, "exp": int(time.time()) + 600, "nbf": int(time.time()) - 5} | claims).encode())
    sig = b64(openssl("dgst", "-sha256", "-sign", str(key), data=f"{head}.{body}".encode())) if alg == "RS256" else ""
    return f"{head}.{body}.{sig}"


def call(path, jwt=None, body=None, headers=None, method=None):
    """(status, text). A dict body is sent as JSON."""
    h = dict(headers or {})
    if jwt:
        h["Cf-Access-Jwt-Assertion"] = jwt
    if isinstance(body, dict):
        body = json.dumps(body).encode()
        h.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(APP + path, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def check(what, ok):
    print(("ok    " if ok else "FAIL  ") + what)
    check.failed += not ok


check.failed = 0


def main():
    tmp = Path(tempfile.mkdtemp())
    key, cert = make_key(tmp, "real")
    other_key, _ = make_key(tmp, "other")

    class Certs(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"keys": [], "public_certs": [{"kid": "k1", "cert": cert}]}).encode())

        def log_message(self, *_):
            pass

    certs = http.server.HTTPServer(("127.0.0.1", 0), Certs)
    threading.Thread(target=certs.serve_forever, daemon=True).start()
    issuer = f"http://127.0.0.1:{certs.server_port}"
    env = os.environ | {"CHESS_HOSTED": "1", "CHESS_ACCESS_ISSUER": issuer, "CHESS_ACCESS_AUD": AUD, "CHESS_DATA": str(tmp / "data"),
                        "ANTHROPIC_API_KEY": "sk-ant-owner", "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1"}
    server = subprocess.Popen(shlex.split(os.environ.get("CHESS_SERVER", "sbcl --script start.lisp")), cwd=ROOT, env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.DEVNULL)
    try:
        for _ in range(240):
            try:
                call("/")
                break
            except OSError:
                time.sleep(0.5)
        ann, bob = token(key, issuer, "ann@example.com"), token(key, issuer, "Bob@Example.com")

        for page in ("/", "/state", "/drill", "/help", "/api/bookmarks", "/api/review-data", "/api/import", "/main.js"):
            check(f"signed out: {page} refused", call(page)[0] == 403)
        bad = {"signed by someone else": token(other_key, issuer, "ann@example.com"), "expired": token(key, issuer, "ann@example.com", exp=int(time.time()) - 10),
               "for another app": token(key, issuer, "ann@example.com", aud=["other"]), "from another team": token(key, "https://evil.example", "ann@example.com"),
               "unsigned": token(key, issuer, "ann@example.com", alg="none"), "not a token": "a.b.c",
               "edited": ann.split(".")[0] + "." + bob.split(".")[1] + "." + ann.split(".")[2]}
        for what, jwt in bad.items():
            check(f"token {what}: refused", call("/state", jwt)[0] == 403)
        check("email header alone: refused", call("/state", headers={"Cf-Access-Authenticated-User-Email": "ann@example.com"})[0] == 403)
        check("signed in: allowed", call("/state", ann)[0] == 200)
        check("knows who it is", '"bob@example.com"' in call("/api/config.js", bob)[1])

        # Boards
        fen = lambda jwt: json.loads(call("/state", jwt)[1])["fen"]
        call("/move", ann, b"from=52&to=36")
        check("Ann's move is on Ann's board", " b " in fen(ann))
        check("Bob's board hasn't moved", fen(bob) == START)
        call("/set-mode?mode=explore", bob, b"")
        check("Bob's mode is Bob's", '"mode":"game"' in call("/state", ann)[1] and '"mode":"explore"' in call("/state", bob)[1])
        call("/undo", bob, b"")
        check("Bob can't undo Ann's move", " b " in fen(ann))

        # Files
        call("/api/bookmarks", ann, {"items": [{"id": "1", "note": "ann's secret"}]})
        call("/drill-progress", ann, {"items": {"x": 1}, "days": {}})
        check("Ann's bookmark saved", "ann's secret" in call("/api/bookmarks", ann)[1])
        check("Bob sees no bookmarks", call("/api/bookmarks", bob)[1] == "{}")
        check("Bob sees no drills", call("/drill-progress", bob)[1] == "{}")
        (tmp / "data/users/ann@example.com/analysis").mkdir(parents=True)
        (tmp / "data/users/ann@example.com/analysis/review-data.js").write_text("window.REVIEW_DATA={};")
        check("Ann gets Ann's games", "REVIEW_DATA" in call("/api/review-data", ann)[1])
        check("Bob gets none", "REVIEW_DATA" not in call("/api/review-data", bob)[1])
        with urllib.request.urlopen(urllib.request.Request(APP + "/api/review-data", headers={"Cf-Access-Jwt-Assertion": ann})) as r:
            check("games can't be cached for others", "private" in r.headers["Cache-Control"])
        sneaky = token(key, issuer, "../ann@example.com")
        call("/api/bookmarks", sneaky, {"items": []})
        folders = sorted(p.name for p in (tmp / "data/users").iterdir())
        check(f"odd emails stay in their own folder", "ann's secret" in call("/api/bookmarks", ann)[1] and len(folders) == 2 and not (tmp / "data/ann@example.com").exists())

        # Things a stranger might try
        check("no server analysis", call("/analyze?fen=" + urllib.parse.quote(START), ann)[0] == 404)
        for name, text in {"newline": START + "\nquit", "word": "x", "short row": START.replace("8/8", "7/8", 1)}.items():
            check(f"bad position refused: {name}", "error" in call("/load-fen?fen=" + urllib.parse.quote(text), ann, b"")[1])
        check("engine line in words", json.loads(call(f"/san-line?{urllib.parse.urlencode({'fen': START, 'line': 'e2e4 e7e5 g1f3'})}", ann)[1])["line"] == "e4 e5 Nf3")
        check("owner's chat key not offered", '"ready":true' not in call("/api/chat", ann)[1])
        check("owner's chat key not usable", call("/api/chat", ann, {"messages": []})[0] == 503)
        check("another website can't change things", call("/api/bookmarks", ann, {"items": []}, {"Sec-Fetch-Site": "cross-site"})[0] == 403)
        check("huge upload refused", call("/load-pgn", ann, b"x" * (6 * 1024 * 1024))[0] == 413)
        for what, body in {"option as name": {"username": "--help", "times": ["rapid"], "limit": 5}, "path as name": {"username": "../x", "times": ["rapid"], "limit": 5},
                           "too many": {"username": "abc", "times": ["rapid"], "limit": 10 ** 6}, "bad time": {"username": "abc", "times": ["x;y"], "limit": 5},
                           "no fields": {}}.items():
            check(f"import refused: {what}", call("/api/import", ann, body)[0] == 400)
        check("import status is empty", json.loads(call("/api/import", bob)[1])["stage"] == "none")
        player = lambda jwt: json.loads(call("/api/import", jwt)[1])["username"]
        review = tmp / "data/users/ann@example.com/analysis/review-data.js"
        check("no chess.com name without games", player(ann) is None and player(bob) is None)
        review.write_text('window.REVIEW_DATA={"user":"ann_plays-1","generated":1798859026,"games":[{"o":"Zoë"}]};', encoding="utf-8")
        check("Ann's chess.com name is remembered", player(ann) == "ann_plays-1" and player(bob) is None)
        review.write_text('window.REVIEW_DATA={"user":"<b>x</b>","games":[]};')
        check("an odd saved name is ignored", player(ann) is None)
    finally:
        server.terminate()
    print(f"\n{check.failed} failed" if check.failed else "\nAll passed")
    raise SystemExit(bool(check.failed))


if __name__ == "__main__":
    main()
