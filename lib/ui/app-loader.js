// App loader: the `app` URL parameter names the app module. The loader
// imports it, checks it against the app contract, and on any problem shows an
// error and returns without calling app code.

import { validateApp } from '../core/contract.js';
import { showError } from './panel.js';

/**
 * loadApp(searchParams, { root, origin, importModule })
 * Resolves to the validated app, or null after showing an error in root.
 * Only same-origin app modules are loaded.
 */
export async function loadApp(searchParams, { root, origin, importModule = (url) => import(url) } = {}) {
  const appPath = searchParams.get('app');
  if (!appPath) {
    showError(root, 'Missing "app" parameter: add ?app=/path/to/your-app.js to the address.');
    return null;
  }
  let url;
  try {
    url = new URL(appPath, origin);
  } catch {
    showError(root, `Could not load the app "${appPath}": not a valid path.`);
    return null;
  }
  if (url.origin !== new URL(origin).origin) {
    showError(root, `Could not load the app "${appPath}": apps must be served by this server.`);
    return null;
  }
  let mod;
  try {
    mod = await importModule(url.href);
  } catch (error) {
    showError(root, `Could not load the app "${appPath}": ${error.message}`);
    return null;
  }
  try {
    return validateApp(mod);
  } catch (error) {
    showError(root, `${error.message} (in ${appPath})`);
    return null;
  }
}
