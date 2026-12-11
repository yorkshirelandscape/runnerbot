// A channel's HUD is remembered as a pinned message from the bot, so plain /special start
// and /special update know which sheet to use without the bot storing anything.

import { parseSheetId } from './hud.js';

const MARK = 'GM HUD for this channel';
const PROGRESS_MARK = 'Follow along';
const SUPPRESS_EMBEDS = 1 << 2;

const url = (sheet) => `https://docs.google.com/spreadsheets/d/${sheet}/edit`;
const marked = (msg, botId, mark) => msg.author?.id === botId && String(msg.content ?? '').includes(mark);
const isLink = (msg, botId) => marked(msg, botId, MARK);
const target = (msg) => msg.content.match(/\(<([^>]+)>\)/)?.[1];

export const linkMessage = (title, sheet) =>
  ({ content: `📌 **${MARK}:** [${title}](<${url(sheet)}>)`, flags: SUPPRESS_EMBEDS });

export const progressMessage = (title, link) =>
  ({ content: `📺 **${PROGRESS_MARK}:** [${title} — Progress](<${link}>)`, flags: SUPPRESS_EMBEDS });

async function pins(channel) {
  const { messages } = channel;
  if (messages.fetchPins) return (await messages.fetchPins()).items.map((p) => p.message);
  return [...(await messages.fetchPinned()).values()];
}

/** The sheet ID the bot pinned in this channel, or null. */
export async function linkedSheet(channel, botId) {
  const msg = (await pins(channel)).find((m) => isLink(m, botId));
  return msg ? parseSheetId(target(msg)) : null;
}

/**
 * Posts and pins a message carrying `mark`, unpinning the bot's earlier ones; keeps a lone earlier
 * one that already points at `same`. False if the pin failed (no Pin Messages); the post stays.
 */
async function pinReplacing(channel, botId, mark, message, same) {
  const old = (await pins(channel)).filter((m) => marked(m, botId, mark));
  if (old.length === 1 && same(target(old[0]))) return true;
  for (const m of old) await m.unpin().catch(() => {});
  const msg = await channel.send(message);
  return msg.pin().then(() => true, () => false);
}

/** Posts and pins the channel's HUD link, replacing any earlier one; false if the pin failed. */
export const linkChannel = (channel, botId, title, sheet) =>
  pinReplacing(channel, botId, MARK, linkMessage(title, sheet), (t) => parseSheetId(t) === sheet);

/** Unpins the bot's Progress links; returns how many. */
export async function unpinProgress(channel, botId) {
  const old = (await pins(channel)).filter((m) => marked(m, botId, PROGRESS_MARK));
  for (const m of old) await m.unpin().catch(() => {});
  return old.length;
}

/** Posts and pins the published Progress link for players, replacing any earlier one; false if the pin failed. */
export const pinProgress = (channel, botId, title, link) =>
  pinReplacing(channel, botId, PROGRESS_MARK, progressMessage(title, link), (t) => t === link);
