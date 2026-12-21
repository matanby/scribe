cask "scribe" do
  version "1.1.2"
  sha256 :no_check

  url "https://github.com/matanby/scribe/releases/download/v#{version}/Scribe_#{version}_universal.dmg"
  name "Scribe"
  desc "WYSIWYG Markdown notes app with Hebrew and English RTL"
  homepage "https://github.com/matanby/scribe"

  depends_on macos: ">= :big_sur"

  app "Scribe.app"

  zap trash: [
    "~/Library/Application Support/Scribe",
    "~/Library/Caches/com.scribe.notes",
    "~/Library/Preferences/com.scribe.notes.plist",
    "~/Library/WebKit/com.scribe.notes",
  ]

  caveats <<~EOS
    Scribe is ad-hoc signed (no Apple Developer Program / notarization).
    Install with --no-quarantine so Gatekeeper does not block the first launch:

      brew install --cask --no-quarantine matanby/scribe/scribe

    If macOS still refuses to open it: System Settings → Privacy & Security → Open Anyway,
    or: xattr -cr /Applications/Scribe.app
  EOS
end
