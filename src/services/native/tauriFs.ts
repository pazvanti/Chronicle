import { invoke, isTauri } from '@tauri-apps/api/core';

export { isTauri };

/**
 * Prompts user to pick an existing manuscript/project file to open (.chronicle, .epub, .md).
 * Returns the selected absolute path on disk, or null if cancelled.
 */
export async function pickFileToOpen(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const result = await invoke<string | null>('pick_file_to_open');
    return result || null;
  } catch (err) {
    console.error('Failed to pick file to open via Tauri:', err);
    return null;
  }
}

export interface SaveFileFilter {
  name: string;
  extensions: string[];
  mimeType: string;
}

export interface SaveFileResult {
  saved: boolean;
  cancelled: boolean;
  fileName?: string;
  filePath?: string;
}

interface BrowserSaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<{
    name?: string;
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

/**
 * Prompts user with a native Save File Dialog to choose destination path.
 * Defaults to Chronicle Project (.chronicle) filter when filterName/extensions are omitted.
 * Returns the selected absolute path on disk, or null if cancelled.
 */
export async function pickFileToSave(
  defaultName?: string,
  filterName?: string,
  extensions?: string[]
): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const result = await invoke<string | null>('pick_file_to_save', {
      defaultName,
      filterName,
      extensions,
    });
    return result || null;
  } catch (err) {
    console.error('Failed to pick file to save via Tauri:', err);
    return null;
  }
}

function toBlob(data: Blob | Uint8Array | ArrayBuffer | string, mimeType: string): Blob {
  if (data instanceof Blob) return data;
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    return new Blob([copy.buffer], { type: mimeType });
  }
  return new Blob([data], { type: mimeType });
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Saves an exported file by prompting the user to choose the destination:
 * - In Tauri desktop: opens the native OS Save File dialog and writes directly to disk.
 * - In Chromium browsers: opens `window.showSaveFilePicker` immediately (preserving user gesture),
 *   then runs `produceData` and writes to the selected file handle.
 * - In unsupported browsers (e.g. Firefox/Safari): falls back to standard browser download.
 */
export async function saveFileWithDialog(
  defaultName: string,
  filter: SaveFileFilter,
  produceData: Blob | Uint8Array | ArrayBuffer | string | (() => Promise<Blob | Uint8Array | ArrayBuffer | string> | Blob | Uint8Array | ArrayBuffer | string)
): Promise<SaveFileResult> {
  const resolveData = async () =>
    typeof produceData === 'function' ? await produceData() : produceData;

  const primaryExt = filter.extensions[0]?.toLowerCase() || '';

  // 1. Tauri Desktop: native Save File Dialog + direct disk write
  if (isTauri()) {
    const filterLabel =
      filter.extensions.length > 0
        ? `${filter.name} (${filter.extensions.map(e => `*.${e}`).join(', ')})`
        : filter.name;

    let destinationPath = await pickFileToSave(defaultName, filterLabel, filter.extensions);
    if (!destinationPath) {
      return { saved: false, cancelled: true };
    }

    if (
      primaryExt &&
      !filter.extensions.some(ext => destinationPath!.toLowerCase().endsWith(`.${ext.toLowerCase()}`))
    ) {
      destinationPath += `.${primaryExt}`;
    }

    const raw = await resolveData();
    const payload: Uint8Array | ArrayBuffer | Blob =
      typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;

    await writeLocalBinaryFile(destinationPath, payload);
    const savedName = destinationPath.split(/[\\/]/).pop() || defaultName;
    return {
      saved: true,
      cancelled: false,
      fileName: savedName,
      filePath: destinationPath,
    };
  }

  // 2. Web Browser: File System Access API (showSaveFilePicker) when supported
  const win = typeof window !== 'undefined' ? (window as BrowserSaveFilePickerWindow) : undefined;
  if (win && typeof win.showSaveFilePicker === 'function') {
    const cleanMime = filter.mimeType.split(';')[0].trim() || 'application/octet-stream';
    const acceptExts = filter.extensions.map(ext => (ext.startsWith('.') ? ext : `.${ext}`));

    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: defaultName,
        types: [
          {
            description: filter.name,
            accept: { [cleanMime]: acceptExts },
          },
        ],
      });

      const raw = await resolveData();
      const blob = toBlob(raw, filter.mimeType);
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();

      return {
        saved: true,
        cancelled: false,
        fileName: handle.name || defaultName,
      };
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { saved: false, cancelled: true };
      }
      // Fall back to standard browser download if showSaveFilePicker is blocked (e.g. iframe/gesture)
      console.warn('showSaveFilePicker unavailable, falling back to browser download:', err);
    }
  }

  // 3. Fallback: standard browser download
  const raw = await resolveData();
  const blob = toBlob(raw, filter.mimeType);
  triggerBrowserDownload(blob, defaultName);
  return {
    saved: true,
    cancelled: false,
    fileName: defaultName,
  };
}

/**
 * Reads binary file contents from a local path on disk.
 */
export async function readLocalBinaryFile(path: string): Promise<Uint8Array> {
  if (!isTauri()) {
    throw new Error('Native file system operations are only supported in desktop app mode.');
  }
  const bytes = await invoke<number[]>('read_binary_file', { path });
  return new Uint8Array(bytes);
}

/**
 * Writes binary file contents directly to a local path on disk (overwriting existing file).
 */
export async function writeLocalBinaryFile(
  path: string,
  data: Uint8Array | ArrayBuffer | Blob
): Promise<void> {
  if (!isTauri()) {
    throw new Error('Native file system operations are only supported in desktop app mode.');
  }
  let uint8: Uint8Array;
  if (data instanceof Uint8Array) {
    uint8 = data;
  } else if (data instanceof ArrayBuffer) {
    uint8 = new Uint8Array(data);
  } else {
    const buffer = await data.arrayBuffer();
    uint8 = new Uint8Array(buffer);
  }

  await invoke('write_binary_file', { path, contents: Array.from(uint8) });
}

/**
 * Checks if a file exists on disk.
 */
export async function checkLocalFileExists(path: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    return await invoke<boolean>('file_exists', { path });
  } catch {
    return false;
  }
}
