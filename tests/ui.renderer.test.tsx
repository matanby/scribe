import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import { Popover } from '../src/components/Popover';
import { LinkEditor } from '../src/components/LinkEditor';
import { NoteList } from '../src/components/NoteList';
import { Titlebar } from '../src/components/Titlebar';
import { AppearanceModal } from '../src/components/AppearanceModal';
import { Sidebar } from '../src/components/Sidebar';
import { NoteInfo } from '../src/components/NoteInfo';
import {
  ROOT_NOTES_FOLDER,
  TRASH_FOLDER,
  isRootNote,
  countRootNotes,
  noteMatchesFolder,
  folderDisplayName,
  isValidSelectedFolder
} from '../src/utils/folders';
import { NotesTree } from '../src/types';
import { createPortal } from 'react-dom';
import { runWritingTests } from './writing.renderer.test';
import { caretCoords, selectionRect } from '../src/utils/caretCoords';

// Isolated component checks; these never open a visible window or touch user notes.
(window as any).runUIPolishTests = async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const results: string[] = [];
  const check = (name: string, condition: unknown) => {
    if (!condition) throw new Error(name);
    results.push(name);
  };
  const host = document.createElement('div');
  const outside = document.createElement('button');
  outside.textContent = 'Outside';
  document.body.append(host, outside);
  const root = createRoot(host);
  const render = async (element: React.ReactNode) => { await act(async () => { root.render(element); }); };
  const click = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); }); };
  const key = async (element: Element, value: string) => { await act(async () => { element.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true })); }); };
  const fill = async (element: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const listProps: React.ComponentProps<typeof NoteList> = {
    currentFolder: 'All Notes', showFolderLabels: false, onNewNote: () => {},
    isSearching: false, searchError: false, searchScope: 'all', onSearchScopeChange: () => {},
    canSearchFolder: false, onClearSearch: () => {}, compact: false, onToggleCompact: () => {},
    notes: [], selectedNoteId: null, onSelectNote: () => {}, onEditNote: () => {}, onDeleteNote: () => {},
    sortMode: 'date-edited-desc', onSortChange: () => {}, pinnedIds: new Set(), onTogglePin: () => {}
  };
  host.style.width = '320px';
  const textWidth = (element: Element) => {
    const range = document.createRange(); range.selectNodeContents(element);
    return range.getBoundingClientRect().width;
  };
  for (const [title, term] of [['מחשבות', 'מחש'], ['מחשבות', 'שב'], ['thoughtful', 'thought'], ['Mississippi', 'iss'], ['מחשבות about Monday', 'about']]) {
    const note = { id: 'example', filePath: '/example.md', fileName: 'example.md', title, snippet: title, folder: '/', modifiedAt: Date.now(), createdAt: Date.now() };
    await render(<NoteList {...listProps} notes={[note]} searchQuery="" />);
    const width = textWidth(host.querySelector('.note-list-row h3')!);
    await render(<NoteList {...listProps} notes={[note]} searchQuery={term} />);
    const highlighted = host.querySelector('.note-list-row h3')!;
    check(`search preserves word spacing: ${title} / ${term}`, highlighted.textContent === title && Math.abs(textWidth(highlighted) - width) < .5);
  }
  await render(null);
  let zoomRequests = 0;
  (window as any).scribeAPI = { titleBarDoubleClick: async () => { zoomRequests++; } };
  await render(<Titlebar currentFolder="All Notes" searchQuery="" onSearchChange={() => {}} onSearchSubmit={() => {}}
    onNewNote={() => {}} onSelectFolder={() => {}} isSaving={false} lastSavedText="Saved" isDark={false} onToggleTheme={() => {}}
    showSidebar={true} onToggleSidebar={() => {}} libraryWidth={420} toolbarRef={() => {}} />);
  const header = host.querySelector('header')!;
  const doubleClick = async (element: Element) => { await act(async () => { element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0 })); }); };
  await doubleClick(header);
  check('title-bar background requests native window zoom', zoomRequests === 1);
  await doubleClick(host.querySelector('input')!);
  await doubleClick(host.querySelector('button')!);
  check('double-clicking search and toolbar controls does not zoom the window', zoomRequests === 1);
  const slot = host.querySelector('#editor-toolbar-slot')!;
  const PortalProbe = () => createPortal(<span data-testid="portal-background">Toolbar background</span>, slot);
  const portalHost = document.createElement('div'); document.body.append(portalHost);
  const portalRoot = createRoot(portalHost);
  await act(async () => { portalRoot.render(<PortalProbe />); });
  await doubleClick(slot.querySelector('span')!);
  check('title-bar zoom covers content from a separate React portal', zoomRequests === 2);
  await act(async () => { portalRoot.unmount(); }); portalHost.remove();
  await render(null);
  let mockZoom = 1;
  (window as any).scribeAPI = {
    getZoomFactor: async () => mockZoom,
    zoomIn: async () => { mockZoom = Math.min(1.5, Math.round((mockZoom + 0.1) * 100) / 100); return mockZoom; },
    zoomOut: async () => { mockZoom = Math.max(0.7, Math.round((mockZoom - 0.1) * 100) / 100); return mockZoom; },
    resetZoom: async () => { mockZoom = 1; return mockZoom; },
    onZoomChanged: () => () => {},
    getShortcutSettings: async () => ({
      config: { command: true, control: true, alt: true, shift: false, key: 'N' },
      defaultConfig: { command: true, control: true, alt: true, shift: false, key: 'N' },
      available: true,
      label: '⌃⌥⌘N',
      isMac: true
    }),
    onShortcutsChanged: () => () => {}
  };
  let appearanceSettings: React.ComponentProps<typeof AppearanceModal>['settings'] = { accentColor: '#EAB308', fontFamily: 'sans', fontSize: 'normal', themeMode: 'system', smartTypography: true, autoSortTasks: false };
  const renderAppearance = () => render(<AppearanceModal isOpen={true} onClose={() => {}} settings={appearanceSettings} onUpdateSettings={patch => { appearanceSettings = { ...appearanceSettings, ...patch }; }} />);
  await renderAppearance();
  check('settings displays the initial 14px note font size', document.querySelector('[aria-label="Reset note font size"]')?.textContent === '14px');
  await click(document.querySelector('[aria-label="Increase note font size"]')!);
  await renderAppearance();
  check('increasing note font size updates to 15px', document.querySelector('[aria-label="Reset note font size"]')?.textContent === '15px');
  await click(document.querySelector('[aria-label="Reset note font size"]')!);
  await renderAppearance();
  check('resetting note font size returns to 14px', document.querySelector('[aria-label="Reset note font size"]')?.textContent === '14px');
  check('settings displays the initial 100% interface zoom', document.querySelector('[aria-label="Reset zoom to actual size"]')?.textContent === '100%');
  await click(document.querySelector('[aria-label="Zoom in"]')!);
  check('zooming in updates interface zoom to 110%', document.querySelector('[aria-label="Reset zoom to actual size"]')?.textContent === '110%');
  await click(document.querySelector('[aria-label="Zoom out"]')!);
  await click(document.querySelector('[aria-label="Zoom out"]')!);
  check('zooming out updates interface zoom to 90%', document.querySelector('[aria-label="Reset zoom to actual size"]')?.textContent === '90%');
  await click(document.querySelector('[aria-label="Reset zoom to actual size"]')!);
  check('resetting interface zoom returns to 100%', document.querySelector('[aria-label="Reset zoom to actual size"]')?.textContent === '100%');
  await render(null);
  await render(<><Popover label="Menu A" trigger={<span>A</span>}>
    {close => <><button onClick={close}>First action</button><button onClick={close}>Second action</button></>}
  </Popover><Popover label="Menu B" trigger={<span>B</span>}>{close => <button onClick={close}>Other action</button>}</Popover></>);
  const triggerA = host.querySelector('[aria-label="Menu A"]')!;
  const triggerB = host.querySelector('[aria-label="Menu B"]')!;
  await click(triggerA);
  check('opening a menu focuses its first action', document.activeElement?.textContent === 'First action');
  await key(document.activeElement!, 'ArrowDown');
  check('arrow navigation moves to the next menu action', document.activeElement?.textContent === 'Second action');
  await key(document.activeElement!, 'Escape');
  check('Escape closes the menu and restores its trigger', !document.querySelector('[role="dialog"]') && document.activeElement === triggerA);
  await click(triggerA); await click(triggerB);
  check('only the most recently opened menu remains', document.querySelectorAll('[role="dialog"]').length === 1 && document.querySelector('[role="dialog"]')?.getAttribute('aria-label') === 'Menu B');
  await act(async () => { outside.focus(); });
  check('tabbing outside dismisses a menu', !document.querySelector('[role="dialog"]'));

  const editorHost = document.createElement('div');
  document.body.append(editorHost);
  const editor = new Editor({ element: editorHost, extensions: [StarterKit, Link.configure({ openOnClick: false })], content: '<p>Start useful words finish</p>' });
  let closed = 0;
  let serial = 0;
  const openLink = async () => render(<LinkEditor key={++serial} editor={editor} anchor={{ left: 120, top: 80, bottom: 100 }} onClose={() => { closed++; }} />);
  const submit = async () => { await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };
  const linkedText = () => {
    let value = '';
    editor.state.doc.descendants(node => { if (node.isText && node.marks.some(mark => mark.type.name === 'link')) value += node.text; });
    return value;
  };
  editor.commands.setTextSelection({ from: 7, to: 19 });
  await openLink();
  check('link panel focuses and labels its address field', document.activeElement === document.querySelector('#link-address'));
  await fill(document.querySelector('#link-address')!, 'example.com/notes');
  // A transaction while the panel is open must not move the link onto other words.
  editor.commands.insertContentAt(1, 'Before ');
  await submit();
  check('link insertion preserves the selected words through intervening edits', linkedText() === 'useful words' && editor.getText() === 'Before Start useful words finish');
  check('typed web domains receive a scheme', editor.getHTML().includes('href="https://example.com/notes"'));
  check('saving a link closes its panel', closed === 1);

  editor.commands.setTextSelection(16);
  editor.commands.extendMarkRange('link');
  await openLink();
  check('editing a link loads its existing address', (document.querySelector('#link-address') as HTMLInputElement).value === 'https://example.com/notes');
  await fill(document.querySelector('#link-address')!, 'javascript:alert(1)');
  await submit();
  check('unsafe link input gives an error and leaves the note intact', !!document.querySelector('[role="alert"]') && !editor.getHTML().includes('javascript:') && closed === 1);
  await fill(document.querySelector('#link-address')!, 'https://example.org/updated');
  await submit();
  check('editing changes the address without replacing the label', linkedText() === 'useful words' && editor.getHTML().includes('https://example.org/updated'));
  editor.commands.setTextSelection(16); editor.commands.extendMarkRange('link');
  await openLink();
  await click(document.querySelector('[aria-label="Remove link"]')!);
  check('removing a link preserves its text', linkedText() === '' && editor.getText().includes('useful words'));
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  await openLink();
  await fill(document.querySelector('#link-address')!, '../Other.md');
  await submit();
  check('relative Markdown links remain relative', editor.getHTML().includes('href="../Other.md"'));
  await openLink();
  const beforeEscape = closed;
  await key(document.querySelector('#link-address')!, 'Escape');
  check('Escape dismisses link editing without changing content', closed === beforeEscape + 1 && editor.getText().includes('useful words'));

  // Folder helper unit checks
  const rootNote = { id: '/vault/Loose.md', filePath: '/vault/Loose.md', fileName: 'Loose.md', title: 'Loose', snippet: '', folder: '/', modifiedAt: 1, createdAt: 1 };
  const literalUncategorizedSubfolderNote = { id: '/vault/Uncategorized/Sub.md', filePath: '/vault/Uncategorized/Sub.md', fileName: 'Sub.md', title: 'Sub', snippet: '', folder: 'Uncategorized', modifiedAt: 1, createdAt: 1 };
  const workNote = { id: '/vault/Work/Plan.md', filePath: '/vault/Work/Plan.md', fileName: 'Plan.md', title: 'Plan', snippet: '', folder: 'Work', modifiedAt: 1, createdAt: 1 };
  check('isRootNote identifies root notes only', isRootNote(rootNote) && isRootNote({ folder: '' }) && !isRootNote(literalUncategorizedSubfolderNote) && !isRootNote(workNote));
  check('countRootNotes excludes subfolder notes', countRootNotes([rootNote, literalUncategorizedSubfolderNote, workNote]) === 1);
  check('noteMatchesFolder keeps ROOT_NOTES_FOLDER distinct from a subfolder named Uncategorized',
    noteMatchesFolder(rootNote, ROOT_NOTES_FOLDER) &&
    !noteMatchesFolder(literalUncategorizedSubfolderNote, ROOT_NOTES_FOLDER) &&
    !noteMatchesFolder(rootNote, 'Uncategorized') &&
    noteMatchesFolder(literalUncategorizedSubfolderNote, 'Uncategorized') &&
    noteMatchesFolder(rootNote, '') &&
    !noteMatchesFolder(rootNote, TRASH_FOLDER));
  check('folderDisplayName formats smart views and folder paths',
    folderDisplayName('') === 'All Notes' &&
    folderDisplayName(ROOT_NOTES_FOLDER) === 'Uncategorized' &&
    folderDisplayName(TRASH_FOLDER) === 'Recently Deleted' &&
    folderDisplayName('Work/Projects', false) === 'Projects' &&
    folderDisplayName('Work/Projects', true) === 'Work/Projects');

  const sampleTree: NotesTree = {
    rootPath: '/vault',
    folders: [{
      name: 'Notes',
      path: '/vault',
      relativePath: '',
      noteCount: 3,
      children: [{ name: 'Work', path: '/vault/Work', relativePath: 'Work', noteCount: 2, children: [] }]
    }],
    allNotes: [rootNote, workNote, { ...workNote, id: '/vault/Work/Two.md', filePath: '/vault/Work/Two.md', fileName: 'Two.md', title: 'Two' }],
    trashNotes: [],
    trashCount: 0
  };
  check('isValidSelectedFolder validates special views and real folders',
    isValidSelectedFolder('', sampleTree.folders) &&
    isValidSelectedFolder(ROOT_NOTES_FOLDER, sampleTree.folders) &&
    isValidSelectedFolder(TRASH_FOLDER, sampleTree.folders) &&
    isValidSelectedFolder('Work', sampleTree.folders) &&
    !isValidSelectedFolder('Missing', sampleTree.folders));

  // TipTap returns focus to the editor on the next animation frame after the link panel
  // closes. Let that happen now, or it lands in the middle of the focus checks below.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  editor.commands.blur();

  (window as any).scribeAPI = {
    ...(window as any).scribeAPI,
    loadFolderAppearances: async () => ({}),
    saveFolderAppearances: async () => {}
  };
  let selectedFolderArg = '';
  let movedNoteArgs: [string, string] | null = null;
  const renderSidebar = (treeData: NotesTree, currentFolder: string) => render(
    <Sidebar
      tree={treeData}
      selectedFolder={currentFolder}
      onSelectFolder={path => { selectedFolderArg = path; }}
      allNotesCount={treeData.allNotes.length}
      onOpenFolderDialog={() => {}}
      onOpenAppearance={() => {}}
      onMoveNote={(filePath, target) => { movedNoteArgs = [filePath, target]; }}
    />
  );

  await renderSidebar(sampleTree, '');
  const treeItems = Array.from(host.querySelectorAll<HTMLElement>('[role="tree"] [role="treeitem"]'));
  check('default Uncategorized row renders at bottom of folder tree with root-only count',
    treeItems.length === 2 &&
    treeItems[0].dataset.folderPath === 'Work' &&
    treeItems[1].dataset.folderPath === ROOT_NOTES_FOLDER &&
    treeItems[1].textContent?.includes('Uncategorized') &&
    treeItems[1].textContent?.includes('1') &&
    !treeItems[1].textContent?.includes('3'));

  await click(treeItems[1]);
  check('clicking Uncategorized row selects ROOT_NOTES_FOLDER', selectedFolderArg === ROOT_NOTES_FOLDER);
  await renderSidebar(sampleTree, ROOT_NOTES_FOLDER);
  const selectedNotesRow = host.querySelector<HTMLElement>(`[data-folder-path="${ROOT_NOTES_FOLDER}"]`)!;
  check('selected Uncategorized row sets aria-selected', selectedNotesRow.getAttribute('aria-selected') === 'true');

  selectedNotesRow.focus();
  const startFocused = document.activeElement === selectedNotesRow;
  await key(selectedNotesRow, 'ArrowUp');
  const workRow = host.querySelector<HTMLElement>('[data-folder-path="Work"]')!;
  check('ArrowUp from Uncategorized focuses last subfolder' + (document.activeElement === workRow ? '' : ` (focus on ${document.activeElement?.outerHTML.slice(0, 160)}; rows ${Array.from(host.querySelectorAll('[role="treeitem"]')).map(row => (row.getAttribute('data-folder-path') ?? '?') + (row.closest('[aria-hidden="true"]') ? '(hidden)' : '')).join(', ')}; start had focus ${String(startFocused)})`), document.activeElement === workRow);
  await key(workRow, 'ArrowDown');
  check('ArrowDown from last subfolder returns focus to Uncategorized', document.activeElement === selectedNotesRow);

  await act(async () => {
    const dt = new DataTransfer();
    dt.setData('text/plain', '/vault/Work/Plan.md');
    selectedNotesRow.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  check('dropping a note onto Uncategorized moves it to vault root', movedNoteArgs?.[0] === '/vault/Work/Plan.md' && movedNoteArgs?.[1] === '/vault');

  const noRootNotesTree: NotesTree = {
    rootPath: '/vault-empty',
    folders: [{ name: 'Notes', path: '/vault-empty', relativePath: '', noteCount: 0, children: [] }],
    allNotes: [],
    trashNotes: [],
    trashCount: 0
  };
  await renderSidebar(noRootNotesTree, '');
  const emptyNotesRow = host.querySelector<HTMLElement>(`[data-folder-path="${ROOT_NOTES_FOLDER}"]`);
  check('Uncategorized row stays visible with count 0 even with no subfolders or root notes',
    !!emptyNotesRow && emptyNotesRow.textContent?.includes('0') && !host.textContent?.includes('No subfolders'));

  let noteInfoFolder = '';
  await render(<NoteInfo note={rootNote} wordCount={5} onSelectFolder={folder => { noteInfoFolder = folder; }} />);
  await click(host.querySelector('[aria-label="Note information"]')!);
  const noteInfoBtn = document.querySelector<HTMLButtonElement>('button[title="Go to Uncategorized"]');
  check('NoteInfo displays Uncategorized for root notes', !!noteInfoBtn && noteInfoBtn.textContent?.includes('Uncategorized'));
  await click(noteInfoBtn!);
  check('NoteInfo navigates root note to ROOT_NOTES_FOLDER', noteInfoFolder === ROOT_NOTES_FOLDER);

  // WebKit reports a zero box at the end of right-to-left text; anything anchored there
  // (the formatting toolbar, keeping the caret in view) must still land on the text.
  const rtlHost = document.createElement('div');
  rtlHost.style.width = '600px';
  document.body.append(rtlHost);
  const rtlEditor = new Editor({ element: rtlHost, extensions: [StarterKit], content: '<p dir="rtl">לשלוח להורים פרטי טיסה</p>' });
  const rtlView = rtlEditor.view;
  const paragraphBox = rtlView.dom.querySelector('p')!.getBoundingClientRect();
  const textEnd = rtlEditor.state.doc.firstChild!.nodeSize - 1;
  const realCoords = rtlView.coordsAtPos.bind(rtlView);
  (rtlView as any).coordsAtPos = (pos: number, side?: number) => pos === textEnd ? { left: 0, right: 0, top: 0, bottom: 0 } : realCoords(pos, side);
  const endCaret = caretCoords(rtlView, textEnd, -1);
  const startCaret = caretCoords(rtlView, 1);
  check('Caret at the end of Hebrew text is measured on its line, not the window corner',
    endCaret.top >= paragraphBox.top - 1 && endCaret.bottom <= paragraphBox.bottom + 1 && endCaret.left > paragraphBox.left && endCaret.left < startCaret.left);
  const box = selectionRect(rtlView, 1, textEnd);
  check('Toolbar anchor for a Hebrew selection spans the selected words',
    box.top >= paragraphBox.top - 1 && box.left > paragraphBox.left && box.right <= paragraphBox.right + 1 && box.width > 50);
  rtlEditor.destroy(); rtlHost.remove();

  await act(async () => { root.unmount(); });
  editor.destroy(); host.remove(); outside.remove(); editorHost.remove();
  results.push(...await runWritingTests());
  return results;
};
