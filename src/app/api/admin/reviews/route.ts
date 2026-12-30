import { mkdir, readFile, readdir, rename, writeFile, link, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase";

const directory = path.join(process.cwd(), ".admin-reviews");
type Review = { status: string; note: string; reference: string };

function valid(id: string, review: Review) {
  return /^[\w-]{1,128}$/.test(id) && !Object.hasOwn(Object.prototype, id)
    && ["match", "mismatch", "unplayable", "uncertain"].includes(review?.status)
    && typeof review.note === "string" && typeof review.reference === "string";
}

async function readReview(id: string) {
  try {
    return JSON.parse(await readFile(path.join(directory, id + ".json"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function save(id: string, review: Review, importOnly: boolean) {
  const temp = path.join(directory, randomUUID() + ".tmp");
  const target = path.join(directory, id + ".json");
  await writeFile(temp, JSON.stringify(review), { flag: "wx" });
  try {
    if (importOnly) await link(temp, target);
    else await rename(temp, target);
  } catch (error) {
    if (!importOnly || (error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body?.reviews || typeof body.reviews !== "object" || Array.isArray(body.reviews)) {
    return Response.json({ error: "Invalid reviews" }, { status: 400 });
  }
  const entries = Object.entries<Review>(body.reviews);
  if (entries.some(([id, review]) => !valid(id, review))) {
    return Response.json({ error: "Invalid review" }, { status: 400 });
  }
  await mkdir(directory, { recursive: true });
  for (const [id, review] of entries) {
    if (!body.importOnly) {
      const db = getServiceSupabase();
      const { data: song, error } = await db.from("songs")
        .select("metadata,audio_url,hook_start_sec,hook_end_sec")
        .eq("id", id).single();
      if (error || !song) return Response.json({ error: "Song unavailable" }, { status: 409 });
      const duration = body.duration;
      const playReady = review.status === "match" && Boolean(song.audio_url)
        && song.audio_url === body.audioUrl && Number.isFinite(duration) && duration > 0
        && song.hook_start_sec != null && song.hook_start_sec >= 0
        && song.hook_end_sec != null && song.hook_end_sec > song.hook_start_sec && song.hook_end_sec <= duration;
      const metadata = { ...(song.metadata as Record<string, string>), playReady };
      const update = db.from("songs")
        .update({ metadata, ...(playReady ? { duration_sec: duration } : {}) })
        .eq("id", id);
      if (song.metadata === null) update.is("metadata", null);
      else update.eq("metadata", JSON.stringify(song.metadata));
      if (song.audio_url === null) update.is("audio_url", null);
      else update.eq("audio_url", song.audio_url);
      const { error: updateError, data } = await update.select("id");
      if (updateError || !data?.length) return Response.json({ error: "Review conflict" }, { status: 409 });
    }
    await save(id, review, body.importOnly === true);
  }
  return GET();
}

export async function GET() {
  await mkdir(directory, { recursive: true });
  const reviews: Record<string, Review> = {};
  for (const file of await readdir(directory)) {
    if (file.endsWith(".json")) {
      const id = file.slice(0, -5);
      reviews[id] = await readReview(id);
    }
  }
  return Response.json({ reviews }, { headers: { "Cache-Control": "no-store" } });
}
