import { isAppMode, isVendorAppMode, isAdminAppMode } from './lib/mode';

/**
 * After a new deploy the file names of the page's pieces change. A tab that was opened before still asks for the old
 * names; the server has no such file and answers with the home page (HTML), so loading the piece fails. Loading the
 * page again fetches the new names. Once per 30 seconds at most, so a real outage can't loop.
 */
const RELOAD_KEY = 'lt_chunk_reload';
function reloadForNewVersion() {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { /* storage unavailable: still reload once below */ }
  window.location.reload();
  return true;
}
window.addEventListener('vite:preloadError', (e) => { if (reloadForNewVersion()) e.preventDefault(); });
window.addEventListener('unhandledrejection', (e) => {
  if (/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(String(e.reason?.message || e.reason))) reloadForNewVersion();
});

// One project, four experiences. Only the chosen one (and its CSS) is downloaded.
if (isAdminAppMode()) import('./admin-app/entry.jsx');
else if (isVendorAppMode()) import('./vendor-app/entry.jsx');
else if (isAppMode()) import('./app/entry.jsx');
else import('./entry-web.jsx');
