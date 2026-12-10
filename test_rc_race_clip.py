import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from rc_race_clip import MAX_INPUT_BYTES, MAX_OUTPUT_BYTES, _movie_duration, normalize_clip


class RaceClipTests(unittest.TestCase):
    def test_rejects_nonvideo_and_oversize(self):
        for blob in (b"", b"<html>not a video</html>", b"\0" * (MAX_INPUT_BYTES + 1)):
            with self.subTest(length=len(blob)), self.assertRaises(ValueError):
                normalize_clip(blob)

    def test_rejects_movie_container_without_frames(self):
        with self.assertRaises(ValueError):
            normalize_clip(b"\x00\x00\x00\x08moov\x00\x00\x00\x08mdat")

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires system ffmpeg and ffprobe")
    def test_phone_and_gopro_conversion(self):
        for name, size, encoder, shape in [
            ("gopro.mp4", "160x90", ["-c:v", "libx264"], (160, 90)),
            ("iphone.mov", "90x160", ["-c:v", "libx265", "-x265-params", "pools=none:frame-threads=1", "-tag:v", "hvc1"], (90, 160)),
        ]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                source, target = [Path(directory) / n for n in (name, "clip.mp4")]
                subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                                "testsrc2=size=" + size + ":rate=30", "-f", "lavfi", "-i", "sine",
                                "-t", "0.8", "-metadata", "comment=strip this", *encoder, "-c:a", "aac",
                                str(source)], check=True, stderr=subprocess.PIPE)
                result = normalize_clip(source.read_bytes())
                self.assertLess(len(result), MAX_OUTPUT_BYTES)
                self.assertLess(result.index(b"moov"), result.index(b"mdat"))
                target.write_bytes(result)
                probe = subprocess.check_output(["ffprobe", "-v", "error", "-of", "json",
                                                "-show_format", "-show_streams", str(target)])
                info = json.loads(probe)
                video, audio = info["streams"]
                self.assertEqual(video["codec_name"], "h264")
                self.assertEqual(video["pix_fmt"], "yuv420p")
                self.assertEqual((video["width"], video["height"]), shape)
                self.assertEqual(audio["codec_name"], "aac")
                self.assertNotIn("comment", info["format"].get("tags", {}))

    @unittest.skipUnless(shutil.which("ffmpeg"), "requires system ffmpeg")
    def test_accepts_exactly_30_seconds_with_aac_padding(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "exact.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=size=64x64:rate=30",
                            "-f", "lavfi", "-i", "sine", "-t", "30", "-c:v", "libx264",
                            "-c:a", "aac", str(source)], check=True)
            self.assertEqual(_movie_duration(normalize_clip(source.read_bytes())), 30)

    @unittest.skipUnless(shutil.which("ffmpeg"), "requires system ffmpeg")
    def test_rejects_long_clip_instead_of_silently_cutting_it(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "long.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=size=64x64:rate=2",
                            "-t", "31", "-c:v", "libx264", str(source)], check=True)
            with self.assertRaisesRegex(ValueError, "Trim the video to 30 seconds"):
                normalize_clip(source.read_bytes())


if __name__ == "__main__":
    unittest.main()
