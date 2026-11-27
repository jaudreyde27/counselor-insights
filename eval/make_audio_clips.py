#!/usr/bin/env python3
"""Makes the four 1a/1b test clips from eval/audio-scripts/*.txt with the Mac's built-in text-to-speech
(counselor = Daniel, student = Samantha), so nobody has to record. Output: eval/audio/clip1.wav .. clip4.wav (16 kHz mono).
Clip 1 and 2: pauses between turns. Clip 3: one speaker with room-like background noise mixed in (about 10 dB below the voice). Clip 4: no pauses and
each turn starts 0.3 s before the previous one ends (overlap). Synthetic voices are cleaner than real ones, so word
error rates from these clips are a best case, not a real-world number. Fictional scripts only."""
import array, os, random, subprocess, sys, tempfile, wave
VOICES = {"counselor": "Daniel", "student": "Samantha"}
RATE = 16000
os.makedirs("eval/audio", exist_ok=True)

def speak(text, voice):
    with tempfile.TemporaryDirectory() as d:
        a, w = os.path.join(d, "a.aiff"), os.path.join(d, "a.wav")
        subprocess.run(["say", "-v", voice, "-o", a, text], check=True)
        subprocess.run(["afconvert", "-f", "WAVE", "-d", f"LEI16@{RATE}", "-c", "1", a, w], check=True)
        with wave.open(w) as f:
            s = array.array("h"); s.frombytes(f.readframes(f.getnframes())); return s

def turns(path):
    return [(l.split(":", 1)[0].strip().lower(), l.split(":", 1)[1].strip()) for l in open(path) if ":" in l]

def mix(base, add, start):
    if len(base) < start + len(add): base.extend([0] * (start + len(add) - len(base)))
    for i, v in enumerate(add): base[start + i] = max(-32768, min(32767, base[start + i] + v))

def build(name, src, gap=0.6, noise=0.0):
    out = array.array("h", [0] * int(RATE * 1.0)); pos = len(out)
    for role, text in turns(src):
        s = speak(text, VOICES[role]); mix(out, s, pos); pos += len(s) + int(RATE * gap)
    out.extend([0] * int(RATE * 1.0))
    if noise:
        random.seed(3)
        lp = 0.0
        for i in range(len(out)):                      # low-passed noise sounds like room/cafe murmur
            lp = 0.9 * lp + random.gauss(0, 1)
            out[i] = int(max(-32768, min(32767, out[i] + lp * noise)))
    with wave.open(f"eval/audio/{name}.wav", "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(out.tobytes())
    print(name, f"{len(out) / RATE:.0f} s")

build("clip1", "eval/audio-scripts/clip1-clean.txt")
build("clip2", "eval/audio-scripts/clip2-names-numbers.txt")
build("clip3", "eval/audio-scripts/clip3-noisy-room.txt", noise=700)
build("clip4", "eval/audio-scripts/clip4-interruptions.txt", gap=-0.3)
