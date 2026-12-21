import './platform/scribeAPI';
import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/index.css';

// WebKit treats Backspace outside a text field as "go back", which would leave Scribe's
// page for a blank one. Nothing in the app navigates, so swallow it.
window.addEventListener('keydown', event => {
  if (event.key !== 'Backspace' || event.defaultPrevented) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest?.('input, textarea, select, [contenteditable="true"]') || target?.isContentEditable) return;
  event.preventDefault();
});

const Surface = new URLSearchParams(window.location.search).has('capture')
  ? lazy(() => import('./components/QuickCapture').then(module => ({ default: module.QuickCapture })))
  : lazy(() => import('./App').then(module => ({ default: module.App })));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Suspense fallback={<div className="h-screen bg-[var(--editor-bg)]" />}><Surface /></Suspense>
    </ErrorBoundary>
  </React.StrictMode>,
);
