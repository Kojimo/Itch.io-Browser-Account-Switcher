![Account Switcher for itch.io](assets/banners/marquee-promo-tile-rounded.png)

# Account Switcher for itch.io

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/account-switcher-for-itch/nagmppadoodalgnnjnnohkaonfccpegl)

Browser extension to save multiple [itch.io](https://itch.io/) sessions and switch between accounts with **one click**, without logging out and back in every time.

> **Disclaimer:** This is an independent open-source project and is **not affiliated with, endorsed by, or officially connected to itch.io**.


## Supported Browsers

| Browser | Status | Download |
| --- | --- | --- |
| Google Chrome | ✅ | [Chrome Web Store](https://chromewebstore.google.com/detail/account-switcher-for-itch/nagmppadoodalgnnjnnohkaonfccpegl) |
| Other browsers | Planned | — |


## Supported Languages

| Language | Code | Status |
| --- | --- | --- |
| English | `en` | ✅ |
| Italian | `it` | ✅ |
| Other languages | — | Planned |


## Features

- **In-page account switcher**: injects saved accounts directly into the itch.io user menu (and a quick switcher when logged out), adapting to light/dark themes and English/Italian locales.
- **Toolbar popup**: manage saved accounts, assign custom labels (e.g. `Studio`, `Personal`), check session expiration status, and switch or add accounts.
- **Non-destructive account switching**: adding a new account clears local session cookies without calling itch.io's `/logout`, keeping previously saved sessions valid on the server.
- **Real logout**: *Log out from this account* (in the popup or in the itch.io menu) ends that session on the itch.io server and removes it from the list, so its cookies can no longer be used.
- **Multi-store support**: resolves the active tab's Chrome cookie store (`storeId`) so normal and separate browser windows/profiles stay isolated.


## Manual Installation

### Google Chrome

1. Open Chrome and go to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select the project folder (`Itch_BrowserAccountSwitcher`).
5. Pin the **Account Switcher for itch.io** icon to the toolbar for quick access.


## How to Use

1. **Directly from the itch.io menu**:
   - Open the user menu in the top-right corner on `https://itch.io/`.
   - Saved accounts appear under **Settings**. Click any saved account to switch sessions instantly, or click **Add account** / **Aggiungi account** to sign in to another account.
   - To sign in to another account, use **Add account / Aggiungi account**: it only clears session cookies locally, keeping already-saved accounts valid.
   - To get rid of an account, use the **log out** icon next to it: the extension logs that session out on itch.io and removes it from the list. If itch.io cannot be reached (offline, Cloudflare check), the account is still removed and a warning tells you to log out from itch.io yourself.
2. **From the extension popup**:
   - Click the extension icon in the Chrome toolbar to view the active session, rename accounts with custom labels, or remove saved profiles.


## Architecture

```text
manifest.json                 # Manifest V3 configuration & minimal permissions
src/
  background.js               # Service worker: message routing, trust boundary, tab reload/sync
  lib/
    cookies.js                # Cookie snapshot, filtering, clear, and restore
    itch.js                   # itch.io user detection, HTML parsing, avatar URL sanitization
    storage.js                # Local account state persistence (chrome.storage.local)
    switcher.js               # Atomic account switch, save, sync, and login preparation
    ui-state.js               # Strips raw cookies before sending state to UI layers
  content/
    itch-menu.js              # Classic MV3 content script injecting the in-page switcher (closed Shadow DOM)
    itch-menu.css             # Styles loaded inside the switcher's shadow roots
  popup/
    popup.html / .css / .js   # Extension toolbar popup UI
  locales/                    # UI strings (en, it)
_locales/                     # Extension name/description for Chrome and the Web Store (en, it)
tests/
  run-tests.mjs               # Node.js unit & integration tests with Chrome API mocks
scripts/
  package.ps1                 # Builds the zip to upload to the Chrome Web Store
store/
  chrome-web-store/           # Chrome Web Store listing, privacy texts, and promotional/screenshot assets
PRIVACY.md                    # Privacy policy
```


## Privacy & Security

Full privacy policy: [PRIVACY.md](PRIVACY.md).

- **Local storage only**: all saved sessions are stored exclusively in `chrome.storage.local` in your browser (never synced to the cloud, no external servers, no telemetry). They are **not encrypted**: anyone (or any malware) with access to your browser profile could read them, as with the browser's own cookies.
- **Isolated storage access**: the service worker enforces `TRUSTED_CONTEXTS` on `chrome.storage.local`, and `sanitizeStateForUi` strips all raw cookies before sending state to the popup or content script.
- **Verified identity & sender checks**: the service worker validates message origins (`isAllowedSender`), binds content-script actions to the sender tab's `storeId`, and verifies logged-in identity directly against `https://itch.io/` rather than trusting page DOM claims.
- **Hidden from page scripts**: the in-page switcher is rendered in closed shadow roots, so itch.io page scripts (and third-party scripts they load) cannot read the saved account list or drive its controls.
- **Untrusted event & URL guards**: injected controls ignore synthetic events (`!event.isTrusted`), and avatar URLs are restricted to `https:` on `itch.io` / `itch.zone` hosts.
- **Real logout on removal**: removing an account logs its session out on itch.io (`POST /logout` with the page CSRF token, then verified). Operations run one at a time so the brief cookie swap needed to log out a non-active account is never seen or saved by other actions.
- **Cloudflare & game cookies preserved**: only root-domain session cookies (`itch.io` / `.itch.io`) are managed; Cloudflare cookies (`cf_clearance`, `__cf_bm`, etc.), analytics cookies, and creator game subdomain cookies (`*.itch.io`) are never touched.
- **Minimal permissions**: `cookies`, `storage`, and host access limited to `https://itch.io/*` and `https://*.itch.io/*`.


## Security & Disclaimer of Liability

Although every reasonable precaution has been taken in designing this extension—such as storing all data exclusively in your browser's local storage with no external servers, analytics, or third-party data transmission—no software can guarantee absolute security.

Because session cookies are stored locally in your browser profile, anyone with access to your device, browser profile, or system (including via malware or shared access) could potentially access them. By using this extension, you acknowledge these risks and agree that the authors and contributors **cannot be held liable** for any data leaks, unauthorized account access, loss of data, or any direct or indirect damages resulting from its use.


## Automated Tests

Requires Node.js (tested with v24):

```powershell
node tests/run-tests.mjs
```


## Changelog

See [CHANGELOG.md](CHANGELOG.md) for the changes in each version.


## Contributing

Contributions of any kind are very welcome! Whether it's bug reports, feature suggestions, support for additional browsers, new translations, or pull requests, feel free to open an issue or submit a PR.

Please note: completely vibe-coded and/or undocumented code will be rejected, as well as any AI-generated image or audio asset.


## Support

If you find this extension useful and would like to support its development and my other works, you can buy me a coffee on [Ko-fi](https://ko-fi.com/kojimo).

You can also follow me on my website [kojimo.github.io](https://kojimo.github.io) or [on my social medias](https://linktr.ee/kojimo) to stay updated on this and other projects!

## License

This project is licensed under the GNU General Public License v3.0 — see the [LICENSE](LICENSE) file for details.

Icons are provided by [Font Awesome Free 6.x](https://fontawesome.com/) under the [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) license.
