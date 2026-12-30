// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Room State Route
// ==========================================

import { NextRequest, NextResponse } from "next/server";
import { RoomService } from "@/lib/services/room-service";
import { RoomStateStore, sanitizeRoundState } from "@/lib/room-state-store";
import { isValidRoomCode } from "@/lib/room-code";

import { sanitizeRoomState } from "./sanitize-room-state";

export async function GET(
  _request: NextRequest,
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

    const cleanCode = code.trim().toUpperCase();
    const room = await RoomService.getRoomByCode(cleanCode);

    if (!room) {
      return NextResponse.json(
        { success: false, error: "ไม่พบห้องนี้ในระบบ" },
        { status: 404 }
      );
    }

    const sanitizedRoom = sanitizeRoomState(room);
    let roundState = RoomStateStore.getRoomRoundState(cleanCode);
    if (
      (!roundState || room.settings?.round_state?.pauseRevision !== undefined) &&
      (room.status === "question_active" ||
        room.status === "buzzed" ||
        room.status === "revealing")
    ) {
      roundState = await RoomStateStore.ensureRoundState(cleanCode, room);
    }

    if (roundState) {
      sanitizedRoom.roundState = sanitizeRoundState(roundState);
      if (roundState.revealedHints) {
        sanitizedRoom.revealedHints = roundState.revealedHints;
      }
      if (roundState.revealedHintLevel !== undefined) {
        sanitizedRoom.revealedHintLevel = roundState.revealedHintLevel;
      }
    }

    return NextResponse.json({
      success: true,
      room: sanitizedRoom,
    });
  } catch (error) {
    console.error("Get room state error:", error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "เกิดข้อผิดพลาดในการดึงข้อมูลห้อง",
      },
      { status: 500 }
    );
  }
}
