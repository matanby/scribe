import { runBundledChecks } from './browser';

void runBundledChecks({ css: 'src/styles/index.css', script: 'build/tests/direction.renderer.test.js', entry: 'runDirectionTests', label: 'direction integration checks' });
