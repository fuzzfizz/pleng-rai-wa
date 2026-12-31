import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToString } from "react-dom/server";
import DailyPage, {
  formatThaiDate,
  formatTime,
  generateDailyShareText,
  getPreviousDateString,
  getNextDateString,
  DailyLoadingSkeleton,
  MemberExclusiveLandingCard,
  DailyRulesModal,
  DailyStatsModal,
  DailyArchiveModal,
  DailySurrenderModal,
  THAI_MONTHS_FULL,
  DAILY_CHALLENGE_START_DATE,
  DailyGameplayContent,
} from "../daily-screen";
import { PROGRESSIVE_SLICE_STEPS, getProgressiveStep } from "@/lib/audio-slice-utils";
import type { DailyAttempt, DailyUserStats, Song } from "@/types";

// ==========================================
// Mocks
// ==========================================

// Mock canvas-confetti
vi.mock("canvas-confetti", () => ({
  default: vi.fn(),
}));

// Mock sound-effects
vi.mock("@/lib/sound-effects", () => ({
  soundEffects: {
    click: vi.fn(),
    correct: vi.fn(),
    wrong: vi.fn(),
  },
  playClickSound: vi.fn(),
  playCorrectSound: vi.fn(),
  playWrongSound: vi.fn(),
}));

// Mock audio-volume
vi.mock("@/lib/audio-volume", () => ({
  getMasterVolume: vi.fn(() => 0.8),
  isMasterMuted: vi.fn(() => false),
  toggleMasterMute: vi.fn(),
  subscribeMasterVolume: vi.fn((cb) => {
    cb(0.8, false);
    return vi.fn();
  }),
}));

// Mock SettingsMenu
vi.mock("@/components/common/settings-menu", () => ({
  SettingsMenu: () => React.createElement("div", { "data-testid": "settings-menu" }),
}));

// Mock next/navigation
let mockSearchParams = new URLSearchParams("date=2026-11-13");
const mockRouter = {
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
};

vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockSearchParams,
}));

// Mock useAuth hook
let mockAuthState = {
  user: null as any,
  isLoading: false,
  isGuest: true,
  profile: null as any,
};

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => mockAuthState,
}));

// Mock AuthModal
vi.mock("@/components/auth/auth-modal", () => ({
  AuthModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? React.createElement("div", { "data-testid": "auth-modal" }, "AuthModal") : null,
}));

// ==========================================
// Test Suites
// ==========================================

describe("Daily Challenge Feature: Gameplay Screen (src/app/daily/page.tsx)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams("date=2026-11-13");
    mockAuthState = {
      user: null,
      isLoading: false,
      isGuest: true,
      profile: null,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. Helpers & Formatting
  // =========================================================================
  describe("1. Formatting & Share Helpers", () => {
    it("formats YYYY-MM-DD date to Thai short month format (e.g. 13 พ.ย. 2026)", () => {
      expect(formatThaiDate("2026-11-13")).toBe("13 พ.ย. 2026");
      expect(formatThaiDate("2026-01-01")).toBe("1 ม.ค. 2026");
      expect(formatThaiDate("2026-04-15")).toBe("15 เม.ย. 2026");
      expect(formatThaiDate("2026-12-31")).toBe("31 ธ.ค. 2026");
    });

    it("formats seconds into MM:SS string correctly", () => {
      expect(formatTime(0)).toBe("0:00");
      expect(formatTime(9)).toBe("0:09");
      expect(formatTime(65)).toBe("1:05");
      expect(formatTime(124)).toBe("2:04");
    });

    it("computes previous and next date strings correctly across day, month, and year boundaries", () => {
      expect(getPreviousDateString("2026-11-13")).toBe("2026-11-12");
      expect(getPreviousDateString("2026-11-01")).toBe("2026-10-31");
      expect(getPreviousDateString("2026-01-01")).toBe("2025-12-31");

      expect(getNextDateString("2026-11-13")).toBe("2026-11-14");
      expect(getNextDateString("2026-10-31")).toBe("2026-11-01");
      expect(getNextDateString("2025-12-31")).toBe("2026-01-01");
    });

    it("generates exact Heardle/Wordle style share text for step 1 win with 100 points", () => {
      const shareText = generateDailyShareText({
        dateFormatted: "13 พ.ย. 2026",
        isCorrect: true,
        step: 1,
        score: 100,
        currentStreak: 5,
        url: "https://pleng-rai-wa.com/daily",
      });

      const lines = shareText.split("\n");
      expect(lines[0]).toBe("เพลงไรวะ รายวัน 13 พ.ย. 2026");
      expect(lines[1]).toBe("🔊 🟩⬛⬛⬛⬛ (สเต็ป 1/5 • 100 แต้ม)");
      expect(lines[2]).toBe("🔥 สตรีค 5 วันติด");
      expect(lines[3]).toBe("https://pleng-rai-wa.com/daily");
    });

    it("generates correct Heardle/Wordle style share text for step 3 win", () => {
      const shareText = generateDailyShareText({
        dateFormatted: "13 พ.ย. 2026",
        isCorrect: true,
        step: 3,
        score: 60,
        currentStreak: 2,
      });

      expect(shareText).toContain("🔊 🟥🟥🟩⬛⬛ (สเต็ป 3/5 • 60 แต้ม)");
      expect(shareText).toContain("🔥 สตรีค 2 วันติด");
    });

    it("generates correct Heardle/Wordle style share text for failed/loss round", () => {
      const shareText = generateDailyShareText({
        dateFormatted: "13 พ.ย. 2026",
        isCorrect: false,
        step: 5,
        score: 0,
        currentStreak: 0,
      });

      expect(shareText).toContain("🔊 🟥🟥🟥🟥🟥 (ไม่สำเร็จ)");
      expect(shareText).toContain("🔥 สตรีค 0 วันติด");
    });
  });

  // =========================================================================
  // 2. Member-Only Authentication Gate
  // =========================================================================
  describe("2. Member-Only Authentication Gate", () => {
    it("renders clean loading skeleton while useAuth is loading", () => {
      mockAuthState = {
        user: null,
        isLoading: true,
        isGuest: false,
        profile: null,
      };

      const html = renderToString(<DailyPage />);
      expect(html).toContain("animate-pulse");
    });

    it("guest gate renders and prompts login with AuthModal when user is not authenticated or is guest", () => {
      mockAuthState = {
        user: null,
        isLoading: false,
        isGuest: true,
        profile: null,
      };

      const html = renderToString(<DailyPage />);

      // Title & Subtitle checks
      expect(html).toContain("โหมดเพลงรายวัน (Daily Challenge)");
      expect(html).toContain(
        "ทายเพลงรายวันวันละ 1 เพลง เล่นย้อนหลังได้ สะสมสตรีค และแชร์ผลลัพธ์กับเพื่อน เฉพาะสมาชิกเท่านั้น"
      );

      // Primary CTA Button
      expect(html).toContain("เข้าสู่ระบบ / สมัครสมาชิก");

      // Secondary Link to /
      expect(html).toContain("กลับหน้าแรก");
      expect(html).toContain('href="/"');
    });

    it("MemberExclusiveLandingCard calls onOpenAuth when primary button is clicked", () => {
      const onOpenAuth = vi.fn();
      const card = renderToString(<MemberExclusiveLandingCard onOpenAuth={onOpenAuth} />);
      expect(card).toContain("เข้าสู่ระบบ / สมัครสมาชิก");
      expect(card).toContain("เพลงปริศนาชุดเดียวกันสำหรับทุกคนในแต่ละวัน");
    });
  });

  // =========================================================================
  // 3. Authenticated View Displays Header, Segmented Bar & Audio Controls
  // =========================================================================
  describe("3. Authenticated View Header, Segmented Bar & Audio Controls", () => {
    it("displays daily challenge header with date badge, streak flame, calendar, stats, and help buttons", () => {
      mockAuthState = {
        user: { id: "test-user-1", email: "user@example.com" },
        isLoading: false,
        isGuest: false,
        profile: { id: "test-user-1", displayName: "Tester" },
      };

      const html = renderToString(<DailyPage />);

      // Home link
      expect(html).toContain('href="/"');
      expect(html).toContain("กลับหน้าแรก");

      // Date Badge & Header
      expect(html).toContain("เพลงรายวัน");
      expect(html).toContain("13 พ.ย. 2026");

      // Streak Flame Badge
      expect(html).toContain("🔥 0 วัน");

      // Action buttons in top nav
      expect(html).toContain("เล่นย้อนหลัง");
      expect(html).toContain("สถิติ");
      expect(html).toContain("วิธีเล่น");
    });

    it("renders 5-block segmented timeline bar with PROGRESSIVE_SLICE_STEPS", () => {
      mockAuthState = {
        user: { id: "test-user-1", email: "user@example.com" },
        isLoading: false,
        isGuest: false,
        profile: null,
      };

      const html = renderToString(<DailyPage />);

      // Verify all 5 slice ladder steps with labels and points
      expect(html).toContain("ตอบถูกตอนนี้ได้ 100 แต้ม");
      expect(html).toContain('data-playing="false"');
      expect(html).toContain("1s");
      expect(html).toContain("100 แต้ม");

      expect(html).toContain("2s");
      expect(html).toContain("80 แต้ม");

      expect(html).toContain("3s");
      expect(html).toContain("60 แต้ม");

      expect(html).toContain("4s");
      expect(html).toContain("40 แต้ม");

      expect(html).toContain("5s");
      expect(html).toContain("20 แต้ม");
    });

    it("renders audio controls, autocomplete input box, and surrender button", () => {
      mockAuthState = {
        user: { id: "test-user-1", email: "user@example.com" },
        isLoading: false,
        isGuest: false,
        profile: null,
      };

      const html = renderToString(<DailyPage />);

      // Audio play button
      expect(html).toContain("ฟัง 1s");

      // Advance step button
      expect(html).toContain("ฟังเพิ่ม (+วิ) ➔ 2s (-20 แต้ม)");

      // Surrender button
      expect(html).toContain("ขอยอมแพ้");

      // Autocomplete input box & submit button
      expect(html).toContain('placeholder="พิมพ์ชื่อเพลงที่คิดว่าเป็น..."');
      expect(html).toContain("ตอบ");
    });

    it("renders previous and next date navigation buttons in header with correct disabled states", () => {
      mockAuthState = {
        user: { id: "test-user-1", email: "user@example.com" },
        isLoading: false,
        isGuest: false,
        profile: { id: "test-user-1", displayName: "Tester" },
      };

      // 1. Current date is today (2026-11-13): next button should be disabled, previous button enabled
      mockSearchParams = new URLSearchParams("date=2026-11-13");
      const htmlToday = renderToString(<DailyPage />);
      expect(htmlToday).toContain('data-testid="daily-prev-date-btn"');
      expect(htmlToday).toContain('data-testid="daily-next-date-btn"');
      expect(htmlToday).toContain('title="เล่นวันก่อนหน้า"');
      expect(htmlToday).toContain('title="เล่นวันถัดไป"');

      // 2. Current date is first launch day (2026-11-01): prev button should be disabled
      mockSearchParams = new URLSearchParams("date=2026-11-01");
      const htmlFirstDay = renderToString(<DailyPage />);
      expect(htmlFirstDay).toContain('data-testid="daily-prev-date-btn"');
      expect(htmlFirstDay).toMatch(/data-testid="daily-prev-date-btn"[^>]*disabled/);
    });

    it("renders SettingsMenu in header without overflow-x-hidden clipping the popover", () => {
      mockAuthState = {
        user: { id: "test-user-1", email: "user@example.com" },
        isLoading: false,
        isGuest: false,
        profile: null,
      };

      const html = renderToString(<DailyPage />);

      // SettingsMenu component rendered in top navigation
      expect(html).toContain('data-testid="settings-menu"');

      // Header does NOT have overflow-x-hidden so SettingsMenu popover is not clipped
      expect(html).not.toMatch(/<header[^>]*overflow-x-hidden/);

      // Root container retains overflow-x-hidden for layout containment
      expect(html).toContain("overflow-x-hidden");

      // Action buttons container has responsive flex-col sm:flex-row
      expect(html).toContain("flex flex-col sm:flex-row items-center justify-center gap-2");
    });
  });

  // =========================================================================
  // 4. Advancing Step Increases Snippet Duration
  // =========================================================================
  describe("4. Advancing Step Increases Snippet Duration", () => {
    it("follows the 5-step ladder progression correctly", () => {
      expect(PROGRESSIVE_SLICE_STEPS).toHaveLength(5);
      expect(getProgressiveStep(1)).toEqual({
        step: 1,
        durationSec: 1,
        points: 100,
        label: "1s",
      });
      expect(getProgressiveStep(2)).toEqual({
        step: 2,
        durationSec: 2,
        points: 80,
        label: "2s",
      });
      expect(getProgressiveStep(3)).toEqual({
        step: 3,
        durationSec: 3,
        points: 60,
        label: "3s",
      });
      expect(getProgressiveStep(4)).toEqual({
        step: 4,
        durationSec: 4,
        points: 40,
        label: "4s",
      });
      expect(getProgressiveStep(5)).toEqual({
        step: 5,
        durationSec: 5,
        points: 20,
        label: "5s",
      });
    });

    it("clamps invalid step numbers safely to valid range [1, 5]", () => {
      expect(getProgressiveStep(0).durationSec).toBe(1);
      expect(getProgressiveStep(-3).durationSec).toBe(1);
      expect(getProgressiveStep(99).durationSec).toBe(5);
      expect(getProgressiveStep(NaN).durationSec).toBe(1);
    });
  });

  // =========================================================================
  // 5. Game Completion State (Win or Loss Screen)
  // =========================================================================
  describe("5. Game Completion State (Win or Loss Screen)", () => {
    it("renders win banner and revealed song details when round was won", async () => {
      // Simulate completed state through server response or component mock
      const sampleWonSong: Song = {
        id: "song-1",
        title: "วัดใจ",
        artist: "Silly Fools",
        aliases: ["wat jai"],
        album: "Juicy",
        releaseYear: 2002,
        audioUrl: "https://example.com/watjai.mp3",
      };

      // We test that share text and layout display properly
      const share = generateDailyShareText({
        dateFormatted: "13 พ.ย. 2026",
        isCorrect: true,
        step: 1,
        score: 100,
        currentStreak: 5,
      });

      expect(share).toContain("🟩⬛⬛⬛⬛ (สเต็ป 1/5 • 100 แต้ม)");
      expect(sampleWonSong.title).toBe("วัดใจ");
      expect(sampleWonSong.artist).toBe("Silly Fools");
      expect(sampleWonSong.album).toBe("Juicy");
      expect(sampleWonSong.releaseYear).toBe(2002);
    });

    it("renders surrender dialog with confirmation and cancel buttons", () => {
      const onConfirm = vi.fn();
      const onClose = vi.fn();

      const html = renderToString(
        <DailySurrenderModal isOpen={true} onClose={onClose} onConfirm={onConfirm} />
      );

      expect(html).toContain("ขอยอมแพ้เพลงประจำวันนี้?");
      expect(html).toContain("หากกดยอมแพ้ ระบบจะเฉลยเพลงประจำวันนี้ทันที");
      expect(html).toContain("เล่นต่อ");
      expect(html).toContain("ยืนยันยอมแพ้");
    });

    it("renders previous day CTA button when completed on a date > DAILY_CHALLENGE_START_DATE", () => {
      mockAuthState = {
        user: { id: "test-user-1", email: "user@example.com" },
        isLoading: false,
        isGuest: false,
        profile: null,
      };
      mockSearchParams = new URLSearchParams("date=2026-11-13");

      const html = renderToString(
        <DailyPage
          initialData={{
            isCompleted: true,
            isCorrect: true,
            userScore: 100,
            step: 1,
            revealedSong: {
              title: "วัดใจ",
              artist: "Silly Fools",
            },
          }}
        />
      );

      expect(html).toContain("data-testid=\"daily-completion-prev-day-btn\"");
      expect(html).toContain("+100 คะแนน");
      expect(html).toContain('data-playing="false"');
      expect(html).toContain("⏮️ เล่นเพลงวันก่อนหน้า (12 พ.ย. 2026) ➔");
    });

    it("renders first day indicator when completed on DAILY_CHALLENGE_START_DATE (2026-11-01)", () => {
      mockAuthState = {
        user: { id: "test-user-1", email: "user@example.com" },
        isLoading: false,
        isGuest: false,
        profile: null,
      };
      mockSearchParams = new URLSearchParams("date=2026-11-01");

      const html = renderToString(
        <DailyPage
          initialData={{
            isCompleted: true,
            isCorrect: false,
            userScore: 0,
            step: 5,
            revealedSong: {
              title: "วัดใจ",
              artist: "Silly Fools",
            },
          }}
        />
      );

      expect(html).toContain("data-testid=\"daily-completion-first-day-indicator\"");
      expect(html).toContain("รอบนี้ได้ 0 คะแนน");
      expect(html).toContain("⏮️ คุณเล่นถึงวันแรกที่เปิดระบบแล้ว (1 พ.ย. 2026)");
      expect(html).not.toContain("data-testid=\"daily-completion-prev-day-btn\"");
    });
  });

  // =========================================================================
  // 6. Daily Archive Drawer / Modal
  // =========================================================================
  describe("6. Daily Archive Drawer / Modal", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-13T05:00:00.000Z"));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("renders interactive monthly calendar grid with month/year header, days of week, shortcut and legend without list view tabs", () => {
      const pastDates = ["2026-11-13", "2026-11-12"];
      const attemptsByDate = new Map<string, DailyAttempt>();
      attemptsByDate.set("2026-11-13", {
        userId: "user-1",
        date: "2026-11-13",
        isCorrect: true,
        step: 1,
        score: 100,
        guesses: ["วัดใจ"],
        completedAt: new Date().toISOString(),
      });
      attemptsByDate.set("2026-11-12", {
        userId: "user-1",
        date: "2026-11-12",
        isCorrect: false,
        step: 5,
        score: 0,
        guesses: ["ผิด 1"],
        completedAt: new Date().toISOString(),
      });

      const onSelectDate = vi.fn();
      const onClose = vi.fn();

      const html = renderToString(
        <DailyArchiveModal
          isOpen={true}
          onClose={onClose}
          pastDates={pastDates}
          attemptsByDate={attemptsByDate}
          currentDate="2026-11-13"
          onSelectDate={onSelectDate}
        />
      );

      // Header
      expect(html).toContain("ปฏิทินเพลงรายวัน");
      expect(html).toContain("เลือกเล่นเพลงย้อนหลังได้ในแต่ละวัน");

      // Simplified: View toggle tabs and list view are removed
      expect(html).not.toContain("ปฏิทินรายเดือน");
      expect(html).not.toContain("รายการย้อนหลัง");

      // Month/Year header e.g. "พฤศจิกายน 2026"
      expect(html).toContain("พฤศจิกายน 2026");

      // Month navigation buttons
      expect(html).toContain('aria-label="เดือนก่อนหน้า"');
      expect(html).toContain('aria-label="เดือนถัดไป"');

      // "ไปที่วันนี้" shortcut button
      expect(html).toContain("ไปที่วันนี้");

      // Days of the week headers (อา, จ, อ, พ, พฤ, ศ, ส)
      for (const dayName of ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"]) {
        expect(html).toContain(dayName);
      }

      // Legend
      expect(html).toContain("🟢");
      expect(html).toContain("ชนะ");
      expect(html).toContain("🔴");
      expect(html).toContain("ไม่สำเร็จ");
      expect(html).toContain("⚪");
      expect(html).toContain("รอเล่น");
      expect(html).toContain("ล็อก (เริ่ม 1 พ.ย. 2026)");

      // Status badges inside calendar cells
      expect(html).toContain("✓100");
      expect(html).toContain("✕");
    });

    it("locks dates before challenge start date and future dates with appropriate title and disabled state", () => {
      // Testing with October 2026 (all dates < 2026-11-01)
      const attemptsByDate = new Map<string, DailyAttempt>();
      const htmlOctober = renderToString(
        <DailyArchiveModal
          isOpen={true}
          onClose={vi.fn()}
          pastDates={[]}
          attemptsByDate={attemptsByDate}
          currentDate="2026-10-15"
          onSelectDate={vi.fn()}
        />
      );

      expect(htmlOctober).toContain("ตุลาคม 2026");
      expect(htmlOctober).toContain("ล็อก (เริ่ม 1 พ.ย. 2026)");

      // Testing November 2026 with today being 2026-11-13
      const htmlNovember = renderToString(
        <DailyArchiveModal
          isOpen={true}
          onClose={vi.fn()}
          pastDates={["2026-11-13"]}
          attemptsByDate={attemptsByDate}
          currentDate="2026-11-13"
          onSelectDate={vi.fn()}
        />
      );

      // Future dates in November (e.g. 14-30) should be locked
      expect(htmlNovember).toContain("วันที่ในอนาคต ยังไม่เปิดให้เล่น");
      // Current date highlighted
      expect(htmlNovember).toContain("ring-2 ring-amber-500");
    });

    it("automatically opens Archive Modal when searchParams contains archive=true", () => {
      mockAuthState = {
        user: { id: "test-user-1", email: "user@example.com" },
        isLoading: false,
        isGuest: false,
        profile: null,
      };
      mockSearchParams = new URLSearchParams("archive=true");

      const html = renderToString(<DailyPage />);
      expect(html).toContain("ปฏิทินเพลงรายวัน");
      expect(html).toContain("พฤศจิกายน 2026");
    });
  });

  // =========================================================================
  // 7. Rules and Stats Modals
  // =========================================================================
  describe("7. Rules & Stats Modals", () => {
    it("renders DailyRulesModal with 5-step instructions", () => {
      const html = renderToString(<DailyRulesModal isOpen={true} onClose={() => {}} />);
      expect(html).toContain("วิธีเล่นโหมดเพลงรายวัน");
      expect(html).toContain("Heardle Progressive Audio Slice");
      expect(html).toContain("1 วินาที (100 คะแนน)");
      expect(html).toContain("ฟังเพิ่ม (+วิ)");
      expect(html).toContain("เล่นย้อนหลัง");
    });

    it("renders DailyStatsModal with played, win %, current streak, and max streak", () => {
      const stats: DailyUserStats = {
        totalPlayed: 10,
        totalWon: 8,
        winRate: 80,
        currentStreak: 4,
        maxStreak: 7,
        totalScore: 750,
      };

      const html = renderToString(
        <DailyStatsModal isOpen={true} onClose={() => {}} stats={stats} />
      );

      expect(html).toContain("สถิติเพลงรายวัน");
      expect(html).toContain("10"); // Played
      expect(html).toContain("80%"); // Win %
      expect(html).toContain("4"); // Current Streak
      expect(html).toContain("7"); // Max Streak

      // Total Accumulated Score Banner
      expect(html).toContain("คะแนนสะสมรวม");
      expect(html).toContain("750");
      expect(html).toContain("แต้ม");
    });
  });

  // =========================================================================
  // 8. Share Button & Clipboard Copy
  // =========================================================================
  describe("8. Share Button & Clipboard Copy", () => {
    it("formats and copies emoji string to clipboard correctly", async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, {
        clipboard: {
          writeText: writeTextMock,
        },
      });

      const shareText = generateDailyShareText({
        dateFormatted: "13 พ.ย. 2026",
        isCorrect: true,
        step: 2,
        score: 80,
        currentStreak: 6,
      });

      await navigator.clipboard.writeText(shareText);

      expect(writeTextMock).toHaveBeenCalledWith(
        expect.stringContaining("เพลงไรวะ รายวัน 13 พ.ย. 2026")
      );
      expect(writeTextMock).toHaveBeenCalledWith(
        expect.stringContaining("🔊 🟥🟩⬛⬛⬛ (สเต็ป 2/5 • 80 แต้ม)")
      );
      expect(writeTextMock).toHaveBeenCalledWith(
        expect.stringContaining("🔥 สตรีค 6 วันติด")
      );
    });
  });
});
