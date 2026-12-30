# Order tracking, delivery details and the order queue

Branch `feat/order-tracking-delivery` into `feat/kudos-phase1` only (never `main`). Based on `279fc5e`.
Avi approved this on Dec 27, 2026, 4:40 PM Israel time. Physical gifts (premium gifts, apparel, direct
gifts) are still bought by hand from any retailer; gift cards stay on Tremendous. No automated
purchasing, no Ramp or Amazon integration, no automatic carrier tracking.

## Decisions

- **Delivery details** are columns on `redemptions` and `direct_gifts` (each order keeps its own
  snapshot; the row's existing policies already limit who reads them). Old rows keep nulls.
- **Saved address**: `kudos_saved_addresses`, one row per person. Read: that person or a full admin.
  Written only by service-role functions, the first one in the same transaction as the redemption.
- **Confirmation**: the review step writes `kudos_address_checks` (who, and a salted hash of exactly
  what was reviewed, never the address or Google's answer). The final submit must match it.
- **Claims**: `kudos_order_claims`, one open claim per order, under a lock on the order's row.
- **Status links**: `kudos_status_links` (32 random bytes, looked up by SHA-256), server only. Ends
  90 days after delivery.
- **DMs**: `kudos_order_dms`, one row per order and stage, claimed with a lease before sending.
- **Address check**: Google Address Validation when `KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY` is set;
  otherwise (or on a timeout, an error or the rate limit) the strict format and state / ZIP checks.

## Steps

1. [x] Read the rules and the listed files; write this checklist
2. [x] Migration + database tests
3. [x] Domain types and both stores
4. [x] Address validation, Google adapter, fallback; review step on checkout and both direct-gift entries
5. [x] Saved addresses: first save, prefill, optional update, `/me/settings`
6. [x] Order queue: delivery details and copy buttons
7. [x] Claims, purchase record, backup links, price warnings; close the paths around them
8. [x] Carrier links, public status page, link replacement, one DM per stage
9. [x] No Amazon price fetches; manual price note
10. [x] Unit, database, concurrency and Playwright tests
11. [x] Checks, browser click-through, `CLAUDE.md`, verify-kudos skill, README
12. [x] PR into `feat/kudos-phase1` with results, screenshots, staging steps
13. [x] CI green (`checks` and `e2e`)
14. [x] Review stack, fixes, merge only if every gate passes
15. [x] Staging proof, or say it is pending (pending: not deployed there yet)

## Acceptance checklist

Results from CI's browser run on Dec 27, 2026 (real roles and row level security on a throwaway database; Slack and
Google are local fakes). Pictures: `docs/screenshots/order-tracking/`.

### Delivery details
| # | Expected | Result |
|---|---|---|
| D1 | Checkout asks for full name, phone, line 1, line 2, city, state, ZIP and delivery instructions; country is United States; the saved address prefills later | **Pass**: `delivery-details.spec.ts` D1 |
| D2 | Missing or bad fields are refused by the browser and the server, naming the field, keeping what was typed, holding no points | **Pass**: `delivery-details.spec.ts` D2; `test/address.test.ts`; `test/db/order-tracking.test.ts` |
| D3 | Line 2 or "No apartment, suite, or unit"; address type (business hours for a business) and where to leave it required; gate code optional | **Pass**: `delivery-details.spec.ts` D3; `test/address.test.ts` |
| D4 | A review step before anything is saved; Google's suggestion and ZIP+4 when available; only the final confirmation creates the request; an edit needs a new check | **Pass**: `delivery-details.spec.ts` D4 (3 tests); `test/address.test.ts` |
| D5 | No key, timeout, error or quota: the same strict checks, labelled "Format checked only; deliverability not verified"; a 5-digit ZIP stays valid | **Pass**: `delivery-details.spec.ts` D5 (quota, slow); `test/address.test.ts` (no key: no call) |
| D6 | Direct gifts (admin entry, Slack confirmation) use the same fields, checks and review | **Pass**: `order-tracking.spec.ts` D6; `direct-gifts-flow.test.ts` |
| D7 | The queue shows every detail with copy buttons, "Copy full address" and "Copy delivery instructions"; "Copied"; still selectable; flags unverified addresses | **Pass**: `order-tracking.spec.ts` D7 |
| D8 | Older orders still show and can be fulfilled; missing details say "Not provided" | **Pass**: `order-tracking.spec.ts` D8; `test/db/order-tracking.test.ts` (older database) |

### Saved addresses
| # | Expected | Result |
|---|---|---|
| A1 | The first physical redemption saves the details in the same transaction; the form says so; a failed or abandoned checkout saves nothing | **Pass**: `delivery-details.spec.ts` A1; `test/db/order-tracking.test.ts`; `test/db-pg/order-tracking.test.ts` |
| A2 | Later redemptions are prefilled and editable | **Pass**: `delivery-details.spec.ts` A2 |
| A3 | "Update my saved address" ticked: this order and the saved address change | **Pass**: `delivery-details.spec.ts` A3; `test/db/order-tracking.test.ts` |
| A4 | Not ticked (the default): only this order | **Pass**: `delivery-details.spec.ts` A4; `test/db/order-tracking.test.ts` |
| A5 | `/me/settings`: view, add, edit, with the same checks and review; the next redemption uses it | **Pass**: `delivery-details.spec.ts` A5 |
| A6 | Existing orders keep their details after an edit | **Pass**: `delivery-details.spec.ts` A6; `test/db/order-tracking.test.ts` |
| A7 | No saved address but older orders: the last one prefills, the new fields are required, saved once confirmed | **Pass**: `delivery-details.spec.ts` A7 |
| A8 | Direct gift: the recipient sees their own saved address with the same save / update; an admin's entry never touches it | **Pass**: `order-tracking.spec.ts` A8; `direct-gifts-flow.test.ts` |
| A9 | Only the person and full admins read the record; rewards managers see only what's on the order; only the person changes it | **Pass**: `delivery-details.spec.ts` A9; `test/db/order-tracking.test.ts` (row level security) |

### Tracking
| # | Expected | Result |
|---|---|---|
| T1 | Recording the purchase makes it Ordered; one DM with the status link | **Pass**: `order-tracking.spec.ts` T1; `test/order-dm.test.ts` |
| T2 | Shipped needs a carrier and a number or a link; USPS / UPS / FedEx numbers make a link; Amazon and others need a shareable link; unsafe and private Amazon links refused | **Pass**: `order-tracking.spec.ts` T2; `test/tracking.test.ts`; `test/db/order-tracking.test.ts` |
| T3 | The status page opens signed out: first name, item, Ordered → Shipped → Delivered with dates, carrier link; works on mobile | **Pass**: `order-tracking.spec.ts` T3 (desktop and phone) |
| T4 | Delivered shows there; one DM with the same link | **Pass**: `order-tracking.spec.ts` T4 |
| T5 | Corrected tracking replaces the old set; no second "shipped" DM | **Pass**: `order-tracking.spec.ts` T5; `test/db/order-tracking.test.ts` |
| T6 | At most one DM per stage; a Slack failure keeps the order, shows, and can be retried | **Pass**: `order-tracking.spec.ts` T6; `test/order-dm.test.ts`; `test/db-pg/order-tracking.test.ts` |
| T7 | Invalid, revoked or expired link: the same not-found page; the recipient or an admin can replace it | **Pass**: `order-tracking.spec.ts` T7; `test/db/order-tracking.test.ts` |
| T8 | The employee's request page links to the same status page and says anyone with the link can view it; older orders get a link without old notifications | **Pass**: `order-tracking.spec.ts` T8 |
| T9 | Only admins change stages; no calls to carriers | **Pass**: no carrier call exists in `src`; `test/tracking.test.ts` (links are only built) |

### Order queue
| # | Expected | Result |
|---|---|---|
| Q1 | Backup link: https, not Amazon, optional, shown beside the main link, never to members | **Pass**: `order-tracking.spec.ts` Q1; `test/db/order-tracking.test.ts` |
| Q2 | Two claims at once: one wins, the other sees who and when; no purchase without a claim | **Pass**: `order-tracking.spec.ts` Q2; `test/db-pg/order-tracking.test.ts` |
| Q3 | Release needs "nothing was bought"; only the claimant or a full admin; no expiry; claimed = no address change, decline or cancel | **Pass**: `order-tracking.spec.ts` Q3; `test/db/order-tracking.test.ts`; `test/db-pg/order-tracking.test.ts` |
| Q4 | Retailer, order number and price paid required and saved together; the retailer isn't assumed; points spent once | **Pass**: `order-tracking.spec.ts` Q4; `test/db/order-tracking.test.ts`; `test/db-pg/order-tracking.test.ts` |
| Q5 | Points value at 10 points = $1 from the redemption's own points; warnings before and at purchase; $30.00 fine, $30.01 warns by $0.01; can be acknowledged; no extra points | **Pass**: `order-tracking.spec.ts` Q5; `test/db/order-tracking.test.ts`; `test/tracking.test.ts` |
| Q6 | Direct gifts compare with the gift's current points value, labelled so | **Pass**: `order-tracking.spec.ts` Q6; `test/db/order-tracking.test.ts` |
| Q7 | The request page and Slack can't go around the claim, the purchase details or the tracking rules | **Pass**: `order-tracking.spec.ts` Q7; `test/db/order-tracking.test.ts`; `fulfillment.test.ts` |
| Q8 | The daily check never requests Amazon (short links and redirects too); those gifts say "Update price manually" and keep price, points and stock; other stores as before | **Pass**: `order-tracking.spec.ts` Q8; `test/price-check.test.ts` (zero requests, redirects too) |

### Regression, security, staging
| # | Expected | Result |
|---|---|---|
| S1 | The three approval modes work as before; approved physical gifts wait for a claim in each | **Pass**: `order-tracking.spec.ts` S1 (all three modes) |
| S2 | Tremendous gift cards, custom prizes and donations are unchanged | **Pass**: `staff.spec.ts`, `redeem.spec.ts`, `admin-redemptions.spec.ts`; Tremendous unit tests |
| S3 | Members, other employees and visitors are refused; rewards managers keep the queue but not the gift shelf or other people's claims | **Pass**: `order-tracking.spec.ts` S3; `rewards-manager-access.test.ts`; `test/db/order-tracking.test.ts` |
| S4 | The status page, its page data and the DMs carry no address, phone, instructions, gate code, email, last name, order number, cost, points or notes | **Pass**: `order-tracking.spec.ts` S4 (page HTML and every DM); `test/db/order-tracking.test.ts`; `test/order-dm.test.ts` |
| ST1 | Staging links use the staging address in the brief (its domain is blocked in the repo by `check:personal-emails`); staging proof, or marked pending | **Pending**: this change isn't on staging yet. The proof is the local browser run in CI |
