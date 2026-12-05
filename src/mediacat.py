#!/usr/bin/env python3
"""
media cat — download video or audio from (almost) any link.

  mediacat <url>
  mediacat video mp4 1080p <url>
  mediacat audio mp3 320k <url>

Powered by yt-dlp. MIT licensed.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import select as select_module
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

try:
    import termios
    import tty
except ImportError:  # pragma: no cover - Windows
    termios = None
    tty = None

VERSION = "1.2.0"
APP = "media cat"
IS_WINDOWS = os.name == "nt"

# --------------------------------------------------------------------------
# colors
# --------------------------------------------------------------------------

_USE_COLOR = False


def _paint(code: str, text: str) -> str:
    return f"\033[{code}m{text}\033[0m" if _USE_COLOR else text


def amber(t: str) -> str:
    return _paint("38;2;255;178;71", t)


def green(t: str) -> str:
    return _paint("38;2;122;227;160", t)


def red(t: str) -> str:
    return _paint("38;2;255;110;110", t)


def blue(t: str) -> str:
    return _paint("38;2;130;170;255", t)


def dim(t: str) -> str:
    return _paint("2", t)


def bold(t: str) -> str:
    return _paint("1", t)


def clear_line() -> None:
    if sys.stdout.isatty():
        sys.stdout.write("\r\033[2K")
        sys.stdout.flush()


def enable_windows_ansi() -> None:
    """Turn on virtual-terminal escape codes in the Windows console."""
    if not IS_WINDOWS:
        return
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        for stream in (-11, -12):  # stdout, stderr
            handle = kernel32.GetStdHandle(stream)
            mode = ctypes.c_uint32()
            if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
                kernel32.SetConsoleMode(handle, mode.value | 0x0004)
    except Exception:
        pass


# --------------------------------------------------------------------------
# errors / output
# --------------------------------------------------------------------------


class MediaCatError(Exception):
    """A user-facing error, with an optional hint printed underneath."""

    def __init__(self, message: str, hint: str | None = None) -> None:
        super().__init__(message)
        self.hint = hint


class UsageError(MediaCatError):
    pass


def die(message: str, code: int = 1, hint: str | None = None) -> None:
    clear_line()
    print(f"  {red('✖')} {bold(message)}", file=sys.stderr)
    if hint:
        for line in hint.splitlines():
            print(f"    {dim(line)}", file=sys.stderr)
    raise SystemExit(code)


def note(message: str) -> None:
    print(f"  {dim('·')} {message}")


# --------------------------------------------------------------------------
# small helpers
# --------------------------------------------------------------------------


def human_size(num: float | int | None) -> str:
    if not num:
        return "—"
    num = float(num)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if num < 1024 or unit == "TB":
            if unit == "B":
                return f"{int(num)} B"
            return f"{num:.1f} {unit}"
        num /= 1024
    return "—"


def human_duration(seconds: float | int | None) -> str:
    if seconds is None:
        return "—"
    try:
        seconds = int(round(float(seconds)))
    except (TypeError, ValueError):
        return "—"
    if seconds < 0:
        return "—"
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m}:{s:02d}"


def human_eta(seconds: float | int | None) -> str:
    if seconds is None:
        return "--:--"
    try:
        seconds = int(seconds)
    except (TypeError, ValueError):
        return "--:--"
    if seconds < 0 or seconds > 359999:
        return "--:--"
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def format_eta(text: str) -> str:
    """yt-dlp gives ETA as '00:12' or '01:02:03' — turn it into m:ss / h:mm:ss."""
    if not text:
        return "--:--"
    text = text.strip()
    if not re.search(r"\d", text):
        return "--:--"
    try:
        parts = [int(part) for part in text.split(":")]
    except ValueError:
        return "--:--"
    seconds = 0
    for part in parts:
        seconds = seconds * 60 + part
    return human_eta(seconds)


def share_dir() -> Path:
    override = os.environ.get("MEDIACAT_HOME")
    if override:
        return Path(override).expanduser()
    if IS_WINDOWS:
        base = os.environ.get("LOCALAPPDATA")
        if base:
            return Path(base) / "mediacat"
        return Path.home() / "AppData" / "Local" / "mediacat"
    return Path.home() / ".local" / "share" / "mediacat"


def tool_env() -> dict:
    env = os.environ.copy()
    shared = share_dir()
    venv_bin = shared / "venv" / ("Scripts" if IS_WINDOWS else "bin")
    extra = [str(shared / "bin"), str(venv_bin)]
    env["PATH"] = os.pathsep.join(extra + [env.get("PATH", "")])
    # yt-dlp is a Python program: keep its piped output UTF-8 on every OS.
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def find_ytdlp() -> str | None:
    shared = share_dir()
    candidates = [
        os.environ.get("MEDIACAT_YTDLP"),
        shutil.which("yt-dlp"),
        str(Path(sys.executable).parent / "yt-dlp"),
        str(shared / "venv" / "Scripts" / "yt-dlp.exe"),
        str(shared / "venv" / "bin" / "yt-dlp"),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).exists() and os.access(candidate, os.X_OK):
            return candidate
    return None


def require_ytdlp() -> str:
    path = find_ytdlp()
    if not path:
        installer = (
            "  irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/install.ps1 | iex"
            if IS_WINDOWS
            else "  curl -fsSL https://muhammadkaifnazeer.github.io/media-cat/install.sh | bash"
        )
        raise MediaCatError(
            "yt-dlp is not installed.\n"
            "Install media cat (it bundles yt-dlp):\n"
            f"{installer}\n"
            "Or install it yourself:\n"
            "  python3 -m pip install --user yt-dlp"
        )
    return path


def find_ffmpeg() -> str | None:
    candidates = [
        os.environ.get("MEDIACAT_FFMPEG"),
        shutil.which("ffmpeg"),
        str(share_dir() / "bin" / "ffmpeg.exe"),
        str(share_dir() / "bin" / "ffmpeg"),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).exists() and os.access(candidate, os.X_OK):
            return candidate
    return None


def ytdlp_version(path: str | None = None) -> str:
    path = path or find_ytdlp()
    if not path:
        return "not installed"
    try:
        out = subprocess.run(
            [path, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=20,
            env=tool_env(),
        )
        return (out.stdout or out.stderr).strip() or "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"


# --------------------------------------------------------------------------
# spinner
# --------------------------------------------------------------------------


class Spinner:
    """A tiny thread-driven spinner that never blocks the actual work."""

    FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"

    def __init__(self, message: str):
        self.message = message
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._active = sys.stdout.isatty()

    def __enter__(self) -> "Spinner":
        if not self._active:
            return self
        sys.stdout.write("\033[?25l")
        self._thread = threading.Thread(target=self._spin, daemon=True)
        self._thread.start()
        return self

    def _spin(self) -> None:
        i = 0
        while not self._stop.is_set():
            frame = self.FRAMES[i % len(self.FRAMES)]
            sys.stdout.write(f"\r\033[2K  {amber(frame)} {self.message}")
            sys.stdout.flush()
            i += 1
            self._stop.wait(0.08)

    def __exit__(self, *exc) -> None:
        if not self._active:
            return
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=1)
        sys.stdout.write("\r\033[2K\033[?25h")
        sys.stdout.flush()


# --------------------------------------------------------------------------
# prompts
# --------------------------------------------------------------------------


def _read_key(fd: int) -> str | tuple[str, int]:
    ch = os.read(fd, 1)
    if not ch:
        return "cancel"
    if ch == b"\x1b":
        ready, _, _ = select_module.select([fd], [], [], 0.05)
        if not ready:
            return "cancel"
        seq = os.read(fd, 2)
        if seq == b"[A":
            return "up"
        if seq == b"[B":
            return "down"
        if seq in (b"[C", b"[D"):
            return "right" if seq == b"[C" else "left"
        return "cancel"
    if ch in (b"\r", b"\n"):
        return "enter"
    if ch == b"\x03":
        raise KeyboardInterrupt
    if ch in (b"q", b"Q"):
        return "cancel"
    if ch in (b"k", b"K"):
        return "up"
    if ch in (b"j", b"J"):
        return "down"
    if ch.isdigit():
        return ("num", int(ch))
    return ""


def _truncate(text: str, limit: int) -> str:
    if limit <= 1:
        return ""
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _select_fallback(title: str, options: list[tuple[str, str]], default: int) -> int:
    print()
    print(f"  {bold(title)}")
    for i, (label, description) in enumerate(options, 1):
        tail = f"  {dim(description)}" if description else ""
        print(f"    {amber(str(i))}) {label}{tail}")
    while True:
        try:
            answer = input(f"  Choose 1-{len(options)} {dim(f'(enter = {default + 1})')}: ")
        except EOFError:
            return default
        answer = answer.strip()
        if not answer:
            return default
        if answer.isdigit() and 1 <= int(answer) <= len(options):
            return int(answer) - 1
        print(f"  {red('Please choose a number from 1 to')} {len(options)}")


def choose(title: str, options: list[tuple[str, str]], default: int = 0) -> int:
    """Arrow-key menu with a numbered fallback for dumb terminals."""
    if (
        not (sys.stdin.isatty() and sys.stdout.isatty())
        or termios is None
        or os.environ.get("TERM") == "dumb"
    ):
        return _select_fallback(title, options, default)

    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    selected = default
    rendered_lines = 0
    width = max(46, shutil.get_terminal_size((80, 24)).columns)
    desc_width = max(12, min(62, width - 34))

    try:
        # cbreak (not raw) keeps the terminal's output processing on, so "\n"
        # still returns to column 0. Raw mode makes every redraw march right.
        tty.setcbreak(fd)
        sys.stdout.write("\033[?25l")
        sys.stdout.flush()
        while True:
            lines = [f"  {bold(title)}", ""]
            for i, (label, description) in enumerate(options):
                pointer = amber("❯") if i == selected else " "
                number = dim(f"{i + 1}")
                padded = f"{label:<20}"
                name = bold(padded) if i == selected else padded
                desc = dim(_truncate(description, desc_width)) if description else ""
                lines.append(f"  {pointer} {number}  {name} {desc}")
            lines.append(f"  {dim('↑/↓ move · enter select · q quit')}")

            chunk = "\n".join(lines) + "\n"
            if rendered_lines:
                sys.stdout.write(f"\033[{rendered_lines}A")
            sys.stdout.write(chunk)
            sys.stdout.flush()
            rendered_lines = len(lines)

            key = _read_key(fd)
            if key == "up":
                selected = (selected - 1) % len(options)
            elif key == "down":
                selected = (selected + 1) % len(options)
            elif key == "enter":
                break
            elif key == "cancel":
                raise KeyboardInterrupt
            elif isinstance(key, tuple) and key[0] == "num":
                if 1 <= key[1] <= len(options):
                    selected = key[1] - 1
                    break

        label = options[selected][0]
        sys.stdout.write(f"\033[{rendered_lines}A\033[J")
        sys.stdout.write(f"  {green('✔')} {dim(title)}  {bold(label)}\n")
        sys.stdout.flush()
        return selected
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)
        sys.stdout.write("\033[?25h")
        sys.stdout.flush()


def running_in_background() -> bool:
    """True when stdin is a terminal but this process is not the foreground job."""
    if termios is None or not sys.stdin.isatty():
        return False
    try:
        return os.getpgrp() != os.tcgetpgrp(sys.stdin.fileno())
    except OSError:
        return False


def ask_text(label: str, default: str) -> str:
    try:
        answer = input(f"  {bold(label)} {dim(f'[{default}]')}  ").strip()
    except EOFError:
        return default
    return answer or default


# --------------------------------------------------------------------------
# argument parsing
# --------------------------------------------------------------------------

AUDIO_FORMATS = ["mp3", "m4a", "opus", "ogg", "wav", "flac", "aac"]
VIDEO_FORMATS = ["mp4", "webm", "mkv"]
LOSSLESS_FORMATS = {"wav", "flac"}
FORMAT_ALIASES = {"mpeg4": "mp4", "matroska": "mkv", "m4v": "mp4", "oga": "ogg"}

TYPE_WORDS = {
    "video": "video",
    "vid": "video",
    "v": "video",
    "audio": "audio",
    "aud": "audio",
    "a": "audio",
    "music": "audio",
    "song": "audio",
    "sound": "audio",
}

TYPE_LABELS = {
    "video": ("Video", "picture + sound"),
    "audio": ("Audio", "sound only"),
}

FORMAT_LABELS = {
    "mp4": ("MP4", "plays everywhere (recommended)"),
    "webm": ("WEBM", "smaller files, open format"),
    "mkv": ("MKV", "keeps the original quality"),
    "mp3": ("MP3", "plays everywhere (recommended)"),
    "m4a": ("M4A", "AAC · best for Apple devices"),
    "opus": ("OPUS", "smallest · excellent quality"),
    "wav": ("WAV", "uncompressed · large files"),
    "flac": ("FLAC", "lossless · large files"),
    "aac": ("AAC", "efficient · good quality"),
    "ogg": ("OGG", "open format · good quality"),
}

QUALITY_NAMES = {
    "4320": "4320p · 8K",
    "2160": "2160p · 4K",
    "1440": "1440p · 2K",
    "1080": "1080p · Full HD",
    "720": "720p · HD",
    "480": "480p · SD",
    "360": "360p",
    "240": "240p",
    "144": "144p",
}

URL_RE = re.compile(r"^https?://", re.I)
BARE_URL_RE = re.compile(
    r"^(?:www\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)", re.I
)


def normalize_url(token: str) -> str | None:
    if URL_RE.match(token):
        return token
    if BARE_URL_RE.match(token):
        return "https://" + token
    return None


def parse_format(token: str) -> str | None:
    text = token.lower().strip()
    if text.startswith("."):
        text = text[1:]
    text = FORMAT_ALIASES.get(text, text)
    if text in AUDIO_FORMATS or text in VIDEO_FORMATS:
        return text
    return None


def parse_quality(token: str) -> str | None:
    text = token.lower().strip()
    named = {
        "8k": "4320",
        "4k": "2160",
        "uhd": "2160",
        "2k": "1440",
        "qhd": "1440",
        "fhd": "1080",
        "fullhd": "1080",
        "hd": "720",
        "sd": "480",
        "best": "best",
        "max": "best",
        "highest": "best",
        "source": "best",
    }
    if text in named:
        return named[text]
    match = re.fullmatch(r"(\d{3,4})p?", text)
    if match:
        height = int(match.group(1))
        if 144 <= height <= 4320:
            return str(height)
    return None


def parse_bitrate(token: str) -> str | None:
    match = re.fullmatch(r"(\d{2,3})\s*k(?:bps)?", token.lower().strip())
    if match:
        value = int(match.group(1))
        if 32 <= value <= 512:
            return str(value)
    return None


def parse_tokens(tokens: list[str]) -> dict:
    parsed = {
        "urls": [],
        "type": None,
        "format": None,
        "quality": None,
        "bitrate": None,
    }

    def set_once(key: str, value: str, original: str) -> None:
        if parsed[key] is not None and parsed[key] != value:
            raise UsageError(
                f"Conflicting {key} values: '{parsed[key]}' and '{original}'."
            )
        parsed[key] = value

    for raw in tokens:
        token = raw.strip()
        if not token:
            continue
        url = normalize_url(token)
        if url:
            parsed["urls"].append(url)
            continue
        lowered = token.lower()
        if lowered in TYPE_WORDS:
            set_once("type", TYPE_WORDS[lowered], token)
            continue
        fmt = parse_format(token)
        if fmt:
            set_once("format", fmt, token)
            continue
        quality = parse_quality(token)
        if quality:
            set_once("quality", quality, token)
            continue
        bitrate = parse_bitrate(token)
        if bitrate:
            set_once("bitrate", bitrate, token)
            continue
        raise UsageError(
            f"Don't know what to do with '{token}'.\n"
            "Use a link, or: video/audio, a format (mp4, mp3…), and a quality (1080p, 320k…)."
        )
    return parsed


def infer_type(parsed: dict) -> str | None:
    if parsed["type"]:
        return parsed["type"]
    if parsed["format"]:
        return "audio" if parsed["format"] in AUDIO_FORMATS else "video"
    if parsed["quality"]:
        return "video"
    if parsed["bitrate"]:
        return "audio"
    return None


def validate(parsed: dict) -> None:
    media_type = infer_type(parsed)
    fmt = parsed["format"]
    if media_type and fmt:
        if media_type == "audio" and fmt in VIDEO_FORMATS:
            raise UsageError(f"{fmt.upper()} is a video format — use --type video or pick an audio format.")
        if media_type == "video" and fmt in AUDIO_FORMATS:
            raise UsageError(f"{fmt.upper()} is an audio format — use --type audio or pick a video format.")
    if media_type == "audio" and parsed["quality"]:
        raise UsageError("Quality (1080p, …) only applies to video. Use a bitrate like 320k for audio.")
    if media_type == "video" and parsed["bitrate"]:
        raise UsageError("Bitrate (320k, …) only applies to audio. Use a quality like 1080p for video.")


# --------------------------------------------------------------------------
# probing
# --------------------------------------------------------------------------


def friendly_error(stderr: str) -> str:
    lines = [line.strip() for line in (stderr or "").splitlines() if line.strip()]
    message = lines[-1] if lines else "yt-dlp failed for an unknown reason."
    message = re.sub(r"^ERROR:\s*", "", message, flags=re.I)
    message = re.sub(r"^\[[^\]]+\]\s*[^:]{0,90}:\s*", "", message)
    hints = []
    low = message.lower()
    if "sign in" in low or "bot" in low or "cookies" in low:
        hints.append(
            "YouTube is asking for verification. Try again later, pass --cookies cookies.txt, "
            "or update yt-dlp."
        )
    elif "unsupported url" in low:
        hints.append("That link isn't supported. Check the URL, or try updating yt-dlp.")
    elif "private" in low:
        hints.append("This media is private. You may need to pass --cookies from a logged-in browser.")
    elif "404" in low or "not found" in low:
        hints.append("That page couldn't be found. Double-check the link.")
    elif "403" in low or "forbidden" in low:
        hints.append("The site refused the request. Try again, use --cookies, or update yt-dlp.")
    elif "unavailable" in low:
        hints.append("This media is unavailable — it may have been removed or region-locked.")
    elif "unable to download" in low or "timed out" in low:
        hints.append("Check your connection and try again.")
    if hints:
        message += "\n" + "\n".join(hints)
    return message


def probe(url: str, playlist: bool = False, cookies: str | None = None, timeout: int = 90) -> dict:
    ytdlp = require_ytdlp()
    cmd = [
        ytdlp,
        "--dump-single-json",
        "--no-warnings",
        "--no-colors",
        "--socket-timeout",
        "20",
        "--retries",
        "3",
    ]
    if playlist:
        cmd += ["--yes-playlist", "--flat-playlist"]
    else:
        cmd += ["--no-playlist"]
    if cookies:
        cmd += ["--cookies", os.path.expanduser(cookies)]
    cmd.append(url)

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=tool_env(),
        )
    except subprocess.TimeoutExpired:
        raise MediaCatError("The site took too long to respond. Try again.")
    except OSError as exc:
        raise MediaCatError(f"Could not run yt-dlp: {exc}")

    if proc.returncode != 0:
        raise MediaCatError(friendly_error(proc.stderr))

    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        raise MediaCatError("The site returned something media cat couldn't read. Try updating yt-dlp.")


def _format_bytes(fmt: dict) -> int:
    try:
        return int(fmt.get("filesize") or fmt.get("filesize_approx") or 0)
    except (TypeError, ValueError):
        return 0


def height_sizes(info: dict) -> dict[int, dict]:
    """Map available video heights to estimated bytes and a representative width.

    Mirrors the default picker: best video-only stream at that height plus the
    best audio stream. Progressive formats (video and audio in one file) are
    used as-is when the site offers no separate streams.
    """
    formats = info.get("formats") or []
    audio_m4a = 0
    audio_any = 0
    video_only: dict[int, dict] = {}
    progressive: dict[int, dict] = {}

    for fmt in formats:
        if fmt.get("ext") == "mhtml" or str(fmt.get("format_id", "")).startswith("sb"):
            continue
        vcodec = fmt.get("vcodec") or "none"
        acodec = fmt.get("acodec") or "none"
        size = _format_bytes(fmt)

        if vcodec == "none":
            if acodec != "none":
                audio_any = max(audio_any, size)
                if fmt.get("ext") == "m4a":
                    audio_m4a = max(audio_m4a, size)
            continue

        try:
            height = int(fmt.get("height") or 0)
        except (TypeError, ValueError):
            continue
        if not height:
            continue
        try:
            width = int(fmt.get("width") or 0)
        except (TypeError, ValueError):
            width = 0

        bucket = video_only if acodec == "none" else progressive
        current = bucket.get(height)
        if current is None or size > current["size"]:
            bucket[height] = {"size": size, "width": width}
        elif width and not current.get("width"):
            current["width"] = width

    audio_best = audio_m4a or audio_any
    heights: dict[int, dict] = {}
    for height in set(video_only) | set(progressive):
        video = video_only.get(height)
        both = progressive.get(height)
        if video and video["size"]:
            size = video["size"] + audio_best
            width = video["width"] or (both or {}).get("width", 0)
        elif both:
            size = both["size"]
            width = both["width"]
        else:
            size = 0
            width = (video or both or {}).get("width", 0)
        heights[height] = {"size": size, "width": width}
    return heights


def _option_size(size: int) -> str:
    return f"~{human_size(size)}" if size else "size unknown"


def quality_options(info: dict) -> tuple[list[tuple[str, str]], dict[int, dict]]:
    sizes = height_sizes(info)
    best_size = max((meta.get("size") or 0 for meta in sizes.values()), default=0)
    best_desc = (
        f"highest quality · {_option_size(best_size)}"
        if best_size
        else "highest quality the site offers"
    )
    options = [("Best available", best_desc)]
    for height in sorted(sizes, reverse=True):
        meta = sizes[height]
        width = meta.get("width") or 0
        size = meta.get("size") or 0
        if width and height and width < height:
            label = f"{width}×{height}"
        else:
            label = QUALITY_NAMES.get(str(height), f"{height}p")
        options.append((label, _option_size(size)))
    return options, sizes


def show_info(info: dict, index: int | None = None, total: int | None = None) -> None:
    title = info.get("title") or "Untitled"
    if info.get("_type") == "playlist":
        count = len(info.get("entries") or [])
        prefix = f"[{index}/{total}] " if index and total else ""
        print()
        print(f"  {prefix}{bold(title)}")
        print(f"  {dim('Playlist')} · {count} videos")
        return

    uploader = info.get("uploader") or info.get("channel") or info.get("uploader_id") or "Unknown"
    duration = human_duration(info.get("duration"))
    print()
    print(f"  {bold(title)}")
    meta = f"{uploader} · {duration}"
    if info.get("is_live"):
        meta += " · live"
    print(f"  {dim(meta)}")


def format_table(info: dict) -> None:
    formats = info.get("formats") or []
    print()
    print(f"  {bold(info.get('title') or 'Untitled')}")
    print()
    header = f"  {'ID':<8} {'EXT':<6} {'RES':<12} {'FPS':<5} {'VCODEC':<16} {'ACODEC':<12} {'SIZE'}"
    print(dim(header))
    if not formats:
        formats = [info]
    for fmt in formats:
        vcodec = fmt.get("vcodec") or "none"
        acodec = fmt.get("acodec") or "none"
        if fmt.get("ext") == "mhtml" or str(fmt.get("format_id", "")).startswith("sb"):
            continue
        width, height = fmt.get("width"), fmt.get("height")
        res = f"{width}x{height}" if width and height else "audio"
        size = fmt.get("filesize") or fmt.get("filesize_approx")
        print(
            f"  {str(fmt.get('format_id', '?')):<8} "
            f"{str(fmt.get('ext', '?')):<6} "
            f"{res:<12} "
            f"{str(fmt.get('fps') or ''):<5} "
            f"{vcodec[:15]:<16} "
            f"{acodec[:11]:<12} "
            f"{human_size(size)}"
        )
    print()
    print(f"  {dim('Tip')} use -f <id> to download a specific format, or just let media cat choose.")
    print()


# --------------------------------------------------------------------------
# download
# --------------------------------------------------------------------------

PROGRESS_PREFIX = "__MC_PROGRESS__"
FILE_PREFIX = "__MC_FILE__"


def fmt_progress_line(percent: float | None, speed: str, eta: str, total: str, downloaded: str) -> str:
    if percent is None:
        return f"\r\033[2K  {amber('↓')} {downloaded}  {dim(speed)}  {dim('ETA ' + eta)}"
    width = 24
    filled = max(0, min(width, int(width * percent / 100)))
    bar = "█" * filled + "░" * (width - filled)
    return (
        f"\r\033[2K  {green('↓')} {percent:5.1f}%  {green(bar)}  "
        f"{total if total and total != 'N/A' else downloaded}  "
        f"{dim(speed)}  {dim('ETA ' + eta)}"
    )


def parse_progress(payload: str) -> tuple[float | None, str, str, str, str]:
    parts = payload.split("|")
    while len(parts) < 5:
        parts.append("")
    percent_raw, speed, eta, total, downloaded = parts[:5]
    percent = None
    match = re.search(r"([\d.]+)", percent_raw or "")
    if match:
        try:
            percent = float(match.group(1))
        except ValueError:
            percent = None
    speed = (speed or "").strip() or "—"
    if "unknown" in speed.lower():
        speed = "—"
    eta = format_eta(eta)
    total = (total or "").strip() or "—"
    downloaded = human_size(downloaded) if (downloaded or "").strip().isdigit() else (downloaded or "—")
    return percent, speed, eta, total, downloaded


def build_output_template(name: str | None) -> str:
    if not name:
        return "%(title).150B [%(id)s].%(ext)s"
    if "%(" in name:
        return name
    if Path(name).suffix.lower().lstrip(".") in AUDIO_FORMATS + VIDEO_FORMATS:
        name = str(Path(name).with_suffix(""))
    return name + ".%(ext)s"


def build_download_args(
    url: str,
    media_type: str,
    fmt: str,
    quality: str,
    bitrate: str,
    outdir: Path,
    opts: argparse.Namespace,
) -> list[str]:
    ytdlp = require_ytdlp()
    cmd = [
        ytdlp,
        "--quiet",
        "--progress",
        "--newline",
        "--no-colors",
        "--no-warnings",
        "--no-simulate",
        "--progress-template",
        f"download:{PROGRESS_PREFIX}%(progress._percent_str)s|%(progress._speed_str)s|"
        "%(progress._eta_str)s|%(progress._total_bytes_str)s|%(progress.downloaded_bytes)s",
        "--print",
        f"after_move:{FILE_PREFIX}%(filepath)s",
        "--paths",
        f"home:{outdir}",
        "--output",
        build_output_template(opts.name),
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
    ]

    if opts.cookies:
        cmd += ["--cookies", os.path.expanduser(opts.cookies)]
    if opts.metadata:
        cmd += ["--embed-metadata"]
    if opts.playlist:
        cmd += ["--yes-playlist"]
    else:
        cmd += ["--no-playlist"]

    if media_type == "video":
        cap = "" if quality == "best" else f"[height<={quality}]"
        if fmt == "mp4":
            selector = (
                f"bv*{cap}[ext=mp4]+ba[ext=m4a]/"
                f"bv*{cap}+ba/b{cap}/b"
            )
        elif fmt == "webm":
            selector = (
                f"bv*{cap}[ext=webm]+ba[ext=webm]/"
                f"bv*{cap}+ba/b{cap}/b"
            )
        else:
            selector = f"bv*{cap}+ba/b{cap}/b"
        cmd += ["--format", selector, "--merge-output-format", fmt]
    else:
        cmd += ["--format", "ba/b", "--extract-audio", "--audio-format", fmt]
        if fmt in LOSSLESS_FORMATS:
            cmd += ["--audio-quality", "0"]
        else:
            cmd += ["--audio-quality", f"{bitrate}K"]

    cmd.append(url)
    return cmd


def run_download(
    url: str,
    media_type: str,
    fmt: str,
    quality: str,
    bitrate: str,
    outdir: Path,
    opts: argparse.Namespace,
) -> dict:
    cmd = build_download_args(url, media_type, fmt, quality, bitrate, outdir, opts)
    if opts.dry_run:
        print(f"  {dim('$')} {' '.join(cmd)}")
        return {"url": url, "path": None, "dry_run": True}

    writer = sys.stdout.isatty() and not opts.json
    started = time.time()
    paths: list[str] = []
    stderr_lines: list[str] = []
    last_render = 0.0

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=tool_env(),
        )
    except OSError as exc:
        raise MediaCatError(f"Could not start yt-dlp: {exc}")

    def read_stderr() -> None:
        assert proc.stderr is not None
        for line in proc.stderr:
            stderr_lines.append(line.rstrip("\n"))
            if len(stderr_lines) > 60:
                stderr_lines.pop(0)

    stderr_thread = threading.Thread(target=read_stderr, daemon=True)
    stderr_thread.start()

    if writer:
        sys.stdout.write("\033[?25l")
        sys.stdout.flush()

    spinner = Spinner("Starting download…") if writer else None
    if spinner:
        spinner.__enter__()
    saw_output = False

    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            if not saw_output:
                saw_output = True
                if spinner:
                    spinner.__exit__(None, None, None)
                    spinner = None
                    sys.stdout.write("\033[?25l")
                    sys.stdout.flush()
            line = line.rstrip("\n")
            if line.startswith(PROGRESS_PREFIX):
                if writer:
                    percent, speed, eta, total, downloaded = parse_progress(
                        line[len(PROGRESS_PREFIX):]
                    )
                    now = time.time()
                    if now - last_render > 0.05 or percent is None:
                        sys.stdout.write(
                            fmt_progress_line(percent, speed, eta, total, downloaded)
                        )
                        sys.stdout.flush()
                        last_render = now
            elif line.startswith(FILE_PREFIX):
                path = line[len(FILE_PREFIX):].strip()
                if path:
                    paths.append(path)
        proc.wait()
    except KeyboardInterrupt:
        proc.terminate()
        try:
            proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            proc.kill()
        raise
    finally:
        if spinner:
            spinner.__exit__(None, None, None)
        stderr_thread.join(timeout=2)
        if writer:
            sys.stdout.write("\r\033[2K\033[?25h")
            sys.stdout.flush()

    elapsed = time.time() - started

    if proc.returncode != 0:
        detail = "\n".join(stderr_lines[-4:]) if stderr_lines else "yt-dlp exited with an error."
        if opts.verbose:
            print(dim("\n".join(stderr_lines[-20:])), file=sys.stderr)
        raise MediaCatError(friendly_error(detail))

    if not paths:
        fallback = newest_media_file(outdir, started, fmt)
        if fallback:
            paths.append(str(fallback))

    if not paths:
        raise MediaCatError("Download finished but media cat couldn't find the file. Check the output folder.")

    result = {
        "url": url,
        "path": paths[-1],
        "paths": paths,
        "elapsed": round(elapsed, 1),
        "bytes": Path(paths[-1]).stat().st_size if Path(paths[-1]).exists() else None,
        "type": media_type,
        "format": fmt,
        "quality": quality if media_type == "video" else f"{bitrate}k",
        "bitrate": bitrate,
    }
    return result


def newest_media_file(outdir: Path, since: float, fmt: str) -> Path | None:
    if not outdir.exists():
        return None
    candidates = []
    for path in outdir.iterdir():
        if not path.is_file():
            continue
        if path.suffix.lower() in (".part", ".ytdl", ".tmp"):
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        if stat.st_mtime >= since - 3:
            candidates.append(path)
    if not candidates:
        return None
    return max(candidates, key=lambda p: p.stat().st_mtime)


def quality_text(media_type: str, quality: str, bitrate: str) -> str:
    if media_type == "audio":
        return f"{bitrate} kbps"
    if quality == "best":
        return "best available"
    return QUALITY_NAMES.get(str(quality), f"{quality}p")


def print_success(result: dict) -> None:
    paths = result.get("paths") or [result.get("path")]
    paths = [p for p in paths if p]
    print()
    print(f"  {green('✔')} {bold('Downloaded')} in {result['elapsed']:.1f}s")
    for path in paths:
        print(f"  {dim('Saved to')}  {blue(path)}")
    if result.get("bytes"):
        detail = (
            f"{human_size(result['bytes'])} · "
            f"{quality_text(result['type'], result['quality'], result.get('bitrate', '320'))} · "
            f"{result['format'].upper()}"
        )
        print(f"  {dim('Size')}      {detail}")
    print()


# --------------------------------------------------------------------------
# commands
# --------------------------------------------------------------------------


def doctor() -> int:
    print()
    print(f"  {bold(APP)} {VERSION}")
    print()

    ok = True
    py = sys.version.split()[0]
    print(f"  {green('✔')} python      {py}  {dim(sys.executable)}")

    ytdlp = find_ytdlp()
    if ytdlp:
        print(f"  {green('✔')} yt-dlp      {ytdlp_version(ytdlp)}  {dim(ytdlp)}")
    else:
        ok = False
        print(f"  {red('✖')} yt-dlp      not installed")
        installer = (
            "irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/install.ps1 | iex"
            if IS_WINDOWS
            else "curl -fsSL https://muhammadkaifnazeer.github.io/media-cat/install.sh | bash"
        )
        print(f"    {dim(installer)}")

    ffmpeg = find_ffmpeg()
    if ffmpeg:
        try:
            out = subprocess.run(
                [ffmpeg, "-version"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=10,
            )
            version = (out.stdout.splitlines() or ["unknown"])[0].split(" version ")[-1].split()[0]
        except (OSError, subprocess.SubprocessError):
            version = "unknown"
        print(f"  {green('✔')} ffmpeg      {version}  {dim(ffmpeg)}")
    else:
        ok = False
        print(f"  {red('✖')} ffmpeg      not installed")
        hint = (
            "Windows: winget install Gyan.FFmpeg"
            if IS_WINDOWS
            else "Linux: sudo apt install ffmpeg · macOS: brew install ffmpeg"
        )
        print(f"    {dim(hint)}")

    outdir = Path(os.environ.get("MEDIACAT_DIR", "~/Downloads")).expanduser()
    try:
        outdir.mkdir(parents=True, exist_ok=True)
        probe_file = outdir / ".mediacat-write-test"
        probe_file.write_text("ok")
        probe_file.unlink()
        print(f"  {green('✔')} save folder {outdir}  {dim('writable')}")
    except OSError as exc:
        ok = False
        print(f"  {red('✖')} save folder {outdir}  {dim(str(exc))}")

    print()
    if ok:
        print(f"  {green('Everything looks good.')}")
    else:
        print(f"  {red('Some things need fixing before downloads will work.')}")
    print()
    return 0 if ok else 1


def update() -> int:
    ytdlp = require_ytdlp()
    print(f"  Updating yt-dlp …")

    path = Path(ytdlp).resolve()
    venv_bin = (share_dir() / "venv" / ("Scripts" if IS_WINDOWS else "bin")).resolve()
    python = venv_bin / ("python.exe" if IS_WINDOWS else "python")
    if path.parent == venv_bin and python.exists():
        cmd = [str(python), "-m", "pip", "install", "--upgrade", "yt-dlp"]
    else:
        cmd = [ytdlp, "-U"]

    try:
        proc = subprocess.run(cmd, env=tool_env())
    except OSError as exc:
        die(f"Could not run yt-dlp: {exc}")
    if proc.returncode != 0:
        installer = (
            "irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/install.ps1 | iex"
            if IS_WINDOWS
            else "curl -fsSL https://muhammadkaifnazeer.github.io/media-cat/install.sh | bash"
        )
        die(
            "yt-dlp could not update itself",
            hint=f"Reinstall media cat:\n  {installer}",
        )
    print(f"  {green('✔')} yt-dlp {ytdlp_version()} is ready")
    return 0


# --------------------------------------------------------------------------
# interactive resolution
# --------------------------------------------------------------------------

BANNER = r"""
   /\_/\
  ( o.o )   media cat
   > ^ <    one command · any link · any format
"""


def needs_answers(parsed: dict) -> bool:
    media_type = infer_type(parsed)
    if media_type is None or parsed["format"] is None:
        return True
    if media_type == "video" and parsed["quality"] is None:
        return True
    if (
        media_type == "audio"
        and parsed["bitrate"] is None
        and parsed["format"] not in LOSSLESS_FORMATS
    ):
        return True
    return False


def default_outdir() -> Path:
    raw = os.environ.get("MEDIACAT_DIR") or "~/Downloads"
    return Path(raw).expanduser()


def pretty_path(path: Path) -> str:
    home = str(Path.home())
    text = str(path)
    if text == home:
        return "~"
    if text.startswith(home + os.sep):
        return "~" + text[len(home):]
    return text


def source_type(info: dict) -> str:
    """Guess whether a link is video or audio from the formats it offers."""
    formats = info.get("formats") or []
    saw_audio = False
    for fmt in formats:
        vcodec = fmt.get("vcodec")
        if vcodec and vcodec != "none":
            return "video"
        if fmt.get("acodec") not in (None, "none"):
            saw_audio = True
    if info.get("vcodec") not in (None, "none"):
        return "video"
    if info.get("width") or info.get("height"):
        return "video"
    ext = (info.get("ext") or "").lower()
    if ext in AUDIO_FORMATS or info.get("acodec") not in (None, "none"):
        return "audio"
    return "audio" if saw_audio else "video"


def default_plan(info: dict, outdir: Path | None = None) -> dict:
    kind = source_type(info)
    plan = {
        "type": kind,
        "format": "mp4" if kind == "video" else "mp3",
        "quality": "best" if kind == "video" else None,
        "bitrate": None if kind == "video" else "320",
        "outdir": str(outdir or default_outdir()),
        "size": estimate_size(info, kind),
    }
    return plan


def estimate_size(
    info: dict, media_type: str, quality: str = "best", bitrate: str = "320"
) -> int:
    """Estimate the finished file size for a chosen type/quality/bitrate."""
    if media_type == "audio":
        try:
            rate = 0 if str(bitrate) in ("", "0", "None") else int(bitrate)
        except (TypeError, ValueError):
            rate = 320
        try:
            duration = float(info.get("duration") or 0)
        except (TypeError, ValueError):
            duration = 0
        if rate and duration:
            return int(duration * rate * 1000 / 8)
        # No duration: fall back to the largest audio stream the site offers.
        best = 0
        for fmt in info.get("formats") or []:
            if (fmt.get("vcodec") or "none") == "none" and (
                fmt.get("acodec") or "none"
            ) != "none":
                best = max(best, _format_bytes(fmt))
        return best

    heights = height_sizes(info)
    if quality and quality != "best":
        try:
            height = int(quality)
        except (TypeError, ValueError):
            height = 0
        meta = heights.get(height)
        if meta:
            return meta.get("size") or 0
    return max((meta.get("size") or 0 for meta in heights.values()), default=0)


def size_hint(size: int) -> str:
    return f" · ~{human_size(size)}" if size else ""


def resolve_interactive(parsed: dict, info: dict, args: argparse.Namespace) -> dict:
    media_type = infer_type(parsed)

    choices_missing = (
        media_type is None
        and parsed["format"] is None
        and parsed["quality"] is None
        and parsed["bitrate"] is None
    )
    if choices_missing:
        outdir = Path(parsed["outdir"]).expanduser() if parsed.get("outdir") else default_outdir()
        plan = default_plan(info, outdir)
        size = size_hint(plan.get("size") or 0)
        if plan["type"] == "video":
            summary = f"Video · MP4 · best available{size} · {pretty_path(outdir)}"
        else:
            summary = f"Audio · MP3 · 320 kbps{size} · {pretty_path(outdir)}"
        choice = choose(
            "How do you want to download?",
            [
                ("Default", summary),
                ("Customize", "choose type, format, quality and folder"),
            ],
            default=0,
        )
        if choice == 0:
            parsed.update(plan)
            return parsed

    if media_type is None:
        if source_type(info) == "audio":
            media_type = "audio"
        else:
            choice = choose(
                "What do you want to download?",
                [TYPE_LABELS["video"], TYPE_LABELS["audio"]],
                default=0,
            )
            media_type = "video" if choice == 0 else "audio"

    # If the format implies a different type, prefer the format's type.
    if parsed["format"]:
        fmt_type = "audio" if parsed["format"] in AUDIO_FORMATS else "video"
        if fmt_type != media_type:
            media_type = fmt_type

    if parsed["format"] is None:
        formats = VIDEO_FORMATS if media_type == "video" else AUDIO_FORMATS
        options = [FORMAT_LABELS[f] for f in formats]
        default_index = 0
        choice = choose(f"Which {media_type} format?", options, default=default_index)
        parsed["format"] = formats[choice]

    fmt = parsed["format"]

    if media_type == "video":
        if parsed["quality"] is None:
            options, sizes = quality_options(info)
            if len(options) == 1:
                parsed["quality"] = "best"
            else:
                choice = choose(
                    "Which resolution? · estimated size", options, default=0
                )
                parsed["quality"] = "best" if choice == 0 else str(
                    sorted(sizes, reverse=True)[choice - 1]
                )
        parsed["bitrate"] = None
    else:
        parsed["quality"] = None
        if parsed["bitrate"] is None and fmt not in LOSSLESS_FORMATS:
            rates = ["320", "256", "192", "128"]
            notes = ["best quality", "great quality", "balanced", "smallest files"]
            duration = info.get("duration") or 0
            options = []
            for rate, note in zip(rates, notes):
                if duration:
                    size = int(float(duration) * int(rate) * 1000 / 8)
                    note = f"~{human_size(size)} · {note}"
                options.append((f"{rate} kbps", note))
            choice = choose("Which audio bitrate?", options, default=0)
            parsed["bitrate"] = rates[choice]
        elif parsed["bitrate"] is None:
            parsed["bitrate"] = "0"

    if not parsed.get("outdir"):
        parsed["outdir"] = str(
            Path(
                ask_text(
                    "Save downloads to",
                    str(parsed.get("outdir") or default_outdir()),
                )
            ).expanduser()
        )

    parsed["type"] = media_type
    return parsed


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------


EXAMPLES = """\
examples:
  mediacat https://youtu.be/dQw4w9WgXcQ
      choose Default or Customize, then download

  mediacat -d https://youtu.be/dQw4w9WgXcQ
      smart defaults, zero questions

  mediacat video mp4 1080p https://youtu.be/dQw4w9WgXcQ
      exact choices, zero questions

  mediacat audio mp3 320k https://soundcloud.com/...
      rip the audio only

  mediacat 720p https://vimeo.com/...
      only the resolution is fixed; the rest is asked

  mediacat --dir ~/Videos --list-formats <url>
      inspect what the site offers

flags can go anywhere: mediacat <url> -f mp4 -q 1080p -o ~/Videos
"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mediacat",
        description=f"{APP} — download video or audio from almost any link.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=EXAMPLES,
    )
    parser.add_argument(
        "tokens",
        nargs="*",
        metavar="[type] [format] [quality] <url>",
        help="link plus optional shortcuts (video/audio, mp4/mp3, 1080p/320k)",
    )
    parser.add_argument("-t", "--type", choices=["video", "audio"], help="media type")
    parser.add_argument("-f", "--format", help="container/format (mp4, webm, mkv, mp3, m4a, opus, wav, flac)")
    parser.add_argument("-q", "--quality", help="video height (1080p, 720p, 4k) or 'best'")
    parser.add_argument("-o", "--dir", dest="outdir", help="folder to save into (default: ~/Downloads)")
    parser.add_argument(
        "-d",
        "--defaults",
        action="store_true",
        help="skip every question and download with smart defaults",
    )
    parser.add_argument("-n", "--name", help="custom output name (template or filename)")
    parser.add_argument("--cookies", help="path to a cookies.txt file (for private/age-gated media)")
    parser.add_argument("--playlist", action="store_true", help="download the whole playlist")
    parser.add_argument("--metadata", action="store_true", help="embed title/artist metadata")
    parser.add_argument("--open", action="store_true", help="open the folder when finished")
    parser.add_argument("--json", action="store_true", help="machine-readable output, no prompts")
    parser.add_argument("-y", "--yes", action="store_true", help="never prompt; use defaults")
    parser.add_argument("--list-formats", action="store_true", help="show every format the site offers")
    parser.add_argument("--dry-run", action="store_true", help="print the download command, don't run it")
    parser.add_argument("--doctor", action="store_true", help="check your installation")
    parser.add_argument("--update", action="store_true", help="update yt-dlp")
    parser.add_argument("--no-color", action="store_true", help="disable colors")
    parser.add_argument("-v", "--verbose", action="store_true", help="show yt-dlp output on errors")
    parser.add_argument("--version", action="version", version=f"mediacat {VERSION}")
    return parser


def open_folder(path: Path) -> None:
    target = path if path.is_dir() else path.parent
    if sys.platform == "darwin":
        cmd = ["open", str(target)]
    elif os.name == "nt":
        cmd = ["explorer", str(target)]
    else:
        cmd = ["xdg-open", str(target)]
    try:
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        pass


def main(argv: list[str] | None = None) -> int:
    global _USE_COLOR
    enable_windows_ansi()
    parser = build_parser()
    args = parser.parse_args(argv)
    _USE_COLOR = (
        not args.no_color
        and sys.stdout.isatty()
        and os.environ.get("NO_COLOR") is None
        and os.environ.get("TERM") != "dumb"
    )

    if args.doctor:
        return doctor()
    if args.update:
        return update()

    try:
        parsed = parse_tokens(args.tokens)

        if args.type:
            parsed["type"] = args.type
        if args.format:
            fmt = parse_format(args.format)
            if not fmt:
                raise UsageError(f"Unknown format '{args.format}'. Try mp4, webm, mkv, mp3, m4a, opus, wav, flac.")
            parsed["format"] = fmt
        if args.quality:
            quality = parse_quality(args.quality)
            if not quality:
                raise UsageError(f"Unknown quality '{args.quality}'. Try 1080p, 720p, 4k, or best.")
            parsed["quality"] = quality
        if args.outdir:
            parsed["outdir"] = args.outdir
        validate(parsed)

        interactive = (
            not args.json
            and not args.yes
            and not args.defaults
            and sys.stdin.isatty()
            and (needs_answers(parsed) or not parsed["urls"])
        )

        if interactive:
            if running_in_background():
                raise MediaCatError(
                    "media cat is running in the background, so it can't ask questions.\n"
                    "Your link probably contains '&' and was split by the shell.\n"
                    "Quote the whole URL and run it again:\n"
                    '  mediacat audio mp3 192k "https://youtube.com/watch?v=…&list=…"'
                )
            print(amber(BANNER))

        if not parsed["urls"]:
            if not interactive:
                parser.print_help()
                print()
                raise UsageError("No link given. Pass a URL, e.g. mediacat https://youtu.be/…")
            try:
                url = input(f"  {bold('Paste a link')}  ").strip()
            except EOFError:
                url = ""
            if not url.strip():
                raise UsageError("No link given.")
            normalized = normalize_url(url.strip())
            if not normalized:
                raise UsageError(f"'{url.strip()}' doesn't look like a link.")
            parsed["urls"].append(normalized)

        # Probe once for the first link so we can show a title and real options.
        infos: dict[str, dict] = {}
        first = parsed["urls"][0]
        if args.list_formats and len(parsed["urls"]) > 1:
            raise UsageError("--list-formats takes one link at a time.")

        try:
            with Spinner("Reading the link…"):
                infos[first] = probe(
                    first, playlist=args.playlist, cookies=args.cookies
                )
        except MediaCatError:
            raise

        info = infos[first]
        if info.get("is_live"):
            raise MediaCatError("Live streams aren't supported yet. Try again once the stream has ended.")

        if args.list_formats:
            format_table(info)
            return 0

        if interactive:
            show_info(info)
            parsed = resolve_interactive(parsed, info, args)

        # Fill anything still missing with sensible defaults.
        media_type = infer_type(parsed) or source_type(info)
        parsed["type"] = media_type
        fmt = parsed["format"] or ("mp3" if media_type == "audio" else "mp4")
        parsed["format"] = fmt
        if media_type == "video":
            parsed["quality"] = parsed["quality"] or "best"
            parsed["bitrate"] = None
        else:
            parsed["quality"] = None
            parsed["bitrate"] = parsed["bitrate"] or (
                "0" if fmt in LOSSLESS_FORMATS else "320"
            )

        outdir = Path(parsed.get("outdir") or default_outdir()).expanduser()
        if not outdir.is_absolute():
            outdir = (Path.cwd() / outdir).resolve()
        try:
            outdir.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise MediaCatError(f"Can't create the save folder {outdir}: {exc}")
        if not os.access(outdir, os.W_OK):
            raise MediaCatError(f"Can't write to {outdir}. Pick another folder with --dir.")

        if args.defaults and not args.json:
            show_info(info)
            chosen = quality_text(
                media_type, parsed["quality"] or "best", parsed.get("bitrate") or "320"
            )
            size = estimate_size(
                info,
                media_type,
                parsed["quality"] or "best",
                parsed.get("bitrate") or "320",
            )
            print(
                f"  {dim('Defaults')}  {media_type.title()} · {fmt.upper()} · "
                f"{chosen}{size_hint(size)} · {pretty_path(outdir)}"
            )

        if not find_ffmpeg():
            install_hint = (
                "Windows: winget install Gyan.FFmpeg\n"
                "Or reinstall media cat to fetch a build."
                if IS_WINDOWS
                else "Linux:  sudo apt install ffmpeg\n"
                "macOS:  brew install ffmpeg\n"
                "Or reinstall media cat to fetch a static build."
            )
            raise MediaCatError(
                "ffmpeg is required to merge video+audio and convert audio.",
                hint=install_hint,
            )

        if interactive:
            quality_label = (
                QUALITY_NAMES.get(str(parsed["quality"]), f"{parsed['quality']}p")
                if media_type == "video" and parsed["quality"] != "best"
                else ("best available" if media_type == "video" else f"{parsed['bitrate']} kbps")
            )
            print()
            print(
                f"  {dim('Ready')}  {fmt.upper()} · {quality_label} · {dim(pretty_path(outdir))}"
            )
            print()

        results: list[dict] = []
        failures: list[str] = []

        for index, url in enumerate(parsed["urls"], 1):
            total_urls = len(parsed["urls"])
            if total_urls > 1:
                print(f"\n  {dim(f'[{index}/{total_urls}]')} {url}")

            if url not in infos:
                try:
                    with Spinner("Reading the link…"):
                        infos[url] = probe(
                            url, playlist=args.playlist, cookies=args.cookies
                        )
                except MediaCatError as exc:
                    failures.append(f"{url}: {exc}")
                    print(f"  {red('✖')} {exc}", file=sys.stderr)
                    continue

            try:
                result = run_download(
                    url,
                    media_type,
                    fmt,
                    parsed["quality"] or "best",
                    parsed["bitrate"] or "320",
                    outdir,
                    args,
                )
                results.append(result)
                if not args.json and not args.dry_run:
                    print_success(result)
            except MediaCatError as exc:
                failures.append(f"{url}: {exc}")
                print(f"\n  {red('✖')} {exc}", file=sys.stderr)

        if args.json:
            payload = {
                "ok": not failures,
                "downloads": [
                    {k: v for k, v in result.items() if k != "paths"}
                    for result in results
                ],
            }
            if failures:
                payload["errors"] = failures
            print(json.dumps(payload, indent=2, ensure_ascii=False))
        elif results and not results[-1].get("dry_run") and args.open:
            open_folder(Path(results[-1]["path"]))

        if failures:
            if not args.json:
                print(f"  {red('✖')} {len(failures)} download(s) failed.", file=sys.stderr)
            return 3
        return 0

    except UsageError as exc:
        clear_line()
        if args.json:
            print(json.dumps({"ok": False, "error": str(exc), "downloads": []}, indent=2))
        else:
            print(f"  {red('✖')} {exc}", file=sys.stderr)
        return 2
    except MediaCatError as exc:
        clear_line()
        if args.json:
            print(json.dumps({"ok": False, "error": str(exc), "downloads": []}, indent=2))
        else:
            print(f"  {red('✖')} {bold(str(exc).splitlines()[0])}", file=sys.stderr)
            for line in str(exc).splitlines()[1:]:
                print(f"    {dim(line)}", file=sys.stderr)
            if getattr(exc, "hint", None):
                for line in exc.hint.splitlines():
                    print(f"    {dim(line)}", file=sys.stderr)
        return 3
    except KeyboardInterrupt:
        clear_line()
        print(f"\n  {dim('Cancelled.')}")
        return 130


if __name__ == "__main__":
    sys.exit(main())
