// Time zones for /special setup: found by IANA name, place, abbreviation or UTC offset.

// [IANA zone, label, search words]; the first 25 are what an empty search shows
const COMMON = [
  ['America/New_York', 'US Eastern (New York)', 'et est edt'],
  ['America/Chicago', 'US Central (Chicago)', 'ct cst cdt'],
  ['America/Denver', 'US Mountain (Denver)', 'mt mst mdt'],
  ['America/Phoenix', 'US Arizona (Phoenix)', 'mst'],
  ['America/Los_Angeles', 'US Pacific (Los Angeles)', 'pt pst pdt'],
  ['America/Anchorage', 'US Alaska (Anchorage)', 'akt akst akdt'],
  ['Pacific/Honolulu', 'US Hawaii (Honolulu)', 'hst'],
  ['America/Halifax', 'Canada Atlantic (Halifax)', 'ast adt'],
  ['America/St_Johns', 'Canada Newfoundland (St. John’s)', 'nst ndt'],
  ['Europe/London', 'UK (London)', 'gmt bst british'],
  ['Europe/Dublin', 'Ireland (Dublin)', 'ist gmt irish'],
  ['Europe/Paris', 'Central Europe (Paris)', 'cet cest'],
  ['Europe/Berlin', 'Central Europe (Berlin)', 'cet cest'],
  ['Europe/Athens', 'Eastern Europe (Athens)', 'eet eest'],
  ['Australia/Sydney', 'Australia Eastern (Sydney)', 'aet aest aedt'],
  ['Australia/Adelaide', 'Australia Central (Adelaide)', 'act acst acdt'],
  ['Australia/Perth', 'Australia Western (Perth)', 'awst'],
  ['Pacific/Auckland', 'New Zealand (Auckland)', 'nzst nzdt'],
  ['Asia/Kolkata', 'India (Kolkata)', 'ist india calcutta'],
  ['Asia/Tokyo', 'Japan (Tokyo)', 'jst'],
  ['Asia/Singapore', 'Singapore', 'sgt'],
  ['Asia/Manila', 'Philippines (Manila)', 'pht'],
  ['America/Sao_Paulo', 'Brazil (São Paulo)', 'brt brasilia'],
  ['Europe/Lisbon', 'Portugal (Lisbon)', 'wet west'],
  ['UTC', 'UTC', 'utc gmt z zulu'],
  ['Europe/Moscow', 'Russia (Moscow)', 'msk'],
  ['Asia/Jerusalem', 'Israel (Jerusalem)', 'ist idt'],
  ['Africa/Johannesburg', 'South Africa (Johannesburg)', 'sast'],
  ['Asia/Shanghai', 'China (Shanghai)', 'cst china beijing'],
  ['Asia/Hong_Kong', 'Hong Kong', 'hkt'],
  ['Asia/Seoul', 'Korea (Seoul)', 'kst'],
].map(([zone, label, words]) => ({ zone, label, words: words.split(' '), text: `${label} ${zone.replace(/_/g, ' ')}`.toLowerCase() }));

const canonical = (zone) => new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
const covered = new Set(COMMON.map((c) => canonical(c.zone)));
const OTHERS = Intl.supportedValuesOf('timeZone')
  .filter((zone) => !covered.has(canonical(zone)))
  .map((zone) => ({ zone, label: zone.replace(/_/g, ' '), words: [], text: zone.replace(/_/g, ' ').toLowerCase() }));
const ALL = [...COMMON, ...OTHERS];
const MAX = 25;
const OFFSET = /^(?:utc|gmt)?\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?$/;

/** Minutes ahead of UTC in `zone` at `date`. */
export function offsetMinutes(zone, date) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(date).find((p) => p.type === 'timeZoneName').value;
  const m = name.match(/([+-])(\d{2}):(\d{2})/);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

const showOffset = (min) => {
  if (!min) return 'UTC';
  const a = Math.abs(min);
  return `UTC${min < 0 ? '−' : '+'}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}`;
};

function matches(typed, date) {
  const q = String(typed ?? '').trim().toLowerCase();
  if (!q) return COMMON.slice(0, MAX);
  const off = q.match(OFFSET);
  if (off) {
    const want = (off[1] === '+' ? 1 : -1) * (Number(off[2]) * 60 + Number(off[3] ?? 0));
    return ALL.filter((z) => offsetMinutes(z.zone, date) === want);
  }
  const exact = ALL.filter((z) => z.words.includes(q) || z.zone.toLowerCase() === q);
  if (exact.length) return exact;
  const loose = q.replace(/[_\s]+/g, ' ');
  return ALL.filter((z) => z.text.includes(loose));
}

const labelOf = (z, date) => `${z.label} · ${showOffset(offsetMinutes(z.zone, date))}`;

/** Up to 25 autocomplete choices for what's typed so far, with offsets as of `date`. */
export const zoneChoices = (typed, date = new Date()) =>
  matches(typed, date).slice(0, MAX).map((z) => ({ name: labelOf(z, date), value: z.zone }));

/**
 * The zone meant by a choice or by typed text, if it's clear: an exact zone name, or matches
 * that all share one offset on `date`. Null otherwise.
 */
export function resolveZone(typed, date = new Date()) {
  const q = String(typed ?? '').trim();
  if (!q) return null;
  const exact = ALL.find((z) => z.zone.toLowerCase() === q.toLowerCase());
  if (exact) return exact.zone;
  const found = matches(q, date);
  if (!found.length) return null;
  const off = offsetMinutes(found[0].zone, date);
  return found.every((z) => offsetMinutes(z.zone, date) === off) ? found[0].zone : null;
}

/** "US Central (Chicago)" for common zones, else the zone name. */
export const zoneLabel = (zone) => ALL.find((z) => z.zone === zone)?.label ?? zone;
