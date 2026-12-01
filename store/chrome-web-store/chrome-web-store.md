# Chrome Web Store — texts to paste

Texts for the Developer Dashboard. They are not part of the extension package.

## Store listing

**Name** (from `_locales/*/messages.json`): Account Switcher for itch.io

**Summary** (from `_locales`, max 132 characters): Switch between your itch.io accounts in one click, without logging out and back in. Not affiliated with itch.io.

**Category:** Tools

**Description:**

> Account Switcher for itch.io lets creators and players who use more than one itch.io account switch between them in one click, without typing passwords again.
>
> • Save the account you are logged in with, then add another one with "Add account".
> • Switch accounts from the toolbar popup or directly from the itch.io user menu.
> • Give accounts custom labels (e.g. "Studio", "Personal") and see when a saved session has expired.
> • "Log out from this account" really logs the session out on itch.io and removes it from the list.
>
> Privacy: saved sessions stay only in your browser, on your computer. Nothing is sent to the developer or to third parties; the extension only talks to itch.io. Full policy: https://github.com/Kojimo/Itch.io-Browser-Account-Switcher/blob/main/PRIVACY.md
>
> This is an independent open-source project, not affiliated with, endorsed by, or officially connected to itch.io.

**Privacy policy URL:** https://github.com/Kojimo/Itch.io-Browser-Account-Switcher/blob/main/PRIVACY.md (the repository must be public).

## Privacy practices tab

**Single purpose:**

> Save several itch.io login sessions and switch between them, from the toolbar popup or from the itch.io user menu, without logging out and in again.

**Permission justifications:**

- `cookies`: Needed to read the itch.io session cookies of the logged-in account, save them locally, and restore them when the user switches back to that account. Only itch.io cookies are accessed (filtered by domain); Cloudflare and analytics cookies are left untouched.
- `storage`: Stores the saved accounts (session cookies, username, display name, avatar URL, custom label) locally in chrome.storage.local. Nothing is synced or sent anywhere.
- Host permissions `https://itch.io/*`, `https://*.itch.io/*`: Needed to use the cookies API on itch.io, to check which account is logged in and to log a session out (requests to itch.io only), to reload itch.io tabs after a switch, and to show the account switcher inside the itch.io user menu (content script).

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage — what is collected:** tick

- [x] Personally identifiable information (itch.io username and display name)
- [x] Authentication information (itch.io session cookies)

Leave the others unticked (no health, financial, communications, location, web history, user activity or website content data).

**Certifications:** tick all three

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

## Before uploading

1. Run `node tests/run-tests.mjs`.
2. Run `.\scripts\package.ps1` and upload `dist/account-switcher-itchio-<version>.zip`.
3. Load the zip's content unpacked once and check by hand: save, switch, add account, log out (popup and itch.io menu), with a real itch.io account.
4. Screenshots: at least one 1280×800 image of the popup and the itch.io menu (blur usernames you do not want to show).
