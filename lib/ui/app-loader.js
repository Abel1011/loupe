// App loader: finds the app, checks it against the app contract, and on any
// problem reports an error and returns without calling app code.
//
// The app is either given directly (an imported module or the app object,
// as a framework component would pass it) or named by a path: the `app`
// option or the `app` URL parameter.

import { validateApp } from '../core/contract.js';
import { showError } from './panel.js';

/**
 * loadApp(searchParams, { root, origin, app, importModule, onError })
 * Resolves to the validated app, or null after calling onError (which shows
 * an error panel in root by default). Apps loaded by path must be served from
 * `origin`.
 */
export async function loadApp(searchParams, { root, origin, app = null, importModule = (url) => import(url), onError = (text) => showError(root, text) } = {}) {
  if (app && typeof app !== 'string') {
    try {
      return validateApp(app);
    } catch (error) {
      onError(error.message);
      return null;
    }
  }
  const appPath = typeof app === 'string' ? app : searchParams?.get('app');
  if (!appPath) {
    onError('Missing "app" parameter: add ?app=/path/to/your-app.js to the address.');
    return null;
  }
  let url;
  try {
    url = new URL(appPath, origin);
  } catch {
    onError(`Could not load the app "${appPath}": not a valid path.`);
    return null;
  }
  if (url.origin !== new URL(origin).origin) {
    onError(`Could not load the app "${appPath}": apps must be served by this server.`);
    return null;
  }
  let mod;
  try {
    mod = await importModule(url.href);
  } catch (error) {
    onError(`Could not load the app "${appPath}": ${error.message}`);
    return null;
  }
  try {
    return validateApp(mod);
  } catch (error) {
    onError(`${error.message} (in ${appPath})`);
    return null;
  }
}
