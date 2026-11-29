#!/usr/bin/env python3
"""1a word error rate and 1b speaker-label accuracy for one clip.
Usage: python3 eval/wer.py eval/audio-scripts/clip1-clean.txt eval/audio-out/clip1.json
The script file has lines 'Counselor: ...' / 'Student: ...'. Words are lowercased and stripped of punctuation.
WER = (substitutions + deletions + insertions) / reference words. Speaker accuracy = share of matched words whose
AssemblyAI speaker label maps to the right role (the label-to-role mapping is chosen to give the best score)."""
import difflib, json, re, sys, itertools
UNITS = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split())}
TENS = {w: 10 * (i + 2) for i, w in enumerate("twenty thirty forty fifty sixty seventy eighty ninety".split())}
ORD = {"first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10,
       "eleventh": 11, "twelfth": 12, "thirteenth": 13, "fourteenth": 14, "fifteenth": 15, "sixteenth": 16, "seventeenth": 17,
       "eighteenth": 18, "nineteenth": 19, "twentieth": 20, "thirtieth": 30}
def numbers_to_digits(toks):
    """Spoken numbers become digits so 'fifteenth' = '15th', 'two thousand four hundred' = '2400', 'four seven two nine one' = '47291'.
    Number formatting is not a transcription error."""
    out, i = [], 0
    while i < len(toks):
        t = toks[i]
        if t in ORD: out.append(str(ORD[t])); i += 1; continue
        is_num = lambda x: x in UNITS or x in TENS or x in ("hundred", "thousand")
        if is_num(t) or (t == "a" and i + 1 < len(toks) and toks[i + 1] in ("hundred", "thousand")):
            j = i + (1 if t == "a" else 0); seq = []
            while j < len(toks) and (is_num(toks[j]) or toks[j] == "and" and j + 1 < len(toks) and is_num(toks[j + 1])):
                if toks[j] != "and": seq.append(toks[j])
                j += 1
            if len(seq) >= 3 and all(x in UNITS and UNITS[x] < 10 for x in seq):   # read digit by digit
                out.append("".join(str(UNITS[x]) for x in seq))
            else:
                total = cur = 0
                for x in (["one"] if t == "a" else []) + seq:
                    if x in UNITS: cur += UNITS[x]
                    elif x in TENS: cur += TENS[x]
                    elif x == "hundred": cur = max(cur, 1) * 100
                    elif x == "thousand": total += max(cur, 1) * 1000; cur = 0
                out.append(str(total + cur))
            i = j; continue
        out.append(t); i += 1
    return out
def norm(s):
    s = s.lower().replace("-", " ")
    s = re.sub(r"(\d),(\d)", r"\1\2", s)                       # 2,400 -> 2400
    s = re.sub(r"\$(\d+)", r"\1 dollars", s)                    # $2400 -> 2400 dollars
    s = re.sub(r"(\d+)(st|nd|rd|th)\b", r"\1", s)               # 15th -> 15
    toks = numbers_to_digits(re.sub(r"[^a-z0-9' ]", " ", s).split())
    return [t for t in toks if t != "dollars"]   # '$1,800' and 'eighteen hundred' are the same amount; the word 'dollars' is not scored
ref_words, ref_roles = [], []
for line in open(sys.argv[1]):
    if ":" in line:
        role, text = line.split(":", 1)
        w = norm(text); ref_words += w; ref_roles += [role.strip().lower()] * len(w)
res = json.load(open(sys.argv[2]))
hyp = [(tok, w.get("speaker")) for w in res.get("words", []) for tok in norm(w["text"])]   # '$2,400' -> '2', '400'
hyp_words = [t for t, _ in hyp]
# word error rate by edit distance
n, m = len(ref_words), len(hyp_words)
d = list(range(m + 1))
for i in range(1, n + 1):
    prev, d[0] = d[0], i
    for j in range(1, m + 1):
        cur = d[j]
        d[j] = min(d[j] + 1, d[j - 1] + 1, prev + (ref_words[i - 1] != hyp_words[j - 1]))
        prev = cur
print(f"reference words {n}, transcribed words {m}, WER {d[m] / n:.1%}")
# speaker accuracy on aligned words
sm = difflib.SequenceMatcher(None, ref_words, hyp_words, autojunk=False)
pairs = [(ref_roles[a + k], hyp[b + k][1]) for a, b, size in sm.get_matching_blocks() for k in range(size)]
labels = sorted({l for _, l in pairs if l})
roles = sorted(set(ref_roles))
best = 0
for perm in itertools.permutations(labels, min(len(labels), len(roles))):
    mp = dict(zip(perm, roles))
    best = max(best, sum(mp.get(l) == r for r, l in pairs))
print(f"matched words {len(pairs)}, speaker labels correct {best / max(len(pairs), 1):.1%}, labels seen {labels}")
# where the words differ (so formatting-only differences, such as '15th' for 'fifteenth', are easy to spot)
for tag, a1, a2, b1, b2 in sm.get_opcodes():
    if tag != "equal":
        print(f"  {tag}: said '{' '.join(ref_words[a1:a2])}' -> transcribed '{' '.join(hyp_words[b1:b2])}'")
