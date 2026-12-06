"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");

const mc = require("../src/mediacat.js");

test("humanSize", () => {
  assert.equal(mc.humanSize(0), "—");
  assert.equal(mc.humanSize(512), "512 B");
  assert.equal(mc.humanSize(1536), "1.5 KB");
  assert.equal(mc.humanSize(345_300_000), "329.3 MB");
});

test("humanDuration and ETA", () => {
  assert.equal(mc.humanDuration(19), "0:19");
  assert.equal(mc.humanDuration(634), "10:34");
  assert.equal(mc.humanDuration(3723), "1:02:03");
  assert.equal(mc.humanEta(65), "1:05");
  assert.equal(mc.humanEta(-2), "--:--");
  assert.equal(mc.formatEta("01:02"), "1:02");
  assert.equal(mc.formatEta("00:00"), "0:00");
  assert.equal(mc.formatEta("unknown"), "--:--");
});

test("URL normalization", () => {
  assert.equal(mc.normalizeUrl("https://youtu.be/x"), "https://youtu.be/x");
  assert.equal(mc.normalizeUrl("youtu.be/x"), "https://youtu.be/x");
  assert.equal(
    mc.normalizeUrl("www.example.com/watch?v=1"),
    "https://www.example.com/watch?v=1",
  );
  assert.equal(mc.normalizeUrl("not a link"), null);
});

test("format, quality and bitrate aliases", () => {
  assert.equal(mc.parseFormat(".MP4"), "mp4");
  assert.equal(mc.parseFormat("mpeg4"), "mp4");
  assert.equal(mc.parseFormat("mp3"), "mp3");
  assert.equal(mc.parseFormat("zip"), null);
  assert.equal(mc.parseQuality("4k"), "2160");
  assert.equal(mc.parseQuality("FHD"), "1080");
  assert.equal(mc.parseQuality("1080p"), "1080");
  assert.equal(mc.parseQuality("best"), "best");
  assert.equal(mc.parseQuality("99p"), null);
  assert.equal(mc.parseBitrate("320k"), "320");
  assert.equal(mc.parseBitrate("192 kbps"), "192");
  assert.equal(mc.parseBitrate("999k"), null);
});

test("parseTokens collects shortcuts and URLs", () => {
  const parsed = mc.parseTokens(["video", "mp4", "1080p", "youtu.be/x"]);
  assert.deepEqual(parsed.urls, ["https://youtu.be/x"]);
  assert.equal(parsed.type, "video");
  assert.equal(parsed.format, "mp4");
  assert.equal(parsed.quality, "1080");
  assert.equal(parsed.bitrate, null);
});

test("parseTokens splits comma-separated URLs", () => {
  const parsed = mc.parseTokens([
    "video",
    "mp4",
    "720p",
    "https://example.com/a.mp4, https://example.com/b.mp4,https://example.com/c.mp4",
  ]);
  assert.deepEqual(parsed.urls, [
    "https://example.com/a.mp4",
    "https://example.com/b.mp4",
    "https://example.com/c.mp4",
  ]);
  assert.equal(parsed.type, "video");
  assert.equal(parsed.format, "mp4");
  assert.equal(parsed.quality, "720");
});

test("parseTokens normalizes comma-separated bare URLs", () => {
  const parsed = mc.parseTokens(["youtu.be/a, www.example.com/b"]);
  assert.deepEqual(parsed.urls, [
    "https://youtu.be/a",
    "https://www.example.com/b",
  ]);
});

test("parseTokens keeps a single URL containing a comma intact", () => {
  const parsed = mc.parseTokens(["https://example.com/watch?v=1,2"]);
  assert.deepEqual(parsed.urls, ["https://example.com/watch?v=1,2"]);
});

test("parseArgs keeps a comma-separated URL argument together", () => {
  const opts = mc.parseArgs([
    "-d",
    "https://example.com/a.mp4, https://example.com/b.mp4",
  ]);
  assert.deepEqual(opts.tokens, [
    "https://example.com/a.mp4, https://example.com/b.mp4",
  ]);
  assert.deepEqual(mc.parseTokens(opts.tokens).urls, [
    "https://example.com/a.mp4",
    "https://example.com/b.mp4",
  ]);
});

test("parseTokens rejects conflicting values", () => {
  assert.throws(() => mc.parseTokens(["mp4", "mp3"]), /Conflicting format/);
  assert.throws(() => mc.parseTokens(["320k", "192k"]), /Conflicting bitrate/);
});

test("type inference and validation", () => {
  assert.equal(
    mc.inferType({ type: null, format: "mp3", quality: null, bitrate: null }),
    "audio",
  );
  assert.equal(
    mc.inferType({ type: null, format: null, quality: "1080", bitrate: null }),
    "video",
  );
  assert.equal(
    mc.inferType({ type: null, format: null, quality: null, bitrate: "320" }),
    "audio",
  );
  assert.throws(
    () =>
      mc.validate({
        type: "audio",
        format: "mp4",
        quality: null,
        bitrate: null,
      }),
    /video format/,
  );
  assert.throws(
    () =>
      mc.validate({
        type: "video",
        format: "mp3",
        quality: null,
        bitrate: null,
      }),
    /audio format/,
  );
  assert.throws(
    () =>
      mc.validate({
        type: "audio",
        format: "mp3",
        quality: "1080",
        bitrate: null,
      }),
    /only applies to video/,
  );
});

const sampleInfo = {
  title: "Sample",
  duration: 10,
  formats: [
    {
      format_id: "140",
      ext: "m4a",
      vcodec: "none",
      acodec: "mp4a",
      filesize: 1_000_000,
    },
    {
      format_id: "137",
      ext: "mp4",
      vcodec: "avc1",
      acodec: "none",
      width: 1920,
      height: 1080,
      filesize: 10_000_000,
    },
    {
      format_id: "136",
      ext: "mp4",
      vcodec: "avc1",
      acodec: "none",
      width: 1280,
      height: 720,
      filesize: 5_000_000,
    },
    {
      format_id: "18",
      ext: "mp4",
      vcodec: "avc1",
      acodec: "mp4a",
      width: 640,
      height: 360,
      filesize: 2_000_000,
    },
  ],
};

test("heightSizes combines video and audio streams", () => {
  const sizes = mc.heightSizes(sampleInfo);
  assert.equal(sizes.get(1080).size, 11_000_000);
  assert.equal(sizes.get(1080).width, 1920);
  assert.equal(sizes.get(720).size, 6_000_000);
  assert.equal(sizes.get(360).size, 2_000_000);
});

test("estimateSize for video, audio and unknown audio", () => {
  assert.equal(mc.estimateSize(sampleInfo, "video"), 11_000_000);
  assert.equal(mc.estimateSize(sampleInfo, "video", "720"), 6_000_000);
  assert.equal(mc.estimateSize(sampleInfo, "audio", "best", "320"), 400_000);
  assert.equal(mc.estimateSize({ formats: [] }, "audio", "best", "320"), 0);
  assert.equal(
    mc.estimateSize(
      { formats: [{ vcodec: "none", acodec: "mp3", filesize: 1234 }] },
      "audio",
      "best",
      "320",
    ),
    1234,
  );
});

test("qualityOptions lists only available heights", () => {
  const { options, sizes } = mc.qualityOptions(sampleInfo);
  assert.equal(options[0][0], "Best available");
  assert.match(options[0][1], /10\.5 MB/);
  assert.deepEqual(
    [...sizes.keys()].sort((a, b) => b - a),
    [1080, 720, 360],
  );
  assert.equal(options[1][0], "1080p");
});

test("sourceType and defaultPlan", () => {
  assert.equal(mc.sourceType(sampleInfo), "video");
  assert.equal(
    mc.sourceType({ formats: [{ vcodec: "none", acodec: "mp3" }] }),
    "audio",
  );
  const plan = mc.defaultPlan(sampleInfo, "/tmp/downloads");
  assert.equal(plan.type, "video");
  assert.equal(plan.format, "mp4");
  assert.equal(plan.quality, "1080");
  assert.equal(plan.size, 11_000_000);
  const audio = mc.defaultPlan(
    { formats: [{ vcodec: "none", acodec: "mp3" }], duration: 10 },
    "/tmp",
  );
  assert.equal(audio.format, "mp3");
  assert.equal(audio.bitrate, "320");
  assert.equal(audio.size, 400_000);
});

test("needsAnswers respects explicit choices", () => {
  assert.equal(
    mc.needsAnswers({ type: null, format: null, quality: null, bitrate: null }),
    true,
  );
  assert.equal(
    mc.needsAnswers({
      type: "video",
      format: "mp4",
      quality: "1080",
      bitrate: null,
    }),
    false,
  );
  assert.equal(
    mc.needsAnswers({
      type: "audio",
      format: "mp3",
      quality: null,
      bitrate: "320",
    }),
    false,
  );
  assert.equal(
    mc.needsAnswers({
      type: "audio",
      format: "flac",
      quality: null,
      bitrate: null,
    }),
    false,
  );
  assert.equal(
    mc.needsAnswers({
      type: "video",
      format: "mp4",
      quality: null,
      bitrate: null,
    }),
    true,
  );
});

test("output template handling", () => {
  assert.equal(mc.buildOutputTemplate(null), "%(title).150B [%(id)s].%(ext)s");
  assert.equal(mc.buildOutputTemplate("clip"), "clip.%(ext)s");
  assert.equal(mc.buildOutputTemplate("clip.mp4"), "clip.%(ext)s");
  assert.equal(
    mc.buildOutputTemplate("%(title)s.%(ext)s"),
    "%(title)s.%(ext)s",
  );
});

test("downloadArgs builds a video selector", () => {
  const args = mc.downloadArgs(
    "yt-dlp",
    "/opt/ffmpeg",
    "https://x",
    "video",
    "mp4",
    "1080",
    "320",
    "/tmp",
    {},
  );
  assert.equal(
    args[args.indexOf("--format") + 1],
    "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b",
  );
  assert.equal(args[args.indexOf("--merge-output-format") + 1], "mp4");
  assert.equal(args[args.indexOf("--paths") + 1], "home:/tmp");
  assert.equal(args[args.indexOf("--ffmpeg-location") + 1], "/opt");
  assert.equal(args.includes("--no-overwrites"), true);
  assert.equal(args[args.length - 1], "https://x");
});

test("downloadArgs builds an audio selector", () => {
  const args = mc.downloadArgs(
    "yt-dlp",
    null,
    "https://x",
    "audio",
    "mp3",
    "best",
    "192",
    "/tmp",
    {},
  );
  assert.equal(args[args.indexOf("--format") + 1], "ba/b");
  assert.equal(args[args.indexOf("--audio-quality") + 1], "192K");
  assert.equal(args.includes("--merge-output-format"), false);
  assert.equal(args.includes("--ffmpeg-location"), false);
});

test("parseProgress reads the yt-dlp template", () => {
  const progress = mc.parseProgress(" 42.5%| 1.2MiB/s|00:12|10.0MiB|10485760");
  assert.equal(progress.percent, 42.5);
  assert.equal(progress.speed, "1.2MiB/s");
  assert.equal(progress.eta, "0:12");
  assert.equal(progress.total, "10.0MiB");
  assert.equal(progress.downloaded, "10.0 MB");
  assert.equal(
    mc.parseProgress("unknown|unknown|--:--|N/A|1234").percent,
    null,
  );
});

test("parseArgs accepts flags before and after the URL", () => {
  const opts = mc.parseArgs(["-d", "--dir", "/tmp", "https://x", "-f", "mp4"]);
  assert.equal(opts.defaults, true);
  assert.equal(opts.outdir, "/tmp");
  assert.deepEqual(opts.tokens, ["https://x"]);
  assert.equal(opts.format, "mp4");
  const inline = mc.parseArgs(["--quality=1080p", "--json", "https://x"]);
  assert.equal(inline.quality, "1080p");
  assert.equal(inline.json, true);
  const attached = mc.parseArgs(["-fmp3", "https://x"]);
  assert.equal(attached.format, "mp3");
});

test("parseArgs rejects unknown flags and missing values", () => {
  assert.throws(() => mc.parseArgs(["--nope"]), /Unknown flag/);
  assert.throws(() => mc.parseArgs(["--dir"]), /Missing value/);
});

test("editable download path uses the entered folder directly", () => {
  const fallback = path.join(os.tmpdir(), "Downloads");
  const entered = path.join(os.tmpdir(), "Downloads", "naat");
  assert.equal(mc.resolveOutdir(entered, fallback), entered);
  assert.equal(mc.resolveOutdir("", fallback), path.resolve(fallback));
  assert.equal(
    mc.resolveOutdir("~/Videos", fallback),
    path.join(os.homedir(), "Videos"),
  );
  assert.equal(mc.resolveOutdir("naat", fallback), path.resolve("naat"));
});

test("default plan shows the real resolution, size and folder", () => {
  const plan = mc.defaultPlan(sampleInfo, "/tmp/downloads");
  const summary = mc.planSummary(plan);
  assert.match(summary, /^Video · MP4 · 1080p · ~10\.5 MB · /);
  assert.match(summary, /downloads/);

  const audio = mc.defaultPlan(
    { formats: [{ vcodec: "none", acodec: "mp3" }], duration: 10 },
    "/tmp/downloads",
  );
  assert.match(mc.planSummary(audio), /^Audio · MP3 · 320 kbps · ~/);
});

test("resolution options use real, deduplicated stream heights", () => {
  const info = {
    formats: [
      { vcodec: "none", acodec: "mp4a", ext: "m4a", filesize: 1_000_000 },
      {
        vcodec: "avc1",
        acodec: "none",
        width: 1920,
        height: 1080,
        filesize: 10_000_000,
      },
      {
        vcodec: "vp9",
        acodec: "none",
        width: 1920,
        height: 1080,
        filesize: 8_000_000,
      },
      {
        vcodec: "avc1",
        acodec: "none",
        width: 1280,
        height: 720,
        filesize: 5_000_000,
      },
    ],
  };
  const { options, heights } = mc.qualityOptions(info);
  assert.deepEqual(heights, [1080, 720]);
  assert.equal(options.filter(([label]) => label === "1080p").length, 1);

  const uhd = {
    formats: [
      {
        vcodec: "avc1",
        acodec: "none",
        width: 3840,
        height: 2160,
        filesize: 1,
      },
    ],
  };
  assert.equal(mc.qualityOptions(uhd).options[1][0], "2160p (4K)");
});

test("the shown resolution matches the generated download selector", () => {
  const plan = mc.defaultPlan(sampleInfo, "/tmp");
  const args = mc.downloadArgs(
    "yt-dlp",
    null,
    "https://x",
    "video",
    "mp4",
    String(plan.quality),
    "320",
    "/tmp",
    {},
  );
  assert.equal(mc.resolutionLabel(plan.quality), "1080p");
  assert.match(args[args.indexOf("--format") + 1], /\[height<=1080\]/);
});

const playlistInfo = {
  _type: "playlist",
  title: "Mix",
  entries: [
    {
      title: "A",
      id: "a",
      _filename: "A [a].mp4",
      duration: 10,
      webpage_url: "https://x/a",
      formats: [
        { vcodec: "none", acodec: "mp4a", ext: "m4a", filesize: 1_000_000 },
        {
          vcodec: "avc1",
          acodec: "none",
          width: 1920,
          height: 1080,
          filesize: 10_000_000,
        },
        {
          vcodec: "avc1",
          acodec: "none",
          width: 1280,
          height: 720,
          filesize: 5_000_000,
        },
      ],
    },
    {
      title: "B",
      id: "b",
      _filename: "B [b].mp4",
      duration: 10,
      webpage_url: "https://x/b",
      formats: [
        { vcodec: "none", acodec: "mp4a", ext: "m4a", filesize: 1_000_000 },
        {
          vcodec: "avc1",
          acodec: "none",
          width: 1280,
          height: 720,
          filesize: 5_000_000,
        },
        {
          vcodec: "avc1",
          acodec: "none",
          width: 854,
          height: 480,
          filesize: 3_000_000,
        },
      ],
    },
    {
      title: "C",
      id: "c",
      _filename: "C [c].mp4",
      duration: 10,
      webpage_url: "https://x/c",
      formats: [
        { vcodec: "none", acodec: "mp4a", ext: "m4a", filesize: 1_000_000 },
        {
          vcodec: "avc1",
          acodec: "none",
          width: 854,
          height: 480,
          filesize: 3_000_000,
        },
      ],
    },
  ],
};

test("playlist customize offers the union of entry resolutions", () => {
  const { options, heights } = mc.qualityOptions(playlistInfo);
  assert.deepEqual(heights, [1080, 720, 480]);
  assert.deepEqual(
    options.slice(1).map(([label]) => label),
    ["1080p", "720p", "480p"],
  );

  const plan = mc.defaultPlan(playlistInfo, "/tmp");
  assert.equal(plan.quality, "1080");
  const expected = playlistInfo.entries.reduce(
    (sum, entry) => sum + mc.estimateSize(entry, "video", "1080"),
    0,
  );
  assert.equal(plan.size, expected);
});

test("nextAvailablePath keeps the extension and increments", () => {
  const outdir = path.join(os.tmpdir(), "mc-collision");
  const taken = new Set([
    path.join(outdir, "video.mp4"),
    path.join(outdir, "video (1).mp4"),
  ]);
  assert.equal(
    mc.nextAvailablePath(outdir, "video", "mp4", (file) => taken.has(file)),
    path.join(outdir, "video (2).mp4"),
  );
  assert.equal(
    mc.nextAvailablePath(outdir, "clip", "mp3", () => false),
    path.join(outdir, "clip (1).mp3"),
  );
});

test("existing files are confirmed, renamed or skipped", async () => {
  const outdir = path.join(os.tmpdir(), "mc-collision");
  const existing = new Set([path.join(outdir, "video.mp4")]);
  let asked = 0;

  const skipped = await mc.planTarget(outdir, "video", "mp4", {
    exists: (file) => existing.has(file),
    confirm: async () => {
      asked += 1;
      return false;
    },
  });
  assert.equal(skipped.skip, true);
  assert.equal(asked, 1);

  const renamed = await mc.planTarget(outdir, "video", "mp4", {
    exists: (file) => existing.has(file),
    confirm: async (file, next) => {
      assert.equal(file, path.join(outdir, "video.mp4"));
      assert.equal(next, path.join(outdir, "video (1).mp4"));
      return true;
    },
  });
  assert.equal(renamed.skip, false);
  assert.equal(renamed.renamed, true);
  assert.equal(renamed.base, "video (1)");
});

test("audio collisions keep the audio extension", async () => {
  const outdir = path.join(os.tmpdir(), "mc-collision");
  const file = path.join(outdir, "clip.mp3");
  const target = await mc.planTarget(outdir, "clip", "mp3", {
    exists: (candidate) => candidate === file,
    confirm: async () => true,
  });
  assert.equal(target.base, "clip (1)");
  assert.equal(target.path, path.join(outdir, "clip (1).mp3"));
});

test("playlist collisions are handled per item", async () => {
  const outdir = path.join(os.tmpdir(), "mc-list");
  const existing = new Set([
    path.join(outdir, "A [a].mp4"),
    path.join(outdir, "C [c].mp4"),
  ]);
  const reserved = new Set();
  const outcomes = [];

  for (const base of ["A [a]", "B [b]", "C [c]"]) {
    const target = await mc.planTarget(outdir, base, "mp4", {
      exists: (file) => existing.has(file),
      confirm: async (file) => !file.includes("C [c]"),
      reserved,
    });
    outcomes.push(target.skip ? "skip" : path.basename(target.path));
    if (!target.skip) reserved.add(target.path);
  }

  assert.deepEqual(outcomes, ["A [a] (1).mp4", "B [b].mp4", "skip"]);
});

test("URLs with & stay intact; split fragments ask for quotes", () => {
  const link =
    "https://www.youtube.com/watch?v=oqOpbxJnQiw&list=PLyA9N76KCJKv86HBQkKMRVM0a0n4d8wJg&index=3";
  assert.deepEqual(mc.parseTokens([link]).urls, [link]);
  assert.throws(
    () =>
      mc.parseTokens([
        link.split("&")[0],
        "&list=PLyA9N76KCJKv86HBQkKMRVM0a0n4d8wJg",
      ]),
    /Wrap the whole link in quotes/,
  );
  assert.throws(() => mc.parseTokens(["https://x", "list=PL123"]), /quotes/);
});

test("output naming uses the real filename and preserves the extension", () => {
  assert.equal(mc.outputBase({ _filename: "Clip [abc].webm" }), "Clip [abc]");
  assert.equal(mc.outputBase({ title: "Clip", id: "abc" }), "Clip [abc]");
  assert.equal(mc.outputBase({}, "holiday-clip.mp4"), "holiday-clip");
  assert.equal(mc.outputBase({}, "%(title)s.%(ext)s"), null);
  assert.equal(
    mc.buildOutputTemplate("Clip [abc] (1)", true),
    "Clip [abc] (1).%(ext)s",
  );
});

test("probe captures yt-dlp’s exact filename", () => {
  const stdout =
    "__MC_NAME__abc\tKung Fu Panda ｜ Who Are You [abc].webm\n" +
    '{"id":"abc","title":"Kung Fu Panda | Who Are You","formats":[]}\n';
  const info = mc.parseProbeResult(stdout);
  assert.equal(info._filename, "Kung Fu Panda ｜ Who Are You [abc].webm");
  assert.equal(mc.outputBase(info), "Kung Fu Panda ｜ Who Are You [abc]");
});

test("playlist probe maps filenames to entries by id", () => {
  const stdout =
    "__MC_NAME__a\tA ｜ One [a].mp4\n" +
    "__MC_NAME__b\tB ｜ Two [b].webm\n" +
    '{"_type":"playlist","entries":[{"id":"b"},{"id":"a"}]}';
  const info = mc.parseProbeResult(stdout);
  assert.equal(info.entries[0]._filename, "B ｜ Two [b].webm");
  assert.equal(info.entries[1]._filename, "A ｜ One [a].mp4");
});
