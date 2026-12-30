import { pausedResponse } from "@/lib/room-pause";
// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Progressive Hint API
// Host triggers progressive hint (1. Genre -> 2. Year -> 3. Artist)
// ==========================================

import { NextRequest, NextResponse } from "next/server";
import { RoomService } from "@/lib/services/room-service";
import { RoomStateStore } from "@/lib/room-state-store";
import { RealtimeBroadcastService } from "@/lib/services/realtime-broadcast";
import { isValidRoomCode } from "@/lib/room-code";
import { RedisService } from "@/lib/services/redis-service";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;

    if (!code || !isValidRoomCode(code)) {
      return NextResponse.json(
        { success: false, error: "รหัสห้องไม่ถูกต้อง" },
        { status: 400 }
      );
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "ข้อมูล JSON ไม่ถูกต้อง" },
        { status: 400 }
      );
    }

    const { playerId, hintType } = body as { playerId?: string; hintType?: "genre" | "year" | "album" | "artist" };
    const cleanCode = code.trim().toUpperCase();

    const room = await RoomService.getRoomByCode(cleanCode);
    if (room?.settings?.round_state?.pausedAt) return pausedResponse();
    if (!room) {
      return NextResponse.json(
        { success: false, error: "ไม่พบห้องนี้ในระบบ" },
        { status: 404 }
      );
    }

    const cleanPlayerId =
      typeof playerId === "string" && playerId.trim().length > 0
        ? playerId.trim()
        : undefined;

    // Ensure round state is rehydrated if running on a fresh serverless instance
    await RoomStateStore.ensureRoundState(cleanCode, room);

    const result = RoomStateStore.revealNextHint(cleanCode, cleanPlayerId, hintType);
    if (!result.success) {
      const errorMsg =
        result.error === "hint_already_revealed"
          ? "คำใบ้นี้ถูกเปิดไปแล้ว"
          : result.error === "no_album_available"
          ? "เพลงนี้ไม่มีข้อมูลอัลบั้ม"
          : result.error === "all_hints_revealed"
          ? "เปิดคำใบ้ครบทุกหมวดแล้ว"
          : "ไม่สามารถเปิดคำใบ้ได้ในขณะนี้";

      return NextResponse.json(
        {
          success: false,
          error: errorMsg,
        },
        { status: 400 }
      );
    }

    const state = RoomStateStore.getRoomRoundState(cleanCode);
    if (state) {
      RedisService.saveRoundState(cleanCode, RoomStateStore.serializeRoundState(state)).catch(() => {});
      RoomService.updateRoomRoundState(
        cleanCode,
        RoomStateStore.serializeRoundState(state)
      ).catch((err) => console.warn("[RoomHint] Failed to persist hint state to DB:", err));
    }

    const hintPayload = {
      playerId: cleanPlayerId,
      level: result.level,
      hintType: result.hintType,
      hintText: result.hintText,
      pointsAvailable: result.pointsAvailable,
    };

    // Broadcast hint_revealed event to all players in the room
    await RealtimeBroadcastService.broadcast(
      cleanCode,
      "hint_revealed",
      hintPayload
    );

    return NextResponse.json({
      success: true,
      ...hintPayload,
    });
  } catch (error) {
    console.error("[RoomHint] Error revealing hint:", error);
    return NextResponse.json(
      { success: false, error: "เกิดข้อผิดพลาดในการเปิดคำใบ้" },
      { status: 500 }
    );
  }
}
