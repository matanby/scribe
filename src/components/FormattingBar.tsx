import React from 'react';
import { createPortal } from 'react-dom';
import { Editor, useEditorState } from '@tiptap/react';
import { useFormattingSelection } from '../utils/useFormattingSelection';
import { ChecklistOptions } from './ChecklistOptions';
import {
  Bold, Italic, Underline, Strikethrough, Highlighter, Code, List, ListOrdered,
  CircleCheck, Link as LinkIcon, ChevronDown, Plus,
  Share, Printer, Download, FileText, Minus, Sigma, Check,
  type LucideIcon
} from 'lucide-react';
import { showMessage } from '../utils/dialogs';
import { TableButton } from './TableButton';
import { NoteOutline } from './NoteOutline';
import { Popover } from './Popover';

interface FormattingBarProps { editor: Editor | null; onAttach: () => void; onEditLink: () => void; toolbarTarget?: HTMLElement | null; noteFilePath: string; tableInsertTrigger: number; documentMode?: boolean; }
interface Action {
  label: string;
  icon?: LucideIcon;
  shortcut?: string;
  active?: boolean;
  danger?: boolean;
  run: () => void;
}

const toolbarButton = 'chrome-button';
const Divider = () => <div className="h-px bg-[var(--border-subtle)] my-1" />;
const Actions: React.FC<{ actions: Action[]; close: () => void; beforeRun?: () => void }> = ({ actions, close, beforeRun }) => (
  <>
    {actions.map(({ label, icon: Icon, shortcut, active, danger, run }) => (
      <button key={label} type="button" aria-pressed={active} onClick={() => { close(); beforeRun?.(); run(); }}
        className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-left text-xs transition-colors ${
          active ? 'bg-[var(--accent-light)] text-[var(--accent-color)]'
            : danger ? 'text-red-500 hover:bg-red-500/10'
              : 'text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10'
        }`}>
        {Icon && <Icon size={14} className="shrink-0" />}
        <span className="flex-1">{label}</span>
        {active && <Check size={13} aria-hidden="true" />}
        {shortcut && <span className="text-[11px] text-[var(--text-secondary)]">{shortcut}</span>}
      </button>
    ))}
  </>
);

export const FormattingBar: React.FC<FormattingBarProps> = ({ editor, onAttach, onEditLink, toolbarTarget, noteFilePath, tableInsertTrigger, documentMode = false }) => {
  useEditorState({ editor, selector: ({ editor }) => editor?.state, equalityFn: Object.is });
  const selection = useFormattingSelection(editor);
  if (!editor) return null;
  const currentStyle = editor.isActive('heading') ? ({ 1: 'Title', 2: 'Heading', 3: 'Subheading' }[editor.getAttributes('heading').level as 1 | 2 | 3] || 'Heading')
    : editor.isActive('taskList') ? 'Checklist' : editor.isActive('bulletList') ? 'Bullets' : editor.isActive('orderedList') ? 'Numbered'
    : editor.isActive('codeBlock') ? 'Monospaced' : editor.isActive('paragraph') ? 'Body' : 'Mixed styles';

  interface ParagraphStyle extends Action { sampleClass: string }
  const paragraphStyles: ParagraphStyle[] = [
    { label: 'Title', shortcut: '⌘⌥1', sampleClass: 'text-[17px] font-bold tracking-tight', active: editor.isActive('heading', { level: 1 }), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleHeading({ level: 1 }).run(); } },
    { label: 'Heading', shortcut: '⌘⌥2', sampleClass: 'text-[14.5px] font-semibold tracking-tight', active: editor.isActive('heading', { level: 2 }), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleHeading({ level: 2 }).run(); } },
    { label: 'Subheading', shortcut: '⌘⌥3', sampleClass: 'text-[13px] font-semibold', active: editor.isActive('heading', { level: 3 }), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleHeading({ level: 3 }).run(); } },
    { label: 'Body', shortcut: '⌘⌥0', sampleClass: 'text-[12.5px] font-normal', active: editor.isActive('paragraph') && !['taskList', 'bulletList', 'orderedList', 'codeBlock'].some(type => editor.isActive(type)), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).setParagraph().run(); } }
  ];
  const inlineStyles: Action[] = [
    { label: 'Bold', icon: Bold, shortcut: '⌘B', active: editor.isActive('bold'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleBold().run(); } },
    { label: 'Italic', icon: Italic, shortcut: '⌘I', active: editor.isActive('italic'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleItalic().run(); } },
    { label: 'Underline', icon: Underline, shortcut: '⌘U', active: editor.isActive('underline'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleUnderline().run(); } },
    { label: 'Strikethrough', icon: Strikethrough, active: editor.isActive('strike'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleStrike().run(); } },
    { label: 'Highlight', icon: Highlighter, active: editor.isActive('highlight'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleHighlight({ color: '#fde047' }).run(); } }
  ];
  const listStyles: Action[] = [
    { label: 'Checklist', icon: CircleCheck, active: editor.isActive('taskList'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleTaskList().run(); } },
    { label: 'Bullet List', icon: List, active: editor.isActive('bulletList'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleBulletList().run(); } },
    { label: 'Numbered List', icon: ListOrdered, active: editor.isActive('orderedList'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleOrderedList().run(); } },
    { label: 'Monospaced', icon: Code, active: editor.isActive('codeBlock'), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).toggleCodeBlock().run(); } }
  ];
  const directions: { label: string; short: string; active: boolean; run: () => void }[] = [
    { label: 'Automatic', short: 'Auto', active: editor.isActive('paragraph', { directionOverride: null }) || editor.isActive('heading', { directionOverride: null }), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).setTextDirection('auto').run(); } },
    { label: 'Left to right', short: 'LTR', active: editor.isActive({ directionOverride: 'ltr' }), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).setTextDirection('ltr').run(); } },
    { label: 'Right to left', short: 'RTL', active: editor.isActive({ directionOverride: 'rtl' }), run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).setTextDirection('rtl').run(); } }
  ];
  const inserts: Action[] = [
    { label: 'Image or File…', icon: Plus, run: onAttach },
    { label: 'Link…', icon: LinkIcon, shortcut: '⌘K', run: onEditLink },
    { label: 'Divider', icon: Minus, run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).setHorizontalRule().run(); } },
    { label: 'Math Formula', icon: Sigma, run: () => { editor.chain().focus(undefined, { scrollIntoView: false }).insertContent('$E = mc^2$ ').run(); } }
  ];
  const exportDocument = async (content: string, format: 'md' | 'html') => {
    try { await window.scribeAPI.exportDocument({ filePath: noteFilePath, content, format }); }
    catch (error: any) { void showMessage('Could not export note', error.message || 'The note or its attachments could not be copied.', 'error'); }
  };
  const exports: Action[] = [
    { label: 'Print / PDF…', icon: Printer, run: () => { window.print(); } },
    { label: 'Export Markdown', icon: Download, run: () => {
      try {
        const markdown = editor.storage.markdown?.getMarkdown?.();
        if (typeof markdown !== 'string') throw new Error('Markdown serializer unavailable');
        void exportDocument(markdown, 'md');
      } catch (error: any) {
        console.error('Failed to export markdown:', error);
        void showMessage('Could not export markdown', error?.message || 'unknown error', 'error');
      }
    } },
    { label: 'Export HTML', icon: FileText, run: () => {
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Note</title><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;line-height:1.7;}table{border-collapse:collapse;width:100%;}td,th{border:1px solid #ccc;padding:8px;}</style></head><body>${editor.getHTML()}</body></html>`;
      void exportDocument(html, 'html');
    } }
  ];

  const toolbar = (
    <div role="group" aria-label="Note formatting" className="formatting-bar no-print"
      onPointerDownCapture={event => { if (event.currentTarget.contains(event.target as Node)) selection.remember(); }} onKeyDownCapture={event => { if (event.currentTarget.contains(event.target as Node) && ['Enter', ' ', 'ArrowDown'].includes(event.key)) selection.remember(); }}>
      <div className="toolbar-pill-group">
        <Popover label="Text style and formatting" onOpenChange={open => { if (open) selection.remember(); }} triggerClassName={toolbarButton} panelClassName="!w-[258px]"
          trigger={<><span className="text-[14.5px] font-medium">Aa</span><span className="formatting-style-label">{currentStyle}</span><ChevronDown size={10.5} className="opacity-55" /></>}>
          {close => <div className="space-y-1.5">
            <div>
              {paragraphStyles.map(({ label, shortcut, active, sampleClass, run }) => (
                <button key={label} type="button" aria-pressed={active} onClick={() => { close(); selection.restore(); run(); }}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                    active ? 'bg-[var(--accent-light)] text-[var(--accent-ink)]' : 'text-[var(--text-primary)] hover:bg-black/[0.045] dark:hover:bg-white/[0.08]'
                  }`}>
                  <span className={`flex-1 leading-tight ${sampleClass}`}>{label}</span>
                  {active && <Check size={13} aria-hidden="true" className="shrink-0" />}
                  {shortcut && <span className="text-[10.5px] text-[var(--text-secondary)] tabular-nums">{shortcut}</span>}
                </button>
              ))}
            </div>
            <Divider />
            <div className="grid grid-cols-5 gap-0.5 p-0.5 rounded-lg bg-black/[0.045] dark:bg-white/[0.06]" role="group" aria-label="Text formatting">
              {inlineStyles.map(({ label, icon: Icon, shortcut, active, run }) => (
                <button key={label} type="button" aria-pressed={active} aria-label={label}
                  title={shortcut ? `${label} (${shortcut})` : label}
                  onClick={() => { close(); selection.restore(); run(); }}
                  className={`flex items-center justify-center py-1.5 rounded-md transition-all ${
                    active
                      ? 'bg-[var(--accent-color)] text-[var(--accent-on-solid)] shadow-xs'
                      : 'text-[var(--text-primary)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                  }`}>
                  <span className="sr-only">{label}</span>
                  {Icon && <Icon size={14} aria-hidden="true" />}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-4 gap-0.5 p-0.5 rounded-lg bg-black/[0.045] dark:bg-white/[0.06]" role="group" aria-label="Lists and blocks">
              {listStyles.map(({ label, icon: Icon, active, run }) => (
                <button key={label} type="button" aria-pressed={active} aria-label={label} title={label}
                  onClick={() => { close(); selection.restore(); run(); }}
                  className={`flex items-center justify-center py-1.5 rounded-md transition-all ${
                    active
                      ? 'bg-[var(--accent-color)] text-[var(--accent-on-solid)] shadow-xs'
                      : 'text-[var(--text-primary)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                  }`}>
                  <span className="sr-only">{label}</span>
                  {Icon && <Icon size={14} aria-hidden="true" />}
                </button>
              ))}
            </div>
            <Divider />
            <div className="pt-0.5">
              <div className="px-1.5 pb-1 text-[10.5px] font-medium text-[var(--text-secondary)]">Text direction</div>
              <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-black/[0.045] dark:bg-white/[0.06]" role="group" aria-label="Text direction">
                {directions.map(({ label, short, active, run }) => (
                  <button key={label} type="button" aria-pressed={active} title={label}
                    onClick={() => { close(); selection.restore(); run(); }}
                    className={`py-1 rounded-md text-[11px] font-medium transition-all ${
                      active
                        ? 'bg-[var(--editor-bg)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}>
                    {short}
                  </button>
                ))}
              </div>
            </div>
          </div>}
        </Popover>
        <button type="button" aria-label="Checklist" aria-pressed={editor.isActive('taskList')} title="Checklist (⌘⇧C)"
          onClick={() => { selection.restore(); editor.chain().focus(undefined, { scrollIntoView: false }).toggleTaskList().run(); }}
          className={`${toolbarButton} ${editor.isActive('taskList') ? 'bg-[var(--accent-light)] text-[var(--accent-ink)]' : ''}`}>
          <CircleCheck size={15.5} strokeWidth={1.75} />
        </button>
        <ChecklistOptions editor={editor} noteFilePath={noteFilePath} beforeRun={selection.restore} />
        <TableButton editor={editor} insertTrigger={tableInsertTrigger} />
        <Popover label="Insert" triggerClassName={toolbarButton} trigger={<><Plus size={15.5} strokeWidth={1.75} /><ChevronDown size={10.5} className="opacity-55" /></>}>
          {close => <Actions beforeRun={selection.restore} actions={inserts} close={close} />}
        </Popover>
      </div>
      <div className="formatting-secondary toolbar-pill-group"><NoteOutline editor={editor} documentMode={documentMode} />
      <Popover label={documentMode ? "Export file" : "Export note"} align="right" triggerClassName={`${toolbarButton} text-[var(--text-secondary)]`} trigger={<Share size={15.5} strokeWidth={1.75} />}>
        {close => <Actions beforeRun={selection.restore} actions={exports} close={close} />}
      </Popover></div>
    </div>
  );
  return toolbarTarget ? createPortal(toolbar, toolbarTarget) : toolbar;
};
