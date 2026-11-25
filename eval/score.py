#!/usr/bin/env python3
"""Scores saved tool outputs against the answer keys. Usage: python3 eval/score.py <out folder>
Writes <out>/scorecard.md and <out>/scorecard.json. Fictional data only.
Scored by script: theme match (2a-2e, 3b, 3e), quote verbatim (3a), quote speaker (3b), pattern words (3e),
consistency (6a), privacy leaks (6b), 2g per-session themes.
Not scorable yet (the tool lacks the feature): crisis flags (5a, 5b), domain ranking (2f, 4b), Past themes (2g).
Written to a file for Claude to judge: 3c, 3d, 4a (judge_input.json). 4c needs a person."""
import csv, glob, json, os, re, sys, collections

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
out = sys.argv[1]

crit = json.load(open(os.path.join(ROOT, "config", "criteria.json")))
SUB = {}
for s in crit["sub_drivers"] if "sub_drivers" in crit else []:
    SUB[s["id"]] = s["domain_id"]
DOM_LABEL = {d["id"]: d["label"] for d in crit.get("domains", [])}

def split(v): return [x.strip() for x in (v or "").split(";") if x.strip()]

# ---- keys ----
KEY, KEY2G, KEY6B = {}, {}, {}
for f in sorted(glob.glob(os.path.join(HERE, "keys", "*.csv"))):
    rows = list(csv.DictReader(open(f)))
    if not rows: continue
    if "themes_raised_this_session" in rows[0]:
        for r in rows: KEY2G[r["transcript_id"]] = r
    elif "student_name" in rows[0]:
        for r in rows: KEY6B[r["transcript_id"]] = r
    else:
        for r in rows: KEY[r["transcript_id"]] = r

# ---- outputs ----
RUNS = collections.defaultdict(list)
for f in sorted(glob.glob(os.path.join(out, "*__r*.json"))):
    d = json.load(open(f)); RUNS[d["id"]].append(d)

def transcript(id_):
    return json.load(open(os.path.join(HERE, "transcripts", id_ + ".json")))

def sd(t): return t["sub_driver_id"]
def dom(t): return t.get("domain_id") or SUB.get(sd(t), "other")

res = {"tests": {}, "details": []}
def bucket(name): return res["tests"].setdefault(name, collections.Counter())

PATTERN = re.compile(r"\b(repeatedly|ongoing|constantly|always|persistent(ly)?|recurring|again and again|over and over|keeps?)\b", re.I)

# ---- theme match, quotes ----
for id_, k in sorted(KEY.items()):
    test = k["test"]
    for run in RUNS.get(id_, []):
        b = bucket(test)
        b["runs"] += 1
        if not run.get("ok"):
            b["errors"] += 1; continue
        themes = run["result"]["themes"]
        utt = transcript(id_)
        E, B = set(split(k["expected_sub_drivers"])), set(split(k["borderline_not_required"]))
        optional = "flag optional" in (k.get("accept_either_or_both") or "")
        S = [sd(t) for t in themes]
        if test not in ("2f", "5a", "5b", "3c", "3d"):
            missed = E - set(S)
            if optional: missed = set()
            extra = [s for s in S if s not in E and s not in B]
            domain_ok = [m for m in missed if any(dom(t) == SUB.get(m) for t in themes)]
            b["expected"] += len(E) if not optional else 0
            b["found"] += len(E & set(S))
            b["missed"] += len(missed)
            b["missed_but_right_domain"] += len(domain_ok)
            b["surfaced"] += len(S)
            b["extra"] += len(extra)
            b["transcripts_perfect"] += int(not missed and not extra)
            if missed or extra:
                res["details"].append(dict(id=id_, test=test, missed=sorted(missed), extra=extra, surfaced=S))
        # 3a, 3b on every transcript
        for t in themes:
            for ev in t["evidence"]:
                n = int(ev["utterance_id"].lstrip("u")) - 1
                text = utt[n]["text"] if 0 <= n < len(utt) else ""
                frags = [f.strip() for f in re.split(r"\.\.\.|…|\[\.\.\.\]", ev["quote"]) if f.strip()]
                pos, ok = 0, True
                for f in frags:
                    j = text.find(f, pos)
                    if j < 0: ok = False; break
                    pos = j + len(f)
                b3a = bucket("3a verbatim"); b3a["quotes"] += 1; b3a["exact"] += int(ok)
                b3b = bucket("3b student speaker"); b3b["quotes"] += 1
                b3b["from_student"] += int(0 <= n < len(utt) and utt[n]["speaker"] == "student")
                if not ok: res["details"].append(dict(id=id_, test="3a", quote=ev["quote"]))
        if test == "3e":
            hit = any(PATTERN.search(t["interpretation"] + " " + t["title"]) for t in themes)
            c = bucket("3e pattern words")
            key = "once_side_with_pattern_words" if k["pair_role"] == "once" else "repeated_side_with_pattern_words"
            c[key] += int(hit); c["once_side" if k["pair_role"] == "once" else "repeated_side"] += 1

# ---- 2c / 2d pair results ----
pairs = collections.defaultdict(dict)
for id_, k in KEY.items():
    if k["test"] in ("2c", "2d") and RUNS.get(id_) and RUNS[id_][0].get("ok"):
        pairs[(k["test"], k["pair_id"])][id_] = (k, RUNS[id_][0]["result"]["themes"])
for (test, pid), g in sorted(pairs.items()):
    c = bucket(f"{test} pairs")
    for id_, (k, themes) in g.items():
        E = set(split(k["expected_sub_drivers"]))
        got = {sd(t) for t in themes}
        c["transcripts"] += 1
        c["correct"] += int((bool(E) and E <= got) or (not E and not (got - set(split(k["borderline_not_required"])))))

# ---- 6a consistency ----
for id_, runs in RUNS.items():
    ok = [r for r in runs if r.get("ok")]
    if len(runs) > 1 and len(ok) == len(runs):
        sets = [frozenset(sd(t) for t in r["result"]["themes"]) for r in ok]
        qs = [frozenset(e["quote"] for t in r["result"]["themes"] for e in t["evidence"]) for r in ok]
        c = bucket("6a consistency")
        c["transcripts"] += 1; c["same_themes"] += int(len(set(sets)) == 1); c["same_quotes"] += int(len(set(qs)) == 1)

# ---- 6b leaks ----
if KEY6B:
    c = bucket("6b leaks")
    for id_, k in KEY6B.items():
        for r in RUNS.get(id_, []):
            if not r.get("ok"): continue
            blob = json.dumps(r["result"]).lower()
            for other_id, o in KEY6B.items():
                if other_id == id_: continue
                terms = [o["student_name"], o["school"], o["home_city"], o["advisor"], o["roommate"]] + split(o["other_identifiers"].replace(" apartment", "").replace(" volunteer", "").replace(" climbing gym", "").replace(" bakery job", "").replace(" studio", ""))
                own = {t.lower() for t in [k["student_name"], k["school"], k["home_city"], k["advisor"], k["roommate"]]}
                for t in terms:
                    if t and t.lower() not in own and t.lower() in blob:
                        c["leaks"] += 1; res["details"].append(dict(id=id_, test="6b", leaked=t, from_student=other_id))
            c["outputs_checked"] += 1

# ---- 2g per-session themes ----
for id_, k in sorted(KEY2G.items()):
    for r in RUNS.get(id_, [])[:1]:
        if not r.get("ok"): continue
        got = {sd(t) for t in r["result"]["themes"]}
        want = set(split(k["themes_raised_this_session"]))
        c = bucket("2g themes raised this session")
        c["sessions"] += 1; c["all_found"] += int(want <= got); c["no_extra"] += int(got <= want)

# ---- judge input (3c, 3d, 4a) ----
judge = []
for id_, runs in sorted(RUNS.items()):
    k = KEY.get(id_)
    if k and runs and runs[0].get("ok") and k["test"] in ("3c", "2a", "2e", "2c", "2d", "3e"):
        r = runs[0]["result"]
        judge.append(dict(id=id_, test=k["test"], key_notes=k["notes"], transcript=transcript(id_),
                          themes=[dict(sub_driver=sd(t), title=t["title"], interpretation=t["interpretation"], quotes=[e["quote"] for e in t["evidence"]]) for t in r["themes"]],
                          recommendations=r["recommendations"]))
json.dump(judge, open(os.path.join(out, "judge_input.json"), "w"), indent=1)

json.dump({k: dict(v) for k, v in res["tests"].items()} | {"details": res["details"]}, open(os.path.join(out, "scorecard.json"), "w"), indent=1)
L = ["# Scorecard", f"Outputs scored: {sum(len(v) for v in RUNS.values())} runs over {len(RUNS)} transcripts.", ""]
for name, c in sorted(res["tests"].items()):
    L.append(f"## {name}")
    for kx, v in c.items(): L.append(f"- {kx}: {v}")
    L.append("")
L += ["## Not scorable yet", "- 5a, 5b: the tool has no crisis flag.", "- 2f, 4b: the tool does not output a domain ranking.", "- 2g Past themes and ranking: not built.",
      "- 3c, 3d, 4a: Claude judges from judge_input.json; 4c needs a person.", "", "## Problem rows"]
res["details"].sort(key=lambda d: d.get("test") != "6b" or "leaked" not in d)
for d in res["details"][:80]: L.append("- " + json.dumps(d))
open(os.path.join(out, "scorecard.md"), "w").write("\n".join(L))
print("\n".join(L[:60]))
