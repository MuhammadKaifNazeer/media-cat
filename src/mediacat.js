#!/usr/bin/env node
"use strict";

/**
 * media cat — download video or audio from (almost) any link.
 *
 *   mediacat "<url>"
 *   mediacat video mp4 1080p "<url>"
 *   mediacat audio mp3 320k "<url>"
 *
 * Powered by yt-dlp and ffmpeg. MIT licensed.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const readline = require("node:readline");
const { spawn, spawnSync } = require("node:child_process");
const { URL } = require("node:url");

const VERSION = "2.2.0";
const APP = "media cat";
const IS_WINDOWS = process.platform === "win32";
const PROGRESS_PREFIX = "__MC_PROGRESS__";
const FILE_PREFIX = "__MC_FILE__";
const NAME_PREFIX = "__MC_NAME__";

/* ------------------------------------------------------------------ colors -- */

let useColor = false;

function paint(code, text) {
  return useColor ? `\x1b[${code}m${text}\x1b[0m` : text;
}

const amber = (text) => paint("38;2;255;178;71", text);
const green = (text) => paint("38;2;122;227;160", text);
const red = (text) => paint("38;2;255;110;110", text);
const blue = (text) => paint("38;2;130;170;255", text);
const dim = (text) => paint("2", text);
const bold = (text) => paint("1", text);

function clearLine() {
  if (process.stdout.isTTY) {
    process.stdout.write("\r\x1b[2K");
  }
}

/* ------------------------------------------------------------------ errors -- */

class MediaCatError extends Error {
  constructor(message, hint = null, exitCode = 3) {
    super(message);
    this.name = "MediaCatError";
    this.hint = hint;
    this.exitCode = exitCode;
  }
}

class UsageError extends MediaCatError {
  constructor(message) {
    super(message, null, 2);
    this.name = "UsageError";
  }
}

class CancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "CancelledError";
    this.exitCode = 130;
  }
}

/* ----------------------------------------------------------------- helpers -- */

function humanSize(num) {
  const value = Number(num);
  if (!value) return "—";
  let n = value;
  for (const unit of ["B", "KB", "MB", "GB", "TB"]) {
    if (n < 1024 || unit === "TB") {
      return unit === "B" ? `${Math.trunc(n)} B` : `${n.toFixed(1)} ${unit}`;
    }
    n /= 1024;
  }
  return "—";
}

function humanDuration(seconds) {
  if (seconds === null || seconds === undefined) return "—";
  let total = Math.round(Number(seconds));
  if (!Number.isFinite(total) || total < 0) return "—";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h)
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function humanEta(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0 || value > 359999) return "--:--";
  return humanDuration(Math.trunc(value));
}

function formatEta(text) {
  if (!text || !/\d/.test(String(text))) return "--:--";
  const parts = String(text).trim().split(":");
  if (!parts.every((part) => /^\d+$/.test(part))) return "--:--";
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + Number(part);
  return humanEta(seconds);
}

function expandHome(value) {
  if (!value) return value;
  if (value === "~") return os.homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function prettyPath(value) {
  const home = os.homedir();
  const text = String(value);
  if (text === home) return "~";
  if (text.startsWith(home + path.sep)) return "~" + text.slice(home.length);
  return text;
}

function defaultOutdir() {
  return path.resolve(
    expandHome(
      process.env.MEDIACAT_DIR || path.join(os.homedir(), "Downloads"),
    ),
  );
}

function resolveOutdir(value, fallback = defaultOutdir()) {
  const text = String(value ?? "").trim();
  return path.resolve(expandHome(text || fallback));
}

function cacheDir() {
  const override = process.env.MEDIACAT_HOME;
  if (override) return path.resolve(expandHome(override));
  if (IS_WINDOWS) {
    const base =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "mediacat");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Caches", "mediacat");
  }
  const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.join(base, "mediacat");
}

function which(command) {
  const pathValue = process.env.PATH || "";
  const extensions = IS_WINDOWS
    ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";")
    : [""];
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      const candidate = path.join(dir, command + extension);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch (_) {
        /* keep looking */
      }
    }
  }
  return null;
}

function readVersion(command, args = ["--version"]) {
  try {
    const out = spawnSync(command, args, {
      encoding: "utf8",
      timeout: 20000,
      windowsHide: true,
    });
    const text = `${out.stdout || ""}\n${out.stderr || ""}`.trim();
    return text.split("\n")[0].trim() || "unknown";
  } catch (_) {
    return "unknown";
  }
}

/* ----------------------------------------------------------------- spinner -- */

class Spinner {
  constructor(message) {
    this.message = message;
    this.timer = null;
    this.active = Boolean(process.stdout.isTTY);
    this.frame = 0;
  }

  start() {
    if (!this.active || this.timer) return this;
    process.stdout.write("\x1b[?25l");
    this.timer = setInterval(() => {
      const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
      const char = frames[this.frame % frames.length];
      process.stdout.write(`\r\x1b[2K  ${amber(char)} ${this.message}`);
      this.frame += 1;
    }, 80);
    return this;
  }

  update(message) {
    this.message = message;
  }

  stop() {
    if (!this.active) return;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    process.stdout.write("\r\x1b[2K\x1b[?25h");
  }
}

/* ------------------------------------------------------------- yt-dlp / ffmpeg -- */

function ytdlpAsset() {
  const arch = process.arch;
  if (process.platform === "linux") {
    if (arch === "x64") return "yt-dlp_linux";
    if (arch === "arm64") return "yt-dlp_linux_aarch64";
  }
  if (process.platform === "darwin") return "yt-dlp_macos";
  if (IS_WINDOWS) {
    if (arch === "x64") return "yt-dlp.exe";
    if (arch === "arm64") return "yt-dlp_arm64.exe";
    if (arch === "ia32") return "yt-dlp_x86.exe";
  }
  return null;
}

function ytdlpCachePath() {
  return path.join(cacheDir(), `yt-dlp${IS_WINDOWS ? ".exe" : ""}`);
}

function findYtdlp() {
  const override = process.env.MEDIACAT_YTDLP;
  if (override) {
    const resolved = path.resolve(expandHome(override));
    if (fs.existsSync(resolved)) return resolved;
  }
  const cached = ytdlpCachePath();
  if (fs.existsSync(cached)) return cached;
  return which("yt-dlp");
}

let ffmpegStaticPath = null;
try {
  ffmpegStaticPath = require("ffmpeg-static");
} catch (_) {
  ffmpegStaticPath = null;
}

function findFfmpeg() {
  const candidates = [
    process.env.MEDIACAT_FFMPEG,
    ffmpegStaticPath,
    which("ffmpeg"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(expandHome(candidate)))
      return path.resolve(expandHome(candidate));
  }
  return null;
}

function downloadFile(url, destination, onProgress) {
  return new Promise((resolve, reject) => {
    const temporary = `${destination}.part`;

    const request = (target, redirects = 0) => {
      const client = target.startsWith("https:") ? https : http;
      const req = client.get(
        target,
        { headers: { "User-Agent": `mediacat/${VERSION}` } },
        (response) => {
          const status = response.statusCode || 0;
          if (
            [301, 302, 303, 307, 308].includes(status) &&
            response.headers.location
          ) {
            response.resume();
            if (redirects >= 6) {
              reject(new Error("Too many redirects"));
              return;
            }
            request(
              new URL(response.headers.location, target).toString(),
              redirects + 1,
            );
            return;
          }
          if (status !== 200) {
            response.resume();
            reject(new Error(`Download failed (HTTP ${status})`));
            return;
          }

          fs.mkdirSync(path.dirname(destination), { recursive: true });
          const total = Number(response.headers["content-length"] || 0);
          let received = 0;
          const output = fs.createWriteStream(temporary);

          response.on("data", (chunk) => {
            received += chunk.length;
            if (onProgress) onProgress(received, total);
          });
          response.pipe(output);

          output.on("finish", () => {
            output.close(() => {
              try {
                fs.renameSync(temporary, destination);
                if (!IS_WINDOWS) fs.chmodSync(destination, 0o755);
                resolve(destination);
              } catch (error) {
                reject(error);
              }
            });
          });
          output.on("error", reject);
        },
      );
      req.on("error", reject);
      req.setTimeout(120000, () =>
        req.destroy(new Error("Download timed out")),
      );
    };

    request(url);
  });
}

async function downloadYtdlp({ force = false } = {}) {
  const destination = ytdlpCachePath();
  if (!force && fs.existsSync(destination)) return destination;

  const asset = ytdlpAsset();
  if (!asset) {
    throw new MediaCatError(
      `No yt-dlp build is available for ${process.platform}/${process.arch}.`,
      "Install yt-dlp yourself and set MEDIACAT_YTDLP to its path.",
      1,
    );
  }

  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
  const spinner = new Spinner("Preparing media cat (downloading yt-dlp once)…");
  spinner.start();
  try {
    await downloadFile(url, destination, (received, total) => {
      if (!spinner.active) return;
      if (total) {
        const percent = Math.floor((received / total) * 100);
        spinner.update(`Preparing media cat · yt-dlp ${percent}%`);
      } else {
        spinner.update(`Preparing media cat · ${humanSize(received)}`);
      }
    });
  } catch (error) {
    spinner.stop();
    throw new MediaCatError(
      `Could not download yt-dlp: ${error.message}`,
      "Check your connection and run mediacat again. You can also set MEDIACAT_YTDLP to an existing binary.",
      1,
    );
  }
  spinner.stop();
  return destination;
}

async function requireYtdlp() {
  const found = findYtdlp();
  if (found) return found;
  return downloadYtdlp();
}

function runCapture(command, args, timeout = 90000) {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(command, args, { windowsHide: true });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(
        new MediaCatError("The site took too long to respond. Try again."),
      );
    }, timeout);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new MediaCatError(`Could not run yt-dlp: ${error.message}`));
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: code ?? 0, stdout, stderr });
    });
  });
}

/* ------------------------------------------------------------ token parsing -- */

const AUDIO_FORMATS = ["mp3", "m4a", "opus", "ogg", "wav", "flac", "aac"];
const VIDEO_FORMATS = ["mp4", "webm", "mkv"];
const LOSSLESS_FORMATS = new Set(["wav", "flac"]);
const FORMAT_ALIASES = {
  mpeg4: "mp4",
  matroska: "mkv",
  m4v: "mp4",
  oga: "ogg",
};

const TYPE_WORDS = {
  video: "video",
  vid: "video",
  v: "video",
  audio: "audio",
  aud: "audio",
  a: "audio",
  music: "audio",
  song: "audio",
  sound: "audio",
};

const TYPE_LABELS = {
  video: ["Video", "picture + sound"],
  audio: ["Audio", "sound only"],
};

const FORMAT_LABELS = {
  mp4: ["MP4", "plays everywhere (recommended)"],
  webm: ["WEBM", "smaller files, open format"],
  mkv: ["MKV", "keeps the original quality"],
  mp3: ["MP3", "plays everywhere (recommended)"],
  m4a: ["M4A", "AAC · best for Apple devices"],
  opus: ["OPUS", "smallest · excellent quality"],
  wav: ["WAV", "uncompressed · large files"],
  flac: ["FLAC", "lossless · large files"],
  aac: ["AAC", "efficient · good quality"],
  ogg: ["OGG", "open format · good quality"],
};

function resolutionLabel(height) {
  const value = Number(height);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (value === 4320) return "4320p (8K)";
  if (value === 2160) return "2160p (4K)";
  if (value === 1440) return "1440p (2K)";
  return `${value}p`;
}

const URL_RE = /^https?:\/\//i;
const BARE_URL_RE =
  /^(?:www\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i;

function normalizeUrl(token) {
  const text = String(token).trim();
  if (URL_RE.test(text)) return text;
  if (BARE_URL_RE.test(text)) return `https://${text}`;
  return null;
}

function splitUrlList(token) {
  const text = String(token).trim();
  if (!text.includes(",")) return [];

  const parts = text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return [];

  const urls = parts.map(normalizeUrl);
  return urls.every(Boolean) ? urls : [];
}

function looksLikeUrlFragment(token) {
  const text = String(token);
  return (
    /^&/.test(text) ||
    /^\?/.test(text) ||
    /^(?:list|index|t|si|start|feature|pp|ab_channel|v)=/i.test(text)
  );
}

function parseFormat(token) {
  let text = String(token).toLowerCase().trim();
  if (text.startsWith(".")) text = text.slice(1);
  text = FORMAT_ALIASES[text] || text;
  return AUDIO_FORMATS.includes(text) || VIDEO_FORMATS.includes(text)
    ? text
    : null;
}

function parseQuality(token) {
  const text = String(token).toLowerCase().trim();
  const named = {
    "8k": "4320",
    "4k": "2160",
    uhd: "2160",
    "2k": "1440",
    qhd: "1440",
    fhd: "1080",
    fullhd: "1080",
    hd: "720",
    sd: "480",
    best: "best",
    max: "best",
    highest: "best",
    source: "best",
  };
  if (named[text]) return named[text];
  const match = /^(\d{3,4})p?$/.exec(text);
  if (match) {
    const height = Number(match[1]);
    if (height >= 144 && height <= 4320) return String(height);
  }
  return null;
}

function parseBitrate(token) {
  const match = /^(\d{2,3})\s*k(?:bps)?$/.exec(
    String(token).toLowerCase().trim(),
  );
  if (match) {
    const value = Number(match[1]);
    if (value >= 32 && value <= 512) return String(value);
  }
  return null;
}

function parseTokens(tokens) {
  const parsed = {
    urls: [],
    type: null,
    format: null,
    quality: null,
    bitrate: null,
    outdir: null,
  };

  const setOnce = (key, value, original) => {
    if (parsed[key] !== null && parsed[key] !== value) {
      throw new UsageError(
        `Conflicting ${key} values: '${parsed[key]}' and '${original}'.`,
      );
    }
    parsed[key] = value;
  };

  for (const raw of tokens) {
    const token = String(raw).trim();
    if (!token) continue;

    const urls = splitUrlList(token);
    if (urls.length) {
      parsed.urls.push(...urls);
      continue;
    }

    const url = normalizeUrl(token);
    if (url) {
      parsed.urls.push(url);
      continue;
    }
    const lowered = token.toLowerCase();
    if (TYPE_WORDS[lowered]) {
      setOnce("type", TYPE_WORDS[lowered], token);
      continue;
    }
    const format = parseFormat(token);
    if (format) {
      setOnce("format", format, token);
      continue;
    }
    const quality = parseQuality(token);
    if (quality) {
      setOnce("quality", quality, token);
      continue;
    }
    const bitrate = parseBitrate(token);
    if (bitrate) {
      setOnce("bitrate", bitrate, token);
      continue;
    }
    if (looksLikeUrlFragment(token)) {
      throw new UsageError(
        `'${token}' looks like part of a URL that the shell split apart.\n` +
          'Wrap the whole link in quotes, e.g. mediacat "https://www.youtube.com/watch?v=…&list=…&index=3"',
      );
    }
    throw new UsageError(
      `Don't know what to do with '${token}'.\n` +
        "Use a link, or: video/audio, a format (mp4, mp3…), and a quality (1080p, 320k…).",
    );
  }
  return parsed;
}

function inferType(parsed) {
  if (parsed.type) return parsed.type;
  if (parsed.format)
    return AUDIO_FORMATS.includes(parsed.format) ? "audio" : "video";
  if (parsed.quality) return "video";
  if (parsed.bitrate) return "audio";
  return null;
}

function validate(parsed) {
  const mediaType = inferType(parsed);
  const format = parsed.format;
  if (mediaType && format) {
    if (mediaType === "audio" && VIDEO_FORMATS.includes(format)) {
      throw new UsageError(
        `${format.toUpperCase()} is a video format — use --type video or pick an audio format.`,
      );
    }
    if (mediaType === "video" && AUDIO_FORMATS.includes(format)) {
      throw new UsageError(
        `${format.toUpperCase()} is an audio format — use --type audio or pick a video format.`,
      );
    }
  }
  if (mediaType === "audio" && parsed.quality) {
    throw new UsageError(
      "Quality (1080p, …) only applies to video. Use a bitrate like 320k for audio.",
    );
  }
  if (mediaType === "video" && parsed.bitrate) {
    throw new UsageError(
      "Bitrate (320k, …) only applies to audio. Use a quality like 1080p for video.",
    );
  }
}

/* --------------------------------------------------------------- media math -- */

function formatBytes(format) {
  const value = Number(format.filesize || format.filesize_approx || 0);
  return Number.isFinite(value) ? Math.trunc(value) : 0;
}

function playlistEntries(info) {
  if (!info || info._type !== "playlist" || !Array.isArray(info.entries))
    return [];
  return info.entries.filter(Boolean);
}

function allFormats(info) {
  const entries = playlistEntries(info);
  if (!entries.length) return info.formats || [];
  const formats = [];
  for (const entry of entries) formats.push(...(entry.formats || []));
  return formats;
}

function bestHeight(info) {
  let best = 0;
  for (const height of heightSizes(info).keys()) {
    if (height > best) best = height;
  }
  return best || null;
}

function heightSizes(info) {
  const formats = allFormats(info);
  let audioM4a = 0;
  let audioAny = 0;
  const videoOnly = new Map();
  const progressive = new Map();

  for (const format of formats) {
    if (
      format.ext === "mhtml" ||
      String(format.format_id || "").startsWith("sb")
    )
      continue;
    const vcodec = format.vcodec || "none";
    const acodec = format.acodec || "none";
    const size = formatBytes(format);

    if (vcodec === "none") {
      if (acodec !== "none") {
        audioAny = Math.max(audioAny, size);
        if (format.ext === "m4a") audioM4a = Math.max(audioM4a, size);
      }
      continue;
    }

    const height = Number(format.height || 0);
    if (!height || !Number.isFinite(height)) continue;
    const width = Number(format.width || 0) || 0;
    const bucket = acodec === "none" ? videoOnly : progressive;
    const current = bucket.get(height);
    if (!current || size > current.size) {
      bucket.set(height, { size, width });
    } else if (width && !current.width) {
      current.width = width;
    }
  }

  const audioBest = audioM4a || audioAny;
  const heights = new Map();
  const allHeights = new Set([...videoOnly.keys(), ...progressive.keys()]);
  for (const height of allHeights) {
    const video = videoOnly.get(height);
    const both = progressive.get(height);
    let size = 0;
    let width = 0;
    if (video && video.size) {
      size = video.size + audioBest;
      width = video.width || (both ? both.width : 0);
    } else if (both) {
      size = both.size;
      width = both.width;
    } else {
      size = 0;
      width = video?.width || both?.width || 0;
    }
    heights.set(height, { size, width });
  }
  return heights;
}

function estimateSize(info, mediaType, quality = "best", bitrate = "320") {
  const entries = playlistEntries(info);
  if (entries.length) {
    let total = 0;
    for (const entry of entries) {
      total += estimateSize(entry, mediaType, quality, bitrate);
    }
    return total;
  }

  if (mediaType === "audio") {
    let rate = 0;
    if (!["", "0", "None", "null", "undefined"].includes(String(bitrate))) {
      const parsed = Number(bitrate);
      rate = Number.isFinite(parsed) ? parsed : 320;
    }
    const duration = Number(info.duration || 0) || 0;
    if (rate && duration) return Math.trunc((duration * rate * 1000) / 8);
    let best = 0;
    for (const format of allFormats(info)) {
      if (
        (format.vcodec || "none") === "none" &&
        (format.acodec || "none") !== "none"
      ) {
        best = Math.max(best, formatBytes(format));
      }
    }
    return best;
  }

  const heights = heightSizes(info);
  if (quality && quality !== "best") {
    const height = Number(quality);
    const meta = heights.get(height);
    if (meta) return meta.size || 0;
  }
  let best = 0;
  for (const meta of heights.values()) best = Math.max(best, meta.size || 0);
  return best;
}

function sizeHint(size) {
  return size ? ` · ~${humanSize(size)}` : "";
}

function optionSize(size) {
  return size ? `~${humanSize(size)}` : "size unknown";
}

function qualityOptions(info) {
  const sizes = heightSizes(info);
  const entries = playlistEntries(info);
  const heights = [...sizes.keys()].sort((a, b) => b - a);
  const sizeFor = (height) =>
    entries.length
      ? estimateSize(info, "video", String(height))
      : sizes.get(height).size || 0;
  const bestSize = entries.length
    ? estimateSize(info, "video", "best")
    : Math.max(0, ...[...sizes.values()].map((meta) => meta.size || 0));
  const options = [
    [
      "Best available",
      bestSize
        ? `highest quality · ${optionSize(bestSize)}`
        : "highest quality the site offers",
    ],
  ];
  for (const height of heights) {
    options.push([resolutionLabel(height), optionSize(sizeFor(height))]);
  }
  return { options, sizes, heights };
}

/* --------------------------------------------------------------- formatting -- */

function showInfo(info, index = null, total = null) {
  const title = info.title || "Untitled";
  if (info._type === "playlist") {
    const count = (info.entries || []).length;
    const prefix = index && total ? `[${index}/${total}] ` : "";
    process.stdout.write("\n");
    process.stdout.write(`  ${prefix}${bold(title)}\n`);
    process.stdout.write(`  ${dim("Playlist")} · ${count} videos\n`);
    return;
  }
  const uploader =
    info.uploader || info.channel || info.uploader_id || "Unknown";
  const duration = humanDuration(info.duration);
  process.stdout.write("\n");
  process.stdout.write(`  ${bold(title)}\n`);
  let meta = `${uploader} · ${duration}`;
  if (info.is_live) meta += " · live";
  process.stdout.write(`  ${dim(meta)}\n`);
}

function formatTable(info) {
  let formats = info.formats || [];
  process.stdout.write("\n");
  process.stdout.write(`  ${bold(info.title || "Untitled")}\n\n`);
  process.stdout.write(
    dim(
      `  ${"ID".padEnd(8)} ${"EXT".padEnd(6)} ${"RES".padEnd(12)} ${"FPS".padEnd(5)} ${"VCODEC".padEnd(16)} ${"ACODEC".padEnd(12)} SIZE`,
    ) + "\n",
  );
  if (!formats.length) formats = [info];
  for (const format of formats) {
    if (
      format.ext === "mhtml" ||
      String(format.format_id || "").startsWith("sb")
    )
      continue;
    const vcodec = format.vcodec || "none";
    const acodec = format.acodec || "none";
    const width = format.width;
    const height = format.height;
    const res = width && height ? `${width}x${height}` : "audio";
    const size = format.filesize || format.filesize_approx;
    process.stdout.write(
      `  ${String(format.format_id ?? "?").padEnd(8)} ` +
        `${String(format.ext ?? "?").padEnd(6)} ` +
        `${res.padEnd(12)} ` +
        `${String(format.fps || "").padEnd(5)} ` +
        `${vcodec.slice(0, 15).padEnd(16)} ` +
        `${acodec.slice(0, 11).padEnd(12)} ` +
        `${humanSize(size)}\n`,
    );
  }
  process.stdout.write("\n");
  process.stdout.write(
    `  ${dim("Tip")} use -f to choose a container, or just let media cat choose.\n\n`,
  );
}

/* ---------------------------------------------------------------- probing -- */

function friendlyError(stderr) {
  const lines = String(stderr || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let message = lines.length
    ? lines[lines.length - 1]
    : "yt-dlp failed for an unknown reason.";
  message = message.replace(/^ERROR:\s*/i, "");
  message = message.replace(/^\[[^\]]+\]\s*[^:]{0,90}:\s*/, "");
  const hints = [];
  const low = message.toLowerCase();
  if (
    low.includes("sign in") ||
    low.includes("bot") ||
    low.includes("cookies")
  ) {
    hints.push(
      "YouTube is asking for verification. Try again later, pass --cookies cookies.txt, or update yt-dlp.",
    );
  } else if (low.includes("unsupported url")) {
    hints.push(
      "That link isn't supported. Check the URL, or try updating yt-dlp.",
    );
  } else if (low.includes("private")) {
    hints.push(
      "This media is private. You may need to pass --cookies from a logged-in browser.",
    );
  } else if (low.includes("404") || low.includes("not found")) {
    hints.push("That page couldn't be found. Double-check the link.");
  } else if (low.includes("403") || low.includes("forbidden")) {
    hints.push(
      "The site refused the request. Try again, use --cookies, or update yt-dlp.",
    );
  } else if (low.includes("unavailable")) {
    hints.push(
      "This media is unavailable — it may have been removed or region-locked.",
    );
  } else if (low.includes("unable to download") || low.includes("timed out")) {
    hints.push("Check your connection and try again.");
  }
  return hints.length ? `${message}\n${hints.join("\n")}` : message;
}

function parseProbeResult(stdout) {
  const lines = String(stdout).split(/\r?\n/);
  const names = new Map();
  const ordered = [];
  const json = [];

  for (const line of lines) {
    if (line.startsWith(NAME_PREFIX)) {
      const rest = line.slice(NAME_PREFIX.length);
      const tab = rest.indexOf("\t");
      const id = tab === -1 ? "" : rest.slice(0, tab);
      const name = tab === -1 ? rest : rest.slice(tab + 1);
      if (name) {
        names.set(id, name);
        ordered.push(name);
      }
      continue;
    }
    json.push(line);
  }

  let info;
  try {
    info = JSON.parse(json.join("\n"));
  } catch (_) {
    throw new MediaCatError(
      "The site returned something media cat couldn't read. Try updating yt-dlp.",
    );
  }

  if (info && info._type === "playlist" && Array.isArray(info.entries)) {
    info.entries.forEach((entry, index) => {
      if (!entry) return;
      const name = names.get(String(entry.id)) || ordered[index];
      if (name) entry._filename = name;
    });
  } else if (info) {
    const name = (info.id && names.get(String(info.id))) || ordered[0];
    if (name) info._filename = name;
  }

  return info;
}

async function probe(
  url,
  { playlist = false, cookies = null, timeout = 90000 } = {},
) {
  const ytdlp = await requireYtdlp();
  const args = [
    "--dump-single-json",
    "--no-warnings",
    "--no-colors",
    "--socket-timeout",
    "20",
    "--retries",
    "3",
    "--print",
    `${NAME_PREFIX}%(id)s\t%(filename)s`,
  ];
  if (playlist) args.push("--yes-playlist");
  else args.push("--no-playlist");
  if (cookies) args.push("--cookies", expandHome(cookies));
  args.push(url);

  let result;
  try {
    result = await runCapture(ytdlp, args, timeout);
  } catch (error) {
    if (error instanceof MediaCatError) throw error;
    throw new MediaCatError(`Could not run yt-dlp: ${error.message}`);
  }
  if (result.code !== 0) {
    throw new MediaCatError(friendlyError(result.stderr));
  }
  return parseProbeResult(result.stdout);
}

/* ---------------------------------------------------------------- download -- */

function stripMediaExtension(name) {
  const extension = path.extname(name).slice(1).toLowerCase();
  if ([...AUDIO_FORMATS, ...VIDEO_FORMATS].includes(extension)) {
    return name.slice(0, -path.extname(name).length);
  }
  return name;
}

function buildOutputTemplate(name, literal = false) {
  if (!name) return "%(title).150B [%(id)s].%(ext)s";
  if (!literal && name.includes("%(")) return name;
  const base = stripMediaExtension(name);
  return `${literal ? base.replace(/%/g, "%%") : base}.%(ext)s`;
}

function outputBase(info, name) {
  if (name) {
    if (name.includes("%(")) return null;
    return stripMediaExtension(name);
  }
  if (!info) return null;
  if (info._filename) {
    return path.basename(info._filename, path.extname(info._filename));
  }
  if (!info.title && !info.id) return null;
  const title = String(info.title || "download")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .trim();
  const id = info.id ? ` [${info.id}]` : "";
  return `${title.slice(0, 150)}${id}`;
}

function nextAvailablePath(
  outdir,
  base,
  ext,
  isTaken = (file) => fs.existsSync(file),
) {
  let index = 1;
  while (true) {
    const candidate = path.join(outdir, `${base} (${index}).${ext}`);
    if (!isTaken(candidate)) return candidate;
    index += 1;
  }
}

async function planTarget(outdir, base, ext, options = {}) {
  const exists = options.exists || ((file) => fs.existsSync(file));
  const reserved = options.reserved || null;
  const confirm = options.confirm || null;
  const taken = (file) =>
    exists(file) || Boolean(reserved && reserved.has(file));
  const original = path.join(outdir, `${base}.${ext}`);

  if (!taken(original))
    return { path: original, base, renamed: false, skip: false };

  const next = nextAvailablePath(outdir, base, ext, taken);
  if (confirm && exists(original) && !(reserved && reserved.has(original))) {
    const again = await confirm(original, next);
    if (!again) return { path: original, base, renamed: false, skip: true };
  }
  return {
    path: next,
    base: path.basename(next, `.${ext}`),
    renamed: true,
    skip: false,
  };
}

async function confirmReplace(file, next) {
  const choice = await choose(
    "That file already exists",
    [
      ["Download again", `save as ${path.basename(next)}`],
      ["Skip", `keep ${path.basename(file)}`],
    ],
    0,
  );
  return choice === 0;
}

function downloadArgs(
  ytdlp,
  ffmpeg,
  url,
  mediaType,
  format,
  quality,
  bitrate,
  outdir,
  opts = {},
) {
  const args = [
    "--quiet",
    "--progress",
    "--newline",
    "--no-colors",
    "--no-warnings",
    "--no-simulate",
    "--no-overwrites",
    "--progress-template",
    `download:${PROGRESS_PREFIX}%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress._total_bytes_str)s|%(progress.downloaded_bytes)s`,
    "--print",
    `after_move:${FILE_PREFIX}%(filepath)s`,
    "--paths",
    `home:${outdir}`,
    "--output",
    buildOutputTemplate(opts.name, opts.literalName),
    "--trim-filenames",
    "150",
    "--socket-timeout",
    "20",
    "--retries",
    "5",
    "--fragment-retries",
    "5",
    "--concurrent-fragments",
    "4",
  ];

  if (ffmpeg) args.push("--ffmpeg-location", path.dirname(ffmpeg));
  if (opts.cookies) args.push("--cookies", expandHome(opts.cookies));
  if (opts.metadata) args.push("--embed-metadata");
  if (opts.playlist) args.push("--yes-playlist");
  else args.push("--no-playlist");

  if (mediaType === "video") {
    const cap = !quality || quality === "best" ? "" : `[height<=${quality}]`;
    let selector;
    if (format === "mp4") {
      selector = `bv*${cap}[ext=mp4]+ba[ext=m4a]/bv*${cap}+ba/b${cap}/b`;
    } else if (format === "webm") {
      selector = `bv*${cap}[ext=webm]+ba[ext=webm]/bv*${cap}+ba/b${cap}/b`;
    } else {
      selector = `bv*${cap}+ba/b${cap}/b`;
    }
    args.push("--format", selector, "--merge-output-format", format);
  } else {
    args.push("--format", "ba/b", "--extract-audio", "--audio-format", format);
    if (LOSSLESS_FORMATS.has(format)) args.push("--audio-quality", "0");
    else args.push("--audio-quality", `${bitrate}K`);
  }

  args.push(url);
  return args;
}

function parseProgress(payload) {
  const parts = String(payload).split("|");
  while (parts.length < 5) parts.push("");
  const [percentRaw, speedRaw, etaRaw, totalRaw, downloadedRaw] = parts;
  const match = /([\d.]+)/.exec(percentRaw || "");
  let percent = match ? Number(match[1]) : null;
  if (!Number.isFinite(percent)) percent = null;
  let speed = (speedRaw || "").trim() || "—";
  if (speed.toLowerCase().includes("unknown")) speed = "—";
  const eta = formatEta(etaRaw);
  const total = (totalRaw || "").trim() || "—";
  const downloaded = /^\d+$/.test((downloadedRaw || "").trim())
    ? humanSize(downloadedRaw)
    : (downloadedRaw || "").trim() || "—";
  return { percent, speed, eta, total, downloaded };
}

function progressLine(percent, speed, eta, total, downloaded) {
  if (percent === null) {
    return `\r\x1b[2K  ${amber("↓")} ${downloaded}  ${dim(speed)}  ${dim(`ETA ${eta}`)}`;
  }
  const width = 24;
  const filled = Math.max(
    0,
    Math.min(width, Math.trunc((width * percent) / 100)),
  );
  const bar = "█".repeat(filled) + "░".repeat(width - filled);
  return (
    `\r\x1b[2K  ${green("↓")} ${percent.toFixed(1).padStart(5)}%  ${green(bar)}  ` +
    `${total && total !== "N/A" ? total : downloaded}  ${dim(speed)}  ${dim(`ETA ${eta}`)}`
  );
}

function newestMediaFile(outdir, since) {
  let entries;
  try {
    entries = fs.readdirSync(outdir, { withFileTypes: true });
  } catch (_) {
    return null;
  }
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const extension = path.extname(entry.name).toLowerCase();
    if ([".part", ".ytdl", ".tmp"].includes(extension)) continue;
    const full = path.join(outdir, entry.name);
    try {
      const stat = fs.statSync(full);
      if (stat.mtimeMs >= (since - 3) * 1000)
        candidates.push({ full, mtime: stat.mtimeMs });
    } catch (_) {
      /* skip */
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.mtime - a.mtime);
  return candidates[0].full;
}

async function runDownload(
  url,
  mediaType,
  format,
  quality,
  bitrate,
  outdir,
  opts = {},
) {
  const ytdlp = await requireYtdlp();
  const ffmpeg = opts.ffmpeg || findFfmpeg();
  const args = downloadArgs(
    ytdlp,
    ffmpeg,
    url,
    mediaType,
    format,
    quality,
    bitrate,
    outdir,
    opts,
  );

  if (opts.dryRun) {
    process.stdout.write(
      `  ${dim("$")} ${[ytdlp, ...args].map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(" ")}\n`,
    );
    return { url, path: null, dry_run: true };
  }

  const writer = Boolean(process.stdout.isTTY) && !opts.json;
  const started = Date.now() / 1000;
  const paths = [];
  const stderrLines = [];
  let lastRender = 0;
  let interrupted = false;
  let sawOutput = false;

  const child = spawn(ytdlp, args, { windowsHide: true });

  const stderrReader = readline.createInterface({
    input: child.stderr,
    crlfDelay: Infinity,
  });
  stderrReader.on("line", (line) => {
    stderrLines.push(line.replace(/\r$/, ""));
    if (stderrLines.length > 60) stderrLines.shift();
  });

  const spinner = writer ? new Spinner("Starting download…").start() : null;
  if (writer) process.stdout.write("\x1b[?25l");

  const onSigint = () => {
    interrupted = true;
    child.kill("SIGTERM");
  };
  process.on("SIGINT", onSigint);

  try {
    const stdoutReader = readline.createInterface({
      input: child.stdout,
      crlfDelay: Infinity,
    });
    stdoutReader.on("line", (rawLine) => {
      const line = rawLine.replace(/\r$/, "");
      if (!sawOutput) {
        sawOutput = true;
        if (spinner) spinner.stop();
        if (writer) process.stdout.write("\x1b[?25l");
      }
      if (line.startsWith(PROGRESS_PREFIX)) {
        if (writer) {
          const progress = parseProgress(line.slice(PROGRESS_PREFIX.length));
          const now = Date.now();
          if (now - lastRender > 50 || progress.percent === null) {
            process.stdout.write(
              progressLine(
                progress.percent,
                progress.speed,
                progress.eta,
                progress.total,
                progress.downloaded,
              ),
            );
            lastRender = now;
          }
        }
      } else if (line.startsWith(FILE_PREFIX)) {
        const file = line.slice(FILE_PREFIX.length).trim();
        if (file) paths.push(file);
      }
    });

    const code = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });

    if (interrupted) throw new CancelledError();

    if (code !== 0) {
      const detail = stderrLines.length
        ? stderrLines.slice(-4).join("\n")
        : "yt-dlp exited with an error.";
      if (opts.verbose)
        process.stderr.write(`${dim(stderrLines.slice(-20).join("\n"))}\n`);
      throw new MediaCatError(friendlyError(detail));
    }
  } finally {
    process.removeListener("SIGINT", onSigint);
    if (spinner) spinner.stop();
    stderrReader.close();
    if (writer) process.stdout.write("\r\x1b[2K\x1b[?25h");
  }

  const elapsed = Date.now() / 1000 - started;
  if (!paths.length) {
    const fallback = newestMediaFile(outdir, started);
    if (fallback) paths.push(fallback);
  }
  if (!paths.length) {
    throw new MediaCatError(
      "Download finished but media cat couldn't find the file. Check the output folder.",
    );
  }

  const finalPath = paths[paths.length - 1];
  let bytes = null;
  try {
    bytes = fs.statSync(finalPath).size;
  } catch (_) {
    bytes = null;
  }

  return {
    url,
    path: finalPath,
    paths,
    elapsed: Math.round(elapsed * 10) / 10,
    bytes,
    type: mediaType,
    format,
    quality: mediaType === "video" ? quality : `${bitrate}k`,
    bitrate,
  };
}

function qualityText(mediaType, quality, bitrate) {
  if (mediaType === "audio") return `${bitrate} kbps`;
  if (!quality || quality === "best") return "best available";
  return resolutionLabel(quality) || `${quality}p`;
}

function printSuccess(result) {
  const paths = (result.paths || [result.path]).filter(Boolean);
  process.stdout.write("\n");
  process.stdout.write(
    `  ${green("✔")} ${bold("Downloaded")} in ${Number(result.elapsed).toFixed(1)}s\n`,
  );
  for (const file of paths) {
    process.stdout.write(`  ${dim("Saved to")}  ${blue(file)}\n`);
  }
  if (result.bytes) {
    const detail =
      `${humanSize(result.bytes)} · ` +
      `${qualityText(result.type, result.quality, result.bitrate || "320")} · ` +
      `${String(result.format).toUpperCase()}`;
    process.stdout.write(`  ${dim("Size")}      ${detail}\n`);
  }
  process.stdout.write("\n");
}

/* --------------------------------------------------------------- prompts -- */

function askLine(prompt, prefill = "") {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(value);
    };
    rl.question(prompt, (answer) => done(answer));
    if (prefill) rl.write(prefill);
    rl.on("close", () => done(""));
  });
}

function truncate(text, limit) {
  if (limit <= 1) return "";
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

async function selectFallback(title, options, defaultIndex) {
  process.stdout.write("\n");
  process.stdout.write(`  ${bold(title)}\n`);
  options.forEach(([label, description], index) => {
    const tail = description ? `  ${dim(description)}` : "";
    process.stdout.write(`    ${amber(String(index + 1))}) ${label}${tail}\n`);
  });
  while (true) {
    const answer = (
      await askLine(
        `  Choose 1-${options.length} ${dim(`(enter = ${defaultIndex + 1})`)}: `,
      )
    ).trim();
    if (!answer) return defaultIndex;
    if (/^\d+$/.test(answer)) {
      const number = Number(answer);
      if (number >= 1 && number <= options.length) return number - 1;
    }
    process.stdout.write(
      `  ${red("Please choose a number from 1 to")} ${options.length}\n`,
    );
  }
}

function choose(title, options, defaultIndex = 0) {
  if (
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    process.env.TERM === "dumb"
  ) {
    return selectFallback(title, options, defaultIndex);
  }

  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    readline.emitKeypressEvents(stdin);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    let selected = defaultIndex;
    let renderedLines = 0;
    const width = stdout.columns || 80;
    const descWidth = Math.max(12, Math.min(62, width - 34));

    const lines = () => {
      const output = [`  ${bold(title)}`, ""];
      options.forEach(([label, description], index) => {
        const pointer = index === selected ? amber("❯") : " ";
        const number = dim(String(index + 1));
        const padded = String(label).padEnd(20);
        const name = index === selected ? bold(padded) : padded;
        const desc = description
          ? dim(truncate(String(description), descWidth))
          : "";
        output.push(`  ${pointer} ${number}  ${name} ${desc}`);
      });
      output.push(`  ${dim("↑/↓ move · enter select · q quit")}`);
      return output;
    };

    const cleanup = () => {
      stdin.removeListener("keypress", onKey);
      if (!wasRaw) stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\x1b[?25h");
    };

    const finish = () => {
      const label = options[selected][0];
      stdout.write(`\x1b[${renderedLines}A\x1b[J`);
      stdout.write(`  ${green("✔")} ${dim(title)}  ${bold(label)}\n`);
      cleanup();
      resolve(selected);
    };

    const cancel = () => {
      cleanup();
      reject(new CancelledError());
    };

    const onKey = (str, key = {}) => {
      if (key.ctrl && key.name === "c") return cancel();
      if (key.name === "up" || str === "k" || str === "K") {
        selected = (selected - 1 + options.length) % options.length;
      } else if (key.name === "down" || str === "j" || str === "J") {
        selected = (selected + 1) % options.length;
      } else if (key.name === "return" || key.name === "enter") {
        return finish();
      } else if (key.name === "escape" || str === "q" || str === "Q") {
        return cancel();
      } else if (/^[1-9]$/.test(str)) {
        const number = Number(str);
        if (number >= 1 && number <= options.length) {
          selected = number - 1;
          return finish();
        }
      }
      render();
    };

    const render = () => {
      const output = lines();
      if (renderedLines) stdout.write(`\x1b[${renderedLines}A`);
      stdout.write(`${output.join("\n")}\n`);
      renderedLines = output.length;
    };

    stdout.write("\x1b[?25l");
    render();
    stdin.on("keypress", onKey);
  });
}

async function askText(label, defaultValue) {
  const answer = (
    await askLine(`  ${bold(label)}  `, String(defaultValue))
  ).trim();
  return answer || defaultValue;
}

/* ------------------------------------------------------------- interactive -- */

const BANNER = `
   /\\_/\\
  ( o.o )   media cat
   > ^ <    one command · any link · any format
`;

function needsAnswers(parsed) {
  const mediaType = inferType(parsed);
  if (!mediaType || !parsed.format) return true;
  if (mediaType === "video" && !parsed.quality) return true;
  if (
    mediaType === "audio" &&
    !parsed.bitrate &&
    !LOSSLESS_FORMATS.has(parsed.format)
  ) {
    return true;
  }
  return false;
}

function sourceType(info) {
  const formats = allFormats(info);
  let sawAudio = false;
  for (const format of formats) {
    const vcodec = format.vcodec;
    if (vcodec && vcodec !== "none") return "video";
    if (
      format.acodec !== null &&
      format.acodec !== undefined &&
      format.acodec !== "none"
    ) {
      sawAudio = true;
    }
  }
  if (info.vcodec && info.vcodec !== "none") return "video";
  if (info.width || info.height) return "video";
  const extension = String(info.ext || "").toLowerCase();
  if (
    AUDIO_FORMATS.includes(extension) ||
    (info.acodec && info.acodec !== "none")
  ) {
    return "audio";
  }
  return sawAudio ? "audio" : "video";
}

function defaultPlan(info, outdir) {
  const kind = sourceType(info);
  const best = kind === "video" ? bestHeight(info) : null;
  const quality = best ? String(best) : null;
  return {
    type: kind,
    format: kind === "video" ? "mp4" : "mp3",
    quality,
    bitrate: kind === "video" ? null : "320",
    outdir: String(outdir || defaultOutdir()),
    size: estimateSize(info, kind, quality || "best"),
  };
}

function planSummary(plan) {
  const format = String(
    plan.format || (plan.type === "audio" ? "mp3" : "mp4"),
  ).toUpperCase();
  const detail =
    plan.type === "video"
      ? resolutionLabel(plan.quality) || "best available"
      : `${plan.bitrate || "320"} kbps`;
  return `${plan.type === "video" ? "Video" : "Audio"} · ${format} · ${detail}${sizeHint(plan.size || 0)} · ${prettyPath(
    plan.outdir,
  )}`;
}

async function resolveInteractive(parsed, info) {
  let mediaType = inferType(parsed);

  const choicesMissing =
    !mediaType && !parsed.format && !parsed.quality && !parsed.bitrate;

  if (choicesMissing) {
    const outdir = parsed.outdir
      ? path.resolve(expandHome(parsed.outdir))
      : defaultOutdir();
    const plan = defaultPlan(info, outdir);
    const summary = planSummary(plan);
    const choice = await choose(
      "How do you want to download?",
      [
        ["Default", summary],
        ["Customize", "choose type, format, quality and folder"],
      ],
      0,
    );
    if (choice === 0) {
      Object.assign(parsed, plan);
      return parsed;
    }
  }

  if (!mediaType) {
    if (sourceType(info) === "audio") {
      mediaType = "audio";
    } else {
      const choice = await choose(
        "What do you want to download?",
        [TYPE_LABELS.video, TYPE_LABELS.audio],
        0,
      );
      mediaType = choice === 0 ? "video" : "audio";
    }
  }

  if (parsed.format) {
    const formatType = AUDIO_FORMATS.includes(parsed.format)
      ? "audio"
      : "video";
    if (formatType !== mediaType) mediaType = formatType;
  }

  if (!parsed.format) {
    const formats = mediaType === "video" ? VIDEO_FORMATS : AUDIO_FORMATS;
    const options = formats.map((value) => FORMAT_LABELS[value]);
    const choice = await choose(`Which ${mediaType} format?`, options, 0);
    parsed.format = formats[choice];
  }

  const format = parsed.format;

  if (mediaType === "video") {
    if (!parsed.quality) {
      const { options, heights } = qualityOptions(info);
      if (options.length === 1) {
        parsed.quality = "best";
      } else {
        const choice = await choose(
          "Which resolution? · estimated size",
          options,
          0,
        );
        parsed.quality = choice === 0 ? "best" : String(heights[choice - 1]);
      }
    }
    parsed.bitrate = null;
  } else {
    parsed.quality = null;
    if (!parsed.bitrate && !LOSSLESS_FORMATS.has(format)) {
      const rates = ["320", "256", "192", "128"];
      const notes = [
        "best quality",
        "great quality",
        "balanced",
        "smallest files",
      ];
      const duration = Number(info.duration || 0) || 0;
      const options = rates.map((rate, index) => {
        let note = notes[index];
        if (duration) {
          const size = Math.trunc((duration * Number(rate) * 1000) / 8);
          note = `~${humanSize(size)} · ${note}`;
        }
        return [`${rate} kbps`, note];
      });
      const choice = await choose("Which audio bitrate?", options, 0);
      parsed.bitrate = rates[choice];
    } else if (!parsed.bitrate) {
      parsed.bitrate = "0";
    }
  }

  if (!parsed.outdir) {
    parsed.outdir = resolveOutdir(
      await askText("Save downloads to", defaultOutdir()),
    );
  }

  parsed.type = mediaType;
  return parsed;
}

/* --------------------------------------------------------------- doctor/update -- */

async function doctor() {
  process.stdout.write("\n");
  process.stdout.write(`  ${bold(APP)} ${VERSION}\n\n`);
  let ok = true;

  process.stdout.write(
    `  ${green("✔")} node        ${process.version}  ${dim(process.execPath)}\n`,
  );

  const ytdlp = findYtdlp();
  if (ytdlp) {
    process.stdout.write(
      `  ${green("✔")} yt-dlp      ${readVersion(ytdlp)}  ${dim(ytdlp)}\n`,
    );
  } else {
    process.stdout.write(
      `  ${dim("·")} yt-dlp      will download automatically on the first run\n`,
    );
  }

  const ffmpeg = findFfmpeg();
  if (ffmpeg) {
    let version = "unknown";
    try {
      const out = spawnSync(ffmpeg, ["-version"], {
        encoding: "utf8",
        timeout: 10000,
        windowsHide: true,
      });
      version =
        (out.stdout || "")
          .split("\n")[0]
          .split(" version ")
          .pop()
          .split(" ")[0] || "unknown";
    } catch (_) {
      /* ignore */
    }
    process.stdout.write(
      `  ${green("✔")} ffmpeg      ${version}  ${dim(ffmpeg)}\n`,
    );
  } else {
    ok = false;
    process.stdout.write(`  ${red("✖")} ffmpeg      not installed\n`);
    process.stdout.write(
      `    ${dim("Reinstall the npm package: npm install -g mediacat")}\n`,
    );
  }

  const outdir = defaultOutdir();
  try {
    fs.mkdirSync(outdir, { recursive: true });
    const probeFile = path.join(outdir, ".mediacat-write-test");
    fs.writeFileSync(probeFile, "ok");
    fs.unlinkSync(probeFile);
    process.stdout.write(
      `  ${green("✔")} save folder ${outdir}  ${dim("writable")}\n`,
    );
  } catch (error) {
    ok = false;
    process.stdout.write(
      `  ${red("✖")} save folder ${outdir}  ${dim(error.message)}\n`,
    );
  }

  process.stdout.write("\n");
  process.stdout.write(
    ok
      ? `  ${green("Everything looks good.")}\n`
      : `  ${red("Some things need fixing before downloads will work.")}\n`,
  );
  process.stdout.write("\n");
  return ok ? 0 : 1;
}

async function update() {
  process.stdout.write("  Updating yt-dlp …\n");
  const destination = await downloadYtdlp({ force: true });
  process.stdout.write(
    `  ${green("✔")} yt-dlp ${readVersion(destination)} is ready\n`,
  );
  return 0;
}

/* -------------------------------------------------------------------- help -- */

const HELP = `media cat — download video or audio from almost any link.

usage:
  mediacat [type] [format] [quality] "<url>[, <url>…]" [flags]

quotes:
  wrap links containing & or spaces in quotes, or the shell will split them:
  mediacat "https://www.youtube.com/watch?v=…&list=…&index=3"

options:
  -t, --type video|audio       media type
  -f, --format FORMAT          mp4, webm, mkv, mp3, m4a, opus, ogg, wav, flac, aac
  -q, --quality QUALITY        video height (1080p, 720p, 4k) or 'best'
  -d, --defaults               skip every question and use smart defaults
  -o, --dir PATH               folder to save into (default: ~/Downloads)
  -n, --name NAME              custom output name (template or filename)
      --cookies FILE           cookies.txt for private or age-gated media
      --playlist               download the whole playlist
      --metadata               embed title/artist metadata
      --open                   open the folder when finished
      --json                   machine-readable output, no prompts
  -y, --yes                    never prompt; use defaults
      --list-formats           show every format the site offers
      --dry-run                print the yt-dlp command, download nothing
      --doctor                 check node, yt-dlp, ffmpeg and the save folder
      --update                 update the bundled yt-dlp
      --no-color               disable colors
  -v, --verbose                show yt-dlp output on errors
  -h, --help                   show this help
      --version                show the version

examples:
  mediacat "<url>"
      choose Default or Customize, then download

  mediacat -d "<url>"
      smart defaults, zero questions

  mediacat video mp4 1080p "<url>"
      exact choices, zero questions

  mediacat audio mp3 320k "<url>"
      rip the audio only

  mediacat 720p "<url>"
      only the resolution is fixed; the rest is asked

  mediacat "<url-a>, <url-b>, <url-c>"
      download several links in order

  mediacat --list-formats "<url>"
      inspect what the site offers

flags can go anywhere: mediacat "<url>" -f mp4 -q 1080p -o ~/Videos
`;

function printHelp() {
  process.stdout.write(HELP);
}

/* ------------------------------------------------------------- argument parse -- */

function parseArgs(argv) {
  const opts = {
    tokens: [],
    type: null,
    format: null,
    quality: null,
    outdir: null,
    defaults: false,
    name: null,
    cookies: null,
    playlist: false,
    metadata: false,
    open: false,
    json: false,
    yes: false,
    listFormats: false,
    dryRun: false,
    doctor: false,
    update: false,
    noColor: false,
    verbose: false,
    help: false,
    version: false,
  };

  const valueFlags = {
    "-t": "type",
    "--type": "type",
    "-f": "format",
    "--format": "format",
    "-q": "quality",
    "--quality": "quality",
    "-o": "outdir",
    "--dir": "outdir",
    "-n": "name",
    "--name": "name",
    "--cookies": "cookies",
  };

  const booleanFlags = {
    "-d": "defaults",
    "--defaults": "defaults",
    "--playlist": "playlist",
    "--metadata": "metadata",
    "--open": "open",
    "--json": "json",
    "-y": "yes",
    "--yes": "yes",
    "--list-formats": "listFormats",
    "--dry-run": "dryRun",
    "--doctor": "doctor",
    "--update": "update",
    "--no-color": "noColor",
    "-v": "verbose",
    "--verbose": "verbose",
    "-h": "help",
    "--help": "help",
    "--version": "version",
  };

  for (let index = 0; index < argv.length; index += 1) {
    let argument = argv[index];
    if (argument === "--") {
      opts.tokens.push(...argv.slice(index + 1));
      break;
    }

    let inlineValue;
    if (argument.startsWith("--") && argument.includes("=")) {
      const split = argument.indexOf("=");
      inlineValue = argument.slice(split + 1);
      argument = argument.slice(0, split);
    } else if (
      argument.length > 2 &&
      argument.startsWith("-") &&
      !argument.startsWith("--") &&
      valueFlags[argument.slice(0, 2)]
    ) {
      inlineValue = argument.slice(2);
      argument = argument.slice(0, 2);
    }

    if (valueFlags[argument]) {
      const key = valueFlags[argument];
      let value = inlineValue;
      if (value === undefined) {
        index += 1;
        value = argv[index];
      }
      if (value === undefined || value === "") {
        throw new UsageError(`Missing value for ${argument}.`);
      }
      opts[key] = value;
      continue;
    }

    if (booleanFlags[argument]) {
      if (inlineValue !== undefined) {
        throw new UsageError(`${argument} doesn't take a value.`);
      }
      opts[booleanFlags[argument]] = true;
      continue;
    }

    if (argument.startsWith("-") && argument !== "-") {
      throw new UsageError(`Unknown flag '${argument}'. Run mediacat --help.`);
    }

    opts.tokens.push(argument);
  }

  return opts;
}

/* ---------------------------------------------------------------- utilities -- */

function openFolder(target) {
  const directory =
    fs.existsSync(target) && fs.statSync(target).isDirectory()
      ? target
      : path.dirname(target);
  let command;
  let args;
  if (process.platform === "darwin") {
    command = "open";
    args = [directory];
  } else if (IS_WINDOWS) {
    command = "explorer";
    args = [directory];
  } else {
    command = "xdg-open";
    args = [directory];
  }
  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
  } catch (_) {
    /* opening a folder is best-effort */
  }
}

/* -------------------------------------------------------------------- main -- */

function applyOptionOverrides(parsed, opts) {
  if (opts.type) {
    const mediaType = TYPE_WORDS[String(opts.type).toLowerCase()];
    if (!mediaType) {
      throw new UsageError(`Unknown type '${opts.type}'. Use video or audio.`);
    }
    parsed.type = mediaType;
  }
  if (opts.format) {
    const format = parseFormat(opts.format);
    if (!format) {
      throw new UsageError(
        `Unknown format '${opts.format}'. Try mp4, webm, mkv, mp3, m4a, opus, ogg, wav, flac, aac.`,
      );
    }
    parsed.format = format;
  }
  if (opts.quality) {
    const quality = parseQuality(opts.quality);
    if (!quality) {
      throw new UsageError(
        `Unknown quality '${opts.quality}'. Try 1080p, 720p, 4k, or best.`,
      );
    }
    parsed.quality = quality;
  }
  if (opts.outdir) parsed.outdir = opts.outdir;
  validate(parsed);
}

function shouldPrompt(opts, parsed) {
  return (
    !opts.json &&
    !opts.yes &&
    !opts.defaults &&
    Boolean(process.stdin.isTTY) &&
    (needsAnswers(parsed) || parsed.urls.length === 0)
  );
}

async function promptForUrl(parsed) {
  const answer = (await askLine(`  ${bold("Paste a link")}  `)).trim();
  if (!answer) throw new UsageError("No link given.");

  const urls = splitUrlList(answer);
  if (!urls.length) {
    const normalized = normalizeUrl(answer);
    if (!normalized)
      throw new UsageError(`'${answer}' doesn't look like a link.`);
    urls.push(normalized);
  }
  parsed.urls.push(...urls);
}

async function readInfo(url, opts) {
  const spinner = new Spinner("Reading the link…").start();
  try {
    return await probe(url, {
      playlist: opts.playlist,
      cookies: opts.cookies,
      timeout: opts.playlist ? 300000 : 90000,
    });
  } finally {
    spinner.stop();
  }
}

function resolveDownloadSettings(parsed, info) {
  const mediaType = inferType(parsed) || sourceType(info);
  const format = parsed.format || (mediaType === "audio" ? "mp3" : "mp4");
  const quality = mediaType === "video" ? parsed.quality || "best" : null;
  const bitrate =
    mediaType === "audio"
      ? parsed.bitrate || (LOSSLESS_FORMATS.has(format) ? "0" : "320")
      : null;
  return { mediaType, format, quality, bitrate };
}

function ensureWritableDirectory(outdir) {
  try {
    fs.mkdirSync(outdir, { recursive: true });
    fs.accessSync(outdir, fs.constants.W_OK);
  } catch (error) {
    throw new MediaCatError(
      `Can't write to ${outdir}. Pick another folder with --dir.`,
      error.message,
      1,
    );
  }
}

function requireFfmpegOrThrow() {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) {
    throw new MediaCatError(
      "ffmpeg is required to merge video+audio and convert audio.",
      "Reinstall the npm package (npm i -g mediacat) to restore the bundled ffmpeg.",
      1,
    );
  }
  return ffmpeg;
}

function printDefaults(settings, info, outdir) {
  const { mediaType, format, quality, bitrate } = settings;
  const plan = {
    type: mediaType,
    format,
    quality:
      mediaType === "video" && (!quality || quality === "best")
        ? bestHeight(info)
        : quality,
    bitrate,
    outdir,
    size: estimateSize(info, mediaType, quality || "best", bitrate || "320"),
  };
  process.stdout.write(`  ${dim("Defaults")}  ${planSummary(plan)}\n`);
}

function printReady(settings, outdir) {
  const { mediaType, format, quality, bitrate } = settings;
  const qualityLabel =
    mediaType === "video"
      ? quality === "best"
        ? "best available"
        : resolutionLabel(quality) || `${quality}p`
      : `${bitrate} kbps`;
  process.stdout.write("\n");
  process.stdout.write(
    `  ${dim("Ready")}  ${format.toUpperCase()} · ${qualityLabel} · ${dim(prettyPath(outdir))}\n\n`,
  );
}

async function downloadItem(
  url,
  info,
  opts,
  settings,
  outdir,
  ffmpeg,
  reserved,
) {
  const { mediaType, format, quality, bitrate } = settings;
  const base = outputBase(info, opts.name);
  let name = opts.name;
  let literalName = false;
  let skipped = false;

  if (base) {
    const target = await planTarget(outdir, base, format, {
      reserved,
      confirm: opts.askCollisions && !opts.dryRun ? confirmReplace : null,
    });
    if (target.skip) {
      process.stdout.write(
        `  ${dim("Skipped")}  ${prettyPath(target.path)} ${dim("already exists")}\n`,
      );
      skipped = true;
    } else {
      reserved.add(target.path);
      if (target.renamed) {
        name = target.base;
        literalName = true;
      }
    }
  }

  if (skipped) return null;

  return runDownload(
    url,
    mediaType,
    format,
    quality || "best",
    bitrate || "320",
    outdir,
    {
      name,
      literalName,
      cookies: opts.cookies,
      playlist: opts.playlist,
      metadata: opts.metadata,
      dryRun: opts.dryRun,
      json: opts.json,
      verbose: opts.verbose,
      ffmpeg,
    },
  );
}

async function downloadAll(parsed, opts, infos, settings, outdir, ffmpeg) {
  const results = [];
  const failures = [];
  const reserved = new Set();

  for (let index = 0; index < parsed.urls.length; index += 1) {
    const url = parsed.urls[index];
    if (parsed.urls.length > 1) {
      process.stdout.write(
        `\n  ${dim(`[${index + 1}/${parsed.urls.length}]`)} ${url}\n`,
      );
    }

    if (!infos.has(url)) {
      try {
        infos.set(url, await readInfo(url, opts));
      } catch (error) {
        failures.push(`${url}: ${error.message}`);
        process.stderr.write(`  ${red("✖")} ${error.message}\n`);
        continue;
      }
    }

    const info = infos.get(url);
    const entries = opts.playlist ? playlistEntries(info) : [];

    if (entries.length) {
      for (let item = 0; item < entries.length; item += 1) {
        const entry = entries[item];
        const entryUrl =
          entry.webpage_url || entry.original_url || entry.url || url;
        if (entries.length > 1) {
          process.stdout.write(
            `\n  ${dim(`[${item + 1}/${entries.length}]`)} ${entry.title || entryUrl}\n`,
          );
        }
        try {
          const result = await downloadItem(
            entryUrl,
            entry,
            { ...opts, playlist: false },
            settings,
            outdir,
            ffmpeg,
            reserved,
          );
          if (result) {
            results.push(result);
            if (!opts.json && !opts.dryRun) printSuccess(result);
          }
        } catch (error) {
          if (error instanceof CancelledError) throw error;
          failures.push(`${entryUrl}: ${error.message}`);
          process.stderr.write(`\n  ${red("✖")} ${error.message}\n`);
        }
      }
      continue;
    }

    try {
      const result = await downloadItem(
        url,
        info,
        opts,
        settings,
        outdir,
        ffmpeg,
        reserved,
      );
      if (result) {
        results.push(result);
        if (!opts.json && !opts.dryRun) printSuccess(result);
      }
    } catch (error) {
      if (error instanceof CancelledError) throw error;
      failures.push(`${url}: ${error.message}`);
      process.stderr.write(`\n  ${red("✖")} ${error.message}\n`);
    }
  }

  return { results, failures };
}

function writeJsonReport(results, failures) {
  const payload = {
    ok: failures.length === 0,
    downloads: results.map((result) => {
      const copy = { ...result };
      delete copy.paths;
      return copy;
    }),
  };
  if (failures.length) payload.errors = failures;
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function reportFatal(error, opts) {
  if (error instanceof CancelledError) {
    clearLine();
    process.stdout.write(`\n  ${dim("Cancelled.")}\n`);
    return 130;
  }

  const message = error.message || String(error);
  if (opts.json) {
    process.stdout.write(
      `${JSON.stringify({ ok: false, error: message, downloads: [] }, null, 2)}\n`,
    );
    return error.exitCode || (error instanceof UsageError ? 2 : 3);
  }

  clearLine();
  const lines = message.split("\n");
  process.stderr.write(`  ${red("✖")} ${bold(lines[0])}\n`);
  for (const line of lines.slice(1)) process.stderr.write(`    ${dim(line)}\n`);
  if (error.hint) {
    for (const line of String(error.hint).split("\n"))
      process.stderr.write(`    ${dim(line)}\n`);
  }
  if (opts.verbose && error.stack && !(error instanceof MediaCatError)) {
    process.stderr.write(`${dim(error.stack)}\n`);
  }
  return error.exitCode || (error instanceof UsageError ? 2 : 3);
}

async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`  ${red("✖")} ${error.message}\n`);
    return 2;
  }

  useColor =
    !opts.noColor &&
    Boolean(process.stdout.isTTY) &&
    !process.env.NO_COLOR &&
    process.env.TERM !== "dumb";

  if (opts.version) {
    process.stdout.write(`mediacat ${VERSION}\n`);
    return 0;
  }
  if (opts.help) {
    printHelp();
    return 0;
  }
  if (opts.doctor) return doctor();
  if (opts.update) {
    try {
      return await update();
    } catch (error) {
      process.stderr.write(`  ${red("✖")} ${error.message}\n`);
      return error.exitCode || 3;
    }
  }

  try {
    const parsed = parseTokens(opts.tokens);
    applyOptionOverrides(parsed, opts);

    const interactive = shouldPrompt(opts, parsed);
    if (interactive) process.stdout.write(amber(BANNER));

    if (!parsed.urls.length) {
      if (!interactive) {
        printHelp();
        throw new UsageError(
          'No link given. Pass a URL, e.g. mediacat "https://youtu.be/…"',
        );
      }
      await promptForUrl(parsed);
    }

    if (opts.listFormats && parsed.urls.length > 1) {
      throw new UsageError("--list-formats takes one link at a time.");
    }

    // Fetch yt-dlp once, before the "reading" spinner, so the two spinners
    // never overlap on the first run.
    await requireYtdlp();

    const first = parsed.urls[0];
    const info = await readInfo(first, opts);
    const infos = new Map([[first, info]]);

    if (info.is_live) {
      throw new MediaCatError(
        "Live streams aren't supported yet. Try again once the stream has ended.",
      );
    }

    if (opts.listFormats) {
      formatTable(info);
      return 0;
    }

    if (interactive) {
      showInfo(info);
      await resolveInteractive(parsed, info);
    }

    const settings = resolveDownloadSettings(parsed, info);
    parsed.type = settings.mediaType;
    parsed.format = settings.format;

    const outdir = resolveOutdir(parsed.outdir || defaultOutdir());
    ensureWritableDirectory(outdir);

    if (opts.defaults && !opts.json) {
      showInfo(info);
      printDefaults(settings, info, outdir);
    }

    const ffmpeg = requireFfmpegOrThrow();
    if (interactive) printReady(settings, outdir);

    opts.askCollisions =
      !opts.json &&
      !opts.yes &&
      !opts.defaults &&
      Boolean(process.stdin.isTTY) &&
      Boolean(process.stdout.isTTY);

    const { results, failures } = await downloadAll(
      parsed,
      opts,
      infos,
      settings,
      outdir,
      ffmpeg,
    );

    if (opts.json) {
      writeJsonReport(results, failures);
    } else if (
      results.length &&
      !results[results.length - 1].dry_run &&
      opts.open
    ) {
      openFolder(results[results.length - 1].path);
    }

    if (failures.length) {
      if (!opts.json) {
        process.stderr.write(
          `  ${red("✖")} ${failures.length} download(s) failed.\n`,
        );
      }
      return 3;
    }
    return 0;
  } catch (error) {
    return reportFatal(error, opts);
  }
}

module.exports = {
  VERSION,
  APP,
  MediaCatError,
  UsageError,
  CancelledError,
  humanSize,
  humanDuration,
  humanEta,
  formatEta,
  expandHome,
  prettyPath,
  defaultOutdir,
  resolveOutdir,
  normalizeUrl,
  looksLikeUrlFragment,
  parseFormat,
  parseQuality,
  parseBitrate,
  parseTokens,
  inferType,
  validate,
  formatBytes,
  heightSizes,
  allFormats,
  bestHeight,
  estimateSize,
  sizeHint,
  qualityOptions,
  resolutionLabel,
  sourceType,
  defaultPlan,
  planSummary,
  needsAnswers,
  buildOutputTemplate,
  outputBase,
  nextAvailablePath,
  planTarget,
  downloadArgs,
  parseProgress,
  progressLine,
  parseProbeResult,
  parseArgs,
  main,
};

if (require.main === module) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`  ${red("✖")} ${error.stack || error.message}\n`);
      process.exitCode = 3;
    },
  );
}
