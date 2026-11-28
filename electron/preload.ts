import type { CaptureShortcut, CaptureShortcutState } from './shortcuts';
import { contextBridge, ipcRenderer } from 'electron';

export const scribeAPI = {
  getDateTimePreferences: () => ipcRenderer.invoke('system:dateTimeFormat') as Promise<{ locale: string; hour12?: boolean }>,
  titleBarDoubleClick: () => ipcRenderer.invoke('windows:titleBarDoubleClick') as Promise<void>,
  getZoomFactor: () => ipcRenderer.invoke('zoom:get') as Promise<number>,
  setZoomFactor: (factor: number) => ipcRenderer.invoke('zoom:set', factor) as Promise<number>,
  zoomIn: () => ipcRenderer.invoke('zoom:in') as Promise<number>,
  zoomOut: () => ipcRenderer.invoke('zoom:out') as Promise<number>,
  resetZoom: () => ipcRenderer.invoke('zoom:reset') as Promise<number>,
  onZoomChanged: (callback: (factor: number) => void) => {
    const handler = (_: unknown, factor: number) => callback(factor);
    ipcRenderer.on('zoom:changed', handler);
    return () => { ipcRenderer.removeListener('zoom:changed', handler); };
  },
  closeEditorWindow: () => ipcRenderer.invoke('windows:closeEditor') as Promise<void>,
  openLibraryWindow: () => ipcRenderer.invoke('windows:openLibrary') as Promise<void>,
  getShortcutSettings: () => ipcRenderer.invoke('shortcuts:get') as Promise<CaptureShortcutState>,
  setCaptureShortcut: (config: CaptureShortcut) => ipcRenderer.invoke('shortcuts:setCapture', config) as Promise<CaptureShortcutState>,
  onShortcutsChanged: (callback: (state: CaptureShortcutState) => void) => {
    const handler = (_: unknown, state: CaptureShortcutState) => callback(state);
    ipcRenderer.on('shortcuts:changed', handler);
    return () => { ipcRenderer.removeListener('shortcuts:changed', handler); };
  },
  searchExcerpts: (query: string) => ipcRenderer.invoke('notes:searchExcerpts', query) as Promise<{ filePath: string; excerpt: string }[]>,
  listVersions: (filePath: string) => ipcRenderer.invoke('notes:versions', filePath) as Promise<{ id: string; savedAt: number; excerpt: string; wordCount: number }[]>,
  previewVersion: (filePath: string, id: string) => ipcRenderer.invoke('notes:previewVersion', filePath, id) as Promise<string>,
  restoreVersion: (filePath: string, id: string) => ipcRenderer.invoke('notes:restoreVersion', filePath, id),
  captureInfo: () => ipcRenderer.invoke('capture:info') as Promise<{ rootPath: string; shortcutAvailable: boolean; shortcutLabel: string }>,
  saveCapture: (title: string, content: string) => ipcRenderer.invoke('capture:save', title, content),
  closeCapture: () => ipcRenderer.invoke('capture:close'),
  openCapture: () => ipcRenderer.invoke('capture:open'),
  listNotesTree: () => ipcRenderer.invoke('notes:listTree'),
  loadFolderAppearances: () => ipcRenderer.invoke('folders:appearances:load') as Promise<Record<string, { icon?: string; color?: string; emoji?: string }> | null>,
  saveFolderAppearances: (appearances: Record<string, { icon?: string; color?: string; emoji?: string }>) =>
    ipcRenderer.invoke('folders:appearances:save', appearances) as Promise<void>,
  readNote: (filePath: string) => ipcRenderer.invoke('notes:read', filePath),
  saveNote: (payload: { filePath: string; markdown: string; expectedMarkdown?: string }) =>
    ipcRenderer.invoke('notes:save', payload) as Promise<import('../src/types').SaveResult>,
  createNote: (payload: { folderPath?: string; title?: string; content?: string }) => 
    ipcRenderer.invoke('notes:create', payload),
  renameNote: (payload: { filePath: string; newTitle: string }) => 
    ipcRenderer.invoke('notes:rename', payload),
  moveNote: (payload: { filePath: string; targetFolderPath: string }) =>
    ipcRenderer.invoke('notes:move', payload),
  deleteNote: (filePath: string) => ipcRenderer.invoke('notes:delete', filePath),
  trashNote: (filePath: string) => ipcRenderer.invoke('notes:trash', filePath) as Promise<string>,
  restoreNote: (filePath: string) => ipcRenderer.invoke('notes:restore', filePath),
  permanentDeleteNote: (filePath: string) => ipcRenderer.invoke('notes:permanentDelete', filePath),
  emptyTrash: () => ipcRenderer.invoke('notes:emptyTrash'),
  getNotesPath: () => ipcRenderer.invoke('notes:getPath'),
  setNotesPath: (path: string) => ipcRenderer.invoke('notes:setPath', path),
  selectFolder: () => ipcRenderer.invoke('dialog:selectFolder'),
  searchNotes: (query: string) => ipcRenderer.invoke('notes:search', query) as Promise<string[]>,
  confirmDestructive: (payload: { message: string; detail?: string; confirmLabel?: string }) =>
    ipcRenderer.invoke('dialog:confirm', payload) as Promise<boolean>,
  showMessage: (payload: { message: string; detail?: string; type?: 'info' | 'error' | 'warning' }) =>
    ipcRenderer.invoke('dialog:message', payload) as Promise<boolean>,
  saveAttachment: (payload: { noteFilePath: string; fileName: string; data: Uint8Array }) =>
    ipcRenderer.invoke('assets:save', payload) as Promise<{ absolutePath: string; assetUrl: string }>,
  openAttachment: (url: string) => ipcRenderer.invoke('assets:open', url) as Promise<void>,
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  showInFinder: (filePath: string) => ipcRenderer.invoke('shell:showInFinder', filePath),
  duplicateNote: (filePath: string) => ipcRenderer.invoke('notes:duplicate', filePath),
  createFolder: (payload: { parentPath: string; name: string }) => ipcRenderer.invoke('folders:create', payload),
  renameFolder: (payload: { folderPath: string; newName: string }) => ipcRenderer.invoke('folders:rename', payload),
  deleteFolder: (folderPath: string) => ipcRenderer.invoke('folders:delete', folderPath),
  copyToClipboard: (text: string) => ipcRenderer.invoke('clipboard:writeText', text),
  showNoteContextMenu: (payload: { note: any; isPinned: boolean; isTrash: boolean; folders: any[]; position?: { x: number; y: number } }) =>
    ipcRenderer.invoke('contextMenu:note', payload),
  showFolderContextMenu: (payload: { folderPath: string; isRoot: boolean }) =>
    ipcRenderer.invoke('contextMenu:folder', payload),
  exportDocument: (payload: { filePath: string; content: string; format: 'md' | 'html' }) => ipcRenderer.invoke('notes:exportDocument', payload) as Promise<boolean>,
  exportPDF: (defaultTitle: string) => ipcRenderer.invoke('notes:exportPDF', defaultTitle),
  printNote: () => ipcRenderer.invoke('notes:print'),
  onNotesChanged: (callback: (data: { changedPaths: string[]; structural: boolean }) => void) => {
    const handler = (_: any, data: any) =>
      callback({ changedPaths: data?.changedPaths ?? [], structural: !!data?.structural });
    ipcRenderer.on('notes:changed', handler);
    return () => {
      ipcRenderer.removeListener('notes:changed', handler);
    };
  },
  onRootChanged: (callback: (newPath: string) => void) => {
    const handler = (_: any, p: string) => callback(p);
    ipcRenderer.on('notes:rootChanged', handler);
    return () => {
      ipcRenderer.removeListener('notes:rootChanged', handler);
    };
  },
  onMenuEvent: (channel: string, callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  }
};

contextBridge.exposeInMainWorld('scribeAPI', scribeAPI);

declare global {
  interface Window {
    scribeAPI: typeof scribeAPI;
  }
}
