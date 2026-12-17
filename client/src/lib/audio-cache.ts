/**
 * Persistent Client-Side Offline Audio Cache (IndexedDB)
 *
 * Stores preloaded / previously streamed lesson audio blobs locally in IndexedDB
 * so roadtrip courses play at 0ms startup, survive iOS tab reloads, support instant
 * 0.5x–3.0x speed + ±15s scrubbing, and keep playing even without cell service.
 */

const DB_NAME = "synapse_offline_audio_v1";
const DB_VERSION = 1;
const STORE_NAME = "audio_units";
const MAX_LOCAL_BYTES = 250 * 1024 * 1024; // 250 MB client cap (~35+ hours of MP3)

export interface OfflineAudioRecord {
  key: string; // u:${unitId}:${voiceKey}
  topicId: number;
  unitId: number;
  voiceKey: string;
  unitTitle: string;
  courseTitle: string;
  format: string;
  blob: Blob;
  bytes: number;
  durationSec: number | null;
  createdAt: number;
  lastUsedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openAudioDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
        store.createIndex("by_topic", "topicId", { unique: false });
        store.createIndex("by_last_used", "lastUsedAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error("Failed to open IndexedDB audio cache"));
    };
  });
  return dbPromise;
}

export function makeOfflineAudioKey(unitId: number, voiceKey: string): string {
  return `u:${unitId}:${voiceKey || "default"}`;
}

export async function getOfflineUnitAudio(
  unitId: number,
  voiceKey: string,
): Promise<OfflineAudioRecord | null> {
  try {
    const db = await openAudioDb();
    const key = makeOfflineAudioKey(unitId, voiceKey);
    const rec = await new Promise<OfflineAudioRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as OfflineAudioRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!rec || !(rec.blob instanceof Blob) || rec.blob.size === 0) return null;

    // Touch lastUsedAt asynchronously
    void (async () => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put({ ...rec, lastUsedAt: Date.now() });
      } catch {
        /* non-fatal */
      }
    })();
    return rec;
  } catch {
    return null;
  }
}

export async function saveOfflineUnitAudio(params: {
  topicId: number;
  unitId: number;
  voiceKey: string;
  unitTitle?: string;
  courseTitle?: string;
  format?: string;
  blob: Blob;
  durationSec?: number | null;
}): Promise<void> {
  try {
    if (!params.blob || params.blob.size === 0) return;
    const db = await openAudioDb();
    const now = Date.now();
    const record: OfflineAudioRecord = {
      key: makeOfflineAudioKey(params.unitId, params.voiceKey),
      topicId: params.topicId,
      unitId: params.unitId,
      voiceKey: params.voiceKey,
      unitTitle: params.unitTitle || `Unit #${params.unitId}`,
      courseTitle: params.courseTitle || "",
      format: params.format || "mp3",
      blob: params.blob,
      bytes: params.blob.size,
      durationSec: params.durationSec ?? null,
      createdAt: now,
      lastUsedAt: now,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    void enforceLocalAudioQuota(db).catch(() => {});
  } catch {
    // Non-fatal on private browsing / quota exceeded
  }
}

async function enforceLocalAudioQuota(db: IDBDatabase): Promise<void> {
  const all = await new Promise<OfflineAudioRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result as OfflineAudioRecord[]) || []);
    req.onerror = () => reject(req.error);
  });

  let totalBytes = all.reduce((sum, r) => sum + (r.bytes || 0), 0);
  if (totalBytes <= MAX_LOCAL_BYTES) return;

  const target = Math.floor(MAX_LOCAL_BYTES * 0.8);
  const sorted = all.sort((a, b) => (a.lastUsedAt || 0) - (b.lastUsedAt || 0));
  const keysToDelete: string[] = [];
  for (const r of sorted) {
    if (totalBytes <= target) break;
    keysToDelete.push(r.key);
    totalBytes -= r.bytes || 0;
  }

  if (keysToDelete.length > 0) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const k of keysToDelete) store.delete(k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

export async function listOfflineCourseUnits(
  topicId: number,
  voiceKey?: string,
): Promise<{ unitIds: number[]; totalBytes: number; count: number }> {
  try {
    const db = await openAudioDb();
    const rows = await new Promise<OfflineAudioRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const idx = tx.objectStore(STORE_NAME).index("by_topic");
      const req = idx.getAll(topicId);
      req.onsuccess = () => resolve((req.result as OfflineAudioRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    const filtered = voiceKey ? rows.filter((r) => r.voiceKey === voiceKey) : rows;
    const unitIdSet = new Set<number>();
    let totalBytes = 0;
    for (const r of filtered) {
      unitIdSet.add(r.unitId);
      totalBytes += r.bytes || 0;
    }
    return {
      unitIds: Array.from(unitIdSet),
      totalBytes,
      count: unitIdSet.size,
    };
  } catch {
    return { unitIds: [], totalBytes: 0, count: 0 };
  }
}

export async function clearOfflineCourseAudio(topicId: number): Promise<number> {
  try {
    const db = await openAudioDb();
    const rows = await new Promise<OfflineAudioRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).index("by_topic").getAll(topicId);
      req.onsuccess = () => resolve((req.result as OfflineAudioRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    if (rows.length === 0) return 0;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const r of rows) store.delete(r.key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return rows.length;
  } catch {
    return 0;
  }
}

export async function clearAllOfflineAudio(): Promise<void> {
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore */
  }
}

export async function getOfflineStorageSummary(): Promise<{
  totalBytes: number;
  unitCount: number;
  courseCount: number;
  quotaBytes: number | null;
}> {
  try {
    const db = await openAudioDb();
    const rows = await new Promise<OfflineAudioRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as OfflineAudioRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    const courses = new Set(rows.map((r) => r.topicId));
    const totalBytes = rows.reduce((sum, r) => sum + (r.bytes || 0), 0);
    let quotaBytes: number | null = null;
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate().catch(() => null);
      if (est && typeof est.quota === "number") quotaBytes = est.quota;
    }
    return {
      totalBytes,
      unitCount: rows.length,
      courseCount: courses.size,
      quotaBytes,
    };
  } catch {
    return { totalBytes: 0, unitCount: 0, courseCount: 0, quotaBytes: null };
  }
}

export function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
