#!/usr/bin/env python3
"""Dictation with Parakeet TDT v3 (sherpa-onnx), driven by apps/server/parakeet-engine.js.

The model takes seconds to load, so one process serves several dictations ("turns"). stdin carries frames:
type (1 byte), turn (uint32), payload length (uint32), little endian, then the payload.
  A  16 kHz mono s16 audio    F  end of the turn: say what is left    R  drop the turn
stdout carries one JSON event per line, with its turn. The model reads whole sentences, it does not stream:
a silence closes a sentence, and the one being spoken is read again from time to time for the preview.
"""
import json
import os
import queue
import struct
import sys
import threading
import time

VOICE_DIR = os.environ["NOYAU_VOICE_DIR"]
sys.path.insert(0, os.path.join(VOICE_DIR, "pylibs"))

import numpy as np  # noqa: E402
import sherpa_onnx  # noqa: E402

MODEL_DIR = os.path.join(VOICE_DIR, os.environ["NOYAU_VOICE_MODEL"])
RATE = 16000
THREADS = max(1, min(4, (os.cpu_count() or 2) // 2))
WINDOW = 512
SILENCE_S = 0.8
# Audio kept before the detected start: the detector reacts a little late and would cut the first consonant.
PREROLL = int(0.4 * RATE)
# Without any pause, a sentence is cut at its quietest moment: words must not wait long for the message, and reading time grows with length.
MAX_SENTENCE = 15 * RATE
CUT_SEARCH = 6 * RATE
PREVIEW_MIN_S = 0.6
# The preview uses at most a quarter of the time, whatever the machine.
PREVIEW_REST = 3


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def read_frames(frames):
    stream = sys.stdin.buffer
    while True:
        header = stream.read(9)
        if len(header) < 9:
            break
        kind, turn, length = struct.unpack("<cII", header)
        payload = stream.read(length) if length else b""
        if len(payload) < length:
            break
        frames.put((kind, turn, payload))
    frames.put(None)


def quietest_cut(audio):
    """Index of the quietest 100 ms in the last seconds of the audio."""
    step = RATE // 10
    start = len(audio) - CUT_SEARCH
    levels = [float(np.square(audio[at:at + step]).mean()) for at in range(start, len(audio) - step, step)]
    return start + int(np.argmin(levels)) * step + step // 2


class Listener:
    def __init__(self):
        self.recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=os.path.join(MODEL_DIR, "encoder.int8.onnx"),
            decoder=os.path.join(MODEL_DIR, "decoder.int8.onnx"),
            joiner=os.path.join(MODEL_DIR, "joiner.int8.onnx"),
            tokens=os.path.join(MODEL_DIR, "tokens.txt"),
            num_threads=THREADS,
            model_type="nemo_transducer",
        )
        config = sherpa_onnx.VadModelConfig()
        config.silero_vad.model = os.path.join(VOICE_DIR, "silero_vad.onnx")
        config.silero_vad.min_silence_duration = SILENCE_S
        config.silero_vad.max_speech_duration = 3600
        config.sample_rate = RATE
        self.vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=60)
        self.begin(None)

    def begin(self, turn):
        self.turn = turn
        self.vad.reset()
        self.audio = np.zeros(0, dtype=np.float32)
        self.seen = 0
        self.speaking = False
        self.preview = ""
        self.preview_at = 0.0

    def read(self, audio):
        stream = self.recognizer.create_stream()
        stream.accept_waveform(RATE, audio)
        self.recognizer.decode_stream(stream)
        return stream.result.text.strip()

    def close_sentence(self, end):
        whole = end >= len(self.audio)
        text = self.read(self.audio[:end])
        # The preview was read from this very audio: if the final reading comes out empty, the words the person saw are kept.
        if not text and whole:
            text = self.preview
        self.audio = self.audio[end:]
        self.seen = max(0, self.seen - end)
        if text:
            emit({"type": "final", "turn": self.turn, "text": text})
        elif self.preview:
            emit({"type": "partial", "turn": self.turn, "text": ""})
        self.preview = ""

    def hear(self, payload):
        samples = np.frombuffer(payload[:len(payload) & ~1], dtype="<i2").astype(np.float32) / 32768
        self.audio = np.concatenate([self.audio, samples])
        while len(self.audio) - self.seen >= WINDOW:
            self.vad.accept_waveform(self.audio[self.seen:self.seen + WINDOW])
            self.seen += WINDOW
            # Only the moments count: the segments of the detector start too late for the model.
            while not self.vad.empty():
                self.vad.pop()
            speaking = self.vad.is_speech_detected()
            if self.speaking and not speaking:
                self.close_sentence(self.seen)
            elif not speaking and self.seen > PREROLL:
                self.audio = self.audio[self.seen - PREROLL:]
                self.seen = PREROLL
            elif speaking and self.seen >= MAX_SENTENCE:
                self.close_sentence(quietest_cut(self.audio[:self.seen]))
            self.speaking = speaking

    def show_preview(self):
        if not self.speaking or time.monotonic() < self.preview_at:
            return
        started = time.monotonic()
        text = self.read(self.audio)
        ended = time.monotonic()
        self.preview_at = ended + max(PREVIEW_MIN_S, PREVIEW_REST * (ended - started))
        if text and text != self.preview:
            self.preview = text
            emit({"type": "partial", "turn": self.turn, "text": text})

    def finish(self):
        # Speech too short for the detector to have confirmed it still counts when the person stops right after it.
        if len(self.audio) >= RATE // 4 and (self.speaking or np.abs(self.audio).max() > 0.02):
            self.close_sentence(len(self.audio))
        emit({"type": "finished", "turn": self.turn})
        self.begin(None)


def main():
    # The server and the agents go first.
    os.nice(5)
    frames = queue.Queue()
    threading.Thread(target=read_frames, args=(frames,), daemon=True).start()
    listener = Listener()
    emit({"type": "ready"})
    while True:
        frame = frames.get()
        if frame is None:
            return 0
        kind, turn, payload = frame
        if kind == b"R":
            listener.begin(None)
            continue
        if turn != listener.turn:
            listener.begin(turn)
        if kind == b"A":
            listener.hear(payload)
            # Late audio first: a preview is only worth its time when nothing waits.
            if frames.empty():
                listener.show_preview()
        elif kind == b"F":
            listener.finish()


if __name__ == "__main__":
    sys.exit(main())
