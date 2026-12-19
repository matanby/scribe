# Repository guidance

## Communication

- Do not include low-level implementation details in responses—avoid listing which files, functions, symbols, or code paths were changed. Describe changes in plain, user-facing terms instead.

## Product and architecture

- Keep notes as interoperable Markdown files. Do not introduce a proprietary note store.
- Hebrew and English text direction is a core behavior. Preserve mixed right-to-left and left-to-right text, list markers, and checklist alignment.
- Scribe is a Tauri app. Keep filesystem access in the Rust side (`src-tauri`); the page reaches it only through `window.scribeAPI` (`src/platform/scribeAPI.ts`), and every path it sends is checked against that window's notes folder. Preserve that boundary.
- Settings live in `~/Library/Application Support/Scribe`, the same folder earlier (Electron) versions used; keep reading its files so upgrades carry everything over.
- Keep attachment links relative to the notes folder and store attachments under its `assets` directory.
- `package.json` and the source code are authoritative. Do not rely on the removed, outdated product specification.

## Build and checks

- `npm run dev` runs the app from source; `npm run build` builds Scribe.app for this Mac.
- `npm test` runs the Rust notes-folder tests, then the bidirectional text, link, direction, UI, and editing checks. Page checks run in Playwright (Chromium by default; `SCRIBE_TEST_BROWSER=webkit` for the app's engine).
- `npm run test:editing` drives the built page's editor with keyboard events (run `npm run build:web` first). Cases live in `tests/editing/`; set `EDITING_ONLY=<name substring>` to run a subset and `EDITING_VERBOSE=1` to list every case. Record a bug before fixing it with a `bug` flag and an entry in `tests/editing/bugs.ts`.
- `npm run dist` packages the universal macOS DMG into `src-tauri/target/universal-apple-darwin/release/bundle/dmg`; run it on macOS.

## Releases

- Keep the versions in `package.json`, `src-tauri/Cargo.toml` and `Casks/scribe.rb` aligned (the app reads its version from `package.json`).
- Add release notes at `release-notes/v<version>.md`; the release workflow uses that file as the GitHub release description.
- Push a matching `v<version>` tag to trigger `.github/workflows/release.yml` and publish the DMGs.
