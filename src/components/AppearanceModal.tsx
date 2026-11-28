import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Palette, Sun, Moon, Laptop, Minus, Plus } from 'lucide-react';
import { ShortcutSettings } from './ShortcutSettings';
import { useFocusTrap } from '../utils/useFocusTrap';

import { AppearanceSettings, ACCENT_PALETTES, resolveNoteFontSize, DEFAULT_NOTE_FONT_SIZE, MIN_NOTE_FONT_SIZE, MAX_NOTE_FONT_SIZE } from '../utils/appearance';
export type { AppearanceSettings } from '../utils/appearance';
export { ACCENT_PALETTES } from '../utils/appearance';

interface AppearanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppearanceSettings;
  onUpdateSettings: (newSettings: Partial<AppearanceSettings>) => void;
}

export const AppearanceModal: React.FC<AppearanceModalProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const [zoomFactor, setZoomFactor] = useState(1);
  useFocusTrap(panelRef, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    window.scribeAPI?.getZoomFactor?.().then(factor => {
      if (Number.isFinite(factor) && factor > 0) setZoomFactor(factor);
    }).catch(() => {});
    return window.scribeAPI?.onZoomChanged?.(factor => {
      if (Number.isFinite(factor) && factor > 0) setZoomFactor(factor);
    });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const noteFontSize = resolveNoteFontSize(settings.fontSize);

  const modalContent = (
    <div 
      onClick={onClose}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 dark:bg-black/50 backdrop-blur-sm animate-in fade-in duration-150 p-4"
    >
      <div 
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[85vh] bg-[var(--popover-bg)] backdrop-blur-2xl border border-[var(--border-color)] shadow-2xl rounded-2xl overflow-hidden flex flex-col select-none animate-in zoom-in-95 duration-100"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-2">
            <Palette size={16} className="text-[var(--accent-ink)]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Settings</h2>
          </div>
          <button 
            onClick={onClose}
            aria-label="Close settings"
            className="p-1 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Settings Body */}
        <div className="p-4 space-y-4 overflow-y-auto">
          {/* Appearance Card */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-black/[0.02] dark:bg-white/[0.025] divide-y divide-[var(--border-subtle)]">
            {/* Accent Colors */}
            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <label className="text-xs font-medium text-[var(--text-primary)] shrink-0">
                Accent Color
              </label>
              <div className="flex items-center gap-2">
                {ACCENT_PALETTES.map(p => {
                  const isSelected = settings.accentColor.toLowerCase() === p.color.toLowerCase();
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onUpdateSettings({ accentColor: p.color })}
                      className={`h-6 w-6 rounded-full flex items-center justify-center transition-transform ${
                        isSelected ? 'ring-2 ring-offset-2 ring-[var(--accent-color)] ring-offset-[var(--editor-bg)] scale-105' : 'hover:scale-110 opacity-90'
                      }`}
                      style={{ backgroundColor: p.color }}
                      title={p.name}
                      aria-label={p.name}
                      aria-pressed={isSelected}
                    >
                      {isSelected && <Check size={12} style={{ color: p.onSolid }} className="stroke-[3]" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Theme Mode */}
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <label className="text-xs font-medium text-[var(--text-primary)] shrink-0">
                Theme
              </label>
              <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-black/[0.05] dark:bg-white/[0.07]">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ themeMode: 'system' })}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] transition-all ${
                    settings.themeMode === 'system'
                      ? 'bg-[var(--editor-bg)] text-[var(--text-primary)] font-medium shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Laptop size={12.5} />
                  <span>System</span>
                </button>

                <button
                  type="button"
                  onClick={() => onUpdateSettings({ themeMode: 'light' })}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] transition-all ${
                    settings.themeMode === 'light'
                      ? 'bg-[var(--editor-bg)] text-[var(--text-primary)] font-medium shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Sun size={12.5} />
                  <span>Light</span>
                </button>

                <button
                  type="button"
                  onClick={() => onUpdateSettings({ themeMode: 'dark' })}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] transition-all ${
                    settings.themeMode === 'dark'
                      ? 'bg-[var(--editor-bg)] text-[var(--text-primary)] font-medium shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Moon size={12.5} />
                  <span>Dark</span>
                </button>
              </div>
            </div>

            {/* Typography Mode */}
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <label className="text-xs font-medium text-[var(--text-primary)] shrink-0">
                Font
              </label>
              <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-black/[0.05] dark:bg-white/[0.07]">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ fontFamily: 'sans' })}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-sans transition-all ${
                    settings.fontFamily === 'sans'
                      ? 'bg-[var(--editor-bg)] text-[var(--text-primary)] font-medium shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Sans
                </button>

                <button
                  type="button"
                  onClick={() => onUpdateSettings({ fontFamily: 'serif' })}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-serif transition-all ${
                    settings.fontFamily === 'serif'
                      ? 'bg-[var(--editor-bg)] text-[var(--text-primary)] font-medium shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Serif
                </button>

                <button
                  type="button"
                  onClick={() => onUpdateSettings({ fontFamily: 'mono' })}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-mono transition-all ${
                    settings.fontFamily === 'mono'
                      ? 'bg-[var(--editor-bg)] text-[var(--text-primary)] font-medium shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Mono
                </button>
              </div>
            </div>
          </div>

          {/* Text & Zoom Card */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-black/[0.02] dark:bg-white/[0.025] divide-y divide-[var(--border-subtle)]">
            {/* Note Font Size */}
            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="pr-2">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  Note Font Size
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                  Text size in the note canvas (⌥⌘+ / ⌥⌘-)
                </div>
              </div>

              <div className="inline-flex items-center rounded-lg border border-[var(--border-color)] bg-[var(--editor-bg)]/60 p-0.5 shrink-0">
                <button
                  type="button"
                  aria-label="Decrease note font size"
                  title="Smaller Text (⌥⌘-)"
                  disabled={noteFontSize <= MIN_NOTE_FONT_SIZE}
                  onClick={() => onUpdateSettings({ fontSize: Math.max(MIN_NOTE_FONT_SIZE, noteFontSize - 1) })}
                  className="h-6 w-6 inline-flex items-center justify-center rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <Minus size={13} />
                </button>
                <button
                  type="button"
                  aria-label="Reset note font size"
                  title="Default Text Size (14px)"
                  onClick={() => onUpdateSettings({ fontSize: DEFAULT_NOTE_FONT_SIZE })}
                  className="h-6 min-w-[46px] px-1.5 text-[11.5px] font-medium tabular-nums text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 rounded-md transition-colors"
                >
                  {noteFontSize}px
                </button>
                <button
                  type="button"
                  aria-label="Increase note font size"
                  title="Bigger Text (⌥⌘+)"
                  disabled={noteFontSize >= MAX_NOTE_FONT_SIZE}
                  onClick={() => onUpdateSettings({ fontSize: Math.min(MAX_NOTE_FONT_SIZE, noteFontSize + 1) })}
                  className="h-6 w-6 inline-flex items-center justify-center rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <Plus size={13} />
                </button>
              </div>
            </div>

            {/* Interface Zoom */}
            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="pr-2">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  Interface Zoom
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                  Scale the entire window (⌘+ / ⌘- / ⌘0)
                </div>
              </div>

              <div className="inline-flex items-center rounded-lg border border-[var(--border-color)] bg-[var(--editor-bg)]/60 p-0.5 shrink-0">
                <button
                  type="button"
                  aria-label="Zoom out"
                  title="Zoom Out (⌘-)"
                  disabled={zoomFactor <= 0.701}
                  onClick={() => {
                    void window.scribeAPI?.zoomOut?.().then(factor => {
                      if (Number.isFinite(factor) && factor > 0) setZoomFactor(factor);
                    });
                  }}
                  className="h-6 w-6 inline-flex items-center justify-center rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <Minus size={13} />
                </button>
                <button
                  type="button"
                  aria-label="Reset zoom to actual size"
                  title="Actual Size (⌘0)"
                  onClick={() => {
                    void window.scribeAPI?.resetZoom?.().then(factor => {
                      if (Number.isFinite(factor) && factor > 0) setZoomFactor(factor);
                    });
                  }}
                  className="h-6 min-w-[46px] px-1.5 text-[11.5px] font-medium tabular-nums text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 rounded-md transition-colors"
                >
                  {Math.round(zoomFactor * 100)}%
                </button>
                <button
                  type="button"
                  aria-label="Zoom in"
                  title="Zoom In (⌘+)"
                  disabled={zoomFactor >= 1.499}
                  onClick={() => {
                    void window.scribeAPI?.zoomIn?.().then(factor => {
                      if (Number.isFinite(factor) && factor > 0) setZoomFactor(factor);
                    });
                  }}
                  className="h-6 w-6 inline-flex items-center justify-center rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <Plus size={13} />
                </button>
              </div>
            </div>
          </div>

          {/* Behavior Toggles Card */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-black/[0.02] dark:bg-white/[0.025] divide-y divide-[var(--border-subtle)]">
            {/* Smart Typography Replacements Toggle */}
            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="pr-2">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  Smart Typography
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                  Auto-convert quotes (“ ”), dashes (—), arrows (→), and fractions (½)
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.smartTypography !== false}
                onClick={() => onUpdateSettings({ smartTypography: settings.smartTypography === false ? true : false })}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  settings.smartTypography !== false ? 'bg-[var(--accent-color)]' : 'bg-black/20 dark:bg-white/20'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                    settings.smartTypography !== false ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Auto-Sort Checklists Toggle */}
            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="pr-2">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  Auto-Sort Checklists
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                  Move completed tasks to the bottom automatically.
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.autoSortTasks === true}
                aria-label="Sort completed tasks automatically"
                onClick={() => onUpdateSettings({ autoSortTasks: settings.autoSortTasks !== true })}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  settings.autoSortTasks === true ? 'bg-[var(--accent-color)]' : 'bg-black/20 dark:bg-white/20'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                    settings.autoSortTasks === true ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          <ShortcutSettings />
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[var(--border-color)] bg-black/[0.025] dark:bg-white/[0.03] flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[var(--accent-color)] text-[var(--accent-on-solid)] text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
