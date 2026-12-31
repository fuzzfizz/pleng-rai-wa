import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanSongTitle,
  parseYouTubeVideoId,
  getEraFromYear,
  cleanJsonResponse,
  heuristicExtractSongMetadata,
  heuristicBatchExtractSongMetadata,
  extractSongMetadata,
  extractBatchDiscography,
  KNOWN_THAI_SONGS,
} from "@/lib/ai-extractor";

// Mock @google/genai SDK
const mockGenerateContent = vi.fn();
vi.mock("@google/genai", () => {
  return {
    Type: {
      OBJECT: "OBJECT",
      STRING: "STRING",
      INTEGER: "INTEGER",
      NUMBER: "NUMBER",
      BOOLEAN: "BOOLEAN",
      ARRAY: "ARRAY",
    },
    GoogleGenAI: class {
      models = {
        generateContent: mockGenerateContent,
      };
    },
  };
});

describe("ai-extractor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("utility functions", () => {
    it("leaves hook timing unset for manual review in single and batch imports", async () => {
      const query = KNOWN_THAI_SONGS[0].title;
      const single = await heuristicExtractSongMetadata(query);
      const batch = heuristicBatchExtractSongMetadata(query);
      expect(batch.songs.length).toBeGreaterThan(0);
      for (const track of [single, ...batch.songs]) {
        expect(track).toMatchObject({ hookStartSec: 0, hookEndSec: 0 });
      }
    });

    it("cleanSongTitle strips noise and special characters", () => {
      expect(cleanSongTitle("เคลิ้ม - Slot Machine [Official MV] 4K")).toBe("เคลิ้ม - Slot Machine");
      expect(cleanSongTitle("ซ่อนกลิ่น - Palmy (Official Audio) [Full Song]")).toBe("ซ่อนกลิ่น - Palmy");
      expect(cleanSongTitle("วัดใจ เนื้อเพลง คอร์ดเพลง")).toBe("วัดใจ");
    });

    it("parseYouTubeVideoId extracts video ID correctly", () => {
      expect(parseYouTubeVideoId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
      expect(parseYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
      expect(parseYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
      expect(parseYouTubeVideoId("not a url")).toBe(null);
    });

    it("getEraFromYear maps release years to eras", () => {
      expect(getEraFromYear(1985)).toBe("80s");
      expect(getEraFromYear(1995)).toBe("90s");
      expect(getEraFromYear(2005)).toBe("2000s");
      expect(getEraFromYear(2015)).toBe("2010s");
      expect(getEraFromYear(2025)).toBe("2020s");
    });

    it("cleanJsonResponse cleans markdown codeblocks", () => {
      expect(cleanJsonResponse('```json\n{"title": "เคลิ้ม"}\n```')).toBe('{"title": "เคลิ้ม"}');
      expect(cleanJsonResponse('```\n{"title": "เคลิ้ม"}\n```')).toBe('{"title": "เคลิ้ม"}');
      expect(cleanJsonResponse('{"title": "เคลิ้ม"}')).toBe('{"title": "เคลิ้ม"}');
    });
  });

  describe("heuristic extraction & curated songs", () => {
    it.each(["Hip-Hop", "hip hop", "rap", "ฮิปฮอป", "แร็ป"])("recognizes %s as hip-hop", async keyword => {
      const result = await heuristicExtractSongMetadata(`Demo Artist - Example Track ${keyword}`);
      expect(result.genreSlug).toBe("hip-hop");
    });

    it("has เคลิ้ม by Slot Machine with accurate verified lyrics", () => {
      const song = KNOWN_THAI_SONGS.find((s) => s.title === "เคลิ้ม" && s.artist === "Slot Machine");
      expect(song).toBeDefined();
      expect(song?.lyricsChorus).toContain("เหมือนโดนซ้ำซ้ำแล้วสะใจ");
      expect(song?.lyricsChorus).not.toContain("เหมือนเดิมซ้ำ ๆ แล้วสะใจ");
      expect(song?.lyricsFull).toContain("เหมือนโดนซ้ำซ้ำแล้วสะใจ");
    });

    it("heuristicExtractSongMetadata matches เคลิ้ม by Slot Machine accurately", async () => {
      const res = await heuristicExtractSongMetadata("เคลิ้ม Slot Machine");
      expect(res.songFound).toBe(true);
      expect(res.title).toBe("เคลิ้ม");
      expect(res.artist).toBe("Slot Machine");
      expect(res.lyricsConfidence).toBe("verified");
      expect(res.lyricsChorus).toContain("เหมือนโดนซ้ำซ้ำแล้วสะใจ");
    });

    it("identifies artist-only query like 'Slot Machine' as not a song", async () => {
      const res = await heuristicExtractSongMetadata("Slot Machine");
      expect(res.songFound).toBe(false);
      expect(res.notFoundReason).toContain("Slot Machine");
      expect(res.title).toBe("");
    });
  });

  describe("lyrics acquisition", () => {
    const title = "เพลงทดสอบ";
    const artist = "Fixture Artist";
    const chorus = "ท่อนฮุก fixture";
    const plainLyrics = `บรรทัดทดสอบ 01\nบรรทัดทดสอบ 02\n${chorus}`;
    const candidate = { trackName: title, artistName: artist, plainLyrics };
    const apiKey = "valid-gemini-api-key-test-12345";

    function mockAcquisition(items: unknown[], overrides: Record<string, unknown> = {}) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => items }));
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          songFound: true,
          title,
          artist,
          lyricsConfidence: "verified",
          lyricsIntro: "Uncorroborated intro fixture",
          lyricsChorus: chorus,
          lyricsFull: "Uncorroborated full text fixture",
          ...overrides,
        }),
      });
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("drops Japanese-only batch lyrics and retains mixed-language lyrics", async () => {
      const mixedLyrics = "ตัวอย่างข้อความ\nテスト";
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          artist,
          songs: [
            { title, lyricsIntro: "テスト", lyricsChorus: "テスト", lyricsFull: "テスト" },
            { title: "อีกเพลงทดสอบ", lyricsFull: mixedLyrics },
          ],
        }),
      });

      const result = await extractBatchDiscography(artist, apiKey);

      expect(result.songs[0]).toMatchObject({
        lyricsConfidence: "not_found",
        lyricsIntro: "",
        lyricsChorus: "",
      });
      expect(result.songs[0].lyricsFull).toBeUndefined();
      expect(result.songs[1].lyricsFull).toBe(mixedLyrics);
    });

    it("skips wrong-title, wrong-artist and Japanese-only candidates", async () => {
      mockAcquisition([
        { ...candidate, trackName: "Other fixture track" },
        { ...candidate, artistName: "Other fixture artist" },
        { ...candidate, plainLyrics: "テスト".repeat(12) },
        candidate,
      ]);

      const result = await extractSongMetadata(`${artist} - ${title}`, apiKey);

      expect(mockGenerateContent.mock.calls[0][0].config.tools).toEqual([{ googleSearch: {} }]);
      expect(result).toMatchObject({ lyricsFull: plainLyrics, lyricsChorus: chorus, lyricsConfidence: "verified" });
      expect(result.lyricsIntro).toContain("01");
      expect(result.lyricsIntro).not.toContain("Uncorroborated");
    });

    it.each([
      { items: [candidate], overrides: { artist: "Other fixture artist" }, query: `${title} ${artist}` },
      { items: [], overrides: {}, query: `${title} ${artist}` },
      {
        items: [candidate, { ...candidate, artistName: "Other fixture artist" }],
        overrides: {},
        query: title,
      },
      {
        items: [{ ...candidate, plainLyrics: "テスト".repeat(12) }],
        overrides: {},
        query: `${title} ${artist}`,
      },
    ])("keeps lyrics empty without a matching candidate (%#)", async ({ items, overrides, query }) => {
      mockAcquisition(items, overrides);

      const result = await extractSongMetadata(query, apiKey);

      expect(result).toMatchObject({ songFound: true, lyricsIntro: "", lyricsChorus: "", lyricsConfidence: "not_found" });
      expect(result.lyricsFull).toBeUndefined();
    });

    it.each([
      { lyricsChorus: "Uncorroborated chorus fixture" },
      { lyricsConfidence: "not_found" },
    ])("drops an unverified chorus while keeping matching source lyrics (%#)", async (overrides) => {
      mockAcquisition([candidate], overrides);

      const result = await extractSongMetadata(`${title} ${artist}`, apiKey);

      expect(result.lyricsFull).toBe(plainLyrics);
      expect(result.lyricsChorus).toBe("");
    });
  });
});
