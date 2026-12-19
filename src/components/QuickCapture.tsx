import React, { useEffect, useRef, useState } from 'react';
import { applyAppearanceToDocument, loadAppearanceSettings } from '../utils/appearance';

export const QuickCapture: React.FC = () => {
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useState(() => localStorage.getItem('scribe_capture_title') || '');
  const [content, setContent] = useState(() => localStorage.getItem('scribe_capture_content') || '');
  const [folder, setFolder] = useState('');
  const [shortcutLabel, setShortcutLabel] = useState('');
  const [shortcutAvailable, setShortcutAvailable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fontFamily, setFontFamily] = useState(() => loadAppearanceSettings().fontFamily);

  useEffect(() => {
    const syncTheme = () => {
      const settings = loadAppearanceSettings();
      setFontFamily(settings.fontFamily);
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark = settings.themeMode === 'dark' || (settings.themeMode !== 'light' && prefersDark);
      applyAppearanceToDocument(settings, isDark);
    };
    syncTheme();
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', syncTheme);
    window.addEventListener('storage', syncTheme);
    window.scribeAPI.captureInfo().then(info => { setFolder(info.rootPath.split('/').pop() || 'Notes'); setShortcutAvailable(info.shortcutAvailable); setShortcutLabel(info.shortcutLabel); }).catch(() => setError('Could not locate your notes folder.'));
    const offShortcuts = window.scribeAPI.onShortcutsChanged(state => { setShortcutAvailable(state.available); setShortcutLabel(state.label); });
    return () => {
      media.removeEventListener('change', syncTheme);
      window.removeEventListener('storage', syncTheme);
      offShortcuts();
    };
  }, []);
  useEffect(() => {
    localStorage.setItem('scribe_capture_title', title);
    localStorage.setItem('scribe_capture_content', content);
  }, [title, content]);
  const save = async () => {
    if (saving || (!title.trim() && !content.trim())) return;
    setSaving(true); setError('');
    try {
      await window.scribeAPI.saveCapture(title, content);
      localStorage.removeItem('scribe_capture_title'); localStorage.removeItem('scribe_capture_content');
      await window.scribeAPI.closeCapture();
    } catch (e: any) { setError(e.message || 'Could not save. Your draft is retained.'); setSaving(false); }
  };
  return <div className={`h-screen flex flex-col bg-white/75 dark:bg-[#1C1C1E]/75 text-[var(--text-primary)] font-${fontFamily}-mode`}
    onKeyDown={event => {
      if (event.key === 'Escape' && !saving) { event.preventDefault(); window.scribeAPI.closeCapture(); }
      if (!event.nativeEvent.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); void save(); }
    }}>
    <header style={{ WebkitAppRegion: 'drag' } as React.CSSProperties} className="titlebar-drag-region h-12 shrink-0 flex items-center justify-center text-xs font-semibold text-[var(--text-secondary)] border-b border-[var(--border-subtle)]">Quick Capture</header>
    <div className="flex flex-col flex-1 min-h-0 px-6 pt-4 pb-4 gap-2.5">
      <input autoFocus aria-label="Note title" dir="auto" placeholder="Title (optional)" value={title} disabled={saving}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.metaKey && !event.ctrlKey) { event.preventDefault(); contentRef.current?.focus(); } }}
        onChange={event => setTitle(event.target.value)} className="text-xl font-bold tracking-tight bg-transparent placeholder-[var(--text-tertiary)] outline-none" />
      <textarea ref={contentRef} aria-label="Note content" dir="auto" placeholder="Write something…" value={content} disabled={saving}
        onChange={event => setContent(event.target.value)} className="flex-1 resize-none bg-transparent placeholder-[var(--text-tertiary)] outline-none text-sm leading-relaxed" />
      {!shortcutAvailable && <p className="text-xs text-[var(--text-secondary)]">{shortcutLabel || 'This shortcut'} is unavailable. Open Quick Capture from Scribe’s File menu.</p>}
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      <footer className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
        <span className="truncate" title={folder}>Save to {folder} · ⌘↵</span>
        <button disabled={saving || (!title.trim() && !content.trim())} onClick={() => void save()}
          className="rounded-lg px-4 py-1.5 bg-[var(--accent-color)] text-[var(--accent-on-solid)] font-semibold hover:opacity-90 transition-opacity disabled:opacity-40">{saving ? 'Saving…' : 'Save Note'}</button>
      </footer>
    </div>
  </div>;
};
