# Kudos — notes for Claude

In-house employee recognition app. Product lock for Phase 1 lives in the PR description / README;
build only what Phase 1 lists, nothing from "Out of scope".

## Stack
- Next.js (App Router) + TypeScript, deployed on Vercel (crons in `vercel.json`).
- Supabase: Postgres with Row Level Security on every table, migrations in `supabase/migrations`,
  fake seed in `supabase/seed.sql`. Google sign-in via Supabase Auth.
- Slack app via raw Events API / interactivity in Next route handlers (`src/app/api/slack/*`);
  manifest in `slack/manifest.yml`. Every Slack request is signature + timestamp verified.
- Tests: Vitest (`npm test`). Checks: `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`.

## Rules
1. Work only in your own git worktree on a feature branch. Never push to `main`, never merge.
   Don't touch other repos or files outside the worktree.
2. Never read or print secrets (`.env*` files other than `.env.example`, secret stores).
   Every key goes in `.env.example` as an empty placeholder.
3. No deploys, no live Supabase migrations, no Slack app creation, no posts to any real Slack
   workspace. Migrations are repo files only.
4. Don't copy Matter (matterapp.com) code, branding, copy or ritual names (including their
   Friday feedback ritual name). Use our own wording.
5. Seed and test data use fake people only (`@example.com` emails).

## Conventions
- Admin allowlist lives in one place: `src/lib/auth/allowlist.ts` (mirrored into the
  `admin_allowlist` table by migration; a test keeps them in sync).
- Slack calls go through the `SlackClient` interface (`src/lib/slack/client.ts`); tests use the fake.
- Business logic (recap, MVP, celebrations, parsing) is pure functions with unit tests.
- Default timezone is `Asia/Hebron` (`src/lib/config.ts`).
