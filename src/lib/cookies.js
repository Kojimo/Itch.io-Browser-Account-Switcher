const MANAGED_DOMAINS = new Set(['itch.io', '.itch.io']);

export const EXCLUDED_COOKIE_NAMES = new Set([
  'cf_clearance',
  '__cf_bm',
  '__cflb',
  '_cfuvid',
  '__cfruid',
  '_gid',
]);

export const EXCLUDED_COOKIE_PREFIXES = ['cf_', '__cf', '_ga', '_gat'];

const VALID_SAME_SITE = new Set([
  'no_restriction',
  'lax',
  'strict',
  'unspecified',
]);

export function isManagedItchCookie(cookie) {
  if (!cookie || typeof cookie.name !== 'string' || typeof cookie.domain !== 'string') {
    return false;
  }

  const domain = cookie.domain.toLowerCase();
  if (!MANAGED_DOMAINS.has(domain)) {
    return false;
  }

  const nameLower = cookie.name.toLowerCase();
  if (EXCLUDED_COOKIE_NAMES.has(nameLower)) {
    return false;
  }

  return !EXCLUDED_COOKIE_PREFIXES.some((prefix) => nameLower.startsWith(prefix));
}

export function buildCookieUrl(cookie) {
  const rawDomain = typeof cookie?.domain === 'string' && cookie.domain ? cookie.domain : 'itch.io';
  const host = rawDomain.replace(/^\.+/, '');
  const rawPath = typeof cookie?.path === 'string' && cookie.path ? cookie.path : '/';
  const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  return `https://${host}${normalizedPath}`;
}

export function serializeCookie(cookie) {
  const serialized = {
    name: cookie.name,
    value: cookie.value ?? '',
    domain: cookie.domain || 'itch.io',
    hostOnly: Boolean(cookie.hostOnly),
    path: cookie.path || '/',
    secure: Boolean(cookie.secure),
    httpOnly: Boolean(cookie.httpOnly),
    sameSite: VALID_SAME_SITE.has(cookie.sameSite) ? cookie.sameSite : 'unspecified',
    session: Boolean(cookie.session),
  };

  if (typeof cookie.expirationDate === 'number') {
    serialized.expirationDate = cookie.expirationDate;
  }

  if (cookie.partitionKey) {
    serialized.partitionKey = cookie.partitionKey;
  }

  return serialized;
}

export async function getCookieStoreIdForTab(tabId) {
  if (typeof tabId !== 'number') {
    return undefined;
  }
  try {
    const stores = await chrome.cookies.getAllCookieStores();
    const match = stores.find((store) => Array.isArray(store.tabIds) && store.tabIds.includes(tabId));
    return match?.id;
  } catch {
    return undefined;
  }
}

export async function getCookieStoreIdForActiveTab() {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || typeof activeTab.id !== 'number') {
      return undefined;
    }
    return getCookieStoreIdForTab(activeTab.id);
  } catch {
    return undefined;
  }
}

async function getManagedItchCookies(storeId) {
  const query = { domain: 'itch.io' };
  if (storeId) {
    query.storeId = storeId;
  }

  const allCookies = await chrome.cookies.getAll(query);
  return allCookies.filter(isManagedItchCookie);
}

export async function snapshotItchCookies(storeId) {
  const managed = await getManagedItchCookies(storeId);
  return managed.map(serializeCookie);
}

export async function clearItchCookies(storeId) {
  const managed = await getManagedItchCookies(storeId);

  await Promise.all(
    managed.map((cookie) => {
      const details = {
        url: buildCookieUrl(cookie),
        name: cookie.name,
      };
      if (storeId) {
        details.storeId = storeId;
      }
      if (cookie.partitionKey) {
        details.partitionKey = cookie.partitionKey;
      }
      return chrome.cookies.remove(details);
    })
  );
}

export async function restoreItchCookies(cookies, storeId) {
  if (!Array.isArray(cookies) || cookies.length === 0) {
    throw new Error('No saved cookies available for this account.');
  }

  const nowSec = Date.now() / 1000;

  for (const cookie of cookies) {
    const details = {
      url: buildCookieUrl(cookie),
      name: cookie.name,
      value: cookie.value ?? '',
      path: cookie.path || '/',
      secure: Boolean(cookie.secure),
      httpOnly: Boolean(cookie.httpOnly),
    };

    // Omit domain when hostOnly === true so Chrome stores a host-only cookie
    // instead of creating a duplicate ".itch.io" cookie.
    if (!cookie.hostOnly && cookie.domain) {
      details.domain = cookie.domain;
    }

    if (VALID_SAME_SITE.has(cookie.sameSite)) {
      details.sameSite = cookie.sameSite;
      if (cookie.sameSite === 'no_restriction') {
        details.secure = true;
      }
    }

    if (!cookie.session && typeof cookie.expirationDate === 'number') {
      details.expirationDate = cookie.expirationDate;
    }

    if (storeId) {
      details.storeId = storeId;
    }

    if (cookie.partitionKey) {
      details.partitionKey = cookie.partitionKey;
    }

    try {
      const result = await chrome.cookies.set(details);
      if (!result && cookie.name === 'itchio') {
        throw new Error('Unable to restore the primary "itchio" session cookie.');
      }
    } catch (error) {
      const isExpiredSecondary =
        cookie.name !== 'itchio' &&
        !cookie.session &&
        typeof cookie.expirationDate === 'number' &&
        cookie.expirationDate <= nowSec;

      if (isExpiredSecondary) {
        continue;
      }

      if (cookie.name === 'itchio') {
        throw new Error(
          `Unable to restore the "itchio" session cookie: ${error?.message || 'unknown error'}`
        );
      }
    }
  }
}

export function hasAuthCookie(cookies) {
  if (!Array.isArray(cookies)) {
    return false;
  }
  return cookies.some((cookie) => cookie?.name === 'itchio' && Boolean(cookie.value));
}

export function isSessionExpired(cookies, nowSec = Date.now() / 1000) {
  if (!Array.isArray(cookies)) {
    return true;
  }

  const authCookie = cookies.find((cookie) => cookie?.name === 'itchio' && Boolean(cookie.value));
  if (!authCookie) {
    return true;
  }

  if (typeof authCookie.expirationDate === 'number') {
    return authCookie.expirationDate <= nowSec;
  }

  return false;
}
