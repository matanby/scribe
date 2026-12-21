/**
 * Random editing ("fuzz") tests against the built Scribe page (run `npm run build:web` first).
 *
 * Each run loads one of a few starting notes, then sends a seeded random mix of real
 * keystrokes, typing in English and Hebrew, pastes, undo/redo and mouse clicks, drags
 * and double-clicks. After every action it checks that nothing threw, that the page
 * shows what the document holds and that the note still saves. At the end of a run it
 * checks that saving and reopening changes nothing, twice over.
 *
 * A failing run is shrunk to the fewest actions that still fail, so each problem comes
 * with a short recipe to reproduce it. Problems are grouped by kind.
 *
 * FUZZ_RUNS (default 60), FUZZ_STEPS (default 30) and FUZZ_SEED (default 1) control the
 * size and the random sequence; the same seed always replays the same actions.
 * FUZZ_STRICT=1 makes any problem fail the run (otherwise it only reports).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { newPage, openBrowser, serve } from './browser';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const isMac = process.platform === 'darwin';
const MOD = isMac ? 'Meta' : 'Control';
const RUNS = Number(process.env.FUZZ_RUNS || 60);
const STEPS = Number(process.env.FUZZ_STEPS || 30);
const SEED = Number(process.env.FUZZ_SEED || 1);

const NOTES = [
  '# Title\n\nSome text here‸ and more\n\n- one\n- two\n\n- [ ] task a\n- [x] task b\n\n> quote\n',
  'שלום עולם‸ טקסט בעברית\n\n- [ ] משימה ראשונה\n- [ ] עוד משימה\n\n1. first\n2. second\n',
  '- [ ] a‸\n  - [ ] nested\n- [x] b\n\nPlain **bold** and `code` and [link](https://example.com)\n',
  '## Head\n\n```js\nconst x = 1;‸\n```\n\nafter the code\n',
  '| a | b |\n| --- | --- |\n| 1 | 2‸ |\n\nText under the table\n',
  'Mixed English ו־עברית in one‸ line\n\n> [!note]\n> A callout\n\n### Small heading\n',
];

type Action =
  | { key: string }
  | { type: string }
  | { paste: string }
  | { edit: 'undo' | 'redo' }
  | { click: [number, number]; count: 1 | 2 | 3 }
  | { drag: [number, number, number, number] };

const KEYS = ['Enter', 'Enter', 'Backspace', 'Backspace', 'Backspace', 'Delete', 'Tab', 'Shift+Tab',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Shift+ArrowLeft', 'Shift+ArrowRight',
  'Shift+ArrowUp', 'Shift+ArrowDown', 'Shift+Enter', 'Alt+Backspace', 'Alt+Delete', `${MOD}+b`, `${MOD}+i`, `${MOD}+a`];
const TEXT = ['x', 'hello ', 'שלום ', 'עברית', '- ', '[ ] ', '# ', '> ', '1. ', '**', '`', ' ', '```', 'http://a.b '];
const PASTES = ['pasted', 'two\nlines', 'שורה מודבקת', '- [ ] pasted task\n- [ ] another'];

function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 4294967296; };
}

function makeActions(next: () => number): Action[] {
  const pick = <T,>(items: T[]) => items[Math.floor(next() * items.length)];
  return Array.from({ length: STEPS }, (): Action => {
    const roll = next();
    // Mouse positions are fractions of the note's box, turned into pixels when played.
    if (roll < 0.06) return { click: [next(), next()], count: pick([1, 1, 2, 3] as const) };
    if (roll < 0.09) return { drag: [next(), next(), next(), next()] };
    if (roll < 0.13) return { edit: pick(['undo', 'undo', 'redo'] as const) };
    if (roll < 0.16) return { paste: pick(PASTES) };
    if (roll < 0.45) return { type: pick(TEXT) };
    return { key: pick(KEYS) };
  });
}

const describe = (action: Action) =>
  'key' in action ? action.key : 'type' in action ? `type ${JSON.stringify(action.type)}` : 'paste' in action ? `paste ${JSON.stringify(action.paste)}`
    : 'edit' in action ? action.edit : 'click' in action ? `${['', 'click', 'double-click', 'triple-click'][action.count]} at ${action.click.map(n => n.toFixed(2)).join(',')}`
      : `drag ${action.drag.map(n => n.toFixed(2)).join(',')}`;

async function play(page: Page, note: string, actions: Action[]): Promise<string> {
  try {
    return await playActions(page, note, actions);
  } catch (error: any) {
    // The page navigated in the middle of an action.
    if (!/context was destroyed|navigat|Target closed|detached/i.test(String(error?.message))) throw error;
    await page.waitForLoadState().catch(() => {});
    return `the page left the note (now at ${page.url()})`;
  }
}

async function playActions(page: Page, note: string, actions: Action[]): Promise<string> {
  await ready(page);
  const js = <T = any>(code: string): Promise<T> => page.evaluate(code);
  await page.evaluate(md => (window as any).__editingHarness.setup(md), note);
  const box = await js<{ x: number; y: number; w: number; h: number }>(`(() => { const r = document.querySelector('.ProseMirror').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: Math.min(r.height, innerHeight - r.top - 10) }; })()`);
  const at = (fx: number, fy: number) => [box.x + fx * box.w, box.y + fy * box.h] as const;
  for (const action of actions) {
    if ('key' in action) await page.keyboard.press(action.key);
    else if ('type' in action) await page.keyboard.type(action.type);
    else if ('paste' in action) await page.evaluate(text => {
      const transfer = new DataTransfer();
      transfer.setData('text/plain', text);
      document.querySelector('.ProseMirror')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, action.paste);
    else if ('edit' in action) await js(`(typeof window.__scribeEditCommand === 'function' && window.__scribeEditCommand('${action.edit}')) || document.execCommand('${action.edit}')`);
    else if ('click' in action) { const [x, y] = at(...action.click); await page.mouse.click(x, y, { clickCount: action.count }); }
    else { const [x1, y1] = at(action.drag[0], action.drag[1]); const [x2, y2] = at(action.drag[2], action.drag[3]); await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move(x2, y2, { steps: 4 }); await page.mouse.up(); }
    await wait(10);
    if (!(await js<boolean>(`typeof __editingHarness === 'object' && location.search.includes('document=1')`))) return `the page left the note (now at ${page.url()})`;
    const snapshot: any = await js('__editingHarness.snapshot()');
    if (snapshot.errors.length) return `throws: ${snapshot.errors[0]}`;
    if (snapshot.dom) return `page differs from the document: ${snapshot.dom}`;
    if (snapshot.markdown.startsWith('serialize failed')) return `cannot save: ${snapshot.markdown}`;
  }
  const saved: string = (await js<any>('__editingHarness.snapshot()')).markdown;
  const first: string = (await js<any>('__editingHarness.reload()')).markdown;
  // Spaces at the start or end of a line mean nothing in Markdown, so losing them is not a finding.
  const edges = (text: string) => text.replace(/[ \t\u00a0]+(?=\n|$)/g, '').replace(/(^|\n)((?:>[ \t]?)*)[ \t\u00a0]+/g, '$1$2').replace(/>[ \t]+(?=\n|$)/g, '>').replace(/(^|\n)((?:>[ \t]?)*(?:[-*+]|\d+[.)]|#{1,6}))[ \t\u00a0]+/g, '$1$2 ').trim();
  const sameNote = first.trim() === saved.trim() || edges(first) === edges(saved);
  const spaces = (text: string) => text.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  if (!sameNote && spaces(first) === spaces(saved)) return `reopening changes spaces in the note: ${JSON.stringify(saved)} → ${JSON.stringify(first)}`;
  const lines = (text: string) => text.replace(/\n{2,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
  if (!sameNote && lines(first) === lines(saved)) return `reopening drops empty lines: ${JSON.stringify(saved)} → ${JSON.stringify(first)}`;
  if (!sameNote) return `reopening changes the note: ${JSON.stringify(saved)} → ${JSON.stringify(first)}`;
  const second: string = (await js<any>('__editingHarness.reload()')).markdown;
  if (second !== first) return `reopening twice changes the note: ${JSON.stringify(first)} → ${JSON.stringify(second)}`;
  return '';
}

/** What kind of problem this is, without the details that differ from run to run. */
const kind = (problem: string) => problem.replace(/:.*?(\w+Error: [^(\n]{0,60}).*/s, ': $1').replace(/: ".*/s, '').replace(/\d+/g, 'N').slice(0, 110);

/** Drops actions while the same kind of problem still happens. */
async function shrink(page: Page, note: string, actions: Action[], problem: string) {
  let current = actions;
  for (let size = Math.ceil(current.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let start = 0; start < current.length;) {
      const candidate = [...current.slice(0, start), ...current.slice(start + size)];
      const result = candidate.length ? await play(page, note, candidate) : '';
      if (result && kind(result) === kind(problem)) { current = candidate; problem = result; }
      else start += size;
    }
  }
  return { actions: current, problem };
}

let pageUrl = '';
/** Opens the note page fresh, with the harness, when an action took the page elsewhere. */
async function ready(page: Page) {
  if (await page.evaluate(`typeof __editingHarness === 'object' && location.search.includes('document=1')`).catch(() => false)) return;
  await page.goto(pageUrl);
  for (let attempt = 0; attempt < 200 && !(await page.evaluate('!!document.querySelector(".ProseMirror")?.editor')); attempt++) await wait(100);
  await page.addScriptTag({ content: fs.readFileSync(path.resolve('build/tests/editing.harness.js'), 'utf8') });
}

async function run(page: Page) {
  pageUrl = page.url();
  await ready(page);
  const found = new Map<string, { problem: string; note: string; actions: Action[]; seed: number; count: number }>();
  for (let index = 0; index < RUNS; index++) {
    const seed = SEED * 100003 + index;
    const next = random(seed);
    const note = NOTES[Math.floor(next() * NOTES.length)];
    const actions = makeActions(next);
    const problem = await play(page, note, actions);
    if (!problem) continue;
    const existing = found.get(kind(problem));
    if (existing) { existing.count++; continue; }
    const small = await shrink(page, note, actions, problem);
    found.set(kind(problem), { ...small, note, seed, count: 1 });
  }
  console.log(`${RUNS} random runs of ${STEPS} actions (seed ${SEED}): ${found.size} kind(s) of problem\n`);
  for (const { problem, note, actions, seed, count } of found.values()) {
    console.log(`PROBLEM (${count} run${count > 1 ? 's' : ''}, first at run seed ${seed}): ${problem.slice(0, 300)}`);
    console.log(`  note:    ${JSON.stringify(note)}`);
    console.log(`  actions: ${actions.map(describe).join(' · ')}\n`);
  }
  return found.size && process.env.FUZZ_STRICT === '1' ? 1 : 0;
}

async function main() {
  const server = await serve('dist');
  const browser = await openBrowser();
  try {
    const page = await newPage(browser, 980, 820);
    page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await page.addInitScript({ content: fs.readFileSync(path.resolve('tests/editing/native-standin.js'), 'utf8') });
    await page.goto(`${server.url}/index.html?document=1`);
    process.exitCode = await run(page);
  } finally {
    await browser.close();
    server.close();
  }
}

setTimeout(() => { console.error('Fuzz tests timed out'); process.exit(1); }, 40 * 60 * 1000).unref();
main().catch(error => { console.error(error); process.exitCode = 1; });
