import { Platform } from 'react-native';

/**
 * On web, expo-sqlite holds the diary from a worker. Browsers can keep a page frozen in memory
 * after leaving it (for Google's sign-in, say), worker and all, and the page that comes back then
 * finds the diary in use; Safari can hold on until the tab is closed. expo-sqlite doesn't expose
 * its worker, so note each one as it's created and stop it on the way out. SQLite's journal covers
 * a write cut short, exactly as when a tab is closed.
 */
if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.Worker === 'function') {
  const workers = new Set<Worker>();

  window.Worker = class extends window.Worker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      workers.add(this);
    }
  };

  window.addEventListener('pagehide', () => {
    workers.forEach((worker) => worker.terminate());
    workers.clear();
  });

  // Brought back from memory by the back button, without its database: start afresh.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload();
  });
}
