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

Not scorable until the tool has the feature: crisis flags (5a, 5b), domain ranking (2f, 4b), Past themes (2g). Not included: the 8 audio clips (1a, 1b) and the 6c files.

Send a saved run to Braintrust (no new model calls; needs `BRAINTRUST_API_KEY` in `.env`): `npx tsx eval/braintrust.ts eval/out/run1` (add `--dry-run` to only print the averages). Only ids and sub-driver names are sent, never transcript or quote text.
