"use client";

// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Home Landing Page
// Styled with Vinyl Cafe & Warm Lo-Fi Aesthetic
// Dual Mode (Light & Dark) Support
// ==========================================

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";

const ThreeVinylCanvas = dynamic(
  () => import("@/components/common/three-vinyl-canvas"),
  {
    ssr: false,
    loading: () => (
      <div className="w-[300px] h-[280px] sm:w-[400px] sm:h-[360px] lg:w-[640px] lg:h-[560px] xl:w-[740px] xl:h-[620px] flex items-center justify-center">
        <div className="w-40 h-40 rounded-full border-2 border-dashed border-amber-500/20 animate-spin" />
      </div>
    ),
  }
);
import {
  Users,
  User,
  Play,
  Volume2,
  Bell,
  Bot,
  Languages,
  ArrowRight,
  X,
  Loader2,
  AlertCircle,
  RotateCcw,
  Disc3,
  Lock,
} from "lucide-react";
import { isValidRoomCode } from "@/lib/room-code";
import {
  savePlayerSession,
  getLastRoomCode,
} from "@/lib/session-storage";
import { validateNickname } from "@/app/room/[code]/page";
import { getDeterministicAvatar } from "@/components/room/player-card";
import { NavHeader } from "@/components/common/nav-header";
import { useAuth } from "@/hooks/use-auth";
import { getAuthHeaders } from "@/lib/auth-client";
import { AvatarPicker, PRESET_AVATARS } from "@/components/common/avatar-picker";
import { ActiveRoomsTable } from "@/components/home/active-rooms-table";
import { DailyChallengeCard } from "@/components/home/daily-challenge-card";
import { AuthModal } from "@/components/auth/auth-modal";

export const CREATE_MAX_PLAYERS_OPTIONS: { value: number; label: string }[] = [
  { value: 4, label: "4 คน" },
  { value: 8, label: "8 คน (แนะนำ)" },
  { value: 12, label: "12 คน" },
];

/**
 * Resolves room code input placeholder based on mobile breakpoint.
 */
export function getRoomCodePlaceholder(isMobile: boolean): string {
  return isMobile ? "รหัสห้อง 6 หลัก" : "กรอกรหัสห้อง (เช่น ABC123)";
}

export default function HomePage() {
  const router = useRouter();
  const { profile } = useAuth();

  // Join Room State
  const [roomCode, setRoomCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  // Create Room Modal State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [hostNickname, setHostNickname] = useState("");
  const [hostAvatar, setHostAvatar] = useState(profile?.avatar || PRESET_AVATARS[0].emoji);
  const [maxPlayers, setMaxPlayers] = useState(8);
  const [roomPassword, setRoomPassword] = useState("");
  const [isPrivateRoom, setIsPrivateRoom] = useState(false);
  const [isSoloRoom, setIsSoloRoom] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Auth Modal State for Homepage (e.g. Daily Challenge guest CTA)
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);

  // Recent visited room shortcut
  const [lastRoomCode, setLastRoomCode] = useState<string | null>(null);

  // 3D Vinyl Interactive state
  const [isVinylPlaying, setIsVinylPlaying] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    setIsMounted(true);
    const last = getLastRoomCode();
    if (last && isValidRoomCode(last)) {
      setLastRoomCode(last);
    }
    const checkMobile = () => {
      if (typeof window !== "undefined") {
        setIsMobile(window.innerWidth < 640);
      }
    };
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // Pre-fill host nickname and avatar if authenticated
  useEffect(() => {
    if (profile?.displayName && !hostNickname) {
      setHostNickname(profile.displayName);
    }
    if (profile?.avatar && hostAvatar !== profile.avatar) {
      setHostAvatar(profile.avatar);
    }
  }, [profile?.displayName, profile?.avatar, hostNickname, hostAvatar]);

  // Handle Joining an existing room
  const handleJoinRoom = (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    const cleanCode = (roomCode || "").trim().toUpperCase();
    if (!cleanCode) {
      setJoinError("กรุณากรอกรหัสห้อง 6 ตัวอักษร");
      return;
    }

    if (!isValidRoomCode(cleanCode)) {
      setJoinError("รหัสห้องต้องเป็นตัวอักษรหรือตัวเลข 6 หลัก (เช่น ABC123)");
      return;
    }

    setJoinError(null);
    router.push(`/room/${cleanCode}`);
  };

  // Handle Creating a new multiplayer room
  const handleCreateRoom = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    const finalNickname = (profile?.displayName || hostNickname).trim();
    const finalAvatar = profile?.avatar || hostAvatar || "🦊";

    const validation = validateNickname(finalNickname);
    if (!validation.valid) {
      setCreateError(validation.error || "กรุณากรอกชื่อเล่น");
      return;
    }

    setIsCreating(true);
    setCreateError(null);

    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch("/api/room/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          hostDisplayName: finalNickname,
          hostAvatar: finalAvatar,
          settings: {
            maxPlayers: isSoloRoom ? 1 : maxPlayers,
            password: isSoloRoom ? undefined : roomPassword.trim() || undefined,
            isPrivate: isSoloRoom ? true : isPrivateRoom,
            isSolo: isSoloRoom,
          },
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setCreateError(data.error || "เกิดข้อผิดพลาดในการสร้างห้อง");
        return;
      }

      // Persist host player session in localStorage & sessionStorage
      savePlayerSession(data.roomCode, {
        playerId: data.playerId,
        sessionToken: data.sessionToken,
        displayName: finalNickname,
        avatar: finalAvatar,
        isHost: true,
      });

      if (typeof window !== "undefined") {
        try {
          window.sessionStorage.setItem("pleng_host_avatar", finalAvatar);
          window.sessionStorage.setItem("pleng_avatar", finalAvatar);
        } catch {}
      }

      setIsCreateModalOpen(false);
      router.push(`/room/${data.roomCode}`);
    } catch (err: any) {
      setCreateError(err?.message || "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setIsCreating(false);
    }
  };

  const hostAvatarPreview =
    hostAvatar ||
    profile?.avatar ||
    getDeterministicAvatar({
      displayName: hostNickname || "หัวหน้าห้อง",
    });

  return (
    <main className="relative min-h-screen flex flex-col items-center justify-between p-4 sm:p-8 bg-[#FAF7F2] dark:bg-[#0c0a09] bg-radial-glow overflow-hidden transition-colors duration-200">
      {/* Decorative ambient background lights (Warm Lo-Fi Dusk Embers) */}
      <div className="absolute top-10 left-1/2 -translate-x-1/2 w-96 h-96 bg-amber-500/10 dark:bg-amber-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-20 left-10 w-72 h-72 bg-orange-500/10 dark:bg-orange-700/08 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute top-40 right-10 w-80 h-80 bg-amber-400/08 dark:bg-amber-700/06 rounded-full blur-3xl pointer-events-none" />

      {/* Top Header */}
      <NavHeader className="max-w-5xl lg:max-w-6xl xl:max-w-7xl z-30 px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3.5 lg:py-5" />

      {/* Hero Section */}
      <section className="relative w-full max-w-5xl lg:max-w-6xl xl:max-w-7xl my-auto py-8 lg:py-14 z-10 overflow-visible min-h-0 lg:min-h-[580px] xl:min-h-[640px] flex items-center">
        <div className="relative w-full flex flex-col lg:flex-row items-center justify-between">
          {/* Left Column: Hero Text & Action Box (z-20, overlays turntable if they overlap) */}
          <div className="relative z-20 w-full lg:max-w-xl xl:max-w-2xl flex flex-col items-center lg:items-start text-center lg:text-left order-2 lg:order-1 pointer-events-auto">
            <h2 className="text-2xl sm:text-4xl md:text-5xl lg:text-5xl xl:text-5xl font-extrabold tracking-tight text-stone-900 dark:text-white mb-3 lg:mb-4 leading-tight drop-shadow-sm">
              ฟังแป๊บเดียว... <br />
              <span className="text-gradient">
                จะรู้ไหมว่า "เพลงไรวะ?"
              </span>
            </h2>

            <p className="text-sm sm:text-base lg:text-lg text-stone-600 dark:text-stone-400 max-w-lg lg:max-w-xl mb-6 lg:mb-8 leading-relaxed drop-shadow-sm">
              ทายเสี้ยววินาที แย่งกดกริ่ง ฟัง AI อ่านเนื้อเพลง หรืออ่านเนื้อเพลงแปลอังกฤษ เล่นสนุกได้ทั้งบนมือถือและคอมพิวเตอร์
            </p>

            {/* Action Box */}
            <div className="w-full max-w-md lg:max-w-xl mx-auto lg:mx-0 bg-white/95 dark:bg-stone-900/95 border border-stone-200/90 dark:border-stone-800/90 rounded-3xl p-4 sm:p-6 lg:p-8 shadow-2xl backdrop-blur-xl">
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setCreateError(null);
                    if (!hostNickname && profile?.displayName) {
                      setHostNickname(profile.displayName);
                    }
                    if (profile?.avatar) {
                      setHostAvatar(profile.avatar);
                    }
                    setIsSoloRoom(false);
                    setIsCreateModalOpen(true);
                  }}
                  className="w-full flex items-center justify-center gap-2 py-3.5 lg:py-4 px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-semibold text-base lg:text-lg shadow-md shadow-amber-500/20 transition-all active:scale-[0.98] cursor-pointer"
                >
                  <Users className="w-5 h-5" />
                  <span>สร้างห้องทายเพลง</span>
                </button>

                <div className="relative flex items-center justify-center my-1">
                  <div className="border-t border-stone-200 dark:border-stone-800 w-full" />
                  <span className="bg-white dark:bg-stone-900 px-3 text-xs text-stone-500">หรือเข้าร่วมห้อง</span>
                </div>

                <form onSubmit={handleJoinRoom} className="flex flex-col gap-1.5">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder={getRoomCodePlaceholder(isMounted && isMobile)}
                      value={roomCode}
                      onChange={(e) => {
                        setRoomCode(e.target.value.toUpperCase());
                        if (joinError) setJoinError(null);
                      }}
                      maxLength={6}
                      className="flex-1 bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 rounded-2xl px-3 sm:px-4 lg:px-5 py-3 min-h-[44px] lg:min-h-[52px] text-sm sm:text-base lg:text-lg text-center tracking-wider sm:tracking-widest font-mono text-stone-900 dark:text-white placeholder:text-stone-400 dark:placeholder:text-stone-600 focus:outline-none focus:border-amber-500 transition-colors uppercase"
                    />
                    <button
                      type="submit"
                      className="bg-stone-100 hover:bg-stone-200 dark:bg-stone-800 dark:hover:bg-stone-700 text-stone-900 dark:text-white px-3.5 sm:px-5 rounded-2xl text-sm font-medium transition-colors flex items-center justify-center cursor-pointer active:scale-95 min-h-[44px] min-w-[44px] lg:min-h-[52px] lg:min-w-[52px] shrink-0"
                      title="เข้าร่วมห้อง"
                    >
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>

                  {joinError && (
                    <p className="text-xs text-rose-500 text-center font-medium mt-1 flex items-center justify-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>{joinError}</span>
                    </p>
                  )}
                </form>

                {/* Quick rejoin shortcut if last room exists */}
                {lastRoomCode && (
                  <div className="pt-1">
                    <Link
                      href={`/room/${lastRoomCode}`}
                      className="w-full py-2 lg:py-3 px-3 rounded-xl bg-amber-500/10 border border-amber-500/25 hover:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-xs lg:text-sm flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>กลับเข้าห้องล่าสุด: <strong className="font-mono">{lastRoomCode}</strong></span>
                    </Link>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setCreateError(null);
                    if (!hostNickname && profile?.displayName) {
                      setHostNickname(profile.displayName);
                    }
                    if (profile?.avatar) {
                      setHostAvatar(profile.avatar);
                    }
                    setIsSoloRoom(true);
                    setIsCreateModalOpen(true);
                  }}
                  className="mt-1 w-full py-2.5 lg:py-3 text-xs lg:text-sm text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white transition-colors flex items-center justify-center gap-1.5 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800/50 cursor-pointer"
                >
                  <User className="w-3.5 h-3.5" />
                  <span>เล่นคนเดียว (Solo Room)</span>
                </button>
              </div>
            </div>

            {/* Daily Challenge Card (Prominent Hero Placement) */}
            <div className="w-full max-w-md lg:max-w-xl mx-auto lg:mx-0 mt-4 sm:mt-5">
              <DailyChallengeCard onOpenAuth={() => setIsAuthModalOpen(true)} />
            </div>
          </div>

          {/* Right Column / Overlapping Record Player (z-10, unconstrained, free-flowing) */}
          <div className="w-full lg:w-auto flex items-center justify-center order-1 lg:order-2 lg:absolute lg:right-[-10px] xl:right-4 2xl:right-12 lg:top-1/2 lg:-translate-y-1/2 z-10 pointer-events-none mb-6 lg:mb-0">
            <div className="pointer-events-auto">
              <ThreeVinylCanvas
                isPlaying={isVinylPlaying}
                onTogglePlay={() => setIsVinylPlaying((prev) => !prev)}
                className="w-[280px] h-[260px] sm:w-[350px] sm:h-[320px] lg:w-[480px] lg:h-[420px] xl:w-[540px] xl:h-[460px]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Active Rooms Public Directory */}
      <ActiveRoomsTable />

      {/* 4 Game Modes Grid */}
      <section className="w-full max-w-5xl lg:max-w-6xl xl:max-w-7xl z-10 py-6 lg:py-10">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Mode 1 */}
          <div className="bg-white/80 dark:bg-stone-900/60 border border-stone-200 dark:border-stone-800/80 rounded-2xl p-5 lg:p-7 hover:border-amber-500/40 transition-colors shadow-sm">
            <div className="w-10 h-10 lg:w-12 lg:h-12 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mb-3">
              <Volume2 className="w-5 h-5" />
            </div>
            <h3 className="text-base lg:text-lg font-bold text-stone-900 dark:text-white mb-1">โหมดตัดท่อนสั้น (Audio Slice)</h3>
            <p className="text-xs lg:text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
              ฟังตัวอย่างเสียงเพลงสั้น 1 ถึง 5 วินาที แล้วทายชื่อเพลงให้ถูกต้อง เหมาะสำหรับการทดสอบความจำและความคุ้นเคยในบทเพลง
            </p>
          </div>

          {/* Mode 2 */}
          <div className="bg-white/80 dark:bg-stone-900/60 border border-stone-200 dark:border-stone-800/80 rounded-2xl p-5 lg:p-7 hover:border-orange-500/40 transition-colors shadow-sm">
            <div className="w-10 h-10 lg:w-12 lg:h-12 rounded-xl bg-orange-500/15 text-orange-600 dark:text-orange-400 flex items-center justify-center mb-3">
              <Bell className="w-5 h-5" />
            </div>
            <h3 className="text-base lg:text-lg font-bold text-stone-900 dark:text-white mb-1">โหมดกดกริ่งแย่งตอบ (Buzzer Battle)</h3>
            <p className="text-xs lg:text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
              เพลงจะเล่นต่อเนื่องไปเรื่อยๆ ผู้เล่นสามารถกดกริ่งเพื่อหยุดเพลงและชิงสิทธิ์ตอบก่อน แข่งขันกันด้วยความรวดเร็วและความแม่นยำ
            </p>
          </div>

          {/* Mode 3 */}
          <div className="bg-white/80 dark:bg-stone-900/60 border border-stone-200 dark:border-stone-800/80 rounded-2xl p-5 lg:p-7 hover:border-amber-500/40 transition-colors shadow-sm">
            <div className="w-10 h-10 lg:w-12 lg:h-12 rounded-xl bg-amber-600/15 text-amber-700 dark:text-amber-300 flex items-center justify-center mb-3">
              <Bot className="w-5 h-5" />
            </div>
            <h3 className="text-base lg:text-lg font-bold text-stone-900 dark:text-white mb-1">โหมด AI อ่านเนื้อเพลง (AI Lyrics)</h3>
            <p className="text-xs lg:text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
              ฟังเสียงสังเคราะห์ของ AI อ่านท่อนฮุกหรือท่อนเปิดโดยไม่มีทำนอง แล้วทายชื่อเพลงจากข้อความเนื้อร้องที่ได้ยิน
            </p>
          </div>

          {/* Mode 4 */}
          <div className="bg-white/80 dark:bg-stone-900/60 border border-stone-200 dark:border-stone-800/80 rounded-2xl p-5 lg:p-7 hover:border-amber-500/40 transition-colors shadow-sm">
            <div className="w-10 h-10 lg:w-12 lg:h-12 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mb-3">
              <Languages className="w-5 h-5" />
            </div>
            <h3 className="text-base lg:text-lg font-bold text-stone-900 dark:text-white mb-1">โหมดแปลเนื้อเพลง (Translated Lyrics)</h3>
            <p className="text-xs lg:text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
              อ่านเนื้อเพลงไทยที่ถูกแปลเป็นภาษาอังกฤษแบบตรงตัว แล้ววิเคราะห์หาว่ามาจากเพลงต้นฉบับเพลงใด
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="w-full max-w-5xl flex items-center justify-between text-xs text-stone-500 py-4 border-t border-stone-200 dark:border-stone-900 z-10">
        <p>© 2026 เพลงไรวะ? (Pleng-Rai-Wa)</p>
        <Link
          href="/privacy"
          className="hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
        >
          นโยบายความเป็นส่วนตัว (Privacy Policy)
        </Link>
      </footer>

      {/* ======================================================== */}
      {/* CREATE ROOM MODAL                                        */}
      {/* ======================================================== */}
      {isMounted && isCreateModalOpen && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-stone-950/70 backdrop-blur-md animate-in fade-in duration-200">
          <div
            className="w-full max-w-md bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-8 shadow-2xl relative animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
          >
            {/* Close Button */}
            <button
              type="button"
              onClick={() => {
                if (!isCreating) setIsCreateModalOpen(false);
              }}
              className="absolute top-5 right-5 text-stone-500 hover:text-stone-900 dark:hover:text-white p-1 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 transition cursor-pointer min-h-[44px] min-w-[44px] flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Modal Title */}
            <div className="text-center mb-5">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto mb-3 shadow-sm">
                {isSoloRoom ? <User className="w-6 h-6" /> : <Users className="w-6 h-6" />}
              </div>
              <h3 className="text-2xl font-black text-stone-900 dark:text-white">
                {isSoloRoom ? "สร้างห้องเล่นคนเดียว" : "สร้างห้องเล่นหลายคน (Party)"}
              </h3>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
                {isSoloRoom
                  ? "ฝึกทายเพลงคนเดียว พร้อมบันทึกสถิติข้อที่ทายถูกและผิด"
                  : profile?.displayName
                  ? "สร้างห้องและตั้งค่าการแข่งขันในฐานะหัวหน้าห้อง (Host)"
                  : "ตั้งชื่อเล่นของคุณเพื่อรับบทเป็นหัวหน้าห้อง (Host)"}
              </p>
            </div>

            {/* Room Type Switcher (Party vs Solo) */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-stone-100 dark:bg-stone-950/70 rounded-2xl mb-5">
              <button
                type="button"
                onClick={() => setIsSoloRoom(false)}
                className={`py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  !isSoloRoom
                    ? "bg-white dark:bg-stone-800 text-stone-900 dark:text-white shadow-sm"
                    : "text-stone-500 hover:text-stone-900 dark:hover:text-stone-300"
                }`}
              >
                <Users className="w-4 h-4" />
                <span>เล่นหลายคน (Party)</span>
              </button>
              <button
                type="button"
                onClick={() => setIsSoloRoom(true)}
                className={`py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  isSoloRoom
                    ? "bg-white dark:bg-stone-800 text-stone-900 dark:text-white shadow-sm"
                    : "text-stone-500 hover:text-stone-900 dark:hover:text-stone-300"
                }`}
              >
                <User className="w-4 h-4" />
                <span>เล่นคนเดียว (Solo)</span>
              </button>
            </div>

            {/* Authenticated Host Identity Card OR Guest Avatar & Nickname Selection */}
            {profile?.displayName ? (
              <div className="mb-5 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center gap-3.5 shadow-sm">
                <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 border-2 border-stone-200 dark:border-stone-700 flex items-center justify-center text-2xl shadow-inner select-none shrink-0">
                  <span>{profile.avatar || hostAvatar || "🦊"}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-[11px] text-amber-800 dark:text-amber-300 font-semibold block">
                    สร้างห้องในชื่อโปรไฟล์
                  </span>
                  <strong className="text-base font-bold text-stone-900 dark:text-stone-100 truncate block">
                    {profile.displayName}
                  </strong>
                </div>
              </div>
            ) : (
              <>
                {/* Live Host Avatar Preview */}
                <div className="flex flex-col items-center justify-center mb-4">
                  <div className="w-16 h-16 rounded-2xl bg-stone-100 dark:bg-stone-800 border-2 border-stone-200 dark:border-stone-700 flex items-center justify-center text-3xl shadow-inner select-none transition-transform hover:scale-105">
                    <span>{hostAvatarPreview}</span>
                  </div>
                  <span className="text-xs text-stone-500 mt-1">อวาตาร์ประจำตัวคุณ</span>
                </div>

                {/* Curated 10 Avatars Picker */}
                <div className="mb-4">
                  <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                    เลือกรูปตัวแทน (Preset Avatar)
                  </label>
                  <AvatarPicker
                    value={hostAvatar}
                    onChange={(avatar) => setHostAvatar(avatar)}
                    disabled={isCreating}
                  />
                </div>
              </>
            )}

            <form onSubmit={handleCreateRoom} className="space-y-4">
              {/* Nickname Input for Guest Users Only */}
              {!profile?.displayName && (
                <div>
                  <label
                    htmlFor="hostNickname"
                    className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5"
                  >
                    ชื่อเล่นของคุณ (1-25 ตัวอักษร)
                  </label>
                  <div className="relative">
                    <input
                      id="hostNickname"
                      type="text"
                      autoFocus
                      placeholder="เช่น ดีเจนุ้ย, แชมป์เพลงฮิต"
                      value={hostNickname}
                      onChange={(e) => {
                        setHostNickname(e.target.value);
                        if (createError) setCreateError(null);
                      }}
                      maxLength={25}
                      disabled={isCreating}
                      className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 focus:border-amber-500 rounded-2xl px-4 py-3 min-h-[44px] text-base sm:text-sm text-stone-900 dark:text-white placeholder:text-stone-400 dark:placeholder:text-stone-600 focus:outline-none transition-colors"
                    />
                    <span className="absolute right-3.5 top-3.5 text-xs text-stone-500 font-mono">
                      {hostNickname.length}/25
                    </span>
                  </div>
                </div>
              )}

              {isSoloRoom ? (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-3">
                  <User className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-xs text-stone-600 dark:text-stone-300 space-y-1">
                    <strong className="text-stone-900 dark:text-white block font-bold">
                      โหมดเล่นคนเดียว (Solo Room)
                    </strong>
                    <p>
                      คุณสามารถเริ่มเล่นและตั้งค่าเกมได้ทันทีโดยไม่ต้องรอผู้เล่นอื่น ระบบจะนับสถิติจำนวนข้อที่ทายถูกและทายผิด พร้อมสรุปความแม่นยำให้เมื่อจบเกม
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Max Players Selector */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                    👥 จำนวนผู้เล่นสูงสุด (Max Players)
                  </label>
                  <span className="text-xs font-bold font-mono text-amber-600 dark:text-amber-400">
                    {maxPlayers} คน
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {CREATE_MAX_PLAYERS_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isCreating}
                      onClick={() => setMaxPlayers(opt.value)}
                      className={`min-h-[44px] py-2 px-1.5 rounded-xl border text-center transition-all cursor-pointer text-xs font-medium flex items-center justify-center ${
                        maxPlayers === opt.value
                          ? "bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30 font-semibold"
                          : "bg-stone-50 dark:bg-stone-950/60 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300 dark:hover:border-stone-700"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Room Password (Optional) */}
              <div>
                <label
                  htmlFor="roomPassword"
                  className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5 flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5 text-stone-500" />
                  <span>ตั้งรหัสผ่านห้อง (ไม่บังคับ - ปล่อยว่างหากเปิดสาธารณะ)</span>
                </label>
                <input
                  id="roomPassword"
                  type="password"
                  placeholder="เช่น 1234 (หากต้องการล็อคห้อง)"
                  value={roomPassword}
                  onChange={(e) => setRoomPassword(e.target.value)}
                  disabled={isCreating}
                  className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 focus:border-amber-500 rounded-2xl px-4 py-3 min-h-[44px] text-base sm:text-sm text-stone-900 dark:text-white placeholder:text-stone-400 dark:placeholder:text-stone-600 focus:outline-none transition-colors"
                />
              </div>

              {/* Private Room Checkbox */}
              <div className="flex items-center gap-2 pt-0.5">
                <input
                  id="isPrivateRoom"
                  type="checkbox"
                  checked={isPrivateRoom}
                  onChange={(e) => setIsPrivateRoom(e.target.checked)}
                  disabled={isCreating}
                  className="w-4 h-4 rounded border-stone-300 text-amber-500 focus:ring-amber-500 accent-amber-500 cursor-pointer"
                />
                <label
                  htmlFor="isPrivateRoom"
                  className="text-xs text-stone-600 dark:text-stone-400 cursor-pointer select-none"
                >
                  ห้องส่วนตัว (ไม่แสดงในตารางห้องสาธารณะบนหน้าแรก)
                </label>
              </div>
                </>
              )}

              {createError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{createError}</span>
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  disabled={isCreating}
                  className="flex-1 py-3 px-4 rounded-2xl bg-stone-100 hover:bg-stone-200 dark:bg-stone-800 dark:hover:bg-stone-700 text-stone-700 dark:text-stone-300 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 min-h-[44px]"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isCreating || (!profile?.displayName && hostNickname.trim().length === 0)}
                  className="flex-1 py-3 px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-sm shadow-md shadow-amber-500/20 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer min-h-[44px]"
                >
                  {isCreating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>กำลังสร้างห้อง...</span>
                    </>
                  ) : (
                    <>
                      <span>{isSoloRoom ? "สร้างห้องเล่นคนเดียว" : "สร้างห้องเลย!"}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Auth Modal for Homepage actions (e.g. Daily Challenge CTA) */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        initialTab="signin"
        onSuccess={() => setIsAuthModalOpen(false)}
      />
    </main>
  );
}
