"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { useRoomRealtime } from "@/hooks/use-room-realtime";
import { soundEffects } from "@/lib/sound-effects";

type Room = ReturnType<typeof useRoomRealtime>;

export function RoomPause({ room }: { room: Room }) {
  const { status, pausedAt, isHost, setRoomPaused } = room;
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setFailed(false);
    const modal = dialog.current;
    if (!pausedAt || !modal) return;
    // Native modal keeps the answer form mounted but blocks pointer and keyboard input.
    modal.showModal();
    return () => modal.close();
  }, [pausedAt]);

  if (status !== "question_active" && status !== "buzzed") return null;

  async function togglePause() {
    if (!isHost || pending) return;
    setPending(true);
    setFailed(false);
    try {
      setFailed(!(await setRoomPaused(!pausedAt)));
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  const error = failed && <p role="alert" className="text-sm text-rose-400">เปลี่ยนสถานะเกมไม่สำเร็จ ลองอีกครั้ง</p>;
  if (pausedAt) {
    return (
      <dialog ref={dialog} aria-labelledby="pause-title" onCancel={e => e.preventDefault()}
        className="m-auto rounded-3xl border border-amber-500/40 bg-stone-950 p-8 text-center text-white backdrop:bg-black/80 backdrop:backdrop-blur-md">
        <h2 id="pause-title" className="text-2xl font-black">พักเกมชั่วคราว</h2>
        {isHost ? (
          <button type="button" disabled={pending} onClick={togglePause}
            className="mx-auto mt-5 flex min-h-12 items-center gap-2 rounded-xl bg-amber-400 px-6 font-bold text-stone-950 hover:bg-amber-300 disabled:opacity-60">
            <Play size={20} /> เล่นต่อ
          </button>
        ) : <p role="status" className="mt-3 text-stone-300">รอเจ้าของห้องกดเล่นต่อ</p>}
        {error}
      </dialog>
    );
  }
  if (!isHost) return null;
  return (
    <div className={status === "buzzed" ? "fixed top-3 right-3 z-[60]" : "relative"}>
      <button type="button" aria-label="พักเกม" title="พักเกม" disabled={pending} onClick={togglePause}
        className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-stone-900 px-3 text-sm font-bold text-amber-400 hover:bg-stone-800 disabled:opacity-60">
        <Pause size={18} /><span className="hidden sm:inline">พักเกม</span>
      </button>
      {failed && <div className="absolute right-0 mt-2 w-60 rounded-xl bg-stone-900 p-3">{error}</div>}
    </div>
  );
}

export function questionElapsedMs(startedAt: string, totalPausedMs: number, now: number) {
  return Math.max(0, now - Date.parse(startedAt) - totalPausedMs);
}

/** Use the same question clock after reconnects, including pauses before the first slice finishes. */
export function useQuestionCountdown(room: Room, enabled: boolean, limitSec: number, delayMs: number) {
  const { status, activeQuestion, pausedAt, totalPausedMs = 0 } = room;
  const startedAt = activeQuestion?.startedAt;
  const [remaining, setRemaining] = useState<number | null>(null);
  const lastTick = useRef<number | null>(null);
  useEffect(() => {
    if (!enabled || status !== "question_active" || !startedAt) {
      setRemaining(null);
      lastTick.current = null;
      return;
    }
    const tick = () => {
      const now = pausedAt ? Date.parse(pausedAt) : Date.now();
      const elapsed = questionElapsedMs(startedAt, totalPausedMs, now) - delayMs;
      const seconds = elapsed < 0 ? null : Math.max(0, limitSec - Math.floor(elapsed / 1000));
      setRemaining(seconds);
      if (!pausedAt && seconds && seconds <= 3 && seconds !== lastTick.current) {
        soundEffects.countdownTick();
      }
      lastTick.current = seconds;
    };
    tick();
    if (pausedAt) return;
    const timer = setInterval(tick, 200);
    return () => clearInterval(timer);
  }, [enabled, status, startedAt, totalPausedMs, pausedAt, limitSec, delayMs]);
  return remaining;
}
