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
2. [ ] Migration + database tests
3. [ ] Domain types and both stores
4. [ ] Address validation, Google adapter, fallback; review step on checkout and both direct-gift entries
5. [ ] Saved addresses: first save, prefill, optional update, `/me/settings`
6. [ ] Order queue: delivery details and copy buttons
7. [ ] Claims, purchase record, backup links, price warnings; close the paths around them
8. [ ] Carrier links, public status page, link replacement, one DM per stage
9. [ ] No Amazon price fetches; manual price note
10. [ ] Unit, database, concurrency and Playwright tests
11. [ ] Checks, browser click-through, `CLAUDE.md`, verify-kudos skill, README
12. [ ] PR into `feat/kudos-phase1` with results, screenshots, staging steps
13. [ ] CI green (`checks` and `e2e`)
14. [ ] Review stack, fixes, merge only if every gate passes
15. [ ] Staging proof, or say it is pending

## Acceptance checklist

Result: pass / fail, and the test that covers it. Filled in at the end.

### Delivery details
| # | Expected | Result |
|---|---|---|
| D1 | Checkout asks for full name, phone, line 1, line 2, city, state, ZIP and delivery instructions; country is United States; the saved address prefills later | |
| D2 | Missing or bad fields are refused by the browser and the server, naming the field, keeping what was typed, holding no points | |
| D3 | Line 2 or "No apartment, suite, or unit"; address type (business hours for a business) and where to leave it required; gate code optional | |
| D4 | A review step before anything is saved; Google's suggestion and ZIP+4 when available; only the final confirmation creates the request; an edit needs a new check | |
| D5 | No key, timeout, error or quota: the same strict checks, labelled "Format checked only; deliverability not verified"; a 5-digit ZIP stays valid | |
| D6 | Direct gifts (admin entry, Slack confirmation) use the same fields, checks and review | |
| D7 | The queue shows every detail with copy buttons, "Copy full address" and "Copy delivery instructions"; "Copied"; still selectable; flags unverified addresses | |
| D8 | Older orders still show and can be fulfilled; missing details say "Not provided" | |

### Saved addresses
| # | Expected | Result |
|---|---|---|
| A1 | The first physical redemption saves the details in the same transaction; the form says so; a failed or abandoned checkout saves nothing | |
| A2 | Later redemptions are prefilled and editable | |
| A3 | "Update my saved address" ticked: this order and the saved address change | |
| A4 | Not ticked (the default): only this order | |
| A5 | `/me/settings`: view, add, edit, with the same checks and review; the next redemption uses it | |
| A6 | Existing orders keep their details after an edit | |
| A7 | No saved address but older orders: the last one prefills, the new fields are required, saved once confirmed | |
| A8 | Direct gift: the recipient sees their own saved address with the same save / update; an admin's entry never touches it | |
| A9 | Only the person and full admins read the record; rewards managers see only what's on the order; only the person changes it | |

### Tracking
| # | Expected | Result |
|---|---|---|
| T1 | Recording the purchase makes it Ordered; one DM with the status link | |
| T2 | Shipped needs a carrier and a number or a link; USPS / UPS / FedEx numbers make a link; Amazon and others need a shareable link; unsafe and private Amazon links refused | |
| T3 | The status page opens signed out: first name, item, Ordered → Shipped → Delivered with dates, carrier link; works on mobile | |
| T4 | Delivered shows there; one DM with the same link | |
| T5 | Corrected tracking replaces the old set; no second "shipped" DM | |
| T6 | At most one DM per stage; a Slack failure keeps the order, shows, and can be retried | |
| T7 | Invalid, revoked or expired link: the same not-found page; the recipient or an admin can replace it | |
| T8 | The employee's request page links to the same status page and says anyone with the link can view it; older orders get a link without old notifications | |
| T9 | Only admins change stages; no calls to carriers | |

### Order queue
| # | Expected | Result |
|---|---|---|
| Q1 | Backup link: https, not Amazon, optional, shown beside the main link, never to members | |
| Q2 | Two claims at once: one wins, the other sees who and when; no purchase without a claim | |
| Q3 | Release needs "nothing was bought"; only the claimant or a full admin; no expiry; claimed = no address change, decline or cancel | |
| Q4 | Retailer, order number and price paid required and saved together; the retailer isn't assumed; points spent once | |
| Q5 | Points value at 10 points = $1 from the redemption's own points; warnings before and at purchase; $30.00 fine, $30.01 warns by $0.01; can be acknowledged; no extra points | |
| Q6 | Direct gifts compare with the gift's current points value, labelled so | |
| Q7 | The request page and Slack can't go around the claim, the purchase details or the tracking rules | |
| Q8 | The daily check never requests Amazon (short links and redirects too); those gifts say "Update price manually" and keep price, points and stock; other stores as before | |

### Regression, security, staging
| # | Expected | Result |
|---|---|---|
| S1 | The three approval modes work as before; approved physical gifts wait for a claim in each | |
| S2 | Tremendous gift cards, custom prizes and donations are unchanged | |
| S3 | Members, other employees and visitors are refused; rewards managers keep the queue but not the gift shelf or other people's claims | |
| S4 | The status page, its page data and the DMs carry no address, phone, instructions, gate code, email, last name, order number, cost, points or notes | |
| ST1 | Staging links use the staging address in the brief (its domain is blocked in the repo by `check:personal-emails`); staging proof, or marked pending | |
