// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - POST /api/daily/attempt
// Evaluate Daily Guess, Handle Surrender & Persist Completion
// ==========================================

import { NextResponse } from "next/server";
import { DailyChallengeService } from "@/lib/services/daily-challenge-service";
import { checkAnswer } from "@/lib/answer-checker";
import { calculatePointsForSliceStep } from "@/lib/audio-slice-utils";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    // 1. Authentication check (requires logged in user)
    const user = await DailyChallengeService.getAuthUserFromRequest(request);
    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized. Authentication required to submit daily attempts." },
        { status: 401 }
      );
    }

    // 2. Parse request body
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }
    const { date, guessTitle, step = 1, isSurrender = false, skip = false } = body;
    const guess = typeof guessTitle === "string" ? guessTitle.trim() : "";
    if (!Number.isInteger(step) || step < 1 || step > 5 ||
        typeof isSurrender !== "boolean" || typeof skip !== "boolean" ||
        Number(isSurrender) + Number(skip) + Number(Boolean(guess)) !== 1 || guess.length > 300) {
      return NextResponse.json({ error: "Invalid daily action." }, { status: 400 });
    }

    // 3. Validate date parameter
    if (!date || typeof date !== "string" || !DailyChallengeService.isValidDateString(date)) {
      return NextResponse.json(
        { error: "Invalid or future date provided." },
        { status: 400 }
      );
    }

    if (!DailyChallengeService.isDateWithinChallengeRange(date)) {
      return NextResponse.json(
        { error: `วันที่นี้ยังไม่เปิดให้เล่นโหมดเพลงรายวัน (เริ่มต้น ${DailyChallengeService.DAILY_CHALLENGE_START_DATE})` },
        { status: 400 }
      );
    }

    // 4. Fetch daily song for date
    const dailySong = await DailyChallengeService.getDailySongForDate(date);
    if (!dailySong) {
      return NextResponse.json(
        { error: "Daily challenge song not found for this date." },
        { status: 404 }
      );
    }

    const existing = await DailyChallengeService.getUserDailyAttempt(user.id, date);
    let attempt = existing;
    if (!existing?.completedAt) {
      const currentStep = existing?.step ?? 1;
      if (step !== currentStep) {
        return NextResponse.json({ error: "รอบนี้เปลี่ยนไปแล้ว กรุณาโหลดใหม่" }, { status: 409 });
      }
      if (skip && currentStep === 5) {
        return NextResponse.json({ error: "เล่นถึงขั้นสุดท้ายแล้ว" }, { status: 400 });
      }
      const isCorrect = Boolean(guess && checkAnswer(guess, {
        title: dailySong.title,
        aliases: dailySong.aliases || [],
      }).isCorrect);
      const complete = isSurrender || isCorrect || currentStep === 5;
      const guesses = [...(existing?.guesses ?? [])];
      if (!isSurrender) guesses.push(skip ? `ข้าม (สเต็ป ${currentStep})` : guess);
      attempt = {
        userId: user.id,
        date,
        isCorrect,
        step: complete ? currentStep : currentStep + 1,
        score: isCorrect ? calculatePointsForSliceStep(currentStep) : 0,
        guesses,
        completedAt: complete ? new Date().toISOString() : "",
      };
      if (!await DailyChallengeService.saveDailyTurn(attempt, currentStep)) {
        return NextResponse.json({ error: "รอบนี้เปลี่ยนไปแล้ว กรุณาโหลดใหม่" }, { status: 409 });
      }
    }
    const completed = Boolean(attempt?.completedAt);
    const userStats = await DailyChallengeService.getUserDailyStats(user.id);
    const allAttempts = await DailyChallengeService.getAllUserAttempts(user.id);
    return NextResponse.json({
      success: true,
      isCorrect: attempt?.isCorrect ?? false,
      matchedAs: attempt?.isCorrect ? dailySong.title : "",
      scoreDelta: attempt?.score ?? 0,
      isCompleted: completed,
      revealedSong: completed ? {
        id: dailySong.id,
        title: dailySong.title,
        artist: dailySong.artist,
        album: dailySong.album || null,
        audioUrl: dailySong.audioUrl,
        releaseYear: dailySong.releaseYear || null,
        hookStartSec: dailySong.hookStartSec || 0,
      } : undefined,
      userAttempt: completed ? attempt : null,
      progress: completed ? null : { step: attempt?.step, guesses: attempt?.guesses },
      userStats,
      allAttempts,
    });
  } catch (err: any) {
    console.error("[DailyAPI] Unexpected error in POST /api/daily/attempt:", err);
    return NextResponse.json(
      { error: "Internal server error", message: err?.message },
      { status: 500 }
    );
  }
}
