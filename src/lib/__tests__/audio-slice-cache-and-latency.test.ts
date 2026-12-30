// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Audio Slice Caching & Slice-Step Latency Tests
// ==========================================

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { RoomStateStore } from "@/lib/room-state-store";
import { RoomService } from "@/lib/services/room-service";
import { getSongById } from "@/lib/services/song-service";
import { sliceMp3Buffer } from "@/lib/mp3-slicer";
import { GET as audioSliceGet } from "@/app/api/audio/slice/route";
import { POST as sliceStepPost } from "@/app/api/room/[code]/slice-step/route";
import { buildProgressiveSliceUrl } from "@/components/room/game-view";
import type { Song, RoomSettings } from "@/types";

vi.mock("@/lib/services/song-service", () => ({
  getSongById: vi.fn(),
  SongService: {
    getSongById: vi.fn(),
  },
}));

vi.mock("@/lib/mp3-slicer", () => ({
  sliceMp3Buffer: vi.fn((buf: Buffer, opts: { startSec: number; durationSec: number }) =>
    Buffer.from(`sliced-${opts.startSec}-${opts.durationSec}-${buf.length}`)
  ),
}));

vi.mock("@/lib/r2", () => ({
  getAudioStreamFromR2: vi.fn(),
}));

vi.mock("@/lib/services/room-service", () => ({
  RoomService: {
    getRoomByCode: vi.fn(),
    updateRoomStatus: vi.fn().mockResolvedValue({}),
    updateRoomRoundState: vi.fn().mockResolvedValue({}),
  },
  DEFAULT_ROOM_SETTINGS: {
    gameMode: "audio-slice",
    sliceType: "progressive",
    answerInputMode: "autocomplete",
    sliceDurationSec: 2.0,
    roundTimeoutSec: 15,
    totalRounds: 5,
    targetScore: 0,
  },
}));

vi.mock("@/lib/services/redis-service", () => ({
  RedisService: {
    isRedisAvailable: vi.fn().mockReturnValue(false),
    saveRoundState: vi.fn().mockResolvedValue(true),
  },
}));

describe("Audio Slice LRU Cache & Progressive Latency Optimizations", () => {
  const originalFetch = globalThis.fetch;

  const mockSong: Song = {
    id: "song-cache-001",
    title: "ทรงอย่างแบด",
    artist: "Paper Planes",
    aliases: ["Bad Boy"],
    audioUrl: "https://cdn.example.com/song-cache-001.mp3",
    hookStartSec: 15,
    hookEndSec: 35,
  };

  const fakeMp3Bytes = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4, 5, 6, 7, 8]);

  beforeEach(() => {
    vi.clearAllMocks();
    RoomStateStore.clearAll();
    (globalThis as { __audioSliceCaches?: { clear: () => void } }).__audioSliceCaches?.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe("/api/audio/slice LRU Caching & In-flight Deduplication", () => {
    it("resolves full audio buffer and song metadata only once across different slice durations", async () => {
      (getSongById as any).mockResolvedValue(mockSong);
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: async () => fakeMp3Bytes.buffer.slice(0),
      });
      globalThis.fetch = fetchMock as any;

      // Request 1: step 1 (1s)
      const req1 = new NextRequest(
        "http://localhost:3000/api/audio/slice?id=song-cache-001&start=15&duration=1"
      );
      const res1 = await audioSliceGet(req1);
      expect(res1.status).toBe(200);
      expect(res1.headers.get("Content-Type")).toBe("audio/mpeg");
      expect(getSongById).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sliceMp3Buffer).toHaveBeenCalledTimes(1);

      // Request 2: step 2 (2s) -> hits songMetaCache and fullAudioCache!
      const req2 = new NextRequest(
        "http://localhost:3000/api/audio/slice?id=song-cache-001&start=15&duration=2"
      );
      const res2 = await audioSliceGet(req2);
      expect(res2.status).toBe(200);
      expect(getSongById).toHaveBeenCalledTimes(1); // NOT called again
      expect(fetchMock).toHaveBeenCalledTimes(1); // Full MP3 NOT re-downloaded
      expect(sliceMp3Buffer).toHaveBeenCalledTimes(2); // Sliced for 2s

      // Request 3: replay step 2 (2s) -> hits slicedAudioCache (<1ms), skips slicer too!
      const req3 = new NextRequest(
        "http://localhost:3000/api/audio/slice?id=song-cache-001&start=15&duration=2"
      );
      const res3 = await audioSliceGet(req3);
      expect(res3.status).toBe(200);
      expect(getSongById).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sliceMp3Buffer).toHaveBeenCalledTimes(2); // Still 2!
    });

    it("deduplicates concurrent requests for the same song so remote audio is fetched once", async () => {
      (getSongById as any).mockResolvedValue(mockSong);

      let resolveDownload!: (val: unknown) => void;
      const slowFetchPromise = new Promise((resolve) => {
        resolveDownload = resolve;
      });
      const fetchMock = vi.fn().mockReturnValue(slowFetchPromise);
      globalThis.fetch = fetchMock as any;

      const reqA = new NextRequest(
        "http://localhost:3000/api/audio/slice?id=song-cache-001&start=15&duration=1"
      );
      const reqB = new NextRequest(
        "http://localhost:3000/api/audio/slice?id=song-cache-001&start=15&duration=2"
      );

      // Fire reqA first so songMetaCache warms up, or fire both concurrently
      const pA = audioSliceGet(reqA);
      // Small microtask flush so reqA enters fetchMock
      await Promise.resolve();
      await Promise.resolve();
      const pB = audioSliceGet(reqB);

      await Promise.resolve();
      resolveDownload({
        ok: true,
        arrayBuffer: async () => fakeMp3Bytes.buffer.slice(0),
      });

      const [resA, resB] = await Promise.all([pA, pB]);
      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("/api/room/[code]/slice-step Fast Path", () => {
    const settings: RoomSettings = {
      gameMode: "audio-slice",
      sliceType: "progressive",
      answerInputMode: "autocomplete",
      sliceDurationSec: 2.0,
      roundTimeoutSec: 15,
      totalRounds: 5,
      targetScore: 0,
      playerCount: 2,
    };

    it("checks the shared pause clock even with a warm local round", async () => {
      vi.mocked(RoomService.getRoomByCode).mockResolvedValue({
        status: "question_active", settings,
      });
      RoomStateStore.initRound("FAST01", 1, mockSong, settings, {
        sliceStartSec: 15,
        sliceDurationSec: 1,
      });

      const req = new NextRequest("http://localhost:3000/api/room/FAST01/slice-step", {
        method: "POST",
        body: JSON.stringify({ playerId: "p1" }),
      });

      const res = await sliceStepPost(req, {
        params: Promise.resolve({ code: "FAST01" }),
      });
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.step).toBe(2);
      expect(data.durationSec).toBe(2);
      expect(data.points).toBe(80);
      expect(data.sliceUrl).toBe("/api/audio/slice?id=song-cache-001&start=15&duration=2");
      expect(RoomService.getRoomByCode).toHaveBeenCalledTimes(1);
      vi.mocked(RoomService.getRoomByCode).mockResolvedValue({
        status: "question_active",
        settings: { ...settings, round_state: { pausedAt: new Date().toISOString() } },
      });
      const staleRequest = new NextRequest(req.url, {
        method: "POST", body: JSON.stringify({ playerId: "p1" }),
      });
      const paused = await sliceStepPost(staleRequest, { params: Promise.resolve({ code: "FAST01" }) });
      expect(paused.status).toBe(409);
    });

    it("falls back to RoomService.getRoomByCode when in-memory state is missing", async () => {
      (RoomService.getRoomByCode as any).mockResolvedValue({
        room_code: "COLD01",
        status: "question_active",
        host_player_id: "p1",
        current_song_id: mockSong.id,
        songs: mockSong,
        settings: {
          ...settings,
          round_state: {
            currentRound: 1,
            roundStatus: "question_active",
            gameMode: "audio-slice",
            sliceStartSec: 15,
            sliceDurationSec: 1,
            scores: {},
            excludedPlayerIds: [],
          },
        },
      });

      const req = new NextRequest("http://localhost:3000/api/room/COLD01/slice-step", {
        method: "POST",
        body: JSON.stringify({ playerId: "p1" }),
      });

      const res = await sliceStepPost(req, {
        params: Promise.resolve({ code: "COLD01" }),
      });
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.step).toBe(2);
      expect(RoomService.getRoomByCode).toHaveBeenCalledTimes(1);
    });
  });

  describe("buildProgressiveSliceUrl helper", () => {
    it("preserves id and start params while updating duration", () => {
      expect(
        buildProgressiveSliceUrl("/api/audio/slice?id=song-1&start=45&duration=1", 2)
      ).toBe("/api/audio/slice?id=song-1&start=45&duration=2");
      expect(buildProgressiveSliceUrl("/audio/direct.mp3", 2)).toBeNull();
      expect(buildProgressiveSliceUrl(null, 2)).toBeNull();
    });
  });
});
