/** The first of these named ranges the workbook has (current name first, then older ones); null if none. */
function rangeByName(wb, ...names) {
  for (const name of names) {
    const rng = name && wb.getRangeByName(name);
    if (rng) return rng;
  }
  return null;
}

function advanceStage() {
  const wb = SpreadsheetApp.getActiveSpreadsheet();
  const c0 = rangeByName(wb, "hud.startHeader", "startHeader");
  const c = getNextBlank(c0,1,0);
  insertDateTime(c);
  if (!clockState().state) { startClock() }
}

function insertDateTime(rng) {
  const d = new Date( Date.now() );
  rng.setValue( d );
}

/** A table column's data cells on a sheet, found by its header text; null if absent or empty. */
function tableColumn(ws, header) {
  const cell = ws.createTextFinder(header).matchCase(true).matchEntireCell(true).findNext();
  if (!cell) return null;
  let first = cell;  // the table's first column: walk left along the header row
  while (first.getColumn() > 1 && !first.offset(0, -1).isBlank()) first = first.offset(0, -1);
  if (first.offset(1, 0).isBlank()) return null;
  const last = first.offset(2, 0).isBlank()  // one data row: Ctrl+Down would jump to the next block
    ? first.getRow() + 1
    : first.offset(1, 0).getNextDataCell(SpreadsheetApp.Direction.DOWN).getRow();
  return ws.getRange(cell.getRow() + 1, cell.getColumn(), last - cell.getRow(), 1);
}

function toggleTimerFormat() {
  const wb = SpreadsheetApp.getActiveSpreadsheet();
  const ws = wb.getSheetByName("HUD");
  const timer = rangeByName(wb, "hud.timer", "timer");
  const ranges = ["StartTime", "EndTime", "tStamp", "Timestamp"]
    .map((h) => tableColumn(ws, h))
    .filter(Boolean);
  ranges.push(timer);
  const fmt = timer.getNumberFormat();
  const newFmt = ( fmt == "H:MM:SS" ) ? "H:MM:SS am/pm" : "H:MM:SS";
  for (const rng of ranges) {
    try {
      rng.setNumberFormat(newFmt);
      SpreadsheetApp.flush();  // writes are deferred; apply now so a refusal is caught here
    } catch (e) {
      console.log("Skipped " + rng.getA1Notation() + ": " + e.message);  // typed table columns refuse formats
    }
  }
}

function getTriggersFor( func ) {
  return ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === func; });
}

function deleteTriggersFor( func ) {
  const ts = getTriggersFor( func );
  ts.forEach(function (t) { ScriptApp.deleteTrigger(t); });
  console.log( ts.length + " trigger(s) removed for " + func + "." );
  return ts.length;
}


function cleanupTriggers() {
  let tc = 0;
  const disTrig = ScriptApp.getProjectTriggers()
    .filter((t) => t.isDisabled() )
    .forEach((t) => ScriptApp.deleteTrigger(t) && tc++ );
  console.log( tc + " disabled trigger(s) removed." );
  return tc;
}

function setTriggerFor( func, delay ) {
  ScriptApp.newTrigger( func ).timeBased().after(delay).create();
}

function reRun( func, secDelay ) {
  if (secDelay < 180) throw new Error("Triggers cannot operate on sub-minute intervals. 180 seconds is the minimum safe interval.");
  setTriggerFor( func, secDelay * 1000 );
  console.log( func + " reupped." );
}

function reClock() {
  console.log( "reclocking..." );
  reRun( "sustainClock", 180 );
}

function clockState( state, interval, delay, cellName ) {
  const clock = {};
  clock.state = ( state !== undefined )
    ? state
    : ( PropertiesService.getScriptProperties().getProperty('state') === 'true' );
  clock.interval = interval || parseInt( PropertiesService.getScriptProperties().getProperty('interval') ) || 5 * 1000;
  clock.delay = delay || parseInt( PropertiesService.getScriptProperties().getProperty('delay') ) || 180 * 1000;
  clock.cellName = cellName || PropertiesService.getScriptProperties().getProperty('cellName') || "hud.timerFeed";
  
  for (const [k,v] of Object.entries(clock)) {
    PropertiesService.getScriptProperties().setProperty(k,v);
  }

  // console.log( clock );
  return clock;
}

function stopClock() {
  console.log( "Stopping clock..." );
  clockState(false);
  deleteTriggersFor( "sustainClock" );
  console.log( "Clock stopped." );
}

function startClock( clock ) {
  deleteTriggersFor( "sustainClock" );
  clock
    ? clockState( clock.state, clock.interval, clock.delay, clock.cellName )
    : clockState( true, 5 * 1000, 180 * 1000, "hud.timerFeed" );
  return sustainClock();
}

function sustainClock() {
  const c = clockState();
  if (!c.state) {
    stopClock();
    console.log( "Sustain preempted." );
    return;
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock( 30 * 1000 )) {
    console.log( "Could not acquire clock lock — giving up on this generation." );
    return;
  }

  try {
    reClock();

    const cell = rangeByName(SpreadsheetApp.getActiveSpreadsheet(), c.cellName, "hud.timerFeed", "timerFeed");
    let dt, state;
    let s = new Date( Date.now() );
    console.log( "Sustained at: " + s );
    let elapsed = 0;
    do {
      state = clockState()?.state;
      dt = new Date( Date.now() );
      elapsed = dt - s;
      // console.log( elapsed );
      cell.setValue( dt );
      SpreadsheetApp.flush();
      console.log( dt );
      const sleepTime = c.interval - ( dt.getSeconds() * 1000 + dt.getMilliseconds() ) % c.interval;
      // console.log( sleepTime );
      Utilities.sleep( sleepTime );
    } while ( state && elapsed < c.delay );
    console.log( "Sustain complete." );
    return 'OK';
  } finally {
    lock.releaseLock();
    cleanupTriggers();
  }
}

/**
  * Returns the ID of the active Google Spreadsheet.
  * @return The ID of the active spreadsheet.
  * @customfunction
  */
function WORKBOOKID() {
  return SpreadsheetApp.getActiveSpreadsheet().getId();
}

function getNextBlank(cell, row, col) {
  if (cell.isBlank()) {
    return cell;
  } else {
    const nextCell = cell.offset(row,col);
    return getNextBlank(nextCell, row, col);
  }
}

/** Offsets (fractions of a day) as H:MM. */
function hmm(days) {
  const m = Math.round(days * 1440);
  return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0");
}

/** A displayed offset like "1:35:00" or "1:35" as a fraction of a day; null if it isn't one. */
function offsetDays(text) {
  const m = /^(-?)(\d+):(\d{2})(?::(\d{2}))?$/.exec(String(text).trim());
  if (!m) return null;
  const days = (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] || 0)) / 86400;
  return m[1] ? -days : days;
}

/** The stage now running: the Schedule row with a start time and no end time. */
function currentStage(wb) {
  const ws = wb.getSheetByName("HUD");
  const startCol = tableColumn(ws, "StartTime");
  const stages = startCol.offset(0, -1).getValues().flat();  // Schedule's Stage column sits just left of StartTime
  const starts = startCol.getValues().flat();
  const ends = tableColumn(ws, "EndTime").getValues().flat();
  for (let i = stages.length - 1; i >= 0; i--) {
    if (starts[i] instanceof Date && !(ends[i] instanceof Date)) return { name: stages[i], start: starts[i] };
  }
  return null;
}

/**
 * Pushes back every timed row of the current stage whose time hasn't passed yet, including the
 * stage's end, after showing the changes and asking for confirmation. Times already passed stay put,
 * so goals that have fired stay fired. Each change is noted on its cell; typing "undo" instead of a
 * number reverses the last extension. Run from the HUD's Extend Stage button.
 */
function extendStage() {
  const ui = SpreadsheetApp.getUi();
  const wb = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getDocumentProperties();
  const stack = JSON.parse(props.getProperty("extensions") || "[]");
  const last = stack[stack.length - 1];
  const stage = currentStage(wb);
  if (!stage && !last) { ui.alert("No stage is running."); return; }

  const title = stage ? "Extend " + stage.name : "Extend Stage";
  const undoHint = last ? "\n\nOr type undo to reverse the last extension (" + signed(last.minutes) + " min to " + last.stage + ")." : "";
  const reply = ui.prompt(title, "Minutes to add to the stage's remaining times (negative to shorten):" + undoHint, ui.ButtonSet.OK_CANCEL);
  if (reply.getSelectedButton() !== ui.Button.OK) return;
  const text = reply.getResponseText().trim();
  if (last && text.toLowerCase() === "undo") { undoLast(ui, props, stack); return; }
  if (!stage) { ui.alert("No stage is running."); return; }
  const minutes = Number(text);
  if (!Number.isFinite(minutes) || minutes === 0) { ui.alert("Enter a nonzero number of minutes."); return; }

  const timer = rangeByName(wb, "hud.timer", "timer");
  const now = timer && timer.getValue() instanceof Date ? timer.getValue() : new Date();
  const elapsed = (now - stage.start) / 86400000;
  const delta = minutes / 1440;

  const cfg = wb.getSheetByName("Config");
  const roles = tableColumn(cfg, "Role").getValues().flat();
  const stagesCol = tableColumn(cfg, "Stage").getValues().flat();
  const labels = tableColumn(cfg, "Label").getValues().flat();
  const timeCol = tableColumn(cfg, "TimeIndex");
  const times = timeCol.getDisplayValues().flat().map(offsetDays);  // time-formatted cells read back as Dates; the text is exact

  const changes = [];
  times.forEach((t, i) => {
    if (stagesCol[i] !== stage.name || typeof t !== "number" || t <= elapsed) return;
    changes.push({ row: i, label: labels[i] || (roles[i] === "b:End" ? "End of " + stage.name : roles[i]), old: t, now: t + delta });
  });
  if (!changes.length) { ui.alert("Nothing left to move: every time in " + stage.name + " has passed."); return; }
  const tooSoon = changes.filter((c) => c.now <= elapsed);
  if (tooSoon.length) { ui.alert("That would put " + tooSoon.map((c) => c.label).join(", ") + " in the past."); return; }

  const list = changes.map((c) => c.label + ": " + hmm(c.old) + " → " + hmm(c.now)).join("\n");
  const ok = ui.alert("Extend " + stage.name + " by " + minutes + " min?", list, ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;

  const stamp = Utilities.formatDate(new Date(), wb.getSpreadsheetTimeZone(), "h:mm a");
  const undo = [];
  for (const c of changes) {
    const cell = timeCol.getCell(c.row + 1, 1);
    undo.push({ a1: cell.getA1Notation(), old: c.old, note: cell.getNote() });
    cell.setValue(c.now);
    cell.setNote((cell.getNote() ? cell.getNote() + "\n" : "") + stamp + ": " + hmm(c.old) + " → " + hmm(c.now) + " (" + signed(minutes) + " min)");
  }
  stack.push({ stage: stage.name, minutes, cells: undo });
  props.setProperty("extensions", JSON.stringify(stack));
}

const signed = (n) => (n > 0 ? "+" : "") + n;

/** Restores the times and notes the last extension changed, after confirmation. */
function undoLast(ui, props, stack) {
  const last = stack.pop();
  const ok = ui.alert("Undo the " + signed(last.minutes) + " min extension of " + last.stage + "?", ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  const cfg = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Config");
  for (const c of last.cells) {
    const cell = cfg.getRange(c.a1);
    cell.setValue(c.old);
    cell.setNote(c.note);
  }
  props.setProperty("extensions", JSON.stringify(stack));
}
