// Who may do what, by Discord username only (see README: Who can do what).

const ADMINISTRATOR = 1n << 3n;

const norm = (s) => String(s ?? '').trim().toLowerCase();

export const isAdmin = (interaction) => Boolean(interaction.memberPermissions?.has(ADMINISTRATOR));

/** Whether the presser is this GM: their username matches the GM's Username, or the GM name if that's blank. */
export function isGm(interaction, gm) {
  const me = norm(interaction.user?.username);
  return Boolean(me) && me === norm(gm.username || gm.name);
}

/** Whether the presser is the HUD's House GM, on its Staff list, or a server administrator. */
export function isOrganizer(interaction, { houseGm = '', staff = [] } = {}) {
  if (isAdmin(interaction)) return true;
  const me = norm(interaction.user?.username);
  return Boolean(me) && [houseGm, ...staff].map(norm).includes(me);
}
