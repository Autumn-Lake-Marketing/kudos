# Kudos

Kudos is our in-house employee recognition app. Teammates thank each other in Slack, Kudos
posts a card in the kudos channel and DMs the people recognized, shares a weekly recognition
recap and celebrates birthdays and work anniversaries. Admins run everything from a small web
dashboard.

**What's in Phase 1**

- **Kudos in Slack:** `/kudos @person #value message`, a **Give kudos** message shortcut, and a
  form (modal) for picking people, a value and a message. Each kudos is posted as a card in the
  kudos channel (people can react to it) and every recipient gets a DM.
- **Company values:** Teamwork 🤝, Compassion 💛, Going the Extra Mile 🚀, Integrity 🧭 and
  Growth 🌱 to start; admins can edit them.
- **Weekly recognition recap:** every Sunday morning: how many kudos, the top values,
  shout-outs and the **Kudos MVP** (most kudos received; ties go to whoever was thanked by more
  different people).
- **Celebrations:** birthdays and work anniversaries, posted each morning.
- **Web app:** anyone on the team signs in with Google to see kudos they received and gave,
  plus the team feed.
- **Admin dashboard:** values, people (Slack sync, birthdays, start dates, CSV import),
  channel settings, analytics, CSV export and **test mode** buttons to run the recap,
  celebrations and Slack sync on demand.

---

## Set up staging (step by step)

Staging is a full copy of Kudos with **fake data** and a **test Slack workspace**, so you
can try everything safely. Plan for about an hour. You'll need accounts on
[Supabase](https://supabase.com), [Vercel](https://vercel.com), [Google Cloud](https://console.cloud.google.com)
and [Slack](https://slack.com) (a free workspace is fine).

### 1. Create a test Slack workspace

Go to <https://slack.com/get-started#/createnew> and create a free workspace (for example
"Autumn Lake Kudos Test"). Add a channel called **#kudos**. Invite a couple of test accounts
if you want to try giving kudos to someone else.

### 2. Create the staging database (Supabase)

1. In Supabase, click **New project**. Call it `kudos-staging` and pick a region near you.
   Save the database password somewhere safe.
2. When it's ready, open **Project Settings → API** (or **API Keys**) and keep this tab open.
   You'll need three values:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **anon / publishable key** → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **service_role / secret key** → `SUPABASE_SERVICE_ROLE_KEY` (keep this one private)
3. Load the tables and the fake data. Either:
   - **Easiest (no installs):** open **SQL Editor**, then paste and run each file in
     [`supabase/migrations/`](supabase/migrations) **in filename order**, then paste and run
     [`supabase/seed.sql`](supabase/seed.sql). Or:
   - **With the Supabase CLI:** from this folder run
     ```bash
     npx supabase login
     npx supabase link --project-ref <your-project-ref>
     npx supabase db push --include-seed
     ```

   The seed adds 15 fictional employees (all `@example.com`), their birthdays and work
   anniversaries, and about 8 weeks of kudos so the analytics look real. **Only load the seed
   on staging, never on production.**

### 3. Turn on Google sign-in

Not ready for Google yet? You can skip this step for now and use
[open access](#staging-without-sign-in-open-access) instead.

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create (or pick)
   a project, then **Create credentials → OAuth client ID → Web application**.
2. Under **Authorized redirect URIs** add your Supabase callback:
   `https://<your-project-ref>.supabase.co/auth/v1/callback` (Supabase shows this exact URL
   on the Google provider page).
3. Copy the **Client ID** and **Client secret**.
4. In Supabase go to **Authentication → Sign In / Providers → Google**, switch it on, and
   paste the Client ID and secret.
5. In the same area, turn **off** email sign-ups (Kudos only uses Google).
6. Go to **Authentication → URL Configuration**:
   - **Site URL:** your staging address, e.g. `https://kudos-staging.vercel.app`
   - **Redirect URLs:** add `https://kudos-staging.vercel.app/auth/callback`

   (You'll know the exact Vercel address after step 4; come back and fill it in.)

### 4. Put the app on Vercel

1. In Vercel, click **Add New → Project** and import the `AutumnAvi/kudos` GitHub repo.
2. Before deploying, open **Environment Variables** and add these (leave anything you don't
   have yet empty for now and add it later; redeploy after changing variables):

   | Name | What to paste |
   | --- | --- |
   | `NEXT_PUBLIC_SITE_URL` | Your staging address, e.g. `https://kudos-staging.vercel.app` |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL (step 2) |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon / publishable key (step 2) |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role / secret key (step 2) |
   | `SLACK_SIGNING_SECRET` | From the Slack app (step 5) |
   | `SLACK_BOT_TOKEN` | From the Slack app, starts with `xoxb-` (step 5) |
   | `CRON_SECRET` | Any long random text, e.g. the output of `openssl rand -hex 32` |
   | `KUDOS_TIMEZONE` | Optional. Defaults to `Asia/Hebron` |
   | `KUDOS_OPEN_ACCESS` | Optional, staging only. `1` turns off sign-in (see [open access](#staging-without-sign-in-open-access)) |
   | `KUDOS_OPEN_ACCESS_EMAIL` | Optional, staging only. Who open-access visitors count as |

3. Click **Deploy**. Vercel also sets up the two scheduled jobs from [`vercel.json`](vercel.json)
   (see [Schedule](#schedule)). Vercel automatically sends `CRON_SECRET` with each scheduled
   run; Kudos rejects any run without it.

### 5. Create the Slack app from the manifest

1. Open [`slack/manifest.yml`](slack/manifest.yml) and replace every
   `https://YOUR-APP.vercel.app` with your staging address (there are three).
2. Go to <https://api.slack.com/apps> → **Create New App → From a manifest**, pick your
   **test** workspace, and paste the edited manifest. Click **Create**.
3. Click **Install to Workspace** and allow it.
4. Copy two values into Vercel's environment variables, then **redeploy**:
   - **Basic Information → App Credentials → Signing Secret** → `SLACK_SIGNING_SECRET`
   - **OAuth & Permissions → Bot User OAuth Token** → `SLACK_BOT_TOKEN`
5. Back in the Slack app settings, open **Event Subscriptions**. If the Request URL shows a
   warning, click **Retry**: it should turn green ("Verified") now that the app is deployed.

### 6. First sign-in and settings

1. Open your staging address and click **Sign in with Google** using one of the admin emails
   (`avweinreb@autumnlakemarketing.com`, `avweinreb@gmail.com` or `avi@autumnlakemarketing.com`).
   With open access on, there's no sign-in: you land straight on the home page.
2. Click **Admin → Settings**, choose **#kudos** as the kudos channel (and, if you want, a
   separate celebrations channel), and save.
3. Click **Admin → People → Sync Slack users now** to pull in your test workspace's members.
   Kudos also adds new people automatically when they join Slack or use `/kudos`.
4. Optional: add birthdays and start dates on the People page, or import a CSV
   (`email,birthday,work_start_date`, with birthday as `MM-DD` and start date as `YYYY-MM-DD`).
   Rows with problems are listed so you can fix and re-import them.

### 7. Try it (test mode)

- In Slack, type `/kudos @someone #teamwork thanks for the help!` and check #kudos and their DMs.
- Type `/kudos` on its own to open the form, or use **⋯ → Give kudos** on any message.
- In **Admin → Test mode** click **Run weekly recap now**, **Run celebrations now** or **Sync
  Slack users now**. Pick a **Pretend today is** date to time-travel, for example a seeded
  person's birthday. Test mode always posts and never interferes with the regular schedule.
  It shows you a copy of exactly what was posted.

### Staging without sign-in (open access)

Until Google sign-in is set up (step 3), you can let staging skip sign-in completely:

1. In Vercel, open the project → **Settings → Environment Variables** and add
   `KUDOS_OPEN_ACCESS` with the value `1`.
2. Optional: add `KUDOS_OPEN_ACCESS_EMAIL` to choose who every visitor counts as. If you leave
   it out, it's `avweinreb@autumnlakemarketing.com`, which is already an admin.
3. Redeploy.

Now anyone who opens the staging address skips sign-in, is treated as that email, and can
use **Admin**. The pages show the real staging data from Supabase (not the fake demo data),
and a yellow strip at the top of every page says "Staging: open access, no login". The
sign-in page just sends you to the home page. If someone does have a real Google sign-in,
Kudos uses that instead.

**Never turn this on for production.** Anyone with the link gets full admin access,
including changing settings and posting to Slack from Test mode. To go back to normal
Google sign-in, delete `KUDOS_OPEN_ACCESS` (or set it to anything other than `1`) and
redeploy.

---

## Using Kudos in Slack

| You type | What happens |
| --- | --- |
| `/kudos @maya #teamwork thanks for jumping in!` | Kudos for Maya with the Teamwork value |
| `/kudos @maya @dan great launch` | Kudos for both (the value is optional) |
| `/kudos` | Opens the form |
| `/kudos help` | Shows how it works and the value tags |
| **⋯ → Give kudos** on a message | Opens the form with the message's author filled in and links that message |

Value tags are the value name in lowercase with dashes, e.g. `#going-the-extra-mile`. Typing
the full name (`Going the Extra Mile`) right after the people works too. If a tag isn't a
known value, Kudos replies with the list instead of guessing.

## Schedule

| Job | When (UTC) | Asia/Hebron time | What it does |
| --- | --- | --- | --- |
| Weekly recap | Sundays 06:00 | 08:00 (winter) / 09:00 (summer) | Recap of last Sunday–Saturday in #kudos |
| Celebrations | Daily 05:00 | 07:00 / 08:00 | Today's birthdays and work anniversaries; posts nothing on a quiet day |

Each job posts at most once per week or day, even if Vercel retries. Birthdays on Feb 29 are
celebrated on Feb 28 in other years. Admins can turn either job off in Settings.

## Admins

Admin access is limited to the three emails above. The list lives in one place,
[`src/lib/auth/allowlist.ts`](src/lib/auth/allowlist.ts), and the database gets the same list
from a migration (a test checks they match). To change admins, edit both in one pull request.
Everyone else who signs in with Google and is in the team directory (synced from Slack) sees
their own kudos and the team feed.

## Fulfillment providers

In this phase **every prize is fulfilled by hand** (the "manual" provider): an admin buys the
gift card, orders the T-shirt or books the lunch themselves, then moves the request along in
**Admin → Redemptions** and pastes the order reference, tracking link or gift-card code. Kudos
never buys anything, never charges a card and never sends money.

The code also has two **stub** adapters behind the same `FulfillmentProvider` interface
(`src/lib/fulfillment`), so a later phase can automate ordering without changing the rest of the
app:

| Adapter | For | Env flag | Settings a real version would need |
| --- | --- | --- | --- |
| Tremendous | Gift cards (Tango Card would fit the same slot) | `KUDOS_TREMENDOUS_ENABLED` | `KUDOS_TREMENDOUS_API_KEY`, `KUDOS_TREMENDOUS_FUNDING_SOURCE_ID` |
| Printful | Print-on-demand apparel | `KUDOS_PRINTFUL_ENABLED` | `KUDOS_PRINTFUL_API_KEY`, `KUDOS_PRINTFUL_STORE_ID` |

**Leave all of these empty.** With a flag off (the default) the adapter is never used and any
call to it returns a clear "turned off" error. Even with a flag set to `1` the stub places no
orders and makes no network calls; it refuses with a "stub only" message, so the admin has to
fulfill by hand. **Admin → Settings → Fulfillment providers** shows each adapter's status and
whether its settings are present (never their values).

What a later phase would need before turning one on (plain English):

1. **A business account with the vendor**, set up by Avi: for Tremendous (or Tango Card) a
   funded balance to pay for gift cards; for Printful a store with the products, sizes and colors
   that match the Apparel prizes.
2. **Sandbox first.** Use the vendor's test environment and test keys, never live keys, until
   orders look right end to end.
3. **Replace the stub's method bodies** (place order, issue code, mark shipped) with real API
   calls, keep the "turned off" check, and add tests with a fake HTTP client. The code would be
   saved through the same `transition_redemption` database function, so points rules don't change.
4. **Put the keys in Vercel's environment variables only**, never in the repo (they stay empty
   in `.env.example`), then set the flag to `1` on staging, try it, and only later on production.
5. **Decide the budget guardrails** (who approves, spending caps) before anything is automatic.

## Moving to production (later, only with Avi's OK)

Same steps as staging, with **new** projects: a separate Supabase project (run the migrations
but **not** `seed.sql`), a separate Vercel project or environment, and the Slack app installed
to the real workspace (create a second app from the same manifest with the production URLs).
Don't set `KUDOS_OPEN_ACCESS` on production: everyone must sign in with Google.

---

## For developers

```bash
npm install
cp .env.example .env.local   # fill in values, or use demo mode below
npm run dev                  # http://localhost:3000
npm run build && npm run lint && npm run typecheck && npm test
```

- **Demo mode** (no Supabase or Slack needed): set `KUDOS_DEMO_MODE=1` in `.env.local` and run
  `npm run dev`. It serves the fake seed from memory, signs you in as `KUDOS_DEMO_USER_EMAIL`
  (default `maya.cohen@example.com`) and uses a fake Slack. It only works under `next dev` and
  never on Vercel or in production builds. (Open access, above, is the staging option: it
  works on Vercel and uses the real Supabase data.)
- **Local Supabase** (needs Docker): `npx supabase start` then `npx supabase db reset` applies
  the migrations and the seed. Google sign-in locally needs `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID`
  and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`. See [`supabase/README.md`](supabase/README.md).
- **Seed:** `npm run seed:generate` regenerates `supabase/seed.sql` from
  `src/lib/seed/fake-data.ts` (a test fails if they drift).
- **Tests** cover the recap and Kudos MVP, week and timezone edges, celebrations (including
  Feb 29), CSV import, the `/kudos` parser and flow (with a fake Slack client), Slack signature
  checks, the admin allowlist, and row level security (the real migrations run in an
  in-memory Postgres).

### How it fits together

| Piece | Where |
| --- | --- |
| Slack endpoints (signature-checked) | `src/app/api/slack/{commands,interactions,events}` |
| Scheduled jobs (cron-secret-checked) | `src/app/api/cron/{weekly-recap,celebrations}` |
| Web pages | `src/app/page.tsx` (home), `src/app/admin/*` |
| Business logic (pure, tested) | `src/lib/{kudos,recap,celebrations,analytics}` |
| Data access | `src/lib/data` (Supabase, or in-memory for tests and demo) |
| Database | `supabase/migrations`, `supabase/seed.sql` |
| Slack app | `slack/manifest.yml` |
