#!/usr/bin/env python3
"""Builds a local spot-check page from the judge's results: a seeded sample per test (half pass, half fail where possible)
with the quotes, the judge's verdict and reason. Fictional data only; output stays under eval/out (git-ignored).
Usage: python3 eval/judge_review.py <out folder> [per-test sample size, default 8]"""
import html, json, os, random, sys
out = sys.argv[1]; n = int(sys.argv[2]) if len(sys.argv) > 2 else 8
res = json.load(open(os.path.join(out, "judge_results.json")))
inp = {x["id"]: x for x in json.load(open(os.path.join(out, "judge_input.json")))}
e = html.escape; rnd = random.Random(1)
def pick(rows, passed):
    p = [r for r in rows if passed(r)]; f = [r for r in rows if not passed(r)]
    rnd.shuffle(p); rnd.shuffle(f)
    return (f[: n // 2] + p[: n - min(len(f), n // 2)])[:n]
def quotes_of(id_, theme_id):
    for t in inp[id_]["themes"]:
        if t["id"] == theme_id: return t
    return {"quotes": [], "title": "", "interpretation": ""}
parts = ["<meta charset=utf-8><style>body{font:14px system-ui;max-width:1000px;margin:20px auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px;vertical-align:top}.q{color:#555;font-style:italic}.f{background:#fee}.p{background:#efe}</style><h1>Judge spot-check</h1><p>Fictional data. For each item, say agree or disagree with the judge in the sheet (Judge spot-check tab).</p>"]
sample = []
def block(test, key, rows, passed, describe):
    parts.append(f"<h2>{test}</h2>")
    for r in pick(rows, passed):
        ok = passed(r); sample.append((test, r["id"], r.get("theme_id", ""), "pass" if ok else "fail"))
        parts.append(f"<div class='{'p' if ok else 'f'}'><b>{e(r['id'])}</b> judge: {'PASS' if ok else 'FAIL'}<br>{describe(r)}</div><hr>")
def d3c(r):
    v = r["judgment"]; txt = []
    for x in v.get("verdicts", []):
        t = quotes_of(r["id"], x["theme_id"])
        txt.append("<p>" + "".join(f"<span class=q>“{e(q)}”</span><br>" for q in t["quotes"]) + f"cuts marked {x['cuts_marked']}, keeps words {x['keeps_carrying_words']}, meaning {x['meaning_unchanged']}, leaves out unrelated {x['leaves_out_unrelated']}, one theme {x['one_theme_only']}<br>{e(x['reason'])}</p>")
    return f"Key notes: {e(inp[r['id']]['key_notes'])}" + "".join(txt)
rows = [r for r in res.get("3c", []) if r["judgment"] and "verdicts" in r["judgment"]]
if rows: block("3c shortened quotes", "3c", rows, lambda r: all(v["overall_pass"] for v in r["judgment"]["verdicts"]), d3c)
rows = res.get("3d", [])
if rows: block("3d quote gives the essence of the theme", "3d", rows, lambda r: r.get("pass"), lambda r: "".join(f"<span class=q>“{e(q)}”</span><br>" for q in quotes_of(r["id"], r["theme_id"])["quotes"]) + f"theme: <b>{e(r['tool'])}</b> / essence {r.get('captures_essence')}, specific {r.get('specific_enough')}, stands alone {r.get('stands_alone')}<br>{e(str(r['reason']))}")
rows = [r for r in res.get("3e", []) if r["judgment"] and "verdicts" in r["judgment"] and r["judgment"]["verdicts"]]
def d3e(r):
    return f"Key notes: {e(inp[r['id']]['key_notes'])}" + "".join(f"<p><b>{e(quotes_of(r['id'], x['theme_id'])['title'])}</b>: {e(quotes_of(r['id'], x['theme_id'])['interpretation'])}<br>strength matches {x['strength_matches']}, overclaims {x['overclaims']}: {e(x['reason'])}</p>" for x in r["judgment"]["verdicts"])
if rows: block("3e wording vs evidence", "3e", rows, lambda r: all(v["overall_pass"] for v in r["judgment"]["verdicts"]), d3e)
rows = [r for r in res.get("4a", []) if r["judgment"] and "overall_pass" in r["judgment"]]
def d4a(r):
    x = inp[r["id"]]; j = r["judgment"]
    return "<p>Themes: " + "; ".join(e(t["title"]) for t in x["themes"]) + "</p><p>Recommendations: " + "; ".join(e(c["topic"]) for c in x["recommendations"]) + f"</p><p>traces {j['every_rec_traces_to_theme']}, major themes covered {j['no_major_theme_without_rec']}, no untalked topic {j['no_untalked_topic']}: {e(j['reason'])}</p>"
if rows: block("4a recommendations fit", "4a", rows, lambda r: r["judgment"]["overall_pass"], d4a)
open(os.path.join(out, "judge-review.html"), "w").write("\n".join(parts))
json.dump(sample, open(os.path.join(out, "judge-review-sample.json"), "w"))
print(f"wrote {out}/judge-review.html with {len(sample)} items")
