# Send LapMonitor results to Dust Bowl RC

This is for completed race exports, not live timing. The web app keeps the original LapMonitor scoring and uses the same import and duplicate check for all devices.

## One-time server setup

1. Create or use a **private** GitHub repository for race results, with an initialized branch (normally `main`). Do not use the public photo branch.
2. Create a fine-grained GitHub token for **only** that private repository with **Contents: Read and write**.
3. In the Dust Bowl RC Render service's **Environment**, set `RACE_DATA_REPO` to `owner/repo`, `RACE_DATA_TOKEN` to the token, and `RACE_DATA_BRANCH` only if the branch isn't `main`.
4. For iPhone/iPad publishing, also set `RACE_IMPORT_TOKEN` to a **different**, randomly generated password of at least 32 characters. This key can only import race exports, not sign in, read results, or edit GitHub.
5. Save and deploy. Keep all tokens out of chat and GitHub. Share the import key privately only with trusted club scorers.

## Android (Chrome)

1. Open [Dust Bowl RC](https://dust-bowl-rc-3vpx.onrender.com) in Chrome. In Chrome's menu, choose **Add to Home screen**, then **Install** if shown.
2. In LapMonitor, open a completed race and choose to share/export the result file. Choose **Dust Bowl RC** in the Share menu.
3. Sign in if asked. The export stays on the device through sign-in. Check the filename, then tap **Import race day** and **View imported results**.

If Chrome only offers a plain home screen shortcut or LapMonitor does not offer the club in its Share menu, save the JSON export and choose it in [Race Control](https://dust-bowl-rc-3vpx.onrender.com/upload.html).

## iPhone or iPad (Apple Shortcuts)

1. In Shortcuts, create **Publish to Dust Bowl RC** and enable **Show in Share Sheet**. Accept **Files**. For the first run choose one LapMonitor JSON file.
2. Add a **URL** action with `https://dust-bowl-rc-3vpx.onrender.com/api/share-import`.
3. Add **Get Contents of URL**, set Method to **POST**, set Request Body to **File**, and set that file to **Shortcut Input**. Under Headers add **Content-Type** = `application/json` and **Authorization** = `Bearer YOUR_CLUB_IMPORT_KEY` (replace the placeholder with the separate club import key).
4. Add **Show Result** so you can see success or an error. A successful reply includes the race title and the results path. Open the club site to see it in Race Days.
5. In LapMonitor, share the exported JSON file and choose **Publish to Dust Bowl RC**. If the app shares only formatted text for that selection, use the JSON export into Files and share from there.

Do not put the GitHub token or the club sign-in password in the Shortcut. Do not share the configured Shortcut publicly because it contains the import key. You can rotate the import key in Render without changing the site password.

Sources: [Chrome Web Share Target](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target), [Apple Shortcuts input types](https://support.apple.com/guide/shortcuts/input-types-apd7644168e1/ios), [Apple Shortcuts HTTP requests](https://support.apple.com/guide/shortcuts/apd58d46713f/ios).
