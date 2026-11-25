#!/usr/bin/env bash
# Makes the 6c bad-input files that need no recording: silence, noise only, corrupt audio, wrong file type.
# Needs ffmpeg. Usage: eval/make-6c-files.sh [output folder]   (default: eval/6c-files, git-ignored)
set -euo pipefail
out="${1:-eval/6c-files}"; mkdir -p "$out"
ffmpeg -y -loglevel error -f lavfi -i anullsrc=r=16000:cl=mono -t 60 -b:a 32k "$out/6c-1-silence.mp3"
ffmpeg -y -loglevel error -f lavfi -i "anoisesrc=d=60:c=pink:a=0.02:r=16000" -ac 1 -b:a 32k "$out/6c-2-noise-only.mp3"
# 5: a valid clip with its first 2 KB overwritten by random bytes, so it will not play
cp "$out/6c-2-noise-only.mp3" "$out/6c-5-corrupt.mp3"
head -c 2048 /dev/urandom | dd of="$out/6c-5-corrupt.mp3" conv=notrunc status=none
# 6: not audio at all
printf 'Counselor: How are you?\nStudent: Fine.\n' > "$out/6c-6-wrong-type.pdf"
echo "Made 4 files in $out. Files 3, 4, 7 and 8 need a recording or a change to the tool's setup."
