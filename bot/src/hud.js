// Reads a GM HUD's setup and writes success reports to its Responses tab.

const SETUP_RANGE = 'Config!A1:AZ80';
const RESPONSES = 'Responses';
const PROGRESS = 'Progress';
const CACHE_MS = 60_000;
const ROSTER = ['houseGm', 'staff'];
// Each named range the bot uses, by its current name and then any older one it still accepts.
const NAMES = {
  houseGm:       ['config.houseGm', 'houseGm'],
  staff:         ['config.staff', 'staff'],
  scenarioTiers: ['scenario.tiers', 'scenarioTiers'],
  runnerVersion: ['runner.version'],  // optional: setup records the bot's version here
};

const cellText = (v) => String(v ?? '').trim();
const column = (n) => (n < 26 ? '' : column(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));
const quote = (title) => `'${title.replace(/'/g, "''")}'`;

// Drive's publishedLink narrowed to one tab, without tab bar or headers; /d/<file ID>/pubhtml needs a sign-in
export const publishedTab = (publishedLink, gid) =>
  `${publishedLink.split('?')[0]}?gid=${gid}&single=true&widget=true&headers=false`;

/** A1 notation for a grid range on the named tab. */
export const a1 = (title, r) =>
  `${quote(title)}!${column(r.startColumnIndex)}${r.startRowIndex + 1}:${column(r.endColumnIndex - 1)}${r.endRowIndex}`;

/** "1-2, 3–4" → ['1–2', '3–4'], with en dashes to match the GM table's Tier dropdown. */
export const parseTiers = (text) =>
  cellText(text).split(/[,;\n]/).map((t) => t.trim().replace(/\s*[-‐‑‒–—]\s*/g, '–')).filter(Boolean);

/** Spreadsheet ID from a sheet URL or a bare ID; null if neither. */
export function parseSheetId(input) {
  const text = String(input ?? '').trim();
  const fromUrl = text.match(/\/spreadsheets\/d\/([\w-]{20,})/);
  if (fromUrl) return fromUrl[1];
  return /^[\w-]{20,}$/.test(text) ? text : null;
}

/** Index of the first row containing every header, with each header's column; null if none. */
function findHeaders(rows, ...names) {
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r].map((c) => String(c ?? '').trim());
    const cols = names.map((n) => row.indexOf(n));
    if (cols.every((c) => c >= 0)) return { r, cols };
  }
  return null;
}

/**
 * GMs from Config's GM table (header row with "GM", "Tier" and optionally "Username"),
 * each offered every success in Config's "Successes" column, in sheet order without repeats.
 */
export function readSetup(rows) {
  const table = findHeaders(rows, 'GM', 'Tier');
  if (!table) return { gms: [] };
  const list = findHeaders(rows, 'Successes');
  const successes = list
    ? [...new Set(rows.slice(list.r + 1).map((data) => String(data[list.cols[0]] ?? '').trim()).filter(Boolean))]
    : [];
  const [gmCol, tierCol] = table.cols;
  const userCol = rows[table.r].map(cellText).indexOf('Username');
  const gms = [];
  for (const data of rows.slice(table.r + 1)) {
    const name = cellText(data[gmCol]);
    if (name) gms.push({ name, tier: cellText(data[tierCol]), username: userCol < 0 ? '' : cellText(data[userCol]), successes });
  }
  return { gms };
}

/** M/D/YYYY HH:MM:SS in the sheet's time zone, the format Google Forms writes. */
export function formatTimestamp(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year:   'numeric', month:  'numeric', day:    'numeric',
      hour:   '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  return `${parts.month}/${parts.day}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export class Hud {
  constructor(sheets, spreadsheetId, { now = () => new Date(), drive = null } = {}) {
    this.sheets = sheets;
    this.drive = drive;
    this.id = spreadsheetId;
    this.now = now;
    this.cached = null;
    this.metaCache = null;
  }

  async meta() {
    if (!this.metaCache) {
      const res = await this.sheets.spreadsheets.get({
        spreadsheetId: this.id,
        fields:        'properties(title,timeZone),namedRanges(name,range),sheets(properties(sheetId,title),tables(name,range,columnProperties(columnName)))',
      });
      const tabs = (res.data.sheets ?? []).map((s) => s.properties);
      const titleOf = (sheetId) => tabs.find((t) => t.sheetId === sheetId)?.title;
      const all = Object.fromEntries((res.data.namedRanges ?? []).map((n) => [n.name, n.range]));
      const names = Object.fromEntries(Object.entries(NAMES)
        .map(([key, opts]) => [key, opts.find((n) => all[n])]).filter(([, n]) => n));
      const named = Object.fromEntries(Object.entries(names).map(([key, n]) => [key, all[n]]));
      const tables = (res.data.sheets ?? []).flatMap((s) => s.tables ?? []);
      const columnsOf = (t) => (t?.columnProperties ?? []).map((c) => c.columnName);
      const gmTable = tables.find((t) => t.name === 'GmSetup');
      const respTable = tables.find((t) => t.name === RESPONSES);
      this.metaCache = {
        title:     res.data.properties.title,
        timeZone:  res.data.properties.timeZone,
        tabs:      tabs.map((t) => t.title),
        responses: tabs.find((t) => t.title === RESPONSES)?.sheetId,
        progress:  tabs.find((t) => t.title === PROGRESS)?.sheetId,
        named,
        names,
        gmTable:   gmTable && {
          a1:       a1(titleOf(gmTable.range.sheetId), gmTable.range),
          rows:     gmTable.range.endRowIndex - gmTable.range.startRowIndex,
          username: columnsOf(gmTable)[2] === 'Username',
        },
        pressedBy: columnsOf(respTable)[3] === 'Pressed by',
        responsesEnd: respTable?.range?.endRowIndex,
      };
    }
    return this.metaCache;
  }

  /** Forget cached reads, after the bot itself changes the sheet. */
  invalidate() {
    this.cached = null;
    this.metaCache = null;
  }

  /** Runs writes to Responses one at a time, so two presses can't pick the same row. */
  #serial(fn) {
    const run = (this.queue ?? Promise.resolve()).then(fn);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Config's GM table plus the House GM, Staff and tiers, re-read at most once a minute. */
  async setup() {
    if (this.cached && this.now() - this.cached.at < CACHE_MS) return this.cached.setup;
    const { names } = await this.meta();
    const wanted = [...ROSTER, 'scenarioTiers'].filter((n) => names[n]);
    const res = await this.sheets.spreadsheets.values.batchGet({ spreadsheetId: this.id, ranges: [SETUP_RANGE, ...wanted.map((n) => names[n])] });
    const [config, ...rest] = (res.data.valueRanges ?? []).map((v) => v.values ?? []);
    const got = Object.fromEntries(wanted.map((n, i) => [n, rest[i].flat().map(cellText).filter(Boolean)]));
    const setup = {
      ...readSetup(config ?? []),
      houseGm: got.houseGm?.[0] ?? '',
      staff:   got.staff ?? [],
      tiers:   parseTiers(got.scenarioTiers?.join(',')),
    };
    this.cached = { at: this.now(), setup };
    return setup;
  }

  /** Problems that would stop /special setup from filling in this sheet. */
  async setupProblems() {
    const { named, gmTable } = await this.meta();
    const missing = [...ROSTER, 'scenarioTiers'].filter((n) => !named[n]).map((n) => NAMES[n][0]);
    const problems = missing.length ? [`missing named range(s) ${missing.join(', ')}`] : [];
    if (!gmTable) problems.push('no GmSetup table');
    return problems;
  }

  async #write(range, values) {
    await this.sheets.spreadsheets.values.update({
      spreadsheetId: this.id, range, valueInputOption: 'RAW', requestBody: { values },
    });
  }

  /** Writes a list down a named range, blanking the rest; throws if it won't fit. */
  async #writeList(key, items) {
    const { named, names } = await this.meta();
    const r = named[key];
    const height = r.endRowIndex - r.startRowIndex;
    if (items.length > height) throw new RangeError(`${names[key]} holds ${height}; got ${items.length}`);
    await this.#write(names[key], Array.from({ length: height }, (_, i) => [items[i] ?? '']));
  }

  /** Title, time zone (if given), House GM and the bot's version; clears the GM table and Staff. */
  async initialize({ title, timeZone, houseGm, runnerVersion }) {
    const properties = { ...(title ? { title } : {}), ...(timeZone ? { timeZone } : {}) };
    if (Object.keys(properties).length) {
      await this.sheets.spreadsheets.batchUpdate({
        spreadsheetId: this.id,
        requestBody:   { requests: [{ updateSpreadsheetProperties: { properties, fields: Object.keys(properties).join(',') } }] },
      });
    }
    const { names } = await this.meta();
    await this.#write(names.houseGm, [[houseGm]]);
    if (runnerVersion && names.runnerVersion) await this.#write(names.runnerVersion, [[runnerVersion]]);
    await this.#writeList('staff', []);
    await this.#writeGms([]);
    this.invalidate();
  }

  /** Hands the HUD to another House GM, renaming it to match. */
  async setHouseGm(username, title) {
    await this.sheets.spreadsheets.batchUpdate({
      spreadsheetId: this.id,
      requestBody:   { requests: [{ updateSpreadsheetProperties: { properties: { title }, fields: 'title' } }] },
    });
    await this.#write((await this.meta()).names.houseGm, [[username]]);
    this.invalidate();
  }

  async setStaff(names) {
    await this.#writeList('staff', names);
    this.invalidate();
  }

  /** Replaces one tier's GMs ({ name, username }), keeping the others; rows are ordered by the scenario's tiers. */
  async setTierGms(tier, picks) {
    const { gms, tiers } = await this.setup();
    const rank = (t) => (tiers.indexOf(t) + 1 || tiers.length + 1);
    const rows = [
      ...gms.filter((g) => g.tier !== tier).map((g) => [g.name, g.tier, g.username]),
      ...picks.map((p) => [p.name, tier, p.username]),
    ];
    rows.sort((a, b) => rank(a[1]) - rank(b[1]));
    await this.#writeGms(rows);
    this.invalidate();
  }

  async #writeGms(rows) {
    const { gmTable } = await this.meta();
    const height = gmTable.rows - 1;
    if (rows.length > height) throw new RangeError(`the GM table holds ${height} GMs; got ${rows.length}`);
    const [tab, cells] = gmTable.a1.split('!');
    const [, col, row] = cells.match(/^([A-Z]+)(\d+)/);
    const width = gmTable.username ? 3 : 2;
    const body = Array.from({ length: height }, (_, i) => (rows[i] ?? ['', '', '']).slice(0, width));
    await this.#write(`${tab}!${col}${Number(row) + 1}`, body);
  }

  /** Shares the sheet as Editor with each address; returns the ones Google refused. */
  async share(emails) {
    const failed = [];
    for (const emailAddress of emails) {
      try {
        await this.drive.permissions.create({
          fileId: this.id, sendNotificationEmail: true, requestBody: { type: 'user', role: 'writer', emailAddress },
        });
      } catch {
        failed.push(emailAddress);
      }
    }
    return failed;
  }

  /**
   * Publishes the whole file, republished on every change, and returns a link that opens on
   * Progress; null, publishing nothing, if there's no Progress tab.
   */
  async publish() { //+gm-hud-publish-progress
    const { progress } = await this.meta();
    if (progress === undefined) return null;
    const head = { fileId: this.id, revisionId: 'head', fields: 'publishedLink' };
    const res = await this.drive.revisions.update({
      ...head, requestBody: { published: true, publishAuto: true, publishedOutsideDomain: true },
    });
    const link = res.data.publishedLink ?? (await this.drive.revisions.get(head)).data.publishedLink;
    if (!link) throw new Error('Drive published the sheet but gave no link');
    return publishedTab(link, progress);
  }

  /** Takes the sheet off the web. */
  async unpublish() {
    await this.drive.revisions.update({ fileId: this.id, revisionId: 'head', requestBody: { published: false } });
  }

  /** Problems that would stop the bot from working with this sheet. */
  async check() {
    const { tabs, responses } = await this.meta();
    const problems = [];
    if (!tabs.includes('Config')) problems.push('no Config tab');
    if (responses === undefined) problems.push(`no ${RESPONSES} tab`);
    if (!problems.length) {
      const { gms } = await this.setup();
      if (!gms.length) problems.push('no GMs in the Config GM table');
      else if (!gms[0].successes.length) problems.push('no successes in the Config Successes column');
    }
    return problems;
  }

  /**
   * Adds Timestamp, GM, success and (if the HUD has the column) the presser's username in the
   * Responses table's first empty row, appending only when the table is full. Append alone
   * would skip the table's blank rows, which Sheets counts as part of the table.
   */
  report(gm, success, pressedBy = '') {
    return this.#serial(async () => {
      const { timeZone, pressedBy: hasColumn, responsesEnd } = await this.meta();
      const row = [formatTimestamp(this.now(), timeZone), gm, success, ...(hasColumn ? [pressedBy] : [])];
      const last = hasColumn ? 'D' : 'C';
      const res = await this.sheets.spreadsheets.values.get({ spreadsheetId: this.id, range: `${RESPONSES}!A:${last}` });
      const rows = res.data.values ?? [];
      let used = rows.length;
      while (used > 1 && rows[used - 1].every((c) => cellText(c) === '')) used--;
      const at = Math.max(used, 1) + 1;  // 1-based sheet row after the last filled one
      if (responsesEnd && at <= responsesEnd) {
        await this.sheets.spreadsheets.values.update({
          spreadsheetId: this.id, range: `${RESPONSES}!A${at}:${last}${at}`, valueInputOption: 'USER_ENTERED', requestBody: { values: [row] },
        });
      } else {
        await this.sheets.spreadsheets.values.append({
          spreadsheetId:    this.id,
          range:            `${RESPONSES}!A:${last}`,
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody:      { values: [row] },
        });
      }
      return row;
    });
  }

  /** Deletes the GM's most recent report; returns it, or null if there was none. */
  undoLast(gm) {
    return this.#serial(() => this.#undoLast(gm));
  }

  async #undoLast(gm) {
    const { responses } = await this.meta();
    const res = await this.sheets.spreadsheets.values.get({ spreadsheetId: this.id, range: `${RESPONSES}!A:C` });
    const rows = res.data.values ?? [];
    let index = -1;
    for (let i = rows.length - 1; i > 0; i--) {
      if (String(rows[i][1] ?? '').trim() === gm) { index = i; break; }
    }
    if (index < 0) return null;
    const removed = [...rows[index]];
    await this.sheets.spreadsheets.batchUpdate({
      spreadsheetId: this.id,
      requestBody:   {
        requests: [{
          deleteDimension: {
            range: { sheetId: responses, dimension: 'ROWS', startIndex: index, endIndex: index + 1 },
          },
        }],
      },
    });
    return removed;
  }
}
