# Hosting Chess Machine for a few friends

Friends sign in with Google through Cloudflare Access, which lets in only the emails you list. The server has no public port: Cloudflare's tunnel is the only way in, and the app checks every sign-in token itself.

Each person gets their own board, games, bookmarks and drill progress. Stockfish for the board and drills runs in their browser. Chat needs their own Claude API key, which their browser sends straight to Anthropic; it never reaches this server.

You need a domain whose DNS is on Cloudflare. Dashboard names below are from Cloudflare's docs in December 2026.

## 1. Server

Create an Ubuntu 24.04 instance with 2 GB of memory in [Lightsail](https://lightsail.aws.amazon.com). In its **Networking** tab, delete the HTTP rule and keep SSH. Turn on automatic snapshots if you want backups (charged per GB).

Connect with SSH, then install Docker and get the code:

```bash
curl -fsSL https://get.docker.com | sudo sh
git clone https://github.com/jasonstewartnz/chess_machine.git
cd chess_machine/deploy && cp .env.example .env && chmod 600 .env
```

If the repository is private, GitHub asks for a username and a [read-only token](https://github.com/settings/personal-access-tokens).

## 2. Google sign-in

1. In the [Google Cloud console](https://console.cloud.google.com), create a project. Under **APIs & Services > Credentials**, configure the consent screen with audience **External**.
2. Create an OAuth client of type **Web application**. Your team name is in Cloudflare under **Zero Trust > Settings**.
   - Authorized JavaScript origin: `https://TEAM.cloudflareaccess.com`
   - Authorized redirect URI: `https://TEAM.cloudflareaccess.com/cdn-cgi/access/callback`
3. If Google lists the app as **Testing**, either publish it or add each friend as a test user.
4. In Cloudflare, go to **Zero Trust > Integrations > Identity providers**, add **Google**, and paste the client ID and secret. Press **Test**.

## 3. Who can get in

Do this before the tunnel route, so the address is never open.

1. Go to **Zero Trust > Access controls > Applications**, create a **Self-hosted** application, and add the public hostname you want, such as `chess.example.com`.
2. Add a policy: action **Allow**, include **Emails**, and list your friends' Google addresses. Everyone else is refused.
3. Choose Google as the only identity provider.
4. After creating it, copy the **Application Audience (AUD) Tag** from **Additional settings**.

## 4. Tunnel

1. Go to **Networking > Tunnels** and create a tunnel. The install command it shows contains a long token starting with `ey`. Copy only the token; don't run the command.
2. Fill in `deploy/.env` on the server: `CHESS_ACCESS_ISSUER` (your team address, with no slash at the end), `CHESS_ACCESS_AUD` and `TUNNEL_TOKEN`.
3. Start everything. The first build takes a few minutes.

   ```bash
   sudo docker compose up -d --build
   ```
4. In the tunnel's **Routes** tab, add a **Published application** with the same hostname and the service URL `http://app:8080`.

Open the address in a private window. You should be asked to sign in with Google, then see the app. Try an email that isn't on the list, too.

## Games

Each friend opens **Import** and types their chess.com name. 3,000 games take about an hour, one person at a time. Importing again adds new games and reuses finished work.

To do the slow part on your Mac instead, in the project folder there:

```bash
python3 scripts/chesscom_download.py NAME -o chesscom_games/friends/NAME --max-games 3000 --tc rapid,blitz
python3 scripts/analyze_games.py --user NAME --games-dir chesscom_games/friends/NAME --out-dir chesscom_games/friends/NAME/analysis
python3 scripts/send_to_server.py THEIR_GOOGLE_EMAIL NAME
```

Leave out `NAME` in the last command to send your own games, bookmarks and drill progress.

Sending needs SSH from your Mac, set up once. In Lightsail, attach a static IP to the instance (free while attached), then download the default key under **Account > SSH keys**:

```bash
mkdir -p ~/.ssh && mv ~/Downloads/LightsailDefaultKey-*.pem ~/.ssh/chess-machine.pem && chmod 600 ~/.ssh/chess-machine.pem
printf '\nHost chess-machine\n  HostName STATIC_IP\n  User ubuntu\n  IdentityFile ~/.ssh/chess-machine.pem\n  IdentitiesOnly yes\n' >> ~/.ssh/config
ssh chess-machine true
```

## Looking after it

- **Update:** `git pull && sudo docker compose up -d --build`. An import that is running stops; start it again and it carries on.
- **Logs:** `sudo docker compose logs -f app`
- **Remove someone:** take them off the Access policy and revoke their session. To delete their data, remove `/data/users/EMAIL` in the app container.
- **What you can see:** as the server's owner you can read everyone's saved games, notes and progress. You can't see their chat or their API key.
- **Stockfish in the browser** is [stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2, under the GPL; its licence is in `frontend/stockfish/`.
