/**
 * Mouse behaviour tests against the built Scribe page (run `npm run build:web` first).
 *
 * Drives the live editor with real pointer events: double-clicking at the end of a
 * line, dragging a selection out over checklist controls, and dragging checklist items
 * to every position, including between checklists that an edit left side by side.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { newPage, openBrowser, serve } from './browser';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const failures: string[] = [];
let passed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failures.push(name); console.log(`  FAIL ${name}${detail ? `\n       ${detail}` : ''}`); }
}

// Plain strings, not functions: the test runner's compiler adds helpers the page lacks.
const SELECTED = `(() => { const e = document.querySelector('.ProseMirror').editor; const { from, to } = e.state.selection; return e.state.doc.textBetween(from, to, '|'); })()`;
const TASKS = `Array.from(document.querySelectorAll('li[data-type="taskItem"]')).map(li => li.textContent.trim()).join('|')`;
const LINES = `Array.from(document.querySelectorAll('.ProseMirror > p, .ProseMirror li p, .ProseMirror h1')).filter(el => el.textContent.trim()).map(el => {
  const range = document.createRange(); range.selectNodeContents(el);
  const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0);
  const item = el.closest('li[data-type="taskItem"]');
  const controls = item ? Array.from(item.querySelectorAll(':scope > label, :scope > .task-drag-handle')).map(node => node.getBoundingClientRect()) : [];
  return { text: el.textContent.trim(), rtl: getComputedStyle(el).direction === 'rtl', y: (rects[0].top + rects[0].bottom) / 2,
    left: Math.min(...rects.map(rect => rect.left)), right: Math.max(...rects.map(rect => rect.right)),
    task: controls.length > 0, controlLeft: Math.min(...controls.map(rect => rect.left)), controlRight: Math.max(...controls.map(rect => rect.right)) };
})`;

interface Line { text: string; rtl: boolean; task: boolean; y: number; left: number; right: number; controlLeft: number; controlRight: number }

async function run(page: Page) {
  const js = <T = any>(code: string): Promise<T> => page.evaluate(code);
  for (let attempt = 0; attempt < 200 && !(await js('!!document.querySelector(".ProseMirror")?.editor')); attempt++) await wait(100);
  await page.addScriptTag({ content: fs.readFileSync(path.resolve('build/tests/editing.harness.js'), 'utf8') });
  const setup = async (markdown: string) => { await page.evaluate(md => (window as any).__editingHarness.setup(md), markdown); await js('getSelection().removeAllRanges()'); await wait(80); };
  const lines = () => js<Line[]>(LINES);

  const text = '# Heading at the top\n\nFirst paragraph with several words\n\nשורה בעברית עם כמה מילים\n\n- bullet item words here\n\n- [ ] task item words here\n- [ ] משימה בעברית עם מילים\n\nLast line\n';
  await setup(text);
  const count = (await lines()).length;

  console.log('Double-click at the end of a line selects the last word');
  for (let index = 0; index < count; index++) {
    for (const [where, inset] of [['on the last letter', 3], ['after the line', -20]] as const) {
      await setup(text);
      const line = (await lines())[index];
      const x = line.rtl ? line.left + inset : line.right - inset;
      await page.mouse.dblclick(x, line.y);
      await wait(80);
      const expected = line.text.split(/\s+/).pop()!;
      const selected = await js<string>(SELECTED);
      check(`"${line.text}" ${where}`, selected === expected, `selected ${JSON.stringify(selected)}`);
    }
  }

  console.log('A quick drag across a whole line, past its start, selects all of it');
  for (let index = 0; index < count; index++) {
    await setup(text);
    const line = (await lines())[index];
    // From just inside the end of the line to beyond its start: over a checklist item's
    // checkbox and drag handle, and on into the margin.
    const start = line.rtl ? line.left + 1 : line.right - 1;
    const end = line.task ? (line.rtl ? Math.max(line.right, line.controlRight) + 20 : Math.min(line.left, line.controlLeft) - 20) : (line.rtl ? line.right + 20 : line.left - 20);
    await page.mouse.move(start, line.y);
    await page.mouse.down();
    await page.mouse.move((start + end) / 2, line.y);
    const selectable = await js<boolean>(`Array.from(document.querySelectorAll('.task-drag-handle, li[data-type="taskItem"] > label')).every(node => getComputedStyle(node).userSelect !== 'none' && getComputedStyle(node).webkitUserSelect !== 'none')`);
    await page.mouse.move(end, line.y);
    await page.mouse.up();
    await wait(80);
    const selected = await js<string>(SELECTED);
    check(`"${line.text}"`, selected === line.text, `selected ${JSON.stringify(selected)}`);
    if (line.task) check(`"${line.text}": checklist controls accept the selection while it is dragged`, selectable);
  }
  const restored = await js<boolean>(`Array.from(document.querySelectorAll('.task-drag-handle')).every(node => getComputedStyle(node).userSelect === 'none')`);
  check('checklist controls are unselectable again once the button is released', restored);

  console.log('Dragging a checklist item by its handle');
  const dragAll = async (markdown: string, label: string, prepare?: () => Promise<void>) => {
    let wrong = 0;
    const names: string[] = [];
    let total = 0;
    await setup(markdown); if (prepare) await prepare();
    const size = (await js<string>(TASKS)).split('|').length;
    for (let source = 0; source < size; source++) for (let target = 0; target < size; target++) {
      if (target === source || target === source - 1) continue;
      await setup(markdown); if (prepare) await prepare();
      const before = (await js<string>(TASKS)).split('|');
      const rows = await js<{ bottom: number; x: number; handleX: number; handleY: number }[]>(`Array.from(document.querySelectorAll('li[data-type="taskItem"]')).map(li => {
        const row = li.getBoundingClientRect(), handle = li.querySelector('.task-drag-handle').getBoundingClientRect();
        return { bottom: row.bottom, x: row.left + 60, handleX: handle.left + handle.width / 2, handleY: handle.top + handle.height / 2 };
      })`);
      await page.mouse.move(rows[source].handleX, rows[source].handleY);
      await page.mouse.down();
      await page.mouse.move(rows[source].handleX, rows[source].handleY + 6, { steps: 2 });
      await page.mouse.move(rows[target].x, rows[target].bottom - 3, { steps: 6 });
      await page.mouse.up();
      await wait(60);
      const expected = [...before];
      const [moved] = expected.splice(source, 1);
      expected.splice(target > source ? target : target + 1, 0, moved);
      total++;
      if (await js<string>(TASKS) !== expected.join('|')) { wrong++; names.push(`${moved} below ${before[target]}`); }
    }
    check(`${label}: every item reaches every position (${total} drags)`, wrong === 0, names.join(', '));
  };
  await dragAll('- [ ] Alpha\n- [x] Bravo\n- [ ] Charlie\n- [x] Delta\n- [ ] Echo\n', 'mixed checked and unchecked items');
  await dragAll('- [ ] אלף\n- [x] בית\n- [ ] גימל\n- [ ] דלת\n', 'a Hebrew checklist');
  // Leave the checklist with Enter, type a line, then delete it: two checklists end up
  // side by side, which look and save as one.
  await dragAll('- [ ] One\n- [ ] Two‸\n', 'checklists that an edit put side by side', async () => {
    for (const key of ['Enter', 'Enter', 'x', 'Enter', '-', ' ', '[', ' ', ']', ' ', 'T', 'h', 'r', 'e', 'e', 'ArrowUp', 'End', 'Backspace', 'Backspace']) { await page.keyboard.press(key); await wait(15); }
  });
  check('side-by-side checklists become one as soon as they meet', await js<string>(`(() => { const names = []; document.querySelector('.ProseMirror').editor.state.doc.forEach(node => names.push(node.type.name)); return names.join(','); })()`) === 'taskList');

  console.log(`\n${passed} pointer checks passed, ${failures.length} failed`);
  return failures.length ? 1 : 0;
}

async function main() {
  const server = await serve('dist');
  const browser = await openBrowser();
  try {
    const page = await newPage(browser, 980, 820);
    await page.addInitScript({ content: fs.readFileSync(path.resolve('tests/editing/native-standin.js'), 'utf8') });
    await page.goto(`${server.url}/index.html?document=1`);
    process.exitCode = await run(page);
  } finally {
    await browser.close();
    server.close();
  }
}

setTimeout(() => { console.error('Pointer tests timed out'); process.exit(1); }, 10 * 60 * 1000).unref();
main().catch(error => { console.error(error); process.exitCode = 1; });
