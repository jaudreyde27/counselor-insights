#!/usr/bin/env python3
"""6b, log side: searches text log files for the planted identifiers of the five fictional 6b students
(name, school, home city, country, advisor, roommate, other identifiers). Fictional data only.
Usage: python3 eval/leak_logs.py <log file> [<log file> ...]
Prints the number of hits per identifier; the app should log ids and event names only, so any hit is a leak."""
import csv, glob, re, sys
rows = []
for f in glob.glob("eval/keys/*.csv"):
    rd = csv.DictReader(open(f))
    if rd.fieldnames and "student_name" in rd.fieldnames:
        rows += list(rd)
terms = {}
for r in rows:
    for k in ("student_name", "school", "home_city", "country", "advisor", "roommate"):
        if r.get(k): terms[r[k]] = r["transcript_id"]
    for t in (r.get("other_identifiers") or "").split(";"):
        t = re.sub(r"\s+(apartment|volunteer|climbing gym|bakery job|studio)$", "", t.strip())
        if t: terms[t] = r["transcript_id"]
total = 0
for path in sys.argv[1:]:
    text = open(path, errors="ignore").read().lower()
    hits = {t: text.count(t.lower()) for t in terms if t.lower() in text}
    print(f"{path}: {len(text)} characters searched, {len(terms)} identifiers, {sum(hits.values())} hits")
    for t, n in hits.items(): print(f"  LEAK: '{t}' ({terms[t]}) x{n}")
    total += sum(hits.values())
sys.exit(1 if total else 0)
