# Kudos

Kudos is our in-house employee recognition app. Teammates thank each other in Slack, Kudos
posts a card in the kudos channel and DMs the people recognized, shares a weekly recognition
recap and celebrates birthdays and work anniversaries. Admins run everything from a small web
dashboard.

**What's in Phase 1**

- **Kudos in Slack:** `/kudos @person your message`, a **Give kudos** message shortcut, and a
  form (modal) for picking people and writing the message. Each kudos is posted as a card in the
  kudos channel (people can react to it) and every recipient gets a DM.
- **Kudos types:** one **Kudos type** dropdown in the form. A type fills in a ready-to-send
  message (you can edit it), posts its card and offers its GIFs. Teamwork 🤝, Compassion 💛,
  Going the Extra Mile 🚀, Integrity 🧭 and Growth 🌱 (once company values, then message
  templates) plus ten picture cards to start; admins edit them all (see **Kudos types** below).
- **Weekly recognition recap:** every Sunday morning: how many kudos, shout-outs and the
  **Kudos MVP** (most kudos received; ties go to whoever was thanked by more
  different people).
- **Celebrations:** birthdays and work anniversaries, posted each morning.
- **Web app:** anyone on the team signs in with Slack to see kudos they received and gave
  beside the team feed. Each list starts short (the latest 8 in the feed, 3 of yours) and
  grows with **Show more**; on a phone it's one column, your cards first.
- **Admin dashboard:** kudos types, people (Slack sync, birthdays, start dates, CSV import),
  channel settings, analytics (**Last 4 weeks**, **3**, **6** or **12 months**, with a
  "Kudos over time" chart), CSV export and **test mode** buttons to run the recap,
  celebrations and Slack sync on demand.

**What's in Phase 2 (points and prizes)**

- **Points with kudos:** everyone gets a giving allowance (100 points a month by default, reset
  on the 1st, no rollover). Admins can change the amount and how often it resets (weekly, every
  two weeks, monthly, quarterly or only by hand), and turn giving on or off for each person.
  Add points per person when you give kudos (`/kudos @maya +25 thanks!`, or the points picker
  in the form). Points you receive never expire. Nobody can give points to themselves.
- **Prize shop:** a balance card on the home page, a **Prizes** catalogue (Gift cards,
  Apparel, Experiences, Give back) with filters, prize pages with amounts or sizes and colors,
  a checkout (with a shipping address for physical items), **My redemptions** with order status,
  and a **Leaderboard** (this month or all time; admins can hide it).
- **Four prize types:** custom rewards (extra PTO, team lunch…), gift cards with several
  amounts, apparel with size × color variants and stock, and donations to a listed charity.
- **Slack:** `/kudos balance` and `/kudos prizes`, a DM at every step of a redemption (with the
  tracking link or gift-card code), and a notice to admins for each new request.
- **Admin:** an **Add prize** flow with photo uploads, duplicate/archive, a **Redemptions**
  fulfillment queue, manual points adjustments, points settings, a monthly spend estimate,
  points in analytics and the weekly recap, and CSV exports of the ledger and redemptions.
- **No real money moves by default.** Fulfillment is manual. Gift cards can be bought
  through the Tremendous **sandbox** (test money) when its env flag is on; the Printful adapter
  is a switched-off stub (see [Fulfillment providers](#fulfillment-providers)). An admin can
  turn all of points off, and Kudos then works exactly like Phase 1.

---

## Set up staging (step by step)

Staging is a full copy of Kudos with **fake data** and a **test Slack workspace**, so you
can try everything safely. Plan for about an hour. You'll need accounts on
[Supabase](https://supabase.com), [Vercel](https://vercel.com) and [Slack](https://slack.com) (a
free workspace is fine).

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
   anniversaries, and about 8 weeks of kudos so the analytics look real, plus (Phase 2) six
   example prizes, a points history and a few redemptions in every status. **Only load the seed
   on staging, never on production.**

   > **Phase 2 is not applied yet.** The Phase 2 migrations (`20261110…` files: points,
   > prizes, redemptions and the prize-image Storage bucket) are in the repo only. Apply them
   > later, all together and in filename order, when Avi decides to try Phase 2 on staging. See
   > [Trying Phase 2 on staging (later)](#trying-phase-2-on-staging-later).

### 3. Sign-in addresses (Supabase)

The website signs people in with **Slack** ("Sign in with Slack", Supabase's **Slack (OIDC)**
provider). The Slack app comes in step 5, so this step only sets the addresses; you turn the
provider on in [step 5](#5-create-the-slack-app-from-the-manifest). Not ready for sign-in yet? Use
[open access](#staging-without-sign-in-open-access) for now.

1. In Supabase go to **Authentication → URL Configuration**:
   - **Site URL:** your staging address, e.g. `https://kudos-staging.example.com`
   - **Redirect URLs:** add `https://kudos-staging.example.com/auth/callback` (your site's address
     followed by `/auth/callback`; Supabase ignores any other return address)

   (`kudos-staging.example.com` stands for the real staging address in this file: our own domain
   isn't written in the repo. Use the custom address set on the Vercel project, never its
   `vercel.app` one, or status links and sign-in point at the wrong host.)
2. If no other app uses this Supabase project, turn **off** email sign-ups and any other provider
   (Google and so on) under **Authentication → Sign In / Providers**. Kudos only ever lets in a
   Slack sign-in either way, so leave them alone on a project other apps share.

### 4. Put the app on Vercel

1. In Vercel, click **Add New → Project** and import the `AutumnAvi/kudos` GitHub repo.
2. Before deploying, open **Environment Variables** and add these (leave anything you don't
   have yet empty for now and add it later; redeploy after changing variables):

   | Name | What to paste |
   | --- | --- |
   | `NEXT_PUBLIC_SITE_URL` | Your staging address, e.g. `https://kudos-staging.example.com` |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL (step 2) |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon / publishable key (step 2) |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role / secret key (step 2) |
   | `SLACK_SIGNING_SECRET` | From the Slack app (step 5) |
   | `SLACK_BOT_TOKEN` | From the Slack app, starts with `xoxb-` (step 5) |
   | `CRON_SECRET` | Any long random text, e.g. the output of `openssl rand -hex 32` |
   | `KUDOS_SLACK_TEAM_ID` | Recommended. Your Slack workspace's id (starts with `T`, step 5). Sign in with Slack only lets in people from this workspace; without it Kudos asks Slack with the bot token, and if neither works nobody can sign in |
   | `KUDOS_TIMEZONE` | Optional. Defaults to `Asia/Hebron` |
   | `KUDOS_OPEN_ACCESS` | Optional, staging only. `1` turns off sign-in (see [open access](#staging-without-sign-in-open-access)) |
   | `KUDOS_OPEN_ACCESS_EMAIL` | Optional, staging only. Who open-access visitors count as |

3. Click **Deploy**. Vercel also sets up the two scheduled jobs from [`vercel.json`](vercel.json)
   (see [Schedule](#schedule)). Vercel automatically sends `CRON_SECRET` with each scheduled
   run; Kudos rejects any run without it.

### 5. Create the Slack app from the manifest

1. Open [`slack/manifest.yml`](slack/manifest.yml) and replace every
   `https://YOUR-APP.vercel.app` with your staging address (there are four: the command,
   events, interactivity and its options), and `YOUR-PROJECT-REF` with your Supabase project's ref (the part
   before `.supabase.co` in the Project URL; Sign in with Slack's redirect URL).
2. Go to <https://api.slack.com/apps> → **Create New App → From a manifest**, pick your
   **test** workspace, and paste the edited manifest. Click **Create**.
3. Click **Install to Workspace** and allow it.
4. Copy two values into Vercel's environment variables, then **redeploy**:
   - **Basic Information → App Credentials → Signing Secret** → `SLACK_SIGNING_SECRET`
   - **OAuth & Permissions → Bot User OAuth Token** → `SLACK_BOT_TOKEN`
5. Back in the Slack app settings, open **Event Subscriptions**. If the Request URL shows a
   warning, click **Retry**: it should turn green ("Verified") now that the app is deployed.
6. **Turn on Sign in with Slack** (see [Sign in with Slack](#sign-in-with-slack) for the details):
   - In the Slack app, **OAuth & Permissions → Redirect URLs** should list
     `https://<your-project-ref>.supabase.co/auth/v1/callback` (the manifest adds it; add it by
     hand if it's missing). Sign in with Slack asks for the scopes `openid`, `email` and `profile`
     when someone signs in (Supabase requests them). Don't add them as the app's User Token Scopes:
     Slack wants them in a separate OAuth flow from the bot's install, so **Install to Workspace**
     stays bot-only.
   - Copy **Basic Information → App Credentials → Client ID** and **Client Secret**.
   - In Supabase, **Authentication → Sign In / Providers → Slack (OIDC)**: switch it on, paste the
     Client ID and Client Secret, and save. (They stay in Supabase; nothing goes in Vercel.)
   - Optional but recommended: put your workspace's id in Vercel as `KUDOS_SLACK_TEAM_ID` and
     redeploy (in Slack, the workspace's URL in a browser, `https://app.slack.com/client/T…/…`,
     shows it; it starts with `T`).

### 6. First sign-in and settings

1. Kudos only lets in people in its team directory, so add yourself first: in Slack, open the
   **Kudos** app's **Home** tab (or type `/kudos`), which adds you. Then open your staging address
   and click **Sign in with Slack** with your Slack account in the test workspace whose email is
   an owner's: one in the `public.admin_allowlist` table (owners have super admin permissions).
   The table is the only list of owners and lives in the database, not in the code: a fresh
   database has three placeholders (`owner-1@example.com`, `owner-2@example.com`,
   `owner-3@example.com`), and a real owner is added by hand in Supabase (SQL editor:
   `insert into public.admin_allowlist (email) values ('you@yourcompany.example');`, lowercase),
   never through the app or a migration (that would put the address in the repo). If the table can't be read or is empty, nobody is an owner and
   only roles (Admin → People) give admin access. With open access on, there's no sign-in: you land
   straight on the home page.
2. Click **Admin → Settings**, choose **#kudos** as the kudos channel (and, if you want, a
   separate celebrations channel), and save.
3. Click **Admin → People → Sync Slack users now** to pull in your test workspace's members.
   Kudos also adds new people automatically when they join Slack or use `/kudos`.
4. Optional: add birthdays and start dates on the People page, or import a CSV
   (`email,birthday,work_start_date`, with birthday as `MM-DD` and start date as `YYYY-MM-DD`).
   Rows with problems are listed so you can fix and re-import them.

### 7. Try it (test mode)

- In Slack, type `/kudos @someone thanks for the help!` and check #kudos and their DMs.
- Type `/kudos @teammate` to open the form, or use **⋯ → Give kudos** on any message. Pick a
  **Kudos type** to fill in its message, then edit it.
- In **Admin → Test mode** click **Run weekly recap now**, **Run celebrations now** or **Sync
  Slack users now**. Pick a **Pretend today is** date to time-travel, for example a seeded
  person's birthday. Test mode always posts and never interferes with the regular schedule.
  It shows you a copy of exactly what was posted.

### Staging without sign-in (open access)

Until Sign in with Slack is set up (step 5), you can let staging skip sign-in completely:

1. In Vercel, open the project → **Settings → Environment Variables** and add
   `KUDOS_OPEN_ACCESS` with the value `1` **and** `KUDOS_ENVIRONMENT` with the value `staging`.
   Both are needed: kudos-staging is itself a Vercel "production" deployment, so the app can't
   tell staging apart on its own.
2. Add `KUDOS_OPEN_ACCESS_EMAIL`: who every visitor counts as (they get admin only if that email
   is an owner's, in `public.admin_allowlist`, or an admin's by role). It's required: there's no
   default, and without it open access stays off (everyone signs in with Slack, and the log says
   why once).
3. Redeploy.

Open access is refused (everyone signs in with Slack as usual, and the log says why once) when
`KUDOS_ENVIRONMENT` is `production`, when it isn't set on Vercel, when the host in
`NEXT_PUBLIC_SITE_URL` is listed in `KUDOS_PRODUCTION_HOSTS` (comma-separated, e.g. the real
site's domain), or when `KUDOS_OPEN_ACCESS_EMAIL` is unset or blank. So switching it on by mistake
on the real site does nothing.

Now anyone who opens the staging address skips sign-in, is treated as that email, and can
use **Admin**. The pages show the real staging data from Supabase (not the fake demo data),
and a yellow strip at the top of every page says "Staging: open access, no login". The
sign-in page just sends you to the home page. If someone does have a real Slack sign-in, Kudos
uses that instead (and a sign-in Kudos refuses is signed out, not swapped for the stand-in).

**Never turn this on for production** (the guard above refuses it, but don't rely on that). Anyone with the link gets full admin access,
including changing settings and posting to Slack from Test mode. To go back to normal
Sign in with Slack, delete `KUDOS_OPEN_ACCESS` (or set it to anything other than `1`) and
redeploy. That's the only switch: once step 5's Sign in with Slack is set up and the Slack sign-in
migration is applied, nothing else changes.

---

## Using Kudos in Slack

| You type | What happens |
| --- | --- |
| `/kudos @maya thanks for jumping in!` | Kudos for Maya |
| `/kudos @maya @dan great launch` | Kudos for both |
| `/kudos` | Your points and what you can do with them, by who you are (see below) |
| `/kudos @maya` | Opens the form for Maya: a kudos type (its card, a ready-to-send message and GIFs), more people and points |
| `/kudos help` | Everything you can do with Kudos (see below) |
| `/kudos @maya +25 thanks!` | Kudos with 25 points for Maya (from your giving allowance) |
| `/kudos @maya +25 @dan +10 great launch` | Different points for each person |
| `/kudos @maya @dan +10 great launch` | 10 points each |
| `/kudos balance` | Points left to give (this month, or your reset period), your balance to spend, and a shop link |
| `/kudos prizes` | The same, plus prizes you can redeem right now, with **Redeem** buttons that open a form in Slack |
| **⋯ → Give kudos** on a message | Opens the form with the message's author filled in and links that message |
| The **Home** tab of the Kudos app | Give Kudos, Give Kudos to All, your points and links (round 1), and surveys to answer |
| **Start survey** on a survey DM (or the Home tab) | Opens the survey in Slack; you can also answer on the Kudos site under **Feedback** |
| **Give an award** on the Home tab (givers and admins only) | Opens the spot award form: the award, the person and why; it's posted in the kudos channel |
| **Submit a claim** on a challenge's post (or the Home tab's Challenges) | Opens the claim form: a note and an evidence link; files go on the Kudos site |

`/kudos` is the only slash command; `balance`, `prizes` and `help` are words you type after it. Slack's
autocomplete offers every command an app registers, so with one there's nothing else for it to pick
while you type `/kudos`. (`/kudos-balance`, `/kudos-prizes` and `/kudos-help` were commands of their own
before. They're answered as always until the Slack app's manifest is saved again: **[Update the Slack
app](#update-the-slack-app-avi)**, which is also when the autocomplete changes.)

**`/kudos` on its own** answers only you, with what you can do:

- **You can give points** (your own switch, your role and **Who can give points** below): the points you
  have left to give (or "Unlimited points to give") and to spend, with **Give Kudos** (the form),
  **Redeem prizes** (the prize list with its **Redeem** buttons) and **My points** (your balance).
- **You can't give points:** your points to spend, on hold and received, the prizes you can redeem and
  their **Redeem** buttons. You can still thank people without points: `/kudos @maya thanks!`, or **Give
  kudos** on a message.
- **Points are off for the company:** the form, as there are no points or prizes to show.
- Guests and people from other organizations are told that points and prizes are for teammates here.

`/kudos help` lists what *you* can do. Everyone sees how to give kudos, the form and the message shortcut.
With points on, everyone also sees `/kudos`, `/kudos balance` and `/kudos prizes`, and the `+25` example
shows only for people who can give points right now. Admins, super admins and owners also get a link to
**Kudos admin** on the site. With points off there are no points or prizes lines.

Point amounts are the options set in **Admin → Settings** (0 / 10 / 25 / 50 by default). The
form has one **Points for each person** field that lists them (and says how many points you
have left); with two or more people picked, a line under it adds them up ("3 people × 50 points
= 150 points. You'll have 250 left."). Points
show up in each recipient's DM, not on the public card. If points are turned off, `+25` is
refused with a short explanation and plain kudos work as before. If an admin turned giving off
for you, the form has no points picker, `/kudos balance` has no "left to give" line, and
`/kudos @maya +25 thanks!` is sent as a plain kudos with a short note saying it went without
points.

Everything after the people (and their points) is the message, `#words` included: there are no
tags to pick.

### Kudos types

A kudos type is one thing: a title and emoji, its **card** (a colour and a square picture),
**2–3 fully prewritten messages** (no blanks to fill in, no names), **curated GIFs**, GIF search
words and who can use it. Fifteen come built in: Teamwork 🤝, Compassion 💛, Going the Extra Mile
🚀, Integrity 🧭 and Growth 🌱 (they replace the old message templates, which were once company
values) and the ten picture cards (Above and beyond, Big win, Bright idea, Team spirit, Thank you,
Coffee's on me, Helping hand, Fresh start, Reached the top, and Shining star for admins only).

**In the Give kudos form** (Who → Kudos type → Message → GIF → Points):

- **Kudos type** is one dropdown: "✍️ No type (write my own)" first, then the types you can use.
  Picking one puts its first message in the box and picks its card. **Another wording** (for a
  type with more than one message) swaps in the next one.
- How a pick fills the box (one shared rule, `applyTemplate()` in `src/lib/kudos/templates.ts`):
  an empty box, or one still holding the last message unedited, is replaced; your own words are
  never thrown away (the message is added after them, with a blank line); the same message
  already there changes nothing. "No type" keeps your message and drops the card. People and
  points stay. The message never goes past 1,000 characters (and an emoji is never cut in half).
- **GIF:** with a type picked, up to three of its GIFs show as pictures ("GIF 1/2/3") with a
  choice under them; **No GIF** is picked until you choose one. **Shuffle** shows the next three
  of that type's GIFs (it wraps around; it's only there when the type has more than three). A type
  with no GIFs, or no type, has no GIF section. Nothing is sent to any GIF service: the GIFs are
  the ones admins added (see below).
- The post in the kudos channel and each recipient's DM show the message, the card and, under it,
  the GIF. Under them: "Add a GIF: reply in this thread with /giphy". The server checks the type
  again when it's sent (a member can't use an admins-only type even with a forged form), takes
  the GIF only from what the form was shown (never a link the form sends), and a GIF that can't
  be saved or that Slack can't load never stops the kudos (the giver is told). The website's feed
  shows the same card and GIF. Slack fetches the card picture from the site
  (`/api/cards/<random token>`), so it needs the public staging URL in `NEXT_PUBLIC_SITE_URL`;
  without it, or if Slack can't fetch it, the kudos posts as a plain card. Which type a kudos used
  is counted in **Admin → Analytics → Kudos types used**.

**Admins: Admin → Recognition → Kudos types.** The list shows each type's emoji and title, card,
how many messages and GIFs it has, **Admins only** and **Active**. Each type's page has the title,
emoji, colour (12 of our own, or any colour), square picture (PNG, JPEG, GIF or WebP, up to 2 MB),
who can use it (**Everyone** or **Admins only**), on/off, its **Messages** (1 to 5, each up to 1,000
characters: add, remove, reorder; "Write the whole message: no blanks. People can edit it before
sending."; a message with `___`, `[…]` or `{…}` is refused as a fill-in blank), the **GIF search
words** (only used if a GIF service is ever turned on) and a live preview. Under it, **Curated
GIFs**: upload up to 12 (GIF, WebP, PNG or JPEG, up to 2 MB each, into the existing
`kudos-type-images` bucket under `gifs/`) or paste a `.gif` link from GIPHY or KLIPY, give each a
short description (alt text), turn it on or off, move it up or down, or remove it (a removed GIF's
file stays, so kudos already sent keep it). Only upload GIFs we have the right to use. Nothing is
seeded. Don't include patient or private information in a kudos. Old `/admin/templates` and
`/admin/values` links open Kudos types.

**Admin → Settings → GIFs** (every admin): **GIFs in the Give kudos form** (off hides the GIF
section everywhere), **Match my message** (only matters if a GIF service is on) and a status line:
"Using your curated GIFs (GIF service off)", "GIF service connected" or "GIF service on but no key
set: using your curated GIFs". It never shows a key. Below it, **A GIF on Kudos's own posts**: one
switch each for the weekly reminder post, the reminder DMs, the weekly recap, birthday and work
anniversary posts, challenge announcements and survey announcements, and **GIFs for Kudos's own
posts** (up to 24, managed like a type's GIFs). Each of those posts gets one of them at random
(never the same one twice in a row), above its buttons; with no GIFs there, posts go out as they
are.

**A GIF search service (off by default).** `KUDOS_GIF_PROVIDER` is empty or `off`: curated GIFs
only, and nothing ever calls a GIF service. With `KUDOS_GIF_PROVIDER=klipy` **and** `KLIPY_APP_KEY`
set (or `giphy` and `GIPHY_API_KEY`), the form searches that service instead (a 2-second limit;
any problem falls back to the type's GIFs), adds a search box ("Search KLIPY", Enter to search),
**Find GIFs for my message** and "Powered by KLIPY". It sends only a few keywords (the type's GIF
words and, with Match my message, up to four words from the message, never mentions, links or
numbers) and, with `KUDOS_GIF_ID_SECRET` set, a hash of the giver's Kudos id (never a Slack id or
an email). Both services' terms ask for their written OK before calling them from a server; get it
first.

## Schedule

| Job | When (UTC) | Asia/Hebron time | What it does |
| --- | --- | --- | --- |
| Weekly recap | Sundays 06:00 | 08:00 (winter) / 09:00 (summer) | Recap of last Sunday–Saturday in #kudos |
| Celebrations | Daily 05:00 | 07:00 / 08:00 | Today's birthdays and work anniversaries (people who turned their post off are left out); posts nothing on a quiet day; then the optional DMs and celebration points |
| Gift card catalog | Daily 04:00 | 06:00 / 07:00 | Syncs every US Tremendous gift card into Rewards (nothing while Tremendous is off; posts nothing) |
| Price check | Daily 03:00 | 05:00 / 06:00 | Looks at the store page of every published premium gift: the price, stock and shipping. A price change that would move the points waits for an admin; a page it can't read is marked **Needs a manual check** (posts nothing) |
| Surveys | Daily 06:00 | 08:00 / 09:00 | Opens due survey rounds and DMs a **Start survey** button, sends the one reminder the day before a round closes, closes rounds (nothing while surveys are off) |
| Challenges | Daily 05:30 | 07:30 / 08:30 | Ends challenges whose last day has passed and takes the **Submit a claim** button off their post; posts an announcement that didn't go out; DMs the admins about claims nobody was told about (award budgets need nothing: they follow the calendar) |
| Weekly reminder | Daily 09:00 | 11:00 / 12:00 | Posts the nudge to recognize a teammate only on the configured weekday in `KUDOS_TIMEZONE` (Thursday by default), at most once a week; then the optional DMs to people who gave no kudos that week |
| QR codes | Daily 05:45 | 07:45 / 08:45 | Deletes the QR forms' rate limit counters older than 2 days; DMs the admins about QR notes nobody was told about; posts approved visitor notes whose kudos channel post failed (for a week, the card only) |
| Requests digest | Mondays 06:00 | 08:00 / 09:00 | Emails everyone who handles reward requests what's waiting and what was handled in the past week (nothing while email isn't set up, or with nothing to report) |
| Scheduled Coach posts | Every 5 minutes | every 5 minutes | Posts the Coach announcements admins scheduled (Coach drafts → **Schedule for later**), once each, within about 5 minutes of their time; at most 10 a run, the rest the next run (`/api/cron/coach-scheduled`) |

Each job posts at most once per week or day, even if Vercel retries. Birthdays on Feb 29 are
celebrated on Feb 28 in other years. Admins can turn either job off in Settings (the weekly reminder
under Admin → Recognition → Celebrations).

## Sign in with Slack

The website only lets in teammates, through **Sign in with Slack** (Supabase Auth's **Slack
(OIDC)** provider). Google and every other way to sign in are refused. Kudos checks on the server,
on every page and action:

1. **A Slack sign-in.** Any other kind of sign-in is refused.
2. **A verified email.** Slack says the email is verified, Supabase has it confirmed, and it's the
   account's email.
3. **Our workspace.** The Slack workspace they signed in to is `KUDOS_SLACK_TEAM_ID`, or, when
   that's empty, the bot's own workspace (Slack's `auth.test` with `SLACK_BOT_TOKEN`). If neither
   is set up, nobody gets in ("Sign-in isn't set up yet"); if Slack doesn't answer, the page fails
   and nobody is signed out.
4. **On the team.** An active teammate in the directory, saved by the Slack sync with that
   workspace (matched by Slack user id, else by email for a row no Slack user is linked to yet):
   not a guest, not a bot, not someone who left.
   Owners too. A row the sync hasn't given a workspace yet (one from before it saved them) gets in
   after the next **Admin → People → Sync Slack users now**.

Anyone who fails is signed out and sees **"You're not on the Kudos team"**. Teammates who aren't
admins use everything but Admin: admin pages say "Admins only" and admin downloads answer 403.
Without a sign-in, any page sends you to **Sign in with Slack** and back to it afterwards; the QR
pages for visitors (`/q/…`), Slack's and the scheduled jobs' endpoints and the kudos card pictures
work without one.

The database checks the same for row level security (`auth_email()`: a Slack sign-in whose
Slack-verified email is the account's, by an active, non-guest, non-bot teammate saved with that
workspace), so reads through someone's own session, even straight from the database API, follow
the same rule.

Setting it up ([staging steps 3 and 5](#3-sign-in-addresses-supabase)):

| Where | What |
| --- | --- |
| Slack app → OAuth & Permissions | Redirect URL `https://<project-ref>.supabase.co/auth/v1/callback` (in the manifest) |
| At sign-in | Supabase asks Slack for the scopes `openid`, `email`, `profile` (not install scopes: keep them out of User Token Scopes) |
| Slack app → Basic Information → App Credentials | Client ID and Client Secret, for Supabase |
| Supabase → Authentication → Sign In / Providers → Slack (OIDC) | On, with that Client ID and Client Secret |
| Supabase → Authentication → URL Configuration | Redirect URLs include `<site>/auth/callback` |
| Vercel | `NEXT_PUBLIC_SITE_URL` (required), `KUDOS_SLACK_TEAM_ID` (recommended), `SLACK_BOT_TOKEN` (already there) |
| Database | `20261213000100_kudos_slack_signin.sql` |

## Admins

Admin access is limited to the **owners**, plus anyone given the
[Admin or Super admin role](#roles-member-admin-super-admin). The owners list lives in one place,
the `public.admin_allowlist` table in the database (row level security uses it too); no owner's
address is written in this repo. The app reads the table on the server with the service role,
once per request ([`src/lib/auth/owners.ts`](src/lib/auth/owners.ts); the rules are in
[`src/lib/auth/allowlist.ts`](src/lib/auth/allowlist.ts)). If it can't be read, or is empty,
nobody counts as an owner and only roles give admin access (the server logs why, without any
email). A fresh database (a new local setup, the tests) gets three placeholders,
`owner-1@example.com`, `owner-2@example.com` and `owner-3@example.com`. To add or remove an owner,
change the table by hand in Supabase's SQL editor (`insert into public.admin_allowlist (email)
values ('…');` / `delete from public.admin_allowlist where email = '…';`, lowercase). Not with a
migration, which would put the address in this repo, and there's no screen for it in the app on
purpose. A CI check
(`npm run check:personal-emails`) fails if the owner's personal addresses come back into the repo.
Everyone else who signs in with Slack and is in the team directory (synced from Slack) sees
their own kudos and the team feed. Owners sign in the same way (see
[Sign in with Slack](#sign-in-with-slack)): their email must also be on the team.

### Roles: Member, Rewards manager, Admin, Super admin

Every active teammate has a role, picked in **Admin → People** (the **Role** list on their row,
then **Save role** and OK):

- **Member** (the default): sends kudos, and gives points within their limit when everyone can
  give points.
- **Rewards manager** (someone who handles purchases, not a full admin): gets **Requests**
  (`/admin/redemptions` and each request), **Approvals**, the **Order queue** (including the buy
  links and costs: they place the orders), **Overview** (just the Requests inbox, the Order queue and
  their notification settings) and the requests CSV, and the request notifications; they approve,
  decline, order, ship and mark requests redeemed on the site and from the Slack DM. Nothing else in
  Kudos admin (every other admin page sends them to "Admins only"), no direct gifts, no settings,
  and they give points like a member. Their sidebar is the member items plus Requests, the Order queue and Overview.
- **Admin** (a department head): uses Kudos admin (prizes, redemptions, kudos types, people,
  analytics) and gives points within the limit a super admin sets for them, in both giving modes.
- **Super admin** (the boss): everything an admin can do, plus unlimited points to give (see
  [Super admins](#super-admins)). **Only super admins change** anyone's giving limits, reset
  periods and per-person giving on/off, reset allowances, the company giving mode, roles, and
  add or take away points by hand (Admin → Points → Give points), and only they edit people rows
  directly in the database (a role is matched to a sign-in through that row).
- **Owners** (the allowlist above) can do everything a super admin can, so nobody is ever locked
  out and the first super admin can be named. They give points by their own row's role like
  everyone else (no unlimited giving unless their row is Super admin).

Only super admins and owners give or take away the Rewards manager role, like every role.
Regular admins don't see what only super admins can do: no role picker or role legend in People
(the badges, birthdays and start dates stay), only the **Balances** tab in Points (no Give points
or Who can give), and in Settings no Point giving, limit fields, Prize requests (approval mode)
or Reset allowances. There are no "only super admins" notes either. A role counts only for an active teammate who isn't a guest or a bot,
signed in with Slack under the same email; guests, bots and people who left can only be
members. The role is `people_giving_settings.role`; the database checks the same rules
(`is_admin()`, `is_super_admin_user()`, `is_rewards_manager()`, row level security and a settings
trigger), so the server actions and the database both refuse a regular admin.

### Request notifications

Everyone who can act on a reward request (rewards managers, admins, super admins and owners who are
active teammates) hears about each new one, except the person who asked:

- a **Slack DM** with who asked, for what and how many points, **Approve** / **Decline (return
  points)** while it waits, and an **Open the request** button (every DM is updated once someone
  acts, so nobody handles it twice);
- an **email** with the same summary, an **Open the request** button and a link to all requests, when
  email is set up (below). Never a gift card code or link, what it cost or a buy link.

If a request still needs action **24 hours** (`KUDOS_REQUEST_REMINDER_HOURS`) after it reached its
current step (asked, approved, ordered, shipped), everyone gets **one reminder** for that step
(Slack and email), from the hourly `/api/cron/request-reminders` (`CRON_SECRET`). Never on a Friday
or Saturday in `KUDOS_TIMEZONE`: those go out on Sunday. Each person turns Slack and email on or off
for themselves in **Admin → Overview → Request notifications** (both on by default; rewards managers
have the same page). The Requests badge in the sidebar counts them either way.

**The weekly digest** (Mondays, `/api/cron/requests-digest`, `CRON_SECRET`) is one email to each of the
same people: the requests that need action, oldest first, and the ones handled in the past 7 days,
each with a link. Your own requests aren't in yours, and with nothing to report no email goes. Each
person turns it on or off with the **Weekly email digest** box next to the other two (on by default).
A week's digest goes out once at most, however often the job runs.

Email goes through [Resend](https://resend.com) and is **off** unless all three are set in Vercel:
`KUDOS_EMAIL_MODE=send`, `RESEND_API_KEY` (a sending key) and `KUDOS_EMAIL_FROM` (a sender on a
domain verified in Resend, e.g. `Kudos <kudos@yourdomain.com>`). `KUDOS_EMAIL_MODE=log` only logs that
an email would go (request and person ids only, never names or addresses). Slack DMs never depend on email, and a failed email never undoes
a request.

### Who can give points (Admin → Settings → Point giving)

A two-option toggle, super admins and owners only:

- **Admin-only point giving**: "Only admins and super admins can give points. Everyone can still
  send kudos without points." Members get no points field in the Slack form, `/kudos balance`
  shows what they can spend and have received (no "left to give"), and `/kudos @x +10` from a
  member goes without points with "Only admins can give points right now, so it went without
  points." Admins keep their own allowance and reset period; super admins stay unlimited. The
  database refuses a member's points too, so nothing is ever posted half-way.
- **Everyone point giving** (the default): "Everyone can give points within their limit."
  Exactly the behavior before roles: per-person switches, limits, super admins unlimited.

### Super admins

A super admin or owner can make any active teammate a **super admin** in **Admin → People**
(pick **Super admin** in their Role list, **Save role**, then OK; pick **Member** or **Admin**
to undo, yourself included). A super admin:

- **Can give any number of points.** No allowance or reset period applies, and their own giving
  switch and the company default don't either, and the amount can be any whole number up to
  100,000 per person, not only the point options (see "Super admins: any amount" below). Every
  other rule stays: points must be on, never to yourself, guests can't take part, and a repeated
  Slack request still saves once. Their points go into the ledger like anyone's.
- **Has admin access** to the website, like the allowlist, and is one of the only people who can
  change limits, roles and the giving mode (the role counts only while they're an active
  teammate, not a guest or a bot, signed in with Slack under the same email).
- Sees **"Unlimited points to give"** in the Slack form and in `/kudos balance`, and **Left to
  give: Unlimited** on the home page. Admin → People shows a **Super admin** badge; their row in
  Admin → Points → Who can give has no allowance fields (it says "Unlimited points to give");
  the Balances table says **Unlimited**.

It started as the flag `people_giving_settings.is_super_admin` (migration
`20261117000200_kudos_super_admins.sql`); the roles migration
(`20261117000300_kudos_roles_and_giving_mode.sql`) turns that flag into the role. Only super
admins and owners can change it (row level security and the server action both check). Changing
the role back brings back the person's own allowance settings.

### Super admins: any amount

The Slack form (**Give Kudos** on `/kudos`, `/kudos @teammate` with no message, or **Give kudos** from a message's ⋯ menu) has the
**preset amounts** for everyone. A super admin also gets a plain number box right under them, **Or
enter any custom amount**: any whole number from 1 to **100,000 for each person**. A custom amount is
used instead of the preset; with both filled in, a line says so ("Using your custom amount (37
points), not the preset. Clear it to use the preset."). Every preset shows its dollars ("+50 points ($5.00)", "5,000 points ($500.00)"), and with
two or more people a line under it adds them up: "3 people × 500 points = 1,500 points = $150.00 in
gift cards (10 points = $1)." It updates when they pick a preset, press Enter in the custom amount box
or change the people; whatever else they filled in stays. Cents are rounded down, the same way the most you can claim on a gift
card is worked out. With no point value set there are no dollars.

The presets come from Kudos (Slack's **Options Load URL**, `/api/slack/options`;
see the staging steps below). Without it the list is empty, and only a super admin's custom amount gives points.

In `/kudos` text a super admin can write any amount after `+`: `/kudos @alex +37 thanks for the
launch` gives 37 points (a bare number without `+` stays part of the message, as for everyone).
`/kudos @alex @sam +37` with no message opens the form with 37 in the custom amount box. `+1,500` works too; a
badly placed comma (`+1,5000`) replies "Write the points as a whole number, like +1500 or +1,500."
and an amount over 100,000 replies with the limit, with nothing sent.

Members and regular admins pick a preset they can afford ("Pick an amount"; typing only narrows
the presets) and see **points only, never dollars**, anywhere in the give flow, including the
total line ("3 people × 50 points = 150 points. You'll have 250 left."). Dollars show for
everyone only when redeeming a gift card. The server decides who may give an amount that isn't one of the presets from the
person's role in the database when the kudos is saved, never from what the form showed; anyone
else gets "Points can be 10, 25 or 50 per person." and nothing is saved. The posted card, the
recipient's DM, balances and the prize shop treat a typed amount exactly like a preset.

## Points and the prize shop

**For everyone:** your home page shows **Your balance** (points you can spend, plus any on
hold, and the points you've received all time) and **Left to give this month** (or this week, this quarter… with the date it resets).
People with giving turned off don't see that card; they can still receive and spend points.
Open **Prizes**, pick a prize (and an amount or a size and color; some gift cards let you type
**any amount** in a range, and some prizes ask a question such as your size), check out, and
the points are **held** right away. You can also redeem from Slack: `/kudos prizes` →
**Redeem** (see [Redeeming in Slack](#redeeming-in-slack)). One checkout makes one request: a double click, a resubmit or the same
prize asked for again from another tab within a minute doesn't place a second one. An admin
approves it, orders it and marks it shipped and delivered (a custom prize such as a team lunch,
or a donation, is simply marked **Redeemed** once it's done);
you get a Slack DM at each step and can follow it under **My redemptions** (tracking link or
gift-card code included). If a request is declined, the held points come straight back, and the
DM has a **Redeem another reward** button. Until an admin approves it you can **cancel** it
yourself (**Cancel request** on its page, or the button on the "We got your request" DM): the
points and any stock go straight back.

**How points are counted:** an append-only ledger records every change (kudos points, holds,
returned holds, final spends and admin adjustments with a reason). Balances are always worked
out from it, entries are never edited, and every points change runs in a single database
transaction, so two requests at the same moment can't spend the same points and stock can't go
below zero.

| Status | Points |
| --- | --- |
| Requested | Held (your balance can't go below zero) |
| Approved | Still held |
| Ordered | The hold becomes a final spend |
| Shipped / Delivered | Nothing more is charged |
| Redeemed (custom prizes and donations: ordered and delivered in one step) | The hold becomes a final spend, once |
| Declined (only before it's ordered) | The hold is returned |
| Cancelled (by you, only while it's requested) | The hold is returned |

After a prize is ordered it can't be declined; an admin fixes mistakes with a manual adjustment
in **Admin → Points**.

**For admins:**

- **Admin → Prizes → Add prize:** pick a type (custom reward, gift card, apparel & swag,
  donation), fill in the details, upload photos (stored in Supabase Storage), set the cost (one
  cost, a cost per gift-card amount, or stock per size and color) and publish. Duplicate,
  unpublish or archive (hides it from the shop but keeps its history). The seeded prizes are
  labeled **Example**: edit or archive them. Use your own photos or generic images, not other
  companies' logos. A **gift card** starts with the gift card list at the top of the form (with
  Tremendous on): search, filter by category, see each card's logo and the amounts it sells, and
  **Choose** one. It fills in the empty name, brand, description and card image, and the list
  folds up to one line: "Gift card: Example Coffee eGift ($5–$100) · **Change**". Editing a gift
  card shows that one line; **Change** opens the list again, and **Save changes** saves whichever
  card it shows (see [Gift cards through Tremendous](#gift-cards-through-tremendous-sandbox)).
  Under **Amounts**, pick **Any amount** (they type it; the default for new ones; **Lowest** /
  **Highest** are optional and default to the card's own limits) or **Fixed amounts** (you list
  them, each with its points). Only the chosen one's fields show. A **custom prize** can have optional **stock** (empty = unlimited;
  at 0 it shows "Out of stock" and can't be redeemed; a decline or a cancel puts it back) and up
  to three **questions when it's redeemed** (e.g. *Size* with the choices *S, M, L*, required or
  optional); admins see the answers in their Slack DM and on the request.
- **Admin → Redemptions:** a short list, one row per request (person, prize, points, status,
  date) with its one next step as a button (**Approve**, **Mark redeemed**, **Mark ordered**,
  **Order with Tremendous**, **Send the link**, **Mark delivered**…), under the tabs **Needs
  action** (the default, oldest first), **In progress**, **Done** and **All**. Click a request for
  its own page: details, a history of its steps and points, and every action: **Approve**,
  **Decline (return points)** (with an optional note), mark a gift card ordered (with an order reference),
  send its code, mark something delivered, and check or retry a
  Tremendous order. **Custom prizes and donations** (a team lunch, extra PTO, a donation) have
  one step after approval: **Mark redeemed** (it spends the points once and the request shows
  **Redeemed** everywhere, including their DM), with the reminder "This needs to be done
  manually." underneath, because Kudos doesn't arrange it for you. Gift cards bought by hand
  show the same reminder under **Mark ordered**. Apparel and premium gifts are claimed, bought and
  shipped from the [Order queue](#order-tracking-and-delivery-details) (**Order gift**). With Tremendous on, gift cards are ordered there instead, and
  the link is sent and the request marked delivered for you (see
  [Gift cards through Tremendous](#gift-cards-through-tremendous-sandbox)). Every admin also gets
  each new request in Slack with **Approve** and **Decline (return points)** buttons (see
  [Approving in Slack](#approving-in-slack)); approving or declining on the site updates those
  messages too.
- **Admin → Points**, in three tabs:
  - **Balances:** this month's totals, everyone's balances (with "used / allowance" for people
    who can give), recent ledger entries, and CSV exports of the ledger and of redemptions
    (gift-card codes are never exported).
  - **Give points:** **Many people at once**: tick people (search, **Select everyone** or select
    everyone a search shows), one amount (+ or −) and one reason, **Review** the total, then
    **Confirm**. Everyone gets their own ledger entry, all in one go: if anyone's balance would
    go below zero, nothing is changed and you're told who ("Added 25 points to 6 people.").
    **One person** is the quick single adjustment (reason required).
  - **Who can give:** one row per person: a **Giving on** switch and, while it's on, their own
    amount and reset period; leave them blank for the company default; **Save** per row, **Reset
    now** gives them a fresh allowance. A [super admin](#super-admins)'s row just says
    "Unlimited points to give" (roles are set in Admin → People). Only super admins and owners
    can change these; regular admins see them read-only. With admin-only point giving, a
    member's row says so (their own settings apply again with everyone point giving).
- **Admin → Settings → Point giving:** [who can give points](#who-can-give-points-admin--settings--point-giving)
  (super admins and owners).
- **Admin → Settings → Points & prizes:** turn points on or off; the giving defaults for anyone
  without their own setting (giving on or off, the allowance amount, and how often it resets:
  weekly, every two weeks, monthly, quarterly, or manual); the point options, the leaderboard,
  the value of a point (default **10 points = $1**, stored as $0.10 a point: it prices any-amount gift cards and the
  budget estimate), and a channel that also gets each new request. **Reset allowances now** gives
  everyone a fresh allowance from that moment.
- **Admin → Settings → Prize requests** (super admins and owners; admins see it read-only):
  [how requests are approved](#approval-modes) and the
  [low balance alert](#low-balance-alert). The
  **monthly spend estimate** (points spent on placed orders this month × that value) shows here,
  on the Points page and in Analytics, next to points given and redeemed. It's a planning
  estimate, not a payment system.
- The **weekly recap** adds the week's top point earners when points are on.

**Giving allowances in detail:** a person's own amount, reset period and on/off switch win; a
blank one means the company default. Allowances reset in `KUDOS_TIMEZONE`: **weekly** on Sunday
(weeks run Sunday to Saturday, as in the recap), **every two weeks** on alternate Sundays counted
from Sunday Jan 4 2026, **monthly** on the 1st, **quarterly** on Jan 1, Apr 1, Jul 1 and Oct 1,
and **manual** only when an admin presses a reset. A reset (one person's **Reset now**, or
**Reset allowances now** for everyone) starts a fresh allowance from that moment whatever the
period. Unused points never roll over. With giving off, someone can still send plain kudos and
earn and spend points; the database refuses any points they try to attach.

### Approving in Slack

Every **redemption admin** (owners, admins and super admins who are active teammates in Slack)
gets a DM for each new request: who asked, the prize and its amount or answers, the points, the
city and country for things that ship, the **Gift card balance** in Tremendous (gift cards, while
Tremendous is on; left out if it can't be read), a link to the request, and two buttons:
**Approve** and **Decline (return points)** (which asks to confirm). A fulfillment channel, if
set, gets the same message.

- Only redemption admins can use the buttons; anyone else is told "Only Kudos admins can do
  this." and nothing changes. Slack's signature is checked on every click.
- The database decides who wins: of two admins clicking at once, one acts and the other is told
  "Already approved by @… at …". There's never a second refund or a second order.
- **Approve** on a gift card with Tremendous on orders it, sends the link and marks it delivered
  (a Tremendous problem stays on the request, as on the site). Anything else is approved and the
  message says "This needs to be done manually." with a **Mark redeemed** button for custom
  prizes and donations (the same step as on the site).
- **Decline** returns the points (and any stock); the requester's DM offers **Redeem another
  reward**.
- Every admin message about the request is then updated: the buttons go and a line says who did
  it and when (each reader sees their own time zone). Site actions update them too.

### Redeeming in Slack

`/kudos prizes` lists what you can redeem with **Redeem** buttons, and **Redeem another reward**
on a declined or cancelled request's DM does the same: a form opens in Slack. Pick a reward, then
its amount (type it for any-amount gift cards; the range is shown), the listed amount, or its
questions, and press **Review**: problems show next to the field. The next screen says "You'll
spend N points … and have M left"; **Place request** places it (once, however often it's
pressed) and you get the usual "We got your request" DM. Things that ship to an address are
redeemed on the site, which asks for it. Out-of-stock prizes aren't offered. A prize's own
**Redeem** button opens the form with it picked; **Redeem a reward** and **Redeem another reward**
open it with nothing picked. With nothing to redeem in Slack, the form just says so and links the
shop.

Every message and form Kudos sends to Slack goes through one check first
(`src/lib/slack/blockkit.ts`): Slack refuses a whole reply over one bad part (an empty button
value, a select with no options, text over a limit), which shows up as `invalid_command_response`
with nothing in our logs. Tests fail on any such payload; in production it logs one short line
(where, and what was wrong, never the text) and sends a fixed copy.

### Any-amount gift cards

The points are the amount divided by the point value, rounded **up** to whole points: at 10
points = $1, $20 is 200 points and $20.05 is 201. The checkout shows the cost and what you'll have
left as you type, then a review step before it's placed. The server checks the amount again (in
the range, at most two decimals) and works out the points itself; the Tremendous order is for
exactly the amount typed.

**How much you can claim.** The most you can claim is the card's maximum or the largest amount
your points cover (points × point value, in whole cents), whichever is lower: 275 points at 10 points = $1
on a $5–$500 card is **$27.50**. The prize page, the checkout and the Slack redeem form say "You can
claim up to $27.50 (card range $5–$500)."; Slack fills the amount in with it. Over it, the amount
is refused with "You can claim up to $27.50." (inline in Slack); with too few points for the
card's minimum it says "You need N more points for this card." and there's nothing to review.

### Prize order

Drag prizes by their handle (⠿) on **Admin → Prizes** to change the order. It's saved as soon as
you drop (a short "Saved" shows; if it can't be saved, the list goes back and says why) and is
the order of the shop, `/kudos prizes` and the Slack redeem list. Keyboard: Tab to a handle,
Space, the arrow keys, Space again (Escape cancels). On a phone, press and drag the handle. New
prizes and copies go to the end. Any admin can reorder.

### Approval modes

**Admin → Settings → Prize requests** (super admins and owners):

- **Admins approve each request** (the default): the Slack DMs with Approve and Decline.
- **Approve automatically and tell admins**: approved as soon as it's placed; admins get a DM
  saying so (no buttons).
- **Approve automatically, no admin DMs**: approved as soon as it's placed, quietly.

A gift card is approved on its own only while Tremendous ordering is on: it's then ordered and
the link sent, through exactly the same steps and checks as an admin's order (one spend, never
bought twice), and it still shows in **Admin → Redemptions**. With Tremendous off, gift cards
wait for an admin and their DM says why. Other prizes are approved and wait for an admin to hand
them over (**Mark redeemed**). (This replaces the old "Gift card requests: Auto-approve" choice:
a company that had it on starts on *Approve automatically and tell admins*.)

**Requests** shows the current mode. **Auto-approved** on a request tells admins and rewards
managers that Kudos approved it when it was placed. The member still sees **Approved**. Opening the list or an individual request never approves it. Click anywhere
on a row or focus the prize and press Enter to see its history. The buttons on the row work
independently, including **Send the link** for a gift card.

### Low balance alert

Also on **Settings → Prize requests**: a dollar amount (empty = off). After every gift card
order and every morning (with the celebrations), Kudos reads the Tremendous balance; when it
drops below the amount, every redemption admin gets **one** Slack DM. It doesn't repeat while the
balance stays low, and it's ready again once the balance is back at or above the amount (or the
amount changes). Nothing is checked while Tremendous is off.

Gift-card codes are only visible to the person who redeemed and to admins, and are never logged
or exported.

## Fulfillment providers

Every prize is **fulfilled by hand by default** (the "manual" provider): an admin buys the gift
card, orders the T-shirt or books the lunch themselves, then moves the request along in
**Admin → Redemptions** and pastes the order reference, tracking link or gift-card code. Kudos
never charges a card and never sends money.

Two vendor adapters sit behind the same `FulfillmentProvider` interface (`src/lib/fulfillment`):

| Adapter | For | Env flag | Other settings | State |
| --- | --- | --- | --- | --- |
| Tremendous | Gift cards | `KUDOS_TREMENDOUS_ENABLED` | `KUDOS_TREMENDOUS_API_KEY`, `KUDOS_TREMENDOUS_FUNDING_SOURCE_ID`, optional `KUDOS_TREMENDOUS_BASE_URL` | Real adapter, **sandbox by default** |
| Printful | Print-on-demand apparel | `KUDOS_PRINTFUL_ENABLED` | `KUDOS_PRINTFUL_API_KEY`, `KUDOS_PRINTFUL_STORE_ID` | Dark stub: leave these empty |

With a flag off (the default) the adapter is never used, makes no network calls, and any call
to it returns a clear "turned off" error. The Printful stub places no orders even with its flag
on; it refuses with a "stub only" message. **Admin → Settings → Fulfillment providers** shows
each adapter's status and which settings are present (never their values) and, when Tremendous
is on, the Tremendous balance.

### Gift cards through Tremendous (sandbox)

With `KUDOS_TREMENDOUS_ENABLED=1`, approved gift-card requests are bought through
[Tremendous](https://developers.tremendous.com) instead of by hand. Kudos talks to the
**Tremendous sandbox** (`https://testflight.tremendous.com/api/v2`, test money only) unless
`KUDOS_TREMENDOUS_BASE_URL` is set to something else. It only uses the production API
(`https://api.tremendous.com/api/v2`) if that variable is set to it on purpose.

**One-time setup (admins): pick each gift card from the list.** No need to visit Tremendous or
copy IDs. The prize form's gift card list shows the gift cards Tremendous sells in US dollars
(store gift cards and prepaid cards), with a search box, a category filter, each card's logo and
short description, and the amounts it allows (e.g. "$5–$500"). The admin screens don't mention
Tremendous or product IDs; only Settings does.

- **New gift card:** the list is open; choose one and the form fills in the name, brand,
  description and card image (only fields you left empty). It then folds to one line.
- **Existing gift card:** one line, "Gift card: … · **Change**". Change opens the list in place;
  choosing another card and pressing **Save changes** applies it to any amount and every listed
  amount. Saving without touching anything keeps the card it has. (A card saved with fixed
  amounts keeps its gift card on the amounts; switching it to **Any amount** finds it there.)
- **Amounts are checked:** an amount the card doesn't sell shows "Not sold by this card" while you
  type, and Save refuses it ("Example Books Card allows $10–$50; $100 isn't available").
- **The list is loaded on the server** with the API key (which never reaches the browser) and
  kept for an hour; **Refresh** (under the open list) reloads it now. With Tremendous off the form
  says gift cards are bought by hand for now; if the list can't load, it says so, and saving keeps
  the card the prize already has.

An amount with no gift card linked can't be ordered while Tremendous is on (the queue says so,
and nothing is sent). Ordering itself is unchanged.

**In the queue:** approve the request as usual, then press **Order with Tremendous**:

| What Tremendous says | What Kudos does | Points |
| --- | --- | --- |
| Done | Marks it **Ordered**, saves the gift card link, DMs it to the person ("Open your gift card"; also on their redemption page) and marks it **Delivered** as soon as the DM goes out. Nothing to mark by hand. If the DM can't go out (Slack not connected, they aren't linked to Slack, Slack refused it) it stays **Shipped** and the queue says why, with **Send the link** and **Mark delivered** | Spent once, at Ordered |
| Done, but the link couldn't be fetched | Marks it **Ordered** with a note; press **Send the link** to fetch and send it | Spent once, at Ordered |
| Waiting (e.g. the order needs approval in Tremendous) | Stays **Approved** with the Tremendous order id; press **Check Tremendous** later | Still on hold |
| Not confirmed (timeout, network error, Tremendous server error) | Stays **Approved**, marked "not confirmed"; press **Check Tremendous** | Still on hold |
| Refused (e.g. not enough funds, a bad product ID) | Stays **Approved** with the reason; fix it and **Retry**, or decline | Still on hold (declining returns them) |
| Tremendous failed or canceled the order itself | Stays **Approved** with the reason. Tremendous won't take a second order for the same request, so decline it and they can request it again (or turn Tremendous off and buy it by hand) | Still on hold (declining returns them) |

Nothing is ever bought twice: each order carries the redemption id as its Tremendous
`external_id`, so a retry, a double click or a check gets the same order back. While an order is
open at Tremendous (waiting or not confirmed) the request can't be declined or ordered again by
hand until it's been checked. As before, an ordered request can't be declined; fix mistakes with
an adjustment in **Admin → Points**.

Tremendous never emails anyone (orders use its `LINK` delivery). The link works like cash: it's
stored like a pasted gift-card code (visible to the person and to admins only), sent only in the
person's own DM, and never logged, exported or shown in Slack alert text. Error messages in the
admin pages never include the API key or a link.

**Turning it off:** clear `KUDOS_TREMENDOUS_ENABLED` (or set it to anything but `1`). Gift cards
go back to being fulfilled by hand. Requests that Tremendous already completed can still be
marked delivered by hand. Pasted gift-card codes (Tremendous off) keep the manual steps:
**Send the code**, then **Mark delivered**.

### Turning Tremendous on for staging (Avi)

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `supabase/migrations/20261111000100_tremendous_fulfillment.sql`. It only adds columns, one
   function and one check to the Kudos tables (nothing else in that project), and the current
   app keeps working on top of it. Do this **before** this branch is merged, because the new
   code saves the product ID column. (`vercel.json` turns off automatic Vercel builds for
   `feat/kudos-tremendous`, so the branch doesn't deploy before then.)
2. **Then the env vars**, in the Vercel project `kudos-staging` (Settings → Environment
   Variables, then redeploy):

   | Name | Value |
   | --- | --- |
   | `KUDOS_TREMENDOUS_ENABLED` | `1` |
   | `KUDOS_TREMENDOUS_API_KEY` | the **sandbox** API key from the Tremendous dashboard (paste it yourself; never in the repo or a chat) |
   | `KUDOS_TREMENDOUS_FUNDING_SOURCE_ID` | `Q5VJ2HHF3Z3Q` (the sandbox balance) |
   | `KUDOS_TREMENDOUS_BASE_URL` | `https://testflight.tremendous.com/api/v2` (the sandbox; empty means the same) |

3. **Pick the gift cards from the catalog** (see above), then try a gift-card request end to
   end: request it in the shop, approve it, **Order with Tremendous**, and check the Slack DM.

Going live later means a funded production Tremendous account, a production key, and
`KUDOS_TREMENDOUS_BASE_URL=https://api.tremendous.com/api/v2`, only with Avi's OK and after
deciding the budget guardrails (who approves, spending caps).

### Printful later (plain English)

Until a real adapter exists, apparel is always fulfilled by hand: `KUDOS_PRINTFUL_ENABLED=1` is
ignored (the log says so once), so requests never get stuck on the stub.

1. **A Printful store**, set up by Avi, with the products, sizes and colors that match the
   Apparel prizes.
2. **Sandbox or test orders first**, never live keys, until orders look right end to end.
3. **Replace the stub's method bodies** with real API calls, keep the "turned off" check, and
   add tests with a fake HTTP client (as the Tremendous adapter does). Results are saved through
   the same `transition_redemption` database function, so points rules don't change.
4. **Put the keys in Vercel's environment variables only**, never in the repo (they stay empty
   in `.env.example`).

## Turning on the giving controls for staging (Avi)

Nothing here has been applied or deployed. `vercel.json` turns off automatic Vercel builds for
`feat/kudos-giving-controls`, because the code reads the new columns and table.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `supabase/migrations/20261111000200_giving_controls.sql` (after the Phase 2 and Tremendous
   migrations). It adds four settings columns, the `people_giving_settings` table (with row
   level security), two small helper functions, and updates `create_kudos_with_points()` and
   `points_config()`. It only touches Kudos tables, keeps every existing row, is safe to run
   twice, and its defaults are today's behavior (giving on for everyone, 100 points, monthly,
   gift cards approved by hand), so the current app keeps working on top of it.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Try it** (with `KUDOS_OPEN_ACCESS=1` you're Avi, an admin): in **Admin → Points → Who can
   give points**, turn giving off for one person and give another a weekly amount; check their
   home page and `/kudos balance`. Try **Reset allowances now** in Settings. With Tremendous on,
   order a gift card and check it ends up **Delivered**; then try approving automatically (now **Settings → Prize requests**).

No new environment variables are needed.

## Turning on the admin polish for staging (Avi)

Nothing here has been applied or deployed. `vercel.json` turns off automatic Vercel builds for
`feat/kudos-admin-polish`, because the code calls two new database functions.

1. **Database first.** In the staging Supabase **SQL Editor**, run, in order (after the giving
   controls migration):
   - `supabase/migrations/20261112000100_checkout_once.sql`: a one-time checkout key on
     redemptions (unique per person), `request_redemption()` returning the first request for a
     repeated key and refusing the same prize and option again within a minute, and the new
     `request_redemption_once()` the checkout uses.
   - `supabase/migrations/20261112000200_bulk_points.sql`: `adjust_points_bulk()` for
     **Give points → Many people at once** (all or nothing).

   Both only touch Kudos tables, keep every row and are safe to run twice; the current app keeps
   working on top of them.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Try it** (with `KUDOS_OPEN_ACCESS=1` you're Avi, an admin): `/kudos balance` in Slack shows
   "N of N points left to give this month" and "points received all time"; click around the site
   and Admin and check the current page is highlighted; **Admin → Redemptions** (open one
   request); **Admin → Points → Give points** (give a few people 5 points); double-click a prize's
   checkout button and check only one request appears.

No new environment variables are needed.

## Turning on the round 3 polish for staging (Avi)

Nothing here has been applied or deployed. `vercel.json` turns off automatic Vercel builds for
`feat/kudos-round3-polish`, because **Mark redeemed** calls a new database function.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `supabase/migrations/20261115000100_round3_mark_redeemed.sql` (after the admin polish
   migrations). It adds one function, `redeem_redemption()` (server only), that marks a custom
   prize or donation ordered and delivered in one transaction. It changes no tables, only touches
   Kudos data, and is safe to run twice; the current app keeps working on top of it.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Try it** (with `KUDOS_OPEN_ACCESS=1` you're Avi, an admin):
   - **Home page** on a computer and a phone: your kudos beside the team feed, **Show more** under
     each list.
   - **Admin → Analytics → Last 6 months**: the chart's dates read "May", "Jun"…, nothing
     overlaps, and **Export CSV (last 6 months)** downloads `kudos-last-6-months-….csv`. Old
     links like `/admin?weeks=26` still open (as 6 months).
   - **Admin → Prizes → Add prize → Gift card**: search the gift card list for "coffee", choose
     one, add amounts and save. (Needs Tremendous on; see above.)
   - **Admin → Redemptions**: approve a **Team lunch** request, then **Mark redeemed**. It shows
     **Redeemed**, the points are spent once, and they get a DM.

No new environment variables are needed.

## Turning on the review fixes for staging (Avi)

Fixes for everything the whole-project review found (F1–F29) plus the two round 3 follow-ups.
Nothing here has been applied or deployed. `vercel.json` turns off automatic Vercel builds for
`feat/kudos-review-fixes`, because the code calls new database functions.

1. **Environment first (required).** In Vercel → kudos-staging → Settings → Environment
   Variables:
   - `KUDOS_ENVIRONMENT` = `staging`. **Without it, open access turns off** after this deploys
     and everyone has to sign in (with Google back then; Slack since
     [Sign in with Slack](#sign-in-with-slack-for-staging-avi)).
   - `NEXT_PUBLIC_SITE_URL` must be set: on Vercel, sign-in now always uses it and never the
     request's address.
   - Optional: `KUDOS_GIFT_CODE_KEY` (see "Gift card codes are encrypted" below),
     `KUDOS_SLACK_TEAM_ID` (the workspace id; empty = the bot's own workspace), and
     `KUDOS_PRODUCTION_HOSTS` (the real site's domain, so open access can never run there).
2. **Database next.** In the staging Supabase **SQL Editor**, run these in order (after the
   round 3 migration). Each one only touches Kudos tables, keeps every row and is safe to run
   twice; the current app keeps working on top of them.
   1. `20261116000100_slack_idempotency.sql`: one Slack request makes one kudos
      (`kudos.slack_request_key`, `create_kudos_once()`), Slack event receipts, active
      teammates only in `create_kudos()`, and a giver lock that can't deadlock.
   2. `20261116000200_bounded_reads.sql`: read-only functions so the home page and
      Admin → Points never load the whole history.
   3. `20261116000300_points_safety.sql`: the same deadlock-free lock for checkout and
      adjustments, one-time keys for Admin → Points forms (`points_requests`), and each gift
      card request remembers the product it was asked for.
   4. `20261116000400_save_prize.sql`: a prize saves all at once (`save_prize()`).
   5. `20261116000500_people_sync.sql`: Slack guests and other organizations are never members;
      saving a Slack profile can't collide or take over someone else's history.
   6. `20261116000600_vendor_orders.sql`: a vendor's order reference is never replaced, and two
      clicks at once send one order.
   7. `20261116000700_auth_guards.sql`: Google sign-ins only (replaced by Slack sign-ins in
      `20261213000100_kudos_slack_signin.sql`), and the points settings only for members.
   8. `20261116000800_gift_code_encryption.sql`: room for encrypted gift card codes.
3. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
4. **Then sync Slack once (required):** **Admin → People → Sync Slack users now**. Rows saved
   before this change don't know who's a guest or from another organization yet; the sync marks
   them (inactive, guest) so they can't sign in, give or receive kudos. Until then they keep the
   access they had.
5. **Try it** (with open access you're Avi, an admin):
   - Send a kudos with points from the modal and press **Send** twice quickly: one kudos, one
     set of points.
   - **Admin → Points → Give points**: submit, then refresh and submit again: "Already recorded".
   - Slack-guest teammates (if any) can't be picked or thanked; the message says why.
   - Admin pages without the Slack bot token still save message templates, settings, prizes and giving.

### Gift card codes are encrypted

With `KUDOS_GIFT_CODE_KEY` set, gift card codes and reward links are stored encrypted
(AES-256-GCM); only the app can read them, so a database leak doesn't expose them. Without it,
codes are stored as before and the log says so once.

- **Set it up:** run `openssl rand -base64 32` on your own computer and paste the result into
  Vercel as `KUDOS_GIFT_CODE_KEY` (server-only; never in the repo or `.env.example`). Codes saved
  from then on are encrypted; older ones keep working.
- **Rotate it** (only when you need to, e.g. the key may have leaked): move the current value to
  `KUDOS_GIFT_CODE_PREVIOUS_KEY`, put a new one in `KUDOS_GIFT_CODE_KEY`, and redeploy. New codes
  use the new key and older ones still read. **Keep the previous key**: a delivered gift card can
  sit unredeemed for months and its page still needs it. Only one previous key is read, so a
  second rotation makes codes saved two keys ago unreadable; before rotating again, re-issue (or
  check with the vendor) any of those that people still need.
- **If a key is lost or wrong**, codes saved with it can't be shown or sent (nothing leaks):
  the redemption page tells admins why. Re-issue those gift cards from the vendor.

## Turning on message templates for staging (Avi)

Values became message templates: buttons in the Slack "Give kudos" form that fill in the
message. Nothing here has been applied or deployed, and `vercel.json` turns off automatic
Vercel builds for `feat/kudos-message-templates`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261117000100_message_templates.sql` (after the review-fix migrations above). It adds
   `values.template_text` (up to 1,000 characters) and fills it in for the five starting
   templates, only where it's still empty; any other value gets its description (or its name)
   as starter text. It keeps every row and is safe to run twice; the current app keeps working
   on top of it.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Slack app:** no new scopes or URLs (the buttons use the existing interactivity URL). For the
   `/kudos` usage hint, follow **Update the Slack app (Avi)** below, which updates every command
   at once.
4. **Try it:** type `/kudos`, click **Give Kudos**, pick someone, click **🤝 Teamwork** (the box fills in), edit it,
   click **🌱 Growth** (added after your words), send. Then check **Admin → Message templates**
   and **Admin → Analytics → Templates used**.

No new environment variables are needed.

## Turning on super admins for staging (Avi)

Nothing here has been applied or deployed, and `vercel.json` turns off automatic Vercel builds
for `feat/kudos-super-admins`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261117000200_kudos_super_admins.sql` (after `20261117000100_message_templates.sql`; its
   live name is `kudos_super_admins`). It adds `people_giving_settings.is_super_admin` (off for
   everyone: it flags nobody, you included), lets `is_admin()` count a super admin, and lets
   `create_kudos_with_points()` skip the allowance for them. It keeps every row and is safe to
   run twice; the current app keeps working on top of it.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Try it:** in **Admin → People**, click **Make super admin** on a test teammate (OK). In
   Slack as them, `/kudos balance` says "Unlimited points to give"; give `+50` to a few people
   more than their allowance would allow. They can open **Admin** on the site. Click **Remove
   super admin** and their normal allowance is back.

No new environment variables or Slack settings are needed.

## Turning on roles and admin-only point giving for staging (Avi)

Nothing here has been applied or deployed, and `vercel.json` turns off automatic Vercel builds
for `feat/kudos-giving-mode`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261117000300_kudos_roles_and_giving_mode.sql` (after
   `20261117000200_kudos_super_admins.sql`; its live name is `kudos_roles_and_giving_mode`). It
   adds `people_giving_settings.role` (anyone you made a super admin stays one; everyone else is
   a member), turns the old `is_super_admin` flag into that role and drops the flag, adds
   `settings.giving_mode` (starts as **Everyone point giving**, today's behavior), lets only super
   admins and owners change limits, roles and the mode, and makes `create_kudos_with_points()`
   follow the mode. It keeps every row and is safe to run twice. Deploy the code right after:
   until then the old site shows super admins without their badge (the database already treats
   them as super admins).
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Try it** (with open access you're an owner, so everything is available):
   - **Admin → People:** make a test teammate **Admin** and another **Super admin** (Save role,
     OK). Their badges show.
   - **Admin → Settings → Point giving:** pick **Admin-only point giving**, **Save point giving**,
     OK.
   - In Slack as a **member**: the Give kudos form has no points field, `/kudos balance` has no
     "left to give", and `/kudos @someone +10 thanks` goes without points and says why.
   - As the **admin**: the form offers points up to their allowance; past it, it's refused. As the
     **super admin**: "Unlimited points to give".
   - Sign in as the admin (a Slack account with their email): Admin → Settings and Admin →
     Points show the limits read-only with "Only super admins can change point limits.", and
     Admin → People has no role picker.
   - Switch back to **Everyone point giving**: everything is as before.

No new environment variables or Slack settings are needed.

## Turning on Slack approvals, any-amount gift cards and the rest for staging (Avi)

Nothing here has been applied or deployed, and `vercel.json` turns off automatic Vercel builds
for `feat/kudos-slack-approve`. **The Slack app doesn't need to change**: interactivity and the
`chat:write` / `im:write` scopes it uses are already in the manifest and the staging app.

1. **Database first.** In the staging Supabase **SQL Editor**, run these five files in this order
   (after `20261117000300_kudos_roles_and_giving_mode.sql`). Each is additive, keeps every row
   and is safe to run twice:
   1. `20261119000100_kudos_slack_approvals.sql` (live name `kudos_slack_approvals`): the
      `redemption_admin_messages` table (service role only), who decided each request, and
      `kudos_act_on_redemption()`.
   2. `20261119000200_kudos_cancel_redemption.sql` (`kudos_cancel_redemption`): the **cancelled**
      status and `kudos_cancel_redemption()` / `kudos_cancel_redemption_for()`.
   3. `20261119000300_kudos_custom_amounts.sql` (`kudos_custom_amounts`): any-amount gift cards,
      redeem-time questions, `kudos_request_redemption()` (the checkout), and `points_config()`
      with the point value.
   4. `20261119000400_kudos_approval_modes.sql` (`kudos_approval_modes`):
      `settings.redemption_approval_mode` (an old "auto-approve" becomes *Approve automatically
      and tell admins*; super admins only).
   5. `20261119000500_kudos_low_balance.sql` (`kudos_low_balance`): the low balance alert's
      threshold and state, and `kudos_low_balance_check()`.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
   (Until then the live site keeps working: it doesn't read the new columns.)
3. **Try it** (with open access you're an owner, so everything is available):
   - Make a test teammate **Admin** in Admin → People (they need to be in Slack).
   - As a member, redeem a prize: you and every admin get a DM; the admins' has **Approve** and
     **Decline (return points)**. Approve it from one admin's DM, then press Decline on another's:
     it says "Already approved by …", and both DMs now say who approved it.
   - Redeem again and **Cancel request** (site or DM): the points come back and the admins' DMs
     say "Cancelled by the requester".
   - `/kudos prizes` → **Redeem a reward**: pick something, Review, Place request.
   - On a gift card prize, pick **Any amount** (with Tremendous on, a card from the list)
     and redeem $20 on the site: it shows 200 points and asks you to review first.
   - Settings → Prize requests: try *Approve automatically and tell admins*, and set a low balance
     alert above the sandbox balance to see the one DM (then empty it again).

No new environment variables are needed.

## Gift card editor and `/kudos prizes` fix for staging (Avi)

Fixes from testing PR #13 on staging, plus a simpler gift card editor. **No database migrations,
no Slack app or manifest change, no new environment variables**, and `vercel.json` turns off
automatic Vercel builds for `feat/kudos-giftfix`.

1. **Code only:** merge this branch into the Phase 1 branch so staging redeploys with it.
2. **Try it:**
   - Your second (member) account with points: `/kudos prizes` shows the list with **Redeem**
     buttons instead of `invalid_command_response`. **Redeem a reward** opens the form with
     nothing picked; a prize's own button opens it with that prize picked.
   - **Admin → Prizes → 1800Flowers US gift card**: the form shows "Gift card: 1800Flowers US
     ($10–$100) · Change". Pick **Any amount**, leave Lowest / Highest empty, **Save changes**: it
     saves, and reopening shows Any amount with $10–$100 and no amounts table.
   - Decline a request: the requester's DM now arrives, with **Redeem another reward**.

Screenshots (desktop and phone, before and after) are in `docs/screenshots/giftfix/`.

## Max claim, prize order and admin views for staging (Avi)

Three changes from testing PR #14 on staging. **No Slack app or manifest change, no new
environment variables**, and `vercel.json` turns off automatic Vercel builds for
`feat/kudos-roles-ui`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261122000100_kudos_prize_order.sql` (live name `kudos_prize_order`), after the
   `20261119…` files. It numbers the prizes in today's order (archived last), makes new prizes
   go to the end, and adds `kudos_reorder_prizes()` for the drag and drop. It keeps every row and
   is safe to run twice. (Run it before the code: until it runs, dragging on Admin → Prizes says
   it couldn't save, and saving a prize's edit form moves that prize to the top.)
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Try it:**
   - With 275 points at 10 points = $1, open an any-amount card ($5–$500) in Slack (`/kudos prizes` →
     Redeem): it says "You can claim up to $27.50 (card range $5–$500)." with 27.50 filled in.
     Type 100 and Review: "You can claim up to $27.50." under the amount. The site says the same.
   - **Admin → Prizes:** drag a prize up by its handle; "Saved" shows, and the shop and
     `/kudos prizes` follow the new order.
   - Make a teammate **Admin** (not Super admin) and sign in as them: People has no role picker,
     Points has only Balances, Settings has no Point giving, limits, Prize requests or Reset
     allowances, and nothing says "only super admins". Your super admin account still sees all
     of it.

Screenshots (desktop and phone) are in `docs/screenshots/roles-ui/`.

## Super admins: any amount, for staging (Avi)

Super admins can type any number of points in Slack and always see what it's worth in gift
cards ("Super admins: any amount" above). **No Slack app or manifest change** (the form's live
updates use the interactivity URL the app already has), **no new environment variables**, and
`vercel.json` turns off automatic Vercel builds for `feat/kudos-super-give`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261123000100_kudos_super_give.sql` (live name `kudos_super_give`), after
   `20261122000100_kudos_prize_order.sql`. It only replaces `create_kudos_with_points()` so a
   super admin's amount can be any whole number up to 100,000 per person (everyone else still
   only the presets). It changes no rows and is safe to run twice. (Until it runs, a super
   admin's typed amount is refused with "Points must be one of the allowed amounts".)
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Try it** as a super admin, with the point value at 10 points = $1:
   - `/kudos` → **Give Kudos**: under the amounts, "Or type any amount" and "10 points = $1 in
     gift cards." Pick two people and **+50 points ($5.00)**: "2 people × 50 points = 100 points
     = $10.00 in gift cards (10 points = $1)." Type 37 and press Enter: the line says 74
     points = $7.40, and the message you wrote is still there. Send: both get 37 points.
   - Type 0 or 200000 and Send: the error shows under the box and nothing is sent.
   - `/kudos @someone +37 thanks`: sent with 37 points.
   - As a member (not a super admin): the form looks as before, and `/kudos @someone +37 pts`
     says "Points can be 10, 25 or 50 per person."

Screenshots of the form (mock, rendered from the real view JSON) are in
`docs/screenshots/super-give/`.

## Round 1: premium gifts, kudos cards, Slack Home and the sidebar

### Premium gift shelf

Real products we buy and ship (a tumbler, a speaker, headphones), next to gift cards in
**Rewards**. Members see the photo, name, description and points; while a sale is on, a **Sale**
badge with the sale points and the regular points struck through. A sale is on while it has sale
points and no end, or an end that hasn't passed. Members never see how we buy it.

- **Points rule**: points = the regular cost × the markup (default **×1.07**) at 10 points = $1,
  rounded **up** to the next 5 (a $35.00 tumbler is 375 points; $158.24 is 1,695). Sale points use
  the same rule on the sale price. Only **super admins and owners** change the markup (Gift shelf
  page; the database refuses it from anyone else). Changing it changes the *suggested* points
  only; no gift's points change by themselves.
- **Admin → Rewards → Gift shelf**: every premium gift with its admin-only buying details (buy
  link, store, what to buy, regular and current cost, price source, stock, last checked, the old
  rewards platform's coin price, notes). On a gift's page: its points (the suggestion, or your own
  number with a short reason), a sale (points and an end time), **Record a price check** (the
  price seen, a regular price if shown, stock, where you looked) and its price history. A check
  that finds it **out of stock or discontinued hides it from the shop** (not archived) until a
  check finds it in stock. A new regular price that would change the points, or moves more than
  10% (super admins can change that), waits under **Price reviews**: **Accept new points** or
  **Dismiss**. Points never change on their own.
- **The daily check** (`/api/cron/price-check`, 03:00 UTC, `CRON_SECRET`; a plain page read, no AI)
  looks at the buy link of every published gift and reads the price, stock and shipping from the
  store's own product data (schema.org JSON-LD, then the product meta tags). It records what it saw
  under the same rules as your own check, so a changed price waits under **Price reviews** and sold
  out hides the gift. It never changes points, or the regular cost you entered: the same price
  isn't asked twice, and one you dismissed doesn't come back unless it changes again. **Shipping**
  that goes from free to paid (or back), or moves more than the same percentage, shows under
  **Shipping changed** until someone presses **Got it**; when a page shows no shipping, none is
  made up. A gift you marked **discontinued** stays that way until you record another check. Many stores
  don't show a price to automatic visits, Amazon among them: in a trial over the 30 starter gifts on
  Dec 22, 2026, only the JBL and Dyson store links could be read (4 of 30). The others say **Needs a
  manual check** (there's a tab for them) until you record a price, which counts for 7 days. A link to
  the maker's own store has a better chance.
- **Amazon is never checked**: Kudos makes no request to Amazon at all (its stores, `amzn.to`, `a.co`, or a
  link that redirects there). Those gifts say **Update price manually** and keep their price, points and
  stock until an admin records a price check. The daily check never reads the backup link either.
- **Checkout, Order queue, tracking and direct gifts**: see
  [Order tracking and delivery details](#order-tracking-and-delivery-details). The server prices a gift at
  the sale points or the regular points, whatever the page said; then the usual approval mode.
- **Admin → Rewards → Reports**: every ordered gift with its points value (points × the point
  value), what we paid, the difference, and the savings against the old rewards platform's price
  (its coins × $0.10) where we know it; totals by month. **Export CSV** (no addresses).
- **Starter shelf**: the round 1 migrations load 30 researched gifts as **unpublished drafts** with
  a plain placeholder picture and their Black Friday sale points (ending **Dec 1, 2026, 23:59**
  Asia/Hebron). Add a photo (Rewards → Overview → the gift) and publish the ones you want.

### Slack Home tab

Open **Kudos** in Slack's sidebar and its **Home** tab shows: **Give Kudos**, **Give Kudos to
All** (a shout-out to the whole team in the kudos channel, no points), your points left to give
and when they reset, the points you've earned with **Redeem Reward**, helpful links and **Help**.
Admins also get **Add Custom Kudos** and a line with requests waiting for approval and gifts to
order, with **Open admin**. It's drawn each time you open it.

### Admin sidebar

Every page has a left sidebar: **Home**, **Rewards** (the store: categories, search, and My redemptions),
**Feedback** (surveys to answer, awards and what you've received and given), **Challenges** and
**Celebrations**. Admins also get **Requests** (the reward requests to handle, with a badge counting
the ones that need action; hidden at 0, "99+" above 99) and the **Admin** section:

- **Overview** (`/admin/overview`): the Requests inbox (how many need action, the five oldest, how
  many wait for approval), the Order queue, Challenge claims and QR inbox counts, and quick links.
- **People**: People.
- **Recognition**: Kudos types, Spot awards, Challenges (its claims are linked from it), Surveys,
  Celebrations, QR codes (with the QR inbox).
- **Rewards & points**: Requests (Approvals is linked from it), Order queue, Rewards catalogue,
  Gift shelf, Direct gifts, Points.
- **Reports**: Analytics, Spend report.
- **Settings**: Settings, whose **More settings** list has Branding, Test mode and Point giving
  (Point giving only for super admins and owners).

A folded page lights its parent (Approvals → Requests, Challenge claims → Challenges, QR inbox →
QR codes, Branding / Test mode / Point giving → Settings). Each group collapses, and stays collapsed
on every page and after a reload: the browser keeps the collapsed groups in the `kudos_sidebar`
cookie (`<key>:<group>,<group>`, where the key is a short hash of the signed-in email, never the
email). The group of the page you're on is always shown open. On a phone, the **Menu** button opens
it. Old addresses (`/prizes`, `/redemptions`, every `/admin/...` page and redirect) still work.

## Turning on round 1 for staging (Avi)

Premium gifts, kudos cards, the Slack Home tab and the sidebar. **No new environment variables**
(cards need `NEXT_PUBLIC_SITE_URL`, which staging already has), and `vercel.json` turns off
automatic Vercel builds for `feat/kudos-round1`.

1. **Database first.** In the staging Supabase **SQL Editor**, run these four files in this
   order, after `20261123000100_kudos_super_give.sql`. Each is additive and safe to run twice.
   1. `20261125000100_kudos_premium_gifts.sql`: premium gifts, sales and the stock hide on
      `prizes`; the admin-only buying, price check, price review and order tables; the markup
      setting (super admins only); the price check, review, order and ship functions; the checkout
      prices premium gifts and needs their address.
   2. `20261125000200_kudos_premium_shelf_seed.sql`: **the seed step**: the 30 starter gifts as
      unpublished drafts (rerunning it adds nothing and never changes a gift you edited).
   3. `20261125000300_kudos_direct_gifts.sql`: direct gifts (no points, no ledger entries).
   4. `20261125000400_kudos_types.sql`: kudos types with the 10 built-in cards, a card on each
      kudos, and the **new Storage bucket `kudos-type-images`** (public read, 2 MB, admins upload;
      the migration creates it).
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it.
3. **Then the Slack app** (the manifest changed: the Home tab is on and Kudos listens for
   `app_home_opened`; no new scopes). Edit [`slack/manifest.yml`](slack/manifest.yml) with your
   staging address as in "Update the Slack app" below, paste it under **App Manifest**, **Save
   Changes**, and reinstall if Slack asks. Without this step everything else works; there's just
   no Home tab.
4. **Try it:**
   - **Admin → Rewards → Gift shelf**: publish two gifts; in **Rewards** they show, one with a
     **Sale** badge. Record a price check at a higher price: a price review waits; accept it.
   - Redeem a premium gift: the checkout asks for an address. Approve it; in **Order queue** mark
     it ordered (order number, what you paid), then shipped with a tracking number: the member
     gets a DM with it. **Reports** shows the order and the savings.
   - **Direct gifts**: send one with **Ask them in Slack**; confirm the address from the DM.
   - `/kudos` → **Give Kudos**: pick **Big win** under Kudos type: the post has the card picture and **Give
     Kudos**. As a member, Shining star isn't offered.
   - Open the **Home** tab in Slack.

## The full Tremendous gift card catalog in Rewards

Every gift card Tremendous sells in US dollars for the US is a gift card in **Rewards**, kept
current without adding cards one at a time, except the blocked groups (below).

- **Sync all gift cards** (Admin → Rewards → Overview, super admins and owners only; the server
  checks that too) and a **daily run** (`/api/cron/tremendous-catalog`, 04:00 UTC, behind
  `CRON_SECRET` like the other jobs) do the same thing and answer with the counts: added, updated,
  hidden, unchanged.
- **New cards** are published at face value, with no markup (10 points = $1): a card that sells
  a range is "any amount" over its widest range; one that only sells set values gets those
  amounts (up to 6, the smallest, as many as the prize editor holds), each ceil(value ÷ the point
  value) points ($25 = 250 points). The name, brand, blurb,
  picture and subcategory come from Tremendous, the same as the prize form's picker fills in.
  New cards go at the end of the prize list, A to Z.
- **Cards we have** are matched by their Tremendous product. A card the sync added follows
  Tremendous's name, blurb and picture. A card you added by hand (or a copy) keeps your words and
  picture and only gets a picture if it has none. Every card gets its subcategory. Your range
  stays as long as Tremendous still sells it; fixed amounts and their points are never changed. An
  uploaded photo is never replaced. No point value in Settings: no card is added.
- **Your switches win.** A card you **unpublish** stays unpublished (that's the per-card off
  switch: Publish / Unpublish on each row), and an **archived** card is never touched or added
  again.
- **A card Tremendous stops offering** (or an any-amount card it now sells only in set amounts)
  is hidden from Rewards ("Hidden: Tremendous can't sell it now" in the admin list and on its page), never
  deleted (past requests point at it), and shows again when it's back. If five or more cards, and
  more than half of the ones in the shop, would be hidden at once, that looks like a different
  Tremendous account or address, so nothing is changed and the sync says so.
- **Nothing is written** when Tremendous is off or not set up (no call is made at all), when it
  answers with an error (401, 429, 5xx, a timeout) or with no gift cards at all; the button and the
  run say why. Running it twice in a row changes nothing; a big first sync that reaches its time
  limit says so, and the next run carries on.
- **Rewards**: the **Gift cards** tab lists cards A to Z with a row of subcategories (Grocery and
  supermarkets, Fashion, Prepaid cards, …) to narrow it; search works as before. The **All** view keeps
  your order from Admin → Prizes, so premium gifts stay up front. Members never see costs, buy
  links, suppliers or Tremendous product ids. Slack's redeem list holds 100 rewards: every other
  reward first, then gift cards in your order; the rest are on the website.

### Blocked gift card groups

Restaurants aren't kosher, so the **Food and drink** group is blocked: its cards (Panera Bread and
the rest) are archived, and the sync never adds or shows one. **Admin → Rewards → Overview → Blocked
gift card groups** shows what's blocked, and any admin can change it:

- **Block a group**: its cards leave the shop (and Slack) right away. They're archived, so past
  requests keep working and they stay in the Archived list.
- **Unblock it**: the next sync can add new cards from it. The archived ones stay archived until you
  **Restore** the ones you want.
- While a group is blocked, its cards can't be restored or published, and one added by hand is hidden
  by the next sync. Grocery stores, general retail, Visa and every other group aren't affected.

## Turning on the gift card catalog for staging (Avi)

**No new environment variables** (it uses the Tremendous settings and `CRON_SECRET` staging
already has), no Slack app change, and `vercel.json` turns off automatic Vercel builds for
`feat/kudos-tremendous-catalog`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261126000100_kudos_gift_card_catalog.sql` (after the round 1 files). It adds one column,
   `prizes.gift_card_group` (the Rewards subcategory), and one function the sync uses,
   `kudos_sync_gift_card()`. It's safe to run twice.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys with it (the
   daily job is in `vercel.json`).
3. **Smoke test against the sandbox:** as a super admin, open **Admin → Rewards → Overview** and
   press **Sync all gift cards**. Check the counts it shows, then open **Rewards → Gift cards**: the cards are
   there, A to Z, with the subcategory row. Press it again: everything is "unchanged". Unpublish
   one card and sync again: it stays unpublished.

Screenshots (demo mode with a local stand-in for Tremendous serving fake cards; the fake super
admin Tamar) are in [`docs/screenshots/catalog/`](docs/screenshots/catalog/): the first and second
run, a hidden card in the admin list, Rewards' Gift cards tab (desktop and phone), a subcategory,
the All view (premium gifts first) and a subcategory after a card was hidden.

## Gift photos, product pages and Rewards sort

- **Photos.** Each reward holds up to **6 photos** (PNG, JPG or WebP, up to 2 MB each) in the
  existing private `kudos-prize-images` bucket. On **Admin → Prizes → a prize → Photos**: drag to
  reorder (or **Move up / Move down**), **Make cover** (the first photo is the cover in Rewards),
  edit each photo's description, **Remove**, and **Add photos** (sent one photo per request). The
  first real photo replaces the starter shelf's generic placeholder. The **Gift shelf** shows each
  gift's cover and "N of 6 photos". Server actions now accept up to 4 MB (`next.config.ts`), and
  no request carries more than 3.75 MB of photos, so uploads stay under Vercel's limit.
- **Product page.** Clicking a reward opens **`/rewards/<id>`** (old `/prizes/<id>` links redirect
  there): the photos large on the left (previous / next, the arrow keys, thumbnails; works without
  JavaScript), and on the right the brand, name, points (a sale shows the regular points struck
  through, the sale points and when the sale ends), "10 points = $1", the description and its
  highlights, and **Redeem**. Members only ever see what's in `prizes` / `prize_images`: no cost,
  buy link, supplier, price check or markup. A description is plain text: paragraphs split on a
  blank line, lines starting with `- ` become the highlights list.
- **Sort and group.** Every Rewards category page has **Sort by** (Featured = your order, Points
  low to high / high to low with sale points, Brand, Name, and since the Rewards store Newest
  first) and **Group by brand** (a heading per brand with two or more items; one-of-a-kind brands
  go under "More brands"). Subcategory, search and Clear filters links keep the choice.
- **Import photos** (Admin → Rewards → Gift shelf → **Import photos**, super admins and owners
  only): pick a folder laid out like the gift photo folder (`descriptions.json` plus
  `<slug>/01.jpg…`), **Check folder** first, then **Import**. Each gift is one request, matched by
  its shelf key (`prize_sourcing.seed_key`); unknown keys are reported, never added; only premium
  gifts change. Photos go to `prizes/<prize id>/<key>-NN.jpg`, the description becomes the text, a
  blank line, then one `- ` line per highlight. A gift that already has photos (uploaded, or bundled
  with the app) is skipped unless **Replace existing photos** is ticked (which swaps that gift's photos only), so running it
  twice changes nothing.
- **`/kudos` points with commas.** A super admin's `+1,,500` (or `+,1500`, `+1,5000`, `+15,00`,
  `+1,500,,000`) is refused with "Write the points as a whole number, like +1500 or +1,500."
  instead of being read as a smaller amount. `+1,500`, `+25, thanks` and `+1,500 pts` work as
  before.

### Photo licensing

The gift photos are manufacturer or retailer product photos. They're used only to show employees
the exact item we'll buy and ship, inside a login-only internal catalog. That's common for internal
gift catalogs, but it isn't a license: keep the source pages (the photo folder's `manifest.json`),
swap any photo a brand objects to, and check again before the catalog is ever public. The
photos are never committed to this repo.

## Turning on gift photos for staging (Avi)

**No database migrations, no new environment variables**, no Slack app change. `vercel.json`
turns off automatic Vercel builds for `feat/kudos-gift-pages`.

1. **The code:** merge this branch into the Phase 1 branch so kudos-staging redeploys.
2. **The photos:** in the box browser, open
   `https://kudos-staging.example.com/admin/rewards/gift-shelf/import` as a super admin, pick
   `/workspace/kudos/gift-images`, press **Check folder** (expect 30 gifts, all ready), then
   **Import**. Expect **30 gifts and 118 photos** added. Pressing Import again skips all 30.
3. **Smoke check** (read-only SQL in the SQL Editor):
   - `select count(*) from prize_images where storage_path like 'prizes/%';` returns 118.
   - `select count(*) from prize_images i join prizes p on p.id = i.prize_id where p.type = 'premium_gift' and i.url like '/prize-placeholders/%';` returns 0.
   - `select count(*) from prizes where type = 'premium_gift' and description not like '%- %';` returns 0.
   - In Rewards as a member: covers show, `/rewards/<id>` shows the gallery, the page has no cost or
     supplier text, and Sort by and Group by brand work.

Screenshots (demo mode with generic stand-in pictures, never the product photos; the fake super
admin Tamar) are in [`docs/screenshots/gift-pages/`](docs/screenshots/gift-pages/): the import
(Check folder and done: 30 gifts, 118 photos), the admin gallery, the product page (desktop and
phone) and Rewards sorted and grouped.

## Surveys

Admins build surveys in **Admin → Feedback → Surveys**; people answer in Slack (a DM with a
**Start survey** button) or on the Kudos site under **Feedback**.

- **Custom surveys** go out once (when you launch them, or on a send date), to everyone or to the
  people you pick, **anonymous** or **attributed**.
- **Onboarding check-ins** go to each new teammate **Day 7, 30, 60 or 90** after their start date
  (their work anniversary date in Admin → People, in the company timezone). Each day is its own
  survey. Only people who start on or after the day it was launched are asked (nobody earlier is
  back-filled). A check-in goes to one person, so it's always attributed and says so.
- **Pulse surveys** repeat every month or quarter on a day you pick, with an **eNPS** question
  (0–10: % promoters 9–10 minus % detractors 0–6) and question **categories** (ours: Recognition,
  Growth & learning, Workload & balance, Teamwork, Manager support, Wellbeing, Communication; you
  can type your own). Results show each round's eNPS, category averages and a trend across rounds.
- Up to **15 questions** each: recommend score (eNPS, at most one), agree scale (1–5), one choice,
  several choices, written answer. The builder has our own starter questions for pulse and
  onboarding surveys, and a preview. Once a survey has been sent, anonymous / attributed can't
  change (people were told who sees their answers); once someone answered, the questions lock.
- **Sending.** A launch sends right away; the daily job opens the next pulse round on its day,
  starts onboarding check-ins, sends **one reminder** the day before a round closes (to people who
  haven't answered; never in a round's first 12 hours) and closes rounds (7 days by default, 3 for
  onboarding). DMs go out a few at a time; one that Slack refused is tried again by the next run. A survey can also post
  its Start button in the surveys channel (Settings); each person can still answer once, and only
  if it's for them. The Slack **Home** tab lists surveys to answer, and `/kudos help` has a line.
- **Settings → Surveys**: on / off (off: nothing is sent, nobody can answer, no survey lines
  anywhere), the minimum answers before anonymous results show (3 or more), and the surveys channel.

### Anonymity rules

1. An anonymous answer is stored with **no person, no Slack id, no time or date and no request
   key**; nothing in it links to who finished (`kudos_survey_completions`), who was asked
   (`kudos_survey_invites`), the points ledger or Slack's event receipts.
2. Anonymous results stay **locked until the round is closed and at least the minimum number of
   people answered** (Settings, never below 3), so watching results after each answer, or comparing
   them with reward times, tells you nothing. "Closed" means closed by **Close now** or the daily
   job once its time is up; that close waits for any answer still being saved, so nothing lands
   after results show. Then you see totals only (written answers in a random
   order, with nothing to say whose). Nobody signed in can read anonymous answer rows directly.
3. The reward entry says only "survey round X, N points", saved together with the completion. Its
   time shows **who finished** (Admin → Points lists rewards), never what they said. Admin pages
   show participation as counts, never names, for anonymous surveys.
4. Nothing logs, stores or echoes what someone answered (errors are logged with ids only). A second
   submit is caught by the completion row, never by Slack event receipts.
5. Onboarding check-ins are always attributed, and the form says "Your answers are shared with Kudos
   admins." Anonymous forms say "Your answers are anonymous. Admins see totals only, after the
   survey closes, when at least N people have answered."
6. Exports: an anonymous survey exports totals only (no written answers, no rows per person); an
   attributed one may also export each person's answers.

### Points for finishing a survey

A survey can give **0 to 1,000 points** to everyone who finishes it (set by super admins and owners
only; hidden while points are off, and nothing is paid while they're off). It's a new ledger kind,
**reward** (`source` = `survey`, `source_id` = the round), company-funded: it never uses anyone's
giving allowance. Rewards count in balances, "received" totals, `/kudos balance`, the Home tab and
Admin → Points ("Survey reward: <title>"), and in the ledger CSV (`source`, `source_id`,
`source_label`). The points leaderboard still counts kudos points from teammates only.

Screenshots (demo mode, fake people; the fake super admin Tamar and the member Maya) are in
[`docs/screenshots/surveys/`](docs/screenshots/surveys/): the survey list, the builder with its
preview, a pulse survey and its results (eNPS, categories, trend), a locked anonymous round, and
the answer form and Feedback on the site (desktop and phone).

## Turning on surveys for staging (Avi)

**No new environment variables** (the cron uses `CRON_SECRET`), **no Slack app change** (no new
scopes or commands: DMs, buttons and the modal use what the app already has), and `vercel.json`
turns off automatic Vercel builds for `feat/kudos-surveys`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261130000100_kudos_surveys.sql` (after the gift card catalog file). It only adds things:
   the `kudos_survey_*` tables with row level security, the survey functions, four `settings`
   columns (surveys on, the minimum answers, the surveys channel, the cron's day), and the ledger's
   `reward` kind with its `source` / `source_id` columns; `points_available()` and
   `points_balances()` are replaced (same signatures) to count rewards.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys (the daily
   `/api/cron/surveys` job is in `vercel.json`).
3. **Smoke test:** in **Admin → Feedback → Surveys**, create a custom anonymous survey with two
   questions, launch it, and check the Slack DM, the **Start survey** modal and the "Done, thanks"
   DM after answering. On the site, **Feedback** lists it as answered. The results page says it's
   locked (open). Press **Close now**: with fewer than 3 answers it stays locked and says why.
   Read-only SQL: `select person_id, submitted_at from kudos_survey_responses;` shows only nulls for
   anonymous surveys.

## Spot awards and challenges

### Spot awards

Named awards like "Employee of the Month" or "Culture Champion", set up by **super admins and
owners** in **Admin → Recognition → Spot awards** (they create points, so nobody else can add or
change one).

- Each award has a name, an emoji, what it's for, a set number of **points** each time it's given
  (0 = recognition only; company-funded, never from the giver's allowance) and an optional
  **limit per period**: monthly, quarterly, yearly (calendar periods in the company timezone) or
  manual (only **Reset budget** starts a new one). The page shows "3 of 4 left this quarter" and how
  many were given in each period.
- **Who can give it:** admins, super admins and owners can always give every award; a super admin
  ticks anyone else who may give a particular one (delegated givers).
- **Giving:** on the site (**Give an award** on Home and Feedback, for people who can give one) or
  from the Kudos **Home** tab in Slack (the button shows only for givers and admins). Pick the award
  (only ones with something left this period), the person and why. Nobody can give one to
  themselves; guests, bots and people who left can't get one. The database counts the period's
  limit under a lock, so two people giving the last one at the same moment get one award, not two.
- Every award is posted in the **kudos channel** (our own card; no points on it, like kudos) and the
  person gets a **DM** (with the points, while points are on). Awards show on their **Feedback**
  page and in the **Home** feed with kudos.

### Challenges

Things to do, like a step challenge or a training certificate, created by **any admin** in
**Admin → Recognition → Challenges** (only super admins and owners put **points** on one).

- A challenge has a title, a description, start and end days (both optional; the end day counts),
  who it's for (**everyone**, or one or more **groups**), how many claims each person may make
  (default 1), and evidence: **none**, **optional** or **required** (with what to send).
- It starts as a draft. **Go live** opens it for claims and (if it announces) posts it in the kudos
  channel with a **Submit a claim** button. **End now** or the daily job (after its last day)
  stops claims and takes the button off the post; **Archive** hides it.
- **Claiming:** in Slack (the post's button, or the Home tab's Challenges list: a note and an
  evidence link) or on the site under **Challenges** (a note, a link, or a **file**: PNG, JPG, WebP or
  PDF up to 3.75 MB, kept in a private bucket that only the person and admins can open). The
  database checks the dates, who it's for, the per-person limit and the evidence. Someone can
  withdraw a claim while it waits.
- **Reviewing:** every admin with Slack gets a DM with **Approve** / **Reject** (Reject asks why),
  and **Admin → Recognition → Challenge claims** has the queue. Each claim is reviewed once: if two
  admins click at the same moment, one acts and the other is told who did. Nobody reviews their own
  claim. Approving pays the challenge's points once (while points are on); the person gets a DM with
  the result, and the challenge can post "X completed <challenge>" in the kudos channel.

### Groups

**Admin → People → Groups**: named sets of teammates (active people only, not guests or bots) that
challenges are aimed at. Any admin adds, edits and deletes them; a group a challenge uses can't be
deleted.

### Points from awards and challenges

Both pay through the ledger's **reward** kind (`source` = `award` with the grant, or `challenge`
with the claim; at most one reward per grant and per claim). Rewards count in balances,
`/kudos balance`, the Home tab and Admin → Points ("Award: <name>", "Challenge reward: <title>").
**With points off**, awards and challenges still work, with no points words anywhere and no ledger
rows. **Admin → Analytics** shows awards given, challenges completed and claims waiting.

## Turning on spot awards and challenges for staging (Avi)

**No new environment variables** (the cron uses `CRON_SECRET`), **no Slack app change** (no new
scopes or commands: the buttons, modals and DMs use what the app already has; files are uploaded
on the site, never in Slack), and `vercel.json` turns off automatic Vercel builds for
`feat/kudos-awards-challenges`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261130000200_kudos_awards_challenges.sql` (after the surveys file). It only adds things: the
   `kudos_groups`, `kudos_awards`, `kudos_award_grants`, `kudos_challenges`,
   `kudos_challenge_claims` (and their member / giver / group / message) tables with row level
   security, the award and challenge functions, the private `kudos-challenge-evidence` Storage
   bucket, one `settings` column (the daily job's day) and two unique indexes on the ledger (one
   reward per grant and per claim). The ledger itself is unchanged.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys (the daily
   `/api/cron/challenges` job is in `vercel.json`).
3. **Smoke test:** as a super admin, add an award in **Admin → Recognition → Spot awards** (a limit
   of 2 per quarter) with one member as a giver; give it from the Slack Home tab and check the post
   in the kudos channel, the DM and "1 of 2 left this quarter". In **Challenges**, add one with
   optional evidence, **Go live**, use **Submit a claim** on the post, then approve it from the DM
   and check the person's DM. On the site, claim another challenge with a small PNG and open the
   claim from **Challenge claims**.

## QR code recognition

Admins print **branded QR codes** (a desk, a poster, a receipt). Scanning one opens a page in the
company's colours and logo where you pick who to recognize and say what they did. Teammates use it
like `/kudos`; customers and visitors use it to thank someone on the team, and **an admin approves
every visitor's note before anything is posted in Slack**.

### Branding

**Admin → Settings → Branding** (every admin): a name (shown on QR pages and posters; "Kudos" when
empty), a **logo** (PNG, JPG or WebP up to 1 MB, checked by the file's bytes; no SVG; kept in the
private `kudos-branding` bucket, and the QR page gets a link that expires) and a **primary** and an
**accent** colour, with a live preview. A light primary colour gets a warning: QR codes always
print dark on white so phones can scan them, so with a light colour they print near-black (and
buttons get dark text).

### QR codes

**Admin → Recognition → QR codes** (every admin): **New QR code** with a name only admins see, who
scans it, who can be recognized (**everyone**, members of some **groups**, or some **people**; up to
20 people show as buttons on the page, more than that and people type a name), and an optional
headline and prompt. Each code's page has **Download PNG**, **Download SVG** (the code in the brand
colours with the logo in the middle, readable with up to 30% of it covered), **Print a poster**,
**Turn off / on** and **Make a new code** (a new address: printed copies of the old one stop
working at once). A WebP logo shows everywhere except the PNG download, which shows the name's first
letter in its place.

- **Teammates** (internal codes): they sign in with their work Slack account and it's sent as a
  kudos from them (no points; the usual rules: active teammates only, never yourself). It's posted
  in the kudos channel at once, or, if the code says so, after an admin approves it.
- **Visitors** (external codes): no sign-in. Their name, an optional organization, an optional email
  (only admins see it: never members, never Slack), who and the message. **Always** approved by an
  admin first; the page says "Thanks! Your note will be shared after a quick review."
- An unknown, switched-off or replaced code shows the same "This code isn't active" page.

### Approving notes (QR inbox)

Every admin with Slack gets a DM with **Approve and share** / **Reject** / **Mark spam**, and
**Admin → Recognition → QR inbox** has the queue (oldest first) with an optional note. Each note is
decided once: if two admins click at the same moment, one acts and the other is told who did.
Approving posts a card in the kudos channel ("Dana from Acme recognized @Maya", marked as from a
visitor) and DMs the people it's for; the note also shows on their **Feedback** page ("Notes from
visitors") and in the **Home** feed. Reject and spam post nothing; spam also refuses that device on
that code for 24 hours. A teammate's note from a moderated code becomes their kudos when approved;
nobody approves their own, and a note can't be approved once someone on it has left the team. If
the kudos channel post fails (Slack down, no channel set yet), the inbox says so and the daily job
posts it later. **Admin → Analytics** counts QR kudos, visitor notes shared and notes
waiting.

### Abuse protection

The QR page is public, so everything it receives is treated as untrusted:

- **Only names leave the server.** The name search answers at most 8 matches, only once a typed word
  has 2 letters, only people the code may recognize, as names (plus the Slack picture for signed-in
  teammates): never emails, titles, Slack ids or the whole list. It only answers a page that was
  loaded (the page's signed form token comes with each search).
- **Rate limits** per device per code and per code (5 notes an hour, and 30 searches in 10 minutes
  or 300 a day, per device; 100 notes and 2,000 searches a day per code), counted in the database.
  A device is an HMAC of its IP address with `KUDOS_QR_HASH_KEY` (IPv6 by its /64, since one
  connection owns a whole /64); the IP itself is never stored. On teammates' codes each signed-in
  person is counted on their own, so a busy office network doesn't share one limit. The code's daily
  budget is only counted for sends that passed the form token, the spam block and Turnstile, so
  requests that never loaded the page can't use it up for everyone else.
- **Bot checks:** a hidden field people never see, a signed form token (the form must be sent
  between 3 seconds and 2 hours after the page loaded, for that code; the same form twice makes one
  note) and **Cloudflare Turnstile** when both Turnstile keys are set (checked on the server).
- **Same-origin** POSTs only, at most 2 links per message, control characters stripped, generic
  errors (never which check failed).
- **Nothing a visitor types can ping or link in Slack:** `<!channel>`, `@here`, `<@U…>` and
  `<url|label>` are escaped everywhere; the site shows it as plain text.
- No database grant to anonymous visitors on any QR table: the server reads with the service role
  only after the code in the URL turned out to be an active one.

## Turning on QR code recognition for staging (Avi)

**No Slack app change** (no new scopes or commands: the buttons and DMs use what the app already
has), and `vercel.json` turns off automatic Vercel builds for `feat/kudos-qr-recognition`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261130000300_kudos_qr_recognition.sql` (after the awards and challenges file). It only adds
   things: the `kudos_qr_codes`, `kudos_external_recognitions`, `kudos_qr_rate_events` and
   `kudos_qr_admin_messages` tables (and the code groups / people and recipients tables) with row
   level security and no anonymous access, the QR functions, the private `kudos-branding` Storage
   bucket, five `settings` columns (the brand and the daily job's day), and `qr` as a kudos source.
2. **New environment variables** (Vercel → Settings → Environment Variables):
   - `KUDOS_QR_HASH_KEY` (required: QR pages say "isn't active" without it): a long random secret,
     e.g. from `openssl rand -base64 32`. Keep it secret; changing it only resets the rate limits
     and makes open forms reload.
   - `KUDOS_TURNSTILE_SITE_KEY` and `KUDOS_TURNSTILE_SECRET_KEY` (optional, recommended): from
     Cloudflare → Turnstile → Add site (the staging domain, "Managed" mode). Without them visitor
     forms rely on the hidden field, the form timer and the rate limits.
3. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys (the daily
   `/api/cron/qr-recognition` job is in `vercel.json`).
4. **Smoke test:** in **Admin → Settings → Branding**, set a name, colours and a PNG logo. In
   **Admin → Recognition → QR codes**, add a visitors' code and download the PNG; scan it with a
   phone (signed out), pick someone and send a note; approve it from the Slack DM and check the
   kudos channel card, the person's DM and their Feedback page. Add a teammates' code, scan it,
   sign in and send a kudos. Send a note with `<!here>` in it and check it shows as text.

## Celebrations, the weekly reminder and the data export

### Birthdays and work anniversaries

Each morning Kudos posts the day's birthdays and work anniversaries in the celebrations channel (or
the kudos channel), with a prompt to add wishes in the thread. **A birthday is a month and a day,
never a year**: nothing asks for, keeps, shows or exports a birth year or an age (Admin → People,
the CSV import and the member page all refuse one; `YYYY-MM-DD` in the import is a row error). Work
anniversaries count years from the start date. Feb 29 birthdays are celebrated on Feb 28 in other
years.

- **Teammates choose.** **Celebrations** in the sidebar (`/me/celebrations`) lets anyone set their own
  birthday (month and day pickers) and turn off "Post my birthday" / "Post my work anniversary". The
  Slack home tab has the same two switches and a button to set the birthday on the site (while
  celebrations are on). Turned off,
  they're left out of the post, its DM, the weekly reminder's upcoming list and the report's
  birthday column. It never changes onboarding surveys (they still use the start date).
- **Admin → Recognition → Celebrations** (every admin): who's coming up in the next 7 days (1–30,
  your choice; people who turned a post off are greyed, "not posted"), on / off, the channel, an
  optional short **DM** to the person on their day, and **Run celebrations now** (posts only: no
  DMs, no points, doesn't count as the day's post). Dates are still edited in Admin → People.
- **Celebration points** (owners and super admins only, only while points are on): points for a
  birthday and for a work anniversary, paid after the day's post, **at most once per person per
  calendar year** whatever retries happen (the database keeps one reward row per person, kind and
  year). People who turned their post off still get them. What a day owes is saved when its post
  goes out (the amounts frozen then), and a reward that failed (a database hiccup) is paid by a
  later run, for up to a week; if even that record can't be saved, the job's log names who is
  still owed what, to add by hand in Admin → Points. The ledger shows "Celebration reward:
  Birthday 2026".
- **Opt-outs are never ignored:** if they can't be read, nothing is posted (the day or week is
  tried again later).

### Weekly recognition reminder

A Slack post nudging everyone to recognize a teammate, on the weekday you pick (**Thursday** by
default, the last day of a Sunday–Thursday week, in `KUDOS_TIMEZONE`): this week's kudos so far, a
**Give kudos** button (the same form as everywhere) and, if you like, the coming week's birthdays
and work anniversaries (names, not @mentions; people who turned their posts off are left out).
Optionally it also **DMs teammates who haven't given kudos this week** (once a week each; a DM
that couldn't go out is sent by a later run that week, or the next morning for a Saturday
reminder). It goes
out at most once a week: changing the day mid-week never sends a second one. Settings and **Send
reminder now** are under Admin → Recognition → Celebrations ("Weekly reminder", with the next send
date); Send reminder now posts only (no DMs).

### Analytics segments

**Admin → Analytics** has a **Segment** picker next to the ranges: Everyone, a saved segment, or
groups picked just for this view. A segment is anyone in any of some groups (Admin → People →
Groups); people who left are left out unless the segment includes them. Every number then counts
the segment: kudos where the giver **or** anyone recognized is in it (with "given by" and
"received by" tiles), participation among its people, points, awards, challenges and QR notes.
Segments are added, edited and deleted at the bottom of the page. Only admins see segments.

### Downloading the raw data

**Download report** on Admin → Analytics (admins only) gives the raw data for the page's range (or
dates you pick) and segment as an **Excel workbook** (a sheet per dataset, header row frozen, dates
as real dates) or **CSV** (a zip for several): People, Kudos, Points ledger and Redemptions (while
points are on), Awards given, Challenge claims, QR recognitions (visitor notes by when they were
shared, like the Analytics tile) and Surveys (every round open at some point in the range). **Export all** opens
it; the old CSV buttons and links still work.

- **Never in it:** gift card codes or reward links, tracking links, street addresses, postal codes
  or phone numbers, challenge evidence (files or links) or claim notes, a visitor's email, the QR
  client hash, or a birth year (birthdays are `MM-DD`, only for people whose birthday post is on).
- **Anonymous surveys** appear only as totals from rounds that are closed and have enough responses
  (never fewer than 3); a locked round says "locked" with no numbers; never anyone's answers or who
  finished (a count only); a segment never applies to them (their responses have no person).
  Attributed surveys include each person's answers, filtered by the segment.
- Anything a spreadsheet would read as a formula (`=`, `+`, `-`, `@`) gets a leading `'`, in CSV
  and Excel alike. A sheet over 100,000 rows is refused: narrow the range or pick a segment.
- **Every download is recorded** (who, when, datasets, format, filters, row count; never the data)
  and the last 20 are listed under **Recent exports**. If the record can't be written, nothing is
  downloaded.

## Turning on celebrations and the data export for staging (Avi)

**No new environment variables** and **no Slack app change** (no new scopes or commands: the home
tab buttons, DMs and the reminder's Give kudos button use what the app already has). `vercel.json`
turns off automatic Vercel builds for `feat/kudos-celebrations-export`.

1. **Database first.** In the staging Supabase **SQL Editor**, run
   `20261201000300_kudos_celebrations_export.sql` (after the QR recognition file). It clears any
   birth years already saved (staging only holds test data) and then refuses them, and adds: the
   `kudos_celebration_prefs`, `kudos_celebration_rewards`, `kudos_celebration_days`,
   `kudos_reminder_dms`, `kudos_analytics_segments` and `kudos_export_log` tables with row level
   security and no anonymous access, the functions for a
   teammate's own birthday and switches, celebration rewards (server only), segments and the export
   log, eleven `settings` columns (the celebration DM and points, the upcoming days, the weekly
   reminder), and `celebration` as a reward source on the ledger.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys (the daily
   `/api/cron/kudos-reminder` job is in `vercel.json`). The reminder is **on by default** (Thursdays,
   in the kudos channel); turn it off or change the day under Admin → Recognition → Celebrations.
3. **Smoke test:** open **Celebrations** in the sidebar, set your birthday to today and turn your
   work anniversary post off; in **Admin → Recognition → Celebrations** check you're listed today
   and click **Run celebrations now** and **Send reminder now** (check both posts in Slack, then
   click Give kudos on the reminder). In the Slack home tab, flip "Don't post my birthday" and see it
   change on the site. In **Admin → Analytics**, add a segment from a group, pick it, then **Download
   report** as Excel and as CSV and check **Recent exports**.

## Security pass and foreign key indexes for staging (Avi)

**No new environment variables**, **no Slack app change**, no new tables and no rows changed.
`vercel.json` turns off automatic Vercel builds for `feat/kudos-security-pass`. What it is and why
each function is kept or locked: `SECURITY-PASS-TODOS.md`.

1. **Code first this time:** merge this branch into the Phase 1 branch so staging redeploys. The
   new code cancels a prize request through `kudos_cancel_redemption_for()`, which staging already
   has; the old code still needs the function this file locks, so the file must not go first.
2. **Then the database.** In the staging Supabase **SQL Editor**, run
   `20261209000100_kudos_security_pass.sql` (after the celebrations and export file). It fixes the
   search path of 28 Kudos functions to `public, pg_temp`, makes `kudos_cancel_redemption()` service
   role only (signed-in people can't call it any more), re-states who may call the other 27
   (signed-in users and the server; each one refuses the wrong caller itself; never anonymous
   visitors) and adds 13 indexes on Kudos foreign keys. Safe to run twice. If you ever re-run an
   older migration file by hand, run this one again after it: older files grant and set things the
   way they were.
3. **Smoke test:** as a teammate, redeem a prize and click **Cancel request** on its page (the
   points come back); open Home, Leaderboard, Feedback and Celebrations. As an admin, add and delete
   a group under Admin → People → Groups. In the Supabase **Advisors**, the 13 "unindexed foreign
   key" warnings for Kudos tables are gone. 27 "authenticated can execute a SECURITY DEFINER
   function" warnings stay on purpose: each of those functions checks who's calling before it does
   anything, and the app calls them with the teammate's or admin's own sign-in.

## Sign in with Slack for staging (Avi)

The website now signs in with Slack instead of Google (see [Sign in with Slack](#sign-in-with-slack)).
One migration, `20261213000100_kudos_slack_signin.sql`; no new tables and no rows changed. One
optional environment variable is worth setting, `KUDOS_SLACK_TEAM_ID`. The Slack app gets a
redirect URL (Supabase asks for the sign-in scopes `openid`, `email` and `profile` when someone
signs in; they aren't install scopes). `vercel.json` turns off automatic Vercel builds for
`feat/kudos-slack-signin`. Plan and decisions: `SLACK-SIGNIN-TODOS.md`.

Staging runs with open access, which doesn't sign anyone in, so steps 1 to 5 change nothing anyone
sees:

1. **Slack app:** at <https://api.slack.com/apps> → Kudos → **OAuth & Permissions**, add the
   redirect URL `https://<staging-project-ref>.supabase.co/auth/v1/callback` (or paste the updated
   manifest with your addresses filled in, as in [Update the Slack app](#update-the-slack-app-avi)).
   Sign in with Slack asks for `openid`, `email` and `profile` at sign-in; don't add them as User
   Token Scopes (Slack wants them in a separate flow from the bot's install).
2. **Supabase:** **Authentication → Sign In / Providers → Slack (OIDC)**: on, with the Slack app's
   **Client ID** and **Client Secret** (Basic Information → App Credentials). **Authentication →
   URL Configuration → Redirect URLs** must include `https://<staging address>/auth/callback` (it
   already does if Google sign-in was set up).
3. **Vercel:** add `KUDOS_SLACK_TEAM_ID`, the test workspace's id (starts with `T`). Without it Kudos
   asks Slack with the bot token.
4. **Sync once:** with open access still on, click **Admin → People → Sync Slack users now**, so
   every teammate's row has its workspace (rows saved before Slack sync recorded it can't sign in
   until then). Your own row must be there and active too: owners sign in as teammates.
5. **Code and database together:** merge this branch into the Phase 1 branch so staging redeploys,
   then run `20261213000100_kudos_slack_signin.sql` in the staging Supabase **SQL Editor** (after the
   security pass file). With open access on, either order works (the stand-in reads through
   the service role). With sign-in on, each alone leaves signed-in people with nothing (old code +
   new file: Google sign-ins see no data; new code without it: everyone is refused), so do them back
   to back. Safe to run twice.
6. **The switch:** to require Sign in with Slack, delete `KUDOS_OPEN_ACCESS` in Vercel and redeploy.
   That's the only step; adding it back turns open access on again.
7. **Smoke test** (open access off):
   - Signed out, the site shows **Sign in with Slack** (tab: "Kudos – Sign in"); opening `/admin`
     signed out comes back to `/admin` after signing in.
   - Sign in with your own Slack account (not in the directory yet? open the Kudos app's Home tab in
     Slack first): Home, Rewards and Admin open.
   - Sign in as a test teammate who isn't an admin: everything but Admin works; `/admin` says
     "Admins only" and `/admin/export` answers 403.
   - Sign in from another workspace, as a guest, or as someone deactivated in the test workspace
     (after **Admin → People → Sync Slack users now**): "You're not on the Kudos team", signed out.
   - The QR visitor pages (`/q/…`), Slack commands and the scheduled jobs keep working.

## The Rewards store

**Rewards** (`/rewards`, and `/prizes` for older links) is a store front:

- **The home** is the whole store on one page: your balance in points, **My redemptions** and a search;
  a slim line of links to the category pages, each with its count, and to Featured and new; **Shop by
  brand**, the eight brands with the most rewards; one pill bar; then **every reward in one grid** (gifts,
  gift cards and the rest), so you can just scroll. Members don't see a category with nothing in it.
  Admins see it marked **Empty**. At 10 points per dollar, the conversion is 1,250 points · $125.00. The
  balance in the store header shows just the points. Gift cards still show their face values.
- **The pill bar**: **Sort** (Featured, Points: low to high, Points: high to low, Newest first), **In
  stock**, **Group by brand** (off until you pick it) and **Points range**; **Type** (Gift cards, then the
  product types below); **Brand** (the six brands with the most of what's showing, and **More brands** with
  all of them and a box to find one). One tap picks, a second tap on the same pill takes it off, and
  everything combines. Every choice is in the address (`/rewards?brand=Apple&sort=points_asc`), so a
  reload, Back and a shared link keep it. There is no "Most redeemed": members can't read each other's
  requests, and nothing counts them for the store.
- **Category pages**: `/rewards/gift-cards`, `/rewards/premium-gifts`, `/rewards/apparel`,
  `/rewards/experiences`, `/rewards/give-back`, plus **All rewards** (`/rewards/all`) and **Featured and
  new** (`/rewards/featured`, every featured and new reward). Each
  has a breadcrumb back to Rewards; the five category pages and All rewards also have one toolbar:
  search, points from / to, in stock only, sort, group by brand (the same filters as the home; Gift
  cards keeps its subcategory row). Every card in the store is the same size: the whole picture with a
  badge for the kind of product, the brand, the name (two lines at most), the points and whether you can
  redeem it. The first grid row's pictures load first.
  The product gallery switches photos with thumbnails or arrow keys without reloading the page.
- **Filters by type and brand** on the category pages: Premium gifts and All rewards have **Type** chips (Tech & Audio,
  Drinkware, Desk & Office, Home & Kitchen, Coffee & Food, Travel & Carry, Wellness, Apparel;
  `?product_type=`), and every category page has **Brand** (`?brand=`): chips, or a menu that opens in
  place when there are more than 12 brands. One click filters; the number on each is how many
  rewards you'd see, with your other filters as they are. They combine with the search, the points
  range, in stock only, the sort and Group by brand, and stay in the address, so a filtered page can
  be shared. Above the grid is the number of rewards and a pill per filter (click one to take it off;
  **Clear all** for all of them). A brand nothing on the page has is ignored. Admins set a gift's
  product type on **Admin → Prizes → (the gift)** or its **Gift shelf** page; shirts with sizes
  count as Apparel unless you pick another.
- **New** means added in the last 30 days (`prizes.created_at`); a gift card brand is new while its
  first card in the shop is (archived and hidden cards aren't counted: members can't read them). **Featured** is up to you: **Admin → Prizes → Feature** (on the list or a prize's
  page; **Unfeature** to undo). Featured rewards lead Featured and new (in your Admin → Prizes
  order), then the new ones, newest first; their cards carry a small Featured or New badge. Only
  what's in the shop (published, not archived or hidden) shows. "Featured" in **Sort by** is still
  your drag-and-drop order, not this switch.
- **Old links** with a category (`/rewards?category=gift_cards&q=…`, `/prizes?category=…`, Slack's,
  bookmarks) go to the category's page with the same search, filters, sort and grouping. Without one,
  they open the home with the same choices.

## Turning on the Rewards store for staging (Avi)

One migration, `20261215000100_kudos_rewards_featured.sql`: one column on `prizes` (`is_featured`,
off for every reward). No new environment variables, no Slack app change, no policy changes.
`vercel.json` turns off automatic Vercel builds for `feat/kudos-rewards-store`. Plan and decisions:
`REWARDS-STORE-TODOS.md`.

1. **The code:** merge this branch into the Phase 1 branch so staging redeploys. It works before
   the database file: every reward reads as not featured, and **Feature** says it couldn't update
   until step 2.
2. **The database:** in the staging Supabase **SQL Editor**, run
   `20261215000100_kudos_rewards_featured.sql` (after the Slack sign-in file). Safe to run twice.
   Running it before the code is safe too (old code ignores the column).
3. **Smoke test:** as a member, open **Rewards**: your balance with its dollar value, a tile for
   Gift cards and Premium gifts (empty categories aren't shown), New gift cards (if cards were
   synced in the last 30 days). Open **Gift cards**: same-size cards, the subcategory row, search,
   sort and Group by brand work; `/rewards?category=premium_gifts` lands on Premium gifts. As an
   admin, **Admin → Prizes → Feature** two rewards: they lead **Featured and new** on the Rewards
   home with a Featured badge, and every category shows as a tile (the empty ones marked Empty).

Screenshots (demo mode: the fake catalogue, generic stand-in pictures and five fake gift cards;
the member Maya and the fake super admin Tamar) are in
[`docs/screenshots/rewards-store/`](docs/screenshots/rewards-store/) (from that build; the home looks
different since the store finish, below): the home (desktop, phone and
dark), Gift cards (desktop and phone), Premium gifts, Gift cards grouped by brand, Featured and new,
and Admin → Prizes with Feature / Unfeature.

## Turning on kudos types and GIFs for staging (Avi)

Message templates and kudos cards became one thing, **kudos types** (prewritten messages, a card
and curated GIFs), and the points become one field. One migration,
`20261216000100_kudos_types_messages_gifs.sql`. `vercel.json` turns off automatic Vercel builds
for `feat/kudos-types-gifs`. Plan and decisions: `TYPESGIFS-TODOS.md`.

1. **The database first.** In the staging Supabase **SQL Editor**, run
   `20261216000100_kudos_types_messages_gifs.sql` (after the Rewards store file). It adds the
   messages and curated GIF tables, the GIF settings row and the chosen GIF on a kudos, five new
   types (Teamwork, Compassion, Going the Extra Mile, Integrity, Growth) and every type's default
   messages; it seeds no GIFs and leaves the old templates and every existing kudos as they are.
   Safe to run twice, and the current app keeps working on top of it.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys.
3. **Slack app: the Options Load URL.** The points field lists its amounts from Kudos. In
   <https://api.slack.com/apps> → **Kudos** → **Interactivity & Shortcuts** → **Select Menus**,
   set **Options Load URL** to `https://kudos-staging.example.com/api/slack/options` and save
   (or paste the updated [`slack/manifest.yml`](slack/manifest.yml), which has it as
   `message_menu_options_url`; see **Update the Slack app (Avi)** below). No new scopes. Until it's
   set, the points field is empty and kudos go without points.
4. **No new environment variables are needed.** GIFs come from the ones admins add. Leave
   `KUDOS_GIF_PROVIDER`, `KLIPY_APP_KEY`, `GIPHY_API_KEY` and `KUDOS_GIF_ID_SECRET` empty: the
   GIF search service stays off and nothing calls it.
5. **Add some GIFs:** **Admin → Recognition → Kudos types** → a type → **Curated GIFs** (only
   GIFs we have the right to use). For Kudos's own posts: **Admin → Settings → GIFs**.
6. **Smoke test:** `/kudos` → **Give Kudos**, pick people, pick **🤝 Teamwork**: the message fills in (edit it, try
   **Another wording**), its GIFs show with **No GIF** picked (try **Shuffle** with four or more);
   pick a GIF and a points amount (as a member: presets, points only; as a super admin: type 5000
   and pick "5,000 points ($500.00)"; with two people the total line shows), send. The post and the
   DMs show the card and the GIF under it; the site's feed too. **Admin → Analytics** shows
   **Kudos types used**; `/admin/templates` opens Kudos types.

## Turning on the admin layout, Rewards managers and request notifications for staging (Avi)

The sidebar remembers collapsed groups, Requests is in the main sidebar with a badge, there's an
Admin **Overview**, the admin links sit under five headings, the new **Rewards manager** role, and
request notifications (Slack DM, email, reminders). One migration,
`20261217000100_kudos_rewards_manager.sql`. `vercel.json` turns off automatic Vercel builds for
`feat/kudos-admin-layout`. Plan and decisions: `ADMIN-LAYOUT-TODOS.md`.

1. **The database first.** In the staging Supabase **SQL Editor**, run
   `20261217000100_kudos_rewards_manager.sql` (after the kudos types file). It allows the new role,
   adds read-only policies for rewards managers on the request and Order queue tables, and the two
   new tables (notification settings, reminders sent). No rows change; safe to run twice; the
   current app keeps working on top of it.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys. The new
   hourly cron (`/api/cron/request-reminders`, `0 * * * *`) needs a Vercel plan that allows hourly
   crons (Hobby allows daily only).
3. **Email (optional; off until you set it):** in Resend, verify the sending domain and make a
   sending API key; then in Vercel set `KUDOS_EMAIL_MODE=send`, `RESEND_API_KEY` and
   `KUDOS_EMAIL_FROM`, and redeploy. Try `KUDOS_EMAIL_MODE=log` first to see what would go out in
   the logs. `KUDOS_REQUEST_REMINDER_HOURS` (default 24) is optional.
4. **Smoke test:** collapse two Admin groups, open another page and reload: they stay collapsed.
   Request a reward as a member: the admins get the Slack DM with **Open the request**, the badge
   on **Requests** counts it, and **Admin → Overview** lists it. In **Admin → People**, make a
   teammate a **Rewards manager**: they see Requests, the Order queue and Overview only, can approve from the DM,
   and get "Admins only" on any other admin page.

## Kudos Coach connector

A team motivation bot ("Kudos Coach"), steered by Avi and his boss, can look at Kudos and suggest
posts, giveaways, incentives and spot awards. It connects to Kudos's own **MCP server** on the
site. The bot can only **read** and **draft**: nothing is posted to Slack, nobody is DMed and no
points or awards move until an admin approves a draft on the site.

### Connect a bot (Kudos Coach)

1. An admin (or super admin) opens **Admin → Settings → More settings → Kudos Coach**
   (`/admin/settings/coach`), types the bot's name, ticks what it may do and clicks **Make a token**.
   The token (`kudos_coach_…`) is shown **once**, with a Copy button: Kudos keeps only its SHA-256
   hash and its first characters, so it can't be shown again (make a new one if it's lost).
2. In the bot, add an MCP server (Streamable HTTP) with:
   - **URL:** `https://<your Kudos site>/api/mcp`
   - **Header:** `Authorization: Bearer <the token>`
3. **Scopes:** **Read** (the read tools) and **Drafts** (the draft tools). A tool without its scope
   answers with a tool error (logged as "Denied").
4. **Rate limits:** 60 calls a minute and 1,000 a day per token (every MCP request counts). Over
   the limit the bot gets HTTP 429 with `Retry-After`.
5. **Revoking:** the same page lists every token (name, first characters, scopes, made, last used)
   with **Revoke**. A revoked token is refused (401) from its next call, for good. **Latest calls**
   shows the last 100 calls (time, bot, tool, outcome, an argument summary without any text).

The server speaks MCP's Streamable HTTP transport with JSON answers (protocol versions
`2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`; no sessions, no server stream: `GET` is
405). Methods: `initialize`, `ping`, `tools/list`, `tools/call`. Missing, unknown or revoked tokens
get 401 with no detail; a browser `Origin` other than the site's gets 403.

Tools (points only: never dollars, costs, gift card codes or emails):

| Tool | Scope | What it gives |
| --- | --- | --- |
| `kudos_recent_activity` | Read | Kudos in the last N days (default 7, at most 90): totals, by kudos type and group, top givers and receivers, the latest kudos (at most 50). |
| `kudos_quiet_people` | Read | Active teammates (not guests or bots) with no kudos given or received in N days (default 14), with their last kudos day. |
| `kudos_quiet_teams` | Read | Groups with no kudos in N days (default 14), with their last kudos day. |
| `kudos_point_budget` | Read | Each teammate's giving allowance this period (allowance, used, left; super admins "unlimited"), company totals, and each active spot award's budget used and left. Nothing while points are off. |
| `kudos_upcoming_dates` | Read | Special dates in the next N days (default 30): every custom date, and built-ins only from the holiday sets that are on and not hidden (`holiday_sets` in the answer lists the sets that are on); birthdays (month and day only) and work anniversaries, leaving out anyone who turned their post off. |
| `kudos_draft_announcement` | Drafts | Saves a draft announcement (title, text, audience, and an optional `gif_url`: an https GIF or WebP link on media.giphy.com, i.giphy.com, media.tenor.com or static.klipy.com, up to 2,048 characters, checked with a HEAD request). An optional `proposed_send_at` (ISO 8601 with an offset, or `YYYY-MM-DDTHH:MM` in `KUDOS_TIMEZONE`, from now to a year ahead) only prefills the admin's scheduler: nothing is posted or scheduled until an admin posts it now or schedules it. |
| `kudos_draft_proposal` | Drafts | Saves a giveaway, incentive or spot award proposal (suggested points, audience, a spot award, a day, the reason). |

The draft tools answer with the draft's id and "Waiting for admin approval". An optional
`idempotency_key` makes a retried call return the same draft (and its status now) instead of a
second one; a bot can have at most 50 drafts waiting. There's no GIF search and no curated GIF set:
the only GIF is the link the bot puts on an announcement.

### Coach drafts (the approval queue)

**Admin → Recognition → Coach drafts** (`/admin/coach-drafts`, admins and super admins; the badge
counts drafts waiting, not scheduled ones) lists every waiting draft first (with its GIF, if it has
one), then the **Scheduled** announcements (soonest first, with their date and time in
`KUDOS_TIMEZONE` and who scheduled them), then the latest decided ones. On a draft's page an admin
can **Edit** it (title, text, the GIF link: remove it or paste another, audience, suggested
points), **Decline** it (with an optional reason) or approve it:

- **An announcement:** **Post now** posts it once in the kudos channel right away, with its GIF as
  a picture (if Slack can't show the picture, the text goes alone). **Schedule for later** takes a
  date and a time ("Time in Asia/Hebron": the time is read in `KUDOS_TIMEZONE`, across daylight
  saving changes; a time the clocks skip is refused) and posts nothing now; it's prefilled with the
  bot's proposed time, or its proposed day at 09:00. A time in the past or more than a year ahead
  is refused. The page then says **Scheduled for <date, time> (Asia/Hebron)** and offers
  **Reschedule**, **Post now** (right away, instead of waiting) and **Cancel schedule** (it waits
  again as a plain draft); Edit keeps the schedule and Decline ends it. The `coach-scheduled` cron
  (every 5 minutes) posts a scheduled announcement once, within about 5 minutes of its time, through
  the same code as Post now; it's recorded as approved by whoever scheduled it.
- **Two clicks never post twice**, and neither do two cron runs or a run and a Post now: each post
  is claimed first, by one attempt. If Slack refuses, nothing is posted and the draft keeps waiting
  with the error (a scheduled one goes back to Waiting with "Scheduled post failed: …", for an
  admin to post now, schedule again or decline; so does one the cron finds more than 3 hours late,
  after an outage, so a post never goes out hours late by itself). If Slack doesn't confirm (a timeout), a post was
  interrupted (the server stopped mid-post), or its approval couldn't be saved, the draft is
  **held**: it can't be edited, it's never posted by the cron, and nothing is posted again until an
  admin checks the channel and clicks **It's in the channel** (approved) or **It isn't there: post
  it now**. Kudos never deletes a post it made.
- **A giveaway, incentive or spot award** is only marked approved: no points, award or post. Carry
  it out yourself with the links on the page (Give a spot award, New challenge, or Admin → Points
  for super admins).

### Special dates

**Admin → Recognition → Special dates** (`/admin/special-dates`) is the calendar the bot plans
around. Built-in dates are worked out for each year, marked "Built-in", and come in three
**holiday sets** that any admin turns on or off at the top of the page:

- **Secular / US holidays** (on by default): New Year's Day, Valentine's Day, Memorial Day,
  Independence Day, Labor Day, Halloween, Thanksgiving and New Year's Eve.
- **Jewish holidays** (on by default): Tu BiShvat, Purim, Passover (first day), Yom HaShoah, Yom
  HaZikaron, Yom HaAtzmaut, Lag BaOmer, Shavuot, Tisha B'Av, Rosh Hashanah, Yom Kippur, Sukkot
  (first day), Shemini Atzeret / Simchat Torah and Hanukkah (first day). Each starts at sundown the
  evening before; Israel's national days follow Israel's rules for moving them off a weekend.
- **Christian / other religious holidays** (off by default): Christmas Eve, Christmas Day and St.
  Patrick's Day.

A built-in counts (on the bot's `kudos_upcoming_dates` and as "upcoming") only while its set is on
and it isn't hidden one by one; the page lists the ones whose set is off as **Off (set turned
off)** and says which sets are on. Hide single built-ins your team doesn't mark; add your own
(once, or every year; a yearly Feb 29 is marked on Feb 28 in other years): your own dates always
count. The list is sorted by when each comes round next, in `KUDOS_TIMEZONE`.

## Turning on the Kudos Coach connector for staging (Avi)

The MCP server (`/api/mcp`), bot tokens, Coach drafts and Special dates, and `/kudos-gifs/…` art
loading without sign-in. One migration, `20261218000100_kudos_coach_connector.sql`. No new
environment variables, no new cron. `vercel.json` turns off automatic Vercel builds for
`feat/kudos-coach-connector`. Plan and decisions: `COACH-TODOS.md`.

1. **The database first.** In the staging Supabase **SQL Editor**, run
   `20261218000100_kudos_coach_connector.sql` (after the admin layout file). It adds the five new
   tables and their functions only; no rows change; safe to run twice.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys.
3. **Smoke test:** make a token in **Admin → Settings → Kudos Coach**, point an MCP client at
   `<staging site>/api/mcp` with it, call `tools/list` and `kudos_recent_activity`, then
   `kudos_draft_announcement`. The draft shows in **Coach drafts** with a badge; approve it and it
   posts once in the kudos channel. Revoke the token: the next call gets 401.

## Turning on scheduled Coach announcements and holiday sets for staging (Avi)

Admins can schedule a Coach announcement for a date and time (posted once by a new cron), and
choose which built-in holiday sets are on (Secular / US and Jewish by default; Christian / other
religious off, which hides Christmas and St. Patrick's Day from the bot until an admin turns that
set on). One migration, `20261220000100_kudos_scheduled_announcements.sql`. No new environment
variables (the cron uses the existing `CRON_SECRET`). One new cron, `/api/cron/coach-scheduled`,
every 5 minutes: like the hourly request reminders, it needs a Vercel plan that allows crons more
often than daily. `vercel.json` turns off automatic Vercel builds for
`feat/kudos-scheduled-announcements`. Plan and decisions: `SCHEDULED-TODOS.md`.

1. **The database first.** In the staging Supabase **SQL Editor**, run
   `20261220000100_kudos_scheduled_announcements.sql` (after the Coach connector file). It adds
   columns, checks, a trigger and functions to the Coach drafts, a `holiday_sets` setting (Secular
   and Jewish on) and the new built-in keys; no existing draft or date changes; safe to run twice.
   The new code reads the new columns by name, so deploying it first would break Coach drafts.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys.
3. **Smoke test:** on a waiting announcement in **Coach drafts**, **Schedule for later** a few
   minutes ahead: it shows under **Scheduled** with its time, and within about 5 minutes of that
   time it's posted once in the kudos channel and shows as approved. Try **Reschedule** and
   **Cancel schedule** on another one. On **Special dates**, Christmas Day shows **Off (set turned
   off)** until you tick **Christian / other religious holidays** and save.

## Turning on the V1 launch hardening for staging (Avi)

The five things for the New Year's launch: the shop's timeout and the general slowness, a full pass
as regular staff, no restaurant gift cards, emails for whoever approves requests, and a daily price
and shipping check. One migration, `20261221000100_kudos_v1_launch_hardening.sql`. No new environment
variables and no Slack app change. Two new crons in `vercel.json`: `/api/cron/price-check` (daily) and
`/api/cron/requests-digest` (Mondays). `vercel.json` turns off automatic Vercel builds for
`feat/kudos-v1-hardening`. Plan and decisions: `V1-HARDENING-TODOS.md`.

1. **The database first.** In the staging Supabase **SQL Editor**, run
   `20261221000100_kudos_v1_launch_hardening.sql` (after the scheduled announcements file). It rewrites
   the Kudos read policies so their role checks run once per query (nobody sees more or less than
   before; this alone fixes the timeout, for the old code too), archives the food and drink gift cards,
   and adds the block list, the digest switch and the price check's columns and functions. Safe to run
   twice. The new code reads the new columns by name, so deploy after it.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys.
3. **Email** (when you want it): set `KUDOS_EMAIL_MODE=send`, `RESEND_API_KEY` and `KUDOS_EMAIL_FROM` in
   Vercel (see **Request notifications**). Until then no email goes out and Overview says so.
4. **Approvers:** give Daniel (or whoever approves) the **Rewards manager** role in **Admin → People**;
   their switches are in **Admin → Overview → Request notifications**.
5. **Smoke test:** as someone who isn't an admin, open **Rewards → Premium gifts** and **Gift cards**:
   they load right away and there's no Panera Bread. As an admin, **Admin → Rewards → Overview** shows
   Food and drink under **Blocked gift card groups**. The next morning the **Gift shelf** says when
   each gift was last checked and which need a manual check.

## Order tracking and delivery details

Premium gifts, apparel and direct gifts are bought by hand from any store, ideally with the Kudos card.
Kudos doesn't buy anything, talk to Amazon or Ramp, or follow packages: an admin or rewards manager moves
each order along, and the recipient follows it from there.

### What someone fills in

- **Delivery details:** full name, US phone, address, apartment or unit (or **No apartment, suite, or
  unit**), city, state, ZIP, home or business (with its hours), where to leave the package, and a gate
  code if there is one. Gifts ship to United States addresses; older orders from elsewhere still show and
  can be sent.
- **Checks:** both the page and the server check the format, and that the ZIP code belongs to the state
  (`src/lib/address/zip.ts` says where its table comes from). Then a **review** shows exactly what will be used.
  Points are held only by the last button, and any edit needs a new review: the server accepts only the
  details it showed that person.
- **With Google set up**, the review offers Google's version of the address (with ZIP+4 when it has one),
  and an address Google can't confirm needs "This address is right". Kudos sends Google the street, city,
  state and ZIP only, once per review, and keeps none of its answer: only the address the person
  confirms. **Without it** (no key, or Google is slow, down or over its quota) the same format checks run and the address is
  marked **Format checked only; deliverability not verified**.
- **Saved address:** the first shipped order saves it (the review says so), and later ones are filled in
  from it. A change at checkout is for that order only, unless they tick **Update my saved address with
  these details**. **My settings** (`/me/settings`) shows and changes it any time; orders already placed
  keep theirs. Only that person and full admins can read it. Rewards managers see just what's on an order.
- **Direct gifts:** an admin types the address (which never shows or changes the recipient's saved one), or
  the recipient gets a Slack DM with **Confirm shipping address**: the same fields, review and saved address.

### The Order queue

1. **Claim it to buy it.** One person at a time; anyone else sees who has it and since when. A claim never
   runs out. **Release** (the claimant, or a full admin) asks them to say nothing was bought. While it's
   claimed, the order can't be declined, cancelled or sent to another address.
2. **Buy it.** Every delivery detail has a copy button, plus **Copy full address** and **Copy delivery
   instructions**. The main buy link is there with an optional **backup link** (another store, never
   Amazon; set on the Gift shelf). **Check checkout price** compares what you're about to pay, with tax
   and shipping, with what the points are worth at 10 points = $1: the points that order cost, or for a
   direct gift the gift's points today.
3. **Mark ordered** with the store, the order number and what you paid. Paying more than the points are
   worth only asks you to say you know: nobody is charged more points. Points are spent once, here.
4. **Mark shipped** with the carrier and a tracking number (USPS, UPS and FedEx get their link by
   themselves) or a link. Amazon and other carriers need a link anyone can open; private Amazon pages, and
   links with the store's order number in them, are refused. **Correct the tracking** replaces all of it
   and sends nothing.
5. **Mark delivered** when it's there.

A request's own page and the Slack buttons can't skip any of this; the database refuses it too.

### What the recipient sees

- One Slack DM each when it's ordered, shipped and delivered, with a **status link** they can forward. If
  Slack fails, the order stays as it is, the card says so, and **Send the DM again** retries it,
  also after the order has moved on.
- **The status page** (`/track/<token>`) opens without signing in and shows only a first name, the item, the
  dates of Ordered → Shipped → Delivered and the carrier's link. It's never indexed or cached. The link ends 90 days
  after delivery. The recipient (on the request, or under **Gifts sent to you** on My redemptions) or an
  admin can **replace** it, which ends the old one at once.
- Orders from before this get a link when someone opens them; nobody is told about old steps again. A tracking link
  saved back then was never checked, so the page leaves it out, unless an admin uses **Correct the tracking** while it's on its way.

## Turning on order tracking for staging (Avi)

One migration, `20261228000100_kudos_order_tracking.sql`, and one optional environment variable. No Slack
app change and no new cron. `vercel.json` turns off automatic Vercel builds for
`feat/order-tracking-delivery`. Plan and decisions: `ORDER-TRACKING-TODOS.md`.

1. **The database first.** In the staging Supabase **SQL Editor**, run
   `20261228000100_kudos_order_tracking.sql` (after `20261221000100_kudos_v1_launch_hardening.sql`). It adds
   columns, five Kudos tables and functions; no existing row changes. Safe to run twice. From then until
   the code is deployed, the old pages can't take an order for something we ship or move one along (they
   say to reload), so do step 2 right after.
2. **Then the code:** merge this branch into the Phase 1 branch so staging redeploys.
3. **The address:** `NEXT_PUBLIC_SITE_URL` in Vercel must be staging's own address (never the `vercel.app`
   one): the status links in Slack DMs are made from it.
4. **Google (when you have the key):** in Google's developer console, in a project with billing on, turn on the **Address
   Validation API** and make an API key limited to that one API. Set
   `KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY` in Vercel and redeploy. Address Validation Pro had 5,000 free
   requests a month, then $17 per 1,000, on Dec 27, 2026 (Google's
   [pricing](https://developers.google.com/maps/billing-and-pricing/pricing)); Kudos allows each person 6 a
   minute and 40 a day. Until it's set, addresses are marked "Format checked only".
5. **Smoke test:** redeem a premium gift as yourself and check the review and **My settings**. In the
   **Order queue** claim it, mark it ordered (any made-up store and order number), then shipped with UPS and a
   number. Open the link from the Slack DM in a private window: a first name, the gift and the dates, and
   nothing else. On the **Gift shelf**, Amazon gifts say **Update price manually**.

## Turning on the store upgrade for staging (Avi)

Brand and product type filters, 18 more starter gifts and the custom amount box in Slack. Two
migrations, no Slack app or manifest change, **no new environment variables**, and `vercel.json` turns
off automatic Vercel builds for `feat/store-upgrade-catalog`.

1. **Database first.** In the staging Supabase **SQL Editor**, run these two in order, after
   `20261228000100_kudos_order_tracking.sql`. Both are safe to run twice and touch only Kudos tables.
   - `20261229000100_kudos_product_types.sql`: adds `prizes.product_type`, lets the prize form save it,
     and gives the 30 starter gifts their type (only where it's empty).
   - `20261229000200_kudos_starter_shelf_more.sql`: adds the 18 new gifts as **unpublished drafts** with
     a placeholder picture, their buying details, a backup link (never Amazon) and their first price
     check. A gift that's already there is skipped.
2. **Then the code:** merge the branch into `feat/kudos-phase1` so staging redeploys. (The code also
   runs without the migrations: there are just no types to filter by, and a type can't be saved.)
3. **Publish the new gifts** when they have photos: Admin → Rewards → Gift shelf → **Import photos**
   (super admins; matched by seed key), or add photos on a gift's page, then **Show in shop**. Look at
   the price first: 13 of the 18 prices were read on the brand's own page on Dec 28, 2026, and 5 came
   from a web search's copy of a store page, because the page couldn't be read directly (Stanley, Ninja,
   Bellroy, Theragun and Carhartt; the gift's note says so).
4. **Smoke test:** Rewards → Premium gifts → a type, then a brand: the count, the pills and the
   address follow; reload keeps them; **Clear all** brings everything back. As a super admin,
   `/kudos` → **Give Kudos**: a preset list and **Or enter any custom amount** under it; type 37 for two
   people and press Enter: "2 people × 37 points = 74 points = $7.40 in gift cards (10 points = $1)."
   As a member: the presets only, and no "$".

Pictures (from CI, as the test teammates) are in `docs/screenshots/store-upgrade/`.

## Turning on the store finish for staging (Avi)

The new Rewards home and the full catalog of 94 gifts with photos. Three migrations that only add and
update rows, no Slack app or manifest change, **no new environment variables**, and `vercel.json` turns off
automatic Vercel builds for `feat/store-finish`.

1. **The code first:** merge the branch into `feat/kudos-phase1` and wait until staging has redeployed. It
   carries the 64 photos the migrations point to. The code needs nothing from the migrations: the new home
   works on today's database. (Running the migrations first breaks nothing, but the 64 gifts would show
   broken pictures until the deploy is live.)
2. **Then the database.** In the staging Supabase **SQL Editor**, run these three in order, after
   `20261229000200_kudos_starter_shelf_more.sql`. Each is safe to run twice and touches only Kudos tables.
   - `20261230000100_kudos_catalog_drafts.sql`: the 18 drafts get their photo, a price check, the changed
     links and color, and are **published**. What an admin edited, and an archived gift, are left alone.
   - `20261230000200_kudos_catalog_expansion.sql`: adds 46 gifts, **published**, at the end of your order.
     Clothing in sizes asks for one at checkout (change the sizes under **Questions** on the gift's prize
     page; these can't be direct gifts, which don't ask). In the default order they come after everything
     already in the store, the gift cards included: drag them up on Admin → Prizes if you like.
   - `20261230000300_kudos_catalog_refresh.sql`: the first 30 gifts: 21 backup links, 4 new prices (Yankee
     Candle, AirPods Pro 3, iPad, the Switch 2 bundle), and two out of stock (Ember Mug 2 and the Switch 2
     bundle) **hidden** with a note.
3. **Bring one back** when it's in stock again: Admin → Rewards → Gift shelf → the gift → **Record a price
   check** with Stock "In stock". The daily check does the same when the store's own page says so.
4. **Smoke test:** Rewards shows brands, the pill bar and every reward; pick a brand, sort, open a new gift
   and look at its photo; the Gift shelf shows 94 gifts.

Pictures (from CI, as a test teammate; the gift box stands in for the first 30 gifts' uploaded photos) are in
`docs/screenshots/store-finish/`.

## Update the Slack app (Avi)

Typing `/kudos` in Slack should offer only `/kudos`, so the manifest now registers just that one: its
description is "Your points and prizes, or give kudos". Before, `/kudos-balance`, `/kudos-prizes` and
`/kudos-help` were commands too, and Slack picked one of them while you typed `/kudos`. **That only stops
once you save the app's manifest again**; nothing in this repo changes the live Slack app. No database
changes, scopes or environment variables are needed, and `vercel.json` turns off automatic Vercel builds
for `feat/slack-kudos-role-hub`.

1. **Code first:** merge this branch into the Phase 1 branch so staging redeploys with it. (The three old
   commands are still answered the same, so nothing breaks in between.)
2. Open [`slack/manifest.yml`](slack/manifest.yml) and replace every
   `https://YOUR-APP.vercel.app` with **your current staging address**, the one the app already
   uses (four places, all the same), and `YOUR-PROJECT-REF` with the staging Supabase project's ref
   (Sign in with Slack's redirect URL).
3. Go to <https://api.slack.com/apps>, open the **Kudos** app, click **App Manifest** in the
   sidebar, replace what's there with the edited manifest and click **Save Changes**. If Slack
   asks you to verify the request URL, click **Verify** (it turns green with the app deployed).
4. If Slack shows a banner asking you to **reinstall** the app, click **Reinstall to Workspace**
   and allow it. No new scopes are added, so it may not ask.
5. **Try it:** type `/kudos` in any channel: it's the only Kudos command offered (reload Slack if the old
   ones still show). Send it on its own: as an admin you get your points with **Give Kudos**, **Redeem
   prizes** and **My points**; with a member account, while only admins give points, your points and the
   prizes you can redeem. `/kudos balance`, `/kudos prizes` and `/kudos help` answer as before.

## Trying Phase 2 on staging (later)

Nothing from Phase 2 has been applied to the staging database or deployed. The Phase 2 branch
doesn't deploy on its own: `vercel.json` turns off automatic Vercel builds for
`feat/kudos-phase2` (`git.deploymentEnabled`), because the code needs the Phase 2 tables to
exist first. When Avi wants to try it on `kudos-staging` (Supabase `shared-internal-tools`),
**do it in this order**:

1. **Database first.** In the staging Supabase **SQL Editor**, run the three Phase 2 migrations
   in filename order: `20261110000100_points_and_prizes_schema.sql`,
   `20261110000200_points_functions.sql`, `20261110000300_prize_images_storage.sql` (this one
   creates the private `kudos-prize-images` Storage bucket and its admin-only upload policies).
   They only add Kudos tables, columns, functions and that one bucket, and the Phase 1 app keeps
   working on top of them, so this is safe to do before the code changes.
2. Optional, staging only: re-run `supabase/seed.sql` to add the example prizes, points history
   and redemptions (it skips rows that already exist).
3. **Then the code:** merge Phase 2 into the Phase 1 branch so staging redeploys with it.
4. Open the staging site. With `KUDOS_OPEN_ACCESS=1` you're Avi (an admin): check
   **Admin → Settings → Points & prizes**, then try **Prizes**, a checkout, and
   **Admin → Redemptions**. In Slack, try `/kudos @someone +10 thanks` and `/kudos balance`.
5. To switch points off again, untick **Points and the prize shop are on** in Settings:
   kudos go back to exactly the Phase 1 behavior.

No new environment variables are needed for this. Leave the fulfillment provider variables
empty until you turn on Tremendous (see
[Turning Tremendous on for staging](#turning-tremendous-on-for-staging-avi)).

## Moving to production (later, only with Avi's OK)

Same steps as staging, with **new** projects: a separate Supabase project (run the migrations
but **not** `seed.sql`), a separate Vercel project or environment, and the Slack app installed
to the real workspace (create a second app from the same manifest with the production URLs).
Don't set `KUDOS_OPEN_ACCESS` on production: everyone must sign in with Slack. Set
`KUDOS_SLACK_TEAM_ID` to the real workspace's id, turn on Sign in with Slack on the production
Supabase project with the production Slack app's Client ID and Secret (redirect URL
`https://<production-project-ref>.supabase.co/auth/v1/callback`, Supabase redirect URL
`<production site>/auth/callback`). Set
`KUDOS_ENVIRONMENT=production` and list the production domain in `KUDOS_PRODUCTION_HOSTS` (on
staging too), so open access is refused there even if the flag is set by mistake. Set
`NEXT_PUBLIC_SITE_URL` and a `KUDOS_GIFT_CODE_KEY` of its own.

---

## For developers

```bash
npm install
cp .env.example .env.local   # fill in values, or use demo mode below
npm run dev                  # http://localhost:3000
npm run build && npm run lint && npm run typecheck && npm test
npm run check:personal-emails   # no owner's personal address in any tracked file (CI runs it too)
```

- **Demo mode** (no Supabase or Slack needed): set `KUDOS_DEMO_MODE=1` in `.env.local` and run
  `npm run dev`. It serves the fake seed from memory, signs you in as `KUDOS_DEMO_USER_EMAIL`
  (default `maya.cohen@example.com`, a member; `owner-1@example.com` is the demo's owner, with
  super admin permissions) and uses a fake Slack. It only works under `next dev` and
  never on Vercel or in production builds. (Open access, above, is the staging option: it
  works on Vercel and uses the real Supabase data.)
- **Local Supabase** (needs Docker): `npx supabase start` then `npx supabase db reset` applies
  the migrations and the seed. Sign in with Slack locally needs a Slack app whose redirect URLs
  include `http://127.0.0.1:54321/auth/v1/callback`, with its Client ID and Secret in
  `SUPABASE_AUTH_EXTERNAL_SLACK_OIDC_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_SLACK_OIDC_SECRET`. See
  [`supabase/README.md`](supabase/README.md).
- **Concurrency tests** (`test/db-pg`) need a real, multi-connection Postgres: set
  `KUDOS_TEST_DATABASE_URL` to a throwaway server (e.g.
  `postgres://postgres:postgres@localhost:5432/postgres`); each run makes its own database,
  applies every migration and drops it. Without it they're skipped. CI runs them against a
  `postgres:16` service.
- **The built app's 404s:** after `npm run build`, `npm run test:built` starts `next start` (with a
  clean environment, nothing outside is called) and checks that unknown URLs answer 404 with exactly
  one tab title, "Kudos – Page not found". It also starts it with Supabase settings that point
  nowhere and checks that a signed-out visit goes to **Sign in with Slack** and back
  (`test/built-app-signin.test.ts`). `npm test` skips both; CI runs them after its build.
- **Browser tests (Playwright):** `npm run e2e` runs the main flows in Chromium (give kudos, redeem
  with a double click, a resent form and two tabs, the admin overview counts, approve and mark
  redeemed, the rewards manager's limits, sign-in) and compares screenshots of the rewards store and
  the admin overview, against `next start` on a throwaway local Supabase (`npx supabase start`,
  needs Docker) in **test mode**: seeded `e2e-…@example.com` teammates sign in through
  `POST /api/test-auth/sign-in` with a per-run secret, and Slack calls go to a local fake. Test
  mode needs `KUDOS_TEST_AUTH=1`, `KUDOS_TEST_AUTH_SECRET`, `KUDOS_ENVIRONMENT=test`, no Vercel and
  local URLs only; it can never run on Vercel, staging or production. CI's `e2e` job runs it on every
  PR; both `checks` and `e2e` must be green before a merge ([`docs/ci-required-checks.md`](docs/ci-required-checks.md)).
  How to run, read a failure, update a screenshot and click through as a test user:
  [`.cursor/skills/verify-kudos/SKILL.md`](.cursor/skills/verify-kudos/SKILL.md).
- **Starter shelf:** `npm run seed:premium` renders `src/lib/seed/starter-shelf.json` (94 gifts, as they
  are after every migration) as five seed migrations; the first two are already applied and must come out
  unchanged (what changed since is each gift's `seeded`; a test checks all five). The photos of the 64 gifts
  added since Dec 28 are in `public/prize-photos/<key>/01.jpg`; the first 30 have uploaded ones, never
  in the repo.
- **Seed:** `npm run seed:generate` regenerates `supabase/seed.sql` from
  `src/lib/seed/fake-data.ts` (a test fails if they drift).
- **Tests** cover the recap and Kudos MVP, week and timezone edges, celebrations (including
  Feb 29), CSV import, the `/kudos` parser and flow (with a fake Slack client), Slack signature
  checks, the admin allowlist, and row level security (the real migrations run in an
  in-memory Postgres). Phase 2 adds the points math (allowance resets, no rollover, no
  overspend, holds and returns, no double spend), the Postgres points functions and RLS on
  every new table, giving points, `/kudos balance` / `/kudos prizes`, redemption DMs, the shop and
  admin pages, CSV exports, the recap's top earners, and that the provider stubs are never
  called while their flags are off. The Tremendous adapter is tested against an in-memory fake
  of its API (`test/fake-tremendous.ts`, no network): one order per redemption on retries,
  timeouts and 409s, orders waiting for approval, error messages, the link DM, and that nothing
  is sent while the flag is off. Round 3 adds the home page lists, the analytics ranges (month
  spans, old `?weeks=` links, CSV names) and chart labels that never overlap, the gift card
  catalog (field mapping, filtering, the hour-long cache and refresh, amounts checks, no HTTP
  while off) and **Mark redeemed** (one spend, repeats and two clicks at once, in Postgres too).
  Kudos types add the prefill rule, the form's Kudos type dropdown and Another wording
  (`views.update` with the view hash, a new message block, people and points kept, giving off),
  the GIF section (curated pages, Shuffle, the choice read from the form's metadata, the host
  allowlist, every fallback, a GIF service only when it's on and keyed, with fetch always mocked),
  the points field, a super admin's custom amount box and the options route (only super admins see
  dollars), the admin editor
  and its checks, and the migration (PGlite and Postgres).

### How it fits together

| Piece | Where |
| --- | --- |
| Slack endpoints (signature-checked) | `src/app/api/slack/{commands,interactions,events}` |
| Scheduled jobs (cron-secret-checked) | `src/app/api/cron/{weekly-recap,celebrations,tremendous-catalog,price-check,surveys,challenges,qr-recognition,kudos-reminder,request-reminders,requests-digest,coach-scheduled}` |
| Surveys | `src/lib/surveys` (rules, schedule, delivery, results), `src/lib/slack/surveys.ts` (the modal), `src/app/admin/surveys`, `src/app/feedback/surveys` |
| Spot awards and challenges | `src/lib/awards` (budgets, giving), `src/lib/challenges` (rules, claims, evidence files, the daily run), `src/lib/groups`, `src/lib/slack/{awards,challenges}.ts` (the modals and buttons), `src/app/admin/recognition/{awards,challenges,claims}`, `src/app/admin/people/groups`, `src/app/awards/give`, `src/app/challenges` |
| Kudos Coach connector | `src/app/api/mcp` (the MCP server), `src/lib/coach` (tokens, limits, the protocol, the tools, drafts and approvals; `schedule.ts` and `scheduled.ts` for scheduled announcements), `src/lib/dates` (special dates and holiday sets, the Hebrew calendar), `src/app/admin/{settings/coach,coach-drafts,special-dates}`, `src/app/api/cron/coach-scheduled` |
| QR code recognition | `src/lib/qr` (text safety, form token, limits, scope, brand, the QR image, moderation, the daily run), `src/lib/slack/{qr,qr-messages}.ts` (moderator buttons, cards), `src/app/q/[token]` (the public page and form), `src/app/api/qr/[token]/people` (the picker), `src/app/admin/recognition/{qr-codes,qr-inbox}`, `src/app/admin/settings/branding` |
| Celebrations and the weekly reminder | `src/lib/celebrations` (matching, opt-outs, upcoming, points, the daily run, a teammate's own settings), `src/lib/reminders` (the weekday and week, the post, the run), `src/lib/slack/home.ts` (the home tab's switches), `src/app/me/celebrations`, `src/app/admin/recognition/celebrations` |
| Analytics segments and the report | `src/lib/analytics/segments.ts`, `src/lib/analytics/report` (parameters, datasets, CSV / zip / Excel), `src/app/admin/export/report`, `src/components/admin/{Segments,Report}.tsx` |
| Web pages | `src/app/page.tsx` (home; list lengths in `src/lib/home/feed.ts`), `src/app/admin/*` |
| Business logic (pure, tested) | `src/lib/{kudos,recap,celebrations,analytics,points}` (analytics ranges in `analytics/ranges.ts`, chart labels in `analytics/axis.ts`) |
| Prize shop and redemptions | `src/app/{prizes,redemptions,leaderboard}`, `src/app/admin/{prizes,redemptions,points}` |
| Fulfillment providers | `src/lib/fulfillment` (manual, Tremendous in `tremendous/` with the gift card catalog in `catalog.ts`, Printful stub) |
| Data access | `src/lib/data` (Supabase, or in-memory for tests and demo) |
| Database | `supabase/migrations` (Phase 2: `20261110…`, Tremendous: `20261111000100…`, giving controls: `20261111000200…`, admin polish: `20261112…`, round 3: `20261115000100…`, review fixes: `20261116…`, message templates: `20261117000100…`, super admins: `20261117000200…`, roles and giving mode: `20261117000300…`, not applied yet), `supabase/seed.sql` |
| Slack app | `slack/manifest.yml` |
