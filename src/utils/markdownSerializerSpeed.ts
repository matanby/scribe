import { MarkdownSerializerState } from 'prosemirror-markdown';
import type { Node as PMNode } from '@tiptap/pm/model';

/**
 * Saving builds the note's Markdown by adding to one string, and the serializer keeps
 * looking at the end of that string ("is the output at a blank line?"). Each look makes
 * the JavaScript engine copy the whole string built so far, so saving a long note took
 * time proportional to the square of its length: over a second for a very long note,
 * and typing froze while it ran.
 *
 * Between top-level blocks nothing reads further back than the last few characters, so
 * the finished part is set aside and only a short tail is kept in the working string.
 * The pieces are joined once at the end, giving exactly the same Markdown.
 */
const CHUNK = 16 * 1024;
const KEEP = 64;

type State = { out: string; inlines?: unknown[]; render(node: PMNode, parent: PMNode, index: number): void };
const proto = MarkdownSerializerState.prototype as unknown as {
  renderContent(this: State, parent: PMNode): void;
  atBlank(this: State): boolean;
};
const renderContent = proto.renderContent;
const busy = new WeakSet<object>();

proto.renderContent = function (parent) {
  if (busy.has(this)) return renderContent.call(this, parent);
  busy.add(this);
  const done: string[] = [];
  try {
    parent.forEach((node, _, index) => {
      if (this.out.length > CHUNK && !this.inlines?.length) {
        done.push(this.out.slice(0, -KEEP));
        this.out = this.out.slice(-KEEP);
      }
      this.render(node, parent, index);
    });
  } finally {
    busy.delete(this);
    this.out = done.join('') + this.out;
  }
};

proto.atBlank = function () {
  return this.out.length === 0 || this.out.charCodeAt(this.out.length - 1) === 10;
};
