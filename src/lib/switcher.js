import {
  clearItchCookies,
  hasAuthCookie,
  restoreItchCookies,
  snapshotItchCookies,
} from './cookies.js';
import { logoutCurrentItchSession } from './itch.js';
import {
  deleteAccount,
  findAccountByUsername,
  getState,
  setActiveAccountId,
  updateAccountCookies,
  upsertAccount,
} from './storage.js';

function isItchLoginUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname === 'itch.io' && parsed.pathname.startsWith('/login');
  } catch {
    return false;
  }
}

function isItchSiteUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && (parsed.hostname === 'itch.io' || parsed.hostname.endsWith('.itch.io'));
  } catch {
    return false;
  }
}

async function refreshMatchingAccountSnapshot(currentUser, storeId, excludeAccountId = null) {
  if (!currentUser?.loggedIn || !currentUser.username) {
    return null;
  }

  const state = await getState();
  const match = findAccountByUsername(state.accounts, currentUser.username);
  if (!match || (excludeAccountId && match.id === excludeAccountId)) {
    return null;
  }

  const currentCookies = await snapshotItchCookies(storeId);
  if (!hasAuthCookie(currentCookies)) {
    return null;
  }

  const { account } = await updateAccountCookies(match.id, currentCookies, {
    displayName: currentUser.displayName,
    avatarUrl: currentUser.avatarUrl,
  });
  return account;
}

export async function reloadItchTabs(storeId) {
  const tabs = await chrome.tabs.query({
    url: ['https://itch.io/*', 'https://*.itch.io/*'],
  });

  let allowedTabIds = null;
  if (storeId) {
    try {
      const stores = await chrome.cookies.getAllCookieStores();
      const store = stores.find((s) => s.id === storeId);
      if (store && Array.isArray(store.tabIds)) {
        allowedTabIds = new Set(store.tabIds);
      }
    } catch {
      allowedTabIds = null;
    }
  }

  const targetTabs = tabs.filter(
    (tab) => typeof tab.id === 'number' && (!allowedTabIds || allowedTabIds.has(tab.id))
  );

  await Promise.all(
    targetTabs.map((tab) => {
      if (isItchLoginUrl(tab.url)) {
        return chrome.tabs.update(tab.id, { url: 'https://itch.io/' });
      }
      return chrome.tabs.reload(tab.id);
    })
  );

  return targetTabs.length;
}

export async function saveCurrentAccount({
  username = null,
  displayName = null,
  customLabel = '',
  avatarUrl = null,
  storeId,
}) {
  const cookies = await snapshotItchCookies(storeId);
  if (!hasAuthCookie(cookies)) {
    throw new Error('No itch.io session cookie found. Please sign in to itch.io first.');
  }

  return upsertAccount({
    username,
    displayName,
    customLabel,
    avatarUrl,
    cookies,
  });
}

export async function syncMatchingSavedAccount({ currentUser, storeId }) {
  if (!currentUser?.loggedIn || !currentUser.username) {
    const state = await getState();
    return { matchedAccountId: null, state };
  }

  const cookies = await snapshotItchCookies(storeId);
  if (!hasAuthCookie(cookies)) {
    const state = await getState();
    return { matchedAccountId: null, state };
  }

  const state = await getState();
  const match = findAccountByUsername(state.accounts, currentUser.username);
  if (!match) {
    const { account, state: nextState } = await upsertAccount({
      username: currentUser.username,
      displayName: currentUser.displayName,
      avatarUrl: currentUser.avatarUrl,
      cookies,
    });
    return { matchedAccountId: account.id, state: nextState };
  }

  await updateAccountCookies(match.id, cookies, {
    displayName: currentUser.displayName,
    avatarUrl: currentUser.avatarUrl,
  });
  const nextState = await setActiveAccountId(match.id);
  return { matchedAccountId: match.id, state: nextState };
}

export async function switchToAccount(
  accountId,
  { currentUser = null, storeId, deferReload = false } = {}
) {
  const state = await getState();
  const target = state.accounts.find((acc) => acc.id === accountId);

  if (!target) {
    throw new Error('Saved account not found.');
  }
  if (!Array.isArray(target.cookies) || !hasAuthCookie(target.cookies)) {
    throw new Error('The saved session for this account does not contain valid cookies.');
  }

  // Refresh the outgoing account's snapshot only if we positively know it matches
  // a different saved account, so we never overwrite the wrong account.
  await refreshMatchingAccountSnapshot(currentUser, storeId, target.id);

  await clearItchCookies(storeId);
  await restoreItchCookies(target.cookies, storeId);

  const nextState = await setActiveAccountId(target.id);
  const reloadedTabsCount = deferReload ? 0 : await reloadItchTabs(storeId);

  const updatedTarget = nextState.accounts.find((acc) => acc.id === target.id) || target;
  return {
    account: updatedTarget,
    reloadedTabsCount,
    state: nextState,
  };
}

export async function navigateToItchLogin() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab && typeof activeTab.id === 'number' && isItchSiteUrl(activeTab.url)) {
    await chrome.tabs.update(activeTab.id, { url: 'https://itch.io/login' });
  } else {
    await chrome.tabs.create({ url: 'https://itch.io/login' });
  }
}

export async function prepareNewAccountLogin({
  currentUser = null,
  storeId,
  deferNavigation = false,
} = {}) {
  await refreshMatchingAccountSnapshot(currentUser, storeId);
  await clearItchCookies(storeId);
  const nextState = await setActiveAccountId(null);

  if (!deferNavigation) {
    await navigateToItchLogin();
  }

  return { state: nextState };
}

function getSessionValue(cookies) {
  if (!Array.isArray(cookies)) {
    return null;
  }
  return cookies.find((c) => c?.name === 'itchio' && c.value)?.value || null;
}

export async function logoutSavedAccountSession(account) {
  const targetSession = getSessionValue(account?.cookies);
  if (!targetSession) {
    return { status: 'already_logged_out' };
  }

  const previousCookies = await snapshotItchCookies(undefined);
  if (getSessionValue(previousCookies) === targetSession) {
    const result = await logoutCurrentItchSession();
    // The account is being removed: drop its cookies locally even if the
    // server logout failed, so it is not silently re-saved on the next sync.
    await clearItchCookies(undefined);
    return result;
  }

  let result = { status: 'failed', reason: 'unable to load the saved session' };
  try {
    await clearItchCookies(undefined);
    await restoreItchCookies(account.cookies, undefined);
    result = await logoutCurrentItchSession();
  } catch (error) {
    result = { status: 'failed', reason: error?.message || 'unable to load the saved session' };
  } finally {
    await clearItchCookies(undefined);
    if (hasAuthCookie(previousCookies)) {
      await restoreItchCookies(previousCookies, undefined);
    }
  }
  return result;
}

export async function logoutAndRemoveAccount(accountId, { storeId } = {}) {
  const state = await getState();
  const target = state.accounts.find((acc) => acc.id === accountId);
  if (!target) {
    throw new Error('Saved account not found.');
  }

  const targetSession = getSessionValue(target.cookies);
  const { status: remoteLogout } = await logoutSavedAccountSession(target);

  if (storeId && targetSession) {
    const storeCookies = await snapshotItchCookies(storeId);
    if (getSessionValue(storeCookies) === targetSession) {
      await clearItchCookies(storeId);
    }
  }

  const nextState = await deleteAccount(accountId);
  return { remoteLogout, removedSession: targetSession, state: nextState };
}
