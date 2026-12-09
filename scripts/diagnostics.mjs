// Merges `tsc --pretty false` output from several packages into one list of diagnostics.
// client and server typecheck shared from source, so each reports shared's errors again.

/**
 * Splits each output into diagnostics (a line plus its indented continuation lines)
 * and returns every distinct diagnostic once, in first-seen order.
 * @param {string[]} outputs
 * @returns {string[]}
 */
export function uniqueDiagnostics(outputs) {
  /** @type {Set<string>} */
  const seen = new Set();
  for (const output of outputs) {
    /** @type {string[]} */
    let current = [];
    const flush = () => {
      if (current.length > 0) seen.add(current.join('\n'));
      current = [];
    };
    for (const line of output.split(/\r?\n/)) {
      if (line.trim() === '') continue;
      if (!/^\s/.test(line)) flush();
      current.push(line);
    }
    flush();
  }
  return [...seen];
}
