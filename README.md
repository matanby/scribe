# Scribe

A visual Markdown editor for macOS, with support for Hebrew and English. Notes are saved as `.md` files in a folder you choose.

[Download for macOS](https://github.com/matanby/scribe/releases/latest)

![Scribe editing an English kitchen renovation note, with a diagonal split showing light mode on the left and dark mode on the right](docs/images/scribe-banner.png)

Full screenshots: [Light](docs/images/scribe-main.png) · [Dark](docs/images/scribe-dark.png)

- Format text, checklists, tables, code, and images in the editor.
- Write in Hebrew and English in the same note. Paragraphs, lists, and checkboxes follow each block’s writing direction.
- Open existing Markdown files, search your notes, and capture a note from another app with Quick Capture.
- Save automatically and restore earlier versions from local history.

## Installation

Scribe runs on macOS Big Sur (11) or later.

### Homebrew

With [Homebrew](https://brew.sh) installed, run:

```sh
brew tap matanby/scribe https://github.com/matanby/scribe.git
brew install --cask --no-quarantine matanby/scribe/scribe
```

The download runs natively on Apple silicon and Intel Macs. Scribe is not notarized by Apple; `--no-quarantine` avoids Gatekeeper blocking the first launch. Open Scribe from Applications after installation.

To update an existing Homebrew installation:

```sh
brew update
brew upgrade --cask --no-quarantine matanby/scribe/scribe
```

### Manual download

Get `Scribe_<version>_universal.dmg` from the [latest release](https://github.com/matanby/scribe/releases/latest). It runs natively on both Apple silicon and Intel Macs.

Open the DMG, drag Scribe to Applications, then eject the DMG. The current release is not notarized by Apple, so macOS may ask you to confirm the first launch. Control-click Scribe, choose **Open**, then confirm. If needed, use **System Settings → Privacy & Security → Open Anyway**.

## Your notes, your folder

Choose **Open Notes Folder…** to pick where your notes live. A folder managed by Google Drive or another sync service works too; that service handles syncing. Attachments sit in an assets folder beside your notes. Version History is stored locally on this Mac.

## Finder previews

Packaged builds include a Quick Look extension for macOS Monterey (12) or later. Install Scribe in Applications and open it once, then select a `.md` or `.markdown` file in Finder and press **Space** to preview it. Scribe does not need to be running.

If macOS does not show the preview, enable **Scribe** under **System Settings → General → Login Items & Extensions → Quick Look**. Other Markdown preview extensions may need to be disabled. On older macOS versions, look under **Extensions → Quick Look**.

Previews support headings, lists, checklists, tables, code, highlights, and mixed Hebrew/English text. They are read-only. External images and sibling attachments are represented by their labels; Quick Look only grants the extension access to the selected document. Files larger than 2 MB cannot be previewed.

## A few shortcuts

- **⌘N** — New note
- **⌘F** — Find in the current note
- **⌘⇧F** — Find and replace
- **⌃⌥⌘N** — Quick Capture (default; change it in Settings)

See **Help → Keyboard Shortcuts** in the app for the full list. For details on editing, attachments, tables, and version history, see the [feature reference](docs/reference.md).

## Build from source

Scribe is a [Tauri](https://tauri.app) app: the editor is a React page shown in the system's WebKit view, and a small Rust program handles windows, menus and the notes folder. On a Mac you need Node.js 22 or later, Rust, and Xcode Command Line Tools (for the Quick Look extension):

    npm ci
    npm run dev      # run from source, reloading the page on changes
    npm run build    # Scribe.app for this Mac, in src-tauri/target/release/bundle/macos
    npm run dist     # the universal DMG, as released

`npm run dist` builds for both Apple silicon and Intel, so it needs both Rust targets (`rustup target add aarch64-apple-darwin x86_64-apple-darwin`). GitHub Actions builds it when a version tag is pushed.

Run `npm test` for the app checks: the Rust tests for the notes folder, then the page and editing checks in a browser engine through Playwright (set `SCRIBE_TEST_BROWSER=webkit` to use WebKit, as the app does). Run `npm run test:quicklook` for the native preview checks. Quick Look is bundled by `npm run build` and `npm run dist`, not by `npm run dev`.

Use `npm run test:quicklook -- --benchmark` to measure first-request and subsequent Markdown generation times. These timings exclude Finder's extension launch and display time.

## License

Scribe is available under the [MIT License](https://github.com/matanby/scribe/blob/main/LICENSE).
