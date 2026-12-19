import { runBundledChecks } from './browser';

void runBundledChecks({ css: 'build/tests/ui-test.css', script: 'build/tests/ui.renderer.test.js', entry: 'runUIPolishTests', label: 'UI interaction checks' });
