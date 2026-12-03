// `measure`: the guided Measurement_Run (Req 20.6 to 20.10). The phone leads
// five steps, each with an instruction, a progress bar and a skip control:
// hold still, move sideways, come closer until tracking is lost, step back
// until tracking is lost, and turn to the steepest angle that still tracks.
// Each analysed frame gives one sample (from the onFrame hook and the
// Metrics_Store). At the end the phone sends one Measurement_Summary of
// numbers and short labels to the screen; the screen shows it with the Phone
// id, stores it in localStorage and offers a JSON download of every stored
// summary. Camera frames never leave the phone; the Server stores nothing.
//
// Channel "loupe:measure", phone to screen, once per run:
//   the Measurement_Summary of lib/core/features/measure (at most 4 KB)
//
// Options: none.
// Feature_Api on the lens:
//   start()    starts a run (the same as pressing the Measure tool)
//   cancel()   ends the run without sending anything
//   skip()     skips the current step (the same as pressing Skip)
//   running    whether a run is in progress
//   step       the current step id, or null
//   progress   share of the current step, 0 to 1
//   summary()  the last Measurement_Summary sent, or null
// Feature_Api on the screen:
//   summaries()  every stored summary, oldest first: { phone, at, ...summary }
//   latest()     the summary shown, or null
//   download()   offers the stored summaries as a JSON file (the JSON button)

import {
  MEASURE_STEPS, SUMMARY_MAX_BYTES, createMeasureRun, frameSample, summarize, summaryBytes, parseSummary,
} from '../../core/features/measure/index.js';

/** The localStorage key holding the stored summaries as a JSON array. */
export const STORAGE_KEY = 'loupe-measure-summaries';
/** The name of the downloaded file. */
export const DOWNLOAD_NAME = 'loupe-measurements.json';
const MAX_STORED = 200;

export function start(ctx, options = {}) {
  if (options && Object.keys(options).length) throw new TypeError('measure: this Feature has no options');
  return ctx.page === 'screen' ? startScreen(ctx) : startLens(ctx);
}

const docOf = (ctx) => ctx.document ?? ctx.root?.ownerDocument ?? globalThis.document;

function show(el, on) {
  el.hidden = !on;
  el.style.display = on ? 'block' : 'none';
}

// ---- lens ---------------------------------------------------------------------

function startLens(ctx) {
  const doc = docOf(ctx);
  let stopped = false;
  let run = null;
  let lastTime = null;
  let lastFrame = null; // { width, height } of the last analysed frame
  let sent = null;
  let removeSkip = null;

  // ---- the panel: step, instruction and progress bar ------------------------
  const panel = doc.createElement('div');
  panel.className = 'loupe-measure';
  panel.setAttribute('role', 'status');
  Object.assign(panel.style, {
    position: 'absolute', left: '12px', right: '76px', top: '12px', padding: '8px 12px', borderRadius: '10px',
    background: 'rgba(0, 0, 0, 0.7)', color: '#fff', font: '600 16px system-ui, sans-serif', pointerEvents: 'none',
  });
  const stepEl = doc.createElement('div');
  stepEl.className = 'loupe-measure-step';
  stepEl.style.font = '12px system-ui, sans-serif';
  const textEl = doc.createElement('div');
  textEl.className = 'loupe-measure-text';
  const bar = doc.createElement('div');
  bar.className = 'loupe-measure-bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  Object.assign(bar.style, { marginTop: '6px', height: '6px', borderRadius: '3px', background: 'rgba(255, 255, 255, 0.3)' });
  const fill = doc.createElement('div');
  fill.className = 'loupe-measure-fill';
  Object.assign(fill.style, { height: '100%', width: '0%', borderRadius: '3px', background: '#4caf50' });
  bar.appendChild(fill);
  panel.append(stepEl, textEl, bar);
  show(panel, false);
  const removePanel = ctx.addElement(panel);

  const progress = () => (run ? run.progress(lastTime) : 0);
  function render() {
    if (!run) return;
    const step = run.step;
    if (!step) return;
    stepEl.textContent = `Step ${run.index + 1} of ${MEASURE_STEPS.length}`;
    textEl.textContent = step.text;
    const pct = Math.round(progress() * 100);
    fill.style.width = `${pct}%`;
    bar.setAttribute('aria-valuenow', String(pct));
    show(bar, true);
  }

  const tool = ctx.toolSlot({ label: 'Measure', icon: '⏱', on: false, onPress: () => (run ? cancel() : startRun()) });

  function startRun() {
    if (stopped || run) return false;
    run = createMeasureRun();
    lastTime = null;
    show(panel, true);
    tool.update({ on: true });
    removeSkip = ctx.buttonSlot({ label: 'Skip', onPress: ctx.guard(skip) });
    render();
    return true;
  }

  function endRun() {
    run = null;
    removeSkip?.();
    removeSkip = null;
    tool.update({ on: false });
  }

  function cancel() {
    if (!run) return false;
    endRun();
    show(panel, false);
    return true;
  }

  function finish() {
    const track = ctx.cameraTrack?.();
    const settings = track?.getSettings?.() ?? {};
    const summary = summarize(run.samples(), {
      cameraW: settings.width ?? lastFrame?.width,
      cameraH: settings.height ?? lastFrame?.height,
      viewW: ctx.root?.clientWidth || ctx.window?.innerWidth || null,
      viewH: ctx.root?.clientHeight || ctx.window?.innerHeight || null,
      skipped: run.skipped(),
    });
    endRun();
    stepEl.textContent = 'Measurement done';
    show(bar, false);
    if (summaryBytes(summary) > SUMMARY_MAX_BYTES) {
      textEl.textContent = 'The summary is too large to send';
      return;
    }
    ctx.room.sendToHost(summary);
    sent = summary;
    textEl.textContent = 'Summary sent to the screen';
  }

  function skip() {
    if (stopped || !run) return false;
    run.skip();
    if (run.done) finish();
    else render();
    return true;
  }

  const metric = (name) => {
    const entry = ctx.metrics.entries().find((e) => e.name === name);
    return entry && typeof entry.value === 'number' && entry.value > 0 ? entry.value : null;
  };

  const offFrame = ctx.onFrame((frame) => {
    lastFrame = { width: frame.width, height: frame.height };
    if (!run) return;
    lastTime = frame.time;
    run.feed(frameSample(frame, { scene: ctx.scene, detectMs: metric('detectMs'), fps: metric('fps') }));
    if (run.done) finish();
    else render();
  });

  const api = Object.freeze({
    start: startRun,
    cancel,
    skip,
    get running() {
      return run !== null;
    },
    get step() {
      return run?.step?.id ?? null;
    },
    get progress() {
      return progress();
    },
    summary: () => (sent ? JSON.parse(JSON.stringify(sent)) : null),
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      offFrame();
      removeSkip?.();
      removeSkip = null;
      tool();
      removePanel();
      run = null;
    },
  };
}

// ---- screen -------------------------------------------------------------------

function startScreen(ctx) {
  const doc = docOf(ctx);
  const win = ctx.window ?? doc.defaultView ?? globalThis;
  let stopped = false;
  let saved = true; // whether the stored list reached localStorage
  let lastUrl = null;

  const storage = () => {
    try {
      return win.localStorage ?? null;
    } catch {
      return null; // storage is blocked
    }
  };
  function load() {
    try {
      const list = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? '[]');
      return Array.isArray(list) ? list.filter((r) => r && typeof r === 'object' && typeof r.phone === 'string') : [];
    } catch {
      return [];
    }
  }
  function save(list) {
    try {
      const s = storage();
      if (!s) return false;
      s.setItem(STORAGE_KEY, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  }
  let stored = load();
  let latest = null;

  // ---- the summary panel -----------------------------------------------------
  const panel = doc.createElement('div');
  panel.className = 'loupe-measure-summary';
  panel.setAttribute('role', 'status');
  Object.assign(panel.style, {
    position: 'absolute', left: '8px', bottom: '8px', zIndex: '4', padding: '6px 10px', borderRadius: '8px',
    background: 'rgba(0, 0, 0, 0.75)', color: '#fff', font: '12px/1.4 ui-monospace, Menlo, Consolas, monospace',
    pointerEvents: 'none', whiteSpace: 'pre',
  });
  show(panel, false);
  (ctx.root ?? doc.body).appendChild(panel);

  const num = (v, unit = '') => (v === null || v === undefined ? '-' : `${v}${unit}`);
  function render() {
    if (!latest) return;
    const s = latest;
    panel.textContent = [
      `Measurement from phone ${s.phone}`,
      `detection ${num(s.detMedianMs, ' ms')} median, ${num(s.detP95Ms, ' ms')} p95`,
      `drawn ${num(s.fps, ' fps')}`,
      `still jitter ${num(s.jitterRmsPx, ' px RMS')}`,
      `tracked while moving ${s.movingTrackedShare === null ? '-' : `${Math.round(s.movingTrackedShare * 1000) / 10} %`}`,
      `Marker side ${num(s.minMarkerPx, ' px')} to ${num(s.maxMarkerPx, ' px')}`,
      `steepest angle ${num(s.steepestAngleDeg, ' deg')}`,
      `camera ${num(s.cameraW)}x${num(s.cameraH)}, view ${num(s.viewW)}x${num(s.viewH)}`,
      ...(s.skipped.length ? [`skipped ${s.skipped.join(', ')}`] : []),
      `${stored.length} stored${saved ? '' : ' (not saved: storage unavailable)'}`,
    ].join('\n');
    show(panel, true);
  }

  const offRoom = ctx.room.on(({ body, from, retained }) => {
    if (typeof from !== 'string' || retained) return;
    const summary = parseSummary(body);
    if (!summary) return;
    latest = { phone: from, at: Date.now(), ...summary };
    stored = [...stored, latest].slice(-MAX_STORED);
    saved = save(stored);
    render();
  });

  function download() {
    if (stopped) return false;
    const BlobType = win.Blob ?? globalThis.Blob;
    const urls = win.URL ?? globalThis.URL;
    const blob = new BlobType([JSON.stringify(stored, null, 2)], { type: 'application/json' });
    if (lastUrl) urls.revokeObjectURL(lastUrl);
    lastUrl = urls.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = lastUrl;
    a.download = DOWNLOAD_NAME;
    a.style.display = 'none';
    (ctx.root ?? doc.body).appendChild(a);
    a.click();
    a.remove();
    return true;
  }
  const removeButton = ctx.buttonSlot({ label: 'JSON', onPress: download });

  const api = Object.freeze({
    summaries: () => stored.map((r) => JSON.parse(JSON.stringify(r))),
    latest: () => (latest ? JSON.parse(JSON.stringify(latest)) : null),
    download,
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      offRoom();
      removeButton();
      panel.remove();
      if (lastUrl) (win.URL ?? globalThis.URL).revokeObjectURL(lastUrl);
      lastUrl = null;
    },
  };
}
