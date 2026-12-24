"use client";

import { useEffect, useRef, useState } from "react";
import type { Song } from "@/types";

const storageKey = "pleng-audio-review-v1";
const statusLabels = {
  match: "ตรงเพลง",
  mismatch: "ผิดเพลง",
  unplayable: "เปิดไม่ได้",
  uncertain: "ยังไม่แน่ใจ",
};

type ReviewStatus = keyof typeof statusLabels;
type Review = { status: ReviewStatus; note: string; reference: string };
type Progress = { selectedId: string; reviews: Record<string, Review> };
type ReviewFilter = "all" | "pending" | ReviewStatus;

const emptyProgress: Progress = { selectedId: "", reviews: {} };
const buttonClass = "min-h-10 rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-amber-500 disabled:opacity-40 dark:border-stone-700 dark:hover:bg-stone-800";
const fieldClass = "min-h-10 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-amber-500 dark:border-stone-700 dark:bg-stone-950";

function formatTime(seconds: number) {
  const wholeSeconds = Math.floor(seconds);
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, "0")}`;
}

function httpUrl(value: unknown) {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    return undefined;
  }
}

function csvCell(value: string) {
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function exportReviews(songs: Song[], reviews: Progress["reviews"]) {
  const rows = [["song_id", "title", "artist", "audio_url", "status", "note", "reference"]];
  for (const song of songs) {
    const review = reviews[song.id];
    if (review) {
      rows.push([song.id, song.title, song.artist, song.audioUrl ?? "", review.status, review.note, review.reference]);
    }
  }
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "audio-reviews.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SongReview({
  song,
  review,
  onSave,
  previous,
  next,
}: {
  song: Song;
  review?: Review;
  onSave: (review: Review) => void;
  previous?: () => void;
  next?: () => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [audioError, setAudioError] = useState(false);
  const [audioDuration, setAudioDuration] = useState<number>();
  const [status, setStatus] = useState<ReviewStatus | "">(review?.status ?? "");
  const [reference, setReference] = useState(review?.reference ?? "");
  const [note, setNote] = useState(review?.note ?? "");
  const source = song.metadata?.youtubeSource;
  const directSource = httpUrl(source);
  const search = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${song.title} ${song.artist}`)}`;
  const hookStart = song.hookStartSec ?? 0;
  const hasHook = Number.isFinite(hookStart) && hookStart >= 0 && (hookStart > 0 || (song.hookEndSec ?? 0) > 0);
  const duration = song.durationSec ?? 0;

  return (
    <section aria-label="ตรวจไฟล์เสียง" className="min-w-0 rounded-2xl border border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-900">
      <div className="border-l-4 border-amber-500 px-4 pt-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 break-words">
            <h3 className="text-xl font-bold sm:text-2xl">{song.title}</h3>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">{song.artist}</p>
          </div>
          {Number.isFinite(duration) && duration > 0 && (
            <span className="text-sm tabular-nums text-stone-500 dark:text-stone-400">{formatTime(duration)}</span>
          )}
        </div>
        <div className="mt-5 space-y-3">
          {song.audioUrl ? (
            <audio
              ref={audio}
              src={song.audioUrl}
              controls
              preload="metadata"
              aria-label={`ไฟล์ในคลังของ ${song.title}`}
              className="w-full"
              onLoadedMetadata={(event) => {
                setAudioDuration(event.currentTarget.duration);
                setAudioError(false);
              }}
              onError={() => {
                setAudioError(true);
                setAudioDuration(undefined);
              }}
            />
          ) : (
            <p className="text-sm text-stone-600 dark:text-stone-400">เพลงนี้ไม่มี URL ไฟล์เสียงในคลัง</p>
          )}
          {audioError && <p role="status" className="text-sm text-rose-700 dark:text-rose-300">เปิดไฟล์เสียงในคลังไม่ได้</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {hasHook && song.audioUrl && (
              <button type="button" disabled={audioDuration === undefined || hookStart >= audioDuration} className={buttonClass} onClick={() => {
                const player = audio.current;
                if (player) player.currentTime = hookStart;
              }}>
                ไปท่อนฮุก {formatTime(hookStart)}
              </button>
            )}
            <a className="min-h-10 content-center text-sm font-semibold text-amber-800 underline underline-offset-4 dark:text-amber-300" href={directSource ?? search} target="_blank" rel="noopener noreferrer">
              {directSource ? "เปิดแหล่งเสียงที่บันทึกไว้" : "ค้นหาเพลงบน YouTube"}
            </a>
          </div>
        </div>
      </div>

      <form className="space-y-4 px-4 py-5 sm:px-6" onSubmit={(event) => {
        event.preventDefault();
        if (status) onSave({ status, note: note.trim(), reference: reference.trim() });
      }}>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">ผลตรวจ</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(Object.entries(statusLabels) as [ReviewStatus, string][]).map(([value, label]) => (
              <label key={value} className="cursor-pointer">
                <input type="radio" name="audio-review-status" checked={value === status} onChange={() => setStatus(value)} className="peer sr-only" />
                <span className="block min-h-10 rounded-lg border border-stone-300 px-2 py-2 text-center text-sm peer-checked:border-amber-600 peer-checked:bg-amber-100 peer-checked:font-semibold peer-checked:text-amber-950 peer-focus-visible:outline-2 peer-focus-visible:outline-amber-500 dark:border-stone-700 dark:peer-checked:border-amber-400 dark:peer-checked:bg-amber-950 dark:peer-checked:text-amber-100">
                  {label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm font-medium">
          โน้ต <span className="font-normal text-stone-500">(กรอกได้)</span>
          <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} className={`mt-1 ${fieldClass}`} />
        </label>
        <label className="block text-sm font-medium">
          ลิงก์เสียงที่ถูกต้อง <span className="font-normal text-stone-500">(กรอกได้)</span>
          <input type="url" value={reference} onChange={(event) => setReference(event.target.value)} className={`mt-1 ${fieldClass}`} />
        </label>
        <div className="flex flex-wrap justify-between gap-2">
          <div className="flex gap-2">
            <button type="button" disabled={!previous} onClick={previous} className={buttonClass}>ก่อนหน้า</button>
            <button type="button" disabled={!next} onClick={next} className={buttonClass}>ถัดไป</button>
          </div>
          <button type="submit" disabled={!status} className="min-h-10 rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-stone-950 hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:opacity-50">
            {next ? "บันทึกและไปเพลงถัดไป" : "บันทึกผลตรวจ"}
          </button>
        </div>
      </form>
    </section>
  );
}

export default function AudioReview({ songs }: { songs: Song[] }) {
  const [progress, setProgress] = useState(emptyProgress);
  const [filter, setFilter] = useState<ReviewFilter>("pending");
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed: Partial<Progress> = JSON.parse(saved);
        if (parsed?.reviews && typeof parsed.reviews === "object" && typeof parsed.selectedId === "string") {
          setProgress({ reviews: parsed.reviews, selectedId: parsed.selectedId });
        }
      }
    } catch {
      setStorageError(true);
    }
    setLoaded(true);
  }, []);

  const needle = query.trim().toLowerCase();
  const queue = songs.filter((song) => {
    const saved = progress.reviews[song.id];
    const matchesFilter = filter === "all" || (filter === "pending" ? !saved : saved?.status === filter);
    return matchesFilter && `${song.title} ${song.artist}`.toLowerCase().includes(needle);
  });
  const reviewedCount = songs.filter((song) => progress.reviews[song.id]).length;
  const selected = queue.find((song) => song.id === progress.selectedId) ?? queue[0];
  const selectedIndex = queue.findIndex((song) => song.id === selected?.id);
  const previous = queue[selectedIndex - 1];
  const next = queue[selectedIndex + 1];

  function persist(updated: Progress) {
    setProgress(updated);
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  if (!loaded) return <p role="status" className="py-4 text-sm">กำลังโหลดผลตรวจ</p>;

  return (
    <div className="space-y-4 text-stone-900 dark:text-stone-100">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold tabular-nums">ตรวจแล้ว {reviewedCount} จาก {songs.length} เพลง</p>
          <progress className="mt-1 block h-2 w-44 accent-amber-500" max={songs.length || 1} value={reviewedCount} aria-label="ความคืบหน้าการตรวจ" />
        </div>
        <button type="button" className={buttonClass} disabled={!reviewedCount} onClick={() => exportReviews(songs, progress.reviews)}>
          ส่งออกผลตรวจ CSV
        </button>
      </div>
      {storageError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">บันทึกผลในเบราว์เซอร์ไม่ได้ ส่งออก CSV ก่อนปิดหน้านี้</p>}
      <p role="status" className="sr-only">{announcement}</p>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
        <div className="space-y-2">
          <input type="search" aria-label="ค้นหาเพลงในรายการตรวจ" placeholder="ค้นหาชื่อเพลงหรือศิลปิน" value={query} onChange={(event) => setQuery(event.target.value)} className={fieldClass} />
          <select aria-label="กรองตามผลการตรวจ" value={filter} onChange={(event) => setFilter(event.target.value as ReviewFilter)} className={fieldClass}>
            <option value="pending">ยังไม่ตรวจ</option>
            <option value="all">ทุกเพลง</option>
            {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <ul aria-label="รายการเพลงสำหรับตรวจ" className="max-h-56 divide-y divide-stone-200 overflow-auto rounded-xl border border-stone-200 dark:divide-stone-800 dark:border-stone-800 lg:max-h-[34rem]">
            {queue.map((song) => {
              const review = progress.reviews[song.id];
              const active = song.id === selected?.id;
              return (
                <li key={song.id}>
                  <button type="button" aria-current={active || undefined} onClick={() => persist({ ...progress, selectedId: song.id })} className={`block w-full border-l-4 px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-500 ${active ? "border-amber-500 bg-amber-50 dark:bg-amber-950/50" : "border-transparent hover:bg-stone-100 dark:hover:bg-stone-800"}`}>
                    <span className="block break-words font-semibold">{song.title}</span>
                    <span className="block break-words text-xs text-stone-600 dark:text-stone-300">{song.artist}</span>
                    {review && <span className="block text-xs text-amber-800 dark:text-amber-300">{statusLabels[review.status]}</span>}
                  </button>
                </li>
              );
            })}
            {queue.length === 0 && <li className="px-3 py-3 text-sm text-stone-500">ไม่มีเพลงในรายการนี้</li>}
          </ul>
        </div>
        {selected && (
          <SongReview
            key={`${selected.id}:${selected.audioUrl}`}
            song={selected}
            review={progress.reviews[selected.id]}
            previous={previous && (() => persist({ ...progress, selectedId: previous.id }))}
            next={next && (() => persist({ ...progress, selectedId: next.id }))}
            onSave={(review) => {
              persist({ selectedId: next?.id ?? selected.id, reviews: { ...progress.reviews, [selected.id]: review } });
              setAnnouncement(`บันทึกผลตรวจเพลง ${selected.title} แล้ว`);
            }}
          />
        )}
      </div>
    </div>
  );
}
