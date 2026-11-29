import { FolderNode, NoteMeta } from '../types';

export const TRASH_FOLDER = '__TRASH__';
export const ROOT_NOTES_FOLDER = '__ROOT__';

export function isRootNote(note: Pick<NoteMeta, 'folder'>): boolean {
  return !note.folder || note.folder === '/';
}

export function countRootNotes(notes: Pick<NoteMeta, 'folder'>[]): number {
  let count = 0;
  for (const note of notes) {
    if (isRootNote(note)) count++;
  }
  return count;
}

export function noteMatchesFolder(note: Pick<NoteMeta, 'folder'>, selectedFolder: string): boolean {
  if (selectedFolder === '') return true;
  if (selectedFolder === ROOT_NOTES_FOLDER) return isRootNote(note);
  if (selectedFolder === TRASH_FOLDER) return false;
  const folder = note.folder.replace(/^\//, '');
  const target = selectedFolder.replace(/^\//, '');
  return folder === target || folder.startsWith(`${target}/`);
}

export function folderDisplayName(selectedFolder: string, fullPath = false): string {
  if (selectedFolder === TRASH_FOLDER) return 'Recently Deleted';
  if (selectedFolder === ROOT_NOTES_FOLDER) return 'Uncategorized';
  if (selectedFolder === '') return 'All Notes';
  return fullPath ? selectedFolder : (selectedFolder.split('/').filter(Boolean).pop() || 'All Notes');
}

function hasFolderRelativePath(nodes: FolderNode[], target: string): boolean {
  for (const node of nodes) {
    if (node.relativePath === target || hasFolderRelativePath(node.children, target)) {
      return true;
    }
  }
  return false;
}

export function isValidSelectedFolder(folder: string, treeFolders: FolderNode[]): boolean {
  if (folder === '' || folder === TRASH_FOLDER || folder === ROOT_NOTES_FOLDER) return true;
  return hasFolderRelativePath(treeFolders, folder);
}
