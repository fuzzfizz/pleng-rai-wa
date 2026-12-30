import { NextRequest, NextResponse } from "next/server";
import { GET as getAudioSlice } from "@/app/api/audio/slice/route";
import { getProgressiveStep } from "@/lib/audio-slice-utils";
import { DailyChallengeService } from "@/lib/services/daily-challenge-service";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const date = params.get("date") ?? "";
  if (!DailyChallengeService.isValidDateString(date) || !DailyChallengeService.isDateWithinChallengeRange(date)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  const user = await DailyChallengeService.getAuthUserFromRequest(request);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const attempt = await DailyChallengeService.getUserDailyAttempt(user.id, date);
  const step = attempt?.step ?? 1;
  if (Number(params.get("step")) !== step) {
    return NextResponse.json({ error: "Step unavailable" }, { status: 409 });
  }
  const song = await DailyChallengeService.getDailySongForDate(date);
  if (!song) return NextResponse.json({ error: "Song unavailable" }, { status: 404 });
  const url = new URL("/api/audio/slice", request.url);
  url.searchParams.set("id", song.id);
  url.searchParams.set("start", String(DailyChallengeService.getDailySliceStart(song, date)));
  url.searchParams.set("duration", String(getProgressiveStep(step).durationSec));
  const response = await getAudioSlice(new NextRequest(url));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
