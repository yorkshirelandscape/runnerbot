// GM panels: one message per GM with a button per success, plus Undo.
// Button IDs carry everything a press needs, so the bot keeps no session state.

const PREFIX = 'ss';
const PER_ROW = 5;
const MAX_ROWS = 5;
const STYLE = { primary: 1, secondary: 2, danger: 4 };
export const LABEL_MAX = 80;

export const reportId = (sheet, g, s) => `${PREFIX}:r:${sheet}:${g}:${s}`;
export const undoId = (sheet, g) => `${PREFIX}:u:${sheet}:${g}`;

/** { kind: 'report'|'undo', sheet, gm, success? } or null for IDs that aren't ours. */
export function parseId(customId) {
  const [prefix, kind, sheet, g, s] = String(customId).split(':');
  if (prefix !== PREFIX || !sheet) return null;
  const gm = Number(g);
  if (!Number.isInteger(gm)) return null;
  if (kind === 'r' && Number.isInteger(Number(s))) return { kind: 'report', sheet, gm, success: Number(s) };
  if (kind === 'u') return { kind: 'undo', sheet, gm };
  return null;
}

const button = (label, customId, style, disabled = false) =>
  ({ type: 2, style, label: label.slice(0, LABEL_MAX), custom_id: customId, disabled });

/** Message payload for one GM's panel. */
export function gmPanel(sheet, gmIndex, gm, { disabled = false } = {}) {
  const buttons = gm.successes
    .slice(0, PER_ROW * (MAX_ROWS - 1))
    .map((name, s) => button(name, reportId(sheet, gmIndex, s), STYLE.primary, disabled));
  const rows = [];
  for (let i = 0; i < buttons.length; i += PER_ROW) {
    rows.push({ type: 1, components: buttons.slice(i, i + PER_ROW) });
  }
  rows.push({ type: 1, components: [button('Undo last', undoId(sheet, gmIndex), STYLE.secondary, disabled)] });
  const tier = gm.tier ? ` · Tier ${gm.tier}` : '';
  return { content: `**${gm.name}**${tier}`, components: rows };
}

/** The GM name a panel message shows (its leading bold text), or null. */
export const panelGm = (content) => String(content ?? '').match(/^\*\*(.+?)\*\*(?: · Tier |$)/)?.[1] ?? null;

/** A copy of a message's component rows with every button disabled. */
export function disableAll(rows) {
  return rows.map((row) => ({
    type:       1,
    components: row.components.map((c) => ({ ...c, disabled: true })),
  }));
}

export const isOurs = (customId) => String(customId ?? '').startsWith(`${PREFIX}:`);
