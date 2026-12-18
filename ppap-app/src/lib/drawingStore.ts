import type { RenderedDrawing } from '../types';

const DB_NAME = 'wm_ppap_drawing_store_v1';
const STORE_NAME = 'drawings';

interface StoredDrawingRecord {
  key: string;
  fileName: string;
  dataUrl: string;
  width: number;
  height: number;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function savePersistedDrawing(key: string, drawing: RenderedDrawing): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredDrawingRecord = {
        key,
        fileName: drawing.fileName,
        dataUrl: drawing.dataUrl,
        width: drawing.width,
        height: drawing.height,
        updatedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal if browser blocks IndexedDB
  }
}

export async function deletePersistedDrawing(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal
  }
}

export async function loadPersistedDrawing(key: string): Promise<RenderedDrawing | null> {
  try {
    const db = await openDb();
    const record = await new Promise<StoredDrawingRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as StoredDrawingRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();

    if (!record || !record.dataUrl) return null;

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to decode persisted drawing'));
      image.src = record.dataUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = record.width || img.naturalWidth;
    canvas.height = record.height || img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }

    return {
      fileName: record.fileName,
      width: canvas.width,
      height: canvas.height,
      dataUrl: record.dataUrl,
      canvas,
    };
  } catch {
    return null;
  }
}
