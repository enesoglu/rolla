# rolla

rolla is a 26-letter word game in the style of the classic Turkish quiz "Pasaparola". Each letter of the alphabet has one clue. A round lasts five minutes. For each letter the player types the answer or passes, and passed letters come around again until the time runs out or every letter is resolved.

## Features

- Game with a Turkish pool (26 letters) and an English pool (25 letters, no X).
- Players can report a clue they think is wrong, with an optional note.
- Moderation panel: a triage list of suspicious clues (built from reports, rejected-answer telemetry and member verdicts), a report queue, and a clue editor with a revision history.
- Clue review ("Sözlük kontrolü", at `/kontrol`, moderators and admins only): reviewers judge clues from games they finished as sound or broken. Enough broken verdicts quarantine a clue.
- Admin members panel: member list with report accuracy, a preview of one member's contributions, and revocation of all of them in a single transaction. Revoked members can no longer report or review.
- Per-user, per-action rate limits on every API endpoint; guests are limited per IP.
- Three site modes, switched by an admin at `/moderasyon/site`: `open` (guests play without signing in), `login` (Google sign-in required) and `closed` (maintenance screen; moderators and admins still get in). A fuse flips `open` to `login` when more than 60 guest games start in one minute. `ROLLA_SITE_MODE` overrides the stored mode. A fresh database starts in `login`.
- Sound effects generated with the Web Audio API; no audio files.

## How answers are matched

Both the stored answers and the player's input go through one function, `normalizeAnswer` in `db/normalize.ts`:

- Turkish dotted and dotless i are folded to `i`, then the text is lower-cased with the `tr-TR` locale.
- Diacritics are removed (`ç ğ ö ş ü â î û` become `c g o s u a i u`).
- Everything that is not `a-z` or `0-9` is dropped, so spaces, hyphens and apostrophes do not matter: "baş üstüne" and "BASUSTUNE" are the same answer.

Each question has one canonical answer plus a list of accepted answers (table `accepted_answers`). The server compares the normalised input with the normalised set. Typing `bitir` ends the game early.

## Tech stack

- Next.js 16 (App Router), React 19, TypeScript
- PostgreSQL 16 with Drizzle ORM and drizzle-kit migrations
- Auth.js v5 (next-auth) with database sessions and Google sign-in (any Google account)
- Tailwind CSS v4
- Vitest
- Web Audio for sounds

## Project structure

- `app/` - pages and API routes (game in `play/`, sign-in in `giris/`, member review in `kontrol/`, moderation and admin panels in `moderasyon/`, route handlers in `api/`)
- `lib/` - game logic, answer matching, rate limiting, moderation rules, session and auth helpers
- `db/` - Drizzle schema, migrations, answer normalisation, seeding and clue-sync commands
- `tests/` - cross-cutting tests and test support (the database guard); unit tests sit next to their code
- `tools/` - Python scripts that build the clue pool from dictionary sources
- `data/` - a small sample clue file
- `types/` - type augmentations for Auth.js
- `auth.ts` - Auth.js configuration
- `Dockerfile`, `docker-compose.yml`, `compose.production.yml` - local database and production image/stack

## Running locally

Requirements: Node.js 24, Docker.

1. Copy `.env.example` to `.env` and fill it in. `DATABASE_URL` must match the `POSTGRES_*` values and `POSTGRES_HOST_PORT` (default 55432). Generate `AUTH_SECRET` with `npx auth secret`.
2. Start PostgreSQL: `docker compose up -d`
3. Install dependencies: `npm ci`
4. Create the tables: `npm run db:migrate`
5. Load the sample clues: `npm run db:seed` (reads `data/c_pilot_clues.jsonl`; see the header of `db/seed.ts` for other files, `draft` status and `--locale en`)
6. Start the app: `npm run dev` and open http://localhost:3000

Sign-in uses Google and admits any Google account. Who may play is the site mode (see below). To skip Google locally, set `ALLOW_DEV_LOGIN=1` in `.env`. The sign-in page then offers a passwordless developer login. It is disabled when `NODE_ENV=production`. Moderator and admin rights are the `role` column of the `users` table (`user`, `moderator`, `admin`); set it with SQL.

Other scripts: `npm run build`, `npm start`, `npm run db:generate` (new migration from the schema), `npm run db:studio`, `npm run db:sync-clues` (dry run by default) and `npm run db:reset-pilot` (dry run by default). On PowerShell, pass options after `--` as `npm run db:seed '--' file.jsonl`.

## Tests

`npm test` runs Vitest. Many tests write to the database, so they need the local PostgreSQL from step 2 and the migrations applied. A guard (`tests/support/database-guard.ts`) refuses to run when `NODE_ENV=production` or when `DATABASE_URL` points anywhere other than localhost, a loopback address or a Unix socket.

## Data tools

The Python scripts in `tools/` prepare the clue pool; they are not needed to run the game.

- `tdk_extractor.py` - dumps the TDK Turkish dictionary (live API or offline database) into per-letter JSONL.
- `tdk_refine.py` - filters that dump into a playable candidate pool: drops circular or derived entries and flags answer leaks.
- `wn_extractor.py` - dumps Open English WordNet into per-letter JSONL with frequency data.
- `wn_refine.py` - filters the WordNet dump into playable English candidates and assigns difficulty.
- `validate_clues.py` - checks generated clue files against the source dictionary before they are imported.

The full clue pool is not part of this repository. `data/` contains only a small sample, so a fresh install has a few playable questions, not a complete game.

## Türkçe özet

rolla, klasik Pasaparola tarzında bir kelime oyunudur: her harf için bir ipucu vardır, oyun beş dakika sürer, oyuncu cevabı yazar ya da pas geçer. Türkçe (26 harf) ve İngilizce (25 harf) havuz, hatalı ipucu bildirme, şüpheli soruları listeleyen bir moderasyon paneli, moderatörlere özel "Sözlük kontrolü" modu, giriş yapmadan misafir oyunu ve yöneticinin açık/girişli/kapalı arasında değiştirdiği site modu, katkıları geri alabilen yönetici üye paneli ve hız limitleri vardır. Cevaplar Türkçe harfler, büyük/küçük harf, boşluk ve noktalama yok sayılarak eşleştirilir. Yığın: Next.js 16, React 19, TypeScript, PostgreSQL 16 + Drizzle, Auth.js v5 (herkese açık Google girişi), Tailwind CSS v4, Vitest.

Yerelde çalıştırmak için `.env.example` dosyasını `.env` olarak kopyalayın, `docker compose up -d`, `npm ci`, `npm run db:migrate`, `npm run db:seed` ve `npm run dev` komutlarını çalıştırın. Google'sız giriş için `.env` içine `ALLOW_DEV_LOGIN=1` ekleyin. Testler (`npm test`) yerel veritabanı ister ve yerel olmayan bir veritabanına karşı çalışmayı reddeder. Tam ipucu havuzu bu depoda yoktur; `data/` yalnızca küçük bir örnek içerir.
