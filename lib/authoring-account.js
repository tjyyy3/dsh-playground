// The Author workbench and Host use the same stable identity from /auth/me.
export function uploadAccountIdentity(user) {
  const id = user?.id;
  if ((typeof id === 'string' && id) || Number.isSafeInteger(id)) return { accountId: String(id) };
  const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (/^[^\s@]+@[^\s@]+$/.test(email)) return { accountEmail: email };
}
