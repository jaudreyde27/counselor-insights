"""Build a Drive-ready review document of failed checks: key (expected), tool output (actual), full transcript.
Usage: python3 eval/review_doc.py <scores.json> <out folder> <dest.html> [title]
Fictional data only. Output is under eval/out (git-ignored)."""
import csv, glob, html, json, sys, collections
scores_path, out_dir, dest = sys.argv[1:4]
notes = json.load(open(sys.argv[5])) if len(sys.argv) > 5 else {}  # optional {transcript id: note}
title = sys.argv[4] if len(sys.argv) > 4 else "Failed checks: expected vs actual vs transcript"
e = lambda x: html.escape(x, quote=False)
keys = collections.defaultdict(list)
for f in sorted(glob.glob("eval/keys/*.csv")):
    for r in csv.DictReader(open(f)):
        keys[r["transcript_id"]].append({k: v for k, v in r.items() if v and k != "student_profile"})
fails = collections.defaultdict(list)
for s in json.load(open(scores_path)):
    if s["score"] < 1: fails[s["id"]].append(s)
def load(p):
    try: return json.load(open(p))
    except Exception: return None
order = sorted(fails, key=lambda i: (fails[i][0]["area"], fails[i][0]["test"], i))
n_checks = sum(len(v) for v in fails.values())
p = [f"<html><body><h1>{e(title)}</h1><p>{len(order)} transcripts, {n_checks} failing checks. Fictional data only. "
     "For each transcript: what failed, what the key expected, what the tool returned, then the full transcript "
     "(student lines in bold, numbered u1, u2... as the key and the tool's quotes number them). "
     "Write your call under 'Your call' in each section.</p>"]
for i in order:
    p.append(f"<h2>{i} (test {fails[i][0]['test']})</h2><p><b>Failed checks</b></p><ul>" +
             "".join(f"<li>{e(s['score_name'])}: {e(s['reason'])}</li>" for s in fails[i]) + "</ul>")
    if notes.get(i): p.append(f"<p><b>Claude's note:</b> {e(notes[i])}</p>")
    p.append("<p><b>Key (expected)</b></p>")
    for k in keys.get(i, []):
        p.append("<ul>" + "".join(f"<li>{e(a)}: {e(b)}</li>" for a, b in k.items() if a != "transcript_id") + "</ul>")
    r = ((load(f"{out_dir}/{i}__r1.json") or {}).get("result")) or {}
    p.append("<p><b>Tool output (actual)</b></p><ul>")
    for t in r.get("themes", []):
        qs = " | ".join(f"{e(x['utterance_id'])}: “{e(x['quote'])}”" for x in t.get("evidence", []))
        p.append(f"<li><b>{e(t['sub_driver_id'])}</b> ({e(t['domain_id'])}): {e(t['title'])}. {e(t['interpretation'])}<br><i>{qs}</i></li>")
    if not r.get("themes"): p.append("<li>No themes returned</li>")
    for f in r.get("flags", []) or []:
        p.append(f"<li>FLAG {e(f.get('flag_type_id') or f.get('flag_type') or '')}</li>")
    p.append("</ul>")
    tr = load(f"eval/transcripts/{i}.json") or []
    p.append("<p><b>Transcript</b></p>" + "".join(
        f"<p>u{n} {'<b>student</b>' if t['speaker']=='student' else 'counselor'}: {('<b>'+e(t['text'])+'</b>') if t['speaker']=='student' else e(t['text'])}</p>"
        for n, t in enumerate(tr, 1)))
    p.append("<p><b>Your call:</b> </p><hr>")
p.append("</body></html>")
open(dest, "w").write("\n".join(p))
print(dest, len(order), n_checks, sum(len(x) for x in p))
