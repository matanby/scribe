/**
 * Editing behaviour tests against the built Scribe page.
 *
 * Opens a scratch note in the built page (run `npm run build:web` first) and, for each
 * case, loads Markdown into the live editor, sends real keyboard events through the
 * browser engine, and checks the caret, the saved Markdown, the structure, that the DOM
 * matches the document, that nothing logged an error, and that saving and reopening the
 * note changes nothing.
 *
 * Cases flagged with a known bug must fail; one that passes is reported so the flag
 * gets removed. Run a subset with EDITING_ONLY=<substring of the case name>.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import type { EditCase, Key, Snapshot } from './editing/types';
import { KNOWN_BUGS } from './editing/bugs';
import { editingCases } from './editing/cases.editing';
import { markdownCases } from './editing/cases.markdown';
import { matrixCases } from './editing/cases.matrix';
import { newPage, openBrowser, serve } from './browser';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const isMac = process.platform === 'darwin';
// Command is the primary modifier on macOS; elsewhere the same shortcuts use Control.
const MODIFIERS: Record<string, string> = { M: isMac ? 'Meta' : 'Control', A: 'Alt', S: 'Shift', C: 'Control' };

/** Shortcuts macOS text fields own. A menu accelerator on one of these steals it from the editor. */
const TEXT_EDITING_SHORTCUTS = ['Cmd+Backspace', 'Cmd+Delete', 'Alt+Backspace', 'Alt+Delete', 'Cmd+Left', 'Cmd+Right', 'Cmd+Up', 'Cmd+Down', 'Alt+Left', 'Alt+Right', 'Ctrl+A', 'Ctrl+E', 'Ctrl+K', 'Ctrl+H', 'Ctrl+D'];
const MENU_BUGS: Record<string, string> = {};

/** Accelerators the app menu registers, read from its definition. */
function menuAccelerators() {
  const source = fs.readFileSync(path.resolve('src-tauri/src/menu.rs'), 'utf8');
  const names: Record<string, string> = { CmdOrCtrl: 'Cmd', CommandOrControl: 'Cmd', Command: 'Cmd', Control: 'Ctrl', Option: 'Alt' };
  return [...source.matchAll(/item\(app, "[^"]+", "([^"]+)", Some\("([^"]+)"\)/g)]
    .map(([, label, accelerator]) => ({ label, accelerator: accelerator.split('+').map(part => names[part] || part).join('+') }));
}

async function run(page: Page) {
  const js = <T = any>(code: string): Promise<T> => page.evaluate(code);
  for (let attempt = 0; attempt < 200 && !(await js('!!document.querySelector(".ProseMirror")?.editor')); attempt++) await wait(100);
  await page.addScriptTag({ content: fs.readFileSync(path.resolve('build/tests/editing.harness.js'), 'utf8') });

  const paste = (data: Record<string, string>) => page.evaluate(entries => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) transfer.setData(type, value);
    document.querySelector('.ProseMirror')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);

  const press = async (key: Key) => {
    if (typeof key === 'object') {
      if ('type' in key) {
        for (const char of key.type) {
          if (char === '\n') await page.keyboard.press('Enter');
          else await page.keyboard.type(char);
          await wait(12);
        }
      } else if ('paste' in key) await paste({ 'text/plain': key.paste });
      else if ('html' in key) await paste({ 'text/html': key.html, 'text/plain': key.text ?? key.html.replace(/<[^>]+>/g, '') });
      else if ('wait' in key) await wait(key.wait);
      await wait(60);
      return;
    }
    if (key === 'UNDO' || key === 'REDO') {
      // What the Edit menu runs.
      const command = key.toLowerCase();
      await js(`(typeof window.__scribeEditCommand === 'function' && window.__scribeEditCommand('${command}')) || document.execCommand('${command}')`);
      await wait(80);
      return;
    }
    const editKeys: Record<string, string> = { CUT: 'x', COPY: 'c', PASTE: 'v', SELECT_ALL: 'a' };
    if (editKeys[key]) {
      await page.keyboard.press(`ControlOrMeta+${editKeys[key]}`);
      await wait(80);
      return;
    }
    const parts = key.split('-');
    const code = parts.pop()!;
    const modifiers = parts.map(part => MODIFIERS[part]);
    const name = code === 'Left' || code === 'Right' || code === 'Up' || code === 'Down' ? `Arrow${code}` : code;
    await page.keyboard.press([...modifiers, name].join('+'));
    await wait(50);
  };

  const check = async (test: EditCase): Promise<string[]> => {
    const before: string = await js(`__editingHarness.setup(${JSON.stringify(test.md)})`);
    await wait(40);
    for (const key of test.keys || []) await press(key);
    await wait(80);
    const after: Snapshot = await js('__editingHarness.snapshot()');
    const problems: string[] = [];
    const compare = (label: string, actual: string, expected: string | undefined) => {
      if (expected !== undefined && actual !== expected) problems.push(`${label}\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`);
    };
    compare('Markdown with caret', after.caret, test.expect);
    compare('saved Markdown', after.markdown, test.markdown);
    compare('structure', after.tree, test.tree);
    if (test.treeFrom) compare('structure', after.tree, test.treeFrom(before));
    if (after.dom) problems.push(after.dom);
    if (after.errors.length) problems.push(`errors: ${after.errors.join(' | ')}`);
    if (!test.unstableReload || test.reloadTree) {
      const reopened: { markdown: string; tree: string } = await js('__editingHarness.reload()');
      // Markdown itself drops leading and trailing spaces and collapses runs of spaces in text.
      const settle = (markdown: string) => markdown
        .replace(/[ \t]+$/gm, '').replace(/(^|\n\n)[ \t]+(?=\S)/g, '$1')
        .replace(/(\S)[ \t]{2,}(?=\S)/g, '$1 ').replace(/(\S)\t(?=\S)/g, '$1 ').replace(/ +\]\(/g, '](');
      if (!test.unstableReload) compare('Markdown after saving and reopening', settle(reopened.markdown), settle(after.markdown));
      compare('structure after saving and reopening', reopened.tree, test.reloadTree);
    }
    return problems;
  };

  const only = process.env.EDITING_ONLY;
  const all = [...editingCases, ...markdownCases, ...matrixCases].filter(test => (!only || test.name.includes(only)) && (isMac || !test.macOnly));
  const names = new Set<string>();
  for (const test of all) { if (names.has(test.name)) throw new Error(`Duplicate case name: ${test.name}`); names.add(test.name); }

  let passed = 0;
  const failures: string[] = [], stillBuggy: Record<string, number> = {}, fixed: string[] = [];
  const record = (name: string, bug: string | undefined, problems: string[]) => {
    if (bug && !KNOWN_BUGS[bug]) problems = [`unknown bug id "${bug}"`];
    if (!bug && !problems.length) { passed++; return; }
    if (!bug) { failures.push(`FAIL ${name}\n    ${problems.join('\n    ')}`); return; }
    if (problems.length) { stillBuggy[bug] = (stillBuggy[bug] || 0) + 1; return; }
    fixed.push(`PASSES ${name} — remove its bug flag "${bug}"`);
  };

  const accelerators = menuAccelerators();
  for (const shortcut of TEXT_EDITING_SHORTCUTS) {
    const name = `menu: ${shortcut} is left to text editing`;
    if (only && !name.includes(only)) continue;
    const owner = accelerators.find(item => item.accelerator === shortcut);
    record(name, MENU_BUGS[shortcut], owner ? [`the "${owner.label}" menu item uses ${shortcut}`] : []);
  }

  for (const test of all) {
    let problems: string[];
    try { problems = await check(test); } catch (error: any) { problems = [`harness error: ${error.message}`]; }
    record(test.name, test.bug, problems);
    if (process.env.EDITING_VERBOSE) console.log(`${problems.length ? (test.bug ? 'bug ' : 'FAIL') : 'ok  '} ${test.name}${problems.length ? '\n    ' + problems.join('\n    ') : ''}`);
  }

  failures.forEach(failure => console.log(failure));
  fixed.forEach(line => console.log(line));
  const known = Object.entries(stillBuggy);
  if (known.length) {
    console.log('\nKnown bugs still present:');
    known.forEach(([bug, count]) => console.log(`  ${bug} (${count} case${count === 1 ? '' : 's'}): ${KNOWN_BUGS[bug]}`));
  }
  const buggy = known.reduce((sum, [, count]) => sum + count, 0);
  console.log(`\n${passed} editing checks passed, ${buggy} known-bug checks still failing, ${failures.length + fixed.length} unexpected`);
  return failures.length + fixed.length ? 1 : 0;
}

async function main() {
  const server = await serve('dist');
  const browser = await openBrowser();
  try {
    const page = await newPage(browser, 980, 820);
    // Plain script text: the test runner's compiler would add helpers the page lacks.
    await page.addInitScript({ content: fs.readFileSync(path.resolve('tests/editing/native-standin.js'), 'utf8') });
    await page.goto(`${server.url}/index.html?document=1`);
    process.exitCode = await run(page);
  } finally {
    await browser.close();
    server.close();
  }
}

setTimeout(() => { console.error('Editing tests timed out'); process.exit(1); }, 15 * 60 * 1000).unref();
main().catch(error => { console.error(error); process.exitCode = 1; });
