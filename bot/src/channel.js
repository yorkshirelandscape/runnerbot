// A channel's HUD is remembered as a pinned message from the bot, so plain /special start
// and /special update know which sheet to use without the bot storing anything.

import { parseSheetId } from './hud.js';

const MARK = 'GM HUD for this channel';
const SUPPRESS_EMBEDS = 1 << 2;

const url = (sheet) => `https://docs.google.com/spreadsheets/d/${sheet}/edit`;
const isLink = (msg, botId) => msg.author?.id === botId && String(msg.content ?? '').includes(MARK);

export const linkMessage = (title, sheet) =>
  ({ content: `📌 **${MARK}:** [${title}](<${url(sheet)}>)`, flags: SUPPRESS_EMBEDS });

async function pins(channel) {
  const { messages } = channel;
  if (messages.fetchPins) return (await messages.fetchPins()).items.map((p) => p.message);
  return [...(await messages.fetchPinned()).values()];
}

/** The sheet ID the bot pinned in this channel, or null. */
export async function linkedSheet(channel, botId) {
  const msg = (await pins(channel)).find((m) => isLink(m, botId));
  return msg ? parseSheetId(msg.content.match(/\(<([^>]+)>\)/)?.[1]) : null;
}

/**
 * Posts and pins the channel's HUD link, unpinning any earlier one. Returns false if the
 * pin failed (the bot lacks Pin Messages), in which case the message stays unpinned.
 */
export async function linkChannel(channel, botId, title, sheet) {
  const old = (await pins(channel)).filter((m) => isLink(m, botId));
  if (old.length === 1 && parseSheetId(old[0].content.match(/\(<([^>]+)>\)/)?.[1]) === sheet) return true;
  for (const m of old) await m.unpin().catch(() => {});
  const msg = await channel.send(linkMessage(title, sheet));
  return msg.pin().then(() => true, () => false);
}
