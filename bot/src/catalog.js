// Drive lookups for /special setup. The specials it offers are the Google Sheets in one folder, which must be
// shared with the bot and viewable by anyone with the link (so House GMs can copy them).

const TTL_MS = 5 * 60_000;
const SHEET = 'application/vnd.google-apps.spreadsheet';

/** Returns an async function listing { id, name } templates, cached for five minutes. */
export function catalogFor(drive, folderId, { now = Date.now } = {}) {
  let hit = null;
  return async function catalog() {
    if (!folderId) return [];
    if (hit && now() - hit.at < TTL_MS) return hit.list;
    const res = await drive.files.list({
      q:        `'${folderId}' in parents and mimeType = '${SHEET}' and trashed = false`,
      fields:   'files(id,name)',
      orderBy:  'name',
      pageSize: 100,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    hit = { at: now(), list: res.data.files ?? [] };
    return hit.list;
  };
}

/** Returns an async function listing sheets shared with the bot since a time, newest first. */
export function recentCopiesFor(drive) {
  return async function recentCopies(sinceMs) {
    const res = await drive.files.list({
      q:        `mimeType = '${SHEET}' and sharedWithMe = true and trashed = false and createdTime > '${new Date(sinceMs).toISOString()}'`,
      fields:   'files(id,name,createdTime,sharingUser(displayName,emailAddress),owners(displayName,emailAddress))',
      orderBy:  'createdTime desc',
      pageSize: 10,
    });
    return (res.data.files ?? []).map((f) => ({
      id:      f.id,
      name:    f.name,
      created: Date.parse(f.createdTime),
      by:      f.sharingUser?.displayName || f.owners?.[0]?.displayName || f.sharingUser?.emailAddress || 'someone',
    }));
  };
}
