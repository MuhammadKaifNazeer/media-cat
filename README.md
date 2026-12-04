# media cat

**Download anything. One command.**

![media cat landing page](assets/preview.png)

A tiny command-line downloader for the internet's media. Paste a YouTube, TikTok,
Instagram, X, SoundCloud — or any of yt-dlp's 1,000+ supported sites — link.
media cat asks what you want, downloads it, and tells you exactly where the file
was saved.

```
$ mediacat https://youtu.be/aqz-KE-bpKQ
  Big Buck Bunny · Blender Foundation · 10:34

? What do you want to download?  Video
? Which video format?            MP4
? Which resolution?              1080p · Full HD

  ↓ 100.0%  ████████████████████████  74.2 MB  6.1 MB/s
  ✔ Downloaded in 12.4s
  Saved to  ~/Downloads/Big Buck Bunny [aqz-KE-bpKQ].mp4
```

Or skip every question:

```bash
mediacat video mp4 1080p https://youtu.be/aqz-KE-bpKQ
mediacat audio mp3 320k https://soundcloud.com/...
```

---

## Install

### macOS & Linux

```bash
curl -fsSL https://muhammadkaifnazeer.github.io/media-cat/install.sh | bash
```

### Windows (native, no WSL)

In PowerShell:

```powershell
irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/install.ps1 | iex
```

The Windows script is fetched from `raw.githubusercontent.com` so PowerShell
receives it as text. The same file is also published at
`/install.ps1` on the site for manual download and local runs.

The installer is self-contained:

- checks Python 3.9+ (install it first with `winget install Python.Python.3.12`
  on Windows)
- creates a private virtualenv in `~/.local/share/mediacat/`
  (`%LOCALAPPDATA%\mediacat\` on Windows)
- installs `yt-dlp` into it
- installs the `mediacat` command to `~/.local/bin`
  (`%LOCALAPPDATA%\mediacat\bin\mediacat.cmd` on Windows)
- adds that folder to your `PATH` if needed
- fetches a static `ffmpeg` on Linux x86_64 and Windows if it's missing

Open a new terminal afterwards (or `source ~/.bashrc`), then run `mediacat`.
On Windows, open a new PowerShell window if `mediacat` is not found yet.

### Install from a clone

```bash
git clone https://github.com/MuhammadKaifNazeer/media-cat
cd media-cat
./install.sh
```

On Windows, run `.\install.ps1` from the cloned folder instead. If PowerShell
blocks local scripts, use `powershell -ExecutionPolicy Bypass -File .\install.ps1`.
The installer picks up the local `src/mediacat.py` automatically. Use `./install.sh
--no-ffmpeg` or `.\install.ps1 -NoFFmpeg` to skip the ffmpeg check.

### Requirements

| Tool | Why |
| --- | --- |
| Python 3.9+ | runs the CLI |
| yt-dlp | extracts and downloads media (bundled by the installer) |
| ffmpeg | merges video+audio, converts audio formats (bundled on Linux x86_64 and Windows) |

macOS: `brew install ffmpeg` if the installer can't find one.
Windows: the installer downloads a static build; `winget install Gyan.FFmpeg`
also works.

---

## Usage

### Interactive

```bash
mediacat <url>
```

1. media cat reads the link and shows the title, channel, and duration.
2. Pick **Default** or **Customize**.
3. **Default** immediately downloads Video · MP4 · best available (or Audio ·
   MP3 · 320 kbps for audio-only links) into `~/Downloads`.
4. **Customize** then asks for type, format, resolution/bitrate, and folder.
5. Watch the progress bar. The final path is printed when it's done.

Use `↑`/`↓` (or `j`/`k`, or the number keys) and `Enter`. `q` or `Ctrl+C`
cancels.

### Defaults, no questions

```bash
mediacat -d <url>
```

`-d`/`--defaults` skips the menu entirely: MP4 + best resolution for video,
MP3 + 320 kbps for audio-only links, saved to `~/Downloads`. Explicit arguments
still win:

```bash
mediacat -d video mp4 720p -o ~/Videos <url>
```

### One-liner

Anything you put in the command skips the matching question:

```bash
mediacat video mp4 1080p <url>      # nothing is asked
mediacat audio mp3 320k <url>       # audio, 320 kbps
mediacat 720p <url>                 # only resolution fixed
mediacat video <url>                # type fixed, format + resolution asked
```

Positional arguments are order-independent:

```bash
mediacat <url> 1080p mp4 video
mediacat mp4 video 1080p <url>
```

### Flags

```
-t, --type video|audio
-f, --format mp4|webm|mkv|mp3|m4a|opus|ogg|wav|flac|aac
-q, --quality 4320p|2160p|1440p|1080p|720p|480p|360p|best (also 4k, 2k, 1080p)
-d, --defaults              skip every question; smart video/audio defaults
-o, --dir PATH              save folder (default ~/Downloads)
-n, --name NAME             custom filename or yt-dlp template
    --cookies FILE          cookies.txt for private/age-gated media
    --playlist              download every item in a playlist
    --metadata              embed title/artist metadata
    --open                  open the folder when finished
    --list-formats          show every format the source offers
    --json                  machine-readable output, never prompts
-y, --yes                   use defaults instead of asking
    --dry-run               print the yt-dlp command, download nothing
    --doctor                check python, yt-dlp, ffmpeg, save folder
    --update                update yt-dlp
    --no-color              disable colors
-v, --verbose               show yt-dlp output when something fails
    --version
```

### Environment

| Variable | Effect |
| --- | --- |
| `MEDIACAT_DIR` | default save folder |
| `MEDIACAT_YTDLP` | path to a specific yt-dlp binary |
| `MEDIACAT_FFMPEG` | path to a specific ffmpeg binary |
| `MEDIACAT_HOME` | install location (default `~/.local/share/mediacat`, `%LOCALAPPDATA%\mediacat` on Windows) |
| `NO_COLOR` | disable colors |

### Scripting

```bash
mediacat --json video mp4 720p <url>
```

```json
{
  "ok": true,
  "downloads": [
    {
      "url": "https://…",
      "path": "/home/you/Downloads/Title [id].mp4",
      "elapsed": 12.4,
      "bytes": 77823904,
      "type": "video",
      "format": "mp4",
      "quality": "720",
      "bitrate": "320"
    }
  ]
}
```

Exit codes: `0` success, `1` environment problem, `2` bad arguments, `3`
download/probe failure, `130` cancelled.

---

## Project layout

```
media-cat/
├── src/mediacat.py        # the CLI (single file, standard library only)
├── tests/                 # unit tests (no network, no yt-dlp)
├── scripts/
│   ├── serve.sh           # preview the landing page
│   ├── uninstall.sh       # remove the app and PATH entry (macOS/Linux)
│   └── uninstall.ps1      # remove the app and PATH entry (Windows)
├── index.html             # landing page served by GitHub Pages
├── assets/                # page CSS, JS, favicon, preview image
├── install.sh             # public installer, served at /install.sh
├── install.ps1            # Windows installer (also served at /install.ps1)
├── README.md
└── LICENSE
```

`install.sh` stays at the repository root so the published one-liner keeps a
stable `/install.sh` URL.

---

## How it works

`src/mediacat.py` is a single-file Python program with no dependencies beyond
the standard library. It shells out to `yt-dlp` for extraction/downloading and
to `ffmpeg` for merging and conversion.

- Reads metadata with `yt-dlp --dump-single-json` (once per link).
- Shows only the resolutions the source actually offers, with size estimates.
- Builds a format selector that prefers MP4/H.264 + AAC for compatibility,
  caps the height, and falls back to any stream the site has.
- Parses yt-dlp's progress template into a live bar.
- Uses `--print after_move:filepath` to report the exact saved path (with a
  newest-file fallback).
- Cancels the child process cleanly on `Ctrl+C`.

The installer creates a private venv so media cat never fights with system
Python packages. `~/.local/bin/mediacat` is a three-line shell wrapper around
that venv.

---

## The website

`index.html` and `assets/` are a dependency-free static landing page. It
contains the install command, an animated terminal demo, the command cheat
sheet, and the FAQ.

```bash
./scripts/serve.sh          # http://127.0.0.1:8080
```

Test the real install flow from the local server:

```bash
curl -fsSL http://127.0.0.1:8080/install.sh | bash
```

### Hosting

The page and installer are live at
<https://muhammadkaifnazeer.github.io/media-cat/>, served from the `main`
branch by GitHub Pages. The install commands are:

```bash
curl -fsSL https://muhammadkaifnazeer.github.io/media-cat/install.sh | bash
```

```powershell
irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/install.ps1 | iex
```

When the installer is piped, it downloads `mediacat.py` from
`https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main`
(override with `MEDIACAT_RAW_BASE`).

To use a custom domain, point it at the Pages site and replace the install URL
in `index.html` (two places), `README.md`, `src/mediacat.py`, and `install.sh`.

If the site is only local, use the local server command above — it works the
same way.

---

## Uninstall

macOS / Linux:

```bash
./scripts/uninstall.sh
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/scripts/uninstall.ps1 | iex
```

This removes `~/.local/share/mediacat`, the `~/.local/bin/mediacat` wrapper, and
the `media cat` PATH block from your shell rc file (or
`%LOCALAPPDATA%\mediacat` and its PATH entry on Windows). Downloads are never
touched.

---

## Troubleshooting

**"yt-dlp is not installed"** — run the installer, or
`python3 -m pip install --user yt-dlp`.

**"ffmpeg is required"** — Linux: `sudo apt install ffmpeg`; macOS:
`brew install ffmpeg`; Windows: `winget install Gyan.FFmpeg`.

**The command stops with `[1]+ Stopped`, or says it is running in the
background** — the shell split your link at an unquoted `&` (common with
playlists and radio links). Wrap the whole URL in quotes:

```bash
mediacat audio mp3 192k "https://youtube.com/watch?v=…&list=…"
```

If an old job is still stopped, clear it with `kill %1`.

**YouTube asks for verification** — YouTube occasionally blocks datacenter or
fresh IPs. Retry, update yt-dlp (`mediacat --update`), or pass
`--cookies ~/cookies.txt` exported from a logged-in browser.

**A site stopped working** — run `mediacat --update`; yt-dlp ships fixes
constantly.

**Want to see the command** — `mediacat --dry-run …` prints the exact yt-dlp
invocation.

**Colors look wrong** — `--no-color`, or set `NO_COLOR=1`.

---

## Legal

media cat is a front-end for yt-dlp. Download only media you own or have
permission to save, and respect each site's terms of service and applicable
copyright law. The authors aren't responsible for how you use it.

## License

MIT © 2026 Muhammad Kaif Nazeer
