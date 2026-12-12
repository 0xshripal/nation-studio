# Nation Studio · Android APK Downloader

[Open Nation Studio](https://nation-studio.onrender.com/) · [Desktop companion](https://0xshripal.github.io/nation-studio/desktop.html) · [Download v1.4.0](https://0xshripal.github.io/nation-studio/Nation-Studio-v1.4.0.zip)

## Cloud hosting without a personal computer

[Deploy to Render](https://render.com/deploy?repo=https://github.com/0xshripal/nation-studio) · [Cloud setup and access controls](CLOUD.md)

The Render app serves its UI and API together. Use Google sign-in or a one-use Studio access code. Administrators can issue codes and reset member access at `/admin`. Public and team catalogs have separate server-side identities. Public APKs come directly from their sources where available. Private Play delivery requires a configured provider. Google sign-in verifies Studio membership only. Keep Google cookies and provider secrets private.

The PC instructions below cover the separate desktop build. The v1.4.0 ZIP and GitHub Pages companion retain their existing desktop behavior.

[Open Free Fire India](https://nation-studio.onrender.com/?id=com.garena.game.ffi#downloader) · [Explore VLC](https://nation-studio.onrender.com/?id=org.videolan.vlc#downloader)

Choose your device settings, review the source and version, then confirm before pressing Download. The Garena release contains both ARM architectures in one file. F-Droid may list separate CPU builds for supported open-source packages. When no standalone APK is available, the app links to Google Play. A Play listing alone does not guarantee direct downloads.

## Repository layout

This repository contains the full Express server, the browser interface and its tests. GitHub Pages serves just the `docs/` directory from `main`. The Pages root forwards to the Render site. The optional PC interface lives at `/nation-studio/desktop.html`. The desktop archive keeps the `variant-studio/` folder so existing installations can be upgraded in place.

If you cloned the repository, run the setup commands from the repository root, where `package.json` lives. The instructions using `Expand-Archive` refer to the desktop download. Keep credentials, local settings, downloads and installed binaries out of Git.

## How to use the app

Search by name, package ID or Play Store link. After two characters the form requests results as you type. Enter in the search field only searches or moves focus to the results. Selecting an app checks Android, Tablet and Google Play Games using the provider’s planning command. These checks fetch metadata and delivery details only.

1. Compare version, version code, total payload size and compatible download types. Each card shows the latest release Play offers this account for the corresponding preset. Versions may match. The New badge compares with the prior check of that profile in the current tab.
2. Select a variant. You can customize the device, ABI, Android version and density. After changing settings click **Check this variant**. Use **Refresh** to bypass cached previews.
3. Pick a format and click **Confirm variant**. The final **Download** button appears. Changing your choice cancels the confirmation.
4. Only **Download** starts the file transfer. Keep this tab open while the host prepares the files. Your browser then saves the finished file. A manual save link remains available for 15 minutes.

## Connect to the [desktop companion](https://0xshripal.github.io/nation-studio/desktop.html)

Choose one mode on the computer that already has the provider installed and signed in. Keep its terminal open. Stop it with Ctrl+C.

| Mode | Host command on Windows | Where to open the interface |
| --- | --- | --- |
| Local only | `npm.cmd start` | [Local app](http://127.0.0.1:3000/) |
| GitHub Pages on this computer | `npm.cmd run pages` | Select **This PC** on the hosted site. Allow browser access to the local computer if prompted. |
| GitHub Pages on a second PC or phone | `npm.cmd run pair` | Select **Other PC** on the hosted site, paste the Studio code and press Enter. |

Use `npm` instead of `npm.cmd` on Linux/macOS. GitHub Pages serves the interface. Each host handles its own metadata and downloads. Only opt-in Pages and pairing modes accept API calls from `https://0xshripal.github.io`. This origin includes all paths on the site. Only use them if you trust the site. Local mode remains available independently.

### Other PC setup

Install [Tailscale](https://tailscale.com/download) on both devices and sign into the same private network. Enable [HTTPS for Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) if prompted. Use a current CLI on the host. Check that the hostname is set up, both devices can reach each other, and port 8443 is free on the host's Tailscale address. The host device name may appear on public TLS certificate logs. Do not use a sensitive device name.

The pair command starts an API on 127.0.0.1:3100 and runs Tailscale Serve in the foreground for private HTTPS on 8443. Wait for the Serve address to be ready. Enter the latest `NS1-…` code only on your own trusted device. Each code is single-use and expires in ten minutes. The server prints a fresh code after pairing or expiry. If the CLI says that the network is not ready, fix the indicated setting and restart the pair command.

A connected browser can request files using the host’s saved Play account. The Studio code and Google authentication data stay out of GitHub. Never enter Google credentials, cookies or OAuth tokens in the interface. The paired browser holds its session in memory for up to eight hours. Disconnect to release the session. Reloading requires a new code. The host permits four concurrent sessions. Restarting pairing revokes sessions. Temporary download URLs are private bearer links. Keep them private until they expire. The host must remain online to serve downloads. Keep local ports private, use Tailscale Serve only and leave public port forwarding off.

## Upgrade from Nation 1.3, 1.2, 1.1 or Variant Studio 1.0 on Windows

The ZIP keeps the `variant-studio` directory and the existing account name so your local provider and login stay in place. Download `Nation-Studio-v1.4.0.zip` to Downloads. In the **existing** `variant-studio` folder that contains `package.json`, stop the old server with Ctrl+C. Back up any source edits you want to keep. Then run these commands in PowerShell.

```powershell
Expand-Archive -LiteralPath "$env:USERPROFILE\Downloads\Nation-Studio-v1.4.0.zip" -DestinationPath .. -Force
$env:MAX_DOWNLOAD_MIB = '0'
npm.cmd run pages
```

Open [Nation Studio on GitHub Pages](https://0xshripal.github.io/nation-studio/desktop.html) or [Nation Studio](http://127.0.0.1:3000) and refresh with Ctrl+F5. Version 1.4.0 uses the same dependencies. You can keep your existing installation and valid login. If you have an old `.env` file with `MAX_DOWNLOAD_MIB=256`, change that line to `MAX_DOWNLOAD_MIB=0` for future PowerShell sessions. With no setting, the new default is 0.

### Large downloads

Nation Studio checks the free space on the cache drive before starting a transfer. A direct APK needs its size plus 64 MiB. Any archive, including one with a single APK, needs about twice the total payload size plus 64 MiB while the archive is made. For example, 1 GiB of APKs and OBBs needs about 2.06 GiB available. The server accounts for other active jobs. If the temporary drive is small, set `CACHE_DIR=D:\NationCache` in `.env` to use a writable folder on a larger drive, then restart the server.

During preparation the browser shows the bytes received by the server, the total and the percentage. Verification and packaging follow. Start the browser download within 15 minutes of the link becoming ready. An active transfer can finish after the link expires.

## 1. Start locally

Install **Node.js 22.12 or newer** with npm. The project runs on Windows, macOS and Linux. Unzip the archive and run these commands inside its `variant-studio` directory.

```sh
npm ci
npm run provider:install
npm run provider:login
npm start
```

1. `npm ci` installs the locked dependencies. The compiled Tailwind stylesheet and fonts are included.
2. `provider:install` downloads the pinned **playfetch v0.9.1** binary for the operating system and CPU of the server and verifies its SHA-256 digest against the release digest embedded in the installer. The installer supports x64 and arm64. For another host architecture, build the same tag from source and set `PLAYFETCH_BIN` to the executable path.
3. `provider:login` opens an interactive terminal flow for the server operator. Open the Google sign-in address printed by playfetch in your own browser and follow its prompts. Enter the requested sign-in material only in the local terminal. The provider stores the account as `studio` in `.state/credentials.json`. Treat this directory as a secret. The account and storefront determine what Play will deliver. Use the service for apps you are authorized to obtain and share.
4. Open **http://127.0.0.1:3000**. A download-ready instance needs network access to the Play Store, Google authentication, Android check-in and Google’s delivery servers. Metadata lookup also runs by itself with `npm ci` and `npm start`.

**Windows PowerShell for a fresh install**

Run this in the directory containing the downloaded ZIP.

```powershell
Expand-Archive .\Nation-Studio-v1.4.0.zip -DestinationPath .
Set-Location .\variant-studio
npm.cmd ci
npm.cmd run provider:install
npm.cmd run provider:login
npm.cmd start
```

Try `https://play.google.com/store/apps/details?id=com.poshantracker&hl=en_IN&pli=1`, `com.poshantracker` or `Poshan Tracker` in the search field and select the matching listing.

## 2. Device settings and output

| Control | Values and behavior |
| --- | --- |
| Device profile | Android (Pixel 9a), Tablet (Pixel Tablet) or Google Play Games (PC). Selecting a preset fills in its CPU, Android API level and default DPI. You can edit each value. |
| Architecture | `arm64-v8a`, `armeabi-v7a` or `x86_64`. The provider sends the selected ABI as the sole native platform. Apps without native libraries can deliver the same APK across architectures. |
| Android version | 10 = API 29, 11 = 30, 12 = 31, 12L = 32, 13 = 33, 14 = 34, 15 = 35. This selects the requesting device’s SDK. Google chooses a compatible app release. |
| Numeric DPI | 120, 160, 213, 240, 320, 420, 480 or 640. Play can choose the closest density bucket the publisher shipped. |
| Auto | Uses the preset’s actual default density. |
| nodpi | Uses the preset density to request a delivery and rejects plans containing a named density-specific split. Android uses `nodpi` as a resource qualifier. This filter checks delivered split names and cannot certify the resources embedded in a monolithic APK. |

Android version and CPU overrides model a target configuration. Google can reject a combination. The web catalog defaults to English in India. Setting `STORE_COUNTRY` changes the **web listing** storefront. The signed-in account determines download availability.

### Choose a download format

Pick the format before confirming the variant. The browser remembers your choice on this site if storage is available. **Auto** returns APK for a standalone app, APKS for multiple APKs and ZIP when the app includes expansion files. Unsupported formats are disabled in the interface and rejected on the server.

| Format | Standalone APK | Base and splits | Includes OBB |
| --- | --- | --- | --- |
| Auto | APK | APKS | ZIP |
| APK | Yes | No | No |
| APKS | Yes | Yes | No |
| XAPK | Yes | Yes | Yes |
| ZIP | Yes | Yes | Yes |

The APK files retain their original bytes and signatures. Nation Studio never merges or re-signs the APKs. The XAPK v2 archive has its own `manifest.json` with package, version, split and expansion metadata. Its base file uses the package name and any OBBs go under `Android/obb/<package>/`. XAPK installers differ, so use ZIP for manual extraction if your installer rejects the bundle.

| File | Contents | Installation |
| --- | --- | --- |
| `.apk` | A single base APK | Open on the device or use `adb install app.apk`. |
| `.apks` | A ZIP containing the base APK and all returned APK splits, with their original bytes | Use a split APK installer that supports loose APKs in a ZIP (e.g. SAI), or extract the archive and use `adb install-multiple` with all its APKs. |
| `.xapk` | APKs, a public install manifest and any expansion files | Use an installer that supports XAPK v2 and the included file types. |
| `.zip` | All original APKs and any OBB expansion files | Extract, install the APKs together, then copy each OBB file to the app’s expansion directory on the device if supported. |

For example, in Bash on a connected test device with USB debugging authorized:

```sh
unzip downloaded.apks -d app-files
adb install-multiple app-files/*.apk
```

For a delivery with expansion data, substitute the downloaded `.zip` above, then run these commands with the package ID of that download. For one base APK and no splits, use `adb install app-files/base.apk` first.

```sh
pkg=com.example.app
adb shell mkdir -p "/sdcard/Android/obb/$pkg"
for file in app-files/*.obb; do adb push "$file" "/sdcard/Android/obb/$pkg/"; done
```

The `.apks` output is a ZIP of the original APK files. Tools requiring a bundletool `toc.pb` need a bundletool-generated archive.

## 3. Project structure

```text
variant-studio/
  .env.example
  .gitignore
  package.json
  package-lock.json
  README.md
  tailwind.config.cjs
  public/
    index.html                HTML form, selects, results, guide
    app.js                    Search, profile selection, job polling, expiry
    app.css                   Compiled Tailwind and component styles
    favicon.ico
    fonts/
      dm-sans-400Regular.woff
      dm-sans-700Bold.woff
      OFL.txt
  styles/
    input.css                 Editable UI styles
  src/
    config.js                 Paths, supported values, validation
    store.js                  Input parsing and Axios/Cheerio Play lookup
    formats.js                Format compatibility and XAPK manifest generation
    provider.js               Variant-specific acquisition and packaging
    pair.js                   One-time pairing for a second device
    previews.js               Version previews, ticket expiry and validation
    jobs.js                   Concurrent jobs, expiry and temporary files
    server.js                 Express entry point, API and downloads
  scripts/
    install-provider.js       Install and check the pinned release
    login.js                  Interactive host-side account setup
  test/
    download.test.js          Offline provider, parser and HTTP tests
    studio.test.js            Pairing, version checks and download confirmation
    pages.test.js             Hosted UI and origin restrictions
  deploy/
    variant-studio.service    Single-process systemd deployment
    Caddyfile.example         Private HTTPS reverse proxy
```

The installer creates `bin/playfetch` (or `bin/playfetch.exe`). Login creates the private account store. Both are excluded from the source archive. Use `npm run build:css` after editing the HTML classes or `styles/input.css`. Use `npm run dev` to restart Node automatically when backend source changes.

The exact runtime dependency versions and Tailwind build version are in `package.json`. `package-lock.json` fixes transitive versions for `npm ci`. Express handles routing, Axios fetches fixed Google Play pages, Cheerio parses HTML, Helmet sets response headers, express-rate-limit bounds requests, and yazl streams the original APKs and expansion files into an archive.

## 4. How the Play integration works

1. `POST /api/lookup` parses the input. A Play details URL is reduced to a validated package ID. App names go to Google Play app search and return up to eight deduplicated choices. For a package, Axios fetches the canonical details page. Cheerio reads SoftwareApplication JSON-LD and falls back to visible elements when possible.
2. `POST /api/preview` runs a plan for the device and returns a ten-minute selection ticket. `POST /api/jobs` requires this ticket, the same app and settings, a compatible format and explicit confirmation. A second pinned plan must match the original release and file fingerprint before transfer.
3. The worker runs `playfetch` with Node’s `execFile` and an argument array. Each job uses a private check-in session shared by its plan and pull commands. The request includes the exact profile, ABI, SDK and numeric density. The plan returns package/version, file names, sizes and available Play hashes. Google’s signed delivery URLs and cookies stay inside the provider.
4. The worker checks the plan against the request, file count, free cache space and any configured size limit. It pins the version code for the pull and compares the resulting manifest with the plan. It checks on-disk sizes, every supplied SHA-1/SHA-256 digest against the computed hash, and the complete file list. For files without a published digest it can verify the byte count only. A mismatch fails the job.
5. The server exposes a route only to the completed artifact. The browser polls for status. A completed link lasts 15 minutes, supports ordinary browser downloads and range requests, and can be reused during its lifetime. Source CDN links typically expire and may require authentication cookies. Serving the finished file also makes split and OBB downloads work in a single click.

Equivalent diagnostics on Linux or macOS, using a disposable workspace and the saved operator account:

```sh
cd /path/to/variant-studio
work=$(mktemp -d)
./bin/playfetch plan com.poshantracker -profile px_9a -abi arm64-v8a -sdk 35 -dpi 480 -json -account studio -credentials "$PWD/.state/credentials.json" -session "$work/session.json"
# Use the version code returned above in place of VERSION_CODE.
./bin/playfetch pull com.poshantracker -profile px_9a -abi arm64-v8a -sdk 35 -dpi 480 -vc VERSION_CODE -mode split -out "$work/files" -account studio -credentials "$PWD/.state/credentials.json" -session "$work/session.json"
```

The worker uses an unofficial open-source Play client. Website and delivery API changes can require parser or provider updates. Review and test a new provider release before changing the pinned version and hashes. The application's web API never asks visitors for their Google accounts.

## 5. HTTP API and configuration

| Method and path | Input | Success |
| --- | --- | --- |
| `GET /healthz` | None | Process liveness |
| `GET /api/options` | None | Device defaults, supported filters and `formats` with id, label and hint |
| `POST /api/lookup` | `{"query":"Poshan Tracker"}` | `choices` array for a name, `app` object for a link or ID |
| `POST /api/preview` | `{"id":"com.poshantracker","device":"px_9a","arch":"arm64-v8a","sdk":35,"dpi":"480"}` | Release data, files, compatible formats, `ticket` and `expires` |
| `POST /api/jobs` | Same body plus `"format":"xapk"`, `"confirmed":true` and the returned `ticket` | HTTP 202 with `token` and `jobTimeoutMs` |
| `GET /api/jobs/{token}` | Token | Pending status with optional `progress` (`received` and `total` in bytes), or ready metadata with `ext`, `filename`, `obbCount`, `download` and expiration in Unix milliseconds |
| `GET /files/{token}` | Ready, unexpired token | Attachment with an accurate content length and filename |

The optional `format` field accepts `auto` (default), `apk`, `apks`, `xapk` or `zip`. Use lowercase without a leading dot. An incompatible format returns 422 with an `alternatives` array of compatible choices. Submit a new job with one of those values.

Send `Content-Type: application/json` on POST requests. Errors use `{"error":"message"}`. HTTP 400 means invalid input, 404 a missing listing, 410 an expired or unknown token, 413 an oversized delivery, 422 an unavailable profile/region, 429 rate limiting, 502 an upstream response or integrity failure, 503 a full queue or missing provider setup. HTTP 504 indicates a preparation timeout. HTTP 507 indicates insufficient temporary storage.

To customize local settings, copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell). The npm start and login scripts load it.

| Variable | Default |
| --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `3000` |
| `STORE_COUNTRY` | `IN` |
| `PLAYFETCH_ACCOUNT` | `studio` |
| `STATE_DIR` | `.state` inside the project |
| `PLAYFETCH_CREDENTIALS` | `credentials.json` inside the state directory |
| `PLAYFETCH_BIN` | The platform-specific program under `bin/` |
| `CACHE_DIR` | `variant-studio-cache` under the OS temporary directory |
| `MAX_DOWNLOAD_MIB` | `0` uses available disk space. Set a positive whole number to cap the total delivery in MiB. |
| `DOWNLOAD_TIMEOUT_MINUTES` | `120` for the full preparation job, adjustable from 1 to 1440 |
| `TRUST_LOOPBACK_PROXY` | Unset. Set to `1` for the supplied same-host Caddy deployment. |

## 6. Deploy on a VPS with HTTPS

This recipe assumes Debian or Ubuntu with a system-wide Node.js 22.12+ at `/usr/bin/node`, npm, unzip, systemd and Caddy 2.8+. Set a DNS record for your chosen hostname to the VPS, and allow inbound ports 80 and 443 for Caddy. Keep Node listening on loopback. A static-only host such as GitHub Pages cannot run this server.

**Install the application.** Run the following in a shell on the VPS from the directory containing the downloaded ZIP. Use an account that can run sudo.

```sh
unzip Nation-Studio-v1.4.0.zip
cd variant-studio
sudo useradd --system --user-group --create-home --home-dir /var/lib/variant-studio --shell /usr/sbin/nologin variantstudio
sudo install -d -m 755 /opt/variant-studio
sudo cp -a . /opt/variant-studio/
sudo chmod -R a+rX /opt/variant-studio
cd /opt/variant-studio
sudo npm ci --omit=dev --ignore-scripts
sudo npm run provider:install
sudo install -d -m 700 -o variantstudio -g variantstudio /var/lib/variant-studio /var/cache/variant-studio
```

**Configure the service account.** Create `/etc/variant-studio.env` using the following command. Complete the interactive Google login as the service user so the credentials are owned by the same account that runs the worker.

```sh
sudo tee /etc/variant-studio.env >/dev/null <<'ENV'
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
STORE_COUNTRY=IN
PLAYFETCH_ACCOUNT=studio
STATE_DIR=/var/lib/variant-studio
CACHE_DIR=/var/cache/variant-studio
TRUST_LOOPBACK_PROXY=1
MAX_DOWNLOAD_MIB=0
DOWNLOAD_TIMEOUT_MINUTES=120
ENV
sudo chmod 640 /etc/variant-studio.env
sudo -u variantstudio env STATE_DIR=/var/lib/variant-studio PLAYFETCH_ACCOUNT=studio /usr/bin/node scripts/login.js
sudo install -m 644 deploy/variant-studio.service /etc/systemd/system/variant-studio.service
sudo systemctl daemon-reload
sudo systemctl enable --now variant-studio
curl -fsS http://127.0.0.1:3000/healthz
```

**Configure Caddy.** Run `caddy hash-password` and enter a new access password at its prompt. In `deploy/Caddyfile.example`, replace `apk.example.com` with your actual hostname and `REPLACE_WITH_CADDY_HASH` with the complete resulting hash. The example protects the page, API and file routes. A VPS visitor who can access these routes can generate downloads through the operator’s account. Give access only to the intended users.

For a dedicated new VPS, install the edited file as follows. On an existing Caddy host, add only its site block to your existing configuration.

```sh
sudo install -m 644 deploy/Caddyfile.example /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
sudo journalctl -u variant-studio -n 40 --no-pager
```

Open your HTTPS hostname, sign in with the Caddy username and password, and try your Play URL. Node serves the compiled frontend and backend from the same origin. Re-run the service-account login command if Google revokes access.

**Operating limits.** Use one Node process per cache directory. The in-memory job registry allows two simultaneous workers and up to 12 live job records. By default the worker has two hours per job, with no fixed MiB limit. If updating an existing VPS, change any old `MAX_DOWNLOAD_MIB` setting in `/etc/variant-studio.env` to `0` and run `sudo systemctl restart variant-studio`. On shared hosts consider a positive size limit to manage bandwidth and storage. A dedicated cache disk or filesystem quota supplies a hard disk bound. Normal completion and expiry cleanup remove job directories. Restart invalidates issued links, and older crash leftovers are collected on startup. For multiple servers, a shared job store, worker queue and artifact storage are required.

## 7. Check the installation

```sh
npm test
npm run build:css
```

The offline tests cover link/name parsing, metadata, safe package/profile handling, standalone and split APKs, XAPK manifests, format selection and retry suggestions, expansion files, HTTP download sizes, checksums, concurrency and expiry. They include plans larger than 5 GiB for every preset, a range request on a 300 MiB sparse APK, an explicit cap and insufficient disk space. The tests use a simulated Play delivery.

For a live acceptance test, log in locally, search **Poshan Tracker**, confirm the result’s package ID, and download a variant your account can access. Confirm the displayed file size against the downloaded file. If Play declines the configuration, the page reports the failure and offers another attempt. To check publisher identity independently with the Android SDK Build Tools, run `apksigner verify --print-certs base.apk` and compare the certificate fingerprint with the publisher’s trusted reference.

## Upstream references

- [playfetch v0.9.1 source, account setup and CLI](https://github.com/Exmeaning/playfetch/tree/v0.9.1)
- [Pinned release and binary checksums](https://github.com/Exmeaning/playfetch/releases/tag/v0.9.1)
- [Android resource density qualifiers](https://developer.android.com/guide/topics/resources/providing-resources)
- [Android Debug Bridge and install-multiple](https://developer.android.com/tools/adb)
- [Caddy basic authentication](https://caddyserver.com/docs/caddyfile/directives/basic_auth)
- [Example XAPK layouts and manifest fields](https://github.com/knightfall-cs/xapk-tool/blob/main/xapktool.py)
- [Google Play app bundles and split APKs](https://developer.android.com/guide/app-bundle/app-bundle-format)

DM Sans is distributed under the SIL Open Font License included with the fonts. The provider installer retrieves playfetch from its upstream GPL-3.0-or-later release.
