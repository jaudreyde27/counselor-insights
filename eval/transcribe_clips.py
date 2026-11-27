#!/usr/bin/env python3
"""1a/1b helper: sends your recorded clips straight to AssemblyAI (speaker labels on, English) and saves the result.
Usage: python3 eval/transcribe_clips.py eval/audio/clip1.m4a [eval/audio/clip2.m4a ...]
Reads ASSEMBLYAI_API_KEY from the environment, from .env, or else from the AWS secret counselor-insights/assemblyai-api-key (never printed). Writes eval/audio-out/<clip name>.json.
Only the fictional scripted clips go here. Never use real student audio."""
import json, os, sys, time, urllib.request

def key():
    k = os.environ.get("ASSEMBLYAI_API_KEY", "")
    if not k and os.path.exists(".env"):
        for line in open(".env"):
            if line.startswith("ASSEMBLYAI_API_KEY="):
                k = line.split("=", 1)[1].strip().strip('"')
    if not k:   # fall back to the deployed secret (kept in memory only; never printed or written)
        import subprocess
        r = subprocess.run(["aws", "secretsmanager", "get-secret-value", "--region", "us-east-2", "--secret-id",
                            "counselor-insights/assemblyai-api-key", "--query", "SecretString", "--output", "text"],
                           capture_output=True, text=True)
        k = r.stdout.strip()
        if k.startswith("{"):
            k = next(iter(json.loads(k).values()))
    if not k:
        sys.exit("No AssemblyAI key: set ASSEMBLYAI_API_KEY in .env, or sign in to AWS (aws login) for the stored secret.")
    return k

def call(url, k, data=None, method="GET", ctype="application/json"):
    req = urllib.request.Request(url, data=data, method=method, headers={"authorization": k, "content-type": ctype})
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read())

k = key()
os.makedirs("eval/audio-out", exist_ok=True)
for path in sys.argv[1:]:
    name = os.path.splitext(os.path.basename(path))[0]
    up = call("https://api.assemblyai.com/v2/upload", k, open(path, "rb").read(), "POST", "application/octet-stream")
    job = call("https://api.assemblyai.com/v2/transcript", k, json.dumps({"audio_url": up["upload_url"], "speaker_labels": True, "speakers_expected": 2, "language_code": "en"}).encode(), "POST")
    while True:
        res = call(f"https://api.assemblyai.com/v2/transcript/{job['id']}", k)
        if res["status"] in ("completed", "error"): break
        time.sleep(4)
    json.dump(res, open(f"eval/audio-out/{name}.json", "w"))
    print(name, res["status"], "words:", len(res.get("words") or []))
