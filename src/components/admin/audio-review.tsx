"use client";

import { useSearchPopup } from "./use-search-popup";

import { useEffect, useRef, useState } from "react";
import type { Song } from "@/types";
import HookTimeInput from "./hook-time-input";

const storageKey = "pleng-audio-review-v1";
const cacheKey = "pleng-audio-review-v2";
const reviewsUrl = "/api/admin/reviews";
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

async function syncReviews(reviews: Progress["reviews"], importOnly: boolean, audioUrl?: string, duration?: number) {
  const response = await fetch(reviewsUrl, Object.keys(reviews).length ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reviews, importOnly, audioUrl, duration }),
  } : { cache: "no-store" });
  if (!response.ok) throw new Error("Review sync failed");
  return (await response.json()).reviews as Progress["reviews"];
}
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

function LyricsText({ text }: { text?: string }) {
  if (!text?.trim()) return <p className="text-sm text-stone-500 dark:text-stone-400">ยังไม่มีข้อมูล</p>;

  return (
    <div className="space-y-5 text-base text-stone-800 dark:text-stone-100 sm:text-lg">
      {text.trim().split(/\r?\n(?:[ \t]*\r?\n)+/).map((verse, index) => (
        <p key={index} className="whitespace-pre-line leading-loose [overflow-wrap:anywhere]">{verse}</p>
      ))}
    </div>
  );
}

interface LibraryActions {
  onReviewSaved: () => void;
  editing: boolean;
  onHookSaved: (song: Song) => void;
  onEdit: (song: Song) => void;
  onDelete: (song: Song) => void;
  onSync: (song: Song) => void;
  hasAudio: Record<string, boolean>;
  busy: boolean;
}

function SongReview({
  openSource,
  actions,
  song,
  review,
  onSave,
  previous,
  next,
}: {
  openSource: (url: string) => void;
  actions: LibraryActions;
  song: Song;
  review?: Review;
  onSave: (review: Review, duration?: number) => void;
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
  const [start, setStart] = useState<number | undefined>(song.hookStartSec);
  const [end, setEnd] = useState<number | undefined>(song.hookEndSec);
  const [savingHook, setSavingHook] = useState(false);
  const [hookMessage, setHookMessage] = useState("");
  const hookStart = start ?? 0;
  const hasHook = Number.isFinite(hookStart) && hookStart >= 0 && (hookStart > 0 || (end ?? 0) > 0);
  const validRange = start != null && end != null && Number.isFinite(start) && Number.isFinite(end)
    && start >= 0 && end > start && (audioDuration === undefined || end <= Math.ceil(audioDuration));

  useEffect(() => {
    setStart(song.hookStartSec);
    setEnd(song.hookEndSec);
    setHookMessage("");
  }, [song.hookStartSec, song.hookEndSec]);

  async function saveHook() {
    if (!validRange || savingHook) return;
    setSavingHook(true);
    try {
      const response = await fetch("/api/admin/songs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: song.id, hookStartSec: start, hookEndSec: end }),
      });
      const data = await response.json();
      if (!response.ok || !data.success || !data.song) throw new Error();
      actions.onHookSaved(data.song);
      setHookMessage("บันทึกเวลาฮุกแล้ว");
    } catch {
      setHookMessage("บันทึกเวลาฮุกไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setSavingHook(false);
    }
  }

  return (
    <section aria-label="ตรวจไฟล์เสียง" className="min-w-0 rounded-2xl border border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-900">
      <div className="border-l-4 border-amber-500 px-4 pt-5 sm:px-6">
        <div className="min-w-0 break-words">
          <h3 className="text-xl font-bold sm:text-2xl">{song.title}</h3>
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">{song.artist}</p>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          {[
            ["อัลบั้ม", song.album],
            ["ปีที่ออก", song.releaseYear],
            ["ยุค", song.era],
            ["แนวเพลง", song.genre?.nameTh],
            ["ชื่ออื่น", song.aliases?.join(" · ")],
            ["ช่วงฮุก", hasHook ? [formatTime(hookStart), end && end > hookStart ? formatTime(end) : null].filter(Boolean).join(" - ") : null],
          ].map(([label, value]) => (
            <div key={label} className="break-words">
              <dt className="text-xs text-stone-500 dark:text-stone-400">{label}</dt>
              <dd>{value || "-"}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className={buttonClass} onClick={() => actions.onEdit(song)}>แก้ไขข้อมูลและเนื้อเพลง</button>
          {actions.hasAudio[song.id] === false && (
            <button className={buttonClass} disabled={actions.busy} onClick={() => actions.onSync(song)}>ดาวน์โหลดไฟล์เสียง</button>
          )}
          <button className={buttonClass + " text-rose-600"} disabled={actions.busy} onClick={() => actions.onDelete(song)}>ลบเพลง</button>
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
          <fieldset disabled={savingHook || actions.busy} className="min-w-0 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              {[{ label: "เริ่มฮุก", value: start, update: setStart }, { label: "จบฮุก", value: end, update: setEnd }].map(({ label, value, update }) => (
                <div key={label} className="min-w-0 space-y-1">
                  <div className="text-sm font-semibold">{label}</div>
                  <HookTimeInput label={label} placeholder="0:00" value={value}
                    className="w-full rounded-lg border border-stone-300 bg-transparent px-2 py-2 tabular-nums dark:border-stone-700"
                    onChange={(seconds) => { update(seconds); setHookMessage(""); }}
                  />
                  <button type="button" className="text-xs text-amber-700 dark:text-amber-300 disabled:opacity-50" disabled={audioDuration === undefined}
                    onClick={() => {
                      if (audio.current) update(Math.floor(audio.current.currentTime));
                      setHookMessage("");
                    }}>
                    ใช้เวลาปัจจุบัน
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className={buttonClass} disabled={!validRange || (start === song.hookStartSec && end === song.hookEndSec)} onClick={saveHook}>
              {savingHook ? "กำลังบันทึก…" : "บันทึกเวลาฮุก"}
            </button>
            {start !== end && !validRange && <p className="text-xs text-rose-500">เวลาจบต้องอยู่หลังเวลาเริ่มและอยู่ในความยาวเพลง</p>}
            <p role="status" className="text-xs">{hookMessage}</p>
          </fieldset>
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
            <button
              type="button"
              className="min-h-10 content-center text-sm font-semibold text-amber-800 underline underline-offset-4 dark:text-amber-300"
              title="เปิดในหน้าต่างแยก"
              onClick={() => openSource(directSource ?? search)}
            >
              {directSource ? "เปิดแหล่งเสียงที่บันทึกไว้" : "ค้นหาเพลงบน YouTube"}
            </button>
          </div>
        </div>
      </div>

      <section aria-label="เนื้อเพลง" className="mx-4 mt-4 divide-y divide-stone-200 rounded-xl bg-stone-50 px-4 dark:divide-stone-700 dark:bg-stone-800 sm:mx-6 sm:px-5">
        {[
          ["ท่อนแรก", song.lyricsIntro],
          ["ท่อนฮุก", song.lyricsChorus],
        ].map(([label, lyrics]) => (
          <div key={label} className="py-4">
            <h4 className="mb-2 border-l-4 border-amber-500 pl-2 text-sm font-bold text-amber-800 dark:text-amber-300">{label}</h4>
            <LyricsText text={lyrics} />
          </div>
        ))}
        {song.lyricsFull?.trim() ? (
          <details>
            <summary className="cursor-pointer py-4 text-sm font-bold text-amber-800 dark:text-amber-300">เนื้อเพลงเต็ม</summary>
            <div className="max-h-[55dvh] overflow-y-auto pb-4 pr-2" tabIndex={0}>
              <LyricsText text={song.lyricsFull} />
            </div>
          </details>
        ) : <p className="py-4 text-sm text-stone-500 dark:text-stone-400">ยังไม่มีเนื้อเพลงเต็ม</p>}
      </section>

      <form className="space-y-4 px-4 py-5 sm:px-6" onSubmit={(event) => {
        event.preventDefault();
        if (status && !actions.editing) onSave({ status, note: note.trim(), reference: reference.trim() }, audioDuration);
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
          <button type="submit" disabled={!status || actions.editing} aria-describedby={actions.editing ? "review-edit-lock" : undefined} className="min-h-10 rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-stone-950 hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:cursor-not-allowed disabled:opacity-50">
            {next ? "บันทึกและไปเพลงถัดไป" : "บันทึกผลตรวจ"}
          </button>
        </div>
        {actions.editing && (
          <p id="review-edit-lock" className="text-sm text-stone-600 dark:text-stone-300">
            บันทึกหรือปิดแผงแก้ไขเพลงก่อนบันทึกผลตรวจ
          </p>
        )}
      </form>
    </section>
  );
}

export default function AudioReview({ songs, editorSlot, ...actions }: { songs: Song[]; editorSlot?: React.ReactNode } & LibraryActions) {
  const openSource = useSearchPopup();

  const [progress, setProgress] = useState(emptyProgress);
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [retry, setRetry] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);
    async function load() {
      let local = emptyProgress;
      let legacy: string | null = null;
      try {
        if (!localStorage.getItem(cacheKey + "-imported")) {
          legacy = localStorage.getItem(storageKey);
        }
        const saved = legacy ?? localStorage.getItem(cacheKey);
        if (saved) local = JSON.parse(saved);
      } catch {
        setStorageError(true);
      }
      const reviews = await syncReviews(legacy ? local.reviews : {}, true);
      if (cancelled) return;
      const updated = { selectedId: local.selectedId, reviews };
      persist(updated);
      if (legacy) {
        try {
          localStorage.setItem(cacheKey + "-imported", "1");
        } catch {
          setStorageError(true);
        }
      }
      setLoaded(true);
    }
    load().catch(() => {
      if (!cancelled) setLoadFailed(true);
    });
    return () => { cancelled = true; };
  }, [retry]);

  const needle = query.trim().toLowerCase();
  const queue = songs.filter((song) => {
    const saved = progress.reviews[song.id];
    const matchesFilter = filter === "all" || (filter === "pending" ? !saved : saved?.status === filter);
    return matchesFilter && [song.title, song.artist, song.album, song.era, song.releaseYear, song.genre?.nameTh, ...(song.aliases ?? [])].join(" ").toLowerCase().includes(needle);
  });
  const reviewedCount = songs.filter((song) => progress.reviews[song.id]).length;
  const readyCount = songs.filter((song) => song.metadata?.playReady === true).length;
  const repairCount = songs.filter((song) => {
    const status = progress.reviews[song.id]?.status;
    return song.metadata?.playReady !== true && (status === "mismatch" || status === "unplayable");
  }).length;
  const selected = queue.find((song) => song.id === progress.selectedId) ?? queue[0];
  const selectedIndex = queue.findIndex((song) => song.id === selected?.id);
  const previous = queue[selectedIndex - 1];
  const next = queue[selectedIndex + 1];

  function persist(updated: Progress) {
    setProgress(updated);
    try {
      localStorage.setItem(cacheKey, JSON.stringify(updated));
    } catch {
      setStorageError(true);
    }
  }

  if (loadFailed) return <p role="alert">โหลดผลตรวจจากเซิร์ฟเวอร์ไม่สำเร็จ <button className={buttonClass} onClick={() => setRetry(retry + 1)}>ลองอีกครั้ง</button></p>;
  if (!loaded) return <p role="status" className="py-4 text-sm">กำลังโหลดผลตรวจ</p>;

  return (
    <div className="space-y-4 text-stone-900 dark:text-stone-100">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold tabular-nums">ตรวจแล้ว {reviewedCount} จาก {songs.length} เพลง</p>
          <p className="text-sm tabular-nums">พร้อมเล่น {readyCount} · รอแก้ไฟล์ {repairCount} · รอตรวจหรือยืนยัน {songs.length - readyCount - repairCount}</p>
          <progress className="mt-1 block h-2 w-44 accent-amber-500" max={songs.length || 1} value={reviewedCount} aria-label="ความคืบหน้าการตรวจ" />
        </div>
        <button type="button" className={buttonClass} disabled={!reviewedCount} onClick={() => exportReviews(songs, progress.reviews)}>
          ส่งออกผลตรวจ CSV
        </button>
      </div>
      {storageError && <p role="alert">เข้าถึงข้อมูลสำรองในเบราว์เซอร์ไม่ได้</p>}
      <p role="status" className="text-sm">{saving ? "กำลังบันทึก…" : announcement}</p>
      <fieldset disabled={saving} className="min-w-0">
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
        {editorSlot}
        {selected && (
          <SongReview
            openSource={openSource}
            key={`${selected.id}:${selected.audioUrl}`}
            actions={actions}
            song={selected}
            review={progress.reviews[selected.id]}
            previous={previous && (() => persist({ ...progress, selectedId: previous.id }))}
            next={next && (() => persist({ ...progress, selectedId: next.id }))}
            onSave={async (review, duration) => {
              setSaving(true);
              setSaveFailed(false);
              setAnnouncement("");
              try {
                const reviews = await syncReviews({ [selected.id]: review }, false, selected.audioUrl, duration);
                actions.onReviewSaved();
                persist({ selectedId: next?.id ?? selected.id, reviews });
              } catch {
                setSaveFailed(true);
                return;
              } finally {
                setSaving(false);
              }
              if (next) {
                window.scrollTo({ top: 0, behavior: "smooth" });
              }
              setAnnouncement(`บันทึกผลตรวจเพลง ${selected.title} บนเซิร์ฟเวอร์แล้ว`);
            }}
          />
        )}
      </div>
      </fieldset>
      {saveFailed && <p role="alert">บันทึกไม่สำเร็จ กรุณากดบันทึกอีกครั้งก่อนเปลี่ยนเพลง</p>}
    </div>
  );
}
