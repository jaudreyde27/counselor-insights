# Eval harness

Fictional data only. `transcripts/` holds the test transcripts (one JSON file each, same format as `fixtures/transcripts/`), and `keys/` holds the answer keys exported from the team's Drive folder "Eval Materials".

```bash
# run every transcript (add --filter "^P-2a" for one test, --repeat 5 for run-to-run consistency)
npx tsx eval/run.ts --out eval/out/run1 --concurrency 4
# score the saved outputs
python3 eval/score.py eval/out/run1
```

`LLM_MODE=mock` only tests the harness. Real results need Bedrock access (see the main README). The scorecard is written to `eval/out/run1/scorecard.md`; `judge_input.json` holds what Claude judges for 3c, 3d and 4a.

6c files that need no recording (silence, noise, corrupt, wrong type): `eval/make-6c-files.sh` (needs ffmpeg).

Scored by script now that the tool has the features: crisis flags (5a: flagged when the key says yes; 5b: no flag; 5a rows marked "decide" are only counted; flag quotes are checked word for word and must be student lines), domain order (2f: top domain, full order), first recommendation (4b: addresses the top-ranked domain), and current / past themes after each session (2g: which themes are current, their domain order, which are past). The scorer works out 2g from the saved outputs with the same rule as the app: current = raised in either of the last two sessions. Judged by Claude: 3c, 3d, 4a (`judge_input.json`); 4c needs a person. Not included: the 8 audio clips (1a, 1b) and the 6c files.

Send a saved run to Braintrust (no new model calls; needs `BRAINTRUST_API_KEY` in `.env`): `npx tsx eval/braintrust.ts eval/out/run1` (add `--dry-run` to only print the averages). Only ids and sub-driver names are sent, never transcript or quote text.
