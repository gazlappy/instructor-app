import { Platform } from 'react-native';

/** What expo-sqlite calls a file SQLite gave no name. Named ones start with a slash. */
const NAMELESS = /^0\.[0-9a-z]+$/;
/** Where expo-sqlite keeps its files, each starting with its name in this many bytes. */
const DIRECTORY = 'expo-sqlite';
const NAME_BYTES = 512;

/**
 * Empties the nameless files that a double start (below) left behind. They hold nothing, but
 * expo-sqlite has room for six files and never clears these, and with none free nothing can be saved.
 */
async function clearStrayFiles(): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle(DIRECTORY);
  const strays: string[] = [];
  for await (const [name, handle] of directory as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (handle.kind !== 'file') continue;
    const file = await (handle as FileSystemFileHandle).getFile();
    const header = new Uint8Array(await file.slice(0, NAME_BYTES).arrayBuffer());
    if (NAMELESS.test(new TextDecoder().decode(header.subarray(0, header.indexOf(0))))) strays.push(name);
  }
  for (const name of strays) {
    // Put back empty, since the number of files is the number expo-sqlite has room for.
    await directory.removeEntry(name);
    await directory.getFileHandle(name, { create: true });
  }
}

/**
 * On web, expo-sqlite runs the diary in a worker that it doesn't expose, so its `Worker` is replaced
 * by one that works around two problems.
 *
 * Browsers can keep a page frozen in memory after leaving it (for Google's sign-in, say), worker and
 * all, and the page that comes back then finds the diary in use; Safari can hold on until the tab is
 * closed. So each worker is stopped on the way out. SQLite's journal covers a write cut short,
 * exactly as when a tab is closed.
 *
 * A second message arriving while SQLite is still loading loads it twice, and one copy then uses the
 * other's memory: the diary opens blank and nameless. So the rest wait for the first one's reply.
 */
if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.Worker === 'function') {
  const workers = new Set<Worker>();

  window.Worker = class extends window.Worker {
    private started: Promise<void> | null = null;

    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      workers.add(this);
    }

    postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]): void {
      const send = () => super.postMessage(message, options as StructuredSerializeOptions);
      if (this.started) {
        void this.started.then(send);
        return;
      }
      const answered = new Promise<void>((resolve) => {
        this.addEventListener('message', () => resolve(), { once: true });
        this.addEventListener('error', () => resolve(), { once: true });
      });
      this.started = clearStrayFiles()
        // There is no folder yet, or another tab has the diary, which opening it will report.
        .catch(() => {})
        .then(send)
        .then(() => answered);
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
