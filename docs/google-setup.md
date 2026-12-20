**English** · [Українська](google-setup.uk.md)

# Google sign-in: one-time setup

Only the app's author does this, once. Users see none of it: they choose
"Google Drive" and sign in to their own account.

> **Already done on 5 December 2026:** the `chytalka` project in Google Cloud, status
> "In production", the clients "Читалка — сайт", "Читалка — Android (реліз)" and
> "Читалка — Android (debug)" (for the debug key of the computer the APK was built on),
> and the `GOOGLE_CLIENT_ID` variable on GitHub. This guide is for when it has to be
> done again, or another development computer has to be added.

Google has to know the app, or it will not let the app into Drive. For that, a
project with two "clients" is created in Google Cloud: one for the website and one
for the Android app. It is free.

The app asks only for `drive.appdata` access: a separate hidden folder on the user's
Drive. It cannot see the rest of their files. Google counts this access as
non-sensitive, so a separate verification of the app by Google is usually not needed.

## 1. The project

1. Open <https://console.cloud.google.com/> and create a project, for example "Chytalka".
2. "APIs & Services" → "Library" → find **Google Drive API** → "Enable".

## 2. The app's description (consent screen)

The "Google Auth Platform" menu ("OAuth consent screen" in older versions of the console).

1. **Branding**: the name "Читалка", your email for support and for contact.
   To publish, Google also requires:
   - Application home page: `https://lomogit.github.io/reader/`
   - Application privacy policy link: `https://lomogit.github.io/reader/privacy.html`
   - Authorized domains: `lomogit.github.io`

   Do not upload a logo: with one, Google will require the app to be verified.
2. **Audience**: type **External**.
   - While the status is "Testing", only the accounts in the "Test users" list can
     sign in, and the sign-in expires every week. That is enough for trying it out.
   - For anyone to be able to sign in, press **Publish app** ("In production").
3. **Data Access** → "Add or remove scopes" → tick
   `https://www.googleapis.com/auth/drive.appdata` → "Update" → "Save".

## 3. The client for the website

"Clients" (or "Credentials" → "Create credentials" → "OAuth client ID"):

1. Type **Web application**.
2. "Authorized JavaScript origins":
   - `https://lomogit.github.io`
   - `http://localhost:5183` (for development)
3. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`).
4. On GitHub: the repository → Settings → Secrets and variables → Actions → the
   **Variables** tab → "New repository variable": name `GOOGLE_CLIENT_ID`, value
   this Client ID. The next publication of the site will have Google sign-in.
5. For development on your computer: copy `.env.example` to `.env.local` and put
   the same Client ID there.

## 4. The client for the Android app

No key is written into the app here: Google recognises it by its package name and
the fingerprint of the key the APK is signed with.

1. "Clients" → "Create client" → type **Android**.
2. Package name: `io.github.lomogit.reader`
3. SHA-1 certificate fingerprint of the release key:

   ```
   2E:AA:D4:83:86:89:83:F3:65:14:65:61:B2:DD:86:79:74:55:58:FD
   ```

4. For sign-in to work in debug builds from Android Studio as well, create one more
   Android client with the same package name and the fingerprint of this computer's
   debug key:

   ```powershell
   keytool -list -v -keystore "$env:USERPROFILE\.android\debug.keystore" -storepass android -alias androiddebugkey
   ```

   You need the `SHA1:` line.

If the app says that Google did not recognise it, the package name or the SHA-1 do
not match the ones in Google Cloud. New entries there may take a few minutes to
start working.

## 5. The APK signing key

Every version of the APK is signed with one and the same key. Otherwise Android will
not update the installed app, and Google will stop recognising it.

- Locally the key is in `android/release.jks`, the passwords in `android/keystore.properties`.
  Neither file goes into git. **Keep a copy of them somewhere safe:** a lost key
  cannot be recovered, and the app would then have to be reinstalled from scratch
  under a new key.
- For builds on GitHub the key is in the repository's secrets (Settings → Secrets and
  variables → Actions → **Secrets**):

  | Secret | Value |
  | --- | --- |
  | `ANDROID_KEYSTORE_BASE64` | the `release.jks` file, base64-encoded |
  | `ANDROID_STORE_PASSWORD` | `storePassword` from `keystore.properties` |
  | `ANDROID_KEY_ALIAS` | `keyAlias` from `keystore.properties` |
  | `ANDROID_KEY_PASSWORD` | `keyPassword` from `keystore.properties` |

  After that, every new version in `package.json` makes a GitHub release with a ready APK.
