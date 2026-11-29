#!/usr/bin/env python3
"""Test-set coverage: every sub-driver in config/criteria.json should appear as an expected theme in at least one
test transcript key (3 per sub-driver for 2a). Prints counts per sub-driver. Fictional data only."""
import csv, glob, json, collections
crit = json.load(open("config/criteria.json"))
count, count2a = collections.Counter(), collections.Counter()
for f in glob.glob("eval/keys/*.csv"):
    for r in csv.DictReader(open(f)):
        for s in (r.get("expected_sub_drivers") or "").split(";"):
            s = s.strip()
            if s:
                count[s] += 1
                if r.get("test") == "2a": count2a[s] += 1
print(f"{'sub-driver':36} all keys  2a keys")
for s in crit["sub_drivers"]:
    flag = "" if count2a[s["id"]] >= 3 else "   <- under 3 in 2a" if count[s["id"]] else "   <- NOT COVERED"
    print(f"{s['id']:36} {count[s['id']]:8} {count2a[s['id']]:8}{flag}")
