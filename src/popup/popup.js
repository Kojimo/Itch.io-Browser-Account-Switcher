import { detectCurrentUser, sanitizeAvatarUrl } from '../lib/itch.js';
import { findAccountByUsername } from '../lib/storage.js';

const SUPPORTED_LOCALES = ['en', 'it'];

const DEFAULT_POPUP_STRINGS = {
  openItch: 'Open itch.io',
  refreshState: 'Refresh session state',
  connectedAccounts: 'Connected accounts',
  addNewAccount: '+ Add new account',
  checkingSession: 'Checking itch.io session...',
  currentSession: 'Current session',
  loggedInAs: 'Logged in as @{username}',
  activeSessionDetected: 'Active session detected',
  notLoggedIn: 'Not logged in on itch.io.',
  goToLogin: 'Go to login',
  noConnectedAccounts: 'No connected accounts',
  switchTo: 'Switch to {label}',
  active: 'Active',
  expired: 'Expired',
  renameLabel: 'Rename label',
  logoutAccount: 'Log out from this account',
  customLabelPlaceholder: 'Custom label',
  save: 'Save',
  cancel: 'Cancel',
  removeFromList: 'Log out of itch.io and remove?',
  yes: 'Yes',
  no: 'No',
  switchedTo: 'Switched to {label}',
  labelUpdated: 'Label updated.',
  accountRemoved: 'Logged out of itch.io and removed.',
  logoutFailed:
    'Removed from the list, but itch.io did not confirm the logout. Log out from itch.io to end that session.',
  emptyStep1: 'Sign in to your first account on itch.io and save it here.',
  emptyStep2: 'Click "+ Add new account" below to sign in to another profile.',
  emptyStep3: 'Switch between accounts in one click, without logging out.',
  infoTitle: 'Info & Credits',
  authorLabel: 'Author',
  contributorsLabel: 'Contributors',
  contributorsValue: 'Open-source community on GitHub',
  librariesLabel: 'Libraries & Components',
  librariesValue: 'Font Awesome Free 6.x (CC BY 4.0), Chrome Extensions MV3 APIs',
  viewPrivacyPolicy: 'Privacy Policy',
  close: 'Close',
  notAffiliated: 'Not affiliated with itch.io',
};

const LOCALE_CACHE = { en: DEFAULT_POPUP_STRINGS };

function formatStr(template, vars = {}) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) =>
    vars[key] !== undefined ? String(vars[key]) : ''
  );
}

async function loadPopupLocale(code) {
  if (LOCALE_CACHE[code]) {
    return LOCALE_CACHE[code];
  }
  try {
    const res = await fetch(chrome.runtime.getURL(`src/locales/${code}.json`));
    if (res.ok) {
      const data = await res.json();
      if (data?.popup) {
        LOCALE_CACHE[code] = { ...DEFAULT_POPUP_STRINGS, ...data.popup };
        return LOCALE_CACHE[code];
      }
    }
  } catch {
    // Fallback to English strings
  }
  return DEFAULT_POPUP_STRINGS;
}

function detectBrowserLocale() {
  try {
    const saved = localStorage.getItem('ias_popup_locale');
    if (saved === 'it' || saved === 'en') {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  const lang = (chrome?.i18n?.getUILanguage?.() || navigator.language || 'en').toLowerCase();
  return lang.startsWith('it') ? 'it' : 'en';
}

let locale = detectBrowserLocale();
let t = DEFAULT_POPUP_STRINGS;
document.documentElement.lang = locale;

const AVATAR_PALETTE = [
  '#e05260',
  '#d97706',
  '#2563eb',
  '#059669',
  '#7c3aed',
  '#db2777',
  '#0d9488',
];

const uiState = {
  accounts: [],
  activeAccountId: null,
  hasAuthCookie: false,
  currentUser: null,
  detecting: true,
  busy: false,
  editingAccountId: null,
  deletingAccountId: null,
  showNewLoginGuard: false,
  showInfoPanel: false,
  toastTimer: null,
};

const infoPanel = document.getElementById('infoPanel');
const infoBtn = document.getElementById('infoBtn');
const versionTag = document.getElementById('versionTag');
const sessionSection = document.getElementById('sessionSection');
const accountsList = document.getElementById('accountsList');
const accountsCount = document.getElementById('accountsCount');
const addNewAccountBtn = document.getElementById('addNewAccountBtn');
const newLoginConfirm = document.getElementById('newLoginConfirm');
const openGithubBtn = document.getElementById('openGithubBtn');
const openItchBtn = document.getElementById('openItchBtn');
const refreshBtn = document.getElementById('refreshBtn');
const toastEl = document.getElementById('toast');

function sendBgMessage(type, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response?.ok) {
        reject(new Error(response?.error || 'Operation failed.'));
        return;
      }
      resolve(response.data);
    });
  });
}

function showToast(message, variant = 'info', durationMs = 3200) {
  if (uiState.toastTimer) {
    clearTimeout(uiState.toastTimer);
  }
  toastEl.textContent = message;
  toastEl.className = `toast ${variant}`;
  uiState.toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, durationMs);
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

function createAvatarNode(avatarUrl, labelSeed, small = false) {
  const wrapper = document.createElement('div');
  wrapper.className = small ? 'avatar sm' : 'avatar';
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

function createSvgIcon(paths, size = 13, viewBox = '0 0 512 512') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');

  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function getMatchedSavedAccount() {
  if (uiState.currentUser?.loggedIn && uiState.currentUser.username) {
    return findAccountByUsername(uiState.accounts, uiState.currentUser.username);
  }
  return null;
}

function isCurrentSessionUnsaved() {
  if (uiState.currentUser?.loggedIn === true) {
    return !getMatchedSavedAccount() && uiState.hasAuthCookie;
  }
  if (uiState.currentUser?.loggedIn === null && uiState.hasAuthCookie) {
    return !uiState.activeAccountId;
  }
  return false;
}

function renderSessionSection() {
  sessionSection.replaceChildren();

  if (uiState.detecting) {
    const card = document.createElement('div');
    card.className = 'session-card';
    const sub = document.createElement('div');
    sub.className = 'session-sub';
    sub.textContent = t.checkingSession;
    card.appendChild(sub);
    sessionSection.appendChild(card);
    return;
  }

  const user = uiState.currentUser;
  const matched = getMatchedSavedAccount();

  // Case 1: Logged in and already saved
  if (user?.loggedIn === true && matched) {
    const card = document.createElement('div');
    card.className = 'session-card';

    const row = document.createElement('div');
    row.className = 'session-row';
    row.appendChild(
      createAvatarNode(
        user.avatarUrl || matched.avatarUrl,
        matched.customLabel || user.displayName || user.username,
        true
      )
    );

    const info = document.createElement('div');
    info.className = 'session-info';
    const kicker = document.createElement('div');
    kicker.className = 'session-kicker';
    kicker.textContent = t.currentSession;
    const name = document.createElement('div');
    name.className = 'session-name';
    name.textContent = formatStr(t.loggedInAs, { username: user.username });
    info.append(kicker, name);

    row.append(info);
    card.appendChild(row);
    sessionSection.appendChild(card);
    return;
  }

  // Case 2: Auth cookie present when detection uncertain
  if (user?.loggedIn === null && uiState.hasAuthCookie) {
    const card = document.createElement('div');
    card.className = 'session-card';

    const row = document.createElement('div');
    row.className = 'session-row';

    const labelSeed = user?.displayName || user?.username || 'itch.io';
    row.appendChild(createAvatarNode(user?.avatarUrl, labelSeed, true));

    const info = document.createElement('div');
    info.className = 'session-info';

    const kicker = document.createElement('div');
    kicker.className = 'session-kicker';
    kicker.textContent = t.currentSession;

    const name = document.createElement('div');
    name.className = 'session-name';
    name.textContent = user?.username
      ? `@${user.username}`
      : t.activeSessionDetected;

    info.append(kicker, name);
    row.appendChild(info);
    card.appendChild(row);
    sessionSection.appendChild(card);
    return;
  }

  // Case 3: Logged out
  const card = document.createElement('div');
  card.className = 'session-card';
  const row = document.createElement('div');
  row.className = 'session-row';

  const info = document.createElement('div');
  info.className = 'session-info';
  const kicker = document.createElement('div');
  kicker.className = 'session-kicker';
  kicker.textContent = t.currentSession;
  const sub = document.createElement('div');
  sub.className = 'session-sub';
  sub.textContent = t.notLoggedIn;
  info.append(kicker, sub);

  const loginBtn = document.createElement('button');
  loginBtn.type = 'button';
  loginBtn.className = 'btn btn-primary btn-sm';
  loginBtn.textContent = t.goToLogin;
  loginBtn.disabled = uiState.busy;
  loginBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://itch.io/login' });
    window.close();
  });

  row.append(info, loginBtn);
  card.appendChild(row);
  sessionSection.appendChild(card);
}

function renderAccountsList() {
  accountsCount.textContent = String(uiState.accounts.length);
  accountsList.replaceChildren();

  if (uiState.accounts.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';

    const title = document.createElement('p');
    title.className = 'empty-title';
    title.textContent = t.noConnectedAccounts;

    const steps = document.createElement('ol');
    steps.className = 'empty-steps';
    const items = [t.emptyStep1, t.emptyStep2, t.emptyStep3];
    for (const text of items) {
      const li = document.createElement('li');
      li.textContent = text;
      steps.appendChild(li);
    }

    empty.append(title, steps);
    accountsList.appendChild(empty);
    return;
  }

  for (const account of uiState.accounts) {
    const isActive =
      account.id === uiState.activeAccountId && uiState.currentUser?.loggedIn !== false;
    const isExpired = Boolean(account.isExpired);
    const primaryTitle =
      account.customLabel ||
      account.displayName ||
      (account.username ? `@${account.username}` : 'Account itch.io');
    const secondaryUsername = account.username ? `@${account.username}` : '';

    const card = document.createElement('div');
    card.className = 'account-card';
    if (isActive) {
      card.classList.add('is-active');
    } else if (!uiState.busy) {
      card.classList.add('is-clickable');
    }

    const mainRow = document.createElement('div');
    mainRow.className = 'account-main';

    if (!isActive) {
      mainRow.title = formatStr(t.switchTo, { label: primaryTitle });
      mainRow.addEventListener('click', () => {
        if (!uiState.busy && uiState.editingAccountId !== account.id) {
          handleSwitchAccount(account);
        }
      });
    }

    mainRow.appendChild(createAvatarNode(account.avatarUrl, primaryTitle));

    const meta = document.createElement('div');
    meta.className = 'account-meta';

    const titleRow = document.createElement('div');
    titleRow.className = 'account-title-row';

    const titleEl = document.createElement('span');
    titleEl.className = 'account-title';
    titleEl.textContent = primaryTitle;
    titleRow.appendChild(titleEl);

    if (isActive) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-active';
      badge.textContent = t.active;
      titleRow.appendChild(badge);
    } else if (isExpired) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-expired';
      badge.textContent = t.expired;
      titleRow.appendChild(badge);
    }

    meta.appendChild(titleRow);

    if (secondaryUsername && secondaryUsername !== primaryTitle) {
      const subEl = document.createElement('div');
      subEl.className = 'account-username';
      subEl.textContent = secondaryUsername;
      meta.appendChild(subEl);
    }

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'card-icon-btn';
    renameBtn.title = t.renameLabel;
    renameBtn.ariaLabel = t.renameLabel;
    renameBtn.disabled = uiState.busy;
    renameBtn.appendChild(
      createSvgIcon([
        'M362.7 19.3L314.3 67.7 444.3 197.7l48.4-48.4c25-25 25-65.5 0-90.5L453.3 19.3c-25-25-65.5-25-90.5 0zm-71 71L58.6 323.5c-10.4 10.4-18 23.3-22.2 37.4L1 481.2C-1.5 489.7 .8 498.8 7 505s15.3 8.5 23.7 6.1l120.3-35.4c14.1-4.2 27-11.8 37.4-22.2L421.7 220.3 291.7 90.3z',
      ])
    );
    renameBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      uiState.deletingAccountId = null;
      uiState.editingAccountId = uiState.editingAccountId === account.id ? null : account.id;
      renderAccountsList();
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'card-icon-btn delete';
    deleteBtn.title = t.logoutAccount;
    deleteBtn.ariaLabel = t.logoutAccount;
    deleteBtn.disabled = uiState.busy;
    deleteBtn.appendChild(
      createSvgIcon([
        'M377.9 105.9L500.7 228.7c7.2 7.2 11.3 17.1 11.3 27.3s-4.1 20.1-11.3 27.3L377.9 406.1c-6.4 6.4-15 9.9-24 9.9c-18.7 0-33.9-15.2-33.9-33.9l0-62.1-128 0c-17.7 0-32-14.3-32-32l0-64c0-17.7 14.3-32 32-32l128 0 0-62.1c0-18.7 15.2-33.9 33.9-33.9c9 0 17.6 3.6 24 9.9zM160 96L96 96c-17.7 0-32 14.3-32 32l0 256c0 17.7 14.3 32 32 32l64 0c17.7 0 32 14.3 32 32s-14.3 32-32 32l-64 0c-53 0-96-43-96-96L0 128C0 75 43 32 96 32l64 0c17.7 0 32 14.3 32 32s-14.3 32-32 32z',
      ])
    );
    deleteBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      uiState.editingAccountId = null;
      uiState.deletingAccountId = uiState.deletingAccountId === account.id ? null : account.id;
      renderAccountsList();
    });

    actions.append(renameBtn, deleteBtn);
    mainRow.append(meta, actions);
    card.appendChild(mainRow);

    // Inline rename panel
    if (uiState.editingAccountId === account.id) {
      const panel = document.createElement('form');
      panel.className = 'card-inline-panel';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'input';
      input.maxLength = 40;
      input.value = account.customLabel || '';
      input.placeholder = t.customLabelPlaceholder;

      const saveBtn = document.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'btn btn-primary btn-sm';
      saveBtn.textContent = t.save;

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost btn-sm';
      cancelBtn.textContent = t.cancel;
      cancelBtn.addEventListener('click', () => {
        uiState.editingAccountId = null;
        renderAccountsList();
      });

      panel.addEventListener('submit', (event) => {
        event.preventDefault();
        handleRenameAccount(account.id, input.value);
      });

      panel.append(input, saveBtn, cancelBtn);
      card.appendChild(panel);
      setTimeout(() => input.focus(), 0);
    }

    // Inline delete confirmation panel (avoids window.confirm which closes popups)
    if (uiState.deletingAccountId === account.id) {
      const panel = document.createElement('div');
      panel.className = 'card-inline-panel';

      const text = document.createElement('span');
      text.className = 'confirm-text';
      text.textContent = t.removeFromList;

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn btn-danger btn-sm';
      confirmBtn.textContent = t.yes;
      confirmBtn.addEventListener('click', () => handleDeleteAccount(account.id));

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost btn-sm';
      cancelBtn.textContent = t.no;
      cancelBtn.addEventListener('click', () => {
        uiState.deletingAccountId = null;
        renderAccountsList();
      });

      panel.append(text, confirmBtn, cancelBtn);
      card.appendChild(panel);
    }

    accountsList.appendChild(card);
  }
}

function renderNewLoginGuard() {
  newLoginConfirm.replaceChildren();
  if (!uiState.showNewLoginGuard) {
    newLoginConfirm.classList.add('hidden');
    return;
  }

  newLoginConfirm.classList.remove('hidden');

  const text = document.createElement('p');
  text.className = 'inline-guard-text';
  text.textContent = 'L’account attuale non è ancora salvato. Vuoi salvarlo prima?';

  const actions = document.createElement('div');
  actions.className = 'inline-guard-actions';

  const saveFirstBtn = document.createElement('button');
  saveFirstBtn.type = 'button';
  saveFirstBtn.className = 'btn btn-primary btn-sm';
  saveFirstBtn.textContent = 'Salva prima';
  saveFirstBtn.disabled = uiState.busy;
  saveFirstBtn.addEventListener('click', async () => {
    const saved = await handleSaveCurrent('');
    if (saved) {
      uiState.showNewLoginGuard = false;
      renderNewLoginGuard();
      await executePrepareNewLogin();
    }
  });

  const proceedBtn = document.createElement('button');
  proceedBtn.type = 'button';
  proceedBtn.className = 'btn btn-secondary btn-sm';
  proceedBtn.textContent = 'Continua al login';
  proceedBtn.disabled = uiState.busy;
  proceedBtn.addEventListener('click', async () => {
    uiState.showNewLoginGuard = false;
    renderNewLoginGuard();
    await executePrepareNewLogin();
  });

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-ghost btn-sm';
  cancelBtn.textContent = 'Annulla';
  cancelBtn.addEventListener('click', () => {
    uiState.showNewLoginGuard = false;
    renderNewLoginGuard();
  });

  actions.append(saveFirstBtn, proceedBtn, cancelBtn);
  newLoginConfirm.append(text, actions);
}

function renderInfoPanel() {
  if (!infoPanel) return;
  infoPanel.replaceChildren();
  infoPanel.classList.toggle('hidden', !uiState.showInfoPanel);
  if (infoBtn) {
    infoBtn.setAttribute('aria-expanded', String(uiState.showInfoPanel));
    infoBtn.classList.toggle('is-active', uiState.showInfoPanel);
  }
  if (!uiState.showInfoPanel) return;

  const header = document.createElement('div');
  header.className = 'info-panel-header';

  const title = document.createElement('h3');
  title.className = 'info-panel-title';
  title.textContent = t.infoTitle;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-ghost btn-sm';
  closeBtn.textContent = t.close;
  closeBtn.addEventListener('click', () => {
    uiState.showInfoPanel = false;
    renderInfoPanel();
  });

  header.append(title, closeBtn);

  const list = document.createElement('dl');
  list.className = 'info-list';

  const rows = [
    { label: t.authorLabel, value: 'Kojimo', url: 'https://kojimo.github.io' },
    {
      label: t.contributorsLabel,
      value: t.contributorsValue,
      url: 'https://github.com/Kojimo/Itch.io-Browser-Account-Switcher/graphs/contributors',
    },
    { label: t.librariesLabel, value: t.librariesValue },
  ];
  for (const row of rows) {
    const dt = document.createElement('dt');
    dt.textContent = row.label;
    const dd = document.createElement('dd');
    if (row.url) {
      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'info-link-btn';
      linkBtn.textContent = row.value;
      linkBtn.addEventListener('click', () => {
        chrome.tabs.create({ url: row.url });
        window.close();
      });
      dd.appendChild(linkBtn);
    } else {
      dd.textContent = row.value;
    }
    list.append(dt, dd);
  }

  const actions = document.createElement('div');
  actions.className = 'info-panel-actions';

  const privacyBtn = document.createElement('button');
  privacyBtn.type = 'button';
  privacyBtn.className = 'btn btn-secondary btn-sm btn-full';
  privacyBtn.textContent = t.viewPrivacyPolicy;
  privacyBtn.addEventListener('click', () => {
    chrome.tabs.create({
      url: 'https://github.com/Kojimo/Itch.io-Browser-Account-Switcher/blob/main/PRIVACY.md',
    });
    window.close();
  });

  actions.appendChild(privacyBtn);
  infoPanel.append(header, list, actions);
}

function renderAll() {
  renderInfoPanel();
  renderSessionSection();
  renderAccountsList();
  renderNewLoginGuard();
  addNewAccountBtn.disabled = uiState.busy;
  refreshBtn.disabled = uiState.busy || uiState.detecting;
  refreshBtn.classList.toggle('spinning', uiState.detecting);
}

async function handleSaveCurrent(customLabel) {
  uiState.busy = true;
  renderAll();
  try {
    const { account, state } = await sendBgMessage('SAVE_CURRENT', {
      username: uiState.currentUser?.username || null,
      displayName: uiState.currentUser?.displayName || null,
      customLabel,
      avatarUrl: uiState.currentUser?.avatarUrl || null,
    });
    uiState.accounts = state.accounts;
    uiState.activeAccountId = state.activeAccountId;
    uiState.hasAuthCookie = true;
    const label = account.customLabel || (account.username ? `@${account.username}` : account.displayName);
    showToast(`Salvato: ${label}`, 'success');
    return true;
  } catch (error) {
    showToast(error.message, 'error');
    return false;
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handleSwitchAccount(account) {
  uiState.busy = true;
  uiState.editingAccountId = null;
  uiState.deletingAccountId = null;
  uiState.showNewLoginGuard = false;
  renderAll();

  try {
    const { account: switched, state, reloadedTabsCount } = await sendBgMessage('SWITCH_ACCOUNT', {
      accountId: account.id,
      currentUser: uiState.currentUser,
    });
    uiState.accounts = state.accounts;
    uiState.activeAccountId = state.activeAccountId;
    uiState.hasAuthCookie = true;
    uiState.currentUser = {
      loggedIn: true,
      username: switched.username || null,
      displayName: switched.displayName || switched.username || null,
      avatarUrl: switched.avatarUrl || null,
    };
    const label = switched.customLabel || (switched.username ? `@${switched.username}` : switched.displayName);
    const tabsSuffix = reloadedTabsCount > 0 ? ` (${reloadedTabsCount} schede aggiornate)` : '';
    showToast(`${formatStr(t.switchedTo, { label })}${tabsSuffix}`, 'success');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handleRenameAccount(accountId, customLabel) {
  uiState.busy = true;
  renderAll();
  try {
    const { state } = await sendBgMessage('RENAME_ACCOUNT', {
      accountId,
      customLabel,
    });
    uiState.accounts = state.accounts;
    uiState.activeAccountId = state.activeAccountId;
    uiState.editingAccountId = null;
    showToast(t.labelUpdated, 'success');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handleDeleteAccount(accountId) {
  uiState.busy = true;
  renderAll();
  try {
    const wasActive = accountId === uiState.activeAccountId;
    const { state, remoteLogout } = await sendBgMessage('DELETE_ACCOUNT', { accountId });
    uiState.accounts = state.accounts;
    uiState.activeAccountId = state.activeAccountId;
    uiState.deletingAccountId = null;
    if (remoteLogout === 'failed') {
      // Keep the popup open so the warning stays visible.
      showToast(t.logoutFailed, 'error', 8000);
      return;
    }
    if (wasActive) {
      await sendBgMessage('PREPARE_NEW_LOGIN', { currentUser: null });
      window.close();
      return;
    }
    showToast(t.accountRemoved, 'success');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function executePrepareNewLogin() {
  uiState.busy = true;
  renderAll();
  try {
    const { state } = await sendBgMessage('PREPARE_NEW_LOGIN', {
      currentUser: uiState.currentUser,
    });
    uiState.accounts = state.accounts;
    uiState.activeAccountId = state.activeAccountId;
    uiState.hasAuthCookie = false;
    uiState.currentUser = { loggedIn: false };
    window.close();
  } catch (error) {
    showToast(error.message, 'error');
    uiState.busy = false;
    renderAll();
  }
}

async function loadInitialState() {
  uiState.detecting = true;
  renderAll();

  try {
    const [bgData, detectedUser] = await Promise.all([
      sendBgMessage('GET_STATE'),
      detectCurrentUser(),
    ]);

    uiState.accounts = bgData.state.accounts;
    uiState.activeAccountId = bgData.state.activeAccountId;
    uiState.hasAuthCookie = bgData.hasAuthCookie;
    uiState.currentUser = detectedUser;

    if (detectedUser?.loggedIn && detectedUser.username) {
      const synced = await sendBgMessage('SYNC_ACTIVE', { currentUser: detectedUser });
      uiState.accounts = synced.state.accounts;
      uiState.activeAccountId = synced.state.activeAccountId;
    }
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    uiState.detecting = false;
    renderAll();
  }
}

if (versionTag && chrome?.runtime?.getManifest) {
  const version = chrome.runtime.getManifest()?.version;
  if (version) {
    versionTag.textContent = `v${version}`;
  }
}

if (infoBtn) {
  infoBtn.addEventListener('click', () => {
    uiState.showInfoPanel = !uiState.showInfoPanel;
    renderInfoPanel();
  });
}

if (openGithubBtn) {
  openGithubBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://github.com/Kojimo/Itch.io-Browser-Account-Switcher' });
    window.close();
  });
}

openItchBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://itch.io/' });
  window.close();
});

refreshBtn.addEventListener('click', () => {
  loadInitialState();
});

addNewAccountBtn.addEventListener('click', () => {
  executePrepareNewLogin();
});

function applyStaticTranslations() {
  const langSelect = document.getElementById('langSelect');
  if (langSelect) {
    langSelect.value = locale;
  }
  if (openGithubBtn) {
    openGithubBtn.title = t.openGithub;
    openGithubBtn.ariaLabel = t.openGithub;
  }
  openItchBtn.title = t.openItch;
  openItchBtn.ariaLabel = t.openItch;
  if (infoBtn) {
    infoBtn.title = t.infoTitle;
    infoBtn.ariaLabel = t.infoTitle;
  }
  refreshBtn.title = t.refreshState;
  refreshBtn.ariaLabel = t.refreshState;
  const sectionTitle = document.querySelector('.section-title');
  if (sectionTitle) sectionTitle.textContent = t.connectedAccounts;
  addNewAccountBtn.textContent = t.addNewAccount;
  const affiliationNote = document.getElementById('affiliationNote');
  if (affiliationNote) affiliationNote.textContent = t.notAffiliated;
}

const langSelect = document.getElementById('langSelect');
if (langSelect) {
  for (const code of SUPPORTED_LOCALES) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = code.toUpperCase();
    langSelect.appendChild(opt);
  }
  langSelect.addEventListener('change', async () => {
    const nextLocale = langSelect.value;
    if (!SUPPORTED_LOCALES.includes(nextLocale)) return;
    locale = nextLocale;
    t = await loadPopupLocale(locale);
    document.documentElement.lang = locale;
    try {
      localStorage.setItem('ias_popup_locale', locale);
    } catch {
      // Ignore storage errors
    }
    applyStaticTranslations();
    renderAll();
  });
}

(async () => {
  t = await loadPopupLocale(locale);
  applyStaticTranslations();
  loadInitialState();
})();
