"""Normalize short, authenticated clubhouse uploads before archival."""

import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import threading

MAX_INPUT_BYTES = 32 * 1024 * 1024
MAX_OUTPUT_BYTES = 7 * 1024 * 1024
MAX_SECONDS = 30
_CONVERTER = threading.BoundedSemaphore(1)


def _boxes(data, start=0, end=None):
    """Read bounded ISO BMFF boxes, including QuickTime wide sizes."""
    end = len(data) if end is None else end
    for _ in range(8192):
        if start == end:
            return
        if end - start < 8:
            break
        size, kind = struct.unpack_from(">I4s", data, start)
        header = 8
        if size == 1:
            if end - start < 16:
                break
            size = struct.unpack_from(">Q", data, start + 8)[0]
            header = 16
        elif size == 0:
            size = end - start
        if not header <= size <= end - start:
            break
        yield kind, start + header, start + size
        start += size
    raise ValueError("This video file is incomplete or unsupported. Export it as MP4 or MOV.")


def _video_input(blob):
    boxes = {kind for kind, _, _ in _boxes(blob)}
    if not {b"moov", b"mdat"}.issubset(boxes):
        raise ValueError("Choose a complete MP4 or MOV video from your phone or GoPro.")


def _movie_duration(blob, require_faststart=False):
    boxes = list(_boxes(blob))
    kind, start, end = next((b for b in boxes if b[0] == b"moov"), (None, 0, 0))
    if not kind or (require_faststart and start > next((b[1] for b in boxes if b[0] == b"mdat"), 0)):
        return 0
    for kind, start, end in _boxes(blob, start, end):
        if kind != b"mvhd":
            continue
        if end - start >= 20 and blob[start] == 0:
            scale, duration = struct.unpack_from(">II", blob, start + 12)
        elif end - start >= 32 and blob[start] == 1:
            scale, duration = struct.unpack_from(">IQ", blob, start + 20)
        else:
            return 0
        return duration / scale if scale else 0
    return 0


def _ffmpeg_path():
    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg
    try:
        from imageio_ffmpeg import get_ffmpeg_exe
        return get_ffmpeg_exe()
    except (ImportError, OSError, RuntimeError):
        raise RuntimeError("Video processing is unavailable right now. Try again later.") from None


def normalize_clip(blob: bytes) -> bytes:
    """Return a browser-compatible, metadata-stripped, fast-start MP4."""
    if not 0 < len(blob) <= MAX_INPUT_BYTES:
        raise ValueError("Choose a nonempty video under 32 MB.")
    _video_input(blob)
    source_duration = _movie_duration(blob)
    if source_duration > MAX_SECONDS + 0.05:
        raise ValueError("Trim the video to 30 seconds or less and try again.")
    # Container audio padding can add a few milliseconds to a phone's 30 s trim.
    # For fragmented movies with no declared duration, inspect an extra second.
    scan_seconds = MAX_SECONDS if source_duration else MAX_SECONDS + 1
    if not _CONVERTER.acquire(blocking=False):
        raise RuntimeError("Another clip is processing. Try again in a moment.")
    try:
        with tempfile.TemporaryDirectory(prefix="dustbowl-video-") as directory:
            source = Path(directory) / "input.mov"
            target = Path(directory) / "clip.mp4"
            source.write_bytes(blob)
            command = [
                _ffmpeg_path(), "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror",
                "-max_alloc", str(64 * 1024 * 1024), "-filter_threads", "1",
                "-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0",
                "-use_absolute_path", "0", "-threads", "1", "-max_pixels", "10000000",
                "-i", str(source), "-map", "0:V:0", "-map", "0:a:0?",
                "-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1",
                "-t", str(scan_seconds),
                "-vf", "scale=w='min(960,iw)':h='min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30",
                "-c:v", "libx264", "-threads:v", "2", "-preset", "ultrafast",
                "-pix_fmt", "yuv420p", "-crf", "25", "-maxrate", "1450k", "-bufsize", "1450k",
                "-c:a", "aac", "-ac", "2", "-ar", "44100", "-b:a", "96k",
                "-movflags", "+faststart", "-fs", str(MAX_OUTPUT_BYTES), "-progress", "pipe:1",
                str(target),
            ]
            try:
                result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, cwd=directory, timeout=50, check=False)
            except subprocess.TimeoutExpired:
                raise ValueError("This clip took too long to process. Try trimming it or exporting at 1080p.") from None
            except OSError:
                raise RuntimeError("Video processing is unavailable right now. Try again later.") from None
            frames = re.findall(rb"^frame=(\d+)\r?$", result.stdout, re.MULTILINE)
            if result.returncode or not frames or int(frames[-1]) == 0 or not target.is_file():
                raise ValueError("This video couldn't be read. Try an MP4 or MOV clip exported at 1080p.")
            if target.stat().st_size >= MAX_OUTPUT_BYTES:
                raise ValueError("This video is still too large after processing. Try a shorter clip.")
            output = target.read_bytes()
            duration = _movie_duration(output, require_faststart=True)
            if duration > MAX_SECONDS:
                raise ValueError("Trim the video to 30 seconds or less and try again.")
            if not duration:
                raise ValueError("This video has no playable footage. Try another clip.")
            return output
    finally:
        _CONVERTER.release()
