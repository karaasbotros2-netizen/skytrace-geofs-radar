# PolyTrack AI

This workspace now runs [PolyTrack-AI](https://github.com/vidvudsc/PolyTrack-AI), with its browser driving game and PPO training lab. The game and trainer source were added with the owner's permission. The original SkyTrace web app was replaced; the Discord bots below remain separate.

## Run the game

```bash
npm install
npm run dev
```

Open the local Vite URL to play. Select **Training** from the game menu to choose a map and configure the AI.

## Train and drive with AI

Install Python 3.11 or newer, then set up and launch the PPO trainer in a second terminal:

```bash
python3 -m venv .venv
.venv/bin/pip install -r training/requirements.txt
npm run ai:train
```

In the game, choose **Training**, select a map, leave **Mode** set to **Train with server**, and start a run. **Inputs only** is selected by default, with one worker and 5 Hz decisions to reduce browser and network lag. The trainer holds throttle until the car reaches 20 km/h, then the policy controls it. Early steering is exploratory; PPO updates after collecting 256 steps, shown by the Rollout and Updates counters in the dashboard. Use **Resume checkpoint** to continue training the same map with the same settings; use **Fresh policy** for a new map or setup. Checkpoints and the exported `best-policy.onnx` are saved under `training/checkpoints/`.

To drive with a trained policy, open **Training**, choose the same map, set **Mode** to **Play ONNX policy**, then press `T` (or **Start Single View**). During policy playback, `T` switches between AI driving and manual keyboard control. Press it again to return control to the AI. A trained `best-policy.onnx` must exist first.

The static game is deployed to GitHub Pages by the existing workflow. Training checkpoints and run logs stay local; to publish a policy, copy `training/checkpoints/best-policy.onnx` into `public/training/checkpoints/best-policy.onnx` and commit it. The static build includes that file. Python trainer dependencies are not needed to play an already-trained policy.

## Lufthansa PTFS Discord bot

The Discord bot runs separately from the website:

1. Create a Discord application and bot, then invite it to your server with the `bot` and `applications.commands` scopes. Grant it the permissions required for moderation and sending embeds.
2. Copy `.env.example` to `bot/.env` and set `DISCORD_BOT_TOKEN` to the bot token. This is the only environment variable required.
3. Run `npm run bot`. Slash commands are registered globally when the bot starts; Discord may take a little while to show newly registered commands.

Commands include `/kick`, `/ban`, `/timeout`, `/announce`, `/schedflight`, `/points`, `/redeem`, `/profile`, and `/name`. Moderation commands check the matching Discord permission; announcements, flight scheduling, and profile changes require Manage Server. Use `/profile` with a PNG, JPEG, WebP, or GIF attachment to update the bot avatar. `/name` changes the bot's server-specific nickname (2–32 characters), so the bot needs the Change Nickname permission; this does not change its global username. Schedule times must be ISO date/times with a timezone (for example `2026-12-01T18:00Z`). Members earn one point for a message at most once every five minutes and can redeem 100 points for a first-class upgrade. Points and scheduled flights are saved in `data/bot-data.json`; keep that data directory on persistent storage when hosting the bot.

When the bot is online, open the profile dashboard URL printed in the bot terminal (default `http://127.0.0.1:3031`). It can update the bot's global Discord username and avatar; it does not modify bot code. The dashboard listens only on this computer, and Discord may rate-limit global profile changes.

For command auditing, each slash command used in a server sends user and server names/IDs, the command name, and success/failure to Discord user `1388554248144293919` by DM. Failed-command DMs include the error name/message, Discord error code when available, and a suggested fix. Command option values are redacted from diagnostics; private response contents are not included. DM delivery requires that account to be reachable by the bot.

Run the bot tests with `npm run test:bot`.

## United Airlines PTFS bot

This is a separate Discord application from the Lufthansa bot. Create a second Discord application, invite that bot with the `bot` and `applications.commands` scopes, and grant it **Manage Roles**, **View Channels**, **Read Message History**, **Add Reactions**, and the channel permissions needed to send messages and embeds. Place its role above the roles it will assign in the server's role list.

Copy `united-bot/.env.example` to `united-bot/.env` and set `DISCORD_BOT_TOKEN` to this bot's token. That is the only required setting for the bot itself; the optional website booking API uses additional settings below. Start it with `npm run bot:united`; it registers its own slash commands:

`/atis [airport]` shows ATIS details or an airport-letter summary; `/controller [airport]` shows ATC positions; `/queues airport` shows waiting controllers; `/controllercheck user` checks a Discord user's controller status; `/aircraft flight` searches live aircraft by callsign; `/emergencies` lists aircraft reporting emergencies; and `/flightplans [callsign]` shows recent filed plans. Flight plans are received through the server-side 24data WebSocket and are available only from events received while the bot is connected. The bot retains up to 100 recent plans in memory.

`/flights [channel]` posts the United/Reunited flight board, which updates every 30 seconds; posting it requires Manage Server. Server administrators can use `/createflight` to announce a scheduled event with the flight details, then use the private management code with `/editflight` or `/cancelflight`. `Flight At` is entered as a UTC date/time (`YYYY-MM-DDTHH:MM`); boarding, departure, and EFT use `HH:MM`, with clock times in UTC. The create, edit, and cancel commands require Manage Server. The management code is shown only in the command's private response.

### Self-host from a Chromebook for testing

Enable the Chromebook's Linux development environment, then install Node.js and [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) in its Linux terminal. After the latest code changes are pushed to GitHub, clone this repository into that Linux environment and run `npm ci`.

Copy `united-bot/.env.example` to `united-bot/.env` and set:

```env
DISCORD_BOT_TOKEN=your-rotated-bot-token
FLIGHT_BOOKING_GUILD_ID=your-discord-server-id
FLIGHT_BOOKING_ALLOWED_ORIGIN=https://unitedairlinesptfs.github.io
FLIGHT_BOOKING_API_HOST=127.0.0.1
FLIGHT_BOOKING_API_PORT=8787
```

In the first Linux terminal, start the bot with `npm run bot:united` and wait for its login/API listening messages. In a second terminal, run:

```sh
cloudflared tunnel --url http://127.0.0.1:8787
```

Cloudflare prints a temporary `https://…trycloudflare.com` URL. Check that `<that-url>/health` returns `{"status":"ok"}`, then use that URL as the website's API base. Quick Tunnel URLs change each time they are restarted and stop working when the tunnel or Chromebook stops; they are for testing, not reliable production hosting. Keep the bot and tunnel running, and do not share the bot token. The website itself must still implement Discord OAuth sign-in and call the booking endpoints below.

Website booking can be deployed on Railway using the repository's `railway.json` configuration. Create a Railway project from this repository, then set `DISCORD_BOT_TOKEN`, `FLIGHT_BOOKING_GUILD_ID`, `FLIGHT_BOOKING_ALLOWED_ORIGIN=https://unitedairlinesptfs.github.io`, and `FLIGHT_BOOKING_API_HOST=0.0.0.0` in the service variables. Railway supplies `PORT` automatically. Flight events and bookings are stored in `united-bot/data/event-flights.sqlite`; the store imports existing `event-flights.json` data on first startup. Attach a persistent volume to the service at `/app/united-bot/data` so the SQLite database and other bot data survive redeployments. Generate a public domain in Railway's service settings; the domain is not live until deployed and will be shown in the Railway dashboard. The configuration starts the bot/API, checks `/health`, and restarts the service after failure. The API only accepts requests from the exact configured website origin and verifies the signed-in user with Discord and checks that they belong to the configured server.

The website needs Discord OAuth2 sign-in with the `identify` scope, and must send the access token as a Bearer token to the API. Once deployed, use the generated Railway domain as its API base URL, for example `https://<your-railway-domain>/api/flights`. Never expose the bot token or API over plain HTTP.

The website can call `GET /api/flights` to list active flights, `POST /api/bookings` with `{ "publicId": "..." }` to request a Discord DM confirmation code, and `POST /api/bookings/confirm` with `{ "code": "123456" }` to confirm and receive the boarding pass. Confirmation codes expire after 10 minutes and can be used once. A member can have one pending or confirmed booking per flight; no seat-capacity limit is applied. On confirmation, the bot also DMs the boarding pass. The API implementation is in this repository; the external United website still needs its OAuth and booking UI connected to it.

After role names and emoji choices are added to `united-bot/reaction-role-config.js`, server administrators use `/reaction-role` in the channel where the board should appear. The bot posts a board listing every configured role; reacting grants that role, and removing the reaction removes it. The bots have separate Discord applications and command registrations, so their slash commands do not overwrite each other.

## SentiBot roleplay server safety bot

SentiBot greets new members, assigns a starter role, filters administrator-configured restricted words, detects message bursts, and provides a moderator-only purge command. Create a separate Discord application named **SentiBot** and set its description to: “SentiBot helps keep the server safe and organized by greeting newcomers, assigning initial roles, and automatically moderating chat against spam and restricted words.” The application name and description are set in the Discord Developer Portal.

Enable the **Server Members Intent** and **Message Content Intent** in the application’s Bot settings. Invite SentiBot with the `bot` and `applications.commands` scopes and grant it **View Channels**, **Send Messages**, **Embed Links**, **Manage Roles**, **Manage Messages**, and **Moderate Members**. Place its role above the starter role it will assign.

Copy `senti-bot/.env.example` to `senti-bot/.env` and set only `DISCORD_BOT_TOKEN`. Start the bot with `npm run bot:senti`. A server administrator uses `/setup` to choose the welcome channel and starter role, and `/filter-word` to add or remove restricted words or phrases. Members can use `/staff-apply` to submit a five-question staff application; SentiBot posts it as pending in the server’s uniquely named `#staff` text channel. Staff with Manage Server can approve or reject it using the buttons, with a required reason. SentiBot updates the application and DMs the applicant their decision and reason; the applicant must allow DMs from the server. Restrict `#staff` to staff because applications may contain personal information. SentiBot removes matched messages and warns the author. Five messages within five seconds triggers deletion and a one-minute timeout. Members with Manage Messages are exempt from the spam limit. Moderators with Manage Messages can use `/purge` to delete up to 100 recent messages; Discord skips messages older than 14 days. Per-server settings and application decisions are saved in `senti-bot/data/`.

Use `/invite` to show the SentiBot server authorization link.