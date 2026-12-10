import { describe, it, expect } from "vitest";
import { formatWrongGuessMessage } from "../wrong-guess-banner";
import { resolvePersonalRoundOutcome } from "../round-reveal-card";
import {
  createInitialRoomRealtimeState,
  reduceRoomRealtimeEvent,
} from "@/hooks/use-room-realtime";

describe("Progressive Wrong-Guess & Round Reveal Personal Feedback", () => {
  describe("formatWrongGuessMessage", () => {
    it("shows personal feedback when currentPlayerId matches wrongGuess.playerId", () => {
      const msg = formatWrongGuessMessage(
        {
          playerId: "p-me",
          displayName: "สมชาย",
          answerText: "เพลงรัก",
        },
        "p-me"
      );
      expect(msg).toBe("❌ คุณตอบว่า 'เพลงรัก' (ยังไม่ถูกต้อง!)");
    });

    it("shows personal feedback when displayName is 'คุณ'", () => {
      const msg = formatWrongGuessMessage({
        displayName: "คุณ",
        answerText: "เพลงเศร้า",
      });
      expect(msg).toBe("❌ คุณตอบว่า 'เพลงเศร้า' (ยังไม่ถูกต้อง!)");
    });

    it("shows other player's displayName when currentPlayerId does not match", () => {
      const msg = formatWrongGuessMessage(
        {
          playerId: "p-friend",
          displayName: "เพื่อน",
          answerText: "เพลงรัก",
        },
        "p-me"
      );
      expect(msg).toBe("❌ เพื่อน ตอบว่า 'เพลงรัก' (ยังไม่ใช่!)");
    });

    it("shows other player's displayName when currentPlayerId is omitted", () => {
      const msg = formatWrongGuessMessage({
        playerId: "p-friend",
        displayName: "ปลาทอง",
        answerText: "เพลงรัก",
      });
      expect(msg).toBe("❌ ปลาทอง ตอบว่า 'เพลงรัก' (ยังไม่ใช่!)");
    });

    it("preserves timeout behavior for current player and other players", () => {
      expect(
        formatWrongGuessMessage(
          {
            playerId: "p-me",
            displayName: "สมชาย",
            answerText: "(หมดเวลา)",
            reason: "buzzer_timeout",
          },
          "p-me"
        )
      ).toBe("⏰ คุณตอบไม่ทัน (หมดเวลา)!");

      expect(
        formatWrongGuessMessage(
          {
            playerId: "p-friend",
            displayName: "สมหญิง",
            answerText: "(หมดเวลา)",
            reason: "buzzer_timeout",
          },
          "p-me"
        )
      ).toBe("⏰ สมหญิง ตอบไม่ทัน (หมดเวลา)!");
    });
  });

  describe("resolvePersonalRoundOutcome", () => {
    it("returns 'wrong' with answerText when another player won and currentPlayerId guessed wrong", () => {
      const outcome = resolvePersonalRoundOutcome({
        currentPlayerId: "p-me",
        winner: {
          playerId: "p-friend",
          displayName: "เพื่อน",
          answerText: "รักแรกพบ",
          scoreDelta: 100,
        },
        wrongGuesses: [
          { playerId: "p-me", displayName: "ฉัน", answerText: "คู่ชีวิต" },
        ],
      });

      expect(outcome).toEqual({
        status: "wrong",
        answerText: "คู่ชีวิต",
        message: '❌ คุณตอบผิดในข้อนี้ (คำตอบของคุณ: "คู่ชีวิต")',
      });
    });

    it("picks the last wrong guess for currentPlayerId when multiple wrong guesses exist", () => {
      const outcome = resolvePersonalRoundOutcome({
        currentPlayerId: "p-me",
        winner: {
          playerId: "p-friend",
          displayName: "เพื่อน",
          answerText: "รักแรกพบ",
          scoreDelta: 100,
        },
        wrongGuesses: [
          { playerId: "p-me", displayName: "ฉัน", answerText: "คำตอบแรก" },
          { playerId: "p-other", displayName: "อีกคน", answerText: "คำตอบคนอื่น" },
          { playerId: "p-me", displayName: "ฉัน", answerText: "คำตอบล่าสุด" },
        ],
      });

      expect(outcome).toEqual({
        status: "wrong",
        answerText: "คำตอบล่าสุด",
        message: '❌ คุณตอบผิดในข้อนี้ (คำตอบของคุณ: "คำตอบล่าสุด")',
      });
    });

    it("returns 'correct' with scoreDelta when currentPlayerId won (single or multi-winner)", () => {
      const singleOutcome = resolvePersonalRoundOutcome({
        currentPlayerId: "p-me",
        winner: {
          playerId: "p-me",
          displayName: "ฉัน",
          answerText: "รักแรกพบ",
          scoreDelta: 120,
        },
      });
      expect(singleOutcome).toEqual({
        status: "correct",
        message: "✅ คุณตอบถูกในข้อนี้! (+120 คะแนน)",
      });

      const multiOutcome = resolvePersonalRoundOutcome({
        currentPlayerId: "p-me",
        winner: null,
        winners: [
          { playerId: "p-friend", displayName: "เพื่อน", scoreDelta: 100 },
          { playerId: "p-me", displayName: "ฉัน", scoreDelta: 80 },
        ],
      });
      expect(multiOutcome).toEqual({
        status: "correct",
        message: "✅ คุณตอบถูกในข้อนี้! (+80 คะแนน)",
      });
    });

    it("returns 'wrong' when myExclusionReason is 'wrong_guess' even without wrongGuesses array", () => {
      const outcome = resolvePersonalRoundOutcome({
        currentPlayerId: "p-me",
        winner: {
          playerId: "p-friend",
          displayName: "เพื่อน",
          answerText: "รักแรกพบ",
          scoreDelta: 100,
        },
        myExclusionReason: "wrong_guess",
      });

      expect(outcome).toEqual({
        status: "wrong",
        message: "❌ คุณตอบผิดในข้อนี้",
      });
    });

    it("returns 'timed_out' and 'surrendered' appropriately", () => {
      expect(
        resolvePersonalRoundOutcome({
          currentPlayerId: "p-me",
          winner: null,
          myExclusionReason: "timed_out",
        })
      ).toEqual({
        status: "timed_out",
        message: "⏰ คุณตอบไม่ทัน (หมดเวลาในข้อนี้)",
      });

      expect(
        resolvePersonalRoundOutcome({
          currentPlayerId: "p-me",
          winner: null,
          myExclusionReason: "surrendered",
        })
      ).toEqual({
        status: "surrendered",
        message: "🏳️ คุณยอมแพ้ในข้อนี้",
      });
    });

    it("uses playerSubmissions when provided", () => {
      const wrongFromSub = resolvePersonalRoundOutcome({
        currentPlayerId: "p-me",
        winner: {
          playerId: "p-friend",
          displayName: "เพื่อน",
          answerText: "รักแรกพบ",
          scoreDelta: 100,
        },
        playerSubmissions: {
          "p-me": { playerId: "p-me", isCorrect: false, answerText: "เพลงผิด" },
        },
      });
      expect(wrongFromSub).toEqual({
        status: "wrong",
        answerText: "เพลงผิด",
        message: '❌ คุณตอบผิดในข้อนี้ (คำตอบของคุณ: "เพลงผิด")',
      });
    });

    it("returns 'none' when currentPlayerId is missing", () => {
      expect(
        resolvePersonalRoundOutcome({
          currentPlayerId: undefined,
          winner: null,
          myExclusionReason: "wrong_guess",
        })
      ).toEqual({ status: "none", message: "" });
    });
  });

  describe("reduceRoomRealtimeEvent roundPlayerSubmissions & round_reveal wrongGuesses", () => {
    it("stores playerSubmissions and wrongGuesses on round_reveal and clears on round_start & lobby room_state", () => {
      const initial = createInitialRoomRealtimeState("ROOM1");

      const afterReveal = reduceRoomRealtimeEvent(
        initial,
        {
          type: "broadcast",
          event: "round_reveal",
          payload: {
            song: { id: "s1", title: "เพลงทดสอบ", artist: "ศิลปิน" },
            winnerPlayerId: "p2",
            winnerDisplayName: "เพื่อน",
            answerText: "เพลงทดสอบ",
            scoreDelta: 100,
            wrongGuesses: [
              { playerId: "p1", displayName: "ฉัน", answerText: "เดาผิด" },
            ],
            playerSubmissions: {
              p1: { playerId: "p1", isCorrect: false, answerText: "เดาผิด" },
              p2: { playerId: "p2", isCorrect: true, answerText: "เพลงทดสอบ", scoreDelta: 100 },
            },
          },
        },
        { playSounds: false }
      );

      expect(afterReveal.wrongGuesses).toEqual([
        { playerId: "p1", displayName: "ฉัน", answerText: "เดาผิด", reason: undefined },
      ]);
      expect(afterReveal.roundPlayerSubmissions).toEqual({
        p1: { playerId: "p1", isCorrect: false, answerText: "เดาผิด" },
        p2: { playerId: "p2", isCorrect: true, answerText: "เพลงทดสอบ", scoreDelta: 100 },
      });

      const afterNextRound = reduceRoomRealtimeEvent(
        afterReveal,
        {
          type: "broadcast",
          event: "round_start",
          payload: { roundNumber: 2, totalRounds: 5, gameMode: "audio-slice" },
        },
        { playSounds: false }
      );
      expect(afterNextRound.roundPlayerSubmissions).toEqual({});
      expect(afterNextRound.wrongGuesses).toEqual([]);

      const afterLobbyReset = reduceRoomRealtimeEvent(
        afterReveal,
        {
          type: "broadcast",
          event: "room_state",
          payload: { status: "lobby" },
        },
        { playSounds: false }
      );
      expect(afterLobbyReset.roundPlayerSubmissions).toEqual({});
    });
  });
});
