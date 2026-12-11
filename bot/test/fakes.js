// In-memory stand-ins for the Sheets and Drive APIs and Discord interactions.

export const CONFIG_ROWS = [
  ['System', 'Role', 'Part', 'Successes', '', 'GM', 'Tier'],
  ['XFS', 'b:Start', 'Intro', '', '', 'Gm One', '1–2'],
  ['', 'c:Primary', 'Part 1', 'Alpha', '', 'Gm Two', '3–4'],
  ['', 'c:Primary', 'Part 1', 'Beta', '', '', ''],
  ['', 'c:Secondary', 'Part 2', 'Alpha', '', '', ''],
  ['', 'c:Primary', 'Part 2', 'Gamma', '', '', ''],
];

// Named ranges as cell lists (each a column of `height` cells), keyed by name
export const NAMED = {
  houseGm:       { height: 1, values: [] },
  staff:         { height: 3, values: ['Staffer'] },
  scenarioTiers: { height: 1, values: ['1-2, 3-4'] },
  sessionStart:  { height: 1, values: [] },
  eventStart:    { height: 1, values: [] },
};

export const PUBLISHED = 'https://docs.google.com/spreadsheets/d/e/2PACX-published/pubhtml';
const GM_TABLE = { sheetId: 200, startRowIndex: 0, endRowIndex: 6, startColumnIndex: 5, endColumnIndex: 7 };
const colIndex = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export function fakeSheets({
  config = CONFIG_ROWS,
  responses = [['Timestamp', 'GM', 'Which success?']],
  tabs = ['Config', 'Responses'],
  named = NAMED,
  gmTable = true,
  gmRange = GM_TABLE,
  gmColumns = ['GM', 'Tier'],
  pressedBy = false,
  responsesRows = null,  // rows the Responses table spans, header included; default: exactly its data
} = {}) {
  const state = {
    config:    config.map((r) => [...r]),
    responses: responses.map((r) => [...r]),
    named:     Object.fromEntries(Object.entries(named).map(([k, v]) => [k, { ...v, values: [...v.values] }])),
    timeZone:  'America/New_York',
    title:     'Test HUD',
    shared:    [],
    published: [],
    calls:     [],
  };
  const read = (range) => {
    if (state.named[range]) return state.named[range].values.map((v) => [v]);
    return (/^'?Config/.test(range) ? state.config : state.responses).map((r) => [...r]);
  };
  const write = (range, values) => {
    if (state.named[range]) { state.named[range].values = values.map((r) => r[0]); return; }
    const [, col, row] = range.match(/!([A-Z]+)(\d+)/);
    const grid = /^'?Config/.test(range) ? state.config : state.responses;
    values.forEach((vals, i) => vals.forEach((v, j) => {
      const r = Number(row) - 1 + i;
      while (grid.length <= r) grid.push([]);
      grid[r][colIndex(col) + j] = v;
    }));
  };
  // Like Sheets, the field mask decides whether tables come back with their column names
  const columns = (req, names) => (/columnProperties/.test(req.fields ?? '') ? { columnProperties: names.map((columnName) => ({ columnName })) } : {});
  const sheets = {
    spreadsheets: {
      get: async (req) => {
        state.calls.push(['get', req]);
        return { data: {
          properties:  { title: state.title, timeZone: state.timeZone },
          namedRanges: Object.entries(state.named).map(([name, n], i) => ({
            name, range: { sheetId: 200, startRowIndex: 20 + i * 5, endRowIndex: 20 + i * 5 + n.height, startColumnIndex: 0, endColumnIndex: 1 },
          })),
          sheets: tabs.map((title, i) => ({
            properties: { sheetId: title === 'Config' ? 200 : 100 + i, title },
            ...(title === 'Config' && gmTable ? { tables: [{ name: 'GmSetup', range: gmRange, ...columns(req, gmColumns) }] } : {}),
            ...(title === 'Responses' ? { tables: [{
              name:  'Responses',
              range: { sheetId: 100 + i, startRowIndex: 0, endRowIndex: responsesRows ?? state.responses.length, startColumnIndex: 0, endColumnIndex: pressedBy ? 4 : 3 },
              ...columns(req, ['Timestamp', 'GM', 'Which success?', ...(pressedBy ? ['Pressed by'] : [])]),
            }] } : {}),
          })),
        } };
      },
      batchUpdate: async (req) => {
        state.calls.push(['batchUpdate', req]);
        for (const r of req.requestBody.requests) {
          if (r.deleteDimension) state.responses.splice(r.deleteDimension.range.startIndex, 1);
          if (r.updateSpreadsheetProperties) Object.assign(state, r.updateSpreadsheetProperties.properties);
        }
        return { data: {} };
      },
      values: {
        get: async (req) => {
          state.calls.push(['values.get', req]);
          return { data: { values: read(req.range) } };
        },
        batchGet: async (req) => {
          state.calls.push(['values.batchGet', req]);
          return { data: { valueRanges: req.ranges.map((range) => ({ values: read(range) })) } };
        },
        update: async (req) => {
          state.calls.push(['values.update', req]);
          write(req.range, req.requestBody.values);
          return { data: {} };
        },
        append: async (req) => {
          state.calls.push(['values.append', req]);
          state.responses.push(...req.requestBody.values);
          return { data: {} };
        },
      },
    },
  };
  const drive = {
    revisions: {
      update: async (req) => {
        if (state.publishFails) throw Object.assign(new Error('forbidden'), { status: 403 });
        state.published.push(req);
        return { data: state.linkOnGet ? {} : { publishedLink: PUBLISHED } };
      },
      get: async () => ({ data: state.published.length ? { publishedLink: PUBLISHED } : {} }),
    },
    permissions: {
      create: async (req) => {
        const email = req.requestBody.emailAddress;
        if (email.endsWith('@refused.example')) throw Object.assign(new Error('refused'), { status: 400 });
        state.shared.push(email);
        return { data: {} };
      },
    },
  };
  return { sheets, drive, state };
}

const ADMINISTRATOR = 1n << 3n;

/** A text channel: sent messages land in `sent` (and `history`), pins work unless `canPin` is false. */
export function fakeChannel(sent = [], { canPin = true, history = [] } = {}) {
  const channel = {
    id: 'c1', name: 'gm-room', sent, history, pinned: [],
    send: async (payload) => {
      sent.push(payload);
      const msg = {
        ...payload, author: { id: 'bot' }, components: payload.components ?? [],
        pin: async () => { if (!canPin) throw new Error('Missing Permissions'); channel.pinned.push(msg); },
        unpin: async () => { channel.pinned = channel.pinned.filter((m) => m !== msg); },
        edit: async (p) => Object.assign(msg, p),
      };
      history.unshift(msg);
      return msg;
    },
    messages: {
      fetch: async () => new Map(history.map((m, i) => [i, m])),
      fetchPins: async () => ({ items: channel.pinned.map((message) => ({ message })), hasMore: false }),
    },
  };
  return channel;
}

// `who` defaults to a server administrator; pass names and perms to vary it
export function fakeInteraction({ sub, hud, customId, who = {}, options = {}, fields = {}, users = [], values = [] } = {}) {
  const sent = [];
  const replies = [];
  const updates = [];
  const modals = [];
  const { id = 'u1', username = 'tester', globalName = null, nick = null, perms = ADMINISTRATOR } = who;
  return {
    sent,
    replies,
    updates,
    modals,
    customId,
    values,
    users:             new Map(users.map((u, i) => [`id${i}`, { username: u }])),
    guildId:           'g1',
    user:              { tag: username, id, username, globalName },
    member:            { nick },
    memberPermissions: { has: (bit) => (perms & bit) === bit },
    client:    { user: { id: 'bot' } },
    options:   { getSubcommand: () => sub, getString: (name) => (name === 'hud' ? hud : options[name]), getBoolean: (name) => options[name] ?? null },
    fields:    { getTextInputValue: (name) => fields[name] },
    channel:   fakeChannel(sent),
    message:   { components: [] },
    deferReply:  async () => {},
    deferUpdate: async () => {},
    reply:       async (msg) => replies.push(msg),
    editReply:   async (msg) => replies.push(msg),
    followUp:    async (msg) => replies.push(msg),
    update:      async (msg) => updates.push(msg),
    showModal:   async (m) => modals.push(m),
  };
}
