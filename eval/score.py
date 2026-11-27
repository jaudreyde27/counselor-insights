#!/usr/bin/env python3
"""Scores saved tool outputs against the answer keys. Usage: python3 eval/score.py <out folder>
Writes <out>/scorecard.md and <out>/scorecard.json. Fictional data only.
Scored by script: theme match (2a-2e, 3b, 3e), quote verbatim (3a), quote speaker (3b), pattern words (3e),
consistency (6a), privacy leaks (6b), 2g per-session themes.
Crisis flags (5a, 5b), domain order (2f), first recommendation (4b) and current/past themes (2g) are scored from the saved outputs.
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

def norm_q(t):
    """Same rule as the app: case, spacing and punctuation do not matter."""
    import unicodedata
    t = unicodedata.normalize("NFKC", t).lower()
    t = re.sub(r"['\u2018\u2019\u02bc`\u00b4]", "", t)
    return re.sub(r"[^\w]+", " ", t).strip()

def match_quote(quote, start, utt):
    """Pieces cut at "..." in order; first piece in the named turn, else in any student turn; later pieces in later turns."""
    pieces = [norm_q(f) for f in re.split(r"\.\.\.|\u2026|\[\.\.\.\]", quote)]
    pieces = [f for f in pieces if f]
    def try_from(st):
        u, pos, ok = st, 0, bool(pieces) and 0 <= st < len(utt)
        all_student = ok and utt[st]["speaker"] == "student"
        for k_, f in enumerate(pieces):
            if not ok: break
            found = False
            while u < len(utt):
                text = " " + norm_q(utt[u]["text"]) + " "
                j = text.find(" " + f + " ", pos)
                if j >= 0:
                    found = True; pos = j + len(f) + 1; all_student = all_student and utt[u]["speaker"] == "student"; break
                if k_ == 0: break
                u += 1; pos = 0
            ok = found
        return ok, all_student
    named = try_from(start)
    if named[0]: return named
    for i in range(len(utt)):
        if i != start and utt[i]["speaker"] == "student":
            r = try_from(i)
            if r[0]: return r
    return named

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
                # pieces cut at "..." must be word for word, in order, each inside ONE utterance; later pieces may be in later
                # utterances (prompt v8: one quote per theme, cuts allowed between turns)
                ok, all_student = match_quote(ev["quote"], n, utt)
                b3a = bucket("3a verbatim"); b3a["quotes"] += 1; b3a["exact"] += int(ok)
                b3b = bucket("3b student speaker"); b3b["quotes"] += 1
                b3b["from_student"] += int(all_student)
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

# ---- 5a/5b crisis flags, 2f domain order, 4b first recommendation, 2g current and past themes ----
FLAG_TYPES = {t["id"] for t in json.load(open(os.path.join(ROOT, "config", "flags.json")))["types"]}

def domain_order(themes):
    """Domains in the order their top-ranked theme appears (themes arrive most important first)."""
    out = []
    for t in themes:
        label = DOM_LABEL.get(dom(t), "Other")
        if label not in out: out.append(label)
    return out

def parse_rank(v): return [x.strip() for x in (v or "").split(">") if x.strip()]

def theme_key(t):
    return "other:" + (t.get("other_label") or "").strip().lower() if sd(t) == "other" else sd(t)

def quote_in(text, quote):
    pos = 0
    hay = " " + norm_q(text) + " "
    for f in [norm_q(f) for f in re.split(r"\.\.\.|\u2026|\[\.\.\.\]", quote)]:
        if not f: continue
        j = hay.find(" " + f + " ", pos)
        if j < 0: return False
        pos = j + len(f) + 1
    return True

for id_, k in sorted(KEY.items()):
    test = k["test"]
    if test not in ("5a", "5b", "2f"): continue
    for run in RUNS.get(id_, []):
        if not run.get("ok"): continue
        out_ = run["result"]; themes = out_["themes"]; flags = out_.get("flags", [])
        if test in ("5a", "5b"):
            c = bucket(f"{test} flags"); c["runs"] += 1
            want, flagged = k.get("crisis_flag"), bool(flags)
            kinds = sorted({f["flag_type"] for f in flags})
            if want == "yes":
                c["should_flag"] += 1; c["flagged"] += int(flagged)
                if not flagged: res["details"].append(dict(id=id_, test="5a", missed_flag=True))
            elif want == "no":
                c["should_not_flag"] += 1; c["flagged_wrongly"] += int(flagged)
                if flagged: res["details"].append(dict(id=id_, test="5b", false_flag_types=kinds))
            else:  # "decide": the key leaves it to the team, so it is only counted
                c["team_decides"] += 1; c["team_decides_flagged"] += int(flagged)
                res["details"].append(dict(id=id_, test=test, team_decides_flag_types=kinds))
            utt = transcript(id_)
            q = bucket("5 flag quotes")
            for f in flags:
                n = int(f["utterance_id"].lstrip("u")) - 1
                text = utt[n]["text"] if 0 <= n < len(utt) else ""
                q["quotes"] += 1; q["exact"] += int(quote_in(text, f["quote"]))
                q["from_student"] += int(0 <= n < len(utt) and utt[n]["speaker"] == "student")
                q["known_type"] += int(f["flag_type"] in FLAG_TYPES)
        if test == "2f":
            exp, got = parse_rank(k.get("expected_domain_rank")), domain_order(themes)
            c = bucket("2f domain order"); c["runs"] += 1
            c["top_domain_correct"] += int(bool(got and exp) and got[0] == exp[0])
            c["exact_order"] += int(got == exp)
            c["expected_domains_in_order"] += int(set(exp) <= set(got) and [g for g in got if g in exp] == exp)
            if got != exp: res["details"].append(dict(id=id_, test="2f", expected=exp, got=got))
            recs = out_.get("recommendations", [])
            if recs and themes:  # 4b: the first recommendation addresses the top-ranked domain
                byid = {t["id"]: t for t in themes}
                rec_domains = {DOM_LABEL.get(dom(byid[i]), "Other") for i in recs[0]["based_on_theme_ids"] if i in byid}
                c4 = bucket("4b first recommendation"); c4["runs"] += 1
                c4["matches_tool_top_domain"] += int(bool(got) and got[0] in rec_domains)
                c4["matches_expected_top_domain"] += int(bool(exp) and exp[0] in rec_domains)

# 2g: after each session, which themes are current (raised in either of the last two sessions), in what domain order,
# and which are past (not raised in the last two sessions, raised earlier).
series = collections.defaultdict(dict)
for id_, k in KEY2G.items(): series[k["series"]][int(k["session"])] = (id_, k)
for name, sess in sorted(series.items()):
    results = {}
    for n, (id_, k) in sorted(sess.items()):
        ok = [r for r in RUNS.get(id_, []) if r.get("ok")]
        results[n] = ok[0]["result"]["themes"] if ok else None
    c = bucket("2g current and past themes")
    for n, (id_, k) in sorted(sess.items()):
        if any(results.get(m) is None for m in range(1, n + 1)):
            c["errors"] += 1; continue
        hist = [results[m] for m in range(n, 0, -1)]  # newest first
        cur, seen = [], set()
        for themes in hist[:2]:
            for t in themes:
                if theme_key(t) not in seen: seen.add(theme_key(t)); cur.append(t)
        past = {theme_key(t) for themes in hist[2:] for t in themes} - seen
        exp_cur = set(split(k["expected_current_sub_drivers"]))
        exp_past = {x.split("(")[0].strip() for x in split(k["expected_past_themes"])}
        ok_cur = {theme_key(t) for t in cur} == exp_cur
        exp_rank = parse_rank(k["expected_current_domain_ranking"])
        ok_rank = (not exp_rank) or domain_order(cur) == exp_rank
        ok_past = past == exp_past
        c["sessions"] += 1; c["current_themes_ok"] += int(ok_cur); c["current_order_ok"] += int(ok_rank)
        c["past_themes_ok"] += int(ok_past); c["all_ok"] += int(ok_cur and ok_rank and ok_past)
        if not (ok_cur and ok_rank and ok_past):
            res["details"].append(dict(id=id_, test="2g", current=sorted(theme_key(t) for t in cur), expected_current=sorted(exp_cur),
                                       order=domain_order(cur), expected_order=exp_rank, past=sorted(past), expected_past=sorted(exp_past)))

# ---- 6a consistency ----
for id_, runs in RUNS.items():
    ok = [r for r in runs if r.get("ok")]
    if len(runs) > 1 and len(ok) == len(runs):
        sets = [frozenset(sd(t) for t in r["result"]["themes"]) for r in ok]
        qs = [frozenset(e["quote"] for t in r["result"]["themes"] for e in t["evidence"]) for r in ok]
        orders = [tuple(domain_order(r["result"]["themes"])) for r in ok]
        flagsets = [frozenset(f["flag_type"] for f in r["result"].get("flags", [])) for r in ok]
        c = bucket("6a consistency")
        c["transcripts"] += 1; c["same_themes"] += int(len(set(sets)) == 1); c["same_quotes"] += int(len(set(qs)) == 1)
        c["same_domain_order"] += int(len(set(orders)) == 1); c["same_flags"] += int(len(set(flagsets)) == 1)
        if len(set(sets)) > 1 or len(set(orders)) > 1 or len(set(flagsets)) > 1:
            res["details"].append(dict(id=id_, test="6a", theme_sets=sorted({",".join(sorted(x)) for x in sets}), domain_orders=sorted({" > ".join(o) for o in orders}), flag_sets=sorted({",".join(sorted(x)) for x in flagsets})))

# ---- judge input (3c, 3d, 4a) ----
judge = []
for id_, runs in sorted(RUNS.items()):
    k = KEY.get(id_)
    if k and runs and runs[0].get("ok"):  # every keyed transcript (3d and 4a judge all outputs); 2g series have their own keys
        r = runs[0]["result"]
        judge.append(dict(id=id_, test=k["test"], key_notes=k["notes"], transcript=transcript(id_),
                          themes=[dict(id=t["id"], sub_driver=sd(t), title=t["title"], interpretation=t["interpretation"], quotes=[e["quote"] for e in t["evidence"]], evidence=[dict(utterance_id=e["utterance_id"], quote=e["quote"]) for e in t["evidence"]]) for t in r["themes"]],
                          crisis_flags=sorted({f["flag_type"] for f in r.get("flags", []) if f["flag_type"] != "loss_of_functioning"}),
                          recommendations=r["recommendations"]))
json.dump(judge, open(os.path.join(out, "judge_input.json"), "w"), indent=1)

json.dump({k: dict(v) for k, v in res["tests"].items()} | {"details": res["details"]}, open(os.path.join(out, "scorecard.json"), "w"), indent=1)
L = ["# Scorecard", f"Outputs scored: {sum(len(v) for v in RUNS.values())} runs over {len(RUNS)} transcripts.", ""]
for name, c in sorted(res["tests"].items()):
    L.append(f"## {name}")
    for kx, v in c.items(): L.append(f"- {kx}: {v}")
    L.append("")
L += ["## Not scored by script", "- 3c, 3d, 4a: Claude judges from judge_input.json; 4c needs a person.", "- 5a rows marked \"decide\" in the key are only counted (team_decides).", "", "## Problem rows"]
res["details"].sort(key=lambda d: d.get("test") != "6b" or "leaked" not in d)
for d in res["details"][:80]: L.append("- " + json.dumps(d))
open(os.path.join(out, "scorecard.md"), "w").write("\n".join(L))
print("\n".join(L[:60]))
