import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

type WordSegment = { segment: string; index: number; isWordLike?: boolean };
// Not in this TypeScript's library yet; macOS 11's WebKit lacks it, hence the fallback.
const Segmenter = (Intl as any).Segmenter as undefined | (new (locale: undefined, options: { granularity: 'word' }) => { segment(text: string): Iterable<WordSegment> });
const segmenter = Segmenter ? new Segmenter(undefined, { granularity: 'word' }) : null;

/**
 * The word to select for a double click at `offset` in `text`: the word under the
 * pointer, or, at or past the end of a word, the word just before it.
 */
export function wordAround(text: string, offset: number): { from: number; to: number } | null {
  const words: { from: number; to: number }[] = [];
  if (segmenter) {
    for (const part of segmenter.segment(text)) if (part.isWordLike) words.push({ from: part.index, to: part.index + part.segment.length });
  } else {
    for (const match of text.matchAll(/[\p{L}\p{N}_'’]+/gu)) words.push({ from: match.index!, to: match.index! + match[0].length });
  }
  const inside = words.find(word => offset >= word.from && offset < word.to);
  if (inside) return inside;
  const before = words.filter(word => word.to <= offset).pop();
  return before ?? null;
}

/** The DOM selection is a word or text inside one block, not a line break or nothing. */
function selectsText(view: EditorView) {
  const selection = view.dom.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  if (!String(selection).trim()) return false;
  const range = selection.getRangeAt(0);
  try {
    const from = view.posAtDOM(range.startContainer, range.startOffset);
    const to = view.posAtDOM(range.endContainer, range.endOffset);
    return view.state.doc.resolve(from).sameParent(view.state.doc.resolve(to));
  } catch {
    return true;
  }
}

/**
 * Mouse selection fixes for WebKit and Chromium:
 *
 * - Double-clicking the last word of a line, or the space after it, selected the line
 *   break (so nothing, or the start of the next line) instead of the word. The word is
 *   selected now.
 * - While a selection is dragged out with the mouse, a pointer over a checklist's
 *   checkbox or drag handle stopped extending it in WebKit, because they can't be
 *   selected. A fast drag past the start of a task left part of the line unselected.
 *   They take part in a mouse selection now, for as long as the button is held.
 */
export const PointerSelection = Extension.create({
  name: 'pointerSelection',

  addProseMirrorPlugins() {
    let release: (() => void) | null = null;
    return [new Plugin({
      key: new PluginKey('pointerSelection'),
      props: {
        handleDOMEvents: {
          mousedown(view, event) {
            if (event.button !== 0 || !(event.target instanceof Element)) return false;
            if (event.target.closest('[contenteditable="false"]')) return false;
            release?.();
            // ProseMirror owns the editor element's class list, so mark its parent.
            const dom = view.dom.parentElement || view.dom;
            dom.classList.add('pointer-selecting');
            const done = () => { dom.classList.remove('pointer-selecting'); window.removeEventListener('mouseup', done, true); window.removeEventListener('blur', done); release = null; };
            window.addEventListener('mouseup', done, true);
            window.addEventListener('blur', done);
            release = done;
            return false;
          },
          dblclick(view, event) {
            if (event.button !== 0 || selectsText(view)) return false;
            let hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
            // Past the end of a checklist item's text the pointer is over the item, beside
            // its paragraph: look again inside that paragraph's line at the same height.
            if (hit && !view.state.doc.resolve(hit.pos).parent.isTextblock) {
              const $hit = view.state.doc.resolve(hit.pos);
              const blockPos = $hit.nodeBefore?.isTextblock ? hit.pos - $hit.nodeBefore.nodeSize : $hit.nodeAfter?.isTextblock ? hit.pos : -1;
              const element = blockPos >= 0 ? view.nodeDOM(blockPos) : null;
              if (element instanceof HTMLElement) {
                const range = element.ownerDocument.createRange();
                range.selectNodeContents(element);
                const line = Array.from(range.getClientRects()).find(rect => rect.width > 0 && event.clientY >= rect.top && event.clientY <= rect.bottom);
                if (line) hit = view.posAtCoords({ left: Math.min(Math.max(event.clientX, line.left + 1), line.right - 1), top: event.clientY });
              }
            }
            if (!hit) return false;
            const $pos = view.state.doc.resolve(hit.pos);
            const block = $pos.parent;
            if (!block.isTextblock || block.type.spec.code) return false;
            // One character per inline node, so offsets in the text match the document.
            const text = block.textBetween(0, block.content.size, undefined, '\ufffc');
            const word = wordAround(text, $pos.parentOffset);
            if (!word) return false;
            const start = $pos.start();
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start + word.from, start + word.to)));
            return true;
          }
        }
      },
      view() {
        return { destroy() { release?.(); } };
      }
    })];
  }
});
