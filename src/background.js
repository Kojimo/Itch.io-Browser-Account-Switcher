import {
  getCookieStoreIdForActiveTab,
  getCookieStoreIdForTab,
  hasAuthCookie,
  snapshotItchCookies,
} from './lib/cookies.js';
import { getState, renameAccount } from './lib/storage.js';
import {
  logoutAndRemoveAccount,
  navigateToItchLogin,
  prepareNewAccountLogin,
  reloadItchTabs,
  saveCurrentAccount,
  switchToAccount,
  syncMatchingSavedAccount,
} from './lib/switcher.js';
import { sanitizeAccountForUi, sanitizeStateForUi } from './lib/ui-state.js';
import { detectCurrentUser } from './lib/itch.js';

function getAccountDisplayLabel(account) {
  if (!account) {
    return null;
  }
  return (
    account.customLabel ||
    account.displayName ||
    (account.username ? `@${account.username}` : 'Account itch.io')
  );
}

export function isAllowedSender(sender, runtimeId = chrome?.runtime?.id) {
  if (sender?.id && runtimeId && sender.id !== runtimeId) {
    return false;
  }

  if (!sender?.tab) {
    // Extension contexts (popup, service worker) do not have sender.tab.
    return !sender?.id || !runtimeId || sender.id === runtimeId;
  }

  const rawUrl = sender.url || sender.tab.url;
  if (typeof rawUrl !== 'string') {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'chrome-extension:') {
      return Boolean(runtimeId && parsed.hostname === runtimeId);
    }
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'itch.io' || parsed.hostname.endsWith('.itch.io'))
    );
  } catch {
    return false;
  }
}

async function enforceTrustedStorageAccess() {
  try {
    if (typeof chrome !== 'undefined' && typeof chrome.storage?.local?.setAccessLevel === 'function') {
      await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    }
  } catch {
    // Ignore on Chromium builds or test environments without setAccessLevel.
  }
}

export async function notifyItchTabsStateChanged(sanitizedState) {
  try {
    if (typeof chrome === 'undefined' || !chrome.tabs?.query || !chrome.tabs?.sendMessage) {
      return 0;
    }
    const tabs = await chrome.tabs.query({
      url: ['https://itch.io/*', 'https://*.itch.io/*'],
    });
    let notified = 0;
    await Promise.all(
      tabs.map(async (tab) => {
        if (typeof tab.id !== 'number') {
          return;
        }
        try {
          await chrome.tabs.sendMessage(tab.id, {
            type: 'STATE_UPDATED',
            payload: { state: sanitizedState },
          });
          notified += 1;
        } catch {
          // Tab may not have the content script loaded yet.
        }
      })
    );
    return notified;
  } catch {
    return 0;
  }
}

async function updateActionTitle(state) {
  try {
    const active = state?.accounts?.find((acc) => acc.id === state.activeAccountId) || null;
    const label = getAccountDisplayLabel(active);
    const title = label ? `Account Switcher — ${label}` : 'Account Switcher for itch.io';
    await chrome.action.setTitle({ title });
  } catch {
    // Ignore title errors if action API is unavailable in tests.
  }
}

export function isContentScriptSender(sender) {
  return (
    typeof sender?.tab?.id === 'number' &&
    !(typeof sender.url === 'string' && sender.url.startsWith('chrome-extension://'))
  );
}

export async function resolveStoreId(payload, sender) {
  if (isContentScriptSender(sender)) {
    // A content script may only act on its own tab's cookie store: never trust
    // a storeId supplied in the payload.
    const tabStoreId = await getCookieStoreIdForTab(sender.tab.id);
    if (!tabStoreId) {
      throw new Error('Unable to determine the tab cookie store.');
    }
    return tabStoreId;
  }
  if (payload && typeof payload.storeId === 'string' && payload.storeId) {
    return payload.storeId;
  }
  if (typeof sender?.tab?.id === 'number') {
    const tabStoreId = await getCookieStoreIdForTab(sender.tab.id);
    if (tabStoreId) {
      return tabStoreId;
    }
  }
  return getCookieStoreIdForActiveTab();
}

// Session cookie value -> username verified against itch.io. Kept only in
// service worker memory so each session is verified once per worker lifetime.
const MAX_VERIFIED_SESSIONS = 32;
const verifiedSessions = new Map();

export function clearVerifiedSessions() {
  verifiedSessions.clear();
}

function cacheVerifiedSession(sessionValue, verified) {
  if (verifiedSessions.has(sessionValue)) {
    verifiedSessions.delete(sessionValue);
  } else if (verifiedSessions.size >= MAX_VERIFIED_SESSIONS) {
    const oldestKey = verifiedSessions.keys().next().value;
    if (oldestKey !== undefined) {
      verifiedSessions.delete(oldestKey);
    }
  }
  verifiedSessions.set(sessionValue, verified);
}

export async function resolveTrustedCurrentUser(claimedUser, sender, storeId) {
  if (!isContentScriptSender(sender)) {
    // Popup/extension pages detect the user themselves via detectCurrentUser().
    return claimedUser || null;
  }
  if (!claimedUser?.loggedIn) {
    // A logged-out (or missing) claim never causes a cookie snapshot write.
    return null;
  }
  if (sender.tab.incognito) {
    // The service worker fetch uses the regular cookie store: cannot verify.
    return null;
  }

  const cookies = await snapshotItchCookies(storeId);
  const sessionValue = cookies.find((c) => c.name === 'itchio' && c.value)?.value;
  if (!sessionValue) {
    return null;
  }

  const cached = verifiedSessions.get(sessionValue);
  if (cached) {
    return cached;
  }

  const detected = await detectCurrentUser();
  if (detected?.loggedIn !== true || !detected.username) {
    return null;
  }

  const verified = {
    loggedIn: true,
    username: detected.username,
    displayName: detected.displayName || detected.username,
    avatarUrl: detected.avatarUrl || null,
  };
  cacheVerifiedSession(sessionValue, verified);
  return verified;
}

async function handleMessage(message, sender) {
  if (!isAllowedSender(sender)) {
    throw new Error('Unauthorized origin.');
  }

  const { type, payload = {} } = message || {};
  const storeId = await resolveStoreId(payload, sender);
  const isContentScriptTab = isContentScriptSender(sender);
  const getTrustedUser = () => resolveTrustedCurrentUser(payload.currentUser, sender, storeId);

  switch (type) {
    case 'GET_STATE': {
      const state = await getState();
      const currentCookies = await snapshotItchCookies(storeId);
      await updateActionTitle(state);
      return {
        data: {
          state: sanitizeStateForUi(state),
          hasAuthCookie: hasAuthCookie(currentCookies),
        },
        afterResponse: null,
      };
    }

    case 'SYNC_ACTIVE': {
      const result = await syncMatchingSavedAccount({
        currentUser: await getTrustedUser(),
        storeId,
      });
      await updateActionTitle(result.state);
      const sanitizedState = sanitizeStateForUi(result.state);
      return {
        data: {
          matchedAccountId: result.matchedAccountId,
          state: sanitizedState,
        },
        afterResponse: () => notifyItchTabsStateChanged(sanitizedState),
      };
    }

    case 'SAVE_CURRENT': {
      let identity = payload;
      if (isContentScriptTab) {
        const verified = await resolveTrustedCurrentUser({ loggedIn: true }, sender, storeId);
        if (!verified) {
          throw new Error(
            'Unable to verify the active itch.io account. Try again or save from the extension popup.'
          );
        }
        identity = verified;
      }
      const result = await saveCurrentAccount({
        username: identity.username,
        displayName: identity.displayName,
        customLabel: isContentScriptTab ? '' : payload.customLabel,
        avatarUrl: identity.avatarUrl,
        storeId,
      });
      await updateActionTitle(result.state);
      const sanitizedState = sanitizeStateForUi(result.state);
      return {
        data: {
          account: sanitizeAccountForUi(result.account),
          state: sanitizedState,
        },
        afterResponse: () => notifyItchTabsStateChanged(sanitizedState),
      };
    }

    case 'SWITCH_ACCOUNT': {
      const result = await switchToAccount(payload.accountId, {
        currentUser: await getTrustedUser(),
        storeId,
        deferReload: isContentScriptTab,
      });
      await updateActionTitle(result.state);
      return {
        data: {
          account: sanitizeAccountForUi(result.account),
          reloadedTabsCount: result.reloadedTabsCount,
          state: sanitizeStateForUi(result.state),
        },
        afterResponse: isContentScriptTab ? () => reloadItchTabs(storeId) : null,
      };
    }

    case 'PREPARE_NEW_LOGIN': {
      const result = await prepareNewAccountLogin({
        currentUser: await getTrustedUser(),
        storeId,
        deferNavigation: isContentScriptTab,
      });
      await updateActionTitle(result.state);
      return {
        data: {
          state: sanitizeStateForUi(result.state),
        },
        afterResponse: isContentScriptTab ? () => navigateToItchLogin() : null,
      };
    }

    case 'RENAME_ACCOUNT': {
      const state = await renameAccount(payload.accountId, payload.customLabel);
      await updateActionTitle(state);
      const sanitizedState = sanitizeStateForUi(state);
      return {
        data: { state: sanitizedState },
        afterResponse: () => notifyItchTabsStateChanged(sanitizedState),
      };
    }

    case 'DELETE_ACCOUNT': {
      // "Log out from this account": end the session on itch.io, then remove it.
      const result = await logoutAndRemoveAccount(payload.accountId, { storeId });
      if (result.removedSession) {
        verifiedSessions.delete(result.removedSession);
      }
      await updateActionTitle(result.state);
      const sanitizedState = sanitizeStateForUi(result.state);
      return {
        data: { state: sanitizedState, remoteLogout: result.remoteLogout },
        afterResponse: () => notifyItchTabsStateChanged(sanitizedState),
      };
    }

    default:
      throw new Error(`Unsupported action: ${String(type)}`);
  }
}

// Every message changes or reads the itch.io cookie store. Logging out a saved
// account temporarily swaps its cookies into the regular store, so operations
// run one at a time to never observe (or save) that intermediate state.
let operationChain = Promise.resolve();

export function runSerialized(task) {
  const run = operationChain.then(task, task);
  operationChain = run.catch(() => {});
  return run;
}

async function initBackground() {
  await enforceTrustedStorageAccess();
  const state = await getState();
  await updateActionTitle(state);
}

enforceTrustedStorageAccess().catch(() => {});

if (typeof chrome !== 'undefined' && chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    initBackground().catch(() => {});
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    initBackground().catch(() => {});
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
      try {
        const { data, afterResponse } = await runSerialized(() => handleMessage(message, sender));
        sendResponse({ ok: true, data });
        if (typeof afterResponse === 'function') {
          Promise.resolve(afterResponse()).catch(() => {});
        }
      } catch (error) {
        sendResponse({
          ok: false,
          error: error?.message || 'Unexpected error during operation.',
        });
      }
    })();
    return true;
  });
}
