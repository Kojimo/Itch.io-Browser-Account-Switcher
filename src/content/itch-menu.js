(() => {
  'use strict';

  const ATTR_TAG = 'data-itch-switcher';
  const RESERVED_SUBDOMAINS = new Set([
    'www',
    'api',
    'static',
    'cdn',
    'img',
    'assets',
    'ssl',
    'comm',
    'itch',
  ]);
  const AVATAR_PALETTE = [
    '#e05260',
    '#d97706',
    '#2563eb',
    '#059669',
    '#7c3aed',
    '#db2777',
    '#0d9488',
  ];

  const DEFAULT_MENU_STRINGS = {
    saveAccount: 'Save @{username}',
    saveAccountFallback: 'Save current account',
    addAccount: 'Add account',
    addAccountTitle: 'Open login without logging out saved sessions',
    active: 'Active',
    expired: 'Expired',
    switching: 'Switching...',
    saving: 'Saving...',
    saved: 'Saved!',
    switchButton: 'Switch account',
    unsavedPrompt: 'Save current account first?',
    saveFirst: 'Save first',
    continueLogin: 'Continue',
    cancel: 'Cancel',
    errorPrefix: 'Error: ',
    logoutAccount: 'Log out from this account',
    logoutFailed:
      'Removed from the list, but itch.io did not confirm the logout. Log out from itch.io to end that session.',
    notAffiliated: 'Not affiliated with itch.io',
  };

  const LOCALE_CACHE = { en: DEFAULT_MENU_STRINGS };
  const LOCALE_LOADING = new Set();

  function getMenuStrings(locale) {
    if (LOCALE_CACHE[locale]) {
      return LOCALE_CACHE[locale];
    }
    if (!LOCALE_LOADING.has(locale) && typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      LOCALE_LOADING.add(locale);
      fetch(chrome.runtime.getURL(`src/locales/${locale}.json`))
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.menu) {
            LOCALE_CACHE[locale] = { ...DEFAULT_MENU_STRINGS, ...data.menu };
            safeRenderAll();
          }
        })
        .catch(() => {})
        .finally(() => {
          LOCALE_LOADING.delete(locale);
        });
    }
    return DEFAULT_MENU_STRINGS;
  }

  function detectLocale(doc, settingsEl) {
    if (doc?.body?.classList?.contains('locale_it')) {
      return 'it';
    }
    const lang = (doc?.documentElement?.lang || '').toLowerCase();
    if (lang.startsWith('it')) {
      return 'it';
    }
    const settingsText = settingsEl?.textContent || '';
    if (/impostazioni/i.test(settingsText)) {
      return 'it';
    }
    return 'en';
  }

  function isAllowedAvatarHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return (
      host === 'itch.io' ||
      host.endsWith('.itch.io') ||
      host === 'itch.zone' ||
      host.endsWith('.itch.zone')
    );
  }

  function sanitizeAvatarUrl(rawUrl) {
    if (typeof rawUrl !== 'string') {
      return null;
    }
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      return null;
    }
    try {
      const parsed = trimmed.startsWith('/')
        ? new URL(trimmed, 'https://itch.io')
        : new URL(trimmed);
      return parsed.protocol === 'https:' && isAllowedAvatarHost(parsed.hostname)
        ? parsed.href
        : null;
    } catch {
      return null;
    }
  }

  function extractUsernameFromUrl(href) {
    if (typeof href !== 'string' || !href.trim()) {
      return null;
    }
    const profileMatch = href.match(/\/profile\/([^/?#]+)/i);
    if (profileMatch && profileMatch[1]) {
      try {
        return decodeURIComponent(profileMatch[1]).trim() || null;
      } catch {
        return profileMatch[1].trim() || null;
      }
    }
    try {
      const parsed = href.startsWith('/')
        ? new URL(href, 'https://itch.io')
        : new URL(href);
      const hostMatch = parsed.hostname.match(/^([a-z0-9-]+)\.itch\.io$/i);
      if (hostMatch && hostMatch[1]) {
        const sub = hostMatch[1].toLowerCase();
        if (!RESERVED_SUBDOMAINS.has(sub)) {
          return sub;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  function extractBackgroundImageUrl(styleText) {
    if (typeof styleText !== 'string') {
      return null;
    }
    const match = styleText.match(/background-image\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
    return match ? sanitizeAvatarUrl(match[1]) : null;
  }

  function getInitials(text) {
    if (typeof text !== 'string' || !text.trim()) {
      return 'IT';
    }
    const clean = text.trim().replace(/^@/, '');
    const parts = clean.split(/[\s._-]+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function pickAvatarColor(seed) {
    const str = String(seed || 'itch');
    let hash = 0;
    for (let i = 0; i < str.length; i += 1) {
      hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
    }
    return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
  }

  function isPageDark() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor;
      const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (!match) return false;
      const lum = (0.299 * Number(match[1]) + 0.587 * Number(match[2]) + 0.114 * Number(match[3])) / 255;
      return lum < 0.45;
    } catch {
      return false;
    }
  }

  function extractCurrentUserFromPanel(panel) {
    if (!panel) {
      return null;
    }

    const loginLink = panel.querySelector(
      'a[data-label="log_in"], a[href="/login"], a[href^="https://itch.io/login"]'
    );
    if (loginLink) {
      return {
        loggedIn: false,
        username: null,
        displayName: null,
        avatarUrl: null,
      };
    }

    let username = null;
    const links = Array.from(panel.querySelectorAll('a[href]'));
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      if (
        href.includes('/user/settings') ||
        href.includes('/dashboard') ||
        href.includes('/my-collections') ||
        href.includes('/logout')
      ) {
        continue;
      }
      const candidate = extractUsernameFromUrl(href);
      if (candidate) {
        username = candidate;
        break;
      }
    }

    // No document-wide fallback: profile links elsewhere on the page can be
    // third-party content. The background verifies the identity anyway.

    let displayName = null;
    const explicitNameEl = panel.querySelector('.user_name, .user_label, .account_name');
    if (explicitNameEl && !explicitNameEl.closest('[class*="dropdown"], [class*="menu_items"]')) {
      displayName = explicitNameEl.textContent?.replace(/\s+/g, ' ').trim() || null;
    }

    if (!displayName) {
      for (const link of links) {
        if (link.closest('[class*="dropdown"], ul, ol')) {
          continue;
        }
        const text = link.textContent?.replace(/\s+/g, ' ').trim();
        if (text && extractUsernameFromUrl(link.getAttribute('href') || '')) {
          displayName = text;
          break;
        }
      }
    }

    let avatarUrl = null;
    const img = panel.querySelector('img');
    if (img) {
      avatarUrl = sanitizeAvatarUrl(
        img.getAttribute('src') || img.getAttribute('data-lazy_src') || ''
      );
    }
    if (!avatarUrl) {
      const styledEls = [panel, ...panel.querySelectorAll('[style]')];
      for (const el of styledEls) {
        const candidate = extractBackgroundImageUrl(el.getAttribute('style') || '');
        if (candidate) {
          avatarUrl = candidate;
          break;
        }
      }
    }

    return {
      loggedIn: true,
      username,
      displayName: displayName || username,
      avatarUrl,
    };
  }

  function findAccountInsertionPoint(panel) {
    const searchRoots = panel ? [panel, document] : [document];

    for (const root of searchRoots) {
      const settingsLinks = Array.from(
        root.querySelectorAll('a[href="/user/settings"], a[href$="/user/settings"]')
      );

      for (const settingsLink of settingsLinks) {
        if (root === document) {
          const menuContainer = settingsLink.closest('ul, ol, div');
          const hasMenuNeighbors =
            menuContainer &&
            Boolean(
              menuContainer.querySelector(
                'a[href*="/logout"], form[action*="/logout"], button[data-label="log_out"], a[href="/my-collections"]'
              )
            );
          if (!hasMenuNeighbors) {
            continue;
          }
        }

        const settingsRow = settingsLink.closest('li') || settingsLink;
        const parentList = settingsRow.parentElement;
        if (!parentList) {
          continue;
        }

        const cleanedLinkClass = (settingsLink.className || '')
          .split(/\s+/)
          .filter((c) => c && !/^(?:active|selected|current)$/i.test(c))
          .join(' ');

        return {
          parentList,
          settingsRow,
          useListItem: settingsRow.tagName === 'LI',
          itemClassName: cleanedLinkClass,
          settingsLink,
        };
      }
    }

    return null;
  }

  function createAvatarNode(avatarUrl, labelSeed) {
    const wrapper = document.createElement('span');
    wrapper.className = 'ias-avatar';
    wrapper.style.backgroundColor = pickAvatarColor(labelSeed);

    const initials = getInitials(labelSeed);
    const safeUrl = sanitizeAvatarUrl(avatarUrl);
    if (safeUrl) {
      const img = document.createElement('img');
      img.src = safeUrl;
      img.alt = '';
      img.addEventListener('error', () => {
        wrapper.textContent = initials;
      });
      wrapper.appendChild(img);
    } else {
      wrapper.textContent = initials;
    }
    return wrapper;
  }

  function createActionSvg(pathStrings, viewBox = '0 0 512 512') {
    const slot = document.createElement('span');
    slot.className = 'ias-action-icon';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of pathStrings) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    slot.appendChild(svg);
    return slot;
  }

  function replaceSwitcherItemsAfter(parentList, settingsRow, fragment) {
    for (const oldNode of Array.from(parentList.querySelectorAll(`[${ATTR_TAG}="true"]`))) {
      oldNode.remove();
    }
    const referenceNode = settingsRow?.parentElement === parentList ? settingsRow.nextSibling : null;
    parentList.insertBefore(fragment, referenceNode);
  }

  // Test hook when loaded inside unit tests without starting live DOM side effects
  if (globalThis.__ITCH_SWITCHER_TEST_MODE__ === true) {
    globalThis.__ITCH_SWITCHER_MENU_HELPERS__ = {
      DEFAULT_MENU_STRINGS,
      detectLocale,
      sanitizeAvatarUrl,
      extractUsernameFromUrl,
      extractCurrentUserFromPanel,
      findAccountInsertionPoint,
      replaceSwitcherItemsAfter,
    };
    return;
  }

  const runtime = {
    accounts: [],
    activeAccountId: null,
    hasAuthCookie: false,
    currentUser: null,
    busy: false,
    switchingAccountId: null,
    showNewLoginGuard: false,
    loggedOutMenuOpen: false,
    errorText: '',
    syncedUsername: null,
    renderScheduled: false,
  };

  let domObserver = null;
  let menuCssText = null;
  let menuSheet = null;
  let loggedOutHost = null;

  // The switcher UI lives in closed shadow roots so itch.io page scripts (and
  // third-party scripts they load) cannot read the saved account list or
  // drive the controls. Styles are loaded into each shadow root.
  async function loadMenuStyles() {
    try {
      const res = await fetch(chrome.runtime.getURL('src/content/itch-menu.css'));
      if (res.ok) {
        menuCssText = await res.text();
      }
    } catch {
      menuCssText = null;
    }
  }

  function createShadowHost(tagName, hostStyle) {
    const host = document.createElement(tagName);
    host.setAttribute(ATTR_TAG, 'true');
    host.style.cssText = hostStyle;
    const shadow = host.attachShadow({ mode: 'closed' });
    if (menuCssText) {
      if (!menuSheet && typeof CSSStyleSheet === 'function') {
        try {
          menuSheet = new CSSStyleSheet();
          menuSheet.replaceSync(menuCssText);
        } catch {
          menuSheet = null;
        }
      }
      if (menuSheet) {
        shadow.adoptedStyleSheets = [menuSheet];
      } else {
        const styleEl = document.createElement('style');
        styleEl.textContent = menuCssText;
        shadow.appendChild(styleEl);
      }
    }
    return { host, shadow };
  }

  function isExtensionContextValid() {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  }

  function teardownIfInvalidated() {
    if (!isExtensionContextValid()) {
      domObserver?.disconnect();
      domObserver = null;
      return true;
    }
    return false;
  }

  function sendBgMessage(type, payload = {}) {
    if (teardownIfInvalidated()) {
      return Promise.reject(new Error('Extension context invalidated.'));
    }

    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage({ type, payload }, (response) => {
          if (chrome.runtime.lastError) {
            teardownIfInvalidated();
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!response?.ok) {
            reject(new Error(response?.error || 'Operation failed.'));
            return;
          }
          resolve(response.data);
        });
      } catch (error) {
        teardownIfInvalidated();
        reject(error);
      }
    });
  }

  function getMatchedAccount() {
    const username = runtime.currentUser?.username;
    if (!username) {
      return null;
    }
    const lower = username.toLowerCase();
    return (
      runtime.accounts.find(
        (acc) => typeof acc.username === 'string' && acc.username.toLowerCase() === lower
      ) || null
    );
  }

  function isCurrentUnsaved() {
    if (runtime.currentUser?.loggedIn === true) {
      return !getMatchedAccount();
    }
    return false;
  }

  function safeRenderAll() {
    try {
      renderAll();
    } catch {
      // Never let a UI re-render issue block background actions.
    }
  }

  async function handleSwitch(accountId) {
    if (runtime.busy) return;
    runtime.busy = true;
    runtime.switchingAccountId = accountId;
    runtime.errorText = '';
    safeRenderAll();

    try {
      await sendBgMessage('SWITCH_ACCOUNT', {
        accountId,
        currentUser: runtime.currentUser,
      });
    } catch (error) {
      runtime.busy = false;
      runtime.switchingAccountId = null;
      runtime.errorText = error.message;
      safeRenderAll();
    }
  }

  async function handleSaveCurrent() {
    if (runtime.busy) return false;
    runtime.busy = true;
    runtime.errorText = '';
    safeRenderAll();

    try {
      const data = await sendBgMessage('SAVE_CURRENT', {
        username: runtime.currentUser?.username || null,
        displayName: runtime.currentUser?.displayName || null,
        customLabel: '',
        avatarUrl: runtime.currentUser?.avatarUrl || null,
      });
      runtime.accounts = data.state.accounts;
      runtime.activeAccountId = data.state.activeAccountId;
      runtime.hasAuthCookie = true;
      runtime.busy = false;
      safeRenderAll();
      return true;
    } catch (error) {
      runtime.busy = false;
      runtime.errorText = error.message;
      safeRenderAll();
      return false;
    }
  }

  async function handlePrepareNewLogin() {
    if (runtime.busy) return;
    runtime.busy = true;
    runtime.errorText = '';
    safeRenderAll();

    try {
      await sendBgMessage('PREPARE_NEW_LOGIN', {
        currentUser: runtime.currentUser,
      });
    } catch (error) {
      runtime.busy = false;
      runtime.errorText = error.message;
      safeRenderAll();
    }
  }

  async function handleLogoutAccount(accountId, isActive) {
    if (runtime.busy) return;
    runtime.busy = true;
    runtime.errorText = '';
    safeRenderAll();

    try {
      const data = await sendBgMessage('DELETE_ACCOUNT', { accountId });
      runtime.accounts = data.state.accounts;
      runtime.activeAccountId = data.state.activeAccountId;
      if (data.remoteLogout === 'failed') {
        // Keep the page so the warning stays visible; local cookies of that
        // session are already cleared by the service worker.
        runtime.busy = false;
        runtime.errorText = getMenuStrings(detectLocale(document, null)).logoutFailed;
        safeRenderAll();
        return;
      }
      if (isActive) {
        await sendBgMessage('PREPARE_NEW_LOGIN', {
          currentUser: null,
        });
        return;
      }
      runtime.busy = false;
      safeRenderAll();
    } catch (error) {
      runtime.busy = false;
      runtime.errorText = error.message;
      safeRenderAll();
    }
  }

  function buildAccountRow(account, { isActive, t }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = ['ias-item', isActive ? 'ias-is-active' : '', runtime.busy ? 'ias-is-busy' : '']
      .filter(Boolean)
      .join(' ');
    btn.disabled = runtime.busy;

    const primaryLabel =
      account.customLabel ||
      account.displayName ||
      (account.username ? `@${account.username}` : 'Account');

    btn.appendChild(createAvatarNode(account.avatarUrl, primaryLabel));

    const labelWrap = document.createElement('span');
    labelWrap.className = 'ias-label-wrap';

    const labelEl = document.createElement('span');
    labelEl.className = 'ias-label';
    labelEl.textContent = primaryLabel;
    labelWrap.appendChild(labelEl);

    if (account.username && primaryLabel !== account.username && primaryLabel !== `@${account.username}`) {
      const subEl = document.createElement('span');
      subEl.className = 'ias-sub';
      subEl.textContent = `@${account.username}`;
      labelWrap.appendChild(subEl);
    }

    btn.appendChild(labelWrap);

    if (runtime.switchingAccountId === account.id) {
      const badge = document.createElement('span');
      badge.className = 'ias-badge';
      badge.textContent = t.switching;
      btn.appendChild(badge);
    } else if (isActive) {
      const badge = document.createElement('span');
      badge.className = 'ias-badge ias-badge-active';
      const dot = document.createElement('span');
      dot.className = 'ias-badge-dot';
      const txt = document.createElement('span');
      txt.textContent = t.active;
      badge.append(dot, txt);
      btn.appendChild(badge);
    } else if (account.isExpired) {
      const badge = document.createElement('span');
      badge.className = 'ias-badge ias-badge-expired';
      badge.textContent = t.expired;
      btn.appendChild(badge);
    }

    const logoutBtn = document.createElement('span');
    logoutBtn.setAttribute('role', 'button');
    logoutBtn.tabIndex = 0;
    logoutBtn.className = 'ias-logout-btn';
    logoutBtn.title = t.logoutAccount;
    logoutBtn.setAttribute('aria-label', t.logoutAccount);
    logoutBtn.appendChild(
      createActionSvg([
        'M377.9 105.9L500.7 228.7c7.2 7.2 11.3 17.1 11.3 27.3s-4.1 20.1-11.3 27.3L377.9 406.1c-6.4 6.4-15 9.9-24 9.9c-18.7 0-33.9-15.2-33.9-33.9l0-62.1-128 0c-17.7 0-32-14.3-32-32l0-64c0-17.7 14.3-32 32-32l128 0 0-62.1c0-18.7 15.2-33.9 33.9-33.9c9 0 17.6 3.6 24 9.9zM160 96L96 96c-17.7 0-32 14.3-32 32l0 256c0 17.7 14.3 32 32 32l64 0c17.7 0 32 14.3 32 32s-14.3 32-32 32l-64 0c-53 0-96-43-96-96L0 128C0 75 43 32 96 32l64 0c17.7 0 32 14.3 32 32s-14.3 32-32 32z',
      ])
    );
    logoutBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) return;
      handleLogoutAccount(account.id, isActive);
    });
    logoutBtn.addEventListener('keydown', (event) => {
      if (!event.isTrusted) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        handleLogoutAccount(account.id, isActive);
      }
    });
    btn.appendChild(logoutBtn);

    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) return;
      if (!isActive) {
        handleSwitch(account.id);
      }
    });

    return btn;
  }

  function renderAccountMenuItems(panel) {
    const target = findAccountInsertionPoint(panel);
    if (!target) {
      return;
    }

    const { parentList, settingsRow, useListItem, settingsLink } = target;
    const locale = detectLocale(document, settingsLink);
    const t = getMenuStrings(locale);

    const { host, shadow } = createShadowHost(
      useListItem ? 'li' : 'div',
      'display:block;list-style:none;margin:0;padding:0;'
    );
    const container = document.createElement('div');
    container.className = 'ias-menu';
    shadow.appendChild(container);

    // Top hairline divider separating Settings above from Switcher items
    const topDivider = document.createElement('div');
    topDivider.className = 'ias-divider';
    topDivider.setAttribute('role', 'separator');
    container.appendChild(topDivider);

    // Render saved accounts
    for (const account of runtime.accounts) {
      const isActive = account.id === runtime.activeAccountId;
      container.appendChild(buildAccountRow(account, { isActive, t }));
    }

    // Add account button (local cookie clear + /login, never /logout)
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = ['ias-item', runtime.busy ? 'ias-is-busy' : '']
      .filter(Boolean)
      .join(' ');
    addBtn.title = t.addAccountTitle;
    addBtn.disabled = runtime.busy;
    addBtn.appendChild(
      createActionSvg(
        [
          'M96 128a128 128 0 1 1 256 0A128 128 0 1 1 96 128zM0 482.3C0 383.8 79.8 304 178.3 304l91.4 0C368.2 304 448 383.8 448 482.3c0 16.4-13.3 29.7-29.7 29.7L29.7 512C13.3 512 0 498.7 0 482.3zM504 312l0-64-64 0c-13.3 0-24-10.7-24-24s10.7-24 24-24l64 0 0-64c0-13.3 10.7-24 24-24s24 10.7 24 24l0 64 64 0c13.3 0 24 10.7 24 24s-10.7 24-24 24l-64 0 0 64c0 13.3-10.7 24-24 24s-24-10.7-24-24z',
        ],
        '0 0 640 512'
      )
    );

    const addLabelWrap = document.createElement('span');
    addLabelWrap.className = 'ias-label-wrap';
    const addLabel = document.createElement('span');
    addLabel.className = 'ias-label';
    addLabel.textContent = t.addAccount;
    addLabelWrap.appendChild(addLabel);
    addBtn.appendChild(addLabelWrap);

    addBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) return;
      handlePrepareNewLogin();
    });

    container.appendChild(addBtn);

    const version =
      (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.()?.version) || '1.0.0';
    const versionEl = document.createElement('div');
    versionEl.className = 'ias-version-footer';
    versionEl.textContent = `Account Switcher for itch.io v${version} · ${t.notAffiliated}`;
    container.appendChild(versionEl);

    if (runtime.errorText) {
      const errEl = document.createElement('div');
      errEl.className = 'ias-status-msg';
      errEl.textContent = `${t.errorPrefix}${runtime.errorText}`;
      container.appendChild(errEl);
    }

    // Hide default itch.io Log out item
    const defaultLogoutEl = parentList.querySelector(
      'a[href*="/logout"], form[action*="/logout"], button[data-label="log_out"]'
    );
    if (defaultLogoutEl) {
      const logoutRow = useListItem ? defaultLogoutEl.closest('li') || defaultLogoutEl : defaultLogoutEl;
      logoutRow.style.display = 'none';
    }

    replaceSwitcherItemsAfter(parentList, settingsRow, host);
  }

  function renderLoggedOutSwitcher(panel) {
    if (!panel) return;

    for (const oldNode of Array.from(panel.querySelectorAll(`[${ATTR_TAG}="true"]`))) {
      oldNode.remove();
    }
    loggedOutHost = null;

    if (runtime.accounts.length === 0) {
      return;
    }

    const locale = detectLocale(document, null);
    const t = getMenuStrings(locale);

    const { host, shadow } = createShadowHost('div', 'display:inline-flex;align-items:center;');
    const wrap = document.createElement('div');
    wrap.className = 'ias-loggedout-wrap';
    shadow.appendChild(wrap);

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'ias-loggedout-btn';
    trigger.textContent = `${t.switchButton} ▾`;
    trigger.setAttribute('aria-expanded', String(runtime.loggedOutMenuOpen));
    trigger.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) return;
      runtime.loggedOutMenuOpen = !runtime.loggedOutMenuOpen;
      renderAll();
    });

    wrap.appendChild(trigger);

    if (runtime.loggedOutMenuOpen) {
      const menu = document.createElement('div');
      menu.className = `ias-loggedout-menu${isPageDark() ? ' ias-dark' : ''}`;

      for (const account of runtime.accounts) {
        const row = buildAccountRow(account, {
          isActive: false,
          t,
        });
        menu.appendChild(row);
      }

      if (runtime.errorText) {
        const errEl = document.createElement('div');
        errEl.className = 'ias-status-msg';
        errEl.textContent = `${t.errorPrefix}${runtime.errorText}`;
        menu.appendChild(errEl);
      }

      wrap.appendChild(menu);
    }

    loggedOutHost = host;
    panel.appendChild(host);
  }

  function renderAll() {
    const panel = document.querySelector('.user_panel_widget, [id^="user_panel_"]');
    if (!panel) {
      return;
    }

    runtime.currentUser = extractCurrentUserFromPanel(panel);

    if (runtime.currentUser?.loggedIn === false) {
      renderLoggedOutSwitcher(panel);
      return;
    }

    // Clear logged-out switcher if user is logged in
    if (loggedOutHost) {
      loggedOutHost.remove();
      loggedOutHost = null;
    }

    renderAccountMenuItems(panel);
  }

  function scheduleRender() {
    if (teardownIfInvalidated()) return;
    if (runtime.renderScheduled) return;
    runtime.renderScheduled = true;
    requestAnimationFrame(() => {
      runtime.renderScheduled = false;
      if (teardownIfInvalidated()) return;
      renderAll();
    });
  }

  async function refreshStateAndSync() {
    try {
      const panel = document.querySelector('.user_panel_widget, [id^="user_panel_"]');
      runtime.currentUser = extractCurrentUserFromPanel(panel);

      const data = await sendBgMessage('GET_STATE');
      runtime.accounts = data.state.accounts;
      runtime.activeAccountId = data.state.activeAccountId;
      runtime.hasAuthCookie = data.hasAuthCookie;

      if (
        runtime.currentUser?.loggedIn &&
        runtime.currentUser.username &&
        runtime.syncedUsername !== runtime.currentUser.username
      ) {
        runtime.syncedUsername = runtime.currentUser.username;
        const synced = await sendBgMessage('SYNC_ACTIVE', {
          currentUser: runtime.currentUser,
        });
        runtime.accounts = synced.state.accounts;
        runtime.activeAccountId = synced.state.activeAccountId;
      }

      renderAll();
    } catch {
      // Fail silently on pages without extension permissions or transient reloads
    }
  }

  function isSwitcherOnlyMutation(mutation) {
    const targetEl = mutation.target?.nodeType === 1 ? mutation.target : mutation.target?.parentElement;
    if (targetEl?.closest?.(`[${ATTR_TAG}="true"]`)) {
      return true;
    }

    const touched = [...mutation.addedNodes, ...mutation.removedNodes];
    if (touched.length === 0) {
      return false;
    }

    return touched.every(
      (node) => node.nodeType === 1 && node.getAttribute?.(ATTR_TAG) === 'true'
    );
  }

  function startObserver() {
    domObserver = new MutationObserver((mutations) => {
      if (teardownIfInvalidated()) {
        return;
      }
      if (mutations.every(isSwitcherOnlyMutation)) {
        return;
      }
      scheduleRender();
    });

    domObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  document.addEventListener('click', (event) => {
    if (runtime.loggedOutMenuOpen) {
      // Clicks inside the closed shadow root are retargeted to its host.
      if (loggedOutHost && !loggedOutHost.contains(event.target)) {
        runtime.loggedOutMenuOpen = false;
        renderAll();
      }
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      let changed = false;
      if (runtime.loggedOutMenuOpen) {
        runtime.loggedOutMenuOpen = false;
        changed = true;
      }
      if (runtime.showNewLoginGuard) {
        runtime.showNewLoginGuard = false;
        changed = true;
      }
      if (changed) {
        renderAll();
      }
    }
  });

  if (chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender) => {
      if (teardownIfInvalidated()) {
        return;
      }
      if (sender?.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) {
        return;
      }
      if (message?.type === 'STATE_UPDATED' && message.payload?.state) {
        runtime.accounts = Array.isArray(message.payload.state.accounts)
          ? message.payload.state.accounts
          : [];
        runtime.activeAccountId = message.payload.state.activeAccountId || null;
        safeRenderAll();
      }
    });
  }

  loadMenuStyles().finally(() => {
    startObserver();
    refreshStateAndSync();
  });
})();
