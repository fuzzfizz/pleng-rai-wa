// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Room Create Route
// ==========================================

import { NextRequest, NextResponse } from "next/server";
import { RoomService } from "@/lib/services/room-service";
import { resolveVerifiedUserId } from "@/lib/auth-server";
import { canSelectPlaylist, grantPlaylist, playlistDenied, roomPlaylistId } from "@/lib/room-playlist-access";
import type { RoomSettings } from "@/types";

export async function POST(req: NextRequest) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "ข้อมูล JSON ไม่ถูกต้อง" },
        { status: 400 }
      );
    }

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "ข้อมูล JSON ไม่ถูกต้อง" },
        { status: 400 }
      );
    }

    const { hostDisplayName, hostAvatar, settings } = body as {
      hostDisplayName?: unknown;
      hostAvatar?: string;
      settings?: Partial<RoomSettings>;
    };

    if (
      typeof hostDisplayName !== "string" ||
      hostDisplayName.trim().length === 0 ||
      hostDisplayName.trim().length > 30
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "ชื่อผู้เล่นต้องมีความยาวระหว่าง 1 ถึง 30 ตัวอักษร",
        },
        { status: 400 }
      );
    }

    const mergedSettings: Partial<RoomSettings> = {
      ...settings,
      hostDisplayName: hostDisplayName.trim(),
      hostAvatar: hostAvatar || settings?.hostAvatar || "🎧",
    };

    const verifiedUserId = await resolveVerifiedUserId(req);
    const playlistId = roomPlaylistId(mergedSettings);
    if (playlistId && !(await canSelectPlaylist(playlistId, verifiedUserId, body.shareToken))) {
      return playlistDenied();
    }

    const result = await RoomService.createRoom(
      hostDisplayName.trim(),
      mergedSettings,
      verifiedUserId ?? undefined
    );

    if (playlistId && !(await grantPlaylist(result.roomCode, playlistId, verifiedUserId, body.shareToken))) {
      await RoomService.getClient().from("rooms").delete().eq("room_code", result.roomCode);
      return playlistDenied();
    }

    return NextResponse.json(
      {
        success: true,
        roomCode: result.roomCode,
        sessionToken: result.sessionToken,
        playerId: result.playerId,
        isHost: true,
        room: result.room,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Create room error:", error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "เกิดข้อผิดพลาดในการสร้างห้อง",
      },
      { status: 500 }
    );
  }
}
