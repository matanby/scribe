/**
 * Runs page-level checks in a real browser engine with Playwright. Chromium by default;
 * set SCRIBE_TEST_BROWSER=webkit to use the engine the Mac app runs on.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright';

export async function openBrowser(): Promise<Browser> {
  const engine = process.env.SCRIBE_TEST_BROWSER === 'webkit' ? webkit : chromium;
  return engine.launch();
}

export async function newPage(browser: Browser, width = 1100, height = 780): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height } });
  return context.newPage();
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' };

/** Serves a built folder on a local port, the way the app's own scheme serves it. */
export async function serve(folder: string): Promise<{ url: string; close: () => void }> {
  const root = path.resolve(folder);
  const server = http.createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url || '/', 'http://x').pathname);
    const file = path.join(root, name === '/' ? 'index.html' : name);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}

/** Loads a bundled test script into a blank page with the given CSS and runs its entry point. */
export async function runBundledChecks(options: { css: string; script: string; entry: string; label: string }) {
  const browser = await openBrowser();
  try {
    const page = await newPage(browser);
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    await page.addStyleTag({ content: fs.readFileSync(path.resolve(options.css), 'utf8') });
    await page.addScriptTag({ content: fs.readFileSync(path.resolve(options.script), 'utf8') });
    const results: string[] = await page.evaluate(entry => (window as any)[entry](), options.entry);
    results.forEach(result => console.log(`  ok   ${result}`));
    console.log(`\n${results.length} ${options.label} passed`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
