import { sanitizeBackUrl } from "./sanitize.js";
import type { MindMapDocument, MindMapStructure, MindMapThemeId } from "./types.js";

const VIEWER_PREFS_KEY = "folio-mindmap:prefs";
const EDITOR_DRAFT_KEY = "folio-mindmap:editor-draft";
const HANDOFF_PREFIX = "folio-mindmap:handoff:";
const MAX_HANDOFF_ITEMS = 8;

export interface MindMapViewerPrefs {
  structure?: MindMapStructure;
  theme?: MindMapThemeId;
  expandLevel?: number;
}

export interface EditorHandoffPayload {
  doc: MindMapDocument;
  backUrl: string;
  createdAt?: number;
}

function readJsonStorage<T>(storage: Storage | undefined, key: string): T | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonStorage(storage: Storage | undefined, key: string, value: unknown): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function getLocalStorage(): Storage | undefined {
  return typeof window !== "undefined" ? window.localStorage : undefined;
}

function getSessionStorage(): Storage | undefined {
  return typeof window !== "undefined" ? window.sessionStorage : undefined;
}

function isValidMindMapDoc(doc: unknown): doc is MindMapDocument {
  if (!doc || typeof doc !== "object") return false;
  const candidate = doc as Partial<MindMapDocument>;
  return (
    (candidate.format === "folio-mindmap-v1" || candidate.format === "brushup-mindmap-v1") &&
    Boolean(candidate.root) &&
    typeof candidate.root === "object"
  );
}

export function loadViewerPrefs(mapId: string): MindMapViewerPrefs {
  if (!mapId) return {};
  const all = readJsonStorage<Record<string, MindMapViewerPrefs>>(
    getLocalStorage(),
    VIEWER_PREFS_KEY
  );
  if (!all || typeof all !== "object") return {};
  const entry = all[mapId];
  return entry && typeof entry === "object" ? entry : {};
}

export function saveViewerPrefs(mapId: string, prefs: MindMapViewerPrefs): void {
  if (!mapId) return;
  const storage = getLocalStorage();
  const all = readJsonStorage<Record<string, MindMapViewerPrefs>>(storage, VIEWER_PREFS_KEY) ?? {};
  const prev = all[mapId] ?? {};
  all[mapId] = { ...prev, ...prefs };
  writeJsonStorage(storage, VIEWER_PREFS_KEY, all);
}

export function loadEditorDraft(): MindMapDocument | null {
  const doc = readJsonStorage<unknown>(getLocalStorage(), EDITOR_DRAFT_KEY);
  return isValidMindMapDoc(doc) ? doc : null;
}

export function saveEditorDraft(doc: MindMapDocument): void {
  if (!isValidMindMapDoc(doc)) return;
  writeJsonStorage(getLocalStorage(), EDITOR_DRAFT_KEY, doc);
}

export function clearEditorDraft(): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(EDITOR_DRAFT_KEY);
  } catch {
    // Ignore storage errors in private contexts
  }
}

function pruneOldHandoffs(storage: Storage): void {
  try {
    const items: Array<{ key: string; createdAt: number }> = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(HANDOFF_PREFIX)) continue;
      const payload = readJsonStorage<EditorHandoffPayload>(storage, k);
      items.push({ key: k, createdAt: payload?.createdAt ?? 0 });
    }
    if (items.length <= MAX_HANDOFF_ITEMS) return;
    items.sort((a, b) => a.createdAt - b.createdAt);
    const removeCount = items.length - MAX_HANDOFF_ITEMS;
    for (let i = 0; i < removeCount; i++) {
      storage.removeItem(items[i].key);
    }
  } catch {
    // Ignore
  }
}

export function createEditorHandoff(doc: MindMapDocument, backUrl: string): string {
  const storage = getSessionStorage();
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  if (!storage) return key;
  pruneOldHandoffs(storage);
  const payload: EditorHandoffPayload = {
    doc,
    backUrl: sanitizeBackUrl(backUrl),
    createdAt: Date.now(),
  };
  writeJsonStorage(storage, `${HANDOFF_PREFIX}${key}`, payload);
  return key;
}

export function consumeEditorHandoff(
  key: string
): { doc: MindMapDocument; backUrl: string } | null {
  if (!key) return null;
  const storage = getSessionStorage();
  const payload = readJsonStorage<EditorHandoffPayload>(storage, `${HANDOFF_PREFIX}${key}`);
  if (!payload || !isValidMindMapDoc(payload.doc)) return null;
  return {
    doc: payload.doc,
    backUrl: sanitizeBackUrl(typeof payload.backUrl === "string" ? payload.backUrl : ""),
  };
}
