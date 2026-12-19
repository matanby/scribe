import type { EditorView } from '@tiptap/pm/view';

export interface CaretCoords { left: number; right: number; top: number; bottom: number }

const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/**
 * `view.coordsAtPos`, made safe for WebKit (the engine the Mac app runs on).
 *
 * In right-to-left text ProseMirror measures an empty range at the position. At the
 * end of a Hebrew or Arabic run WebKit reports no box for that range, so the result is
 * a zero rectangle at the window's top-left corner. Anything anchored to it (the
 * formatting toolbar, the link editor, keeping the caret in view) then lands in the
 * wrong place. When that happens, measure the neighbouring character instead and take
 * the edge the caret sits on.
 */
export function caretCoords(view: EditorView, pos: number, side = 1): CaretCoords {
  const coords = view.coordsAtPos(pos, side);
  if (coords.top || coords.bottom || coords.left || coords.right) return coords;

  let { node, offset } = view.domAtPos(pos, side < 0 ? -1 : 1);
  if (node.nodeType !== Node.TEXT_NODE) {
    const before = node.childNodes[offset - 1];
    const after = node.childNodes[offset];
    if (before?.nodeType === Node.TEXT_NODE) { node = before; offset = before.nodeValue!.length; }
    else if (after?.nodeType === Node.TEXT_NODE) { node = after; offset = 0; }
    else return coords;
  }
  const text = node.nodeValue || '';
  if (!text) return coords;

  // Measure the character the caret follows, or the first one when it leads the text.
  const following = offset > 0;
  let start = following ? offset - 1 : 0;
  let end = start + 1;
  if (following && start > 0 && /[\uDC00-\uDFFF]/.test(text[start])) start--;
  if (!following && /[\uD800-\uDBFF]/.test(text[start]) && end < text.length) end++;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const rects = range.getClientRects();
  const rect = following ? rects[rects.length - 1] : rects[0];
  if (!rect) return coords;

  // After a left-to-right character the caret is on its right edge; after a
  // right-to-left one, on its left edge. Before a character it is the opposite.
  const rtl = RTL_CHAR.test(text.slice(start, end));
  const x = following !== rtl ? rect.right : rect.left;
  return { left: x, right: x, top: rect.top, bottom: rect.bottom };
}

/** The box TipTap's bubble menus anchor to, built from caretCoords so RTL selections measure correctly. */
export function selectionRect(view: EditorView, from: number, to: number): DOMRect {
  const max = view.state.doc.content.size;
  const start = caretCoords(view, Math.min(Math.max(from, 0), max), 1);
  const end = caretCoords(view, Math.min(Math.max(to, 0), max), -1);
  const top = Math.min(start.top, end.top);
  const bottom = Math.max(start.bottom, end.bottom);
  const left = Math.min(start.left, end.left);
  const right = Math.max(start.right, end.right);
  return new DOMRect(left, top, right - left, bottom - top);
}
