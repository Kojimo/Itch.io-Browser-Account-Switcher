import { isSessionExpired } from './cookies.js';
import { sanitizeAvatarUrl } from './itch.js';

export function sanitizeAccountForUi(account, nowSec = Date.now() / 1000) {
  if (!account) {
    return null;
  }

  return {
    id: account.id,
    username: account.username || null,
    displayName: account.displayName || null,
    customLabel: account.customLabel || '',
    avatarUrl: sanitizeAvatarUrl(account.avatarUrl),
    savedAt: account.savedAt || null,
    lastUsedAt: account.lastUsedAt || null,
    isExpired: isSessionExpired(account.cookies, nowSec),
  };
}

export function sanitizeStateForUi(state, nowSec = Date.now() / 1000) {
  const accounts = Array.isArray(state?.accounts)
    ? state.accounts.map((acc) => sanitizeAccountForUi(acc, nowSec)).filter(Boolean)
    : [];

  return {
    accounts,
    activeAccountId:
      typeof state?.activeAccountId === 'string' &&
      accounts.some((acc) => acc.id === state.activeAccountId)
        ? state.activeAccountId
        : null,
  };
}
