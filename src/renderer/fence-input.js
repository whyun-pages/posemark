// Typing ``` at the start of a line: turn the auto-paired backticks into a code fence.

// What may precede the fence on its line: indentation, blockquote markers and one list marker.
const PREFIX_RE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?$/;

/**
 * Edit for a backtick typed between `before` and `after` (the text of its line around the
 * caret) when it completes a ``` fence opener, or null. Auto pairing turns ``` into ``|``,
 * so `after` is the two paired backticks or nothing. The opener and a matching closing line
 * replace the backticks; offsets are relative to the start of the line.
 * @returns {{ from: number, to: number, insert: string, caret: number } | null}
 */
export function fenceOpenerEdit(before, after) {
  if (!before.endsWith('``') || (after !== '' && after !== '``')) return null;
  const prefix = before.slice(0, -2);
  if (!PREFIX_RE.test(prefix)) return null;
  // the closer keeps blockquote markers; a list marker becomes the matching indentation
  const closer = prefix.replace(/[-*+]|\d{1,9}[.)]/, (m) => ' '.repeat(m.length));
  return {
    from: prefix.length,
    to: before.length + after.length,
    insert: '```\n' + closer + '```',
    caret: prefix.length + 3,
  };
}
