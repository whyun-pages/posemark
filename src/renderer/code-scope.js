// Is a document position inside code? Kept free of DOM imports so it can be tested in Node.
import { syntaxTree } from '@codemirror/language';

const CODE_NODES = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'CodeText', 'HTMLBlock']);

// `startedBefore` only counts code that begins before that offset (an enclosing block, not
// a fence opening at the caret's own line). An indented code block always counts: whatever
// is typed on its first line is literal code, never a fence.
export function inCodeAt(state, pos, startedBefore = Infinity) {
  let node = syntaxTree(state).resolveInner(Math.min(Math.max(pos, 0), state.doc.length), -1);
  while (node) {
    if (CODE_NODES.has(node.name) && (node.from < startedBefore || node.name === 'CodeBlock')) return true;
    node = node.parent;
  }
  return false;
}
