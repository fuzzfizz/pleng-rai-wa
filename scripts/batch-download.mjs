// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Batch Audio Downloader
// Usage: node scripts/batch-download.mjs <input-file> [options]
// ==========================================

import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import {
  getYtDlpPath,
  getFfmpegPath,
  getAudioDurationSec,
} from "../src/lib/audio-downloader.ts";

const execFileAsync = promisify(execFile);

export function printUsage() {
  console.log(`
🎵 เพลงไรวะ (Pleng-Rai-Wa) - Batch Audio Downloader

ดาวน์โหลดเพลงจำนวนมากจากไฟล์รายการ (.md, .csv, .txt) แปลงเป็น MP3 (128kbps, 44.1kHz, stereo)
และตั้งชื่อไฟล์ตามชื่อเพลงให้อัตโนมัติ (ข้ามไฟล์ที่มีอยู่แล้วให้โดยอัตโนมัติ)

Usage:
  node scripts/batch-download.mjs <input-file> [options]

Options:
  -i, --input <file>      ไฟล์รายการเพลง (.md, .csv, .txt)
  -o, --out <dir>         โฟลเดอร์ปลายทาง (ค่าเริ่มต้น: downloads/<ชื่อไฟล์ input>)
  -c, --concurrency <n>   จำนวนเพลงที่โหลดพร้อมกัน 1-8 (ค่าเริ่มต้น: 3)
  --retries <n>           จำนวนครั้งที่ลองใหม่เมื่อโหลดไม่สำเร็จ (ค่าเริ่มต้น: 2)
  --overwrite             โหลดทับไฟล์เดิมที่มีอยู่แล้ว
  --dry-run               แสดงรายชื่อไฟล์และ URL ที่อ่านได้โดยยังไม่ดาวน์โหลดจริง
  -h, --help              แสดงวิธีใช้งาน

Supported Input Formats:
  1. Markdown table (.md)  เช่น | ชื่อเพลง | ศิลปิน | <https://youtu.be/...> |
  2. CSV (.csv)            มีคอลัมน์ title และ reference / url / youtube (และ artist ถ้ามี)
  3. Text (.txt)           บรรทัดละ 1 เพลง: "ชื่อเพลง | URL" หรือ "URL"

Examples:
  node scripts/batch-download.mjs review-links.md
  node scripts/batch-download.mjs review-links.md --out downloads/my-songs --concurrency 4
  node scripts/batch-download.mjs .admin-reviews/replacement-64.csv --dry-run
`);
}

export function parseCliArgs(args = process.argv.slice(2)) {
  const flags = {
    input: undefined,
    out: undefined,
    concurrency: 3,
    retries: 2,
    overwrite: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      flags.help = true;
    } else if (arg === "-i" || arg === "--input") {
      flags.input = args[++i];
    } else if (arg.startsWith("--input=")) {
      flags.input = arg.slice("--input=".length);
    } else if (arg === "-o" || arg === "--out") {
      flags.out = args[++i];
    } else if (arg.startsWith("--out=")) {
      flags.out = arg.slice("--out=".length);
    } else if (arg === "-c" || arg === "--concurrency") {
      flags.concurrency = Number(args[++i]);
    } else if (arg.startsWith("--concurrency=")) {
      flags.concurrency = Number(arg.slice("--concurrency=".length));
    } else if (arg === "--retries") {
      flags.retries = Number(args[++i]);
    } else if (arg.startsWith("--retries=")) {
      flags.retries = Number(arg.slice("--retries=".length));
    } else if (arg === "--overwrite") {
      flags.overwrite = true;
    } else if (arg === "--dry-run") {
      flags.dryRun = true;
    } else if (!arg.startsWith("-") && !flags.input) {
      flags.input = arg;
    } else if (arg.startsWith("-")) {
      console.warn(`⚠️ ไม่รู้จัก option: '${arg}'`);
    }
  }

  flags.concurrency = Number.isFinite(flags.concurrency)
    ? Math.max(1, Math.min(8, Math.floor(flags.concurrency)))
    : 3;
  flags.retries = Number.isFinite(flags.retries)
    ? Math.max(0, Math.min(5, Math.floor(flags.retries)))
    : 2;

  return flags;
}

export function sanitizeFilename(name) {
  return String(name || "")
    .replace(/:/g, ".")
    .replace(/[<>:"/\\|?*]/g, "")
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
}

function extractUrl(cell) {
  if (!cell) return null;
  const angleMatch = cell.match(/<(https?:\/\/[^>]+)>/i);
  if (angleMatch) return angleMatch[1].trim();
  const mdLinkMatch = cell.match(/\[[^\]]*\]\((https?:\/\/[^)]+)\)/i);
  if (mdLinkMatch) return mdLinkMatch[1].trim();
  const bareMatch = cell.match(/https?:\/\/\S+/i);
  if (bareMatch) return bareMatch[0].trim();
  return null;
}

function parseCsvLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseInputFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const ext = path.extname(filePath).toLowerCase();
  const lines = raw.split(/\r?\n/);
  const songs = [];

  if (ext === ".csv") {
    const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
    if (nonEmpty.length === 0) return [];

    const headers = parseCsvLine(nonEmpty[0]).map((h) => h.toLowerCase());
    const titleIdx = headers.findIndex((h) => ["title", "song", "name", "ชื่อเพลง"].includes(h));
    const artistIdx = headers.findIndex((h) => ["artist", "ศิลปิน"].includes(h));
    const urlIdx = headers.findIndex((h) =>
      ["reference", "url", "youtube", "youtube_url", "link"].includes(h)
    );

    const startRow = titleIdx !== -1 || urlIdx !== -1 ? 1 : 0;
    for (let i = startRow; i < nonEmpty.length; i++) {
      const cols = parseCsvLine(nonEmpty[i]);
      const url =
        urlIdx !== -1
          ? extractUrl(cols[urlIdx])
          : cols.map(extractUrl).find(Boolean);
      if (!url) continue;

      const title =
        (titleIdx !== -1 ? cols[titleIdx] : cols[0])?.trim() || `track-${songs.length + 1}`;
      const artist = artistIdx !== -1 ? cols[artistIdx]?.trim() : "";
      songs.push({ title, artist, url });
    }
  } else if (ext === ".md") {
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("|")) continue;
      // Skip separator rows like | --- | --- |
      if (/^\|[\s:-]+\|/.test(trimmed) && !extractUrl(trimmed)) continue;

      const cells = trimmed
        .slice(1, trimmed.endsWith("|") ? -1 : undefined)
        .split("|")
        .map((c) => c.trim());

      const urlCellIdx = cells.findIndex((c) => extractUrl(c) !== null);
      if (urlCellIdx === -1) continue;

      const url = extractUrl(cells[urlCellIdx]);
      const title = cells[0] && urlCellIdx !== 0 ? cells[0] : `track-${songs.length + 1}`;
      const artist = cells.length >= 3 && urlCellIdx >= 2 ? cells[1] : "";
      songs.push({ title, artist, url });
    }
  } else {
    // Plain text (.txt or fallback): "Title | URL", "Title\tURL", or bare "URL"
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;

      const url = extractUrl(trimmed);
      if (!url) continue;

      const parts = trimmed.includes("|")
        ? trimmed.split("|").map((p) => p.trim())
        : trimmed.split("\t").map((p) => p.trim());

      let title = "";
      let artist = "";
      if (parts.length >= 2) {
        const urlPartIdx = parts.findIndex((p) => extractUrl(p) !== null);
        title = parts[0] && urlPartIdx !== 0 ? parts[0] : "";
        artist = parts.length >= 3 && urlPartIdx >= 2 ? parts[1] : "";
      }
      songs.push({
        title: title || `track-${songs.length + 1}`,
        artist,
        url,
      });
    }
  }

  // Assign unique sanitized filenames
  const used = new Map();
  return songs.map((song, idx) => {
    let base = sanitizeFilename(song.title) || `track-${idx + 1}`;
    const lower = base.toLowerCase();

    if (used.has(lower)) {
      if (song.artist) {
        const withArtist = sanitizeFilename(`${base} - ${song.artist}`);
        if (!used.has(withArtist.toLowerCase())) {
          base = withArtist;
        }
      }
      let suffix = 2;
      let candidate = base;
      while (used.has(candidate.toLowerCase())) {
        candidate = `${base} (${suffix++})`;
      }
      base = candidate;
    }

    used.set(base.toLowerCase(), true);
    return {
      index: idx + 1,
      ...song,
      filename: `${base}.mp3`,
    };
  });
}

async function downloadOne(song, { outDir, ytDlpPath, ffmpegPath, retries, overwrite }) {
  const destPath = path.join(outDir, song.filename);

  if (!overwrite && fs.existsSync(destPath)) {
    const stat = fs.statSync(destPath);
    if (stat.size > 100 * 1024) {
      const durationSec = await getAudioDurationSec(destPath);
      return { ...song, status: "skipped", sizeBytes: stat.size, durationSec };
    }
  }

  let lastErr = null;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pleng-batch-"));
    const tempMp3 = path.join(tempDir, "output.mp3");
    try {
      await execFileAsync(
        ytDlpPath,
        [
          "-f", "ba/b",
          "--no-playlist",
          "--no-warnings",
          "--socket-timeout", "30",
          "--retries", "3",
          "-o", path.join(tempDir, "source.%(ext)s"),
          song.url,
        ],
        { maxBuffer: 10 * 1024 * 1024, timeout: 180000 }
      );

      const files = fs.readdirSync(tempDir);
      const rawFile = files.find((f) => f.startsWith("source."));
      if (!rawFile) {
        throw new Error(`No downloaded source file found (files: ${files.join(", ")})`);
      }

      await execFileAsync(
        ffmpegPath,
        [
          "-y",
          "-i", path.join(tempDir, rawFile),
          "-vn",
          "-ar", "44100",
          "-ac", "2",
          "-b:a", "128k",
          "-f", "mp3",
          tempMp3,
        ],
        { maxBuffer: 10 * 1024 * 1024, timeout: 120000 }
      );

      if (!fs.existsSync(tempMp3) || fs.statSync(tempMp3).size < 10 * 1024) {
        throw new Error("Converted MP3 is missing or too small");
      }

      fs.copyFileSync(tempMp3, destPath);
      const stat = fs.statSync(destPath);
      const durationSec = await getAudioDurationSec(destPath);
      return { ...song, status: "ok", sizeBytes: stat.size, durationSec, attempt };
    } catch (err) {
      lastErr = err;
      if (attempt <= retries) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  }

  return {
    ...song,
    status: "failed",
    error: (lastErr?.stderr || lastErr?.message || String(lastErr)).trim().slice(0, 500),
  };
}

export async function main() {
  const flags = parseCliArgs(process.argv.slice(2));

  if (flags.help || !flags.input) {
    printUsage();
    process.exit(flags.help ? 0 : 1);
  }

  const inputPath = path.resolve(process.cwd(), flags.input);
  if (!fs.existsSync(inputPath)) {
    console.error(`❌ ไม่พบไฟล์: ${inputPath}`);
    process.exit(1);
  }

  const songs = parseInputFile(inputPath);
  if (songs.length === 0) {
    console.error(`❌ ไม่พบรายการเพลงที่มีลิงก์ URL ในไฟล์: ${inputPath}`);
    process.exit(1);
  }

  const defaultFolderName = path.basename(inputPath, path.extname(inputPath)) || "batch";
  const outDir = path.resolve(
    process.cwd(),
    flags.out || path.join("downloads", defaultFolderName)
  );

  console.log(`\n🎵 พบ ${songs.length} เพลง จาก: ${inputPath}`);
  console.log(`📁 โฟลเดอร์ปลายทาง: ${outDir}`);
  console.log(`⚡ Concurrency: ${flags.concurrency}, Retries: ${flags.retries}, Overwrite: ${flags.overwrite}\n`);

  if (flags.dryRun) {
    for (const s of songs) {
      console.log(`[${s.index}/${songs.length}] ${s.filename} <- ${s.url}`);
    }
    console.log(`\n✅ Dry-run เสร็จสิ้น (${songs.length} รายการ, ยังไม่ได้ดาวน์โหลดจริง)`);
    return;
  }

  const ytDlpPath = await getYtDlpPath();
  const ffmpegPath = getFfmpegPath();
  fs.mkdirSync(outDir, { recursive: true });

  const results = new Array(songs.length);
  let nextIdx = 0;
  let completed = 0;

  async function worker() {
    while (true) {
      const i = nextIdx++;
      if (i >= songs.length) return;
      const song = songs[i];
      const res = await downloadOne(song, {
        outDir,
        ytDlpPath,
        ffmpegPath,
        retries: flags.retries,
        overwrite: flags.overwrite,
      });
      results[i] = res;
      completed++;
      if (res.status === "failed") {
        console.log(`[${completed}/${songs.length}] ❌ FAIL    ${song.filename} :: ${res.error}`);
      } else {
        const mb = (res.sizeBytes / 1024 / 1024).toFixed(2);
        const tag = res.status === "skipped" ? "⏭️ SKIP   " : "✅ OK     ";
        console.log(`[${completed}/${songs.length}] ${tag} ${song.filename} (${res.durationSec}s, ${mb} MB)`);
      }
    }
  }

  await Promise.all(Array.from({ length: flags.concurrency }, () => worker()));

  const okCount = results.filter((r) => r.status === "ok").length;
  const skippedCount = results.filter((r) => r.status === "skipped").length;
  const failed = results.filter((r) => r.status === "failed");

  const manifestPath = path.join(outDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        inputFile: inputPath,
        outputDir: outDir,
        createdAt: new Date().toISOString(),
        total: songs.length,
        downloaded: okCount,
        skipped: skippedCount,
        failed: failed.length,
        results,
      },
      null,
      2
    ),
    "utf8"
  );

  console.log(`\n📊 สรุปผล: สำเร็จ ${okCount}, ข้ามไฟล์เดิม ${skippedCount}, ล้มเหลว ${failed.length} (รวม ${songs.length} เพลง)`);
  console.log(`📝 บันทึกผลลัพธ์ไว้ที่: ${manifestPath}`);

  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain) {
  main().catch((err) => {
    console.error("❌ เกิดข้อผิดพลาด:", err);
    process.exit(1);
  });
}
