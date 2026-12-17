/**
 * Binary Audio Object Store (Disk-backed, S3/R2-ready interface + PostgreSQL metadata index)
 *
 * Replaces storing multi-megabyte base64 WAV strings inside PostgreSQL rows with
 * compact compressed MP3/Opus files on disk (default 5 GB LRU cap ≈ 800+ hours of audio),
 * enabling native HTTP Range (`206 Partial Content`) streaming for iOS Safari lock-screen,
 * CarPlay, Tesla browsers, and instant scrubbing.
 */

import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { getAudioDurationSeconds } from "./tts-service";

const DEFAULT_CACHE_DIR =
  process.env.AUDIO_CACHE_DIR?.trim() ||
  path.resolve(process.cwd(), ".cache", "synapse-audio");

const MAX_CACHE_BYTES = (() => {
  const gb = Number(process.env.AUDIO_CACHE_MAX_GB || "5");
  if (!Number.isFinite(gb) || gb <= 0) return 5 * 1024 * 1024 * 1024;
  return Math.floor(gb * 1024 * 1024 * 1024);
})();

let tableEnsured = false;
let dirEnsured = false;
let gcRunning = false;
let lastGcAt = 0;

export interface StoredAudioObject {
  id: number;
  unitId: number;
  voiceConfigHash: string;
  provider: string;
  format: string;
  filePath: string;
  absolutePath: string;
  byteSize: number;
  durationSec: number | null;
  charCount: number;
  isSharedCatalog: boolean;
}

export function audioFormatToMime(format: string): string {
  switch ((format || "mp3").toLowerCase()) {
    case "mp3":
    case "mpeg":
      return "audio/mpeg";
    case "opus":
    case "ogg":
      return "audio/ogg";
    case "aac":
    case "m4a":
      return "audio/mp4";
    case "flac":
      return "audio/flac";
    case "wav":
    default:
      return "audio/wav";
  }
}

async function ensureCacheDir(): Promise<string> {
  if (!dirEnsured) {
    await fsp.mkdir(DEFAULT_CACHE_DIR, { recursive: true });
    dirEnsured = true;
  }
  return DEFAULT_CACHE_DIR;
}

async function ensureAudioObjectsTable(): Promise<void> {
  if (tableEnsured) return;
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS tts_audio_objects (
        id SERIAL PRIMARY KEY,
        unit_id INTEGER REFERENCES lesson_units(id) ON DELETE CASCADE,
        voice_config_hash TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'synapse_cloud',
        format TEXT NOT NULL DEFAULT 'mp3',
        file_path TEXT NOT NULL,
        byte_size INTEGER NOT NULL DEFAULT 0,
        duration_sec DOUBLE PRECISION,
        char_count INTEGER NOT NULL DEFAULT 0,
        is_shared_catalog BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_accessed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS tts_audio_objects_unit_voice_unique
      ON tts_audio_objects (unit_id, voice_config_hash)
    `);
    tableEnsured = true;
  } catch {
    // Table likely already created by migration 0023 under postgres role
    tableEnsured = true;
  }
}

function safeRelativePath(unitId: number, voiceConfigHash: string, format: string): string {
  const cleanHash = voiceConfigHash.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "default";
  const cleanFmt = format.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "mp3";
  const bucket = String(Math.floor(unitId / 100)).padStart(3, "0");
  return path.join(bucket, `u${unitId}_${cleanHash}.${cleanFmt}`);
}

export async function getStoredAudioObject(
  unitId: number,
  voiceConfigHash: string,
): Promise<StoredAudioObject | null> {
  await ensureAudioObjectsTable();
  const res: any = await db.execute(sql`
    SELECT id, unit_id, voice_config_hash, provider, format, file_path, byte_size,
           duration_sec, char_count, is_shared_catalog
    FROM tts_audio_objects
    WHERE unit_id = ${unitId} AND voice_config_hash = ${voiceConfigHash}
    LIMIT 1
  `);
  const row = (res.rows ?? res)[0];
  if (!row) return null;

  const baseDir = await ensureCacheDir();
  const absPath = path.resolve(baseDir, String(row.file_path));
  // Guard against path traversal
  if (!absPath.startsWith(path.resolve(baseDir))) return null;

  try {
    const stat = await fsp.stat(absPath);
    if (!stat.isFile() || stat.size <= 0) return null;
    // Touch LRU timestamp asynchronously (non-blocking)
    db.execute(sql`
      UPDATE tts_audio_objects SET last_accessed_at = CURRENT_TIMESTAMP WHERE id = ${Number(row.id)}
    `).catch(() => {});
    return {
      id: Number(row.id),
      unitId: Number(row.unit_id),
      voiceConfigHash: String(row.voice_config_hash),
      provider: String(row.provider || "synapse_cloud"),
      format: String(row.format || "mp3"),
      filePath: String(row.file_path),
      absolutePath: absPath,
      byteSize: stat.size,
      durationSec: row.duration_sec != null ? Number(row.duration_sec) : null,
      charCount: Number(row.char_count || 0),
      isSharedCatalog: Boolean(row.is_shared_catalog),
    };
  } catch {
    // File vanished on disk — delete stale metadata row
    await db.execute(sql`DELETE FROM tts_audio_objects WHERE id = ${Number(row.id)}`).catch(() => {});
    return null;
  }
}

export async function saveStoredAudioObject(params: {
  unitId: number;
  voiceConfigHash: string;
  provider: string;
  format: string;
  buffer: Buffer;
  charCount: number;
  isSharedCatalog?: boolean;
}): Promise<StoredAudioObject> {
  await ensureAudioObjectsTable();
  const baseDir = await ensureCacheDir();
  const relPath = safeRelativePath(params.unitId, params.voiceConfigHash, params.format);
  const absPath = path.resolve(baseDir, relPath);
  await fsp.mkdir(path.dirname(absPath), { recursive: true });

  // Atomic write via temp file -> rename
  const tmpPath = `${absPath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fsp.writeFile(tmpPath, params.buffer);
  await fsp.rename(tmpPath, absPath);

  const durationSec = await getAudioDurationSeconds(params.buffer).catch(() => null);
  const byteSize = params.buffer.length;
  const isShared = Boolean(params.isSharedCatalog);

  const res: any = await db.execute(sql`
    INSERT INTO tts_audio_objects (
      unit_id, voice_config_hash, provider, format, file_path, byte_size,
      duration_sec, char_count, is_shared_catalog, last_accessed_at
    ) VALUES (
      ${params.unitId}, ${params.voiceConfigHash}, ${params.provider}, ${params.format},
      ${relPath}, ${byteSize}, ${durationSec}, ${params.charCount}, ${isShared}, CURRENT_TIMESTAMP
    )
    ON CONFLICT (unit_id, voice_config_hash) DO UPDATE
      SET provider = ${params.provider},
          format = ${params.format},
          file_path = ${relPath},
          byte_size = ${byteSize},
          duration_sec = ${durationSec},
          char_count = ${params.charCount},
          is_shared_catalog = ${isShared},
          last_accessed_at = CURRENT_TIMESTAMP
    RETURNING id
  `);
  const id = Number((res.rows ?? res)[0]?.id || 0);

  // Trigger periodic LRU GC in background (at most once every 10 minutes)
  if (Date.now() - lastGcAt > 10 * 60_000) {
    void runAudioCacheLruGc().catch(() => {});
  }

  return {
    id,
    unitId: params.unitId,
    voiceConfigHash: params.voiceConfigHash,
    provider: params.provider,
    format: params.format,
    filePath: relPath,
    absolutePath: absPath,
    byteSize,
    durationSec,
    charCount: params.charCount,
    isSharedCatalog: isShared,
  };
}

export async function runAudioCacheLruGc(): Promise<{ evicted: number; totalBytes: number }> {
  if (gcRunning) return { evicted: 0, totalBytes: 0 };
  gcRunning = true;
  lastGcAt = Date.now();
  try {
    await ensureAudioObjectsTable();
    const sumRes: any = await db.execute(sql`SELECT COALESCE(SUM(byte_size), 0) AS total FROM tts_audio_objects`);
    let totalBytes = Number((sumRes.rows ?? sumRes)[0]?.total || 0);
    if (totalBytes <= MAX_CACHE_BYTES) {
      return { evicted: 0, totalBytes };
    }

    const targetBytes = Math.floor(MAX_CACHE_BYTES * 0.85);
    const oldestRes: any = await db.execute(sql`
      SELECT id, file_path, byte_size
      FROM tts_audio_objects
      ORDER BY last_accessed_at ASC, id ASC
      LIMIT 200
    `);
    const rows = oldestRes.rows ?? oldestRes ?? [];
    const baseDir = await ensureCacheDir();
    let evicted = 0;

    for (const row of rows) {
      if (totalBytes <= targetBytes) break;
      const absPath = path.resolve(baseDir, String(row.file_path));
      if (absPath.startsWith(path.resolve(baseDir))) {
        await fsp.unlink(absPath).catch(() => {});
      }
      await db.execute(sql`DELETE FROM tts_audio_objects WHERE id = ${Number(row.id)}`).catch(() => {});
      totalBytes = Math.max(0, totalBytes - Number(row.byte_size || 0));
      evicted++;
    }
    if (evicted > 0) {
      console.info(`[AudioStore] LRU GC evicted ${evicted} cached audio files (now ${(totalBytes / (1024 * 1024)).toFixed(1)} MB)`);
    }
    return { evicted, totalBytes };
  } finally {
    gcRunning = false;
  }
}

/**
 * Stream a stored audio file with full HTTP Range (`206 Partial Content`) support
 * so iOS Safari, CarPlay, and desktop `<audio>` can seek and stay alive on lock screens.
 */
export function streamAudioFileWithRange(
  req: { headers: Record<string, string | string[] | undefined> },
  res: {
    status: (code: number) => any;
    setHeader: (k: string, v: string | number) => void;
    end: () => void;
  } & NodeJS.WritableStream,
  filePath: string,
  byteSize: number,
  format: string,
  extraHeaders?: Record<string, string>,
): void {
  const mime = audioFormatToMime(format);
  res.setHeader("Content-Type", mime);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "private, max-age=604800");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }

  const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;
  if (rangeHeader && rangeHeader.startsWith("bytes=")) {
    const [startStr, endStr] = rangeHeader.replace(/^bytes=/, "").split("-");
    const start = startStr ? parseInt(startStr, 10) : 0;
    const end = endStr ? parseInt(endStr, 10) : byteSize - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= byteSize || end < start) {
      res.setHeader("Content-Range", `bytes */${byteSize}`);
      res.status(416).end();
      return;
    }

    const clampedEnd = Math.min(end, byteSize - 1);
    const chunkLength = clampedEnd - start + 1;
    res.setHeader("Content-Range", `bytes ${start}-${clampedEnd}/${byteSize}`);
    res.setHeader("Content-Length", chunkLength);
    res.status(206);
    const stream = fs.createReadStream(filePath, { start, end: clampedEnd });
    stream.on("error", () => {
      try { res.end(); } catch { /* ignore */ }
    });
    stream.pipe(res);
    return;
  }

  res.setHeader("Content-Length", byteSize);
  res.status(200);
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    try { res.end(); } catch { /* ignore */ }
  });
  stream.pipe(res);
}
