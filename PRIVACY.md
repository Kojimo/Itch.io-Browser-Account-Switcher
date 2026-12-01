# Privacy Policy — Account Switcher for itch.io

Last updated: 2026-11-30

Account Switcher for itch.io ("the extension") is an independent open-source project. It is **not affiliated with, endorsed by, or officially connected to itch.io**.

## What the extension stores

To let you switch between itch.io accounts, the extension saves, for each account you choose to save:

- the itch.io **session cookies** of that account (authentication information);
- the account's **username, display name and avatar URL**, as shown by itch.io;
- an optional **custom label** you type, and the dates the account was saved and last used.

## Where it is stored

Everything is stored **only on your computer**, in the extension's local storage (`chrome.storage.local`) of your browser profile. It is **not** synced with your Google account, and it is **never sent** to the developer or to any third party. The extension has no servers, no analytics and no telemetry.

The data is **not encrypted** by the extension. Like the browser's own cookies, anyone who has access to your browser profile (for example another person using your computer account, or malware on your computer) could read it. Do not use the extension on a shared or untrusted computer.

## Network requests

The extension only talks to **itch.io**, on your behalf and with your session cookies, to:

- check which account is currently logged in (`https://itch.io/` and, if needed, `https://itch.io/user/settings`);
- log a session out when you ask it to (`https://itch.io/logout`).

Avatar images are loaded from itch.io (`itch.io` / `itch.zone`). No other site is contacted.

## Logging out and deleting your data

- **Log out from this account** (in the popup or in the itch.io menu) ends that session on the itch.io server and deletes the account and its cookies from the extension. If itch.io cannot be reached at that moment, the account is still deleted from the extension and you are told to log out from itch.io yourself.
- **Uninstalling** the extension deletes all the data it stored.

## Permissions

- `cookies` and access to `https://itch.io/*` and `https://*.itch.io/*`: to read, save and restore the itch.io session cookies, and to show the account switcher inside itch.io pages. Cookies of other websites are never read.
- `storage`: to keep the saved accounts on your computer.

## Limited use

The use of information received from Google APIs adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements. Data is used only to provide the account switching feature, is not sold, is not transferred to third parties, and is not used for advertising, credit-worthiness or any purpose unrelated to that feature.

## Disclaimer of Warranty & Limitation of Liability

This extension is provided on an **"AS IS"** and **"AS AVAILABLE"** basis, without warranties of any kind, either express or implied. While reasonable efforts are made to follow security best practices, the developers make no guarantee regarding the absolute security of locally stored session data.

To the fullest extent permitted by applicable law, the authors and contributors shall **not be liable** for any data breaches, leaks, unauthorized access to your accounts, or any direct, indirect, incidental, or consequential damages arising out of or in connection with the use or inability to use this extension.

## Contact

Questions or requests: open an issue at <https://github.com/Kojimo/Itch.io-Browser-Account-Switcher/issues>.
