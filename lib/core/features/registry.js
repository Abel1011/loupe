// Feature_Registry: every optional Loupe Feature, the Features it requires
// and the pages it runs on. Pure: runs in Node with no browser globals.

const entry = (requires, pages, extra = {}) =>
  Object.freeze({ requires: Object.freeze(requires), pages: Object.freeze(pages), ...extra });

// Each entry: requires (Features that must load first), pages it runs on.
export const FEATURE_REGISTRY = Object.freeze({
  layer3d: entry([], ['lens']),
  draw: entry([], ['screen', 'lens']),
  wand: entry([], ['screen', 'lens']),
  thumb: entry([], ['lens']),
  zoom: entry([], ['lens']),
  sharp: entry([], ['screen', 'lens']),
  'marker-size': entry([], ['screen', 'lens']),
  'picture-tracking': entry([], ['screen', 'lens']),
  'faint-markers': entry([], ['screen', 'lens']), // the lens part sets the Detector options
  mic: entry([], ['lens']),
  tilt: entry([], ['lens']),
  flashlight: entry([], ['lens']),
  clock: entry([], ['screen', 'lens']),
  showcase: entry(['layer3d'], ['screen', 'lens']),
  'class-mode': entry([], ['screen', 'lens']),
  numbers: entry([], ['screen', 'lens']),
  measure: entry([], ['screen', 'lens']), // the screen shows and stores the summary
  language: entry([], ['screen', 'lens']), // the screen counts the languages being read
  aim: entry([], ['lens']),
  'realistic-camera': entry([], ['simulator'], { simulatorOnly: true }),
});

/** True when `name` is a Feature_Name of the registry. */
export function isFeatureName(name) {
  return typeof name === 'string' && Object.hasOwn(FEATURE_REGISTRY, name);
}

/**
 * Returns the entries of a normalized `features` list (`[{ name, options }]`,
 * or a normalized app that holds one) whose Feature runs on `page`
 * ('screen', 'lens' or 'simulator'), in list order. Unknown names are skipped.
 */
export function featuresForPage(normalized, page) {
  const list = Array.isArray(normalized) ? normalized : normalized?.features;
  if (!Array.isArray(list)) return [];
  return list.filter((f) => isFeatureName(f?.name) && FEATURE_REGISTRY[f.name].pages.includes(page));
}
