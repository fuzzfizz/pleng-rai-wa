// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Dynamic MP3 Audio Slice Route
// ==========================================

import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs";
import { sliceMp3Buffer } from "@/lib/mp3-slicer";
import { getSongById } from "@/lib/services/song-service";
import { getAudioStreamFromR2 } from "@/lib/r2";
import type { Song } from "@/types";

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface CacheEntry<T> {
  value: T;
  cachedAt: number;
}

class MemoryLRUCache<T> {
  private map = new Map<string, CacheEntry<T>>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number = CACHE_TTL_MS
  ) {}

  getEntry(key: string): CacheEntry<T> | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.cachedAt > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh LRU order (move most-recently-used to end)
    this.map.delete(key);
    this.map.set(key, entry);
    return entry;
  }

  get(key: string): T | undefined {
    return this.getEntry(key)?.value;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, { value, cachedAt: Date.now() });
  }

  clear(): void {
    this.map.clear();
  }
}

const songMetaCache = new MemoryLRUCache<Song | null>(50, CACHE_TTL_MS);
const fullAudioCache = new MemoryLRUCache<{ buffer: Buffer; cachedAt: number }>(12, CACHE_TTL_MS);
const slicedAudioCache = new MemoryLRUCache<{ buffer: Buffer; cachedAt: number }>(60, CACHE_TTL_MS);
const inFlightAudioFetches = new Map<string, Promise<Buffer | null>>();

type AudioSliceCacheControl = {
  clear: () => void;
  songMetaCache: MemoryLRUCache<Song | null>;
  fullAudioCache: MemoryLRUCache<{ buffer: Buffer; cachedAt: number }>;
  slicedAudioCache: MemoryLRUCache<{ buffer: Buffer; cachedAt: number }>;
};

(globalThis as typeof globalThis & { __audioSliceCaches?: AudioSliceCacheControl }).__audioSliceCaches = {
  songMetaCache,
  fullAudioCache,
  slicedAudioCache,
  clear: () => {
    songMetaCache.clear();
    fullAudioCache.clear();
    slicedAudioCache.clear();
    inFlightAudioFetches.clear();
  },
};

/**
 * Helper to convert a Node.js Readable or Web ReadableStream into a Buffer.
 */
async function streamToBuffer(stream: unknown): Promise<Buffer> {
  if (!stream) {
    throw new Error("Audio stream is empty");
  }

  if (Buffer.isBuffer(stream)) {
    return stream;
  }

  const s = stream as Record<string, unknown>;

  // Check async iterator (Node Readable or Web ReadableStream in modern runtimes)
  if (typeof (s as Record<symbol, unknown>)[Symbol.asyncIterator] === "function") {
    const chunks: Buffer[] = [];
    for await (const chunk of stream as AsyncIterable<Uint8Array | Buffer>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  // Check Web ReadableStream
  if (typeof s.getReader === "function") {
    const reader = (stream as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    return Buffer.concat(chunks);
  }

  // Check Node.js Readable EventEmitter
  if (typeof s.on === "function") {
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      (stream as NodeJS.EventEmitter).on("data", (chunk: Uint8Array | Buffer) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      (stream as NodeJS.EventEmitter).on("end", () => resolve(Buffer.concat(chunks)));
      (stream as NodeJS.EventEmitter).on("error", (err: Error) => reject(err));
    });
  }

  throw new Error("Unsupported stream format");
}

/**
 * Resolves the full MP3 audio buffer from local storage, database metadata, R2, or remote URL.
 */
async function resolveAudioBuffer(id: string, song: Song | null): Promise<Buffer | null> {
  // 1. Check local public upload directory: public/audio/uploads/${id}.mp3
  const directLocalPath = path.join(process.cwd(), "public", "audio", "uploads", `${id}.mp3`);
  if (fs.existsSync(directLocalPath)) {
    try {
      return await fs.promises.readFile(directLocalPath);
    } catch (e) {
      console.warn(`[audio-slice] Failed to read direct local file ${directLocalPath}:`, e);
    }
  }

  // 2. If song found, check its audioUrl
  if (song?.audioUrl) {
    // Relative URL (e.g. /audio/uploads/xxx.mp3)
    if (song.audioUrl.startsWith("/")) {
      const relativeLocalPath = path.join(process.cwd(), "public", song.audioUrl);
      if (fs.existsSync(relativeLocalPath)) {
        try {
          return await fs.promises.readFile(relativeLocalPath);
        } catch (e) {
          console.warn(`[audio-slice] Failed to read relative local file ${relativeLocalPath}:`, e);
        }
      }
    }

    // Remote HTTP / HTTPS URL (e.g. Cloudflare R2 public bucket or CDN)
    if (song.audioUrl.startsWith("http://") || song.audioUrl.startsWith("https://")) {
      try {
        const response = await fetch(song.audioUrl);
        if (response.ok) {
          const arrayBuffer = await response.arrayBuffer();
          return Buffer.from(arrayBuffer);
        }
      } catch (e) {
        console.warn(`[audio-slice] Failed to fetch remote audioUrl ${song.audioUrl}:`, e);
      }
    }
  }

  // 3. Check Cloudflare R2 storage
  const isR2Configured = Boolean(
    process.env.CLOUDFLARE_R2_ACCOUNT_ID &&
    process.env.CLOUDFLARE_R2_ACCESS_KEY_ID &&
    process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY
  );

  if (isR2Configured) {
    const candidateKeys = [
      song?.metadata?.r2Key as string | undefined,
      `songs/${id}/full.mp3`,
      `songs/${id}.mp3`,
      `${id}.mp3`,
    ].filter(Boolean) as string[];

    for (const key of candidateKeys) {
      try {
        const r2Result = await getAudioStreamFromR2(key);
        if (r2Result.stream) {
          const buffer = await streamToBuffer(r2Result.stream);
          if (buffer.length > 0) {
            return buffer;
          }
        }
      } catch {
        // Continue trying next candidate key
      }
    }
  }

  return null;
}

/**
 * Resolves full MP3 buffer with LRU memory cache and in-flight request deduplication.
 */
async function getOrResolveAudioBuffer(id: string, song: Song | null): Promise<Buffer | null> {
  const cachedFull = fullAudioCache.get(id);
  if (cachedFull && cachedFull.buffer.length > 0) {
    return cachedFull.buffer;
  }

  const inFlight = inFlightAudioFetches.get(id);
  if (inFlight) {
    return await inFlight;
  }

  const fetchPromise = resolveAudioBuffer(id, song)
    .then((buf) => {
      if (buf && buf.length > 0) {
        fullAudioCache.set(id, { buffer: buf, cachedAt: Date.now() });
      }
      return buf;
    })
    .finally(() => {
      inFlightAudioFetches.delete(id);
    });

  inFlightAudioFetches.set(id, fetchPromise);
  return await fetchPromise;
}

function buildAudioSliceResponse(buffer: Buffer): Response {
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Content-Length": buffer.length.toString(),
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "Accept-Ranges": "bytes",
    },
  });
}

/**
 * GET /api/audio/slice?id=uuid&start=number&duration=number
 * Dynamically slices and returns a frame-aligned MP3 audio chunk.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const startParam = searchParams.get("start");
    const durationParam = searchParams.get("duration");

    if (!id) {
      return NextResponse.json(
        { error: "พารามิเตอร์ 'id' เป็นค่าที่จำเป็น (Missing required query parameter: id)" },
        { status: 400 }
      );
    }

    // Lookup song record from LRU cache or DB
    const cachedSongEntry = songMetaCache.getEntry(id);
    let song: Song | null = null;
    if (cachedSongEntry !== undefined) {
      song = cachedSongEntry.value;
    } else {
      try {
        song = await getSongById(id);
        songMetaCache.set(id, song);
      } catch (err) {
        console.warn(`[audio-slice] getSongById(${id}) warning:`, err);
      }
    }

    // Determine startSec and durationSec
    let startSec = 0;
    if (startParam !== null && !isNaN(parseFloat(startParam))) {
      startSec = Math.max(0, parseFloat(startParam));
    } else if (song?.hookStartSec && song.hookStartSec > 0) {
      startSec = song.hookStartSec;
    }

    let durationSec = 2.0;
    if (durationParam !== null && !isNaN(parseFloat(durationParam))) {
      durationSec = Math.max(0.1, parseFloat(durationParam));
    }

    // Return cached sliced chunk in <1ms if available
    const sliceCacheKey = `${id}:${startSec}:${durationSec}`;
    const cachedSlice = slicedAudioCache.get(sliceCacheKey);
    if (cachedSlice && cachedSlice.buffer.length > 0) {
      return buildAudioSliceResponse(cachedSlice.buffer);
    }

    // Fetch full MP3 buffer (using LRU cache + in-flight deduplication)
    const fullBuffer = await getOrResolveAudioBuffer(id, song);

    if (!fullBuffer || fullBuffer.length === 0) {
      return NextResponse.json(
        { error: `ไม่พบไฟล์เสียงสำหรับเพลงรหัส: ${id} (Audio file not found)` },
        { status: 404 }
      );
    }

    // Slice MP3 with frame alignment
    const slicedBuffer = sliceMp3Buffer(fullBuffer, { startSec, durationSec });

    if (slicedBuffer.length === 0) {
      return NextResponse.json(
        { error: "ไม่สามารถตัดไฟล์เสียงได้ (Failed to slice audio)" },
        { status: 500 }
      );
    }

    slicedAudioCache.set(sliceCacheKey, { buffer: slicedBuffer, cachedAt: Date.now() });

    // Return pure audio/mpeg response with caching headers
    return buildAudioSliceResponse(slicedBuffer);
  } catch (error) {
    console.error("[audio-slice] Error processing audio slice request:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการประมวลผลไฟล์เสียง" },
      { status: 500 }
    );
  }
}
