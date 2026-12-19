// The page's only way to the native side (src-tauri): notes on disk, windows, menus and
// dialogs. Every call is checked there against the window's notes folder.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import type { SaveResult } from '../types';

export interface CaptureShortcut { command: boolean; control: boolean; alt: boolean; shift: boolean; key: string }
export interface CaptureShortcutState { config: CaptureShortcut; defaultConfig: CaptureShortcut; available: boolean; label: string; isMac: boolean }

type Appearances = Record<string, { icon?: string; color?: string; emoji?: string }>;

const currentWindow = () => getCurrentWebviewWindow();

/** Subscribes to an event sent to this window and returns a synchronous unsubscribe. */
function subscribe<T>(event: string, callback: (payload: T) => void): () => void {
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  void currentWindow().listen<T>(event, e => callback(e.payload)).then(stop => {
    if (cancelled) stop();
    else unlisten = stop;
  });
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

/** A locale tag Intl accepts, or undefined. An invalid tag makes every date format throw. */
function validLocale(tag: string | null | undefined): string | undefined {
  if (!tag) return undefined;
  try {
    const canonical = Intl.getCanonicalLocales(tag.split('@')[0].split('.')[0].replace(/_/g, '-'))[0];
    if (canonical) new Intl.DateTimeFormat(canonical);
    return canonical;
  } catch {
    return undefined;
  }
}

export const scribeAPI = {
  getDateTimePreferences: async () => {
    const raw = await invoke<{ locale: string | null; force24: boolean; force12: boolean }>('date_time_preferences');
    const locale = validLocale(raw.locale) || validLocale(navigator.language) || 'en-US';
    if (raw.force24) return { locale, hour12: false };
    if (raw.force12) return { locale, hour12: true };
    return { locale } as { locale: string; hour12?: boolean };
  },
  titleBarDoubleClick: () => invoke<void>('title_bar_double_click'),
  getZoomFactor: () => invoke<number>('get_zoom'),
  setZoomFactor: (factor: number) => invoke<number>('set_zoom', { factor }),
  zoomIn: () => invoke<number>('step_zoom', { direction: 1 }),
  zoomOut: () => invoke<number>('step_zoom', { direction: -1 }),
  resetZoom: () => invoke<number>('step_zoom', { direction: 0 }),
  onZoomChanged: (callback: (factor: number) => void) => subscribe<number>('zoom:changed', callback),
  closeEditorWindow: () => invoke<void>('close_window'),
  openLibraryWindow: () => invoke<void>('open_library_window'),
  getShortcutSettings: () => invoke<CaptureShortcutState>('get_shortcuts'),
  setCaptureShortcut: (config: CaptureShortcut) => invoke<CaptureShortcutState>('set_capture_shortcut', { config }),
  onShortcutsChanged: (callback: (state: CaptureShortcutState) => void) => subscribe<CaptureShortcutState>('shortcuts:changed', callback),
  searchExcerpts: (query: string) => invoke<{ filePath: string; excerpt: string }[]>('search_excerpts', { query }),
  listVersions: (filePath: string) => invoke<{ id: string; savedAt: number; excerpt: string; wordCount: number }[]>('list_versions', { filePath }),
  previewVersion: (filePath: string, id: string) => invoke<string>('preview_version', { filePath, id }),
  restoreVersion: (filePath: string, id: string) => invoke<void>('restore_version', { filePath, id }),
  captureInfo: () => invoke<{ rootPath: string; shortcutAvailable: boolean; shortcutLabel: string }>('capture_info'),
  saveCapture: (title: string, content: string) => invoke<any>('save_capture', { title, content }),
  closeCapture: () => invoke<void>('close_capture'),
  openCapture: () => invoke<void>('open_capture'),
  listNotesTree: () => invoke<any>('list_notes_tree'),
  loadFolderAppearances: () => invoke<Appearances | null>('load_folder_appearances'),
  saveFolderAppearances: (appearances: Appearances) => invoke<void>('save_folder_appearances', { appearances }),
  readNote: (filePath: string) => invoke<any>('read_note', { filePath }),
  saveNote: (payload: { filePath: string; markdown: string; expectedMarkdown?: string }) => invoke<SaveResult>('save_note', { payload }),
  createNote: (payload: { folderPath?: string; title?: string; content?: string }) => invoke<any>('create_note', { payload }),
  renameNote: (payload: { filePath: string; newTitle: string }) => invoke<any>('rename_note', { payload }),
  moveNote: (payload: { filePath: string; targetFolderPath: string }) => invoke<any>('move_note', { payload }),
  deleteNote: (filePath: string) => invoke<string>('trash_note', { filePath, fromLibrary: false }),
  trashNote: (filePath: string) => invoke<string>('trash_note', { filePath, fromLibrary: true }),
  restoreNote: (filePath: string) => invoke<string>('restore_note', { filePath }),
  permanentDeleteNote: (filePath: string) => invoke<void>('permanent_delete_note', { filePath }),
  emptyTrash: () => invoke<void>('empty_trash'),
  getNotesPath: () => invoke<string>('get_notes_path'),
  setNotesPath: (path: string) => invoke<string>('set_notes_path', { path }),
  selectFolder: () => invoke<string | null>('select_folder'),
  searchNotes: (query: string) => invoke<string[]>('search_notes', { query }),
  confirmDestructive: (payload: { message: string; detail?: string; confirmLabel?: string }) =>
    invoke<boolean>('confirm_destructive', { message: payload.message, detail: payload.detail, confirmLabel: payload.confirmLabel }),
  showMessage: (payload: { message: string; detail?: string; type?: 'info' | 'error' | 'warning' }) =>
    invoke<boolean>('show_message', { message: payload.message, detail: payload.detail, kind: payload.type }),
  saveAttachment: (payload: { noteFilePath: string; fileName: string; data: Uint8Array }) =>
    invoke<{ absolutePath: string; assetUrl: string }>('save_attachment', { noteFilePath: payload.noteFilePath, fileName: payload.fileName, data: Array.from(payload.data) }),
  openAttachment: (url: string) => invoke<void>('open_attachment', { url }),
  openExternal: (url: string) => invoke<boolean>('open_external', { url }),
  showInFinder: (filePath: string) => invoke<boolean>('show_in_finder', { filePath }),
  duplicateNote: (filePath: string) => invoke<any>('duplicate_note', { filePath }),
  createFolder: (payload: { parentPath: string; name: string }) => invoke<string>('create_folder', payload),
  renameFolder: (payload: { folderPath: string; newName: string }) => invoke<string>('rename_folder', payload),
  deleteFolder: (folderPath: string) => invoke<void>('delete_folder', { folderPath }),
  copyToClipboard: (text: string) => invoke<boolean>('copy_to_clipboard', { text }),
  showNoteContextMenu: (payload: { note: any; isPinned: boolean; isTrash: boolean; folders: any[]; position?: { x: number; y: number } }) =>
    invoke<any>('show_note_context_menu', { payload }),
  showFolderContextMenu: (payload: { folderPath: string; isRoot: boolean }) => invoke<any>('show_folder_context_menu', payload),
  exportDocument: (payload: { filePath: string; content: string; format: 'md' | 'html' }) => invoke<boolean>('export_document', payload),
  // WebKit has no direct PDF export; the print dialog's PDF menu saves one.
  exportPDF: async (_defaultTitle: string) => {
    await invoke<boolean>('print_note');
    return { success: false, canceled: true };
  },
  printNote: () => invoke<boolean>('print_note'),
  onNotesChanged: (callback: (data: { changedPaths: string[]; structural: boolean }) => void) =>
    subscribe<any>('notes:changed', data => callback({ changedPaths: data?.changedPaths ?? [], structural: !!data?.structural })),
  onRootChanged: (callback: (newPath: string) => void) => subscribe<string>('notes:rootChanged', callback),
  onMenuEvent: (channel: string, callback: () => void) => subscribe<unknown>(channel, () => callback()),
};

const INTERACTIVE = 'button, input, textarea, select, a, [role="button"], [contenteditable="true"], .titlebar-no-drag, .chrome-button, .scribe-popover, .link-editor';

/**
 * WebKit ignores `-webkit-app-region`, so title bar areas start a native window drag
 * themselves. Double clicks are left to the page, which zooms the window.
 */
function installWindowDragging() {
  document.addEventListener('mousedown', event => {
    if (event.button !== 0 || event.detail > 1 || !(event.target instanceof Element)) return;
    if (event.target.closest(INTERACTIVE)) return;
    if (!event.target.closest('.titlebar-drag-region')) return;
    void currentWindow().startDragging();
  });
}

declare global {
  interface Window {
    scribeAPI: typeof scribeAPI;
  }
}

// Tests run the page in a plain browser and provide their own stand-in first.
if (!window.scribeAPI) {
  window.scribeAPI = scribeAPI;
  installWindowDragging();
}
