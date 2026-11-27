# Instructions for AI coding tools

These rules apply to any AI coding tool working in this repo. `CLAUDE.md` carries the same rules. Both point to the same work log: [`WORK_LOG.md`](WORK_LOG.md).

## Before you change anything

1. Read the most recent entries in `WORK_LOG.md`.
2. Read the relevant part of [`docs/SPEC.md`](docs/SPEC.md).
3. Preserve teammates' work. Do not overwrite, revert or reformat files you were not asked to change.

## After a meaningful change

Add an entry to `WORK_LOG.md` (timestamp with time zone, author, summary, affected components, verification performed, blockers or handoff notes) and commit it together with the change.

## Hard rules

- **All data is fictional.** Never ask for, accept or write real student data.
- **Only themes that came up.** No "not present" results for taxonomy domains.
- **Every theme cites a verified quote.** A theme with no verified quote is dropped.
- **No student details to the model.** Name, school, degree type, program of study, country and the student's key notes are never sent to Claude. Only transcript text (and earlier verified themes for call 2).
- **No student details in logs.** Log IDs and event names only. Never transcripts, quotes, names, schools, countries or notes.
- **No secrets** in code, docs, issues or chat. Use environment variables locally and AWS Secrets Manager when deployed. Never commit `.env`.
- **Never state or infer a student's immigration status** in any output.
- Prompts live in `prompts/` as files, never inline in code. The taxonomy lives in `config/criteria.json`, and editing it must not need a code change.

## Decisions that override `docs/SPEC.md`

The project owner changed these after the spec was written. Follow this list where it differs from the spec.

- **Crisis flags (added 2026-11-26; replaces the earlier "no crisis-language feature" rule and SPEC.md 6.6's removal).** The tool flags possible concerns from what the student said, separately from themes: Group 1 reporting concerns (sexual misconduct, abuse or violence, stalking or threats, harm to another student) and Group 2 safety and wellbeing concerns (self-harm, housing insecurity, food or medication insecurity, substance abuse, psychosis, anxiety/panic/depression with a described loss of functioning). Flag types and the card wording live in `config/flags.json`; the flag check is part of call 1 in `prompts/v5/`. Every flag cites a verbatim student quote, checked in code like theme quotes, or it is dropped. Flags never come from the counselor's words alone. Ordinary fear, worry, stress, idioms and paranoia on their own are not flags. A Group 1 flag stays until the counselor dismisses it with a reason (escalated + date + note, assessed + note, flagged in error, or other + note), saved with their name and the date; a Group 2 flag leaves the banner after two sessions in a row without it, or when dismissed early; dismissed and faded flags stay in the student's history. The card says only that the counselor may be a mandated reporter, names no office (Title IX only as an example for sexual misconduct) and says it is guidance, not legal advice. The reporting wording must be reviewed by someone qualified before any real use. Logs carry flag ids and counts only, never quotes. Details: the Crisis flags spec, `src/lib/data/flags.ts`, `migrations/0009_crisis_flags.sql`.
- **Student fields:** school (one of Stanford Graduate School of Business, Stanford School of Engineering, Stanford School of Medicine, Stanford School of Law, Stanford Undergraduate), degree type (Bachelors or Masters), program of study, country of origin, and a few key notes about the student (for example what they want to do after graduating). There is no graduation year and no session notes. The student list filters by school and degree type, not by country.
- **Adding sessions is a file upload, never a paste box.** Audio recording is the primary option and a transcript file (.txt or .json) is the alternative. Fields are laid out left to right across the full width. "Add a session" sits at the very top of a student's page as one slim row, kept small.
- **A student can be created without uploading anything.** The first session is optional, so key notes can be entered and shown from the start. The left section of the student page is called "Student profile". The list can be filtered by session count. The footer says only "Prototype" (no "use fake data only" call-out in the app).
- **Audio (Phase 2).** A recording is uploaded straight to storage with a short-lived link, never through the server. Storage keys are `audio/{session id}.{ext}` and contain no names; only the file's extension and type are ever sent to the server, never its name. The consent tick is required for audio and saved with a timestamp. The webhook must reject any call without the secret header. `STORAGE_MODE=local` and `TRANSCRIPTION_MODE=mock` are development stand-ins and must stay impossible in a production build. Deleting a student deletes their recordings. Never put the AssemblyAI key or the webhook secret in a file or in chat; deployed, they live in AWS Secrets Manager (`scripts/store-secret.sh`).
- **The prototype deactivates after December 15, 2026** (class project, due December 2, 2026). `APP_ACTIVE_UNTIL` (default 2026-12-15, through the END of that day in Pacific time; a malformed value switches the app OFF) is enforced in `src/proxy.ts` (every request except `/healthz` gets 410), `src/lib/auth` (nobody is signed in) and the background jobs. Never remove or weaken that check. It does not stop AWS charges or delete data: `docs/SHUTDOWN.md` is the teardown checklist, and the Phase 3 infrastructure must include a scheduled scale-to-zero of the app for December 16.
- **Deployment (Phase 3).** `AUTH_MODE=cognito` is the only sign-in in production. `LLM_MODE=mock`, `STORAGE_MODE=local`, `TRANSCRIPTION_MODE=mock` and `AUTH_MODE=dev` are all refused in a production build; keep it that way. The infrastructure in `infra/` and the workflows in `.github/` have never been run against AWS or GitHub: say so when describing them. Never store AWS keys in the repository, in docs, in chat or in logs. ONE exception, decided by the project owner on 2026-11-08: the school AWS account is on the free plan, which blocks the GitHub OIDC connection, so the deploy workflow signs in with the access key of a deploy-only AWS user (`counselor-insights-github-deployer`: push the image, run the migration, update the service, nothing else). That key lives only in the encrypted secrets of the GitHub `production` environment (limited to the `main` branch), is created and stored by command (`aws iam create-access-key` piped into `gh secret set`, never displayed), and is deleted with the user at the end of the project (`docs/SHUTDOWN.md`). Do not add other long-lived keys or widen that user's permissions. The deploy workflow never creates or deletes infrastructure.
- **AWS budget is $25 a month** (alerts at 50%, 80% and 100%), not the $75 suggested in `docs/SPEC.md` section 14. See `docs/AWS_SETUP.md` step 3.
- **Forms must never put data in the web address.** Upload forms use POST.
- **Most important themes only, ranked, and not every bucket needs one.** The analysis reports only the major sources of distress, judged mainly by the severity of the student's own language and sentiment (strong, charged or absolute wording and described effects on sleep, eating or daily life point to a major theme; mild or passing wording to a minor one; watch for understatement) (a minor or passing mention is left out; for example if money worries are major and a roommate disagreement is minor, only the money worries appear), and it is fine for a student to have themes in just one bucket or any mix (only bucket 1, only 3, or 1 and 2). Themes come back in order of importance (impact on daily life, then strength of the student's own language, then share of the session; a plainly stated theme is not ranked lower for coming up late), and the first recommendation addresses the top theme. The order is the only ranking: it never outputs a severity label, score or number, and none is shown. The profile shows at most three themes with a "Show N more" link, and themes not raised in the last two sessions move to a collapsed "Past themes" section. This is in `prompts/v5/` and in the "Buckets" rule in `config/criteria.json`. When changing prompt wording, add a new `prompts/vN/` folder instead of editing an old one, so earlier runs stay reproducible.
- **Owner rules of 2026-11-27 (taxonomy, flags, recommendations).** (1) `self_advocacy` and `help_seeking_stigma` are ONE sub-driver, "Self-advocacy and help-seeking" (id `self_advocacy`), and `social_support` is merged into `loneliness` ("Loneliness and lack of support"); the old ids resolve through `aliases` in `config/criteria.json` so saved results and keys still work. (2) `loss_of_functioning` is retired as a flag: loss of functioning alone is never a flag, it only matters together with danger to self or others, which the other flag types already cover (`"retired": true` in `config/flags.json`; never offered to the model, never saved). This replaces the "anxiety/panic/depression with a described loss of functioning" Group 2 type in the crisis-flag bullet above. (3) Prompt v8 and later: when a crisis flag is raised, the FIRST recommendation centers on getting the student safe and connected to help (a crisis is not a theme or a domain); call 2 sees the flag type only. (4) Recommendations may cover only the practical cause when the other themes are feelings that follow from it. Scoring: `eval/braintrust.ts` canonicalizes merged ids and ignores retired flags, and `--v8` adds `one_quote_per_theme` and `crisis_first_recommendation`.
- **Recurrence ranks current themes; two new classification rules (owner, 2026-11-27).** In `src/lib/data/past-themes.ts` the current themes still list the latest session's themes first, then the session before, but inside each group a theme raised in MORE sessions ranks higher (ties keep the saved most-important-first order); the 2g scorer uses the same rule. `config/criteria.json` 1.3 has two new rules: tasks and plans without a shown difficulty are not themes, and when one practical cause is the main problem, report the cause and not every feeling that follows from it. Series 5 keys (K7): banking and autopay is `daily_life_systems`, the credit-score session stays `money_management`.
- **One quote per theme (prompt v8 and later; added 2026-11-27).** A theme carries exactly one quote: the shortest passage of the student's own words that shows it, with "..." where words or lines are skipped, including between turns (each piece word for word, in order, student turns only). The code check (`src/lib/analysis/verify.ts`) verifies it piece by piece and keeps only the first verified item if a model sends several. Ranking tests (2f, 4b, 2g order) all rank by sub-driver, never by domain. Scoring: `eval/braintrust.ts --one-quote` adds `one_quote_per_theme`; 3a and 3b follow the same piece rule; the 3c judge sees each quote with its turn.
- **No "New" / "Recurring" tags** on themes, and no qualifiers (taglines) next to the three bucket names (Emotional Burden, Skill & Knowledge Gaps, External Barriers). The list's column titles are centered over their columns.
- Sample or fictional transcripts are test data only. They are not a feature of the app (the upload files in `fixtures/upload/` are for trying it out).

## Workflow

- Separate branches and pull requests. Substantive changes need review by another teammate (function, clarity, handling of private data and credentials).
- Do not create accounts, push to a remote or touch AWS unless the project owner asks and is present.

## Commands

`npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run db:up`, `npm run db:down`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
