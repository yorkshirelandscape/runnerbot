# RunnerBot

A Discord bot that records society-special successes in a GM HUD sheet, replacing the HUD's Google Form.

A House GM runs `/special setup` to create the event's HUD and pick the channel for GM panels, then `/special start` in that channel at game time. The bot reads the GM table and success list from the HUD's `Config` tab and posts one panel per GM, with a button for each success and an **Undo last** button. A press adds `Timestamp, GM, Which success?` (plus who pressed, if the HUD has that column) to the HUD's `Responses` table, in its first empty row, and the HUD's formulas take it from there. `/special update` brings the panels in line with the HUD after its GM list changes: it edits existing panels, adds panels for new GMs and closes panels for removed ones. `/special stop` disables the panels in the channel.

`/special start publish:True` also publishes the HUD to the web, republished on every change, and pins a link in the channel that opens on its `Progress` tab, for players to follow along. The Drive API can only publish the whole file, so other tabs stay reachable by editing the link; to close that, publish only Progress in Sheets (File › Share › Publish to web). `/special update publish:True` or `publish:False` does the same, or the reverse, for a HUD already running. `/special stop` unpublishes the HUD and unpins that link unless given `unpublish:False`. A failed publish or unpublish doesn't stop the panels from opening or closing.

A channel remembers its HUD as a pinned message from the bot, posted when setup picks the channel or when `/special start` or `/special update` is given a `hud:<link>`. Without a pin they need the link each time.

The bot keeps no state of its own: each button names its sheet, GM and success, and everything else lives in the HUD, so a restart mid-event loses nothing. GM and success names are re-read from `Config` at most once a minute.

## Setting up a HUD

`/special setup special:<template> [timezone:<zone>] [date:<session date>]` walks a House GM through it privately. The optional time zone sets the zone the sheet shows its times in; without it the copy keeps the template's. The optional date only names the file (default: today). Its autocomplete finds zones by city, IANA name, abbreviation (EST, CET) or UTC offset (UTC-5, +5:30). The bot writes no start time: the HUD's own Play and Next Stage buttons stamp those.

1. The bot replies with a **Make a copy** link to the chosen template. The House GM's copy is theirs, saved wherever they like, with the HUD's script included.
2. They share the copy with the bot's service account as Editor and press **Continue**. The bot looks for copies of that template shared with it since step 1 that nobody has set up yet: it takes a lone match, offers a choice (with who shared each) when there are several, and asks for the link when there are none.
3. The bot renames the sheet to the template's name plus the House GM and date (`… — GM HUD — Name 20261212`), sets its time zone if one was given, records the House GM and its own version, and clears the template's GMs and Staff.
4. They pick each tier's GMs, the Staff and the panel channel from Discord menus, optionally share the sheet with people by email, and press **Done**. Someone setting up a HUD for another House GM picks them in the House GM menu: the bot records them as House GM, renames the sheet for them and adds the person doing the setup to Staff.

Templates are the Google Sheets in one Drive folder (`TEMPLATES_FOLDER`), which must be shared with the service account and viewable by anyone with the link.

## Requirements

- Node 20+
- A Discord application with a bot user. No privileged intents are needed. In panel channels the bot needs View Channel, Send Messages, Read Message History and Pin Messages.
- A Google service account in a project with the Sheets and Drive APIs enabled. House GMs share their HUDs with it.

## Running

All configuration comes from the environment, so any host or secret manager can supply it:

| Variable                         | Value                                               |
| -------------------------------- | --------------------------------------------------- |
| `DISCORD_TOKEN`                  | the bot user's token                                |
| `DISCORD_APP_ID`                 | the application ID                                  |
| `GOOGLE_SA_EMAIL`                | the service account's email                         |
| `GOOGLE_SA_PRIVATE_KEY`          | its private key (`private_key` from the key file)   |
| `TEMPLATES_FOLDER`               | Drive folder ID of the templates `/special setup` offers |

Only `DISCORD_TOKEN` and `GOOGLE_SA_PRIVATE_KEY` are secrets. Instead of the email and key, a host can set `GOOGLE_SA_KEY` to the whole key file's JSON, or `GOOGLE_APPLICATION_CREDENTIALS` to its path.

```sh
npm ci --omit=dev
npm start
```

If `/special start` or `/special update` gets a HUD the bot can't open, it replies privately with a link to the sheet and the service account's address to share it with. Google has no link that fills in the Share dialog, so pasting the address is a manual step.

Commands are registered globally on startup, and every member sees `/special`; the bot checks permissions itself.

## Who can do what

Each HUD's organizers are its House GM and Staff (the `config.houseGm` and `config.staff` named ranges), plus server administrators. Organizers can start, update and stop its panels, change its setup, and press any GM's buttons. A GM can press their own panel's buttons. Anyone else gets a private refusal and nothing changes.

Matching uses Discord usernames only, ignoring case, since anyone can set their display name or nickname to anything. A GM is matched by the GM table's `Username` column, or by the `GM` name when that's blank (GMs typed in by hand).

Anyone can run `/special setup`, since it only works on a copy they made; it won't take over a HUD that already has a different House GM.

## HUD requirements

- `Config` has a GM table (a header row containing `GM` and `Tier`, one GM per row below it) and a `Successes` column. Every GM gets one button per distinct name in `Successes`, in sheet order.
- `Responses` has `Timestamp`, `GM`, `Which success?` in columns A–C. If its table has a fourth column named `Pressed by`, each report records the presser's username there.
- Named ranges: `config.houseGm` (one cell), `config.staff` (a column of cells, one name each) and `scenario.tiers` (the tiers, comma-separated, like `1-2, 3-4`). The older names `houseGm`, `staff` and `scenarioTiers` still work. The GM table is a Sheets table named `GmSetup` with columns GM and Tier, then optionally Username. Setup writes each picked GM's server display name to GM and their username to Username. Setup needs all of these; panels work without them, but then only administrators count as organizers.
- Versions (optional): a template carries its own version, semver like `1.0.0`, in a `template.version` cell, bumped with each change to it (major when the bot or script must change to match). Setup writes the bot's version to a `runner.version` cell, so every HUD shows which template and bot made it.

Up to 20 successes fit on a panel.

## Tests

```sh
npm test
```
