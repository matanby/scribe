import { Extension } from '@tiptap/core';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** Scrolls the note pane just enough to keep a caret rectangle away from its top and bottom edges. */
function keepRectComfortable(scroller: HTMLElement, caret: { top: number; bottom: number }) {
  const bounds = scroller.getBoundingClientRect();
  const margin = Math.min(72, scroller.clientHeight / 4);
  const top = bounds.top + margin, bottom = bounds.bottom - margin;
  if (caret.top < top) scroller.scrollTop += caret.top - top;
  else if (caret.bottom > bottom) scroller.scrollTop += caret.bottom - bottom;
}

/** Only adjust the note pane, and only when an active caret reaches its edges. */
export function keepCaretComfortable(view: EditorView) {
  if (!view.hasFocus() || !view.state.selection.empty || !(view.state.selection instanceof TextSelection)) return false;
  const scroller = view.dom.closest<HTMLElement>('.note-scroller');
  if (!scroller || !scroller.clientHeight) return false;
  keepRectComfortable(scroller, view.coordsAtPos(view.state.selection.head));
  // ProseMirror still handles horizontal scrolling, e.g. within wide code blocks.
  return false;
}

const CARET_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/**
 * The arrow keys move the caret natively, and the browser scrolls to it on its own:
 * macOS's WebKit centres a caret that leaves the pane, jumping half a page, and the
 * note only settled at its usual margin after ProseMirror read the new selection, a
 * frame or more later. Instead, once the browser has moved the caret and before the
 * next paint, undo whatever it scrolled and scroll from where the pane was just
 * enough to keep the caret at the usual margin, so the note moves line by line.
 */
export const SteadyCaretScrolling = Extension.create({
  name: 'steadyCaretScrolling',

  addProseMirrorPlugins() {
    let pending: { scroller: HTMLElement; top: number } | null = null;

    const settle = (view: EditorView) => {
      const started = pending;
      pending = null;
      if (!started || view.isDestroyed || !view.hasFocus() || !started.scroller.isConnected) return;
      const selection = view.dom.ownerDocument.getSelection();
      const node = selection?.focusNode;
      if (!node || !view.dom.contains(node)) return;
      let caret: { top: number; bottom: number };
      try {
        caret = view.coordsAtPos(view.posAtDOM(node, selection.focusOffset));
      } catch {
        return;
      }
      // Measure the caret where the pane was before the key, then scroll from there.
      const scrolled = started.scroller.scrollTop - started.top;
      started.scroller.scrollTop = started.top;
      keepRectComfortable(started.scroller, { top: caret.top + scrolled, bottom: caret.bottom + scrolled });
    };

    return [new Plugin({
      props: {
        handleKeyDown(view, event) {
          if (!CARET_KEYS.includes(event.key) || event.metaKey || event.ctrlKey || event.isComposing) return false;
          const scroller = view.dom.closest<HTMLElement>('.note-scroller');
          if (!scroller || !scroller.clientHeight) return false;
          // Held keys repeat faster than frames: keep the position from before the first.
          if (!pending) {
            pending = { scroller, top: scroller.scrollTop };
            requestAnimationFrame(() => settle(view));
          }
          return false;
        }
      }
    })];
  }
});
