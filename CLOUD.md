# Nation Studio on Render

[Deploy to Render](https://render.com/deploy?repo=https://github.com/0xshripal/nation-studio) · [Google Auth Platform](https://console.cloud.google.com/auth/clients) · [Render dashboard](https://dashboard.render.com/)

## Start the web service

1. Sign in to Render and open the deploy link. Select your own workspace. Check that the Blueprint creates **one Free web service** in Singapore. It needs no database, persistent disk or background worker. Review the workspace's bandwidth and spending settings before enabling any transfers.
2. Apply the Blueprint. It installs Node dependencies and the checksum-verified Linux provider, then starts Express with `npm run cloud`. If creating a web service manually, use the same commands and environment settings as [render.yaml](render.yaml), including a randomly generated `STUDIO_ADMIN_KEY`. Never put the key in Git.
3. Open the actual HTTPS service URL assigned by Render. Use that origin for the entire app. The GitHub Pages build remains a separate desktop companion. Cloud sessions never go through Pages. Check `/healthz` for the web process and `/admin` for setup status. Public APK sources work without private catalog entries. Only the private Play provider requires an authorized package entry and server credentials.
4. At `/admin`, sign in using the generated **Studio admin key** from the service environment. Only use it on your own HTTPS service. It is independent of any Google account. Generate individual **Public code** or **Team code** invitations. Send each one privately. Codes expire in 10 minutes and work once. Only a code digest is held after issuance. Use **Reset member access** to clear unredeemed codes and end current non-admin sessions. Rotate an exposed key in Render and restart the service.
5. Use **Manual Deploy** to publish later versions. Automatic code deploys are off in this Blueprint. Keep one instance. Server-side state is in memory and file storage is temporary.

## Enable Google sign-in

1. In Google Auth Platform select the project you control. Configure branding, audience, support contact and test users as required by Google. Create an OAuth **Web application** client. Add the precise HTTPS service origin (scheme and hostname, no path or trailing slash) to **Authorized JavaScript origins**.
2. Save the public client ID as `GOOGLE_CLIENT_ID` in the Render service environment and redeploy. There is no client secret in this sign-in flow. Use **Continue with Google** on the service. Without a configured ID this option is marked unavailable.
3. A new verified user initially gets public access. For ongoing team access, have members check **My Studio ID** after Google sign-in. Verify each person's identity privately before adding their numeric Google subject ID to `STUDIO_TEAM_SUBS` or `STUDIO_ADMIN_SUBS`. These settings take comma-separated subject IDs, not emails. Sign in again after redeployment.
4. Google handles sign-in on a dedicated page. The server verifies the Google signature, audience, issuer, expiry, verified email and one-time challenge. Only the subject ID, role, method, expiry and a random session identifier are needed. The Google ID token is discarded. A Secure, HttpOnly, SameSite cookie carries an opaque session ID. Public and team sessions last up to two hours, admin sessions up to one hour. Logout, redeploys, spin-down or restarts can end them earlier.

Google identity verifies the visitor. It cannot take over the visitor's Play Store login or obtain general APK download rights. Nation does not ask for Google login cookies or arbitrary OAuth tokens. Keep credentials out of messages, repositories, logs and browser storage.

## Public APK sources

The regional [Garena support page](https://support-freefireind.garena.com/ind/articles/free_fire_india_faq) links to the [official Free Fire India download](https://ffdownload.freefireindiamobile.com/?lang=en). Garena may require an Indian IP address. Studio links to the published APK on Garena’s CDN. Its publisher build is separate from Google Play delivery. The UI identifies its source, metadata freshness, supported CPU architectures and size. A change in the object metadata invalidates the stored version. If the source cannot be reached, the date of the previous check is shown.

Other packages can match [F-Droid releases](https://f-droid.org/). Studio accepts only HTTPS F-Droid APK links for the exact package and version code, checks Android and CPU requirements, and excludes beta entries. These can use different signing keys from Play. Neither source requires or receives a user's Google session. APKs are fetched by the browser after confirmation and a separate click. File conversion is available only for supported private deliveries.

### Updating public metadata

The compact catalog in `data/fdroid.json.gz` contains release codes, versions, sizes, minimum Android SDKs and CPU names drawn from [F-Droid's index](https://f-droid.org/repo/entry.json). It contains no APKs. Refresh it with `node scripts/refresh-index.js` on a development computer, run the tests and deploy the updated file. The script checks the full index against the size and SHA-256 provided by F-Droid and discards beta channels and packages marked with known vulnerabilities. The UI shows the snapshot date. The Refresh button checks F-Droid for newer versions of the selected package. An F-Droid catalog entry does not imply that Google Play has the same package.

## Enable authorized private Play releases

Only enable apps for which you have permission to distribute files and use the download service. Check the provider terms before deployment. The bundled provider is unofficial. It uses a private Play interface and may put the provider account at risk. Leave the catalogs empty if you cannot authorize a release. A store listing remains accessible without a provider.

| Access | Allowed package setting | Render secret file | Optional provider account label |
| --- | --- | --- | --- |
| Public | `PUBLIC_PACKAGES` | `nation-public.json` | `PUBLIC_PROVIDER_ACCOUNT` |
| Team and admin | `TEAM_PACKAGES` | `nation-team.json` | `TEAM_PROVIDER_ACCOUNT` |

In Render **Environment → Secret Files**, configure only the server-side provider files you already manage for the intended audiences. Use separate authorized provider identities. Both account labels default to `studio`. The files are read under `/etc/secrets/`. Use a comma-separated list of exact authorized package IDs per audience. No wildcard grants access. An empty list disables transfers for that audience. A public session never falls back to the team account. The admin page reports file presence and catalog counts without disclosing credentials. A live preview verifies actual account access.

For the private provider, check a permitted package with each role, confirm a variant and start one small test download. Use a second browser session to confirm that the first session's download link is inaccessible. Download links last up to 15 minutes and also require the original active session. Resetting access prevents future requests. It cannot retract files already sent.

## Operating limits

Render Free can spin down after 15 idle minutes. Sessions, unused codes, previews and files disappear on restart or spin-down. Large transfers use bandwidth and disk space. Overage billing or suspension can apply depending on account settings. Review bandwidth usage and workspace spending limits. An unusually high volume of outgoing traffic can lead to suspension. Avoid relying on a free instance for bulk APK distribution.

To use a custom domain set `STUDIO_ORIGIN` to that single HTTPS origin, update Google and use that domain consistently. Outside Render, cloud mode requires a trusted HTTPS proxy, one proxy hop, a private backend port, `STUDIO_ORIGIN` and a strong server-generated admin key. Never expose the desktop server on a public address.

## Checks

Run `npm ci` and `npm test`. The tests use simulated provider files and Google verification. They do not require Google credentials, issue real third-party downloads or provision Render resources.

[Google sign-in setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) · [Google ID token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) · [Render Free limits](https://render.com/docs/free) · [Render environment and secrets](https://render.com/docs/configure-environment-variables)
