const STORAGE_KEY = 'itchAccountSwitcherState';

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeState(raw) {
  const accounts = Array.isArray(raw?.accounts) ? raw.accounts : [];
  const activeAccountId =
    typeof raw?.activeAccountId === 'string' && accounts.some((a) => a.id === raw.activeAccountId)
      ? raw.activeAccountId
      : null;

  return { accounts, activeAccountId };
}

export async function getState() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeState(result?.[STORAGE_KEY]);
}

export async function saveState(state) {
  const normalized = normalizeState(state);
  await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  return normalized;
}

export function findAccountByUsername(accounts, username) {
  if (typeof username !== 'string' || !username.trim()) {
    return null;
  }
  const target = username.trim().toLowerCase();
  return (
    accounts.find(
      (account) => typeof account.username === 'string' && account.username.trim().toLowerCase() === target
    ) || null
  );
}

export async function upsertAccount({
  username = null,
  displayName = null,
  customLabel = '',
  avatarUrl = null,
  cookies,
}) {
  const state = await getState();
  const now = Date.now();
  const cleanUsername = typeof username === 'string' && username.trim() ? username.trim() : null;
  const cleanDisplayName =
    typeof displayName === 'string' && displayName.trim() ? displayName.trim() : cleanUsername;
  const cleanCustomLabel = typeof customLabel === 'string' ? customLabel.trim() : '';

  const existing = findAccountByUsername(state.accounts, cleanUsername);

  if (existing) {
    const updated = {
      ...existing,
      username: cleanUsername || existing.username,
      displayName: cleanDisplayName || existing.displayName,
      customLabel: cleanCustomLabel || existing.customLabel || '',
      avatarUrl: avatarUrl || existing.avatarUrl || null,
      cookies,
      lastUsedAt: now,
    };

    const accounts = state.accounts.map((acc) => (acc.id === existing.id ? updated : acc));
    const nextState = await saveState({
      accounts,
      activeAccountId: updated.id,
    });
    return { account: updated, state: nextState };
  }

  const created = {
    id: generateId(),
    username: cleanUsername,
    displayName: cleanDisplayName || cleanCustomLabel || 'Account itch.io',
    customLabel: cleanCustomLabel,
    avatarUrl: avatarUrl || null,
    cookies,
    savedAt: now,
    lastUsedAt: now,
  };

  const nextState = await saveState({
    accounts: [...state.accounts, created],
    activeAccountId: created.id,
  });

  return { account: created, state: nextState };
}

export async function updateAccountCookies(accountId, cookies, metadataPatch = {}) {
  const state = await getState();
  let updatedAccount = null;

  const accounts = state.accounts.map((acc) => {
    if (acc.id !== accountId) {
      return acc;
    }
    updatedAccount = {
      ...acc,
      cookies,
      displayName: metadataPatch.displayName || acc.displayName,
      avatarUrl: metadataPatch.avatarUrl || acc.avatarUrl,
      lastUsedAt: Date.now(),
    };
    return updatedAccount;
  });

  if (!updatedAccount) {
    return { account: null, state };
  }

  const nextState = await saveState({
    accounts,
    activeAccountId: state.activeAccountId,
  });
  return { account: updatedAccount, state: nextState };
}

export async function renameAccount(accountId, customLabel) {
  const state = await getState();
  const cleanLabel = typeof customLabel === 'string' ? customLabel.trim() : '';
  let found = false;

  const accounts = state.accounts.map((acc) => {
    if (acc.id !== accountId) {
      return acc;
    }
    found = true;
    return {
      ...acc,
      customLabel: cleanLabel,
    };
  });

  if (!found) {
    throw new Error('Account not found.');
  }

  return saveState({
    accounts,
    activeAccountId: state.activeAccountId,
  });
}

export async function deleteAccount(accountId) {
  const state = await getState();
  const accounts = state.accounts.filter((acc) => acc.id !== accountId);
  const activeAccountId = state.activeAccountId === accountId ? null : state.activeAccountId;

  return saveState({
    accounts,
    activeAccountId,
  });
}

export async function setActiveAccountId(accountId) {
  const state = await getState();
  const now = Date.now();
  const accounts = accountId
    ? state.accounts.map((acc) => (acc.id === accountId ? { ...acc, lastUsedAt: now } : acc))
    : state.accounts;

  return saveState({
    accounts,
    activeAccountId: accountId || null,
  });
}
