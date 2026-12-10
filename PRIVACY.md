# RunnerBot Privacy Policy

RunnerBot is a Discord bot that records society-special successes in a Google Sheets "GM HUD". It is run by Andrew Howard. This policy explains what it handles and where that goes.

## What RunnerBot keeps

Nothing of its own. RunnerBot has no database: everything it writes goes into the HUD spreadsheet you own, and it reads everything else back from there or from the Discord interaction in front of it.

## What it handles

- **Discord names.** When you use a command, menu or button, Discord tells the bot your user ID, username, display name and server nickname. The bot uses them to check permissions. It writes Discord usernames into your HUD when you pick GMs or Staff, when you run `/special setup` (as House GM), and when a success is recorded (as the GM the success belongs to).
- **Success reports.** Each button press adds a row with the time, the GM's name and the success to the HUD's `Responses` tab. Undo removes it.
- **Email addresses** you give `/special setup` to share the HUD. They go straight to Google to share the file, and Google may email those people. RunnerBot doesn't store them.
- **Your spreadsheet.** The bot reads and edits HUDs shared with its Google service account, and lists the templates in its template folder.
- **Operational logs.** The bot's host keeps logs of commands and presses (Discord username, action, spreadsheet ID) for troubleshooting, for 30 days.

RunnerBot doesn't read message content, track you across servers, use analytics, or sell or share data with anyone beyond Discord and Google as described here.

## Your control

- Your HUD is a file in your Google Drive. Edit or delete anything in it; delete the file to remove everything.
- Remove the share with the bot's service account and it can no longer read or change the file.
- Remove RunnerBot from your Discord server to stop it receiving anything from that server.
- To ask about or delete operational logs, open an issue at [GitHub](https://github.com/yorkshirelandscape/runnerbot/issues).

## Third parties

Data passes through Discord (see [Discord's Privacy Policy](https://discord.com/privacy)) and Google (see [Google's Privacy Policy](https://policies.google.com/privacy)), which run the services the bot is built on.

## Changes

This policy may change; the current version is always at this address. Questions: open an issue at [GitHub](https://github.com/yorkshirelandscape/runnerbot/issues).

Last updated: December 10, 2026
