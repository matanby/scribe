import React, { useEffect, useLayoutEffect, useState, useRef, useCallback, lazy, Suspense } from 'react';
import { useEditor, EditorContent, ReactNodeViewRenderer } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { createLowlight, common } from 'lowlight';
import { CodeBlockComponent } from './CodeBlockComponent';
import TaskList from '@tiptap/extension-task-list';
import taskListPlugin from 'markdown-it-task-lists';
import markPlugin from 'markdown-it-mark';
import { CustomTaskItem } from '../extensions/CustomTaskItem';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import Highlight from '@tiptap/extension-highlight';
import Underline from '@tiptap/extension-underline';
import { ResizableImage } from '../extensions/ResizableImage';
import { Attachment } from '../extensions/Attachment';
import { DirectionMarkdown } from '../extensions/DirectionMarkdown';
import { BiDiExtension } from '../extensions/BiDiExtension';
import { CleanBackspaceExtension } from '../extensions/CleanBackspaceExtension';
import { WordDeleteExtension } from '../extensions/WordDeleteExtension';
import { EditingKeys } from '../extensions/EditingKeys';
import { PointerSelection } from '../extensions/PointerSelection';
import { InlineCode, NoteLink, SmartTypography } from '../extensions/InlineMarks';
import { MarkdownFidelity, RawHtmlBlock, RawHtmlInline } from '../extensions/MarkdownFidelity';
import { ListKeyboard } from '../extensions/ListKeyboard';
import { SearchReplaceExtension } from '../extensions/SearchReplaceExtension';
import { CalloutExtension } from '../extensions/CalloutExtension';
import { CollapsibleHeadingsExtension } from '../extensions/CollapsibleHeadingsExtension';
import { MathExtension } from '../extensions/MathExtension';
import { BubbleMenu } from './BubbleMenu';
import { FormattingBar } from './FormattingBar';
import { LinkEditor, LinkAnchor } from './LinkEditor';
import { FLUSH_NOTE_EVENT, FlushNoteRequest } from '../utils/flushNote';
import { keepCaretComfortable } from '../utils/caretVisibility';
import { caretCoords } from '../utils/caretCoords';
import { keepOrderedTaskText, restoreEmptyTaskItems, splitMixedTaskLists } from '../utils/markdownTasks';
import { readPosition, savePosition } from '../utils/session';
import { NoteInfo } from './NoteInfo';
import { TableControls } from './TableControls';
import { SlashMenu } from './SlashMenu';
import { FindReplaceBar } from './FindReplaceBar';
import { getTableInfo } from '../utils/tableUtils';
import { NoteFocusRequest, NoteMeta, SaveResult } from '../types';
import { FileText, AlertTriangle } from 'lucide-react';
import { showMessage } from '../utils/dialogs';
import { formatTime } from '../utils/dateTime';
import '../utils/markdownSerializerSpeed';

const NoteHistory = lazy(() => import('./NoteHistory').then(module => ({ default: module.NoteHistory })));

const lowlight = createLowlight(common);

// Save once typing pauses for a second, and at least every five seconds of steady
// typing, rather than at every short pause: each save rewrites the file, which a synced
// notes folder (iCloud, Google Drive) then uploads again.
const AUTOSAVE_DEBOUNCE_MS = 1000;
const AUTOSAVE_MAX_WAIT_MS = 5000;

interface EditorProps {
  toolbarTarget?: HTMLElement | null;
  documentMode?: boolean;
  note: NoteMeta | null;
  onSave: (filePath: string, markdown: string, expectedMarkdown: string) => Promise<SaveResult>;
  onRename: (filePath: string, newTitle: string, focusBody?: boolean) => Promise<void>;
  onSelectFolder?: (folderPath: string) => void;
  setIsSaving: (saving: boolean) => void;
  setLastSavedText: (text: string) => void;
  externalChangeToken?: number;
  searchQuery?: string;
  smartTypography?: boolean;
  autoSortTasks?: boolean;
  focusRequest?: NoteFocusRequest | null;
  onFocusRequestHandled?: (requestId: number) => void;
  onScrolledChange?: (scrolled: boolean) => void;
}

interface TipTapNoteEditorProps {
  toolbarTarget?: HTMLElement | null;
  documentMode?: boolean;
  note: NoteMeta;
  initialMarkdown: string;
  onSave: (filePath: string, markdown: string, expectedMarkdown: string) => Promise<SaveResult>;
  onRename: (filePath: string, newTitle: string, focusBody?: boolean) => Promise<void>;
  onSelectFolder?: (folderPath: string) => void;
  setIsSaving: (saving: boolean) => void;
  setLastSavedText: (text: string) => void;
  externalChangeToken?: number;
  searchQuery?: string;
  smartTypography?: boolean;
  autoSortTasks?: boolean;
  focusRequest?: NoteFocusRequest | null;
  onFocusRequestHandled?: (requestId: number) => void;
  onScrolledChange?: (scrolled: boolean) => void;
}

/**
 * Writes a pasted or dropped image into the vault's assets folder and links to it.
 *
 * Inlining these as base64 data URLs (as this used to) grew the .md file by megabytes per
 * screenshot and made the note unreadable in any other markdown editor.
 */
async function insertFiles(view: any, files: File[], noteFilePath: string, dropPos: number | null, editor: any) {
  const bookmark = view.state.selection.getBookmark();
  let position = dropPos;
  const map = ({ transaction }: any) => {
    if (position !== null) position = transaction.mapping.map(position);
  };
  // Mapping belongs to this editor instance, so edits during a large-file write stay safe.
  let mappedBookmark = bookmark;
  const track = ({ transaction }: any) => { map({ transaction }); mappedBookmark = mappedBookmark.map(transaction.mapping); };
  editor?.on('transaction', track);
  try {
    for (const file of files) {
      const buffer = await file.arrayBuffer();
      const { assetUrl } = await window.scribeAPI.saveAttachment({ noteFilePath, fileName: file.name || 'pasted-image.png', data: new Uint8Array(buffer) });
      if (view.isDestroyed) return;
      const node = file.type.startsWith('image/')
        ? view.state.schema.nodes.image.create({ src: assetUrl, alt: file.name })
        : view.state.schema.nodes.attachment.create({ href: assetUrl, name: file.name || 'Attachment', size: file.size });
      const tr = view.state.tr;
      if (position === null) tr.setSelection(mappedBookmark.resolve(tr.doc)).replaceSelectionWith(node);
      else tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(position, tr.doc.content.size)))).replaceSelectionWith(node);
      view.dispatch(tr);
      position = tr.selection.to;
    }
  } catch (error: any) {
    console.error('Failed to attach files:', error);
    void showMessage('Could not attach file', error.message || 'The file could not be saved into the notes folder.', 'error');
  } finally { editor?.off('transaction', track); }
}

/**
 * Replaces the document with content from disk while doing as little damage as possible
 * to what the user is looking at. `emitUpdate: false` is important: without it this would
 * be indistinguishable from a user edit and would immediately be saved back.
 */
function applyExternalContent(editor: any, markdown: string) {
  const previousSelection = editor.state.selection;
  const scroller = editor.view.dom.closest('.overflow-y-auto') as HTMLElement | null;
  const scrollTop = scroller?.scrollTop ?? 0;

  // `false` maps to preventUpdate, so this does not look like a user edit and will not
  // schedule a save of content we just read.
  editor.commands.setContent(markdown, false);

  const maxPos = Math.max(0, editor.state.doc.content.size - 1);
  try {
    editor.commands.setTextSelection({
      from: Math.min(previousSelection.from, maxPos),
      to: Math.min(previousSelection.to, maxPos)
    });
  } catch {
    // Document shape changed too much to map the old selection; leave the default.
  }

  if (scroller) scroller.scrollTop = scrollTop;
}

const TipTapNoteEditor: React.FC<TipTapNoteEditorProps> = ({
  toolbarTarget,
  note,
  documentMode = false,
  initialMarkdown,
  onSave,
  onRename,
  onSelectFolder,
  setIsSaving,
  setLastSavedText,
  externalChangeToken,
  searchQuery,
  smartTypography = true,
  autoSortTasks = false,
  focusRequest,
  onFocusRequestHandled,
  onScrolledChange
}) => {
  const [title, setTitle] = useState(note.title);
  const [linkAnchor, setLinkAnchor] = useState<LinkAnchor | null>(null);
  const closeLink = useCallback(() => setLinkAnchor(null), []);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const onScrolledChangeRef = useRef(onScrolledChange);
  onScrolledChangeRef.current = onScrolledChange;
  const lastScrolledRef = useRef(false);

  const resizeTitle = useCallback(() => {
    const el = titleInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    resizeTitle();
  }, [title, resizeTitle]);

  useEffect(() => {
    const el = titleInputRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(resizeTitle);
    observer.observe(el);
    return () => observer.disconnect();
  }, [resizeTitle]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const positionRestored = useRef(false);
  const initialPosition = useRef(readPosition(note.filePath));
  const lastPosition = useRef(initialPosition.current || { from: 1, to: 1, scroll: 0 });
  const [tableInsertTrigger, setTableInsertTrigger] = useState(0);
  const [isFindOpen, setIsFindOpen] = useState(false);
  const [showReplaceMode, setShowReplaceMode] = useState(false);
  const [findTrigger, setFindTrigger] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflictMarkdown, setConflictMarkdown] = useState<string | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const resolvingConflictRef = useRef(false);
  const conflictRef = useRef<string | null>(null);
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const editRevisionRef = useRef(0);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  // When the oldest edit not yet on disk was made; bounds how long steady typing waits.
  const firstUnsavedEditRef = useRef<number | null>(null);

  // Everything the debounced save needs is read through refs. TipTap builds its options
  // object once, so reading props directly inside onUpdate would pin first-render values.
  const editorRef = useRef<any>(null);
  const openLink = useCallback(() => {
    const current = editorRef.current;
    if (!current || current.isDestroyed) return;
    if (current.isActive('link')) current.commands.extendMarkRange('link');
    const from = caretCoords(current.view, current.state.selection.from);
    setLinkAnchor({ left: from.left, top: from.top, bottom: from.bottom });
  }, []);
  const isDirtyRef = useRef(false);
  // What we believe is currently on disk. Serializing the editor and comparing that
  // instead would report a difference for every cosmetic normalisation the markdown
  // round-trip performs, and would pop a conflict prompt on notes nobody touched.
  const lastSyncedMarkdownRef = useRef(initialMarkdown);
  const notePathRef = useRef(note.filePath);
  notePathRef.current = note.filePath;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const setIsSavingRef = useRef(setIsSaving);
  setIsSavingRef.current = setIsSaving;
  const setLastSavedTextRef = useRef(setLastSavedText);
  setLastSavedTextRef.current = setLastSavedText;

  const pauseForConflict = useCallback((markdown: string) => {
    conflictRef.current = markdown;
    setConflictMarkdown(markdown);
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = null;
    setIsSavingRef.current(false);
    setLastSavedTextRef.current('Review changes');
  }, []);

  const performSave = useCallback(async () => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = null;
    // Serialize saves, including explicit Save/blur/rename flushes during an autosave.
    while (saveInFlightRef.current) await saveInFlightRef.current;
    if (conflictRef.current !== null) return;
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed || !isDirtyRef.current) return;
    let markdown: string;
    try { markdown = editor.storage.markdown.getMarkdown(); }
    catch {
      setSaveError('The editor could not prepare your content for saving.');
      setIsSavingRef.current(false);
      setLastSavedTextRef.current("Couldn't save");
      return;
    }
    if (!markdown.trim() && !editor.isEmpty) {
      setIsSavingRef.current(false);
      setSaveError('The editor could not prepare your content for saving.');
      setLastSavedTextRef.current("Couldn't save");
      return;
    }
    const revision = editRevisionRef.current;
    firstUnsavedEditRef.current = null;
    setIsSavingRef.current(true);
    const save = (async () => {
      try {
        const result = await onSaveRef.current(notePathRef.current, markdown, lastSyncedMarkdownRef.current);
        if (result.conflict) { pauseForConflict(result.markdown); return; }
        lastSyncedMarkdownRef.current = result.markdown;
        isDirtyRef.current = revision !== editRevisionRef.current;
        setSaveError(null);
        if (conflictRef.current !== null) return;
        setIsSavingRef.current(false);
        setLastSavedTextRef.current(`Saved ${formatTime(Date.now())}`);
      } catch (err: any) {
        isDirtyRef.current = true;
        setIsSavingRef.current(false);
        setSaveError(err?.message?.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') || 'Failed to save file');
        setLastSavedTextRef.current("Couldn't save");
      }
    })();
    const tracked = save.finally(() => {
      if (saveInFlightRef.current === tracked) saveInFlightRef.current = null;
    });
    saveInFlightRef.current = tracked;
    await tracked;
  }, [pauseForConflict]);

  useEffect(() => {
    setIsSavingRef.current(false);
    setLastSavedTextRef.current('Saved');
  }, []);

  const performSaveRef = useRef(performSave);
  performSaveRef.current = performSave;

  useEffect(() => {
    const handler = (event: Event) => {
      const request = (event as CustomEvent<FlushNoteRequest>).detail;
      if (request.filePath !== notePathRef.current) return;
      request.pending.push((async () => {
        await performSaveRef.current();
        if (isDirtyRef.current) throw new Error('Could not save your latest changes. Retry saving before deleting this note.');
      })());
    };
    window.addEventListener(FLUSH_NOTE_EVENT, handler);
    return () => window.removeEventListener(FLUSH_NOTE_EVENT, handler);
  }, []);

  useEffect(() => {
    const open = async () => {
      if (document.querySelector('[aria-modal="true"]')) return;
      await performSaveRef.current();
      if (!isDirtyRef.current) setHistoryOpen(true);
    };
    window.addEventListener('scribe:open-history', open);
    const unsubscribe = window.scribeAPI.onMenuEvent('menu:documentHistory', () => { void open(); });
    return () => { window.removeEventListener('scribe:open-history', open); unsubscribe(); };
  }, []);

  const scheduleSave = useCallback(() => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    if (conflictRef.current !== null) return;
    const now = Date.now();
    firstUnsavedEditRef.current ??= now;
    const delay = Math.max(0, Math.min(AUTOSAVE_DEBOUNCE_MS, firstUnsavedEditRef.current + AUTOSAVE_MAX_WAIT_MS - now));
    saveTimeoutRef.current = setTimeout(() => {
      firstUnsavedEditRef.current = null;
      void performSaveRef.current();
    }, delay);
  }, []);

  const scheduleSaveRef = useRef(scheduleSave);
  scheduleSaveRef.current = scheduleSave;

  const openFind = (replace: boolean) => {
    if (document.querySelector('[aria-modal="true"]')) return;
    setShowReplaceMode(replace);
    setIsFindOpen(true);
    setFindTrigger(prev => prev + 1);
  };

  // Find is driven purely by the application menu. A parallel window keydown listener
  // would swallow ⌘F everywhere, including inside text inputs, for no added behaviour.
  useEffect(() => {
    const localFind = (event: Event) => openFind(!!(event as CustomEvent<boolean>).detail);
    window.addEventListener('scribe:find', localFind);
    const unsubscribeMenuFind = window.scribeAPI.onMenuEvent?.('menu:find', () => {
      openFind(false);
    });

    const unsubscribeMenuFindReplace = window.scribeAPI.onMenuEvent?.('menu:findReplace', () => {
      openFind(true);
    });

    return () => {
      window.removeEventListener('scribe:find', localFind);
      unsubscribeMenuFind?.();
      unsubscribeMenuFindReplace?.();
    };
  }, []);

  // Initialize TipTap with initialMarkdown as the root document (history depth = 0)
  const editor = useEditor({
    // The toolbars, menus and find bar follow the editor themselves. Rendering this whole
    // component again on every keystroke cost a long note several milliseconds a key.
    shouldRerenderOnTransaction: false,
    content: initialMarkdown,
    extensions: [
      StarterKit.configure({
        code: false,
        codeBlock: false,
        blockquote: false,
        // Only levels 1-3 are offered in the editor, but notes from other apps keep 4-6.
        heading: {
          levels: [1, 2, 3, 4, 5, 6]
        },
        bulletList: {
          keepMarks: true,
          keepAttributes: false
        },
        orderedList: {
          keepMarks: true,
          keepAttributes: false
        }
      }),
      CalloutExtension,
      CollapsibleHeadingsExtension,
      CodeBlockLowlight.extend({
        addNodeView() {
          return ReactNodeViewRenderer(CodeBlockComponent);
        }
      }).configure({
        lowlight,
        defaultLanguage: null
      }),
      TaskList.extend({
        addAttributes() {
          return {
            ...this.parent?.(),
            tight: {
              default: true,
              parseHTML: () => true,
              renderHTML: () => ({ 'data-tight': 'true' })
            }
          };
        },
        addStorage() {
          return {
            markdown: {
              serialize(state: any, node: any) {
                return state.renderList(node, "  ", () => "- ");
              },
              parse: {
                setup(markdownit: any) {
                  markdownit.use(taskListPlugin);
                },
                updateDOM(element: HTMLElement) {
                  keepOrderedTaskText(element);
                  restoreEmptyTaskItems(element);
                  splitMixedTaskLists(element);
                  element.querySelectorAll('.contains-task-list').forEach((list: any) => {
                    list.setAttribute('data-type', 'taskList');
                    list.setAttribute('data-tight', 'true');
                  });
                }
              }
            }
          };
        }
      }).configure({
        HTMLAttributes: {
          class: 'task-list'
        }
      }),
      CustomTaskItem.configure({
        nested: true,
        autoSort: autoSortTasks === true,
        HTMLAttributes: {
          class: 'task-item'
        }
      }),
      InlineCode,
      NoteLink.configure({
        openOnClick: false,
        HTMLAttributes: {
          class: 'text-[var(--accent-color)] underline cursor-pointer hover:opacity-80'
        }
      }),
      Table.extend({
        addKeyboardShortcuts() {
          return {
            ...this.parent?.(),
            Tab: () => {
              if (this.editor.isActive('table')) {
                const info = getTableInfo(this.editor);
                if (info.inTable && info.currentRowIndex === info.rowCount - 1 && info.currentColIndex === info.colCount - 1) {
                  this.editor.chain().focus().addRowAfter().goToNextCell().run();
                  return true;
                }
                return this.editor.commands.goToNextCell();
              }
              return false;
            },
            'Shift-Tab': () => {
              if (this.editor.isActive('table')) {
                return this.editor.commands.goToPreviousCell();
              }
              return false;
            }
          };
        }
      }).configure({
        resizable: true
      }),
      TableRow,
      TableHeader,
      TableCell,
      // Highlight and underline have no native markdown syntax. `==text==` is the de
      // facto standard for highlight and is understood by Obsidian and others; underline
      // stays as an <u> tag, which is at least valid markdown-embedded HTML rather than
      // the serializer's fallback.
      Highlight.extend({
        addStorage() {
          return {
            ...this.parent?.(),
            markdown: {
              serialize: { open: '==', close: '==', mixable: true, expelEnclosingWhitespace: true },
              parse: {
                setup(markdownit: any) {
                  markdownit.use(markPlugin);
                }
              }
            }
          };
        }
      }).configure({
        multicolor: true
      }),
      Underline.extend({
        addStorage() {
          return {
            ...this.parent?.(),
            markdown: {
              serialize: { open: '<u>', close: '</u>', mixable: true, expelEnclosingWhitespace: true },
              parse: {}
            }
          };
        }
      }),
      ...(smartTypography ? [SmartTypography] : []),
      MathExtension,
      Attachment,
      ResizableImage.configure({
        inline: true,
        allowBase64: true,
        HTMLAttributes: {
          class: 'rounded-xl max-w-full my-3 border border-[var(--border-color)] shadow-sm'
        }
      }),
      DirectionMarkdown.configure({
        html: true,
        tightLists: true,
        bulletListMarker: '-'
      }),
      MarkdownFidelity,
      RawHtmlBlock,
      RawHtmlInline,
      BiDiExtension,
      CleanBackspaceExtension,
      WordDeleteExtension,
      EditingKeys,
      PointerSelection,
      ListKeyboard,
      SearchReplaceExtension
    ],
    editorProps: {
      handleScrollToSelection: keepCaretComfortable,
      attributes: {
        class: 'tiptap ProseMirror note-content focus:outline-none',
        role: 'textbox',
        'aria-label': 'Note content',
        'aria-multiline': 'true'
      },
      handleClick: (view, pos, event) => {
        const target = (event.target as HTMLElement).closest('a');
        if (target && target.getAttribute('href')) {
          const href = target.getAttribute('href');
          if (href) {
            event.preventDefault();
            if (href.startsWith('scribe-asset:')) {
              window.scribeAPI.openAttachment(href).catch(error => void showMessage('Could not open attachment', error.message, 'error'));
            } else if (event.metaKey || event.ctrlKey) window.scribeAPI.openExternal(href);
            else {
              editorRef.current?.commands.setTextSelection(pos);
              openLink();
            }
            return true;
          }
        }
        return false;
      },
      handlePaste: (view, event) => {
        const files = Array.from(event.clipboardData?.files || []);
        if (!files.length) return false;
        event.preventDefault();
        void insertFiles(view, files, notePathRef.current, null, editorRef.current);
        return true;
      },
      handleDrop: (view, event) => {
        const files = Array.from(event.dataTransfer?.files || []);
        if (!files.length) return false;
        event.preventDefault();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void insertFiles(view, files, notePathRef.current, coords?.pos ?? null, editorRef.current);
        return true;
      }
    },
    onCreate: ({ editor }) => {
      editorRef.current = editor;
    },
    onUpdate: ({ transaction }) => {
      if (!transaction.docChanged) return;
      // Direction bookkeeping is presentational and must not mark the note dirty.
      if (transaction.getMeta('bidiAutoDetect')) return;

      isDirtyRef.current = true;
      editRevisionRef.current += 1;
      // The title bar shows saving only while a write is under way (and slow), not
      // for every keystroke.
      scheduleSaveRef.current();
    }
  });

  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    const actions: Record<string, () => void> = {
      'format:bold': () => { editor.chain().focus().toggleBold().run(); },
      'format:italic': () => { editor.chain().focus().toggleItalic().run(); },
      'format:task': () => { editor.chain().focus().toggleTaskList().run(); },
      'format:checkTask': () => { editor.chain().focus().toggleCurrentTask().run(); },
      'format:sortTasks': () => { editor.chain().focus().sortCompletedTasks().run(); },
      'format:link': openLink
    };
    const subscriptions = Object.entries(actions).map(([name, run]) => window.scribeAPI.onMenuEvent(name, () => {
      if (!document.querySelector('[aria-modal="true"]') && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') run();
    }));
    // Edit ▸ Undo / Redo (see run_edit_command in src-tauri) use the editor's history.
    const editCommand = (command: 'undo' | 'redo') => {
      if (editor.isDestroyed || !editor.view.hasFocus()) return false;
      if (command === 'undo') editor.commands.undo();
      else editor.commands.redo();
      return true;
    };
    (window as any).__scribeEditCommand = editCommand;
    return () => {
      subscriptions.forEach(unsubscribe => unsubscribe());
      if ((window as any).__scribeEditCommand === editCommand) delete (window as any).__scribeEditCommand;
    };
  }, [editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const position = initialPosition.current;
    if (position) {
      const max = Math.max(1, editor.state.doc.content.size - 1);
      editor.commands.setTextSelection({ from: Math.max(1, Math.min(position.from, max)), to: Math.max(1, Math.min(position.to, max)) });
    }
    const scroller = scrollerRef.current;
    let interacted = false;
    const markInteraction = () => { interacted = true; };
    const restoreScroll = () => {
      if (scroller && position && !searchQuery?.trim() && !focusRequest && !interacted) scroller.scrollTop = position.scroll;
      const nextScrolled = (scroller?.scrollTop || 0) > 6;
      if (nextScrolled !== lastScrolledRef.current) {
        lastScrolledRef.current = nextScrolled;
        onScrolledChangeRef.current?.(nextScrolled);
      }
    };
    const frame = requestAnimationFrame(() => {
      restoreScroll();
      positionRestored.current = true;
    });
    // Late-loading images can increase document height after the initial render.
    scroller?.addEventListener('load', restoreScroll, true);
    scroller?.addEventListener('wheel', markInteraction, { passive: true });
    scroller?.addEventListener('pointerdown', markInteraction);
    scroller?.addEventListener('keydown', markInteraction);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const persist = () => {
      if (!positionRestored.current) return;
      // useEditor can destroy its view before this effect cleans up. Keep the last
      // observed position so a quick switch still restores the exact cursor later.
      if (!editor.isDestroyed) {
        const { from, to } = editor.state.selection;
        lastPosition.current = { from, to, scroll: scroller?.scrollTop || 0 };
      }
      savePosition(note.filePath, lastPosition.current);
    };
    const schedule = () => {
      const nextScrolled = (scroller?.scrollTop || 0) > 6;
      if (nextScrolled !== lastScrolledRef.current) {
        lastScrolledRef.current = nextScrolled;
        onScrolledChangeRef.current?.(nextScrolled);
      }
      if (!editor.isDestroyed) {
        const { from, to } = editor.state.selection;
        lastPosition.current = { from, to, scroll: scroller?.scrollTop || 0 };
      }
      clearTimeout(timer);
      timer = setTimeout(persist, 180);
    };
    editor.on('selectionUpdate', schedule);
    scroller?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('beforeunload', persist);
    window.addEventListener('blur', persist);
    return () => {
      clearTimeout(timer); persist(); cancelAnimationFrame(frame);
      if (lastScrolledRef.current) {
        lastScrolledRef.current = false;
        onScrolledChangeRef.current?.(false);
      }
      editor.off('selectionUpdate', schedule);
      scroller?.removeEventListener('scroll', schedule);
      scroller?.removeEventListener('load', restoreScroll, true);
      scroller?.removeEventListener('wheel', markInteraction);
      scroller?.removeEventListener('pointerdown', markInteraction);
      scroller?.removeEventListener('keydown', markInteraction);
      window.removeEventListener('beforeunload', persist);
      window.removeEventListener('blur', persist);
    };
  }, [editor, note.filePath]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || focusRequest?.filePath !== note.filePath) return;
    if (!documentMode && focusRequest.target === 'title') {
      if (!titleInputRef.current) return;
      titleInputRef.current.focus();
      titleInputRef.current.select();
    } else if (focusRequest.search) {
      editor.commands.setSearchTerm(focusRequest.search);
      const match = editor.storage.searchReplace.results[0];
      if (match) editor.commands.setTextSelection(match);
      else if (titleInputRef.current && title.toLowerCase().includes(focusRequest.search.toLowerCase())) {
        const start = title.toLowerCase().indexOf(focusRequest.search.toLowerCase());
        if (focusRequest.focus) titleInputRef.current.focus();
        titleInputRef.current.setSelectionRange(start, start + focusRequest.search.length);
        if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
        onFocusRequestHandled?.(focusRequest.requestId);
        return;
      }
      if (focusRequest.focus) editor.commands.focus();
    } else editor.commands.focus();
    onFocusRequestHandled?.(focusRequest.requestId);
  }, [editor, focusRequest, note.filePath, onFocusRequestHandled, documentMode]);

  /**
   * Renaming rewrites the file on disk, which changes the note's identity. Doing that on
   * a keystroke debounce fought the user's cursor and could race an in-flight content
   * save into recreating the old file. It now happens once, on blur or Enter, and only
   * after the pending body save has landed on the old path.
   */
  const titleCommitRef = useRef(false);
  const commitTitle = useCallback(async (focusBody = false) => {
    if (titleCommitRef.current) return;
    const next = title.trim();
    if (!next || next === note.title) {
      setTitle(note.title);
      if (focusBody) editorRef.current?.commands.focus();
      return;
    }

    titleCommitRef.current = true;
    await performSaveRef.current();
    if (isDirtyRef.current) { titleCommitRef.current = false; return; }
    setIsSavingRef.current(true);
    try {
      await onRename(note.filePath, next, focusBody);
    } catch (err) {
      console.error('Failed to rename note:', err);
      setTitle(note.title);
    } finally {
      titleCommitRef.current = false;
      setIsSavingRef.current(false);
    }
  }, [title, note.title, note.filePath, onRename]);

  // Flush on unmount so switching notes, closing the window, or toggling a setting that
  // rebuilds the editor never discards the last few hundred milliseconds of typing.
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
      void performSaveRef.current();
    };
  }, []);

  useEffect(() => {
    const flushNow = () => {
      void performSaveRef.current();
    };

    const unsubscribeSave = window.scribeAPI.onMenuEvent?.('menu:saveNote', flushNow);
    let closing = false;
    const beforeClose = (event: BeforeUnloadEvent) => {
      if (!documentMode || (!isDirtyRef.current && !saveInFlightRef.current && conflictRef.current === null)) { flushNow(); return; }
      event.preventDefault();
      event.returnValue = '';
      if (closing) return;
      closing = true;
      void (async () => {
        await performSaveRef.current();
        if (!isDirtyRef.current && conflictRef.current === null) await window.scribeAPI.closeEditorWindow();
        else await showMessage('Your edits are not saved', conflictRef.current !== null ? 'Choose which version to keep before closing this file.' : 'Retry saving or copy your text before closing this file.', 'warning');
        closing = false;
      })();
    };
    window.addEventListener('beforeunload', beforeClose);
    window.addEventListener('blur', flushNow);

    return () => {
      unsubscribeSave?.();
      window.removeEventListener('beforeunload', beforeClose);
      window.removeEventListener('blur', flushNow);
    };
  }, []);

  /**
   * External change handling.
   *
   * A clean buffer is updated in place, which keeps scroll position, cursor and undo
   * history intact instead of tearing the editor down. A dirty buffer is never
   * overwritten silently: the user is asked which version wins.
   */
  useEffect(() => {
    if (!externalChangeToken) return;
    let cancelled = false;

    (async () => {
      try {
        while (saveInFlightRef.current) await saveInFlightRef.current;
        const data = await window.scribeAPI.readNote(notePathRef.current);
        if (cancelled) return;

        const editor = editorRef.current;
        if (!editor || editor.isDestroyed) return;
        if (data.markdown === lastSyncedMarkdownRef.current) return;

        if (isDirtyRef.current || saveInFlightRef.current || conflictRef.current !== null) {
          pauseForConflict(data.markdown);
        } else {
          applyExternalContent(editor, data.markdown);
          lastSyncedMarkdownRef.current = data.markdown;
          setSaveError(null);
          setLastSavedTextRef.current('Updated from disk');
        }
      } catch (err: any) {
        if (cancelled) return;
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        setIsSavingRef.current(false);
        setSaveError('The file could not be read. Your content is still here; restore the file or copy your text before closing.');
        setLastSavedTextRef.current("Couldn't save");
        console.error('Failed to reload externally changed note:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [externalChangeToken]);

  const acceptExternalVersion = useCallback(async () => {
    // Read again: the file may have changed more than once while the banner was open.
    if (resolvingConflictRef.current) return;
    resolvingConflictRef.current = true;
    setResolvingConflict(true);
    try {
      while (saveInFlightRef.current) await saveInFlightRef.current;
      const data = await window.scribeAPI.readNote(notePathRef.current);
      const editor = editorRef.current;
      if (!editor || editor.isDestroyed) return;
      applyExternalContent(editor, data.markdown);
      lastSyncedMarkdownRef.current = data.markdown;
      isDirtyRef.current = false;
      conflictRef.current = null;
      setConflictMarkdown(null);
      setSaveError(null);
      setIsSavingRef.current(false);
      setLastSavedTextRef.current('Updated from disk');
    } catch {
      setSaveError('Could not reload the file. Your edits are still here.');
    } finally {
      resolvingConflictRef.current = false;
      setResolvingConflict(false);
    }
  }, []);

  const keepLocalVersion = useCallback(async () => {
    // Authorize replacing only the version shown by this conflict. Another external
    // edit will trigger a fresh conflict instead of being overwritten by this choice.
    if (conflictRef.current === null || resolvingConflictRef.current) return;
    resolvingConflictRef.current = true;
    setResolvingConflict(true);
    lastSyncedMarkdownRef.current = conflictRef.current;
    conflictRef.current = null;
    setConflictMarkdown(null);
    isDirtyRef.current = true;
    try { await performSaveRef.current(); }
    finally { resolvingConflictRef.current = false; setResolvingConflict(false); }
  }, []);

  // Sync in-document search highlight when global search query is active
  useEffect(() => {
    if (!editor) return;
    if (searchQuery && searchQuery.trim()) {
      editor.commands.setSearchTerm(searchQuery.trim());
    } else if (!isFindOpen) {
      editor.commands.clearSearch();
    }
  }, [editor, searchQuery, isFindOpen]);

  // Sync autoSort checklist setting dynamically without remounting editor
  useEffect(() => {
    if (editor && (editor.storage as any)?.taskItem) {
      (editor.storage as any).taskItem.autoSort = autoSortTasks;
    }
  }, [editor, autoSortTasks]);

  const wordCount = useCallback(() => {
    const text = editor && !editor.isDestroyed ? editor.getText() : '';
    return text.trim() ? text.trim().split(/\s+/).length : 0;
  }, [editor]);


  return (
    <div className="note-editor flex-1 h-full bg-[var(--editor-bg)] flex flex-col relative overflow-hidden">
      {/* Top Pinned Formatting & Search/Replace Bars */}
      <FormattingBar editor={editor} toolbarTarget={toolbarTarget} onEditLink={openLink} documentMode={documentMode} noteFilePath={note.filePath} tableInsertTrigger={tableInsertTrigger} onAttach={() => attachmentInput.current?.click()} />
      <input ref={attachmentInput} type="file" multiple className="hidden" aria-label="Attach images or files" onChange={event => {
        const files = Array.from(event.target.files || []);
        event.target.value = '';
        if (editor && files.length) void insertFiles(editor.view, files, notePathRef.current, null, editor);
      }} />
      <TableControls editor={editor} />
      <FindReplaceBar 
        editor={editor} 
        isOpen={isFindOpen} 
        showReplaceInitial={showReplaceMode}
        findTrigger={findTrigger}
        onClose={() => setIsFindOpen(false)} 
      />

      <BubbleMenu editor={editor} onEditLink={openLink} />
      {linkAnchor && editor && <LinkEditor editor={editor} anchor={linkAnchor} onClose={closeLink} />}
      <SlashMenu editor={editor} onInsertTable={() => setTableInsertTrigger(value => value + 1)} />

      {conflictMarkdown !== null && (
        <div className="no-print flex items-center gap-3 px-4 py-2 text-[12px] bg-amber-500/15 border-b border-amber-500/40 text-[var(--text-primary)]">
          <AlertTriangle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="flex-1">
            This file changed outside Scribe. Autosave is paused to protect your edits.
          </span>
          <button
            disabled={resolvingConflict}
            onClick={acceptExternalVersion}
            className="px-2 py-1 rounded font-medium hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
          >
            Use version on disk
          </button>
          <button
            disabled={resolvingConflict}
            onClick={keepLocalVersion}
            className="px-2.5 py-1 rounded-md font-medium bg-[var(--accent-color)] text-[var(--accent-on-solid)] hover:opacity-90 transition-opacity"
          >
            Keep my edits
          </button>
        </div>
      )}

      {saveError && (
        <div className="no-print flex items-center gap-3 px-4 py-2 text-[12px] bg-red-500/15 border-b border-red-500/40 text-[var(--text-primary)]">
          <AlertTriangle size={14} className="shrink-0 text-red-600 dark:text-red-400" />
          <span className="flex-1">Could not save: {saveError}</span>
          <button
            onClick={() => void performSaveRef.current()}
            className="px-2 py-1 rounded font-medium hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {historyOpen && <Suspense fallback={<div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-black/30 flex items-center justify-center"><span className="rounded-lg px-5 py-4 bg-[var(--editor-bg)] text-sm text-[var(--text-primary)]">Loading history…</span></div>}><NoteHistory note={note} currentMarkdown={editor?.storage.markdown.getMarkdown() ?? initialMarkdown} onClose={() => setHistoryOpen(false)} onRestore={async id => {
        await performSaveRef.current();
        if (isDirtyRef.current) throw new Error('Save your changes before restoring a version.');
        await window.scribeAPI.restoreVersion(note.filePath, id);
        const data = await window.scribeAPI.readNote(note.filePath);
        applyExternalContent(editor, data.markdown);
        lastSyncedMarkdownRef.current = data.markdown;
        isDirtyRef.current = false;
        setConflictMarkdown(null);
      }} /></Suspense>}

      {/* Scrollable Note Content Container */}
      <div ref={scrollerRef} className="note-scroller flex-1 overflow-y-auto relative">
        {!documentMode && <div className="note-heading print:max-w-full print:p-0 print:m-0">
          <NoteInfo note={note} wordCount={wordCount} onSelectFolder={onSelectFolder} onHistory={async () => {
            await performSaveRef.current();
            if (!isDirtyRef.current) setHistoryOpen(true);
          }} />

          {/* Note Title Input */}
          <textarea
            ref={titleInputRef}
            rows={1}
            value={title}
            onChange={(e) => setTitle(e.target.value.replace(/[\r\n]+/g, ' '))}
            onBlur={() => void commitTitle()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void commitTitle(true);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setTitle(note.title);
                e.currentTarget.blur();
              }
            }}
            placeholder="Title"
            aria-label="Note title"
            dir="auto"
            className="editor-title-input w-full block bg-transparent text-[var(--text-primary)] placeholder-[var(--text-tertiary)] border-none focus:outline-none focus:ring-0 px-0 resize-none overflow-hidden"
          />

        </div>}

        {/* TipTap Document Area */}
        <div className={`flex-1 pb-28 cursor-text ${documentMode ? 'pt-7' : ''}`} onClick={event => { if (event.target === event.currentTarget) editor?.commands.focus(undefined, { scrollIntoView: false }); }}>
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
};

export const Editor: React.FC<EditorProps> = ({
  toolbarTarget,
  note,
  documentMode = false,
  onSave,
  onRename,
  onSelectFolder,
  setIsSaving,
  setLastSavedText,
  externalChangeToken,
  searchQuery,
  smartTypography = true,
  autoSortTasks = false,
  focusRequest,
  onFocusRequestHandled,
  onScrolledChange
}) => {
  const [loadedData, setLoadedData] = useState<{
    filePath: string;
    markdown: string;
    variant: string;
  } | null>(null);
  const [showLoading, setShowLoading] = useState(false);

  // TipTap fixes its extension list at construction, so a typography change needs a
  // rebuild. It is part of the identity of the loaded buffer for that reason.
  const variant = `typography:${smartTypography}`;
  const isLoading = !!note && (!loadedData || loadedData.filePath !== note.filePath || loadedData.variant !== variant);

  useEffect(() => {
    if (!isLoading) {
      setShowLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowLoading(true), 180);
    return () => clearTimeout(timer);
  }, [isLoading, note?.filePath]);

  useEffect(() => {
    if (!note?.filePath) {
      setLoadedData(null);
      return;
    }

    let isMounted = true;
    const targetPath = note.filePath;

    // The outgoing editor flushes any pending save during unmount. Reads and writes for
    // a given file are serialized on the native side, so this read observes that flush.
    window.scribeAPI.readNote(targetPath).then(data => {
      if (isMounted) {
        setLoadedData({ filePath: targetPath, markdown: data.markdown, variant });
      }
    }).catch(err => {
      console.error('Failed to load note content:', err);
    });

    return () => {
      isMounted = false;
    };
  }, [note?.filePath, variant]);

  if (!note) {
    return (
      <div className="flex-1 h-full bg-[var(--editor-bg)] flex flex-col items-center justify-center p-8 text-center text-[var(--text-secondary)] select-none">
        <FileText size={48} className="opacity-20 mb-3" />
        <h2 className="text-sm font-semibold text-[var(--text-primary)] opacity-70">
          {documentMode ? 'File unavailable' : 'No Note Selected'}
        </h2>
        <p className="text-xs opacity-50 mt-1">
          {documentMode ? 'Reopen the file from Finder or the File menu.' : 'Select a note from the list or press ⌘N to create a new note'}
        </p>
      </div>
    );
  }

  // Keep the canvas calm during fast note switches; only show loading text if a read is slow.
  if (isLoading || !loadedData) {
    return (
      <div className="flex-1 h-full bg-[var(--editor-bg)] flex flex-col items-center justify-center p-8 text-center text-[var(--text-secondary)] select-none">
        {showLoading && <div className="text-xs opacity-60">Loading note…</div>}
      </div>
    );
  }

  // Mount a dedicated TipTap instance with the note's exact markdown as step 0.
  // The key deliberately excludes the external-change token: external edits are applied
  // in place so the user keeps their cursor, scroll position and undo history.
  return (
    <TipTapNoteEditor
      toolbarTarget={toolbarTarget}
      key={`${note.filePath}_${variant}`}
      note={note}
      documentMode={documentMode}
      initialMarkdown={loadedData.markdown}
      onSave={onSave}
      onRename={onRename}
      onSelectFolder={onSelectFolder}
      setIsSaving={setIsSaving}
      setLastSavedText={setLastSavedText}
      externalChangeToken={externalChangeToken}
      searchQuery={searchQuery}
      smartTypography={smartTypography}
      autoSortTasks={autoSortTasks}
      focusRequest={focusRequest}
      onFocusRequestHandled={onFocusRequestHandled}
      onScrolledChange={onScrolledChange}
    />
  );
};
