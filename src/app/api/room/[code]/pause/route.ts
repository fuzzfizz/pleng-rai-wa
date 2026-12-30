import { NextRequest, NextResponse } from "next/server";
import { isValidRoomCode } from "@/lib/room-code";
import { changePauseClock } from "@/lib/room-pause";
import { RoomStateStore } from "@/lib/room-state-store";
import { RoomService } from "@/lib/services/room-service";
import { RedisService } from "@/lib/services/redis-service";
import { RealtimeBroadcastService } from "@/lib/services/realtime-broadcast";

export async function POST(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const body = await request.json().catch(() => null);
  if (!isValidRoomCode(code) || typeof body?.paused !== "boolean" || !body.startedAt) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  const cleanCode = code.trim().toUpperCase();
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  try {
    const room = await RoomService.getRoomByCode(cleanCode);
    if (!room) return NextResponse.json({ success: false }, { status: 404 });
    if (!token || !RoomService.isCallerHost(room, [token])) {
      return NextResponse.json({ success: false }, { status: 403 });
    }
    const round = room.settings?.round_state;
    if (!round || !["question_active", "buzzed"].includes(room.status) ||
        round.startedAt !== body.startedAt || round.roundStatus !== room.status ||
        (round.pauseRevision ?? 0) !== body.pauseRevision) {
      return NextResponse.json({ success: false }, { status: 409 });
    }
    const now = Date.now();
    if (body.paused && room.status === "buzzed" && Date.parse(round.buzzDeadline) <= now) {
      return NextResponse.json({ success: false }, { status: 409 });
    }
    if (Boolean(round.pausedAt) === body.paused) {
      return NextResponse.json({ success: true });
    }

    const clock = changePauseClock(round, body.paused, now);
    const updated = { ...round, ...clock };
    if (!await RoomService.savePauseClock(cleanCode, room, updated)) {
      return NextResponse.json({ success: false }, { status: 409 });
    }
    const cached = RoomStateStore.getRoomRoundState(cleanCode);
    if (cached && cached.startedAt === round.startedAt) Object.assign(cached, clock);
    await Promise.allSettled([
      RedisService.saveRoundState(cleanCode, updated),
      RealtimeBroadcastService.broadcast(cleanCode, "round_pause", clock),
    ]);
    return NextResponse.json({ success: true, clock });
  } catch {
    return NextResponse.json({ success: false }, { status: 503 });
  }
}
