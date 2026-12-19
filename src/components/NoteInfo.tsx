import React from 'react';
import { Folder, FolderSearch } from 'lucide-react';
import { NoteMeta } from '../types';
import { Popover } from './Popover';
import { formatNoteHeaderDate, useSystemDateTimePreferences } from '../utils/dateTime';
import { ROOT_NOTES_FOLDER, isRootNote } from '../utils/folders';

interface NoteInfoProps {
  note: NoteMeta;
  /** A count, or a way to count when the panel opens, so typing never has to. */
  wordCount: number | (() => number);
  onHistory?: () => void;
  onSelectFolder?: (path: string) => void;
}

export const NoteInfo: React.FC<NoteInfoProps> = ({ note, wordCount, onSelectFolder, onHistory }) => {
  const dateTimePrefs = useSystemDateTimePreferences();
  const rootNote = isRootNote(note);
  const folder = rootNote ? 'Uncategorized' : note.folder;
  return (
    <div className="no-print flex justify-center mb-5 text-[11.5px] font-bold text-[var(--text-secondary)] select-none">
      <Popover label="Note information" align="center"
        triggerClassName="px-2.5 py-1 rounded-full font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
        trigger={<time dateTime={new Date(note.modifiedAt).toISOString()}>{formatNoteHeaderDate(note.modifiedAt, dateTimePrefs)}</time>}>
        {close => (
          <>
            <div className="px-2.5 py-2">
              <h2 className="text-xs font-semibold text-[var(--text-primary)] mb-3">Note information</h2>
              <dl className="space-y-3 text-xs font-normal">
                <div><dt className="mb-0.5">Created</dt><dd className="text-[var(--text-primary)]">{formatNoteHeaderDate(note.createdAt, dateTimePrefs)}</dd></div>
                <div><dt className="mb-0.5">Edited</dt><dd className="text-[var(--text-primary)]">{formatNoteHeaderDate(note.modifiedAt, dateTimePrefs)}</dd></div>
                <div className="flex justify-between gap-3"><dt>Words</dt><dd className="text-[var(--text-primary)] tabular-nums">{typeof wordCount === 'function' ? wordCount() : wordCount}</dd></div>
              </dl>
            </div>
            <div className="h-px bg-[var(--border-subtle)] my-1" />
            {onHistory && <button type="button" onClick={() => { close(); onHistory(); }} className="w-full px-2.5 py-2 rounded-md text-left text-xs text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10">View Version History…</button>}
            {onSelectFolder && (
              <button type="button" title={`Go to ${folder}`} onClick={() => { close(); onSelectFolder(rootNote ? ROOT_NOTES_FOLDER : note.folder); }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-left text-xs text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10">
                <Folder size={14} className="shrink-0" /><span className="truncate" dir="auto">{folder}</span>
              </button>
            )}
            <button type="button" onClick={() => { close(); window.scribeAPI.showInFinder?.(note.filePath); }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-left text-xs text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10">
              <FolderSearch size={14} /><span>Reveal in Finder</span>
            </button>
          </>
        )}
      </Popover>
    </div>
  );
};
