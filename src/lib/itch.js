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

function isAllowedAvatarHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return (
    host === 'itch.io' ||
    host.endsWith('.itch.io') ||
    host === 'itch.zone' ||
    host.endsWith('.itch.zone')
  );
}

export function sanitizeAvatarUrl(rawUrl) {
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

    if (parsed.protocol !== 'https:' || !isAllowedAvatarHost(parsed.hostname)) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function extractUsernameFromProfileUrl(href) {
  if (typeof href !== 'string' || !href.trim()) {
    return null;
  }

  const profilePathMatch = href.match(/\/profile\/([^/?#]+)/i);
  if (profilePathMatch && profilePathMatch[1]) {
    try {
      return decodeURIComponent(profilePathMatch[1]).trim() || null;
    } catch {
      return profilePathMatch[1].trim() || null;
    }
  }

  try {
    const parsed = href.startsWith('/')
      ? new URL(href, 'https://itch.io')
      : new URL(href);
    const hostMatch = parsed.hostname.match(/^([a-z0-9-]+)\.itch\.io$/i);
    if (hostMatch && hostMatch[1]) {
      const subdomain = hostMatch[1].toLowerCase();
      if (!RESERVED_SUBDOMAINS.has(subdomain)) {
        return subdomain;
      }
    }
  } catch {
    return null;
  }

  return null;
}

function decodeBasicEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

function stripTags(html) {
  return decodeBasicEntities(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function extractBalancedDivByClass(html, className) {
  const openTagRegex = new RegExp(
    `<div\\b[^>]*class=["'][^"']*\\b${className}\\b[^"']*["'][^>]*>`,
    'i'
  );
  const startMatch = openTagRegex.exec(html);
  if (!startMatch) {
    return null;
  }

  const startIdx = startMatch.index;
  const tagRegex = /<\/?div\b[^>]*>/gi;
  tagRegex.lastIndex = startIdx;

  let depth = 0;
  let match;
  while ((match = tagRegex.exec(html)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        return html.slice(startIdx, tagRegex.lastIndex);
      }
    } else {
      depth += 1;
    }
  }

  return html.slice(startIdx);
}

function extractBackgroundImageUrl(styleText) {
  if (typeof styleText !== 'string') {
    return null;
  }
  const match = styleText.match(/background-image\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
  return match ? sanitizeAvatarUrl(decodeBasicEntities(match[1])) : null;
}

function parseHomeWithDom(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const panel = doc.querySelector('.user_panel_widget, [id^="user_panel_"]');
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
      profileUrl: null,
    };
  }

  let username = null;
  let profileUrl = null;
  const links = Array.from(panel.querySelectorAll('a[href]'));
  for (const link of links) {
    const href = link.getAttribute('href') || '';
    const candidate = extractUsernameFromProfileUrl(href);
    if (candidate) {
      username = candidate;
      profileUrl = href.startsWith('/') ? `https://itch.io${href}` : href;
      break;
    }
  }

  const nameEl =
    panel.querySelector('.user_name, .user_label, .account_name, .panel_button .label') ||
    links.find((link) => extractUsernameFromProfileUrl(link.getAttribute('href') || ''));

  const displayName = nameEl?.textContent?.replace(/\s+/g, ' ').trim() || null;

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
    profileUrl,
  };
}

function parseHomeWithRegex(html) {
  const panelHtml = extractBalancedDivByClass(html, 'user_panel_widget');
  if (!panelHtml) {
    return null;
  }

  if (
    /data-label=["']log_in["']/i.test(panelHtml) ||
    /href=["'](?:https:\/\/itch\.io)?\/login(?:[?"']|$)/i.test(panelHtml)
  ) {
    return {
      loggedIn: false,
      username: null,
      displayName: null,
      avatarUrl: null,
      profileUrl: null,
    };
  }

  let username = null;
  let profileUrl = null;
  let fallbackLinkText = null;
  const linkRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let linkMatch;
  while ((linkMatch = linkRegex.exec(panelHtml)) !== null) {
    const href = decodeBasicEntities(linkMatch[1]);
    const candidate = extractUsernameFromProfileUrl(href);
    if (candidate) {
      username = candidate;
      profileUrl = href.startsWith('/') ? `https://itch.io${href}` : href;
      const text = stripTags(linkMatch[2]);
      if (text) {
        fallbackLinkText = text;
      }
      break;
    }
  }

  const nameMatch = panelHtml.match(
    /<(?:span|div|a)\b[^>]*class=["'][^"']*\b(?:user_name|user_label|account_name)\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div|a)>/i
  );
  const displayName = (nameMatch ? stripTags(nameMatch[1]) : '') || fallbackLinkText || null;

  let avatarUrl = null;
  const imgMatch = panelHtml.match(/<img\b[^>]*\b(?:src|data-lazy_src)=["']([^"']+)["'][^>]*>/i);
  if (imgMatch) {
    avatarUrl = sanitizeAvatarUrl(decodeBasicEntities(imgMatch[1]));
  }
  if (!avatarUrl) {
    const styleRegex = /\bstyle=(?:"([^"]*)"|'([^']*)')/gi;
    let styleMatch;
    while ((styleMatch = styleRegex.exec(panelHtml)) !== null) {
      const styleValue = styleMatch[1] ?? styleMatch[2] ?? '';
      const candidate = extractBackgroundImageUrl(styleValue);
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
    profileUrl,
  };
}

export function parseUserFromHomeHtml(html) {
  if (typeof html !== 'string' || !html.trim()) {
    return null;
  }
  if (typeof DOMParser !== 'undefined') {
    return parseHomeWithDom(html);
  }
  return parseHomeWithRegex(html);
}

export function parseUserFromSettingsHtml(html, finalUrl = '') {
  if (typeof finalUrl === 'string' && finalUrl.includes('/login')) {
    return {
      loggedIn: false,
      username: null,
      displayName: null,
      avatarUrl: null,
    };
  }

  if (typeof html !== 'string' || !html.trim()) {
    return null;
  }

  let username = null;
  let displayName = null;
  let avatarUrl = null;

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const usernameInput = doc.querySelector('input[name="user[username]"]');
    const displayInput = doc.querySelector('input[name="user[display_name]"]');
    username = usernameInput?.getAttribute('value')?.trim() || null;
    displayName = displayInput?.getAttribute('value')?.trim() || null;

    const imgs = Array.from(doc.querySelectorAll('img'));
    for (const img of imgs) {
      const src = img.getAttribute('src') || '';
      if (src.includes('img.itch.zone') || img.className.includes('avatar')) {
        avatarUrl = sanitizeAvatarUrl(src);
        if (avatarUrl) {
          break;
        }
      }
    }
  } else {
    const userMatch =
      html.match(/<input\b[^>]*name=["']user\[username\]["'][^>]*value=["']([^"']*)["']/i) ||
      html.match(/<input\b[^>]*value=["']([^"']*)["'][^>]*name=["']user\[username\]["']/i);
    const displayMatch =
      html.match(/<input\b[^>]*name=["']user\[display_name\]["'][^>]*value=["']([^"']*)["']/i) ||
      html.match(/<input\b[^>]*value=["']([^"']*)["'][^>]*name=["']user\[display_name\]["']/i);

    username = userMatch ? decodeBasicEntities(userMatch[1]).trim() || null : null;
    displayName = displayMatch ? decodeBasicEntities(displayMatch[1]).trim() || null : null;

    const imgMatch = html.match(/<img\b[^>]*src=["'](https:\/\/img\.itch\.zone\/[^"']+)["'][^>]*>/i);
    avatarUrl = imgMatch ? sanitizeAvatarUrl(decodeBasicEntities(imgMatch[1])) : null;
  }

  if (!username) {
    return null;
  }

  return {
    loggedIn: true,
    username,
    displayName: displayName || username,
    avatarUrl,
  };
}

export async function detectCurrentUser() {
  let homeParsed = null;

  try {
    const homeRes = await fetch('https://itch.io/', {
      credentials: 'include',
      cache: 'no-store',
    });

    if (homeRes.ok) {
      const homeHtml = await homeRes.text();
      homeParsed = parseUserFromHomeHtml(homeHtml);

      if (homeParsed && homeParsed.loggedIn === false) {
        return { ...homeParsed, source: 'home' };
      }
      if (homeParsed && homeParsed.loggedIn === true && homeParsed.username) {
        return { ...homeParsed, source: 'home' };
      }
    }
  } catch (error) {
    return {
      loggedIn: null,
      username: null,
      displayName: null,
      avatarUrl: null,
      error: error?.message || 'Network error while checking itch.io',
    };
  }

  // Only inspect /user/settings if home showed a logged-in session missing details
  // or if the home panel structure could not be parsed.
  try {
    const settingsRes = await fetch('https://itch.io/user/settings', {
      credentials: 'include',
      cache: 'no-store',
    });

    if (settingsRes.url && settingsRes.url.includes('/login')) {
      return {
        loggedIn: false,
        username: null,
        displayName: null,
        avatarUrl: null,
        source: 'settings-redirect',
      };
    }

    if (settingsRes.status === 403) {
      if (homeParsed?.loggedIn === true) {
        return { ...homeParsed, source: 'home-partial' };
      }
      return {
        loggedIn: null,
        username: null,
        displayName: null,
        avatarUrl: null,
        cloudflareBlocked: true,
      };
    }

    if (settingsRes.ok) {
      const settingsHtml = await settingsRes.text();
      const settingsParsed = parseUserFromSettingsHtml(settingsHtml, settingsRes.url);
      if (settingsParsed) {
        return {
          loggedIn: settingsParsed.loggedIn,
          username: settingsParsed.username || homeParsed?.username || null,
          displayName: settingsParsed.displayName || homeParsed?.displayName || settingsParsed.username,
          avatarUrl: homeParsed?.avatarUrl || settingsParsed.avatarUrl || null,
          profileUrl: homeParsed?.profileUrl || null,
          source: 'settings',
        };
      }
    }
  } catch (error) {
    if (homeParsed?.loggedIn === true) {
      return { ...homeParsed, source: 'home-partial' };
    }
    return {
      loggedIn: null,
      username: null,
      displayName: null,
      avatarUrl: null,
      error: error?.message || 'Error while reading profile',
    };
  }

  if (homeParsed) {
    return { ...homeParsed, source: 'home-partial' };
  }

  return {
    loggedIn: null,
    username: null,
    displayName: null,
    avatarUrl: null,
  };
}

export function extractCsrfToken(html) {
  if (typeof html !== 'string') {
    return null;
  }
  const tagMatch = html.match(/<meta\b[^>]*\bname=["']csrf_token["'][^>]*>/i);
  if (!tagMatch) {
    return null;
  }
  const valueMatch = tagMatch[0].match(/\b(?:value|content)=["']([^"']+)["']/i);
  return valueMatch ? decodeBasicEntities(valueMatch[1]) : null;
}

export async function logoutCurrentItchSession() {
  try {
    const homeRes = await fetch('https://itch.io/', {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!homeRes.ok) {
      return { status: 'failed', reason: `itch.io answered HTTP ${homeRes.status}` };
    }
    const homeHtml = await homeRes.text();
    const before = parseUserFromHomeHtml(homeHtml);
    if (before?.loggedIn === false) {
      return { status: 'already_logged_out' };
    }
    if (before?.loggedIn !== true) {
      return { status: 'failed', reason: 'itch.io page not recognized' };
    }

    const csrfToken = extractCsrfToken(homeHtml);
    if (!csrfToken) {
      return { status: 'failed', reason: 'CSRF token not found' };
    }

    await fetch('https://itch.io/logout', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf_token: csrfToken }).toString(),
    });

    // Never trust the POST response alone: check that the session is gone.
    const checkRes = await fetch('https://itch.io/', {
      credentials: 'include',
      cache: 'no-store',
    });
    const after = checkRes.ok ? parseUserFromHomeHtml(await checkRes.text()) : null;
    if (after?.loggedIn === false) {
      return { status: 'logged_out' };
    }
    return { status: 'failed', reason: 'session still active after logout' };
  } catch (error) {
    return { status: 'failed', reason: error?.message || 'network error' };
  }
}
