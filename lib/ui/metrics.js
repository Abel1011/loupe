// Metrics_Store: the per-page store of named numbers. The library and every
// Feature write to it with set(); the Numbers_Panel reads it with entries().
// Each page creates one store, passes it in every Feature_Context and exposes
// it on the page handle.

/**
 * @returns {{
 *   set(name: string, value: number | string, unit?: string): void,
 *   entries(): Array<{ name: string, value: number | string, unit: string }>,
 *   clear(): void,
 * }}
 */
export function createMetricsStore() {
  // A Map keeps insertion order, and setting an existing key keeps its place.
  const values = new Map();
  return {
    /** Sets a named number with its unit. An existing name is updated in place. */
    set(name, value, unit = '') {
      if (typeof name !== 'string' || name === '') {
        throw new TypeError('Metrics_Store: name must be a non-empty string');
      }
      values.set(name, { name, value, unit: unit == null ? '' : String(unit) });
    },
    /** Every entry in insertion order, as copies the caller may keep. */
    entries() {
      return [...values.values()].map((entry) => ({ ...entry }));
    },
    /** Removes every entry. */
    clear() {
      values.clear();
    },
  };
}
