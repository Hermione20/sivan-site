import { cloneDoc } from "./operations.js";
import type { MindMapDocument } from "./types.js";

export interface HistoryEntry {
  doc: MindMapDocument;
  selectedIds: string[];
}

export class HistoryStack {
  private entries: HistoryEntry[] = [];
  private cursor = -1;
  private readonly maxSize: number;

  constructor(initialDoc?: MindMapDocument, maxSize = 100) {
    this.maxSize = Math.max(1, maxSize);
    if (initialDoc) {
      this.reset(initialDoc);
    }
  }

  push(doc: MindMapDocument, selectedIds: string[] = []): void {
    if (this.cursor < this.entries.length - 1) {
      this.entries = this.entries.slice(0, this.cursor + 1);
    }
    this.entries.push({
      doc: cloneDoc(doc),
      selectedIds: [...selectedIds],
    });
    if (this.entries.length > this.maxSize) {
      const overflow = this.entries.length - this.maxSize;
      this.entries.splice(0, overflow);
    }
    this.cursor = this.entries.length - 1;
  }

  canUndo(): boolean {
    return this.cursor > 0;
  }

  canRedo(): boolean {
    return this.cursor >= 0 && this.cursor < this.entries.length - 1;
  }

  undo(): HistoryEntry | null {
    if (!this.canUndo()) return null;
    this.cursor -= 1;
    const entry = this.entries[this.cursor];
    return {
      doc: cloneDoc(entry.doc),
      selectedIds: [...entry.selectedIds],
    };
  }

  redo(): HistoryEntry | null {
    if (!this.canRedo()) return null;
    this.cursor += 1;
    const entry = this.entries[this.cursor];
    return {
      doc: cloneDoc(entry.doc),
      selectedIds: [...entry.selectedIds],
    };
  }

  reset(doc: MindMapDocument, selectedIds: string[] = []): void {
    this.entries = [
      {
        doc: cloneDoc(doc),
        selectedIds: [...selectedIds],
      },
    ];
    this.cursor = 0;
  }

  getCurrent(): HistoryEntry | null {
    if (this.cursor < 0 || this.cursor >= this.entries.length) return null;
    const entry = this.entries[this.cursor];
    return {
      doc: cloneDoc(entry.doc),
      selectedIds: [...entry.selectedIds],
    };
  }

  get length(): number {
    return this.entries.length;
  }
}
