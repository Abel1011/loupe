// When the Screen_Page shows the Marker_Frame under `picture-tracking`
// (design §15, Req 15.6, 15.7). Pure: runs in Node.
//
// Each Phone reports once a second { ok, sinceOkMs }: whether Picture_Tracking
// succeeded within the last second, and the time since its last success.
// decideFrameShown(state, event) takes events
//   { type: 'join',   phoneId, now }
//   { type: 'leave',  phoneId, now }
//   { type: 'report', phoneId, ok, sinceOkMs, now }
//   { type: 'tick',   now }                       once a second
// and returns { state, shown, changed }:
//   - hide when every connected Phone has sent ok reports for HIDE_AFTER_MS;
//   - show on a report with sinceOkMs ≥ SHOW_AFTER_MS, and on a tick when a
//     connected Phone has sent nothing for SILENT_MS;
//   - show when no Phone is connected.
// The state is never changed in place.

export const HIDE_AFTER_MS = 3000;
export const SHOW_AFTER_MS = 2500;
export const SILENT_MS = 2500;

/** The state at start: the Marker_Frame is shown and no Phone is known. */
export function createFrameState() {
  return Object.freeze({ shown: true, phones: Object.freeze({}) });
}

const isTime = (v) => typeof v === 'number' && Number.isFinite(v);

export function decideFrameShown(state, event) {
  const prev = state ?? createFrameState();
  const now = event?.now;
  if (!event || !isTime(now)) throw new TypeError('decideFrameShown: the event needs a numeric `now`');
  const phones = { ...prev.phones };
  let forceShow = false;
  const id = event.phoneId;
  switch (event.type) {
    case 'join':
      if (typeof id !== 'string') throw new TypeError('decideFrameShown: join needs a phoneId');
      phones[id] = Object.freeze({ seen: now, okSince: phones[id]?.okSince ?? null });
      break;
    case 'leave':
      delete phones[id];
      break;
    case 'report': {
      if (typeof id !== 'string') throw new TypeError('decideFrameShown: report needs a phoneId');
      const since = isTime(event.sinceOkMs) ? event.sinceOkMs : Infinity;
      const ok = event.ok === true && since < SHOW_AFTER_MS;
      const before = phones[id];
      phones[id] = Object.freeze({ seen: now, okSince: ok ? (before?.okSince ?? now) : null });
      if (since >= SHOW_AFTER_MS) forceShow = true;
      break;
    }
    case 'tick':
      for (const [pid, p] of Object.entries(phones)) {
        if (now - p.seen >= SILENT_MS) {
          forceShow = true;
          if (p.okSince !== null) phones[pid] = Object.freeze({ seen: p.seen, okSince: null });
        }
      }
      break;
    default:
      throw new TypeError(`decideFrameShown: unknown event type ${event.type}`);
  }
  const list = Object.values(phones);
  let shown = prev.shown;
  if (list.length === 0 || forceShow) shown = true;
  else if (list.every((p) => p.okSince !== null && now - p.okSince >= HIDE_AFTER_MS && now - p.seen < SILENT_MS)) shown = false;
  return { state: Object.freeze({ shown, phones: Object.freeze(phones) }), shown, changed: shown !== prev.shown };
}

const seconds = (ms) => (Math.round(ms / 100) / 10).toFixed(1);

/**
 * explainFrameShown(state, now) -> string: why the Marker_Frame is shown or hidden at `now`
 * (ms, the clock of the events), for people checking by hand. It starts with "shown:" or
 * "hidden:" as `state.shown` says. Pure; the state is not changed.
 */
export function explainFrameShown(state, now) {
  const prev = state ?? createFrameState();
  const phones = Object.entries(prev.phones);
  if (phones.length === 0) return 'shown: no phone connected';
  if (!prev.shown) {
    const timed = phones.filter(([, p]) => p.okSince !== null).map(([, p]) => now - p.okSince);
    if (!timed.length) return 'hidden: waiting for the first report';
    return `hidden: every phone tracked by picture for ${seconds(Math.min(...timed))} s`;
  }
  const silent = phones.find(([, p]) => now - p.seen >= SILENT_MS);
  if (silent) return `shown: ${silent[0]} sent nothing for ${seconds(now - silent[1].seen)} s`;
  const lost = phones.find(([, p]) => p.okSince === null);
  if (lost) return `shown: ${lost[0]} is not tracking by picture`;
  const since = Math.min(...phones.map(([, p]) => now - p.okSince));
  return `shown: every phone tracks by picture, ${seconds(since)} s of ${seconds(HIDE_AFTER_MS)} s`;
}
