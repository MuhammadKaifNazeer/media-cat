# media cat

**Download anything. One command.**

![media cat landing page](assets/preview.png)

A tiny command-line downloader for the internet's media. Paste a YouTube, TikTok,
Instagram, X, SoundCloud — or any of yt-dlp's 1,000+ supported sites — link.
media cat asks what you want, downloads it, and tells you exactly where the file
was saved.

```
$ mediacat "https://youtu.be/XbhecuoEgxs?si=rMZCPP5ByfPZsD2i"
  Kung Fu Panda | Who Are You · Khaled Osman · 6:05

? How do you want to download?  Default
  Video · MP4 · best available · ~178.9 MB · ~/Downloads

  ↓ 100.0%  ████████████████████████  178.9 MB  14.4 MB/s
  ✔ Downloaded in 12.4s
  Saved to  ~/Downloads/Kung Fu Panda | Who Are You [XbhecuoEgxs].mp4
```

Or skip every question:

```bash
mediacat video mp4 1080p "https://youtu.be/XbhecuoEgxs?si=rMZCPP5ByfPZsD2i"
mediacat audio mp3 320k "https://soundcloud.com/..."
```

---

## Install

```bash
npm i -g mediacat
```

That's it. media cat works on **macOS, Linux and Windows** — natively, with no
extra runtime or platform-specific installer.

Prefer to keep it inside a project? Install it locally and run the binary from
`node_modules/.bin`:

```bash
npm i mediacat
npx mediacat "<url>"
```

What the package handles for you:

- **Node 18+** is the only requirement.
- **ffmpeg** is bundled and installed by npm.
- **yt-dlp** is downloaded once on the first run (about 40 MB) and kept in a
  small cache outside the package.
- `mediacat` is added to your PATH by npm.

Check it:

```bash
mediacat --version
mediacat --doctor
```

Update the bundled downloader whenever a site changes:

```bash
mediacat --update
```

To remove it:

```bash
npm uninstall -g mediacat
```

Downloads are never touched. You can also delete the small yt-dlp cache:
`~/.cache/mediacat` on Linux, `~/Library/Caches/mediacat` on macOS, or
`%LOCALAPPDATA%\mediacat` on Windows.

### Requirements

| Tool | Why |
| --- | --- |
| Node.js 18.17+ | runs the CLI |
| ffmpeg | bundled by the npm package; merges video+audio and converts audio |
| yt-dlp | downloaded automatically on the first run; extracts and downloads media |

The standalone yt-dlp builds are used on every platform.

---

## Usage

### Interactive

```bash
mediacat "<url>"
```

1. media cat reads the link and shows the title, channel, and duration.
2. Pick **Default** or **Customize**.
3. **Default** immediately downloads Video · MP4 · best available (or Audio ·
   MP3 · 320 kbps for audio-only links) into `~/Downloads`.
4. **Customize** then asks for type, format, resolution/bitrate, and folder.
5. Watch the progress bar. The final path is printed when it's done.

The Default row shows the estimated size before you choose it. Use `↑`/`↓`
(or `j`/`k`, or the number keys) and `Enter`. `q` or `Ctrl+C` cancels.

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

### One-liner

Anything you put in the command skips the matching question:

```bash
mediacat video mp4 1080p "<url>"      # nothing is asked
mediacat audio mp3 320k "<url>"       # audio, 320 kbps
mediacat 720p "<url>"                 # only resolution fixed
mediacat video "<url>"                # type fixed, format + resolution asked
```

Quotes around the URL prevent a shell from splitting links that contain `&`.

Positional arguments are order-independent:

```bash
mediacat "<url>" 1080p mp4 video
mediacat mp4 video 1080p "<url>"
```

### Batch downloads

Pass several links in one quoted argument, separated by commas:

```bash
mediacat "https://example.com/a.mp4, https://example.com/b.mp4, https://example.com/c.mp4"
```

Each link is read and downloaded in order using the same type, format, quality
and folder. Combine it with `-d` to skip every question:

```bash
mediacat -d "https://example.com/a.mp4, https://example.com/b.mp4"
```

A link that contains a comma inside its own query string is still treated as
one URL when the text after the comma doesn't look like another link. To
download every item inside one link, use `--playlist`.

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
    --doctor                check node, yt-dlp, ffmpeg, save folder
    --update                download the latest yt-dlp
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
| `MEDIACAT_HOME` | yt-dlp cache location |
| `NO_COLOR` | disable colors |

### Scripting

```bash
mediacat --json video mp4 720p "<url>"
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

## How it works

`src/mediacat.js` is a dependency-light Node CLI. It shells out to a standalone
`yt-dlp` binary and to the static `ffmpeg` bundled by the npm package.

- Reads metadata with `yt-dlp --dump-single-json` (once per link).
- Shows only the resolutions the source actually offers, with size estimates.
- Builds a format selector that prefers MP4/H.264 + AAC for compatibility,
  caps the height, and falls back to any stream the site has.
- Parses yt-dlp's progress template into a live bar, with a spinner before the
  first byte arrives.
- Uses `--print after_move:filepath` to report the exact saved path.
- Cancels the child process cleanly on `Ctrl+C`.
- Downloads yt-dlp's platform build on first use, so the CLI has no runtime
  dependency beyond Node. `ffmpeg-static` supplies the video/audio toolchain on
  install.

---

## Project layout

```
media-cat/
├── package.json           # npm package + bin entry
├── src/mediacat.js        # the Node CLI
├── test/                  # unit tests (node:test, no network)
├── assets/                # page CSS, JS, favicon, preview image
├── index.html             # landing page served by GitHub Pages
├── scripts/serve.mjs      # preview the landing page
├── README.md
└── LICENSE
```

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

### Releasing to npm

```bash
npm login
npm publish
```

The package is named `mediacat` and is published publicly. Bump `version` in
`package.json` first. CI runs the tests on Linux, macOS and Windows before a
release.

---

## The website

`index.html` and `assets/` are a dependency-free static landing page. It
contains the npm install command, an animated terminal demo, the command cheat
sheet, and the FAQ.

```bash
node scripts/serve.mjs      # http://127.0.0.1:8080
```

The page is live at <https://muhammadkaifnazeer.github.io/media-cat/>, served
from the `main` branch by GitHub Pages.

---

## Troubleshooting

**`npm i -g mediacat` fails while downloading ffmpeg** — the npm package
uses `ffmpeg-static`, which downloads the platform build during install. Check
your connection or proxy, then retry. You can also set `MEDIACAT_FFMPEG` to an
existing ffmpeg binary after installing.

**The first run seems slow** — that's the one-time yt-dlp download (about 40 MB).
Later runs start immediately. `mediacat --doctor` shows whether it is cached.

**A site stopped working** — run `mediacat --update`; yt-dlp ships fixes
constantly.

**YouTube asks for verification** — YouTube occasionally blocks datacenter or
fresh IPs. Retry, update yt-dlp (`mediacat --update`), or pass
`--cookies ~/cookies.txt` exported from a logged-in browser.

**The command stops with `[1]+ Stopped`, or says it is running in the
background** — the shell split your link at an unquoted `&` (common with
playlists and radio links). Wrap the whole URL in quotes:

```bash
mediacat audio mp3 192k "https://youtube.com/watch?v=…&list=…"
```

If an old job is still stopped, clear it with `kill %1`.

**Want to see the command** — `mediacat --dry-run …` prints the exact yt-dlp
invocation.

**Colors look wrong** — `--no-color`, or set `NO_COLOR=1`.

**`mediacat: command not found` after a global install** — npm's global bin
folder is not on your PATH. Run `npm bin -g` (or `npm prefix -g`) and add that
folder, then open a new terminal.

---

## Legal

media cat is a front-end for yt-dlp. Download only media you own or have
permission to save, and respect each site's terms of service and applicable
copyright law. The authors aren't responsible for how you use it.

## License

MIT © 2026 Muhammad Kaif Nazeer
