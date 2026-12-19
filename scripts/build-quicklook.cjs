// Builds the Quick Look extension that previews Markdown files in Finder. Tauri runs
// this before bundling and copies the result into Scribe.app/Contents/PlugIns.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { build } = require('esbuild');

const projectDir = path.resolve(__dirname, '..');
const defaultOutput = path.join(projectDir, 'src-tauri/target/quicklook/ScribeQuickLook.appex');

function architectures() {
  const triple = process.env.TAURI_ENV_TARGET_TRIPLE || '';
  if (triple.startsWith('universal')) return ['arm64', 'x86_64'];
  if (triple.startsWith('x86_64')) return ['x86_64'];
  if (triple.startsWith('aarch64')) return ['arm64'];
  return [process.arch === 'x64' ? 'x86_64' : 'arm64'];
}

async function buildQuickLook({ output = defaultOutput, archs = architectures() } = {}) {
  const { version } = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf8'));
  const source = path.join(projectDir, 'native/QuickLook');
  const contents = path.join(output, 'Contents');
  await fs.rm(output, { recursive: true, force: true });
  await fs.mkdir(path.join(contents, 'MacOS'), { recursive: true });
  await fs.mkdir(path.join(contents, 'Resources'), { recursive: true });
  const sdk = execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim();
  const slices = [];
  for (const arch of archs) {
    const slice = path.join(output, '..', `ScribeQuickLook-${arch}`);
    execFileSync('xcrun', ['swiftc', path.join(source, 'PreviewProvider.swift'),
      '-sdk', sdk, '-target', `${arch}-apple-macos12.0`, '-O',
      '-module-name', 'ScribeQuickLook', '-application-extension', '-parse-as-library',
      '-Xlinker', '-e', '-Xlinker', '_NSExtensionMain',
      '-framework', 'Cocoa', '-framework', 'QuickLookUI', '-framework', 'JavaScriptCore',
      '-o', slice], { stdio: 'inherit' });
    slices.push(slice);
  }
  execFileSync('lipo', ['-create', ...slices, '-output', path.join(contents, 'MacOS/ScribeQuickLook')], { stdio: 'inherit' });
  for (const slice of slices) await fs.rm(slice, { force: true });
  await build({ entryPoints: [path.join(projectDir, 'src/quicklook/render.ts')],
    outfile: path.join(contents, 'Resources/preview.js'), bundle: true, minify: true,
    platform: 'browser', format: 'iife', globalName: 'ScribePreview', target: 'safari15' });
  await fs.copyFile(path.join(source, 'preview.html'), path.join(contents, 'Resources/preview.html'));
  const plist = (await fs.readFile(path.join(source, 'Info.plist'), 'utf8')).replaceAll('__VERSION__', version);
  await fs.writeFile(path.join(contents, 'Info.plist'), plist);
  // Signed on its own so it keeps its sandbox entitlements inside the app.
  execFileSync('codesign', ['--force', '--sign', '-', '--timestamp=none',
    '--entitlements', path.join(source, 'entitlements.plist'), output], { stdio: 'inherit' });
  return output;
}

module.exports = buildQuickLook;

if (require.main === module) {
  if (process.platform !== 'darwin') console.log('The Quick Look extension is built on macOS only; skipping.');
  else buildQuickLook().catch(error => { console.error(error); process.exit(1); });
}
