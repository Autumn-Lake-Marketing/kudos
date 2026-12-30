# Avi’s Kudos walkthrough · 22 December 2026

Base `feat/kudos-phase1` at `a243940`. Stop before merge. No staging or production release or live database changes.

1. [x] Review the recording from the opening dialog through the last audio sample.
2. [x] Publish this checklist in a draft PR before implementation.
3. [x] Implement the in-scope items with regression coverage, update docs and run checks.
4. [x] Attach test-user browser proof. Track head-specific CI and independent reviews in [PR #36](https://github.com/Autumn-Lake-Marketing/kudos/pull/36).

## Verification log

- Draft [PR #36](https://github.com/Autumn-Lake-Marketing/kudos/pull/36) opened with the full checklist at `957c754` before implementation. No new environment variables or migrations.
- The first implementation run passed the new member browser tests. The only difference was the intentional Rewards redesign. Reviewed the Linux Chromium actual, expected and diff, then updated only the Rewards baseline.
- The local build, typecheck, lint and personal-email guard passed. The first verification included 3,308 passing Vitest tests and 65 skipped, plus 11 built-app checks. No local Docker daemon was available. CI runs the browser suite on a throwaway Supabase with the local fake Slack API. The PR records head-specific checks, attachments and independent reviews.
- All four new Playwright tests passed in [run 50998229265](https://github.com/Autumn-Lake-Marketing/kudos/actions/runs/50998229265). The Overview baselines exposed shared table styling. Scoped the new layout to Requests and retained both Overview baselines. The proof below was refreshed after the review fixes.
- The README regression test caught a missing point conversion example. Restored the example and clarified the header shows points only.
- GitHub’s Vercel integration generated branch previews on early pushes. Added this branch to the preview exclusions in `vercel.json`. No staging or production release.
- [Playwright](e2e/specs/avi-feedback.spec.ts) checks the interactions below on isolated test accounts. [Store timing tests](test/store-speed.test.ts) hold independent requests open to verify parallelism. [Request tests](test/admin-redemptions.test.ts) cover approval provenance, and [premium fulfillment](test/round1/premium-flow.test.ts) covers order isolation, tracking and invalid IDs.

## Review notes

- `5969ebf` passed both [CI jobs](https://github.com/Autumn-Lake-Marketing/kudos/actions/runs/50999343959), including all four new Playwright flows. The member’s API read of 206 rewards took 69 ms on that runner. This excludes page rendering and image downloads.
- Codex approved at 9/10 with no blockers. Clarified that Kudos orders through Tremendous and sends the gift card link by Slack DM. Added a regression test and required successful image loads with positive intrinsic widths in the browser tests.
- Grok approved at 8/10 with no blockers and identified a gap in the static image fixture. Added a separate browser flow for a private Storage upload, member reuse, failed URL recovery and cleanup. Shared the premium action labels with Overview and clarified the paths to a request from Approvals and Orders.
- Kept lower-page rows and non-premium category pictures lazy. Prioritizing all the images would make the four Premium gifts previews compete with the rest of the catalogue for bandwidth. The current head results and review verdicts are tracked in the PR.
- `8d111c0` passed both [CI jobs](https://github.com/Autumn-Lake-Marketing/kudos/actions/runs/51001955482), including the new private Storage exercise. The suite had 77 passes, 12 skips and zero flaky results.
- Fable approved the initial implementation at 7.5/10 with no blockers. Started sidebar badge queries alongside page reads, limited the request count to its three state fields, and added admin and member browser timings. Restricted approval provenance to fulfillment views. Replaced the row overlay with click handling and a keyboard link named for both product and person. Kept the loading announcement outside the link, remembered images loaded before hydration, and made the URL authoritative for gallery history.
- Two local runs stopped with worker errors on the shared machine. After resuming with two workers, 3,311 tests passed with 65 skipped. No test assertion failed during the worker interruptions. After adding a Requests query regression, the two-worker run timed out in two database setup hooks. Both passed with one worker, which timed out in the admin page access sweep after 3,311 passes. The sweep had passed with two workers. CI supplies the full result on the new head.
- The Requests working tabs now fetch only open requests with the related name, prize type and selected denomination. A separate count supplies the number of closed requests. This avoids fetching a directory, a catalogue of pictures and variants, or closed request details. The signed-in admin or rewards manager reads these rows under existing fulfillment permissions and RLS.
- The approval label checks the exact recorded system actor. A human account whose address starts with the same characters must still read “Approved”. The earlier product reference remains in the transcript to preserve Avi’s words. Only original Kudos content appears in the UI.

## Round 6 follow-up

- Codex, Fable and Grok each approved `3fc5348` at 8.5/10 with no blockers. Both [CI jobs](https://github.com/Autumn-Lake-Marketing/kudos/actions/runs/51016310563) passed. The browser suite had 79 passes, 12 skips and zero flaky tests.
- Extended parallel sidebar reads to the six remaining member pages. Keep badge queries behind the role check. Requests omits addresses, checkout keys, admin notes and tracking in the list query. Done and individual status views fetch just the relevant rows and state-only counts for other tabs. All retains the complete history.
- The Overview inbox opens the same selected order as Requests. Mobile tests now check actual delivery to the fake Slack API and removal from Needs action. The manager can open the selected premium request through either list. Form results, manual notes and selected text remain independent of row navigation.
- Use exact system attribution in the stale-click and Slack messages. Keep the progress cursor immediate, delay the bar and announcement by 150 ms and keep concurrent announcements active. The Rewards hero has a light keyboard focus ring. The gallery follows the URL in tests as well as the browser.
- Recheck signed photo expiry when a mounted card receives another signature. Use the server URL during hydration and only inspect a preloaded image on first attachment. Verify URL fallback after a test-only HTTP 403. Staging performance is still unmeasured.
- Local typecheck, lint, build, 11 built-app checks and the personal-email guard passed. Two tests timed out on the shared host with two workers. The full one-worker run passed with 3,318 tests and 65 skips. Browser verification runs in CI on isolated Supabase and fake Slack.
- Round 7 is the final independent review. The PR records the verified head, proof, decisions, scores and any outstanding issues.

## Round 7 and the order privacy fix

- [Both jobs](https://github.com/Autumn-Lake-Marketing/kudos/actions/runs/51029154827) passed on `84de3f0`. All seven walkthrough tests passed again. The member Celebrations sample was 129 ms on that run. The earlier 845 ms observation below was an outlier on CI. Neither run measures staging.
- The final reviews on `84de3f0` were Codex 7.5/10 with one blocker, Fable 8.5/10 approved and Grok 9/10 approved. The PR records remaining findings and head verification. No further review round.
- Codex found that React could reuse a paid amount as a tracking number when an already-ordered shirt switched forms without changing stage. Keep the form’s result and give each input group a distinct key. This also keeps a second buyer’s “Already ordered” notice visible when tracking appears.
- [Component tests](test/order-form.test.ts) check the submitted fields on both paths. [Playwright](e2e/specs/avi-feedback.spec.ts) checks a link-only shipment in the database, the recipient’s page and fake Slack, plus a stale order in a second tab. The report includes `admin-link-only.png` and `member-link-only.png`. No live shipments or messages.

## Browser verification on `4ab9332`

[Checks](https://github.com/Autumn-Lake-Marketing/kudos/actions/runs/51027556461/job/157542979285) and [e2e](https://github.com/Autumn-Lake-Marketing/kudos/actions/runs/51027556461/job/157542978575) passed. The [Playwright report](https://github.com/Autumn-Lake-Marketing/kudos/actions/runs/51027556461/artifacts/17534690519) shows all seven walkthrough tests passing, 79 passes across the suite, 12 skips, zero failures and zero flaky results. The 15 screenshots and five recordings in the checklist come from this run with seeded accounts. The manager’s mobile flow checks delivery to fake Slack and the removal of that request. The order flow also checks a manager opening the selected gift directly from Overview.

Each sample covers a click through visible content and two animation frames in Chromium on the isolated CI runner. Store samples include decoding the priority photos. These are single observations on local infrastructure with seeded rewards and placeholder art. No staging latency or before-and-after improvement was measured.

| Destination | Admin (ms) | Member (ms) |
| --- | ---: | ---: |
| Rewards | 273 | 294 |
| Premium gifts | 294 | 308 |
| Product | 222 | 243 |
| Back to grid | 175 | 262 |
| Home | 176 | 224 |
| Feedback | 143 | 229 |
| Challenges | 139 | 127 |
| Celebrations | 145 | 845 |
| Requests | 145 | No access |

## Acceptance checklist

1. [x] **PASS in tests · staging latency unmeasured** **0:02–0:17, 1:33–1:42** “There is definitely a delay” and “each page to load.” Premium gifts → Home → Rewards, then Feedback → Challenges → Celebrations → Requests. Show a progress cursor immediately and announce waits after 150 ms. Reduce repeated waits without speculative list reads. **Visual** at 0:12–0:15, Home’s Show more under Kudos you gave also needs a clear response. [member pending](docs/screenshots/avi-feedback/member-pending.png) · [member expanded](docs/screenshots/avi-feedback/member-expanded.png) · [navigation video](docs/screenshots/avi-feedback/navigation.webm)
2. [x] **PASS** **0:19–0:33** “Even see there in the preview.” On `/rewards`, prioritize the Premium gifts tile. **Visual** at 0:19, one quadrant has a picture and three are blank. Reserve the layout and avoid staggered empty previews. [member rewards](docs/screenshots/avi-feedback/member-rewards.png)
3. [x] **PASS in tests · staging latency unmeasured** **0:33–0:44** “Took like four seconds to load” and “all the gift images also take some time.” Speed up opening `/rewards/premium-gifts` and loading its grid. **Visual** at 0:36–0:43, blank first row, then missing pictures farther down. Prioritize visible items without fetching every product page. [member grid](docs/screenshots/avi-feedback/member-grid.png) · [member mobile](docs/screenshots/avi-feedback/member-mobile.png)
4. [x] **PASS** **0:45–1:18** “The site itself to feel more premium” and “feel like a real store.” Give staff and admins a polished, original Rewards home, filters, product grid and detail view. **Visual** at 0:59–1:16, Avi compares a product pair and a rewards page, scrolls a grid, then the reference stops loading. Use only the design goal. [member rewards](docs/screenshots/avi-feedback/member-rewards.png) · [member grid](docs/screenshots/avi-feedback/member-grid.png) · [member product](docs/screenshots/avi-feedback/member-product.png)
5. [x] **PASS in tests · staging latency unmeasured** **1:19–1:32** “Even when I click into it” and “the delays are just way too much.” Speed up `/rewards/[id]` and returning via the Premium gifts breadcrumb. **Visual** at 1:21–1:30, the bag gallery and four thumbnails start empty, then the grid goes blank again on return. Reuse loaded photos. [member product](docs/screenshots/avi-feedback/member-product.png) · [gallery video](docs/screenshots/avi-feedback/gallery.webm) · [private photo](docs/screenshots/avi-feedback/member-private-cover.png) · [reuse and recovery](docs/screenshots/avi-feedback/private-cover.webm)
6. [x] **PASS** **1:42–1:51** “It looks kind of funny. It’s hard to know what to do.” Organize `/admin/redemptions` around the person, reward, status and a clear next action. Make Requests recognizable from the sidebar. [admin requests](docs/screenshots/avi-feedback/admin-requests.png) · [manager requests](docs/screenshots/avi-feedback/manager-requests.png)
7. [x] **PASS** **1:51–2:25** “Right when they get viewed” and “when auto-approve is on it should just say that. Auto-approved.” Show current approval mode and actual automatic approvals distinctly. Viewing a list or detail must never approve anything. **Visual** at 2:15–2:19, `/admin/settings` has automatic approval with admin notifications selected. Preserve the setting. [admin requests](docs/screenshots/avi-feedback/admin-requests.png) · [admin detail](docs/screenshots/avi-feedback/admin-detail.png) · [request video](docs/screenshots/avi-feedback/request.webm)
8. [x] **PASS** **2:28–2:39** “You could just send a link … that’s a lot easier.” Preserve inline gift-card actions and make ordering equally discoverable from Requests. **Visual** at 2:30–2:36, two separate sends show progress then disappear from Needs action. Actions must not trigger row navigation. [manager requests](docs/screenshots/avi-feedback/manager-requests.png) · [admin requests](docs/screenshots/avi-feedback/admin-requests.png) · [after sending](docs/screenshots/avi-feedback/manager-sent.png) · [inline video](docs/screenshots/avi-feedback/inline.webm)
9. [x] **PASS** **2:38–3:00** “Click on the whole bar” and “the Details doesn’t make any sense.” Open a request from anywhere on the row outside controls, with keyboard access. Remove the redundant Details link. **Visual** at 2:45 and 2:53, the bottle name works but clicking the gap by Points does nothing. [admin requests](docs/screenshots/avi-feedback/admin-requests.png) · [request video](docs/screenshots/avi-feedback/request.webm)
10. [x] **PASS** **3:00–3:04** “This design here also I don’t really like. Make it look nicer.” Improve `/admin/redemptions/[id]` with a readable timeline, summary, next action and history. **Visual** at 3:01–3:03, Avi zooms in on the Approved marker and cramped decline controls. [admin detail](docs/screenshots/avi-feedback/admin-detail.png)
11. [x] **PASS** **3:05–3:14** “It looks like a weird text link. I want it to look like a button.” Make ordering the clear primary button, separate from declining and returning points. [admin detail](docs/screenshots/avi-feedback/admin-detail.png) · [admin order](docs/screenshots/avi-feedback/admin-order.png)
12. [x] **PASS** **3:14–3:28** “I was just on the single one … now it goes to all the order queues.” Keep the specific request selected in `/admin/rewards/orders` with an explicit way back to all orders. **Visual** at 3:18–3:25, he highlights the bottle name and repeats the jump to a list also containing a tracker. [admin order](docs/screenshots/avi-feedback/admin-order.png) · [manager order](docs/screenshots/avi-feedback/manager-order.png) · [request video](docs/screenshots/avi-feedback/request.webm)
13. [x] **PASS** **3:28–3:38** “Put the order number in here. I guess that’s just for ourselves.” Clarify who sees the internal order reference and how to record it. **Visual** at 3:30–3:37, he hovers Buy at Amazon and the required Order number field. Keep the separate cost field and required validation. [admin order](docs/screenshots/avi-feedback/admin-order.png) · [admin tracking](docs/screenshots/avi-feedback/admin-tracking.png) · [member tracking](docs/screenshots/avi-feedback/member-tracking.png)
14. [x] **PASS** **3:38–3:44** “Is there a way to add Amazon tracking?” Make manual shipment tracking for Amazon orders apparent and usable through the existing shipping flow. Distinguish it from the order reference. [admin tracking](docs/screenshots/avi-feedback/admin-tracking.png) · [member tracking](docs/screenshots/avi-feedback/member-tracking.png) · [request video](docs/screenshots/avi-feedback/request.webm)
15. **Held for after launch** **3:45–4:06** “Did we get the GIFs yet?” and “Could we add a GIF library to here?” **Visual** at 3:47–4:05, Admin → Kudos types → Compassion → Curated GIFs shows upload, URL and alt text. Avi returns to Messages at the end. Avi decided on 21 December to hold regular kudos GIFs for after launch. The existing curated controls and message editor are unchanged.

## Decisions

- Treat the walkthrough’s wait times as observations. The tests prove the timing of feedback, requests and image priority on a seeded catalogue. Staging network and photo download times were not measured.
- Keep the existing admin page title and legacy links. Label the list as reward requests and retain the familiar Approvals, CSV and inline controls.
- Keep navigation reads authenticated and request-scoped. Preserve the launch guard against list and sidebar prefetches. Treat “instant” as immediate feedback and removing redundant work, without promising a fixed staging latency.
- Match the quality goal with original Kudos styling. The reference is not a request to copy its assets, wording, features or brands.
- The approval label is for admins and rewards managers. Staff and digest wording stay unchanged. Use recorded approval provenance for individual requests, never infer it from today’s settings.
- Open the selected order from Overview, Requests or the request page with a path back to the queue. Keep the existing manual purchase, cost and shipping steps. No retailer login, scraping or automatic tracking sync.
- Regular kudos GIFs are held for after launch by Avi’s 21 December decision. The final scroll over preset messages contains no request to edit them.

## Scraper mentions (Avi handling separately)

None. The Amazon references concern approval, ordering and tracking. The price and shipping check and price review flow are outside this work.

## Intake

The source was read in place. Native video review covered 0:00–4:05.835 with 63 frames and continuous audio through 4:05.792. FFmpeg extracted 16 kHz mono audio, 246 one-second frames at 1728 px wide and eight scene changes above 0.2. I checked 216 additional frames at 4 fps around clicks and 12 native-resolution frames for fine text and the end. All extracts stayed outside Git. The first Whisper pass lost part of the approval discussion. I reconciled small.en and medium.en against the audio, including that passage. Times below are approximate. Brackets mark non-speech.

## Transcript

| Time | Speech |
| --- | --- |
| 0:00–0:02 | [Opening dialog closes. No speech.] |
| 0:02–0:06 | So now on the Kudos site, um… |
| 0:06–0:12 | Still after I click, there is definitely a delay when I, uh… |
| 0:12–0:17 | When I click on, after I click on things. Even there you saw there was a few second delay. I want it to be even faster. |
| 0:17–0:19 | [Breath, clears throat.] |
| 0:19–0:24 | Also, the premium gifts images take time to load, I noticed, after… |
| 0:24–0:29 | You could even see there in the preview, just of the premium gifts. It… |
| 0:29–0:33 | [Clears throat.] It was, uh, not so fast. |
| 0:33–0:38 | Now if I click on premium gifts, again it takes one, two, three. It took like four seconds to load, |
| 0:38–0:44 | and all the gift images also take some time to load. I want that to be more instant. |
| 0:44–0:50 | Um, and I also want the, the site itself to feel more premium. Obviously I’m on the admin side of it, |
| 0:50–0:55 | um, but this is also what the users will see, and it, it kind of feels |
| 0:55–1:02 | like a AI vibe-coded website. I want it to feel a lot more premium. If you look at Matter and their rewards page, um, |
| 1:02–1:09 | it definitely feels, uh, more premium. Um… [Clicks.] |
| 1:09–1:15 | I don’t know if I’m able to view their page anymore, but that’s the idea. I, I would like it to… |
| 1:15–1:19 | to feel like a real store. Um… |
| 1:19–1:25 | Even when I click into it, again it takes three, four, five seconds to load. The images take time to load. |
| 1:25–1:29 | Uh, something I want to be a lot faster. Definitely have to work on that. |
| 1:29–1:35 | [Clears throat.] Wow, the delays are just way too much. Um… |
| 1:35–1:42 | If I go here, again, it takes time for each page to load. Um, definitely something we have to fix. |
| 1:42–1:48 | Another thing I noticed is this whole redemption page, or Requests, I mean, um, for like an admin. |
| 1:48–1:54 | Uh, it, it looks kind of funny. It’s hard to know what to do. Also, like, for these orders on Amazon, |
| 1:54–1:59 | uh, for some reason, right when they get viewed, |
| 1:59–2:05 | not even, like, clicked into, they autom’ly go, they automatically go to Approved, um, which… |
| 2:05–2:10 | I don’t know why that automatically happens, in ca— unless it’s in the settings. |
| 2:10–2:15 | I remember there was a setting to auto-approve things. I just don’t remember if that’s how we set it up. |
| 2:15–2:21 | Um, there you go. So it is auto-approving. Um… |
| 2:21–2:25 | Maybe when auto-approve is on it should just say that. Auto-approved. |
| 2:25–2:31 | Um… [Clears throat.] And then, but like here for example you could just send a link, |
| 2:31–2:36 | and, uh, you know, that’s a lot easier. |
| 2:36–2:43 | But for this it’s like, it, you have to click into the Details button, which seems like it’s so off to the side, and |
| 2:43–2:49 | like you wouldn’t know how to do it otherwise. Um, I guess you could, I even now realize you could click on that, |
| 2:49–2:55 | but I, it, I don’t want you to have to, like, click on a specific button. It should just, you could like click on the whole bar. |
| 2:55–3:00 | And also the Details doesn’t make any sense because I could just click on the bar. |
| 3:00–3:05 | Um, this design here also I don’t really like. Make it look nicer. |
| 3:05–3:12 | Um, and then also here, this, this is how I go to order it, but it looks like a weird text link. I want it to look like a button. |
| 3:12–3:18 | Um, and I click here, and now it goes to all the orders. Meaning if you saw here, |
| 3:18–3:23 | I was just on the single one, this guy’s request for the Owala bottle, |
| 3:23–3:28 | then I go to here and now it goes to all the order queues. Um… |
| 3:28–3:34 | And… yeah. [Clears throat.] |
| 3:34–3:38 | I realize you could put the order number in here. I guess that’s just for ourselves. |
| 3:38–3:45 | And is there a way to add Amazon tracking, or is that not really possible? Just curious if that’s a possibility. |
| 3:45–3:50 | Um, so yeah, overall would like to just add all those things, and I don’t know what we… |
| 3:50–3:55 | Oh, did we get the GIFs yet, or we have to ch— we have to upload a GIF? |
| 3:55–4:01 | Could we add a GIF library to here, or, um… [Clicks.] |
| 4:01–4:04 | Or that was something that we weren’t able to do? |
| 4:04–4:05.835 | [No further speech. Compassion editor remains on screen through the end.] |
