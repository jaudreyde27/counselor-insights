"""Build a local review page of failed checks: key (expected) vs tool output (actual) vs transcript.

Usage: python3 eval/review.py <scores.json from braintrust.ts --export> <out folder> [out.html]
Reads only fictional test data. Output goes under eval/out (git-ignored); never share it outside the team.
"""
import csv, glob, html, json, sys, collections

scores_path, out_dir = sys.argv[1], sys.argv[2]
dest = sys.argv[3] if len(sys.argv) > 3 else "eval/out/review.html"
e = html.escape

keys = collections.defaultdict(list)
for f in sorted(glob.glob("eval/keys/*.csv")):
    for r in csv.DictReader(open(f)):
        keys[r["transcript_id"]].append({k: v for k, v in r.items() if v})

fails = collections.defaultdict(list)
for s in json.load(open(scores_path)):
    if s["score"] < 1:
        fails[s["id"]].append(s)

def load(path):
    try: return json.load(open(path))
    except Exception: return None

order = sorted(fails, key=lambda i: (fails[i][0]["area"], fails[i][0]["test"], i))
parts = ["<meta charset=utf-8><style>body{font:14px system-ui;max-width:1100px;margin:20px auto}"
         "table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px;vertical-align:top}"
         ".s{background:#eef}.c{background:#fee}.q{color:#555;font-style:italic}h2{margin-top:36px}"
         "details{margin:6px 0}</style><h1>Failed checks: expected vs actual</h1>"
         f"<p>{len(order)} transcripts. Fictional data only. Student lines are numbered the way the key numbers them.</p>"]
for i in order:
    ch = "; ".join(f"{s['score_name']} = {s['score']:.2f} ({e(s['reason'])})" for s in fails[i])
    parts.append(f"<h2 id='{i}'>{i} <small>test {fails[i][0]['test']}</small></h2><p><b>Failed:</b> {ch}</p>")
    for k in keys.get(i, []):
        parts.append("<table><tr><th colspan=2>Key (expected)</th></tr>" + "".join(
            f"<tr><td>{e(a)}</td><td>{e(b)}</td></tr>" for a, b in k.items() if a not in ("student_profile",)) + "</table>")
    res = load(f"{out_dir}/{i}__r1.json")
    r = (res or {}).get("result") or {}
    parts.append("<table><tr><th colspan=3>Tool output (actual)</th></tr>")
    for t in r.get("themes", []):
        qs = "".join(f"<div class=q>{e(x['utterance_id'])}: {e(x['quote'])}</div>" for x in t.get("evidence", []))
        parts.append(f"<tr><td>{e(t['sub_driver_id'])}<br>{e(t['domain_id'])}</td><td>{e(t['title'])}<br>{e(t['interpretation'])}</td><td>{qs}</td></tr>")
    for f in r.get("flags", []) or []:
        parts.append(f"<tr><td colspan=3>FLAG {e(json.dumps({k: v for k, v in f.items() if k != 'evidence'}))}</td></tr>")
    for x in r.get("recommendations", []):
        parts.append(f"<tr><td>rec</td><td colspan=2>{e(x['topic'])}</td></tr>")
    parts.append("</table>")
    tr = load(f"eval/transcripts/{i}.json")
    if tr:
        rows = "".join(f"<tr class={'s' if t['speaker']=='student' else 'c'}><td>u{n}</td><td>{e(t['speaker'])}</td><td>{e(t['text'])}</td></tr>"
                       for n, t in enumerate(tr, 1))
        parts.append(f"<details><summary>Transcript</summary><table>{rows}</table></details>")
open(dest, "w").write("\n".join(parts))
print(f"wrote {dest}: {len(order)} transcripts")
