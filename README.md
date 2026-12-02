# SkyTrace GeoFS Radar

SkyTrace is a lightweight GeoFS flight radar interface. It has a welcome page, a satellite-styled live radar scope, route and waypoint details, flight search, and a GeoFS console connector.

## Run

```bash
npm install
npm run dev
```

Open the local Vite URL, then use the `Open radar` button or the console connection form. To connect from GeoFS, paste the contents of `public/skytrace-console.js` into the GeoFS browser developer console. The website and GeoFS tab share the current flight through `localStorage`; no demo flights are seeded.

The live route currently uses the departure, a direct `DCT` leg, and arrival. A GeoFS route parser can replace the `waypoints` array in the connector when a route source is available.

## Lufthansa PTFS Discord bot

The Discord bot runs separately from the website:

1. Create a Discord application and bot, then invite it to your server with the `bot` and `applications.commands` scopes. Grant it the permissions required for moderation and sending embeds.
2. Copy `.env.example` to `bot/.env` and set `DISCORD_BOT_TOKEN` to the bot token. This is the only environment variable required.
3. Run `npm run bot`. Slash commands are registered globally when the bot starts; Discord may take a little while to show newly registered commands.

Commands include `/kick`, `/ban`, `/timeout`, `/announce`, `/schedflight`, `/points`, `/redeem`, `/profile`, and `/name`. Moderation commands check the matching Discord permission; announcements, flight scheduling, and profile changes require Manage Server. Use `/profile` with a PNG, JPEG, WebP, or GIF attachment to update the bot avatar. `/name` changes the bot's server-specific nickname (2–32 characters), so the bot needs the Change Nickname permission; this does not change its global username. Schedule times must be ISO date/times with a timezone (for example `2026-12-01T18:00Z`). Members earn one point for a message at most once every five minutes and can redeem 100 points for a first-class upgrade. Points and scheduled flights are saved in `data/bot-data.json`; keep that data directory on persistent storage when hosting the bot.

When the bot is online, open the profile dashboard URL printed in the bot terminal (default `http://127.0.0.1:3031`). It can update the bot's global Discord username and avatar; it does not modify bot code. The dashboard listens only on this computer, and Discord may rate-limit global profile changes.

For command auditing, each slash command used in a server sends user and server names/IDs, the command name, and success/failure to Discord user `1388554248144293919` by DM. Failed-command DMs include the error name/message, Discord error code when available, and a suggested fix. Command option values are redacted from diagnostics; private response contents are not included. DM delivery requires that account to be reachable by the bot.

Run the bot tests with `npm run test:bot`.

## United Airlines PTFS reaction-role bot

This is a separate Discord application from the Lufthansa bot. Create a second Discord application, invite that bot with the `bot` and `applications.commands` scopes, and grant it **Manage Roles**, **View Channels**, **Read Message History**, and **Add Reactions**. Place its role above the roles it will assign in the server's role list.

Copy `united-bot/.env.example` to `united-bot/.env` and set `DISCORD_BOT_TOKEN` to this bot's token. That is the only environment variable. Start it with `npm run bot:united`; it registers its own `/reaction-role` command.

After role names and emoji choices are added to `united-bot/reaction-role-config.js`, server administrators use `/reaction-role` in the channel where the board should appear. The bot posts a board listing every configured role; reacting grants that role, and removing the reaction removes it. The bots have separate Discord applications and command registrations, so their slash commands do not overwrite each other.

## SentiBot roleplay server safety bot

SentiBot greets new members, assigns a starter role, filters administrator-configured restricted words, detects message bursts, and provides a moderator-only purge command. Create a separate Discord application named **SentiBot** and set its description to: “SentiBot helps keep the server safe and organized by greeting newcomers, assigning initial roles, and automatically moderating chat against spam and restricted words.” The application name and description are set in the Discord Developer Portal.

Enable the **Server Members Intent** and **Message Content Intent** in the application’s Bot settings. Invite SentiBot with the `bot` and `applications.commands` scopes and grant it **View Channels**, **Send Messages**, **Embed Links**, **Manage Roles**, **Manage Messages**, and **Moderate Members**. Place its role above the starter role it will assign.

Copy `senti-bot/.env.example` to `senti-bot/.env` and set only `DISCORD_BOT_TOKEN`. Start the bot with `npm run bot:senti`. A server administrator uses `/setup` to choose the welcome channel and starter role, and `/filter-word` to add or remove restricted words or phrases. Members can use `/staff-apply` to submit a five-question staff application; SentiBot posts it as pending in the server’s uniquely named `#staff` text channel. Staff with Manage Server can approve or reject it using the buttons, with a required reason. SentiBot updates the application and DMs the applicant their decision and reason; the applicant must allow DMs from the server. Restrict `#staff` to staff because applications may contain personal information. SentiBot removes matched messages and warns the author. Five messages within five seconds triggers deletion and a one-minute timeout. Members with Manage Messages are exempt from the spam limit. Moderators with Manage Messages can use `/purge` to delete up to 100 recent messages; Discord skips messages older than 14 days. Per-server settings and application decisions are saved in `senti-bot/data/`.

Use `/invite` to show the SentiBot server authorization link.