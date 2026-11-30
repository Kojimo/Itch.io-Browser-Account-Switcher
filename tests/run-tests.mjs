import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// Minimal deterministic Chrome API mocks (cookies, storage.local, tabs)
function createChromeMock() {
  const storageData = {};
  const cookieJar = [];
  const tabsList = [];
  const reloadedTabIds = [];
  const updatedTabs = [];
  const createdTabs = [];
  const sentTabMessages = [];
  const storageAccessLevels = [];
  let nextTabId = 100;

  function matchesDomainQuery(cookieDomain, queryDomain) {
    if (!queryDomain) return true;
    const c = cookieDomain.toLowerCase();
    const q = queryDomain.toLowerCase().replace(/^\./, '');
    return c === q || c === `.${q}` || c.endsWith(`.${q}`);
  }

  function samePartition(a, b) {
    return JSON.stringify(a || null) === JSON.stringify(b || null);
  }

  function matchesUrlPattern(url, patterns) {
    return patterns.some((pattern) => {
      if (pattern === 'https://itch.io/*') {
        return url.startsWith('https://itch.io/');
      }
      if (pattern === 'https://*.itch.io/*') {
        return /^https:\/\/[^/]+\.itch\.io\//.test(url);
      }
      return false;
    });
  }

  const chromeMock = {
    cookies: {
      async getAll(details = {}) {
        return cookieJar
          .filter((c) => {
            if (details.storeId && c.storeId !== details.storeId) return false;
            if (details.domain && !matchesDomainQuery(c.domain, details.domain)) return false;
            if (details.name && c.name !== details.name) return false;
            return true;
          })
          .map((c) => ({ ...c }));
      },
      async remove(details) {
        const host = new URL(details.url).hostname.toLowerCase();
        const storeId = details.storeId || '0';
        const idx = cookieJar.findIndex(
          (c) =>
            c.name === details.name &&
            (c.storeId || '0') === storeId &&
            (c.domain.replace(/^\./, '').toLowerCase() === host ||
              c.domain.toLowerCase() === `.${host}`) &&
            samePartition(c.partitionKey, details.partitionKey)
        );
        if (idx === -1) return null;
        const [removed] = cookieJar.splice(idx, 1);
        return { ...removed };
      },
      async set(details) {
        const parsed = new URL(details.url);
        const hostOnly = !details.domain;
        const domain = hostOnly ? parsed.hostname : details.domain;
        const storeId = details.storeId || '0';

        const record = {
          name: details.name,
          value: details.value ?? '',
          domain,
          hostOnly,
          path: details.path || '/',
          secure: Boolean(details.secure),
          httpOnly: Boolean(details.httpOnly),
          sameSite: details.sameSite || 'unspecified',
          session: typeof details.expirationDate !== 'number',
          ...(typeof details.expirationDate === 'number'
            ? { expirationDate: details.expirationDate }
            : {}),
          ...(details.partitionKey ? { partitionKey: details.partitionKey } : {}),
          storeId,
        };

        const existingIdx = cookieJar.findIndex(
          (c) =>
            c.name === record.name &&
            c.domain === record.domain &&
            c.path === record.path &&
            (c.storeId || '0') === storeId
        );
        if (existingIdx >= 0) {
          cookieJar[existingIdx] = record;
        } else {
          cookieJar.push(record);
        }
        return { ...record };
      },
      async getAllCookieStores() {
        return [
          {
            id: '0',
            tabIds: tabsList.filter((t) => (t.storeId || '0') === '0').map((t) => t.id),
          },
          {
            id: '1',
            tabIds: tabsList.filter((t) => t.storeId === '1').map((t) => t.id),
          },
        ];
      },
    },
    storage: {
      local: {
        async get(key) {
          if (typeof key === 'string') {
            return key in storageData ? { [key]: structuredClone(storageData[key]) } : {};
          }
          return structuredClone(storageData);
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            storageData[k] = structuredClone(v);
          }
        },
        async setAccessLevel(opts) {
          storageAccessLevels.push(opts?.accessLevel);
        },
      },
    },
    tabs: {
      async query(queryInfo = {}) {
        return tabsList
          .filter((t) => {
            if (queryInfo.active && !t.active) return false;
            if (queryInfo.currentWindow && !t.currentWindow) return false;
            if (queryInfo.url) {
              const patterns = Array.isArray(queryInfo.url) ? queryInfo.url : [queryInfo.url];
              if (!matchesUrlPattern(t.url, patterns)) return false;
            }
            return true;
          })
          .map((t) => ({ ...t }));
      },
      async reload(tabId) {
        reloadedTabIds.push(tabId);
      },
      async sendMessage(tabId, message) {
        sentTabMessages.push({ tabId, message: structuredClone(message) });
      },
      async update(tabId, props) {
        updatedTabs.push({ tabId, ...props });
        const tab = tabsList.find((t) => t.id === tabId);
        if (tab && props.url) {
          tab.url = props.url;
        }
        return tab ? { ...tab } : null;
      },
      async create(props) {
        const tab = {
          id: nextTabId++,
          url: props.url,
          active: true,
          currentWindow: true,
          storeId: '0',
        };
        tabsList.push(tab);
        createdTabs.push(tab);
        return { ...tab };
      },
    },
  };

  return {
    chromeMock,
    cookieJar,
    tabsList,
    reloadedTabIds,
    updatedTabs,
    createdTabs,
    sentTabMessages,
    storageAccessLevels,
    reset() {
      for (const k of Object.keys(storageData)) delete storageData[k];
      cookieJar.length = 0;
      tabsList.length = 0;
      reloadedTabIds.length = 0;
      updatedTabs.length = 0;
      createdTabs.length = 0;
      sentTabMessages.length = 0;
    },
  };
}

const mock = createChromeMock();
globalThis.chrome = mock.chromeMock;

const {
  isManagedItchCookie,
  restoreItchCookies,
  hasAuthCookie,
  isSessionExpired,
  snapshotItchCookies,
  clearItchCookies,
  getCookieStoreIdForTab,
} = await import('../src/lib/cookies.js');
const {
  parseUserFromHomeHtml,
  parseUserFromSettingsHtml,
  sanitizeAvatarUrl,
  extractCsrfToken,
  logoutCurrentItchSession,
} = await import('../src/lib/itch.js');
const {
  getState,
  renameAccount,
  deleteAccount,
} = await import('../src/lib/storage.js');
const {
  saveCurrentAccount,
  switchToAccount,
  prepareNewAccountLogin,
  syncMatchingSavedAccount,
  reloadItchTabs,
  navigateToItchLogin,
  logoutAndRemoveAccount,
} = await import('../src/lib/switcher.js');
const {
  sanitizeAccountForUi,
  sanitizeStateForUi,
} = await import('../src/lib/ui-state.js');
const {
  isAllowedSender,
  notifyItchTabsStateChanged,
  resolveStoreId,
  resolveTrustedCurrentUser,
  clearVerifiedSessions,
  runSerialized,
} = await import('../src/background.js');

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// 1. Cookie filtering tests
test('isManagedItchCookie accepts itch.io/.itch.io session cookies and excludes Cloudflare/analytics/subdomains', () => {
  assert.equal(isManagedItchCookie({ name: 'itchio', domain: '.itch.io' }), true);
  assert.equal(isManagedItchCookie({ name: 'itchio_id', domain: 'itch.io' }), true);
  assert.equal(isManagedItchCookie({ name: 'itchio_token', domain: '.itch.io' }), true);

  assert.equal(isManagedItchCookie({ name: 'cf_clearance', domain: '.itch.io' }), false);
  assert.equal(isManagedItchCookie({ name: '__cf_bm', domain: '.itch.io' }), false);
  assert.equal(isManagedItchCookie({ name: '__cflb', domain: 'itch.io' }), false);
  assert.equal(isManagedItchCookie({ name: '_cfuvid', domain: '.itch.io' }), false);
  assert.equal(isManagedItchCookie({ name: '_ga', domain: '.itch.io' }), false);
  assert.equal(isManagedItchCookie({ name: '_ga_12345', domain: '.itch.io' }), false);
  assert.equal(isManagedItchCookie({ name: '_gid', domain: '.itch.io' }), false);

  assert.equal(isManagedItchCookie({ name: 'itchio', domain: 'creator.itch.io' }), false);
  assert.equal(isManagedItchCookie({ name: 'game_save', domain: 'example.com' }), false);
});

// 2. Cookie restoration semantics tests
test('restoreItchCookies preserves hostOnly, domain, session, SameSite=no_restriction->secure, and storeId', async () => {
  mock.reset();
  const futureExp = Math.floor(Date.now() / 1000) + 86400;

  await restoreItchCookies(
    [
      {
        name: 'itchio',
        value: 'token-alpha',
        domain: '.itch.io',
        hostOnly: false,
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        session: false,
        expirationDate: futureExp,
      },
      {
        name: 'itchio_id',
        value: 'host-only-id',
        domain: 'itch.io',
        hostOnly: true,
        path: '/',
        secure: false,
        httpOnly: false,
        sameSite: 'no_restriction',
        session: true,
      },
    ],
    '0'
  );

  assert.equal(mock.cookieJar.length, 2);

  const auth = mock.cookieJar.find((c) => c.name === 'itchio');
  assert.equal(auth.hostOnly, false);
  assert.equal(auth.domain, '.itch.io');
  assert.equal(auth.expirationDate, futureExp);
  assert.equal(auth.session, false);
  assert.equal(auth.httpOnly, true);

  const hostOnlyCookie = mock.cookieJar.find((c) => c.name === 'itchio_id');
  assert.equal(hostOnlyCookie.hostOnly, true);
  assert.equal(hostOnlyCookie.domain, 'itch.io');
  assert.equal(hostOnlyCookie.session, true);
  assert.equal('expirationDate' in hostOnlyCookie, false);
  assert.equal(hostOnlyCookie.secure, true);
});

// 3. Session expiry & auth cookie checks
test('hasAuthCookie and isSessionExpired detect valid, missing, and expired sessions', () => {
  const now = 1_750_000_000;
  assert.equal(hasAuthCookie([]), false);
  assert.equal(hasAuthCookie([{ name: 'itchio', value: '' }]), false);
  assert.equal(hasAuthCookie([{ name: 'itchio', value: 'abc' }]), true);

  assert.equal(isSessionExpired([], now), true);
  assert.equal(
    isSessionExpired([{ name: 'itchio', value: 'abc', expirationDate: now - 10 }], now),
    true
  );
  assert.equal(
    isSessionExpired([{ name: 'itchio', value: 'abc', expirationDate: now + 3600 }], now),
    false
  );
  assert.equal(
    isSessionExpired([{ name: 'itchio', value: 'abc', session: true }], now),
    false
  );
});

// 4. HTML parsing tests (home & settings + XSS avatar sanitization)
test('parseUserFromHomeHtml handles real logged-out markup and logged-in markup variants', () => {
  const realLoggedOutHtml = `
    <div id="header_7728228" class="mobile_nav header_widget base_widget sticky">
      <div class="primary_header">
        <div id="user_panel_5232940" class="user_panel_widget base_widget">
          <a data-register_action="header" href="/login" class="panel_button" data-label="log_in">Log in</a><a data-register_action="header" href="/register" class="panel_button register_button" data-label="register">Register</a>
        </div>
      </div>
    </div>
  `;
  const out = parseUserFromHomeHtml(realLoggedOutHtml);
  assert.deepEqual(out, {
    loggedIn: false,
    username: null,
    displayName: null,
    avatarUrl: null,
    profileUrl: null,
  });

  const loggedInImgHtml = `
    <div id="user_panel_9911" class="user_panel_widget base_widget">
      <a href="/profile/alice_dev" class="user_profile_link">
        <img src="https://img.itch.zone/aW1hZ2UvMS5wbmc=/32x32%23/avatar.png" />
        <span class="user_name">Alice Studio</span>
      </a>
    </div>
  `;
  const alice = parseUserFromHomeHtml(loggedInImgHtml);
  assert.equal(alice.loggedIn, true);
  assert.equal(alice.username, 'alice_dev');
  assert.equal(alice.displayName, 'Alice Studio');
  assert.equal(alice.avatarUrl, 'https://img.itch.zone/aW1hZ2UvMS5wbmc=/32x32%23/avatar.png');

  const loggedInBgHtml = `
    <div id="user_panel_102" class="user_panel_widget base_widget">
      <div class="avatar" style="background-image: url('https://img.itch.zone/bob.png')"></div>
      <a href="https://bob-games.itch.io" class="panel_button"><span class="user_label">Bob Games</span></a>
    </div>
  `;
  const bob = parseUserFromHomeHtml(loggedInBgHtml);
  assert.equal(bob.loggedIn, true);
  assert.equal(bob.username, 'bob-games');
  assert.equal(bob.displayName, 'Bob Games');
  assert.equal(bob.avatarUrl, 'https://img.itch.zone/bob.png');

  assert.equal(parseUserFromHomeHtml('<html><body>Just a moment...</body></html>'), null);
  assert.equal(sanitizeAvatarUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeAvatarUrl('http://img.itch.zone/a.png'), null);
  assert.equal(sanitizeAvatarUrl('https://evil.example/tracker.png'), null);
  assert.equal(sanitizeAvatarUrl('https://itch.io.evil.example/a.png'), null);
  assert.equal(sanitizeAvatarUrl('https://static.itch.io/avatar.png'), 'https://static.itch.io/avatar.png');
  assert.equal(sanitizeAvatarUrl('/images/avatar.png'), 'https://itch.io/images/avatar.png');
});

test('parseUserFromSettingsHtml extracts username, displayName and handles /login redirect', () => {
  const redirectRes = parseUserFromSettingsHtml('<html></html>', 'https://itch.io/login?return_to=%2Fuser%2Fsettings');
  assert.equal(redirectRes.loggedIn, false);

  const settingsHtml = `
    <form>
      <input type="text" name="user[username]" value="alice_dev" />
      <input type="text" name="user[display_name]" value="Alice Indie" />
      <img src="https://img.itch.zone/avatar_alice.jpg" />
    </form>
  `;
  const parsed = parseUserFromSettingsHtml(settingsHtml, 'https://itch.io/user/settings');
  assert.deepEqual(parsed, {
    loggedIn: true,
    username: 'alice_dev',
    displayName: 'Alice Indie',
    avatarUrl: 'https://img.itch.zone/avatar_alice.jpg',
  });
});

// 5. End-to-end switcher flow (save A -> new login -> save B -> switch A -> rename/delete)
test('End-to-end account switching preserves Cloudflare/subdomain cookies and reloads tabs', async () => {
  mock.reset();
  const futureExp = Math.floor(Date.now() / 1000) + 36000;

  // Seed browser with Account A + Cloudflare + subdomain cookie
  await chrome.cookies.set({
    url: 'https://itch.io/',
    domain: '.itch.io',
    name: 'itchio',
    value: 'session-A',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    expirationDate: futureExp,
  });
  await chrome.cookies.set({
    url: 'https://itch.io/',
    name: 'itchio_token',
    value: 'csrf-A',
    secure: true,
  });
  await chrome.cookies.set({
    url: 'https://itch.io/',
    domain: '.itch.io',
    name: 'cf_clearance',
    value: 'cf-keep-me',
    secure: true,
    httpOnly: true,
  });
  await chrome.cookies.set({
    url: 'https://creator.itch.io/',
    name: 'game_progress',
    value: 'level-3',
    secure: true,
  });

  mock.tabsList.push(
    { id: 1, url: 'https://itch.io/my-collections', active: true, currentWindow: true, storeId: '0' },
    { id: 2, url: 'https://alice.itch.io/cool-game', active: false, currentWindow: true, storeId: '0' },
    { id: 3, url: 'https://example.com/', active: false, currentWindow: true, storeId: '0' }
  );

  // Save Account A
  const savedA = await saveCurrentAccount({
    username: 'alice',
    displayName: 'Alice',
    customLabel: 'Personale',
    avatarUrl: 'https://img.itch.zone/alice.png',
    storeId: '0',
  });
  assert.equal(savedA.account.username, 'alice');
  assert.equal(savedA.state.activeAccountId, savedA.account.id);

  // Prepare new account login -> must NOT delete cf_clearance or creator.itch.io cookie
  await prepareNewAccountLogin({
    currentUser: { loggedIn: true, username: 'alice', displayName: 'Alice' },
    storeId: '0',
  });

  const afterClear = await snapshotItchCookies('0');
  assert.equal(afterClear.length, 0);
  assert.ok(mock.cookieJar.some((c) => c.name === 'cf_clearance' && c.value === 'cf-keep-me'));
  assert.ok(mock.cookieJar.some((c) => c.name === 'game_progress' && c.domain === 'creator.itch.io'));
  assert.equal(mock.tabsList[0].url, 'https://itch.io/login');

  // Simulate user logging into Account B in browser
  await chrome.cookies.set({
    url: 'https://itch.io/',
    domain: '.itch.io',
    name: 'itchio',
    value: 'session-B',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    expirationDate: futureExp,
  });
  await chrome.cookies.set({
    url: 'https://itch.io/',
    name: 'itchio_token',
    value: 'csrf-B',
    secure: true,
  });

  const savedB = await saveCurrentAccount({
    username: 'bob_studio',
    displayName: 'Bob Studio',
    storeId: '0',
  });
  assert.equal(savedB.state.accounts.length, 2);

  // Simulate itch.io rotating Account B's token before user switches back to A
  await chrome.cookies.set({
    url: 'https://itch.io/',
    name: 'itchio_token',
    value: 'csrf-B-rotated',
    secure: true,
  });

  const switched = await switchToAccount(savedA.account.id, {
    currentUser: { loggedIn: true, username: 'bob_studio', displayName: 'Bob Studio' },
    storeId: '0',
  });

  assert.equal(switched.state.activeAccountId, savedA.account.id);
  assert.equal(switched.reloadedTabsCount, 2);

  // Tab 1 was on /login after prepareNewAccountLogin -> navigated to https://itch.io/;
  // Tab 2 on subdomain -> reloaded
  assert.equal(mock.tabsList[0].url, 'https://itch.io/');
  assert.deepEqual(mock.reloadedTabIds, [2]);

  // Verify Account A cookies are active in Chrome jar
  const activeAuth = mock.cookieJar.find((c) => c.name === 'itchio');
  assert.equal(activeAuth.value, 'session-A');

  // Verify Account B's rotated token was persisted before switching away
  const storedB = switched.state.accounts.find((a) => a.id === savedB.account.id);
  assert.equal(
    storedB.cookies.find((c) => c.name === 'itchio_token')?.value,
    'csrf-B-rotated'
  );

  // When Tab 1 is on https://itch.io/ (not /login), switching reloads BOTH Tab 1 and Tab 2
  mock.reloadedTabIds.length = 0;
  mock.updatedTabs.length = 0;
  await switchToAccount(savedB.account.id, {
    currentUser: { loggedIn: true, username: 'alice', displayName: 'Alice' },
    storeId: '0',
  });
  assert.deepEqual(mock.reloadedTabIds, [1, 2]);

  // Verify /login?return_to=... tab gets navigated to https://itch.io/ on switch
  mock.reloadedTabIds.length = 0;
  mock.updatedTabs.length = 0;
  mock.tabsList[0].url = 'https://itch.io/login?return_to=%2F';
  await switchToAccount(savedA.account.id, {
    currentUser: { loggedIn: true, username: 'bob_studio', displayName: 'Bob Studio' },
    storeId: '0',
  });
  assert.equal(mock.tabsList[0].url, 'https://itch.io/');
  assert.deepEqual(mock.reloadedTabIds, [2]);

  // Sync matching saved account + rename + delete
  const synced = await syncMatchingSavedAccount({
    currentUser: { loggedIn: true, username: 'bob_studio', displayName: 'Bob Studio Updated' },
    storeId: '0',
  });
  assert.equal(synced.matchedAccountId, savedB.account.id);

  const renamed = await renameAccount(savedA.account.id, 'Jam Account');
  assert.equal(renamed.accounts.find((a) => a.id === savedA.account.id).customLabel, 'Jam Account');

  const afterDelete = await deleteAccount(savedB.account.id);
  assert.equal(afterDelete.accounts.length, 1);
  assert.equal(afterDelete.activeAccountId, null);

  const finalState = await getState();
  assert.equal(finalState.accounts.length, 1);

  // Clean up test helper call check
  await clearItchCookies('0');
  assert.equal((await snapshotItchCookies('0')).length, 0);
});

// 6. UI state sanitizer & getCookieStoreIdForTab
test('sanitizeStateForUi strips raw cookies and computes isExpired accurately', () => {
  const now = 1_750_000_000;
  const rawState = {
    activeAccountId: 'acc-1',
    accounts: [
      {
        id: 'acc-1',
        username: 'kojimo',
        displayName: 'Kojimo',
        customLabel: 'Main',
        avatarUrl: 'https://img.itch.zone/k.png',
        cookies: [{ name: 'itchio', value: 'SECRET_SESSION', expirationDate: now + 1000 }],
        savedAt: 100,
        lastUsedAt: 200,
      },
      {
        id: 'acc-2',
        username: 'old_dev',
        displayName: 'Old Dev',
        customLabel: '',
        avatarUrl: null,
        cookies: [{ name: 'itchio', value: 'EXPIRED_SESSION', expirationDate: now - 50 }],
        savedAt: 50,
        lastUsedAt: 60,
      },
    ],
  };

  const sanitized = sanitizeStateForUi(rawState, now);
  assert.equal(sanitized.activeAccountId, 'acc-1');
  assert.equal(sanitized.accounts.length, 2);

  assert.equal('cookies' in sanitized.accounts[0], false);
  assert.equal(sanitized.accounts[0].isExpired, false);
  assert.equal(sanitized.accounts[0].username, 'kojimo');
  assert.equal(sanitized.accounts[0].customLabel, 'Main');

  assert.equal('cookies' in sanitized.accounts[1], false);
  assert.equal(sanitized.accounts[1].isExpired, true);
  assert.equal(sanitizeAccountForUi(null), null);
});

test('getCookieStoreIdForTab resolves cookie storeId by tab ID', async () => {
  mock.reset();
  mock.tabsList.push(
    { id: 10, url: 'https://itch.io/', storeId: '0' },
    { id: 25, url: 'https://itch.io/', storeId: '1' }
  );

  assert.equal(await getCookieStoreIdForTab(10), '0');
  assert.equal(await getCookieStoreIdForTab(25), '1');
  assert.equal(await getCookieStoreIdForTab(999), undefined);
  assert.equal(await getCookieStoreIdForTab(undefined), undefined);
});

// 7. Classic content script validation (MV3 non-module + i18n + URL helpers)
test('itch-menu.js loads as classic script and handles EN/IT locale detection and URL extraction', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const scriptPath = path.resolve(testDir, '../src/content/itch-menu.js');
  const source = fs.readFileSync(scriptPath, 'utf8');

  const sandbox = {
    URL,
    Set,
    Array,
    String,
    Number,
    Boolean,
    document: { addEventListener() {} },
    chrome: {},
    __ITCH_SWITCHER_TEST_MODE__: true,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'itch-menu.js' });

  const helpers = sandbox.__ITCH_SWITCHER_MENU_HELPERS__;
  assert.ok(helpers, 'Expected test helpers exported onto globalThis');

  assert.equal(
    helpers.detectLocale(
      { body: { classList: { contains: (c) => c === 'locale_it' } }, documentElement: { lang: 'en' } },
      null
    ),
    'it'
  );
  assert.equal(
    helpers.detectLocale(
      { body: { classList: { contains: () => false } }, documentElement: { lang: 'it-IT' } },
      null
    ),
    'it'
  );
  assert.equal(
    helpers.detectLocale(
      { body: { classList: { contains: () => false } }, documentElement: { lang: 'en' } },
      { textContent: 'Impostazioni' }
    ),
    'it'
  );
  assert.equal(
    helpers.detectLocale(
      { body: { classList: { contains: () => false } }, documentElement: { lang: 'en' } },
      { textContent: 'Settings' }
    ),
    'en'
  );

  assert.equal(helpers.extractUsernameFromUrl('/profile/kojimo'), 'kojimo');
  assert.equal(helpers.extractUsernameFromUrl('https://kojimo.itch.io'), 'kojimo');
  assert.equal(helpers.extractUsernameFromUrl('https://www.itch.io'), null);
  assert.equal(helpers.sanitizeAvatarUrl('https://img.itch.zone/avatar.png'), 'https://img.itch.zone/avatar.png');
  assert.equal(helpers.sanitizeAvatarUrl('https://evil.example/tracker.png'), null);
  assert.equal(helpers.sanitizeAvatarUrl('javascript:alert(1)'), null);
});

test('replaceSwitcherItemsAfter safely re-renders multiple times between Settings and Log out without NotFoundError', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const scriptPath = path.resolve(testDir, '../src/content/itch-menu.js');
  const source = fs.readFileSync(scriptPath, 'utf8');

  const sandbox = {
    URL,
    Set,
    Array,
    String,
    Number,
    Boolean,
    document: { addEventListener() {} },
    chrome: {},
    __ITCH_SWITCHER_TEST_MODE__: true,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'itch-menu.js' });
  const helpers = sandbox.__ITCH_SWITCHER_MENU_HELPERS__;

  function createFakeNode(label, attrs = {}) {
    return {
      label,
      attrs: { ...attrs },
      parentElement: null,
      getAttribute(name) {
        return name in this.attrs ? this.attrs[name] : null;
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.removeChild(this);
        }
      },
    };
  }

  const parentList = {
    children: [],
    get nextSibling() {
      return null;
    },
    appendChild(node) {
      this.insertBefore(node, null);
    },
    insertBefore(node, refNode) {
      const incoming = node.isFragment ? node.children : [node];
      if (refNode && refNode.parentElement !== this) {
        const err = new Error("Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node.");
        err.name = 'NotFoundError';
        throw err;
      }
      const insertIdx = refNode ? this.children.indexOf(refNode) : this.children.length;
      incoming.forEach((child, offset) => {
        if (child.parentElement) {
          child.parentElement.removeChild(child);
        }
        child.parentElement = this;
        this.children.splice(insertIdx + offset, 0, child);
      });
    },
    removeChild(node) {
      const idx = this.children.indexOf(node);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        node.parentElement = null;
      }
    },
    querySelectorAll(selector) {
      if (selector === '[data-itch-switcher="true"]') {
        return this.children.filter((c) => c.getAttribute('data-itch-switcher') === 'true');
      }
      return [];
    },
  };

  function makeLinkedNode(label, attrs = {}) {
    const node = createFakeNode(label, attrs);
    Object.defineProperty(node, 'nextSibling', {
      get() {
        if (!node.parentElement) return null;
        const idx = node.parentElement.children.indexOf(node);
        return idx >= 0 ? node.parentElement.children[idx + 1] || null : null;
      },
    });
    return node;
  }

  const viewProfile = makeLinkedNode('View profile');
  const settingsRow = makeLinkedNode('Settings');
  const logOut = makeLinkedNode('Log out');
  parentList.appendChild(viewProfile);
  parentList.appendChild(settingsRow);
  parentList.appendChild(logOut);

  // 1st render
  const frag1 = {
    isFragment: true,
    children: [
      makeLinkedNode('acc1-v1', { 'data-itch-switcher': 'true' }),
      makeLinkedNode('add-v1', { 'data-itch-switcher': 'true' }),
    ],
  };
  helpers.replaceSwitcherItemsAfter(parentList, settingsRow, frag1);
  assert.deepEqual(
    parentList.children.map((c) => c.label),
    ['View profile', 'Settings', 'acc1-v1', 'add-v1', 'Log out']
  );

  // 2nd render (simulating click -> handleSwitch -> renderAll re-render)
  const frag2 = {
    isFragment: true,
    children: [
      makeLinkedNode('acc1-v2', { 'data-itch-switcher': 'true' }),
      makeLinkedNode('add-v2', { 'data-itch-switcher': 'true' }),
    ],
  };
  helpers.replaceSwitcherItemsAfter(parentList, settingsRow, frag2);
  assert.deepEqual(
    parentList.children.map((c) => c.label),
    ['View profile', 'Settings', 'acc1-v2', 'add-v2', 'Log out']
  );
});

// 8. Sender authorization & deferred tab reload/navigation tests
test('isAllowedSender accepts popup, own extension tabs, and HTTPS itch.io tabs while rejecting foreign origins', () => {
  const runtimeId = 'ext123';

  assert.equal(isAllowedSender({ id: runtimeId }, runtimeId), true);
  assert.equal(
    isAllowedSender(
      {
        id: runtimeId,
        url: `chrome-extension://${runtimeId}/src/popup/popup.html`,
        tab: { id: 1, url: `chrome-extension://${runtimeId}/src/popup/popup.html` },
      },
      runtimeId
    ),
    true
  );
  assert.equal(
    isAllowedSender(
      { id: runtimeId, url: 'https://itch.io/', tab: { id: 2, url: 'https://itch.io/' } },
      runtimeId
    ),
    true
  );
  assert.equal(
    isAllowedSender(
      { id: runtimeId, url: 'https://kojimo.itch.io/', tab: { id: 3, url: 'https://kojimo.itch.io/' } },
      runtimeId
    ),
    true
  );

  assert.equal(isAllowedSender({ id: 'other-ext' }, runtimeId), false);
  assert.equal(
    isAllowedSender(
      {
        id: runtimeId,
        url: 'chrome-extension://other-ext/src/popup/popup.html',
        tab: { id: 4, url: 'chrome-extension://other-ext/src/popup/popup.html' },
      },
      runtimeId
    ),
    false
  );
  assert.equal(
    isAllowedSender(
      { id: runtimeId, url: 'http://itch.io/', tab: { id: 5, url: 'http://itch.io/' } },
      runtimeId
    ),
    false
  );
  assert.equal(
    isAllowedSender(
      { id: runtimeId, url: 'https://evil.example/', tab: { id: 6, url: 'https://evil.example/' } },
      runtimeId
    ),
    false
  );
});

test('switchToAccount deferReload and prepareNewAccountLogin deferNavigation defer tab actions until invoked', async () => {
  mock.reset();
  const futureExp = Math.floor(Date.now() / 1000) + 36000;

  await chrome.cookies.set({
    url: 'https://itch.io/',
    domain: '.itch.io',
    name: 'itchio',
    value: 'session-defer-A',
    secure: true,
    httpOnly: true,
    expirationDate: futureExp,
  });

  mock.tabsList.push({
    id: 10,
    url: 'https://itch.io/',
    active: true,
    currentWindow: true,
    storeId: '0',
  });

  const savedA = await saveCurrentAccount({
    username: 'alice',
    displayName: 'Alice',
    storeId: '0',
  });

  await prepareNewAccountLogin({
    currentUser: { loggedIn: true, username: 'alice', displayName: 'Alice' },
    storeId: '0',
    deferNavigation: true,
  });
  assert.equal(mock.tabsList[0].url, 'https://itch.io/');
  assert.equal(mock.updatedTabs.length, 0);
  assert.equal(mock.createdTabs.length, 0);

  await navigateToItchLogin();
  assert.equal(mock.tabsList[0].url, 'https://itch.io/login');
  assert.equal(mock.updatedTabs.length, 1);

  const switched = await switchToAccount(savedA.account.id, {
    currentUser: null,
    storeId: '0',
    deferReload: true,
  });
  assert.equal(switched.reloadedTabsCount, 0);
  assert.equal(mock.reloadedTabIds.length, 0);
  assert.equal(mock.tabsList[0].url, 'https://itch.io/login');

  const reloaded = await reloadItchTabs('0');
  assert.equal(reloaded, 1);
  assert.equal(mock.tabsList[0].url, 'https://itch.io/');
});

test('background enforces TRUSTED_CONTEXTS storage access and notifies only itch.io tabs with sanitized state', async () => {
  assert.ok(
    mock.storageAccessLevels.includes('TRUSTED_CONTEXTS'),
    'Expected chrome.storage.local.setAccessLevel("TRUSTED_CONTEXTS") on background boot'
  );

  mock.reset();
  mock.tabsList.push(
    { id: 1, url: 'https://itch.io/', storeId: '0' },
    { id: 2, url: 'https://alice.itch.io/game', storeId: '0' },
    { id: 3, url: 'https://example.com/', storeId: '0' }
  );

  const sanitized = sanitizeStateForUi({
    activeAccountId: 'a1',
    accounts: [
      {
        id: 'a1',
        username: 'alice',
        displayName: 'Alice',
        avatarUrl: 'https://evil.example/pixel.png',
        cookies: [{ name: 'itchio', value: 'TOP_SECRET' }],
      },
    ],
  });

  assert.equal(sanitized.accounts[0].avatarUrl, null);
  assert.equal('cookies' in sanitized.accounts[0], false);

  const notified = await notifyItchTabsStateChanged(sanitized);
  assert.equal(notified, 2);
  assert.deepEqual(
    mock.sentTabMessages.map((m) => m.tabId),
    [1, 2]
  );
  assert.equal(mock.sentTabMessages[0].message.type, 'STATE_UPDATED');
  assert.equal('cookies' in mock.sentTabMessages[0].message.payload.state.accounts[0], false);
});

// 9. Content-script trust boundary (storeId + identity verification)
test('resolveStoreId ignores payload storeId from content scripts and binds to the sender tab', async () => {
  mock.reset();
  mock.tabsList.push({ id: 7, url: 'https://itch.io/', storeId: '0' });
  const contentSender = { id: 'ext', tab: { id: 7 }, url: 'https://itch.io/' };
  assert.equal(await resolveStoreId({ storeId: '1' }, contentSender), '0');

  const unknownTabSender = { id: 'ext', tab: { id: 999 }, url: 'https://itch.io/' };
  await assert.rejects(() => resolveStoreId({ storeId: '1' }, unknownTabSender));

  // Extension pages (popup) may still choose a store explicitly.
  assert.equal(await resolveStoreId({ storeId: '1' }, { id: 'ext' }), '1');
});

test('resolveTrustedCurrentUser replaces DOM-claimed identity with the verified itch.io user', async () => {
  mock.reset();
  clearVerifiedSessions();
  mock.tabsList.push({ id: 7, url: 'https://itch.io/', storeId: '0' });
  mock.cookieJar.push({
    name: 'itchio', value: 'BOB_SESSION', domain: '.itch.io', path: '/', storeId: '0',
  });

  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      status: 200,
      url: 'https://itch.io/',
      async text() {
        return '<div id="user_panel_1" class="user_panel_widget"><a href="/profile/bob"><span class="user_name">Bob</span></a></div>';
      },
    };
  };

  try {
    const contentSender = { id: 'ext', tab: { id: 7, incognito: false }, url: 'https://itch.io/' };
    const spoofed = { loggedIn: true, username: 'alice', displayName: 'Alice' };

    const verified = await resolveTrustedCurrentUser(spoofed, contentSender, '0');
    assert.equal(verified.username, 'bob');

    // Cached per session cookie: no second network request.
    await resolveTrustedCurrentUser(spoofed, contentSender, '0');
    assert.equal(fetchCalls, 1);

    // Logged-out claims and incognito tabs never yield an identity.
    assert.equal(await resolveTrustedCurrentUser({ loggedIn: false }, contentSender, '0'), null);
    const incognitoSender = { ...contentSender, tab: { id: 7, incognito: true } };
    assert.equal(await resolveTrustedCurrentUser(spoofed, incognitoSender, '0'), null);

    // Popup/extension pages are trusted as-is.
    assert.deepEqual(await resolveTrustedCurrentUser(spoofed, { id: 'ext' }, '0'), spoofed);

    // Verification failure (e.g. Cloudflare) -> null, not the DOM claim.
    clearVerifiedSessions();
    globalThis.fetch = async () => {
      throw new Error('network down');
    };
    assert.equal(await resolveTrustedCurrentUser(spoofed, contentSender, '0'), null);
  } finally {
    globalThis.fetch = originalFetch;
    clearVerifiedSessions();
  }
});

test('itch-menu.js ignores synthetic (untrusted) events on injected controls', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const source = fs.readFileSync(path.resolve(testDir, '../src/content/itch-menu.js'), 'utf8');
  const handlers = source.match(/addEventListener\('(?:click|keydown)', \(event\) => \{[\s\S]*?\n {4}\}\);/g) || [];
  const actionHandlers = handlers.filter((h) => /handle(?:Switch|LogoutAccount|PrepareNewLogin)|loggedOutMenuOpen = !/.test(h));
  assert.ok(actionHandlers.length >= 5, `expected >= 5 action handlers, got ${actionHandlers.length}`);
  for (const handler of actionHandlers) {
    assert.match(handler, /if \(!event\.isTrusted\) return;/);
  }
  assert.doesNotMatch(source, /document\.querySelectorAll\('a\[href\*="\/profile\/"\]'\)/);
});

test('src/locales/en.json and src/locales/it.json define identical menu and popup keys', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const en = JSON.parse(fs.readFileSync(path.resolve(testDir, '../src/locales/en.json'), 'utf8'));
  const it = JSON.parse(fs.readFileSync(path.resolve(testDir, '../src/locales/it.json'), 'utf8'));

  assert.deepEqual(Object.keys(en.menu).sort(), Object.keys(it.menu).sort());
  assert.deepEqual(Object.keys(en.popup).sort(), Object.keys(it.popup).sort());
});

// 10. Real logout on account removal
const LOGGED_IN_HOME = (user) =>
  '<html><head><meta name="csrf_token" value="TOKEN&amp;1" /></head><body>' +
  `<div id="user_panel_1" class="user_panel_widget"><a href="/profile/${user}"><span class="user_name">${user}</span></a></div></body></html>`;
const LOGGED_OUT_HOME =
  '<html><head><meta name="csrf_token" value="ANON" /></head><body>' +
  '<div id="user_panel_1" class="user_panel_widget"><a data-label="log_in" href="/login">Log in</a></div></body></html>';

function htmlResponse(html, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: 'https://itch.io/',
    async text() {
      return html;
    },
  };
}

function installFakeItchServer(liveSessions, { failPost = false } = {}) {
  const calls = [];
  const sessionOf = () =>
    mock.cookieJar.find((c) => c.name === 'itchio' && (c.storeId || '0') === '0' && c.value)?.value || null;
  globalThis.fetch = async (url, init = {}) => {
    const session = sessionOf();
    calls.push({ url, method: init.method || 'GET', session, body: init.body || null });
    if (url === 'https://itch.io/logout' && init.method === 'POST') {
      if (failPost) throw new Error('network down');
      const params = new URLSearchParams(init.body);
      if (params.get('csrf_token') === 'TOKEN&1' && session) liveSessions.delete(session);
      return htmlResponse(LOGGED_OUT_HOME);
    }
    if (url === 'https://itch.io/') {
      const user = session && liveSessions.get(session);
      return htmlResponse(user ? LOGGED_IN_HOME(user) : LOGGED_OUT_HOME);
    }
    return htmlResponse('', 404);
  };
  return calls;
}

function seedAccount(id, username, session) {
  return {
    id,
    username,
    displayName: username,
    customLabel: '',
    avatarUrl: null,
    cookies: [
      {
        name: 'itchio',
        value: session,
        domain: '.itch.io',
        hostOnly: false,
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        session: true,
      },
    ],
    savedAt: 1,
    lastUsedAt: 1,
  };
}

function seedJarSession(session) {
  mock.cookieJar.push({
    name: 'itchio',
    value: session,
    domain: '.itch.io',
    path: '/',
    storeId: '0',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    session: true,
  });
}

test('extractCsrfToken reads the itch.io csrf_token meta tag', () => {
  assert.equal(extractCsrfToken(LOGGED_IN_HOME('bob')), 'TOKEN&1');
  assert.equal(extractCsrfToken('<meta value="X" name="csrf_token">'), 'X');
  assert.equal(extractCsrfToken('<html></html>'), null);
  assert.equal(extractCsrfToken(null), null);
});

test('logoutCurrentItchSession posts the CSRF token and verifies the session is gone', async () => {
  mock.reset();
  const originalFetch = globalThis.fetch;
  try {
    seedJarSession('S_BOB');
    const live = new Map([['S_BOB', 'bob']]);
    const calls = installFakeItchServer(live);
    assert.deepEqual(await logoutCurrentItchSession(), { status: 'logged_out' });
    assert.equal(live.has('S_BOB'), false);
    const post = calls.find((c) => c.method === 'POST');
    assert.equal(new URLSearchParams(post.body).get('csrf_token'), 'TOKEN&1');

    // Already invalid session: no POST at all.
    const calls2 = installFakeItchServer(new Map());
    assert.deepEqual(await logoutCurrentItchSession(), { status: 'already_logged_out' });
    assert.equal(calls2.some((c) => c.method === 'POST'), false);

    // Network failure, or a Cloudflare page instead of itch.io -> failed.
    installFakeItchServer(new Map([['S_BOB', 'bob']]), { failPost: true });
    assert.equal((await logoutCurrentItchSession()).status, 'failed');
    globalThis.fetch = async () => htmlResponse('Just a moment...', 403);
    assert.equal((await logoutCurrentItchSession()).status, 'failed');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('logoutAndRemoveAccount logs out a non-active account and restores the current session', async () => {
  mock.reset();
  const originalFetch = globalThis.fetch;
  try {
    await chrome.storage.local.set({
      itchAccountSwitcherState: {
        accounts: [seedAccount('a', 'alice', 'S_ALICE'), seedAccount('b', 'bob', 'S_BOB')],
        activeAccountId: 'a',
      },
    });
    seedJarSession('S_ALICE');
    const live = new Map([
      ['S_ALICE', 'alice'],
      ['S_BOB', 'bob'],
    ]);
    const calls = installFakeItchServer(live);

    const result = await logoutAndRemoveAccount('b', { storeId: '0' });
    assert.equal(result.remoteLogout, 'logged_out');
    assert.equal(result.removedSession, 'S_BOB');
    assert.equal(calls.find((c) => c.method === 'POST').session, 'S_BOB');
    assert.equal(live.has('S_BOB'), false);
    assert.equal(live.has('S_ALICE'), true);

    assert.equal(mock.cookieJar.find((c) => c.name === 'itchio')?.value, 'S_ALICE');
    const state = await getState();
    assert.deepEqual(state.accounts.map((a) => a.id), ['a']);
    assert.equal(state.activeAccountId, 'a');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('logoutAndRemoveAccount logs out the active account and clears its cookies', async () => {
  mock.reset();
  const originalFetch = globalThis.fetch;
  try {
    await chrome.storage.local.set({
      itchAccountSwitcherState: { accounts: [seedAccount('a', 'alice', 'S_ALICE')], activeAccountId: 'a' },
    });
    seedJarSession('S_ALICE');
    const live = new Map([['S_ALICE', 'alice']]);
    installFakeItchServer(live);

    const result = await logoutAndRemoveAccount('a', { storeId: '0' });
    assert.equal(result.remoteLogout, 'logged_out');
    assert.equal(live.size, 0);
    assert.equal(mock.cookieJar.some((c) => c.name === 'itchio'), false);
    const state = await getState();
    assert.equal(state.accounts.length, 0);
    assert.equal(state.activeAccountId, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('logoutAndRemoveAccount still removes the account when itch.io cannot be reached', async () => {
  mock.reset();
  const originalFetch = globalThis.fetch;
  try {
    await chrome.storage.local.set({
      itchAccountSwitcherState: {
        accounts: [seedAccount('a', 'alice', 'S_ALICE'), seedAccount('b', 'bob', 'S_BOB')],
        activeAccountId: 'a',
      },
    });
    seedJarSession('S_ALICE');
    globalThis.fetch = async () => {
      throw new Error('offline');
    };

    const result = await logoutAndRemoveAccount('b', { storeId: '0' });
    assert.equal(result.remoteLogout, 'failed');
    assert.equal(mock.cookieJar.find((c) => c.name === 'itchio')?.value, 'S_ALICE');
    assert.deepEqual((await getState()).accounts.map((a) => a.id), ['a']);
    await assert.rejects(() => logoutAndRemoveAccount('missing', { storeId: '0' }));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runSerialized runs background operations one at a time, even after a failure', async () => {
  const order = [];
  const slow = runSerialized(async () => {
    order.push('a:start');
    await new Promise((resolve) => setTimeout(resolve, 20));
    order.push('a:end');
    throw new Error('boom');
  });
  const fast = runSerialized(async () => {
    order.push('b');
    return 'ok';
  });
  await assert.rejects(() => slow);
  assert.equal(await fast, 'ok');
  assert.deepEqual(order, ['a:start', 'a:end', 'b']);
});

test('manifest requests only cookies/storage and localizes name and description', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const manifest = JSON.parse(fs.readFileSync(path.resolve(testDir, '../manifest.json'), 'utf8'));
  assert.deepEqual([...manifest.permissions].sort(), ['cookies', 'storage']);
  assert.equal(manifest.name, '__MSG_extName__');
  assert.equal(manifest.default_locale, 'en');
  for (const code of ['en', 'it']) {
    const messages = JSON.parse(
      fs.readFileSync(path.resolve(testDir, `../_locales/${code}/messages.json`), 'utf8')
    );
    assert.ok(messages.extName.message.length <= 75);
    assert.ok(messages.extDescription.message.length <= 132);
  }
});

test('itch-menu.js renders the switcher inside closed shadow roots', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const source = fs.readFileSync(path.resolve(testDir, '../src/content/itch-menu.js'), 'utf8');
  assert.match(source, /attachShadow\(\{ mode: 'closed' \}\)/);
  assert.doesNotMatch(source, /mode: 'open'/);
});

// Runner
let failed = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

console.log(`\nExecuted ${tests.length} tests: ${tests.length - failed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exitCode = 1;
}
