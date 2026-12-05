/**
 * Reads an entry the caller guarantees is present (e.g. every alive combatant has a
 * scheduled Action). Throws with a named invariant instead of failing later on `undefined`.
 */
export function requireEntry<T>(
  record: Readonly<Record<string, T>>,
  key: string,
  what: string
): T {
  const value = record[key];
  if (value === undefined) {
    throw new Error(`Resolution invariant broken: no ${what} for "${key}"`);
  }
  return value;
}
