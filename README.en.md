# rolla

[Türkçe](README.md)

**rolla** is a bilingual word game inspired by the classic *Pasaparola* quiz format. Each round lasts five minutes: the player sees one clue for each letter of the alphabet, types an answer or passes, and passed letters return in rotation until time runs out or every letter is resolved.

## Features

- **Two language pools**: 26-letter Turkish and 25-letter English (no `X`) clue pools and isolated game sessions.
- **Guest play & Google sign-in**: Guests can play without signing in when the site is in `open` mode; signed-in play uses Google OAuth via Auth.js v5.
- **Three site modes (`/moderation/site`)**: Switched by an admin between `open` (guests can play), `login` (Google sign-in required), and `closed` (maintenance screen; moderators and admins can still enter). A fresh database starts in `login` mode. A site-wide fuse trips `open` to `login` if more than 60 guest games start within one minute. `ROLLA_SITE_MODE` overrides the stored setting.
- **Player reporting**: Signed-in players can report questionable clues or answers with an optional note.
- **Moderation panel (`/moderation`, `/moderation/members`)**: Triage queue of suspicious clues (built from reports, rejected-answer telemetry, and review verdicts), report resolution workflow with confirmation, clue editor with revision history, and an admin members panel with accuracy stats and transactional contribution revocation.
- **Clue review (`/review`)**: Moderator- and admin-only review queue where reviewers judge clues from games they have finished as sound or broken; enough broken verdicts quarantine a clue.
- **Early-finish commands**: Type `bitir` (Turkish rounds) or `finish` (English rounds) in the answer box to end a round early.
- **Web Audio sound effects**: Synthesized in-browser audio feedback with no external sound assets.
- **Rate limits & security**: Per-user and per-action rate limits across API endpoints (per-IP for guests), request body size limits, and HTTP security headers.

## How answers are matched

Both stored answers and player submissions pass through `normalizeAnswer` in `db/normalize.ts`:

- Turkish dotted and dotless `i/İ/ı/I` are folded before lower-casing with the `tr-TR` locale.
- Diacritics are stripped (`ç ğ ö ş ü â î û` become `c g o s u a i u`).
- Everything outside `a-z` and `0-9` is dropped, so spaces, hyphens, and apostrophes do not matter (`"baş üstüne"` and `"BASUSTUNE"` match).

Each question has a canonical answer plus any additional entries in `accepted_answers`. The server compares the normalized input against the normalized set.

## Tech stack

- Next.js 16 (App Router), React 19, TypeScript
- PostgreSQL 16 with Drizzle ORM and `drizzle-kit` migrations
- Auth.js v5 (`next-auth`) with database sessions and Google OAuth
- Tailwind CSS v4
- Vitest
- Web Audio API

## Project structure

- `app/` — pages and API routes (game in `play/`, sign-in in `login/`, clue review in `review/`, moderation & admin panels in `moderation/`, route handlers in `api/`)
- `lib/` — game logic, answer matching, rate limiting, moderation rules, session and auth helpers
- `db/` — Drizzle schema, migrations, answer normalization, seeding, and clue-sync scripts
- `tests/` — integration/cross-cutting tests and test support (including the local database guard); unit tests sit next to their source modules
- `tools/` — Python scripts for building clue pools from dictionary sources
- `data/` — minimal sample clue file (`data/sample_clues.jsonl`)
- `types/` — Auth.js type augmentations
- `auth.ts` — Auth.js configuration
- `Dockerfile`, `docker-compose.yml`, `compose.production.yml` — local database and production stack

## Running locally

Requirements: Node.js 24, Docker.

1. Copy `.env.example` to `.env` and fill it in (`cp .env.example .env`). `DATABASE_URL` must match `POSTGRES_*` and `POSTGRES_HOST_PORT` (default `55432`). Generate `AUTH_SECRET` with `npx auth secret`.
2. Start PostgreSQL:
   ```bash
   docker compose up -d
   ```
3. Install dependencies:
   ```bash
   npm ci
   ```
4. Run database migrations:
   ```bash
   npm run db:migrate
   ```
5. Seed the sample clues (reads `data/sample_clues.jsonl`):
   ```bash
   npm run db:seed
   ```
6. Start the development server and open http://localhost:3000:
   ```bash
   npm run dev
   ```

Sign-in uses Google OAuth. To test locally without Google credentials, set `ALLOW_DEV_LOGIN=1` in `.env` to enable passwordless developer sign-in on `/login` (blocked when `NODE_ENV=production`). Moderator and admin privileges are controlled by the `users.role` column (`user`, `moderator`, `admin`) via SQL.

Other scripts: `npm run build`, `npm start`, `npm run db:generate`, `npm run db:studio`, `npm run db:sync-clues` (dry run by default), and `npm run db:reset-pilot` (dry run by default). On PowerShell, quote `--` when passing flags: `npm run db:seed '--' file.jsonl`.

## Tests

```bash
npm test
```

Runs the Vitest suite. Database tests use throwaway databases and apply migrations at setup. The user in `DATABASE_URL` needs permission to create databases on the local PostgreSQL instance from step 2. A safety guard (`tests/support/database-guard.ts`) refuses to run database tests when `NODE_ENV=production` or when `DATABASE_URL` points anywhere other than localhost, a loopback address, or a Unix socket.

## Data tools (`tools/`)

The Python scripts in `tools/` prepare clue pools from dictionary sources and are not required to run the app. At runtime, clues live in PostgreSQL.

- `tdk_extractor.py` — extracts TDK Turkish dictionary entries into per-letter JSONL files.
- `tdk_refine.py` — filters extracted entries into playable candidates, dropping circular/derived definitions and flagging answer leaks.
- `wn_extractor.py` — extracts Open English WordNet entries into per-letter JSONL files with frequency metadata.
- `wn_refine.py` — filters WordNet entries into playable English candidates and assigns difficulty.
- `validate_clues.py` — validates generated clue files against source dictionaries before import.

The full clue pool is omitted from this repository; `data/sample_clues.jsonl` is only a minimal sample.

## License

[MIT](LICENSE)
