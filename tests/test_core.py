"""Unit tests for media cat's pure logic (no network, no yt-dlp)."""

import argparse
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import mediacat as mc  # noqa: E402


def opts(**overrides):
    base = dict(
        name=None,
        cookies=None,
        metadata=False,
        playlist=False,
        dry_run=False,
        json=False,
        verbose=False,
        open=False,
    )
    base.update(overrides)
    return argparse.Namespace(**base)


class TokenTests(unittest.TestCase):
    def test_full_one_liner(self):
        parsed = mc.parse_tokens(
            ["video", ".mp4", "1080p", "https://youtu.be/aqz-KE-bpKQ"]
        )
        self.assertEqual(parsed["type"], "video")
        self.assertEqual(parsed["format"], "mp4")
        self.assertEqual(parsed["quality"], "1080")
        self.assertEqual(parsed["urls"], ["https://youtu.be/aqz-KE-bpKQ"])

    def test_order_does_not_matter(self):
        parsed = mc.parse_tokens(
            ["https://youtu.be/x", "1080p", "mp4", "video"]
        )
        self.assertEqual(parsed["format"], "mp4")
        self.assertEqual(parsed["quality"], "1080")

    def test_bare_domain_gets_scheme(self):
        parsed = mc.parse_tokens(["youtu.be/aqz-KE-bpKQ"])
        self.assertEqual(parsed["urls"], ["https://youtu.be/aqz-KE-bpKQ"])

    def test_audio_inferred_from_format(self):
        parsed = mc.parse_tokens(["mp3", "https://example.com/a"])
        self.assertEqual(mc.infer_type(parsed), "audio")

    def test_audio_bitrate(self):
        parsed = mc.parse_tokens(["audio", "mp3", "320k", "https://example.com/a"])
        self.assertEqual(parsed["bitrate"], "320")

    def test_named_qualities(self):
        for name, height in [
            ("4k", "2160"),
            ("1080p", "1080"),
            ("fhd", "1080"),
            ("720", "720"),
            ("best", "best"),
        ]:
            with self.subTest(name=name):
                self.assertEqual(mc.parse_quality(name), height)

    def test_dot_prefix_formats(self):
        for name in (".mp4", "MP4", "mp4"):
            with self.subTest(name=name):
                self.assertEqual(mc.parse_format(name), "mp4")

    def test_unknown_token_is_a_usage_error(self):
        with self.assertRaises(mc.UsageError):
            mc.parse_tokens(["https://example.com/a", "banana"])

    def test_conflicting_quality_is_a_usage_error(self):
        with self.assertRaises(mc.UsageError):
            mc.parse_tokens(["1080p", "720p", "https://example.com/a"])


class ValidationTests(unittest.TestCase):
    def test_audio_format_with_video_type_fails(self):
        parsed = {
            "type": "video",
            "format": "mp3",
            "quality": None,
            "bitrate": None,
        }
        with self.assertRaises(mc.UsageError):
            mc.validate(parsed)

    def test_video_quality_with_audio_type_fails(self):
        parsed = {
            "type": "audio",
            "format": "mp3",
            "quality": "1080",
            "bitrate": None,
        }
        with self.assertRaises(mc.UsageError):
            mc.validate(parsed)

    def test_valid_combinations_pass(self):
        mc.validate({"type": "video", "format": "mp4", "quality": "1080", "bitrate": None})
        mc.validate({"type": "audio", "format": "mp3", "quality": None, "bitrate": "320"})


class FormatBuilderTests(unittest.TestCase):
    def setUp(self):
        self._patcher = patch.object(mc, "require_ytdlp", return_value="yt-dlp")
        self._patcher.start()

    def tearDown(self):
        self._patcher.stop()

    def test_default_name_keeps_title_and_id(self):
        self.assertEqual(
            mc.build_output_template(None), "%(title).150B [%(id)s].%(ext)s"
        )

    def test_custom_name_gets_extension(self):
        self.assertEqual(mc.build_output_template("my-video"), "my-video.%(ext)s")

    def test_custom_name_with_extension_is_normalised(self):
        self.assertEqual(mc.build_output_template("my-video.mp4"), "my-video.%(ext)s")

    def test_template_is_kept(self):
        self.assertEqual(
            mc.build_output_template("%(uploader)s - %(title)s.%(ext)s"),
            "%(uploader)s - %(title)s.%(ext)s",
        )

    def test_video_selector_caps_height(self):
        args = mc.build_download_args(
            "https://example.com/a", "video", "mp4", "1080", "320",
            Path("/tmp"), opts(),
        )
        selector = args[args.index("--format") + 1]
        self.assertIn("height<=1080", selector)
        self.assertIn("--merge-output-format", args)

    def test_audio_adds_extract_and_bitrate(self):
        args = mc.build_download_args(
            "https://example.com/a", "audio", "mp3", "best", "192",
            Path("/tmp"), opts(),
        )
        self.assertIn("--extract-audio", args)
        self.assertEqual(args[args.index("--audio-quality") + 1], "192K")

    def test_lossless_audio_uses_best_quality(self):
        args = mc.build_download_args(
            "https://example.com/a", "audio", "flac", "best", "320",
            Path("/tmp"), opts(),
        )
        self.assertEqual(args[args.index("--audio-quality") + 1], "0")

    def test_playlist_flag(self):
        args = mc.build_download_args(
            "https://example.com/a", "video", "mp4", "best", "320",
            Path("/tmp"), opts(playlist=True),
        )
        self.assertIn("--yes-playlist", args)


class DefaultsTests(unittest.TestCase):
    def test_source_type_detects_video(self):
        info = {
            "formats": [
                {"vcodec": "none", "acodec": "aac"},
                {"vcodec": "h264", "acodec": "none"},
            ]
        }
        self.assertEqual(mc.source_type(info), "video")

    def test_source_type_detects_audio_only(self):
        info = {"formats": [{"vcodec": "none", "acodec": "mp3", "ext": "mp3"}]}
        self.assertEqual(mc.source_type(info), "audio")

    def test_default_plan_for_video(self):
        plan = mc.default_plan({"formats": [{"vcodec": "h264"}]}, Path("/tmp/x"))
        self.assertEqual(plan["type"], "video")
        self.assertEqual(plan["format"], "mp4")
        self.assertEqual(plan["quality"], "best")
        self.assertIsNone(plan["bitrate"])

    def test_default_plan_for_audio(self):
        plan = mc.default_plan(
            {"formats": [{"vcodec": "none", "acodec": "mp3"}]}, Path("/tmp/x")
        )
        self.assertEqual(plan["type"], "audio")
        self.assertEqual(plan["format"], "mp3")
        self.assertIsNone(plan["quality"])
        self.assertEqual(plan["bitrate"], "320")

    def test_parser_accepts_defaults_flag(self):
        args = mc.build_parser().parse_args(["-d", "https://example.com/a"])
        self.assertTrue(args.defaults)

    def test_share_dir_honours_home_override(self):
        with patch.dict(os.environ, {"MEDIACAT_HOME": "/tmp/mc-home"}):
            self.assertEqual(mc.share_dir(), Path("/tmp/mc-home"))

    def test_tool_env_forces_utf8(self):
        env = mc.tool_env()
        self.assertEqual(env["PYTHONUTF8"], "1")
        self.assertEqual(env["PYTHONIOENCODING"], "utf-8")
        self.assertIn(str(mc.share_dir() / "bin"), env["PATH"])


class DisplayTests(unittest.TestCase):
    def test_human_size(self):
        self.assertEqual(mc.human_size(0), "—")
        self.assertEqual(mc.human_size(900), "900 B")
        self.assertEqual(mc.human_size(1024), "1.0 KB")
        self.assertEqual(mc.human_size(1024 * 1024 * 3.5), "3.5 MB")

    def test_human_duration(self):
        self.assertEqual(mc.human_duration(19), "0:19")
        self.assertEqual(mc.human_duration(754), "12:34")
        self.assertEqual(mc.human_duration(3723), "1:02:03")

    def test_quality_text(self):
        self.assertEqual(mc.quality_text("video", "best", "320"), "best available")
        self.assertEqual(mc.quality_text("video", "1080", "320"), "1080p · Full HD")
        self.assertEqual(mc.quality_text("audio", "best", "192"), "192 kbps")

    def test_eta_parser_does_not_mangle_minutes(self):
        self.assertEqual(mc.format_eta("00:17"), "00:17")
        self.assertEqual(mc.format_eta("01:23"), "01:23")
        self.assertEqual(mc.format_eta("01:02:03"), "1:02:03")
        self.assertEqual(mc.format_eta("Unknown"), "--:--")
        self.assertEqual(mc.format_eta(""), "--:--")

    def test_portrait_quality_labels_use_dimensions(self):
        info = {
            "formats": [
                {"height": 1024, "width": 576, "vcodec": "h264", "acodec": "none", "filesize": 1000},
                {"height": 1280, "width": 720, "vcodec": "h264", "acodec": "none", "filesize": 2000},
                {"height": None, "vcodec": "none", "acodec": "aac", "filesize": 300},
            ]
        }
        options, sizes = mc.quality_options(info)
        labels = [label for label, _ in options]
        descriptions = [description for _, description in options]
        self.assertIn("576×1024", labels)
        self.assertIn("720×1280", labels)
        self.assertEqual(sizes[1280]["size"], 2300)
        self.assertIn("~2.2 KB", descriptions[0])
        self.assertTrue(any(description.startswith("~") for description in descriptions[1:]))

    def test_progressive_format_is_not_double_counted(self):
        info = {
            "formats": [
                {
                    "height": 720,
                    "width": 1280,
                    "vcodec": "h264",
                    "acodec": "aac",
                    "filesize": 5000,
                }
            ]
        }
        sizes = mc.height_sizes(info)
        self.assertEqual(sizes[720]["size"], 5000)

    def test_background_check_is_quiet_in_the_foreground(self):
        self.assertFalse(mc.running_in_background())

    def test_unknown_sizes_are_labelled(self):
        info = {
            "formats": [
                {"height": 720, "width": 1280, "vcodec": "h264", "acodec": "none"},
            ]
        }
        options, _ = mc.quality_options(info)
        self.assertEqual(options[1][1], "size unknown")


if __name__ == "__main__":
    unittest.main()
