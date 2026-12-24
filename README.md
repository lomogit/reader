**English** · [Українська](README.uk.md)

# Chytalka

An e-book reader for the browser, the desktop and Android. Your books stay on your
device, and the place where you stopped moves between your computer and your phone.
*Chytalka* (Читалка) is Ukrainian for “reader”.

**Open it:** <https://lomogit.github.io/reader/>
**Android app:** the `chytalka-<version>.apk` file in [releases](https://github.com/lomogit/reader/releases). On the phone it is called **Reader**.

## Features

- **Formats:** EPUB, FB2 (also zipped: FBZ, FB2.ZIP), MOBI, AZW and AZW3, CBZ (comics), TXT (any encoding; chapters are found by their names) and DOCX (Word: headings, footnotes, pictures).
- **A library** with covers, authors, format, size and how much you have read.
  Sort by date added, title, author (by surname), size or format. Books you are reading
  go to the top under “Reading now”, the rest into folders of your own. Folders and
  “Reading now” sync between devices along with the books.
- **Pages or scrolling.** Page numbers count the whole book.
- **Contents** and a position slider.
- **Text settings:**
  - the book’s own font, serif, sans serif, or a font file of your own (TTF, OTF, WOFF, WOFF2);
  - font size and line spacing;
  - alignment, indented or spaced paragraphs, hyphenation;
  - side, top and bottom margins, one or two pages side by side.
- **On Android:** swipe up or down to change the screen’s brightness (when scrolling,
  along the left edge), and while you read the screen stays on for 3 minutes after
  your last touch.
- **Themes:** same as system, light, sepia, green, dark, black, and custom background and text colours.
- **Reading aloud** with the device’s voices: the sentence being read is highlighted,
  pages and chapters turn by themselves. Choose the voice, speed, pitch and pauses
  between paragraphs; dialogue is said in a slightly different tone. The screen stays
  on while it reads. On Android it uses the phone’s speech engine (usually Google’s);
  on the website, the browser’s voices.
- **Notes** open in a box over the text instead of sending you to the end of the book.
  They are found even in books converted from PDF, where note links point to the
  wrong place.
- **Books converted from PDF:** paragraphs broken at the PDF’s page and line breaks
  are shown whole again.
- **Sync** of books and reading positions:
  - through **Google Drive**, in a hidden app folder; the reader cannot see your other files;
  - through **a folder on your computer** kept in step by something else, such as
    Dropbox, OneDrive or Syncthing. Works in Chrome and Edge on the desktop.
- **Works offline.** The site can be installed as an app (PWA).
- **25 interface languages**, including Ukrainian and English.

## Privacy

Your books never go to a server of ours. Books, settings and reading positions are
stored in the browser or the app itself. The website may use a small server of its own
only to stay signed in to Google; it sees no books and stores nothing. Sync writes only to the storage you choose. No ads, no analytics.
When reading aloud, online voices (☁ on Android, “Online”/“Natural” in browsers) receive the
sentence being read; offline voices send nothing. See the [privacy policy](https://lomogit.github.io/reader/privacy.html).

## Development

You need Node.js 24 and pnpm.

```sh
pnpm install
pnpm dev        # http://localhost:5183
pnpm test       # tests
pnpm build      # builds the site into dist/
```

### Android

The Android app is the same site inside [Capacitor](https://capacitorjs.com/).
Building it needs JDK 21 and the Android SDK.

```sh
pnpm android    # builds the site and copies it into android/
cd android
./gradlew assembleDebug
```

The APK is `android/app/build/outputs/apk/debug/app-debug.apk`. Signing release
builds is described in [docs/google-setup.md](docs/google-setup.md).

### Google sign-in

Google Drive sync needs a Client ID from Google Cloud. For development, copy
`.env.example` to `.env.local` and put it there. How to create the Google Cloud
project and its clients for the site and for Android is described in
[docs/google-setup.md](docs/google-setup.md), along with the small sign-in server that
saves the website from asking to sign in every hour.

### Publishing

Every push to `main`:

- runs the tests, builds the site and publishes it on GitHub Pages;
- when the version in `package.json` goes up, builds a signed APK and creates a GitHub release.

## Layout

| Folder | What is there |
| --- | --- |
| `src/core` | the book library, settings, notes, pages, positions |
| `src/ui` | the screens: library, reader, settings, sync |
| `src/sync` | sync through Google Drive and a folder |
| `src/i18n` | interface translations |
| `server` | the website’s Google sign-in server (Cloudflare Worker) |
| `android` | the Android project (Capacitor) |
| `docs` | instructions for the app’s author |

Books are rendered by [foliate-js](https://github.com/johnfactotum/foliate-js).
