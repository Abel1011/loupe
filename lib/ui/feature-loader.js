// Feature_Loader: imports the optional Features an App lists, with dynamic
// import() only, starts them in list order before the App's setup, and stops
// them again in reverse order. A Feature that fails to import, rejects its
// options or throws in start() is recorded and shown by name; the App and the
// other Features keep running.

import { featuresForPage } from '../core/features/registry.js';
import { showError } from './panel.js';

/**
 * Default importer: lib/features/<name>/index.js, computed from this module's
 * URL so there is no static import edge to any Feature_Module.
 */
export function defaultImportFeature(name) {
  return import(new URL(`../features/${name}/index.js`, import.meta.url).href);
}

const errorText = (error) => (error && typeof error.message === 'string' ? error.message : String(error));

/**
 * startFeatures({ page, app, makeContext, importFeature, root, showMessage })
 *   page          'screen' | 'lens' | 'simulator'
 *   app           the validated App (its normalized `features` list is used)
 *   makeContext   (name, options) -> Feature_Context for this page
 *   importFeature (name) -> Promise<module>; defaults to defaultImportFeature
 *   root          element where failure messages are shown (optional)
 *   showMessage   (text) -> element; replaces the default error panel in root
 * Resolves to { api, results, stopAll() }:
 *   api      name -> Feature_Api for every Feature started on this page
 *            (a stub { state: 'unavailable', error } for a failed one)
 *   results  [{ name, ok, error }] in start order
 */
export async function startFeatures({ page, app, makeContext, importFeature = defaultImportFeature, root = null, showMessage = null } = {}) {
  const api = {};
  const results = [];
  const started = []; // [{ name, stop }] in start order
  const shown = []; // message elements to remove on stopAll
  let stopped = false;

  const show = (text) => {
    let el = null;
    try {
      if (showMessage) el = showMessage(text);
      else if (root) el = showError(root, text);
    } catch {
      el = null;
    }
    if (el) shown.push(el);
  };

  const stopOne = ({ stop }) => {
    if (typeof stop !== 'function') return;
    try {
      const done = stop();
      if (done && typeof done.catch === 'function') done.catch(() => {});
    } catch {
      // A failing stop must not keep the other Features running.
    }
  };

  for (const { name, options = {} } of featuresForPage(app, page)) {
    try {
      const mod = await importFeature(name);
      if (!mod || typeof mod.start !== 'function') throw new Error('the module has no start(context, options) function');
      const context = makeContext ? makeContext(name, options) ?? {} : {};
      // The Features started before this one, so it reaches the ones it requires.
      context.features = Object.freeze({ ...api });
      const result = (await mod.start(context, options)) ?? {};
      started.push({ name, stop: result.stop });
      api[name] = result.api ?? {};
      results.push({ name, ok: true, error: null });
    } catch (error) {
      const message = `Feature "${name}" could not start: ${errorText(error)}`;
      api[name] = Object.freeze({ state: 'unavailable', error: message });
      results.push({ name, ok: false, error: message });
      show(message);
    }
  }

  return {
    api,
    results,
    /** Stops every started Feature in reverse start order and removes the shown messages. */
    stopAll() {
      if (stopped) return;
      stopped = true;
      for (const entry of started.reverse()) stopOne(entry);
      started.length = 0;
      for (const el of shown) {
        if (el.remove) el.remove();
        else el.parentNode?.removeChild(el);
      }
      shown.length = 0;
    },
  };
}
