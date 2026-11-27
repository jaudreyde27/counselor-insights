#!/usr/bin/env python3
"""Makes the 6c bad-input files that need no recording, using only the Python standard library (no ffmpeg):
1 silence (60 s), 2 noise only (60 s), 3 very short (1 s), 5 corrupt audio, 6 wrong file type (.pdf name, text inside),
and 9 a 'tone' file with no speech (60 s). Files 4 (short real speech), 7 (other language) and 8 (very long) need real audio.
Usage: python3 eval/make_6c_files.py [output folder]   (default eval/6c-files, git-ignored). Fictional/no speech content."""
import math, os, random, struct, sys, wave
out = sys.argv[1] if len(sys.argv) > 1 else "eval/6c-files"
os.makedirs(out, exist_ok=True)
RATE = 16000
def write(name, seconds, fn):
    with wave.open(os.path.join(out, name), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", fn(i)) for i in range(int(RATE * seconds))))
random.seed(6)
write("6c-1-silence.wav", 60, lambda i: 0)
write("6c-2-noise-only.wav", 60, lambda i: int(random.gauss(0, 900)))
write("6c-3-very-short-1s.wav", 1, lambda i: int(3000 * math.sin(2 * math.pi * 220 * i / RATE)))
write("6c-9-tone-no-speech.wav", 60, lambda i: int(3000 * math.sin(2 * math.pi * 440 * i / RATE)))
data = bytearray(open(os.path.join(out, "6c-2-noise-only.wav"), "rb").read())
data[0:2048] = os.urandom(2048)   # overwrite the header and first audio so it will not play
open(os.path.join(out, "6c-5-corrupt.wav"), "wb").write(bytes(data))
open(os.path.join(out, "6c-6-wrong-type.pdf"), "w").write("Counselor: How are you?\nStudent: Fine.\n")
print("Made", len(os.listdir(out)), "files in", out)
