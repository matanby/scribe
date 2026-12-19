import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { getDirection, RTL_REGEX } from '../utils/textDirection';
export { getDirection, RTL_REGEX, LTR_REGEX } from '../utils/textDirection';

export type TextDirection = 'rtl' | 'ltr' | 'auto';
const directionTypes = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'blockquote', 'table'];

export function getDocDirection(doc: any): 'rtl' | 'ltr' {
  const text = doc.textContent;
  if (!text || !text.trim()) return 'ltr';
  const firstDir = getDirection(text);
  if (firstDir !== 'auto') return firstDir;
  return RTL_REGEX.test(text) ? 'rtl' : 'ltr';
}

export function getListDirection(listNode: any, fallbackDir: 'rtl' | 'ltr'): 'rtl' | 'ltr' {
  // Most items decide, and a tie goes to the first item, so one Hebrew item no longer
  // flips a whole English list (nor one English item a Hebrew list).
  let rtl = 0;
  let ltr = 0;
  let first: 'rtl' | 'ltr' | null = null;

  listNode.forEach((child: any) => {
    const text = child.textContent;
    if (!text || !text.trim()) return;
    const dir = getDirection(text);
    if (dir === 'rtl') rtl++;
    else if (dir === 'ltr') ltr++;
    else return;
    first = first || dir;
  });

  if (rtl !== ltr) return rtl > ltr ? 'rtl' : 'ltr';
  if (first) return first;

  const overallText = listNode.textContent;
  if (overallText && overallText.trim()) {
    const dir = getDirection(overallText);
    if (dir !== 'auto') return dir;
  }

  return fallbackDir;
}

/**
 * The same answer as getDocDirection, reading only as far as the first block with a
 * strong character instead of joining the text of the whole note.
 */
function leadingDocDirection(doc: any): 'rtl' | 'ltr' {
  let found: 'rtl' | 'ltr' | null = null;
  doc.forEach((child: any) => {
    if (found) return;
    const dir = getDirection(child.textContent);
    if (dir !== 'auto') found = dir;
  });
  return found || 'ltr';
}

/**
 * Detects the direction of each block. With `ranges` (positions in state.doc), only
 * the top-level blocks they touch, and the block after each, are checked: a list takes
 * its fallback from the block before it. A change that flips the note's own direction
 * still needs every block, so callers pass no ranges then.
 */
export function updateDocDirection(state: any, tr: any, ranges?: Array<{ from: number; to: number }>): boolean {
  let modified = false;
  const docDir = leadingDocDirection(state.doc);

  const visit = (node: any, pos: number) => {
    if (!node.isBlock) return;

    // Explicit choices (including those on an enclosing item) beat detection.
    let override = node.attrs.directionOverride;
    const $node = state.doc.resolve(pos);
    for (let depth = $node.depth; !override && depth > 0; depth--) {
      override = $node.node(depth).attrs.directionOverride;
    }
    if (override === 'rtl' || override === 'ltr') {
      if (node.type.spec.attrs?.dir && node.attrs.dir !== override) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, dir: override });
        modified = true;
      }
      return;
    }

    if (node.type.name === 'bulletList' || node.type.name === 'orderedList') {
      const $pos = state.doc.resolve(pos);
      const prevBlock = $pos.nodeBefore;
      const fallback = (prevBlock?.attrs?.dir && prevBlock.attrs.dir !== 'auto')
        ? prevBlock.attrs.dir
        : docDir;

      const detectedDir = getListDirection(node, fallback);
      if (node.attrs.dir !== detectedDir) {
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          dir: detectedDir
        });
        modified = true;
      }
      return;
    }

    if (node.type.name === 'listItem') {
      // Read from the transaction: the list's direction may have been set in this pass.
      // Direction changes only touch attributes, so positions are unchanged.
      const $pos = tr.doc.resolve(pos);
      const parentList = $pos.parent;
      const parentDir = parentList?.attrs?.dir && parentList.attrs.dir !== 'auto'
        ? parentList.attrs.dir
        : docDir;

      if (node.attrs.dir !== parentDir) {
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          dir: parentDir
        });
        modified = true;
      }
      return;
    }

    if (['paragraph', 'heading', 'blockquote', 'table', 'taskItem'].includes(node.type.name)) {
      // Text in a bulleted or numbered item lines up with the item's marker. Detecting
      // each paragraph on its own pushed an English item in a Hebrew list to the far
      // side of the page, away from its number. The paragraph's own bidi ordering still
      // follows its first letter (unicode-bidi: plaintext).
      const $parent = tr.doc.resolve(pos).parent;
      if (node.type.name === 'paragraph' && $parent?.type.name === 'listItem') {
        const parentDir = $parent.attrs?.dir && $parent.attrs.dir !== 'auto' ? $parent.attrs.dir : docDir;
        if (node.attrs.dir !== parentDir) {
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            dir: parentDir
          });
          modified = true;
        }
        return;
      }

      const text = node.textContent;
      if (!text || !text.trim()) return;

      const detectedDir = getDirection(text);
      const currentDir = node.attrs.dir || 'auto';

      if (detectedDir !== 'auto' && currentDir !== detectedDir) {
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          dir: detectedDir
        });
        modified = true;
      }
    }
  };

  if (!ranges) {
    state.doc.descendants(visit);
    return modified;
  }

  const doc = state.doc;
  const indices = new Set<number>();
  for (const { from, to } of ranges) {
    const start = doc.resolve(Math.max(0, Math.min(from, doc.content.size)));
    const end = doc.resolve(Math.max(0, Math.min(to, doc.content.size)));
    const last = Math.min(doc.childCount - 1, end.index(0) + 1);
    for (let index = Math.max(0, start.index(0) - 1); index <= last; index++) indices.add(index);
  }
  let offset = 0;
  for (let index = 0; index < doc.childCount; index++) {
    const child = doc.child(index);
    if (indices.has(index)) {
      visit(child, offset);
      child.descendants((node: any, pos: number) => { visit(node, offset + 1 + pos); });
    }
    offset += child.nodeSize;
  }
  return modified;
}

/** Where the transactions changed the document, as ranges in the final document. */
function changedRanges(transactions: readonly any[]): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];
  transactions.forEach((transaction, t) => {
    transaction.steps.forEach((step: any, s: number) => {
      step.getMap().forEach((_oldStart: number, _oldEnd: number, newStart: number, newEnd: number) => {
        let from = newStart, to = newEnd;
        const rest = [transaction.mapping.slice(s + 1), ...transactions.slice(t + 1).map(later => later.mapping)];
        for (const mapping of rest) { from = mapping.map(from, -1); to = mapping.map(to, 1); }
        ranges.push({ from, to });
      });
    });
  });
  return ranges;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    bidi: {
      setTextDirection: (dir: TextDirection) => ReturnType;
    };
  }
}

export const BiDiExtension = Extension.create({
  name: 'bidi',

  addGlobalAttributes() {
    return [
      {
        types: directionTypes,
        attributes: {
          directionOverride: {
            default: null,
            keepOnSplit: true,
            parseHTML: element => {
              const value = element.getAttribute('data-direction-override')
                || (!element.hasAttribute('data-dir') ? element.getAttribute('dir') : null);
              return value === 'rtl' || value === 'ltr' ? value : null;
            },
            renderHTML: attributes => attributes.directionOverride
              ? { 'data-direction-override': attributes.directionOverride } : {}
          }
        }
      },
      {
        types: [
          'paragraph',
          'heading',
          'bulletList',
          'orderedList',
          'taskList',
          'blockquote',
          'table'
        ],
        attributes: {
          dir: {
            default: 'auto',
            rendered: true,
            renderHTML: (attributes) => {
              const dir = attributes.dir || 'auto';
              return {
                dir,
                'data-dir': dir
              };
            },
            parseHTML: (element) => element.getAttribute('dir') || 'auto'
          }
        }
      },
      {
        types: ['listItem', 'taskItem'],
        attributes: {
          dir: {
            default: 'auto',
            rendered: true,
            renderHTML: (attributes) => {
              const dir = attributes.dir;
              if (!dir || dir === 'auto') return {};
              return {
                dir,
                'data-dir': dir
              };
            },
            parseHTML: (element) => element.getAttribute('dir') || 'auto'
          }
        }
      }
    ];
  },

  addCommands() {
    return {
      setTextDirection:
        (dir: TextDirection) =>
        ({ state, tr }: any) => {
          const { from, to } = state.selection;
          const targets = new Set<number>();
          // Only affect selected text blocks and their nearest list items, never
          // an entire ancestor list merely because the caret is inside it.
          state.doc.nodesBetween(from, to, (node: any, pos: number) => {
            if (!['paragraph', 'heading'].includes(node.type.name)) return;
            if (from !== to && (pos + 1 >= to || pos + node.nodeSize <= from)) return;
            targets.add(pos);
            const $pos = state.doc.resolve(pos);
            for (let depth = $pos.depth; depth > 0; depth--) {
              if (['listItem', 'taskItem'].includes($pos.node(depth).type.name)) {
                targets.add($pos.before(depth));
                break;
              }
            }
          });
          let modified = false;
          for (const pos of targets) {
            const node = tr.doc.nodeAt(pos);
            const directionOverride = dir === 'auto' ? null : dir;
            if (node.attrs.directionOverride === directionOverride) continue;
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, directionOverride, dir });
            modified = true;
          }
          // TipTap dispatches the command transaction, including chained commands.

          return modified;
        }
    };
  },

  onCreate() {
    if (this.editor.isDestroyed) return;
    const { state, view } = this.editor;
    const tr = state.tr;
    if (updateDocDirection(state, tr)) {
      tr.setMeta('addToHistory', false);
      tr.setMeta('preventUpdate', true);
      tr.setMeta('bidiAutoDetect', true);
      // Direction changes never make links. Without this, the link plugins compare
      // every one of these steps with every other: over ten seconds for a long note.
      tr.setMeta('preventAutolink', true);
      view.dispatch(tr);
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('bidiAutoDetect'),
        appendTransaction: (transactions, oldState, newState) => {
          const docChanged = transactions.some((tr) => tr.docChanged);
          if (!docChanged) return;

          const tr = newState.tr;
          // Most edits leave the note's own direction alone, so only the blocks they
          // touched need checking; a long note no longer pays for every keystroke.
          const sameDocDir = leadingDocDirection(oldState.doc) === leadingDocDirection(newState.doc);
          if (updateDocDirection(newState, tr, sameDocDir ? changedRanges(transactions) : undefined)) {
            tr.setMeta('addToHistory', false);
            tr.setMeta('bidiAutoDetect', true);
            tr.setMeta('preventAutolink', true);
            return tr;
          }
          return undefined;
        }
      })
    ];
  }
});
