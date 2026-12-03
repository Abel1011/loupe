// numbers (Feature_Logic_Module): formats one Metrics_Store entry as a row of
// the Numbers_Panel. Pure; no browser globals.

/** Longest text kept for a string value, so a long label cannot stretch the panel. */
const MAX_TEXT = 40;

/** 'detectMs' -> 'detect ms', 'room_messages' -> 'room messages'. Names with spaces stay as they are. */
function humanName(name) {
  const text = String(name ?? '');
  if (/\s/.test(text)) return text;
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
}

/** Numbers show at most 2 decimals with no trailing zeros; text is cut at 40 characters. */
function formatValue(value) {
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return '-';
    if (!Number.isFinite(value)) return value > 0 ? '∞' : '-∞';
    return String(Math.round(value * 100) / 100);
  }
  if (typeof value === 'string') return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT - 1)}…` : value;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return '-';
}

/**
 * formatMetric({ name, value, unit }) -> { label, value, unit, text }
 * One row of the Numbers_Panel: `label` is the readable name, `value` the
 * formatted number or text, `text` the whole row, e.g. "detect ms: 3.25 ms".
 */
export function formatMetric({ name, value, unit = '' } = {}) {
  const label = humanName(name);
  const shown = formatValue(value);
  const u = unit == null ? '' : String(unit);
  return { label, value: shown, unit: u, text: `${label}: ${shown}${u ? ` ${u}` : ''}` };
}
