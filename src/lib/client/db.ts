"use client";
import Dexie, { type EntityTable } from "dexie";

/**
 * All chat history lives in the employee's browser (IndexedDB via Dexie).
 * There is no server-side transcript store.
 */

export type ToolTrace = { id: string; name: string; label: string; ok?: boolean; source?: "web" | "scaleskus" | "google" | "sheets" | "tool" };

export type Conversation = {
  id: string;
  title: string;
  titleAuto: boolean;
  createdAt: number;
  updatedAt: number;
  model: string;
  /** Rolling summary of the oldest `summarizedCount` messages. */
  summary?: string;
  summarizedCount: number;
};

export type Message = {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "tool";
  content: string;
  createdAt: number;
  attachmentIds: string[];
  model?: string;
  /** Name of the provider that answered (custom providers), for the model label under the answer. */
  provider?: string;
  tools?: ToolTrace[];
  artifacts?: { kind: "sheet"; json: string }[];
  status?: "complete" | "streaming" | "stopped" | "error";
  error?: string;
  errorCode?: string;
  notes?: string[];
};

export type Attachment = {
  id: string;
  conversationId: string;
  messageId?: string;
  name: string;
  mime: string;
  kind: "image" | "document";
  size: number;
  createdAt: number;
  /** Extracted text for documents. */
  text?: string;
  /** Vision-model analysis for images (cached so it is done once). */
  analysis?: string;
  /** Image or spreadsheet bytes, kept locally for previews, first-time vision analysis, and heavy Excel tools. */
  blob?: Blob;
  /** Google Drive file reference when attached from the Drive Picker. */
  driveFile?: { id: string; mime: string; name: string; webViewLink?: string };
  meta?: { pages?: number; sheets?: { name: string; rows: number; cols: number }[]; warnings?: string[]; ocr?: boolean; truncated?: boolean };
};

export type SecretRecord = {
  id: string; // "ai" | "ai:<uuid>" (extra AI keys) | "vision" | "master-key"
  key?: CryptoKey;
  iv?: Uint8Array;
  ciphertext?: ArrayBuffer;
  hint?: string;
  updatedAt: number;
  /** When the key was first added (rotation order). */
  addedAt?: number;
  /** Last provider problem with this key (no key material, just the error code/message). */
  status?: { code: string; message: string; at: number } | null;
};

export type SettingRecord = { id: string; value: unknown };

export class AtilDB extends Dexie {
  conversations!: EntityTable<Conversation, "id">;
  messages!: EntityTable<Message, "id">;
  attachments!: EntityTable<Attachment, "id">;
  vault!: EntityTable<SecretRecord, "id">;
  settings!: EntityTable<SettingRecord, "id">;

  constructor(name = "atil-ai") {
    super(name);
    this.version(1).stores({
      conversations: "&id, updatedAt, createdAt",
      messages: "&id, conversationId, [conversationId+createdAt]",
      attachments: "&id, conversationId, messageId",
      vault: "&id",
      settings: "&id",
    });
  }
}

let _db: AtilDB | null = null;
export function db(): AtilDB {
  if (!_db) _db = new AtilDB();
  return _db;
}

/** For tests. */
export function setDb(d: AtilDB) {
  _db = d;
}

export function uid(): string {
  return crypto.randomUUID();
}
