"""Where a track is right now: the audible position (audio playback), or the system clock (silent)."""

from __future__ import annotations

import threading
import time

import soundfile as sf

LEAD_MS = 50  # default light lead: what a beat grid ~50 ms early used to give, and the rig was judged by


def light_lead(rig: dict) -> float:
    """How much earlier than the music the lights are rendered (seconds): the time a light takes to show what
    it is sent (Art-Net, the fixture's own processing) and the DJ software's audio buffer, together.
    `"artnet": {"lead_ms": …}` in the rig sets it; the beat grid itself is where the music is heard."""
    return float(rig.get("artnet", {}).get("lead_ms", LEAD_MS)) / 1000


class AudioClock:
    """Plays the file and reports the song position that is audible *right now*."""

    def __init__(self, path: str, start: float):
        import sounddevice as sd

        self.file = sf.SoundFile(path)
        self.sr = self.file.samplerate
        self.start = start
        self.duration = len(self.file) / self.sr
        self.file.seek(int(max(0.0, min(start, self.duration)) * self.sr))
        self.frames_done = 0
        self.anchor: tuple[int, float] | None = None
        self.finished = threading.Event()
        self.paused = False
        self._pause_pos = start
        self._lock = threading.Lock()
        self.stream = sd.OutputStream(
            samplerate=self.sr,
            channels=self.file.channels,
            dtype="float32",
            blocksize=1024,
            callback=self._callback,
            finished_callback=self.finished.set,
        )

    def _callback(self, outdata, frames, t, status):
        import sounddevice as sd

        with self._lock:
            if self.paused:
                outdata[:] = 0
                return
            data = self.file.read(frames, dtype="float32", always_2d=True)
            outdata[: len(data)] = data
            self.anchor = (self.frames_done, t.outputBufferDacTime)
            self.frames_done += len(data)
        if len(data) < frames:
            outdata[len(data) :] = 0
            raise sd.CallbackStop

    def begin(self):
        self.stream.start()

    def now(self) -> float:
        with self._lock:
            if self.paused:
                return self._pause_pos
            if self.anchor is None:
                return self.start
            f0, dac = self.anchor
            return self.start + f0 / self.sr + (self.stream.time - dac)

    def pause(self):
        with self._lock:
            if not self.paused:
                if self.anchor is not None:
                    f0, dac = self.anchor
                    self._pause_pos = self.start + f0 / self.sr + (self.stream.time - dac)
                else:
                    self._pause_pos = self.start
                self.paused = True

    def resume(self):
        with self._lock:
            if self.paused:
                self.start = self._pause_pos
                self.frames_done = 0
                self.anchor = None
                self.paused = False

    def seek(self, t: float):
        t = max(0.0, min(float(t), max(0.0, self.duration - 0.05)))
        with self._lock:
            self.file.seek(int(t * self.sr))
            self.start = t
            self._pause_pos = t
            self.frames_done = 0
            self.anchor = None

    def stop(self):
        self.stream.stop()
        self.stream.close()


class WallClock:
    """Silent mode: same timeline, driven by the system clock."""

    def __init__(self, start: float):
        self.start = start
        self.finished = threading.Event()
        self.t0 = time.monotonic()
        self.paused = False
        self._pause_pos = start

    def begin(self):
        self.t0 = time.monotonic()

    def now(self) -> float:
        if self.paused:
            return self._pause_pos
        return self.start + time.monotonic() - self.t0

    def pause(self):
        if not self.paused:
            self._pause_pos = self.start + time.monotonic() - self.t0
            self.paused = True

    def resume(self):
        if self.paused:
            self.start = self._pause_pos
            self.t0 = time.monotonic()
            self.paused = False

    def seek(self, t: float):
        t = max(0.0, float(t))
        self.start = t
        self._pause_pos = t
        self.t0 = time.monotonic()

    def stop(self):
        pass
