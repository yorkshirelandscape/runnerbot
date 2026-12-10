# GM HUD script

The Apps Script bound to every GM HUD spreadsheet: the event clock (`startClock`, `stopClock`, `sustainClock`), the Next Stage button (`advanceStage`), the timer-format toggle, and the Extend Stage button (`extendStage`). It finds cells by the named ranges `hud.startHeader`, `hud.timer` and `hud.timerFeed`, falling back to the older `startHeader`, `timer` and `timerFeed`. Success reports come from RunnerBot (`../bot`), so the script has no form or setup code.

`huds.tsv` lists the official template HUDs with their spreadsheet and bound-script IDs (tab-separated, after a header row). Event HUDs made from them go in `huds.local.tsv`, same format, which stays out of the repo; `push.sh` reads both. A bound script's ID isn't discoverable from its spreadsheet through any API; copy it from Extensions → Apps Script → Project Settings when adding a HUD.

## Pushing

```sh
./push.sh                 # every HUD in huds.tsv and huds.local.tsv
./push.sh <script-id>...  # just these
```

It pushes `Code.js` and `appsscript.json` with [clasp](https://github.com/google/clasp) 3 (run through `npx`), clones each project back, and prints `ok` or `MISMATCH` per HUD. It needs a clasp login for an account that can edit the HUDs; set `CLASP_AUTH` to the credentials file if it isn't `~/.clasprc.json` (clasp 3 refuses a symlinked one). `clasp push` replaces the whole project, so any remote file not in this folder is deleted.

## Extending a stage

The **Extend Stage** button (a drawing assigned `extendStage`) asks for a number of minutes, lists each Config time it would move (the current stage's timed rows still in the future, including its end), and changes them only once you confirm. Times already passed stay put, so goals that have fired stay fired. Each changed cell gets a note recording the change. Typing `undo` instead of a number puts back the times and notes from the most recent extension.
