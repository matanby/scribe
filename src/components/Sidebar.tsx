import { readStored, writeStored } from '../utils/session';
import React, { useState, useEffect, useRef } from 'react';
import { 
  Folder, 
  FolderPlus,
  Layers,
  Trash2,
  ChevronRight, 
  Sliders
} from 'lucide-react';
import { FolderNode, NotesTree } from '../types';

import { FolderDialog, FolderDialogState } from './FolderDialog';
import { FolderAppearance, FolderIconPicker, folderIconComponent } from './FolderIconPicker';
import { confirmDestructive } from '../utils/dialogs';
import { TRASH_FOLDER, ROOT_NOTES_FOLDER, countRootNotes } from '../utils/folders';

interface SidebarProps {
  tree: NotesTree | null;
  selectedFolder: string;
  onSelectFolder: (folderRelativePath: string) => void;
  allNotesCount: number;
  onOpenFolderDialog: () => void;
  onOpenAppearance: () => void;
  onMoveNote?: (filePath: string, targetFolderPath: string) => void;
  onTrashNote?: (filePath: string) => void;
  onNewNoteInFolder?: (folderPath: string) => void;
  onCreateFolder?: (parentPath: string, name: string) => void;
  onRenameFolder?: (folderPath: string, newName: string) => void;
  onDeleteFolder?: (folderPath: string) => void;
  onRevealInFinder?: (path: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  tree,
  selectedFolder,
  onSelectFolder,
  allNotesCount,
  onOpenFolderDialog,
  onOpenAppearance,
  onMoveNote,
  onTrashNote,
  onNewNoteInFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onRevealInFinder
}) => {
  const sidebarRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => readStored(`scribe_folders:${tree?.rootPath}`, {}));
  useEffect(() => { if (tree) writeStored(`scribe_folders:${tree.rootPath}`, collapsed); }, [tree?.rootPath, collapsed]);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const legacyFolderAppearances = useRef<Record<string, Record<string, FolderAppearance>>>(readStored('scribe_folder_appearances', {}));
  const [folderAppearances, setFolderAppearances] = useState<Record<string, Record<string, FolderAppearance>>>(() => legacyFolderAppearances.current);
  const [loadedAppearanceRoots, setLoadedAppearanceRoots] = useState<Record<string, boolean>>({});
  const [dirtyAppearanceRoots, setDirtyAppearanceRoots] = useState<Record<string, boolean>>({});
  const [openPicker, setOpenPicker] = useState<string | null>(null);
  const [pickerAnchor, setPickerAnchor] = useState({ x: 0, y: 0 });
  useEffect(() => {
    const root = tree?.rootPath;
    if (!root || loadedAppearanceRoots[root]) return;
    let active = true;
    window.scribeAPI.loadFolderAppearances().then(saved => {
      if (!active) return;
      const legacy = legacyFolderAppearances.current[root] || {};
      const appearances = saved ?? legacy;
      setFolderAppearances(previous => ({ ...previous, [root]: appearances }));
      setLoadedAppearanceRoots(previous => ({ ...previous, [root]: true }));
      if (saved === null && Object.keys(legacy).length) {
        void window.scribeAPI.saveFolderAppearances(legacy).catch(error => console.error('Could not migrate folder appearances:', error));
      }
    }).catch(error => console.error('Could not load folder appearances:', error));
    return () => { active = false; };
  }, [tree?.rootPath, loadedAppearanceRoots]);
  useEffect(() => {
    const root = tree?.rootPath;
    if (!root || !loadedAppearanceRoots[root] || !dirtyAppearanceRoots[root]) return;
    void window.scribeAPI.saveFolderAppearances(folderAppearances[root] || {})
      .catch(error => console.error('Could not save folder appearances:', error));
  }, [folderAppearances, tree?.rootPath, loadedAppearanceRoots, dirtyAppearanceRoots]);

  const updateFolderAppearance = (root: string, relativePath: string, value: FolderAppearance) => {
    setFolderAppearances(previous => ({ ...previous, [root]: { ...previous[root], [relativePath]: value } }));
    setDirtyAppearanceRoots(previous => ({ ...previous, [root]: true }));
  };
  const [dialogState, setDialogState] = useState<FolderDialogState>({
    isOpen: false,
    mode: 'newFolder',
    parentPath: '',
    initialValue: '',
    title: 'New Folder'
  });

  const handleDialogConfirm = (name: string) => {
    if (dialogState.mode === 'newFolder' || dialogState.mode === 'newSubfolder') {
      onCreateFolder?.(dialogState.parentPath, name);
      // Auto-expand parent folder so user sees the new folder
      setCollapsed(prev => ({ ...prev, [dialogState.parentPath]: false }));
    } else if (dialogState.mode === 'renameFolder') {
      onRenameFolder?.(dialogState.parentPath, name);
    }
  };

  const handleFolderContextMenu = async (
    folderPath: string,
    folderName: string,
    isRoot: boolean,
    e: React.MouseEvent,
    appearanceRelativePath?: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const anchor = { x: e.clientX, y: e.clientY };

    if (window.scribeAPI.showFolderContextMenu) {
      let res: any = null;
      try {
        res = await window.scribeAPI.showFolderContextMenu({
          folderPath,
          isRoot
        });
      } catch (err) {
        console.error('Failed to open folder context menu:', err);
        return;
      }

      if (res?.action) {
        if (res.action === 'customizeIcon') {
          setPickerAnchor(anchor);
          const relPath = appearanceRelativePath ?? (isRoot ? '/' : folderPath.replace(`${tree?.rootPath || ''}/`, ''));
          setOpenPicker(`${tree?.rootPath || ''}:${relPath}`);
        } else if (res.action === 'newNote') {
          onNewNoteInFolder?.(folderPath);
        } else if (res.action === 'newSubfolder') {
          setDialogState({
            isOpen: true,
            mode: 'newSubfolder',
            parentPath: folderPath,
            initialValue: '',
            title: `New Subfolder in "${folderName}"`
          });
        } else if (res.action === 'revealInFinder') {
          if (onRevealInFinder) {
            onRevealInFinder(folderPath);
          } else {
            window.scribeAPI.showInFinder?.(folderPath);
          }
        } else if (res.action === 'renameFolder') {
          setDialogState({
            isOpen: true,
            mode: 'renameFolder',
            parentPath: folderPath,
            initialValue: folderName,
            title: `Rename "${folderName}"`
          });
        } else if (res.action === 'deleteFolder') {
          const confirmDelete = await confirmDestructive(
            `Move folder "${folderName}" to Trash?`,
            'Its notes go to Recently Deleted and can be restored.',
            'Move to Trash'
          );
          if (confirmDelete) {
            onDeleteFolder?.(folderPath);
          }
        }
      }
    }
  };

  const toggleCollapse = (path: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsed(prev => ({ ...prev, [path]: !prev[path] }));
  };

  const handleDragOver = (targetId: string, e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverTarget !== targetId) {
      setDragOverTarget(targetId);
    }
  };

  const handleDragLeave = (targetId: string, e: React.DragEvent) => {
    // Moving onto a child element fires dragleave on the parent; ignore those so the
    // drop highlight doesn't flicker while the cursor is still inside the target.
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    if (dragOverTarget === targetId) {
      setDragOverTarget(null);
    }
  };

  const handleDrop = (targetPath: string, isTrash: boolean, e: React.DragEvent) => {
    e.preventDefault();
    setDragOverTarget(null);
    const filePath = e.dataTransfer.getData('text/plain');
    if (!filePath) return;

    if (isTrash) {
      onTrashNote?.(filePath);
    } else {
      onMoveNote?.(filePath, targetPath);
    }
  };

  const rootFolderName = tree?.rootPath ? tree.rootPath.split('/').filter(Boolean).pop() || 'Notes' : 'Notes';
  const rootKey = tree?.rootPath || '';
  const rootAppearance = folderAppearances[rootKey]?.['/'];
  const RootIcon = folderIconComponent(rootAppearance?.icon);
  const rootAppearanceKey = `${rootKey}:/`;
  const rootNotesCount = countRootNotes(tree?.allNotes || []);
  const notesAppearance = folderAppearances[rootKey]?.[ROOT_NOTES_FOLDER];
  const NotesIcon = folderIconComponent(notesAppearance?.icon);
  const notesAppearanceKey = `${rootKey}:${ROOT_NOTES_FOLDER}`;

  const moveTreeItemFocus = (event: React.KeyboardEvent<HTMLElement>) => {
    event.preventDefault();
    const rows = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') || []).filter(row => !row.closest('[aria-hidden="true"]'));
    const index = rows.indexOf(event.currentTarget);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
    rows[next]?.focus();
  };

  const renderFolderNode = (node: FolderNode, depth = 0) => {
    const isSelected = selectedFolder === node.relativePath;
    const isExpanded = !collapsed[node.path];
    const hasChildren = node.children && node.children.length > 0;
    const isDragOver = dragOverTarget === node.path;
    const rootKey = tree?.rootPath || '';
    const appearanceKey = `${rootKey}:${node.relativePath}`;
    const appearance = folderAppearances[rootKey]?.[node.relativePath];
    const Icon = folderIconComponent(appearance?.icon);

    return (
      <div key={node.path} className="select-none">
        <div
          role="treeitem"
          tabIndex={0}
          data-folder-path={node.relativePath}
          aria-label={node.name}
          aria-selected={isSelected}
          aria-expanded={hasChildren ? isExpanded : undefined}
          onKeyDown={event => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelectFolder(node.relativePath); }
            if (event.key === 'ArrowRight' && hasChildren) { event.preventDefault(); setCollapsed(previous => ({ ...previous, [node.path]: false })); }
            if (event.key === 'ArrowLeft' && hasChildren && isExpanded) { event.preventDefault(); setCollapsed(previous => ({ ...previous, [node.path]: true })); }
            if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
              moveTreeItemFocus(event);
            }
          }}
          onClick={() => onSelectFolder(node.relativePath)}
          onContextMenu={(e) => handleFolderContextMenu(node.path, node.name, false, e)}
          onDragOver={(e) => handleDragOver(node.path, e)}
          onDragLeave={(e) => handleDragLeave(node.path, e)}
          onDrop={(e) => handleDrop(node.path, false, e)}
          style={{ paddingInlineStart: `${Math.max(8, depth * 14 + 8)}px` }}
          className={`folder-item group relative flex items-center justify-between gap-2 pe-2.5 py-[7px] rounded-[9px] text-[13px] cursor-pointer transition-colors ${
            isDragOver
              ? 'ring-2 ring-[var(--accent-color)] bg-[var(--card-active)]'
              : isSelected
              ? 'bg-[var(--sidebar-selected)] text-[var(--text-primary)] font-medium'
              : 'text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {hasChildren ? (
              <button
                tabIndex={-1}
                aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.name}`}
                onClick={(e) => toggleCollapse(node.path, e)}
                className="w-3.5 h-3.5 inline-flex items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10 text-[var(--text-secondary)] shrink-0"
              >
                <ChevronRight 
                  size={11} 
                  className={`transition-transform duration-200 ease-out ${isExpanded ? 'rotate-90' : 'rotate-0'}`} 
                />
              </button>
            ) : (
              <span className="w-3.5 shrink-0" aria-hidden="true" />
            )}
            
            {appearance?.emoji ? <span aria-hidden="true" className="w-[15px] text-center text-[13px] leading-none shrink-0">{appearance.emoji}</span> :
              <Icon size={15} aria-hidden="true" style={{ color: appearance?.color || 'var(--accent-color)' }} className="shrink-0 transition-transform duration-150" />}
            
            <span className="truncate text-start" dir="auto">{node.name}</span>
          </div>

          <span className="text-[11px] text-[var(--text-secondary)] font-normal tabular-nums shrink-0">{node.noteCount}</span>
          {openPicker === appearanceKey && <FolderIconPicker anchor={pickerAnchor} value={appearance} onClose={() => setOpenPicker(null)} onChange={value => {
            updateFolderAppearance(rootKey, node.relativePath, value);
          }} />}
        </div>

        {hasChildren && (
          <div 
            role="group"
            aria-hidden={!isExpanded}
            {...(!isExpanded ? { inert: '' } : {})}
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
              isExpanded ? 'grid-rows-[1fr] opacity-100 mt-0.5' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
            }`}
          >
            <div className="overflow-hidden">
              {node.children.map(child => renderFolderNode(child, depth + 1))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const rootExpanded = !rootKey || !collapsed[rootKey];

  return (
    <aside ref={sidebarRef} aria-label="Notes sidebar" className="w-full h-full bg-transparent pt-0 pb-2 ps-2 pe-1.5 shrink-0 select-none">
      <div className="sidebar-card w-full h-full flex flex-col px-2.5 pb-2.5 pt-1 overflow-hidden">
      {/* Smart Views */}
      <div className="space-y-0.5 mb-3">
        <button
          type="button"
          aria-current={selectedFolder === '' ? 'page' : undefined}
          onClick={() => onSelectFolder('')}
          onDragOver={(e) => handleDragOver('__ALL_NOTES__', e)}
          onDragLeave={(e) => handleDragLeave('__ALL_NOTES__', e)}
          onDrop={(e) => handleDrop(tree?.rootPath || '', false, e)}
          className={`w-full flex items-center justify-between gap-2 ps-2 pe-2.5 py-[7px] rounded-[9px] text-[13px] cursor-pointer transition-colors ${
            dragOverTarget === '__ALL_NOTES__'
              ? 'ring-2 ring-[var(--accent-color)] bg-[var(--card-active)]'
              : selectedFolder === ''
              ? 'bg-[var(--sidebar-selected)] text-[var(--text-primary)] font-medium'
              : 'text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="w-3.5 shrink-0" aria-hidden="true" />
            <Layers size={15} strokeWidth={1.75} className="text-[var(--accent-color)] shrink-0" />
            <span className="truncate">All Notes</span>
          </div>
          <span className="text-[11px] text-[var(--text-secondary)] font-normal tabular-nums shrink-0">
            {allNotesCount}
          </span>
        </button>

        {/* Recently Deleted */}
        <button
          type="button"
          aria-current={selectedFolder === TRASH_FOLDER ? 'page' : undefined}
          onClick={() => onSelectFolder(TRASH_FOLDER)}
          onDragOver={(e) => handleDragOver(TRASH_FOLDER, e)}
          onDragLeave={(e) => handleDragLeave(TRASH_FOLDER, e)}
          onDrop={(e) => handleDrop('', true, e)}
          className={`w-full flex items-center justify-between gap-2 ps-2 pe-2.5 py-[7px] rounded-[9px] text-[13px] cursor-pointer transition-colors ${
            dragOverTarget === TRASH_FOLDER
              ? 'ring-2 ring-red-500 bg-red-500/20 text-red-500'
              : selectedFolder === TRASH_FOLDER
              ? 'bg-[var(--sidebar-selected)] text-[var(--text-primary)] font-medium'
              : 'text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="w-3.5 shrink-0" aria-hidden="true" />
            <Trash2 size={15} strokeWidth={1.75} className="text-[var(--text-secondary)] shrink-0" />
            <span className="truncate">Recently Deleted</span>
          </div>
          <span className="text-[11px] text-[var(--text-secondary)] font-normal tabular-nums shrink-0">
            {tree?.trashCount || 0}
          </span>
        </button>
      </div>

      {/* Folders hierarchy */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-0.5 pb-3">
        <div
          onContextMenu={(e) => tree?.rootPath && handleFolderContextMenu(tree.rootPath, rootFolderName, true, e, '/')}
          className="relative flex items-center justify-between gap-2 ps-2 pe-2.5 py-1"
        >
          <button
            type="button"
            onClick={() => rootKey && setCollapsed(prev => ({ ...prev, [rootKey]: !prev[rootKey] }))}
            aria-expanded={rootExpanded}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-start text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            <ChevronRight
              size={11}
              className={`shrink-0 transition-transform duration-200 ease-out ${rootExpanded ? 'rotate-90' : 'rotate-0'}`}
            />
            {rootAppearance?.emoji ? <span aria-hidden="true">{rootAppearance.emoji}</span> : <RootIcon size={12} aria-hidden="true" style={{ color: rootAppearance?.color || 'var(--accent-color)' }} className="shrink-0" />}
            <span className="truncate">{rootFolderName}</span>
          </button>
          {openPicker === rootAppearanceKey && <FolderIconPicker anchor={pickerAnchor} value={rootAppearance} onClose={() => setOpenPicker(null)} onChange={value => {
            updateFolderAppearance(rootKey, '/', value);
          }} />}
        </div>

        <div
          aria-hidden={!rootExpanded}
          {...(!rootExpanded ? { inert: '' } : {})}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
            rootExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
          }`}
        >
          <div className="overflow-hidden">
            <div role="tree" aria-label="Notes folders">
              {tree?.folders.flatMap(rootNode => rootNode.children.map(child => renderFolderNode(child, 0)))}
              {tree && (
                <div className="select-none">
                  <div
                    role="treeitem"
                    tabIndex={0}
                    data-folder-path={ROOT_NOTES_FOLDER}
                    aria-label="Uncategorized"
                    aria-selected={selectedFolder === ROOT_NOTES_FOLDER}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelectFolder(ROOT_NOTES_FOLDER); }
                      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                        moveTreeItemFocus(event);
                      }
                    }}
                    onClick={() => onSelectFolder(ROOT_NOTES_FOLDER)}
                    onContextMenu={(e) => tree.rootPath && handleFolderContextMenu(tree.rootPath, 'Uncategorized', true, e, ROOT_NOTES_FOLDER)}
                    onDragOver={(e) => handleDragOver(ROOT_NOTES_FOLDER, e)}
                    onDragLeave={(e) => handleDragLeave(ROOT_NOTES_FOLDER, e)}
                    onDrop={(e) => tree.rootPath && handleDrop(tree.rootPath, false, e)}
                    style={{ paddingInlineStart: '8px' }}
                    className={`folder-item group relative flex items-center justify-between gap-2 pe-2.5 py-[7px] rounded-[9px] text-[13px] cursor-pointer transition-colors ${
                      dragOverTarget === ROOT_NOTES_FOLDER
                        ? 'ring-2 ring-[var(--accent-color)] bg-[var(--card-active)]'
                        : selectedFolder === ROOT_NOTES_FOLDER
                        ? 'bg-[var(--sidebar-selected)] text-[var(--text-primary)] font-medium'
                        : 'text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span className="w-3.5 shrink-0" aria-hidden="true" />
                      {notesAppearance?.emoji ? <span aria-hidden="true" className="w-[15px] text-center text-[13px] leading-none shrink-0">{notesAppearance.emoji}</span> :
                        <NotesIcon size={15} aria-hidden="true" style={{ color: notesAppearance?.color || 'var(--accent-color)' }} className="shrink-0 transition-transform duration-150" />}
                      <span className="truncate text-start" dir="auto">Uncategorized</span>
                    </div>

                    <span className="text-[11px] text-[var(--text-secondary)] font-normal tabular-nums shrink-0">{rootNotesCount}</span>
                    {openPicker === notesAppearanceKey && <FolderIconPicker anchor={pickerAnchor} value={notesAppearance} onClose={() => setOpenPicker(null)} onChange={value => {
                      updateFolderAppearance(rootKey, ROOT_NOTES_FOLDER, value);
                    }} />}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Footer Controls: New Folder, Switch Vault & Settings */}
      <div className="pt-2 border-t border-[var(--border-subtle)] px-0.5 flex items-center justify-between gap-1 text-xs text-[var(--text-secondary)]">
        <button
          type="button"
          onClick={() => {
            if (tree?.rootPath) {
              setDialogState({
                isOpen: true,
                mode: 'newFolder',
                parentPath: tree.rootPath,
                initialValue: '',
                title: 'New Folder'
              });
            }
          }}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-[var(--text-primary)] transition-colors text-[12px] font-medium min-w-0"
          title="New Folder…"
          aria-label="New folder"
        >
          <FolderPlus size={14} strokeWidth={1.75} className="text-[var(--accent-color)] shrink-0" />
          <span className="truncate">New Folder</span>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onOpenFolderDialog}
            className="p-1.5 rounded-full hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-[var(--text-primary)] transition-colors"
            title={`Switch notes folder (${rootFolderName})`}
            aria-label="Open notes folder"
          >
            <Folder size={14} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onOpenAppearance}
            className="p-1.5 rounded-full hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-[var(--text-primary)] transition-colors"
            title="Settings (⌘,)"
            aria-label="Settings"
          >
            <Sliders size={14} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Folder Create & Rename Modal Dialog */}
      <FolderDialog
        state={dialogState}
        onClose={() => setDialogState(prev => ({ ...prev, isOpen: false }))}
        onConfirm={handleDialogConfirm}
      />
      </div>
    </aside>
  );
};
