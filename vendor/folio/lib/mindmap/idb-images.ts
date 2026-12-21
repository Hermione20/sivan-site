import type { MindMapDocument, MindMapNode } from "./types.js";

const DB_NAME = "folio-mindmap-assets";
const DB_VERSION = 1;
const STORE_NAME = "images";
const IDB_SCHEME = "idb://";
const MAX_EDGE_PX = 1600;

interface StoredImageRecord {
  id: string;
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
  createdAt: number;
}

export interface SavedLocalImage {
  idbUrl: string;
  width: number;
  height: number;
}

const objectUrlCache = new Map<string, string>();

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IDB"));
  });
}

async function readImageRecord(id: string): Promise<StoredImageRecord | null> {
  const db = await openAssetDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => {
      resolve((req.result as StoredImageRecord | undefined) ?? null);
    };
    req.onerror = () => reject(req.error ?? new Error("Failed to read image"));
    tx.oncomplete = () => db.close();
  });
}

async function writeImageRecord(record: StoredImageRecord): Promise<void> {
  const db = await openAssetDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Failed to save image"));
    };
  });
}

async function loadImageDimensions(blob: Blob): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      cleanup: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = url;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise(resolve => {
    canvas.toBlob(blob => resolve(blob), mimeType, quality);
  });
}

async function compressImageBlob(
  file: File | Blob
): Promise<{ blob: Blob; width: number; height: number; mimeType: string }> {
  const loaded = await loadImageDimensions(file);
  try {
    const srcW = Math.max(1, loaded.width);
    const srcH = Math.max(1, loaded.height);
    const maxDim = Math.max(srcW, srcH);
    const scale = maxDim > MAX_EDGE_PX ? MAX_EDGE_PX / maxDim : 1;
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }
    loaded.draw(ctx, targetW, targetH);

    const webpBlob = await canvasToBlob(canvas, "image/webp", 0.86);
    if (webpBlob && webpBlob.type === "image/webp") {
      return {
        blob: webpBlob,
        width: targetW,
        height: targetH,
        mimeType: "image/webp",
      };
    }

    const pngBlob = await canvasToBlob(canvas, "image/png");
    if (pngBlob) {
      return {
        blob: pngBlob,
        width: targetW,
        height: targetH,
        mimeType: "image/png",
      };
    }

    return {
      blob: file,
      width: targetW,
      height: targetH,
      mimeType: file.type || "image/png",
    };
  } finally {
    loaded.cleanup();
  }
}

export async function saveLocalImage(file: File | Blob): Promise<SavedLocalImage> {
  const compressed = await compressImageBlob(file);
  const id = generateId();
  const idbUrl = `${IDB_SCHEME}${id}`;

  await writeImageRecord({
    id,
    blob: compressed.blob,
    width: compressed.width,
    height: compressed.height,
    mimeType: compressed.mimeType,
    createdAt: Date.now(),
  });

  const objUrl = URL.createObjectURL(compressed.blob);
  objectUrlCache.set(idbUrl, objUrl);

  return {
    idbUrl,
    width: compressed.width,
    height: compressed.height,
  };
}

export async function resolveIdbImage(src: string): Promise<string> {
  if (!src || !src.startsWith(IDB_SCHEME)) return src;
  const cached = objectUrlCache.get(src);
  if (cached) return cached;

  const id = src.slice(IDB_SCHEME.length);
  if (!id) return "";

  try {
    const record = await readImageRecord(id);
    if (!record) return "";
    const url = URL.createObjectURL(record.blob);
    objectUrlCache.set(src, url);
    return url;
  } catch {
    return "";
  }
}

export async function resolveIdbImageAsDataUrl(src: string): Promise<string> {
  if (!src || !src.startsWith(IDB_SCHEME)) return src;
  const id = src.slice(IDB_SCHEME.length);
  if (!id) return "";

  try {
    const record = await readImageRecord(id);
    if (!record) return "";
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(typeof reader.result === "string" ? reader.result : "");
      };
      reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
      reader.readAsDataURL(record.blob);
    });
  } catch {
    return "";
  }
}

function collectNodeImageSrcs(node: MindMapNode, out: Set<string>, nestDepth = 0): void {
  if (node.image?.src && node.image.src.startsWith(IDB_SCHEME)) {
    out.add(node.image.src);
  }
  if (node.nestedMap?.doc && nestDepth < 2) {
    collectNodeImageSrcs(node.nestedMap.doc.root, out, nestDepth + 1);
    for (const fn of node.nestedMap.doc.floatingNodes ?? []) {
      collectNodeImageSrcs(fn, out, nestDepth + 1);
    }
  }
  if (node.children) {
    for (const child of node.children) {
      collectNodeImageSrcs(child, out, nestDepth);
    }
  }
}

export async function collectResolvedImages(
  doc: MindMapDocument,
  asDataUrl = false
): Promise<Map<string, string>> {
  const sources = new Set<string>();
  collectNodeImageSrcs(doc.root, sources, 0);
  if (doc.floatingNodes) {
    for (const fn of doc.floatingNodes) {
      collectNodeImageSrcs(fn, sources, 0);
    }
  }

  const result = new Map<string, string>();
  if (sources.size === 0) return result;

  const entries = await Promise.all(
    Array.from(sources).map(async src => {
      const resolved = asDataUrl ? await resolveIdbImageAsDataUrl(src) : await resolveIdbImage(src);
      return [src, resolved] as const;
    })
  );

  for (const [src, resolved] of entries) {
    if (resolved) {
      result.set(src, resolved);
    }
  }
  return result;
}
