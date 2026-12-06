# media cat

**Download anything. One command.**

[![npm version](https://img.shields.io/npm/v/mediacat?color=ffb347&label=npm)](https://www.npmjs.com/package/mediacat)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18.17-7ae3a0)](https://nodejs.org/)
[![License](https://img.shields.io/badge/license-MIT-93bbff)](https://github.com/MuhammadKaifNazeer/media-cat/blob/main/LICENSE)

A tiny command-line downloader for the internet's media. Paste a YouTube, TikTok,
Instagram, X, SoundCloud — or any of yt-dlp's 1,000+ supported sites — link.
media cat asks what you want, downloads it, and tells you exactly where the file
was saved.

[![media cat terminal demo](https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/assets/preview.png)](https://muhammadkaifnazeer.github.io/media-cat/)

**Website:** <https://muhammadkaifnazeer.github.io/media-cat/>\
**Documentation:** <https://muhammadkaifnazeer.github.io/media-cat/docs/>\
**Current release:** `2.2.0`

---

## Features

- **1,000+ sites** — YouTube, TikTok, Instagram, X, Reddit, Vimeo, SoundCloud,
  Twitch, Facebook and anything else yt-dlp can read.
- **Video or audio** — MP4, WEBM, MKV, MP3, M4A, OPUS, OGG, WAV, FLAC, AAC.
- **Real choices** — actual resolutions, bitrates and size estimates, not a
  single “best quality” mystery.
- **Interactive or zero-question** — answer three prompts, or put every answer
  in the command.
- **Batch downloads** — separate links with commas to download them in order.
- **Playlists** — add `--playlist` to download every item, with one resolution
  choice for the whole list.
- **Bundled tools** — ffmpeg ships with the package and yt-dlp downloads itself
  on the first run. Node is the only prerequisite.
- **Scriptable** — `--json` prints one machine-readable report.
- **Local and private** — no account, no ads, no uploads.

---

## Install

```bash
npm i -g mediacat
```

That is the whole setup. media cat works on **macOS, Linux and Windows** —
natively, with no extra runtime or platform-specific installer.

Prefer to keep it inside a project? Install it locally and run the binary
through `npx`:

```bash
npm i mediacat
npx mediacat "<url>"
```

Check the install and the tools it will use:

```bash
mediacat --version
mediacat --doctor
```

Update the bundled downloader whenever a site changes:

```bash
mediacat --update
```

Remove it with:

```bash
npm uninstall -g mediacat
```

Downloads are never touched. The small yt-dlp cache can be removed separately:
`~/.cache/mediacat` on Linux, `~/Library/Caches/mediacat` on macOS, or
`%LOCALAPPDATA%\mediacat` on Windows.

### Requirements

| Tool           | Why                                                                     |
| -------------- | ----------------------------------------------------------------------- |
| Node.js 18.17+ | runs the CLI                                                            |
| ffmpeg         | bundled by the npm package; merges video + audio and converts audio     |
| yt-dlp         | downloaded automatically on the first run; extracts and downloads media |

`ffmpeg-static` supplies the platform build during install. A standalone yt-dlp
build is used on every platform.

---

## Quick start

### Interactive

```bash
mediacat "<url>"
```

1. media cat reads the link and shows the title, channel and duration.
2. Pick **Default** or **Customize**.
3. **Default** downloads Video · MP4 · 1080p (or Audio · MP3 · 320 kbps for
   audio-only links) into `~/Downloads`, showing the real resolution, estimated
   size and destination first.
4. **Customize** asks for type, format, resolution or bitrate, and folder. The
   folder prompt is pre-filled with `~/Downloads` — press Enter to keep it or
   type any other path.
5. Watch the progress bar. The final path is printed when it is done.

The Default row shows the actual resolution, estimated size and folder before
you choose it. Use `↑`/`↓` (or `j`/`k`, or the number keys) and `Enter`. `q` or
`Ctrl+C` cancels.

If a file with the same name already exists, media cat asks whether to download
it again as `Title [id] (1).mp4` or skip it. It never silently overwrites a file.

### Defaults, no questions

```bash
mediacat -d "<url>"
```

`-d`/`--defaults` skips the menu entirely: MP4 + best resolution for video,
MP3 + 320 kbps for audio-only links, saved to `~/Downloads`. Explicit arguments
still win:

```bash
mediacat -d video mp4 720p -o ~/Videos "<url>"
```

`-y`/`--yes` also never prompts and uses the same defaults.

### One-liners

Anything you put in the command skips the matching question:

```bash
mediacat video mp4 1080p "<url>"      # nothing is asked
mediacat audio mp3 320k "<url>"       # audio, 320 kbps
mediacat 720p "<url>"                 # only the resolution is fixed
mediacat video "<url>"                # type fixed; format and quality asked
```

Positional arguments are order-independent:

```bash
mediacat "<url>" 1080p mp4 video
mediacat mp4 video 1080p "<url>"
```

Quotes around the URL prevent a shell from splitting links that contain `&`.

### Batch downloads

Pass several links in one quoted argument, separated by commas:

```bash
mediacat "https://example.com/a.mp4, https://example.com/b.mp4, https://example.com/c.mp4"
```

Each link is read and downloaded in order with the same type, format, quality
and folder. Combine it with `-d` to skip every question:

```bash
mediacat -d "https://example.com/a.mp4, https://example.com/b.mp4"
```

If a download fails, media cat reports it and continues with the rest. The final
exit code is `3` if any download failed. A link that contains a comma inside its
own query string stays one URL when the text after the comma is not another
link.

### Playlist downloads

A playlist link downloads one item by default. Add `--playlist` to download
every item instead:

```bash
mediacat --playlist "https://www.youtube.com/playlist?list=…"
mediacat -d --playlist "https://www.youtube.com/playlist?list=…"
mediacat video mp4 1080p --playlist "https://www.youtube.com/watch?v=…&list=…"
```

Quote playlist links — they almost always contain `&`.

- The **Default** flow picks the best available quality for every item.
- **Customize** lists the resolutions available across the whole playlist (for
  example 1080p, 720p and 480p); the chosen height is used wherever it exists.
- Every item is downloaded on its own, so a failure or a skip does not stop the
  remaining items.
- Existing files are handled per item: download again as `Title [id] (1).mp4`
  or skip, without touching the rest of the playlist.

---

## Formats and quality

### Video

| Format | Best for                                                |
| ------ | ------------------------------------------------------- |
| `mp4`  | plays everywhere; prefers H.264 video + AAC audio       |
| `webm` | smaller files; prefers VP9 video + Opus audio           |
| `mkv`  | keeps the best streams the site offers in one container |

### Audio

| Format | Notes                                           |
| ------ | ----------------------------------------------- |
| `mp3`  | plays everywhere; default for audio-only links  |
| `m4a`  | AAC in an MP4 container; good for Apple devices |
| `opus` | small files, excellent quality                  |
| `ogg`  | open format                                     |
| `wav`  | uncompressed and large                          |
| `flac` | lossless and large                              |
| `aac`  | efficient, good quality                         |

### Resolution

Video quality is a **maximum height**, so `720p` downloads 720p or lower and
never upscales. `best` lets yt-dlp choose the highest stream available. Aliases
such as `4k`, `2k`, `fhd`, `hd` and `sd` are accepted.

| You can write                      | Height            |
| ---------------------------------- | ----------------- |
| `4320p`, `8k`                      | 4320              |
| `2160p`, `4k`, `uhd`               | 2160              |
| `1440p`, `2k`, `qhd`               | 1440              |
| `1080p`, `fhd`, `fullhd`           | 1080              |
| `720p`, `hd`                       | 720               |
| `480p`, `sd`                       | 480               |
| `360p`, `240p`, `144p`             | 360, 240, 144     |
| `best`, `max`, `highest`, `source` | highest available |

### Audio bitrate

Use a `k` or `kbps` suffix: `320k`, `256k`, `192k`, `128k`, `96k`, `64k`.
Values from `32` to `512` kbps are accepted. For lossy formats the bitrate is
passed to ffmpeg; for `wav` and `flac` it is ignored.

---

## Options

Flags can go before or after the link.

| Option                      | What it does                                                            |
| --------------------------- | ----------------------------------------------------------------------- |
| `-t, --type video or audio` | set the media type                                                      |
| `-f, --format FORMAT`       | `mp4`, `webm`, `mkv`, `mp3`, `m4a`, `opus`, `ogg`, `wav`, `flac`, `aac` |
| `-q, --quality QUALITY`     | video height (`1080p`, `720p`, `4k`) or `best`                          |
| `-d, --defaults`            | skip every question and use smart defaults                              |
| `-y, --yes`                 | never prompt; use defaults                                              |
| `-o, --dir PATH`            | folder to save into (default `~/Downloads`)                             |
| `-n, --name NAME`           | custom filename or yt-dlp template                                      |
| `--cookies FILE`            | a `cookies.txt` file for private or age-gated media                     |
| `--playlist`                | download every item in a playlist                                       |
| `--metadata`                | embed title, artist and other metadata                                  |
| `--open`                    | open the folder when finished                                           |
| `--json`                    | machine-readable output; never prompts                                  |
| `--list-formats`            | show every format the source offers (one link at a time)                |
| `--dry-run`                 | print the yt-dlp command and download nothing                           |
| `--doctor`                  | check Node, yt-dlp, ffmpeg and the save folder                          |
| `--update`                  | download the latest yt-dlp                                              |
| `--no-color`                | disable colours                                                         |
| `-v, --verbose`             | show yt-dlp output when something fails                                 |
| `-h, --help`                | show the built-in help                                                  |
| `--version`                 | print the version                                                       |

`--dry-run` still reads the link so it can build the right selector; it prints
the exact yt-dlp command instead of starting the download.

---

## Output and naming

Files go to `~/Downloads` by default (`%USERPROFILE%\Downloads` on Windows).
Change it with `-o`/`--dir` or the `MEDIACAT_DIR` environment variable:

```bash
mediacat -o ~/Videos "<url>"
mediacat -d -o "/Volumes/Media" "<url>"
```

The default filename is `Title [id].ext`. Override it with `-n`/`--name`:

```bash
mediacat -n "holiday-clip" "<url>"          # holiday-clip.mp4
mediacat -n "%(title)s.%(ext)s" "<url>"     # a yt-dlp template
```

If the name contains `%(`, media cat treats it as a full yt-dlp output template.
Otherwise it strips a recognised media extension and appends the real one.

Useful finishing touches:

```bash
mediacat --metadata "<url>"   # embed title, artist and other tags
mediacat --open "<url>"       # open the folder when the download ends
```

The exact saved path is printed at the end and returned as `path` in JSON.

If a target file already exists, media cat never overwrites it. Choose **Download
again** to save the next free name (`video.mp4` → `video (1).mp4` → `video (2).mp4`)
or **Skip** to keep the original. Playlist items and audio downloads follow the
same rule.

---

## Environment

| Variable          | Effect                           |
| ----------------- | -------------------------------- |
| `MEDIACAT_DIR`    | default save folder              |
| `MEDIACAT_YTDLP`  | path to a specific yt-dlp binary |
| `MEDIACAT_FFMPEG` | path to a specific ffmpeg binary |
| `MEDIACAT_HOME`   | yt-dlp cache location            |
| `NO_COLOR`        | disable colours                  |

```bash
MEDIACAT_DIR=~/Videos mediacat "<url>"
NO_COLOR=1 mediacat --doctor
```

---

## Scripting

```bash
mediacat --json video mp4 720p "<url>"
```

```json
{
  "ok": true,
  "downloads": [
    {
      "url": "https://example.com/video",
      "path": "/home/you/Downloads/Title [id].mp4",
      "elapsed": 12.4,
      "bytes": 77823904,
      "type": "video",
      "format": "mp4",
      "quality": "720",
      "bitrate": null
    }
  ]
}
```

Batch downloads add one object per URL to `downloads`. If something fails, `ok`
is `false` and an `errors` array explains what happened.

### Exit codes

| Code  | Meaning                                                 |
| ----- | ------------------------------------------------------- |
| `0`   | success                                                 |
| `1`   | environment problem (missing ffmpeg, unwritable folder) |
| `2`   | bad arguments                                           |
| `3`   | download or probe failure                               |
| `130` | cancelled with `Ctrl+C`                                 |

---

## How it works

`src/mediacat.js` is a dependency-light Node CLI. It shells out to a standalone
`yt-dlp` binary and to the static `ffmpeg` bundled by the npm package.

- Reads metadata with `yt-dlp --dump-single-json` once per link.
- Shows only the resolutions the source actually offers, with size estimates.
- For playlists, aggregates the available heights across every entry and applies
  the chosen height to each item.
- Builds a format selector that prefers MP4/H.264 + AAC for compatibility, caps
  the height, and falls back to any stream the site has.
- Never overwrites an existing file; offers the next free `(1)`, `(2)`, … name or
  skips the item.
- Parses yt-dlp's progress template into a live bar, with a spinner before the
  first byte arrives.
- Uses `--print after_move:filepath` to report the exact saved path.
- Cancels the child process cleanly on `Ctrl+C`.
- Downloads yt-dlp on first use, so the CLI has no runtime dependency beyond
  Node. `ffmpeg-static` supplies the video and audio toolchain on install.

---

## Troubleshooting

**A site stopped working** — run `mediacat --update`; yt-dlp ships fixes
constantly.

**YouTube asks for verification** — retry, update yt-dlp, or pass
`--cookies ~/cookies.txt` exported from a logged-in browser.

**The first run seems slow** — that is the one-time yt-dlp download. Later runs
start immediately. `mediacat --doctor` shows whether it is cached.

**The command stops with `[1]+ Stopped`** — the shell split your link at an
unquoted `&` (common with playlists and radio links). Wrap the whole URL in
quotes:

```bash
mediacat audio mp3 192k "https://youtube.com/watch?v=…&list=…"
```

**`mediacat: command not found` after a global install** — npm's global bin
folder is not on your `PATH`. Run `npm prefix -g` and add its `bin` folder, then
open a new terminal.

**The npm install failed while downloading ffmpeg** — `ffmpeg-static` fetches
the platform build during install. Check your connection or proxy, then retry.
You can also set `MEDIACAT_FFMPEG` to an existing ffmpeg binary.

**A live stream will not download** — live streams are not supported yet. Try
again after the stream ends.

**The wrong file was downloaded** — run `mediacat --list-formats "<url>"` to see
what the source actually offers. For playlists, media cat downloads one item by
default; add `--playlist` for all of them.

**Want to see the exact command** — `mediacat --dry-run …` prints the full
yt-dlp invocation.

**Colors look wrong** — use `--no-color`, or set `NO_COLOR=1`.

---

## Development

```bash
git clone https://github.com/MuhammadKaifNazeer/media-cat
cd media-cat
npm install
npm test
node src/mediacat.js --version
```

Run the local CLI exactly like the installed one:

```bash
npm link
mediacat --version
```

Build the package tarball without publishing:

```bash
npm pack --dry-run
```

### Website and docs

The landing page and docs are dependency-free static files.

```bash
npm run serve        # http://127.0.0.1:8080
npm run build:docs   # render docs/content.mdx into docs/index.html
```

- `index.html` — landing page.
- `assets/` — shared CSS, JavaScript, favicon and preview image.
- `docs/content.mdx` — the single-page documentation source.
- `docs/index.html` — generated docs page, served by GitHub Pages.

The site is live at <https://muhammadkaifnazeer.github.io/media-cat/> and the docs
at <https://muhammadkaifnazeer.github.io/media-cat/docs/>.

### Project layout

```text
media-cat/
├── package.json           # npm package + bin entry
├── src/mediacat.js        # the Node CLI
├── test/                  # unit tests (node:test, no network)
├── index.html             # landing page
├── docs/                  # documentation source + generated page
├── assets/                # shared CSS, JS, favicon, preview image
├── scripts/serve.mjs      # preview the site
├── scripts/build-docs.mjs # render MDX into docs/index.html
├── README.md
└── LICENSE
```

---

## Legal

media cat is a front-end for yt-dlp. Download only media you own or have
permission to save, and respect each site's terms of service and applicable
copyright law. The authors are not responsible for how you use it.

## License

MIT © 2026 Muhammad Kaif Nazeer
