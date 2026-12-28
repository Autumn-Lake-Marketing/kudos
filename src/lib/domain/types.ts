/** Core domain types shared by the data layer, Slack flows, crons and the web app. */

export interface Person {
  id: string;
  slackUserId: string | null;
  email: string | null;
  displayName: string;
  realName: string | null;
  avatarUrl: string | null;
  title: string | null;
  isActive: boolean;
  isBot: boolean;
  /** A Slack guest (restricted / ultra-restricted): never a member, never active. */
  isGuest?: boolean;
  /** The Slack workspace the profile belongs to, when Slack said. */
  slackTeamId?: string | null;
}

/** Where a kudos came from: Slack (slash command, the form, a message shortcut) or a QR code's page. */
export type KudosSource = "slash_command" | "modal" | "message_shortcut" | "qr";

export interface Kudos {
  id: string;
  giverId: string;
  recipientIds: string[];
  /**
   * Column `value_id`: the old message template the giver last clicked (analytics only). No longer
   * written; old kudos keep it, and analytics maps it to a type through `KudosType.legacyValueId`.
   */
  templateId: string | null;
  message: string;
  source: KudosSource;
  contextPermalink: string | null;
  slackChannelId: string | null;
  slackMessageTs: string | null;
  createdAt: Date;
  /** The kudos card the giver picked (missing or null = plain kudos). */
  typeId?: string | null;
  /** Random token for the card image URL (/api/cards/<token>). */
  cardToken?: string | null;
  /** The GIF the giver picked (missing or null = none). */
  gif?: KudosGif | null;
}

/** Where a GIF came from: a GIF service (off by default) or the type's curated GIFs. */
export type GifProviderName = "klipy" | "giphy" | "curated";

/** A GIF saved with a kudos (kudos.gif_*; set once by kudos_set_gif()). URLs are https. */
export interface KudosGif {
  provider: GifProviderName;
  /** The provider's id, or the curated GIF's row id. */
  id: string | null;
  url: string;
  previewUrl: string | null;
  alt: string | null;
}

/** One fully prewritten message of a kudos type (kudos_type_messages), in order. */
export interface KudosTypeMessage {
  id: string;
  body: string;
  sortOrder: number;
}

/**
 * An admin-curated GIF (kudos_type_gifs, or kudos_announcement_gifs for the bot's own posts): an
 * uploaded file in the kudos-type-images bucket under gifs/, an allowlisted https URL, or our own
 * art on the site (/kudos-gifs/…).
 */
export interface CuratedGif {
  id: string;
  /** The kudos type it belongs to; null = the bot posts' pool. */
  typeId: string | null;
  imagePath: string | null;
  imageUrl: string | null;
  /** Alt text, at most 200 characters ("" = none written). */
  alt: string;
  isActive: boolean;
  sortOrder: number;
}

/** The bot's own posts that may carry a curated GIF (one switch each in kudos_gif_settings). */
export type AnnouncementKind = "recap" | "reminder" | "reminder_dm" | "celebrations" | "challenges" | "surveys";

/** The GIF switches (kudos_gif_settings, one row; admins). */
export interface GifSettings {
  /** GIFs in the Give kudos form at all (the kill switch). */
  gifsEnabled: boolean;
  /** With a GIF service on: search with words from the message too. */
  matchMessage: boolean;
  /** Each bot post type's GIF switch (used only while the pool has GIFs). */
  announce: Record<AnnouncementKind, boolean>;
  /** The pool GIF used last (the next post picks another). */
  lastAnnouncementGifId: string | null;
}

/** Who may use a kudos type: everyone, or admins only (re-checked on the server when it's sent). */
export type KudosTypePermission = "all_members" | "admins_only";

/**
 * A kudos type (table kudos_types): what the kudos is for. A title and emoji (the Give kudos
 * form's dropdown), its card (a colour and a square image), fully prewritten messages, GIF search
 * words and who may use it. Its curated GIFs are rows of their own (CuratedGif).
 */
export interface KudosType {
  id: string;
  /** 1–40 characters. */
  title: string;
  /** "#5B45C9". */
  color: string;
  /** An object in the public kudos-type-images bucket… */
  imagePath: string | null;
  /** …or a URL (https, or /kudos-types/… for the built-in art). */
  imageUrl: string | null;
  permission: KudosTypePermission;
  isActive: boolean;
  sortOrder: number;
  /** The built-in card's key (null for cards admins made). */
  builtinKey: string | null;
  createdBy: string | null;
  /** Shown before the title ("🤝"); "" = none. At most 16 characters. */
  emoji: string;
  /** Words a GIF service would search with ("" = the title); only used if one is turned on. */
  gifKeywords: string;
  /** Its prewritten messages, in order (1–5). */
  messages: KudosTypeMessage[];
  /** The old message template (public."values") it replaces, so analytics can count old kudos. */
  legacyValueId: string | null;
}

export type CelebrationKind = "birthday" | "work_anniversary";

export interface CelebrationDate {
  personId: string;
  kind: CelebrationKind;
  month: number;
  day: number;
  /** Work anniversaries: the start year (required). Birthdays: always null (month and day only, never an age). */
  year: number | null;
}

/** "Post my birthday" / "Post my work anniversary" (kudos_celebration_prefs; no row = both on). */
export interface CelebrationPrefs {
  personId: string;
  birthdayPost: boolean;
  anniversaryPost: boolean;
}

/** What /me/celebrations shows the signed-in teammate (kudos_my_celebrations()). */
export interface MyCelebrations {
  /** Month and day only. */
  birthday: { month: number; day: number } | null;
  /** A work start date is on file (set by admins; never shown here). */
  hasStartDate: boolean;
  birthdayPost: boolean;
  anniversaryPost: boolean;
}

/** One celebration reward paid (kudos_celebration_rewards: once per person, kind and calendar year). */
export interface CelebrationReward {
  id: string;
  personId: string;
  kind: CelebrationKind;
  /** The calendar year in KUDOS_TIMEZONE it was paid for. */
  year: number;
  points: number;
  ledgerId: string;
  createdAt: Date;
}

/** Celebration points one person was due on a posted day (frozen when the post went out). */
export interface CelebrationDue {
  personId: string;
  kind: CelebrationKind;
  points: number;
}

/** A day whose celebration post went out (kudos_celebration_days): who it owed points (later runs pay what's unpaid). */
export interface CelebrationDay {
  /** YYYY-MM-DD in KUDOS_TIMEZONE. */
  day: string;
  due: CelebrationDue[];
  postedAt: Date;
}

/** A saved Admin > Analytics segment: anyone in any of these groups (admins only). */
export interface AnalyticsSegment {
  id: string;
  /** 1–60 characters, unique (ignoring case). */
  name: string;
  /** Any of these groups (a group deleted since is ignored). */
  groupIds: string[];
  /** Also count people who left (off by default). */
  includeInactive: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The report's datasets (one CSV or one xlsx sheet each). */
export type ExportDataset = "people" | "kudos" | "ledger" | "redemptions" | "awards" | "challenges" | "qr" | "surveys";
export type ExportFormat = "csv" | "xlsx";

/** What a report download asked for (never row data). */
export interface ExportFilters {
  range?: string;
  from?: string;
  to?: string;
  segment?: string;
  groups?: string[];
}

/** One report download (kudos_export_log, append-only; admins read it). */
export interface ExportLogEntry {
  id: string;
  adminId: string | null;
  adminEmail: string;
  datasets: ExportDataset[];
  format: ExportFormat;
  filters: ExportFilters;
  rowCount: number;
  createdAt: Date;
}

export interface Settings {
  kudosChannelId: string | null;
  celebrationsChannelId: string | null;
  weeklyRecapEnabled: boolean;
  celebrationsEnabled: boolean;
  lastRecapWeekStart: string | null;
  lastCelebrationsDate: string | null;
  /** Master switch for points and the prize shop. Off = Phase 1 behavior. */
  pointsEnabled: boolean;
  /**
   * Who can give points: "everyone" (within their limit, today's behavior) or "admins_only"
   * (admins and super admins; members still send kudos without points). Super admins only.
   */
  givingMode: GivingMode;
  /** Giving points on or off for anyone without their own setting. */
  givingEnabledDefault: boolean;
  /**
   * Default points each person can give per reset period (allowancePeriod; no rollover). The name
   * is kept from Phase 2, when the period was always a calendar month.
   */
  monthlyAllowance: number;
  /** Default reset period, in KUDOS_TIMEZONE. */
  allowancePeriod: AllowancePeriod;
  /** "Reset allowances now" for everyone: windows start here if that's later. */
  allowanceResetAt: Date | null;
  /** Amounts offered when giving kudos, ascending (0 = no points). */
  pointOptions: number[];
  leaderboardEnabled: boolean;
  /** The US dollar value of one point (0.10 = "10 points = $1"; rateRuleText() words it). */
  dollarsPerPoint: number;
  /** Also announce new redemption requests here (admins always get a DM each); null = DMs only. */
  fulfillmentChannelId: string | null;
  /**
   * How prize requests are approved (super admins and owners only). manual: an admin approves or
   * declines each one (Slack DM buttons or the site). auto_notify: approved right away and admins
   * are told. auto_silent: approved right away, no admin DM. Gift cards auto-approve only while
   * Tremendous ordering is on; other prizes wait, approved, for "Mark redeemed".
   */
  redemptionApprovalMode: RedemptionApprovalMode;
  /** Alert admins when the Tremendous funding balance drops below this many US dollars (null = off; super admins only). */
  lowBalanceThreshold: number | null;
  /** When admins were last told it went below (null = armed: the next drop alerts). */
  lowBalanceAlertedAt: Date | null;
  /** Premium gifts: points = ceil_to_5(regular cost × markup ÷ dollarsPerPoint). Super admins only. */
  premiumMarkup: number;
  /** A regular price that moves more than this (percent) goes to an admin review. Super admins only. */
  priceReviewThresholdPct: number;
  /** Surveys on or off. Off: the cron sends nothing, no survey lines in Slack, no Surveys on Feedback. */
  surveysEnabled: boolean;
  /** Anonymous results stay locked until a round is closed and has at least this many responses (3 or more). */
  surveyMinResponses: number;
  /** Where a survey's optional announcement is posted (null = the kudos channel). */
  surveysChannelId: string | null;
  /** The surveys cron's run marker (the local day it last ran, YYYY-MM-DD). */
  lastSurveysDate: string | null;
  /** The challenges cron's run marker (the local day it last ran, YYYY-MM-DD). */
  lastChallengesDate: string | null;
  /** The brand on QR pages and posters (null = "Kudos"); 1–60 characters. */
  brandName: string | null;
  /** The logo in the private kudos-branding bucket (logo/<uuid>.<png|jpg|webp>), or null. */
  brandLogoPath: string | null;
  /** "#rrggbb" (lowercase), or null for the default. */
  brandPrimary: string | null;
  brandAccent: string | null;
  /** The QR run's marker (the local day it last ran, YYYY-MM-DD). */
  lastQrDate: string | null;
  /** A short DM to the person on their birthday / work anniversary (off by default; never to someone who opted out). */
  celebrationDmEnabled: boolean;
  /** Admin > Recognition > Celebrations lists the next this-many days (1–30, default 7). */
  celebrationUpcomingDays: number;
  /** Points for a birthday / work anniversary (0 = none; once per person per calendar year; only while points are on). Super admins only. */
  birthdayPoints: number;
  anniversaryPoints: number;
  /** The weekly recognition reminder in Slack (on by default). */
  kudosReminderEnabled: boolean;
  /** Its day in KUDOS_TIMEZONE: 0 = Sunday … 6 = Saturday (default 4 = Thursday). */
  kudosReminderWeekday: number;
  /** Where it's posted (null = the kudos channel). */
  kudosReminderChannelId: string | null;
  /** Also DM teammates who gave no kudos this week (off by default). */
  kudosReminderDmEnabled: boolean;
  /** Add the coming week's celebrations to the post (on by default; opt-outs respected). */
  kudosReminderIncludeUpcoming: boolean;
  /** The reminder's week marker (the local week start it was last sent for, YYYY-MM-DD). */
  lastKudosReminderWeekStart: string | null;
  /** The week whose reminder went out with DMs on (saved right after its post): later runs send what it still owes. */
  lastKudosReminderDmWeekStart: string | null;
  /**
   * The built-in holiday sets that are on (Admin > Recognition > Special dates; every admin):
   * default Secular / US and Jewish, Christian / other religious off. Custom dates always show.
   */
  holidaySets: HolidaySet[];
  /**
   * Gift card groups (Prize.giftCardGroup) the shop never offers (Admin > Prizes; every admin):
   * default food_and_drink (the restaurants aren't kosher). The Tremendous sync adds and shows none
   * of their cards.
   */
  blockedGiftCardGroups: string[];
  /** The requests digest's week marker (the local week start it was last sent for, YYYY-MM-DD). */
  lastRequestsDigestWeekStart: string | null;
}

/** A group of built-in special dates an admin turns on or off together (settings.holiday_sets). */
export type HolidaySet = "secular" | "jewish" | "other_religious";

/** How often a giving allowance resets: calendar periods in KUDOS_TIMEZONE, or only by an admin. */
export type AllowancePeriod = "weekly" | "biweekly" | "monthly" | "quarterly" | "manual";

export type RedemptionApprovalMode = "manual" | "auto_notify" | "auto_silent";

/** The company giving mode (Admin > Settings, super admins only). */
export type GivingMode = "everyone" | "admins_only";

/**
 * A teammate's Kudos role (Admin > People, super admins only). member: the default.
 * rewards_manager: handles reward requests and the Order queue (and gets their notifications),
 * nothing else in Kudos admin; gives points like a member. admin: Kudos admin, and gives points in
 * both giving modes within their allowance. super_admin: an admin with unlimited giving, and the
 * only role that changes limits, roles and the giving mode.
 */
export type KudosRole = "member" | "rewards_manager" | "admin" | "super_admin";

/**
 * Someone's "new reward request" notifications (Admin → Overview → Request notifications), for the
 * people who handle requests. No saved row = both on.
 */
export interface NotificationPrefs {
  personId: string;
  /** A Slack DM for each new request (and its reminder). */
  requestSlack: boolean;
  /** An email for each new request (and its reminder), when email is set up. */
  requestEmail: boolean;
  /** The weekly email of waiting and recently handled requests, when email is set up. */
  requestDigest: boolean;
  /** Null when nothing is saved (the defaults). */
  updatedAt: Date | null;
}

/** A request's stage a reminder is sent for (once each): the status it has waited in. */
export type RequestReminderStage = "requested" | "approved" | "ordered" | "shipped";

/** The points settings every signed-in teammate may read (the rest of Settings is admin-only). */
export type PointsConfig = Pick<
  Settings,
  "pointsEnabled" | "monthlyAllowance" | "pointOptions" | "leaderboardEnabled" | "givingEnabledDefault" | "allowancePeriod" | "allowanceResetAt" | "givingMode" | "dollarsPerPoint"
>;

/** A super admin's giving settings and role for one person (null = the company default). */
export interface PersonGiving {
  personId: string;
  /** Off: no allowance or points picker, and attaching points is refused (plain kudos still work). */
  canGive: boolean | null;
  allowance: number | null;
  resetPeriod: AllowancePeriod | null;
  /** Their last "reset now". */
  manualResetAt: Date | null;
  /**
   * Their role (set by super admins in Admin > People; missing = member). A super admin gives any
   * number of points, with no allowance or reset period (their switch and amount are kept for if
   * the role changes back). Admin and super admin get Kudos admin; a rewards manager only Requests
   * and the Order queue. Only counts for an active
   * teammate who isn't a guest or a bot (countedRole()).
   */
  role?: KudosRole;
}

// ---------------------------------------------------------------------------
// Points ledger (append-only; balances are always derived from it)
// ---------------------------------------------------------------------------

/**
 * give: kudos points (uses the giver's allowance, credits the recipient)
 * hold: points reserved by a redemption request
 * release: a declined request returns its hold
 * spend: the hold becomes final when the order is placed
 * adjust: an admin's manual change (either sign), with a reason
 * reward: company-funded points for something done (finishing a survey, an award, a challenge,
 *   a birthday or work anniversary), always positive, never from anyone's allowance; `source` /
 *   `sourceId` say what for
 */
export type LedgerKind = "give" | "hold" | "release" | "spend" | "adjust" | "reward";

/**
 * What a reward entry is for; sourceId is that thing's id (a survey round for "survey", never a
 * response; a kudos_celebration_rewards row for "celebration").
 */
export type RewardSource = "survey" | "award" | "challenge" | "celebration";

export interface LedgerEntry {
  id: string;
  kind: LedgerKind;
  /** Whose earned balance the entry is about (recipient, requester, or adjusted person). */
  personId: string;
  /** Positive, except adjustments, which can be negative. Never zero. */
  amount: number;
  /** give only: whose allowance it used. */
  giverId: string | null;
  kudosId: string | null;
  redemptionId: string | null;
  /** adjust only. */
  reason: string | null;
  /** Admin email for adjustments and redemption decisions. */
  createdBy: string | null;
  createdAt: Date;
  /** reward only: what it's for, and that thing's id (missing or null for every other kind). */
  source?: RewardSource | null;
  sourceId?: string | null;
}

// ---------------------------------------------------------------------------
// Prize catalogue
// ---------------------------------------------------------------------------

export type PrizeType = "custom" | "gift_card" | "apparel" | "donation" | "premium_gift";
export type PrizeCategory = "gift_cards" | "apparel" | "experiences" | "give_back" | "premium_gifts";

export interface PrizeDenomination {
  id: string;
  prizeId: string;
  /** Face value in US cents (2500 = $25). */
  valueCents: number;
  pointCost: number;
  isActive: boolean;
  sortOrder: number;
  /** The Tremendous product this amount is bought as (null = not mapped: by hand with Tremendous off, refused with it on). */
  tremendousProductId: string | null;
}

export interface PrizeVariant {
  id: string;
  prizeId: string;
  size: string;
  color: string;
  stock: number;
  isActive: boolean;
  sortOrder: number;
}

export interface PrizeImage {
  id: string;
  prizeId: string;
  /** Object path in the kudos-prize-images Storage bucket (the main path)… */
  storagePath: string | null;
  /** …or an image URL (https, or a site path for the generic seed placeholders). */
  url: string | null;
  alt: string;
  sortOrder: number;
}

/** Gift cards: the listed amounts (fixed), or any amount in a range the redeemer types. */
export type AmountMode = "fixed" | "any";

/** A question a prize asks when it's redeemed (a size, a colour). No choices = free text. */
export interface PrizeQuestion {
  label: string;
  choices: string[];
  required: boolean;
}

/** One answer to a prize question, saved on the redemption. */
export interface RedemptionAnswer {
  label: string;
  value: string;
}

/** What kind of product a physical gift is (src/lib/points/product-types.ts has the labels). */
export type ProductType = "tech_audio" | "drinkware" | "desk_office" | "home_kitchen" | "coffee_food" | "travel_carry" | "wellness" | "apparel";

export interface Prize {
  id: string;
  type: PrizeType;
  category: PrizeCategory;
  name: string;
  description: string;
  /** Gift-card brand, or the charity a donation goes to. */
  brand: string | null;
  /** Custom, apparel and donation prizes; gift cards price each denomination instead. */
  pointCost: number | null;
  /** Custom prizes only; null = unlimited. Apparel stock is per variant. */
  stock: number | null;
  isPublished: boolean;
  isArchived: boolean;
  /** Seeded example, labeled so admins know to edit or archive it. */
  isExample: boolean;
  sortOrder: number;
  denominations: PrizeDenomination[];
  variants: PrizeVariant[];
  images: PrizeImage[];
  createdAt: Date;
  /** Gift cards: fixed (missing = fixed) or any amount from amountMinCents to amountMaxCents. */
  amountMode?: AmountMode;
  amountMinCents?: number | null;
  amountMaxCents?: number | null;
  /** Any-amount gift cards: the Tremendous product every amount is bought as. */
  tremendousProductId?: string | null;
  /** Asked when it's redeemed (custom prizes; up to 3). Missing = none. */
  questions?: PrizeQuestion[];
  /** Premium gifts: the sale price in points (active while saleEndsAt is null or in the future). */
  salePointCost?: number | null;
  saleEndsAt?: Date | null;
  /**
   * Hidden from the shop, not archived: a premium gift by a price check (out of stock or
   * discontinued), a gift card by the catalog sync (its Tremendous product is gone; shown again
   * when it returns).
   */
  stockHidden?: boolean;
  /** Gift cards: the Rewards subcategory (a Tremendous subcategory like "food_and_drink", set by the catalog sync). */
  giftCardGroup?: string | null;
  /** Things we ship: the kind of product, set by admins (prizes.product_type; missing = not set). Read it with productTypeOf(). */
  productType?: ProductType | null;
  /** Admin > Prizes "Feature": first in the Rewards home's Featured and new row (prizes.is_featured; missing = not featured). */
  isFeatured?: boolean;
}

// ---------------------------------------------------------------------------
// Premium gift shelf (admin only: never sent to member pages, Slack member views or member JSON)
// ---------------------------------------------------------------------------

export type StockStatus = "in_stock" | "out_of_stock" | "discontinued" | "unknown";

/** How we buy a premium gift (table prize_sourcing; admins only, RLS). */
export interface PrizeSourcing {
  prizeId: string;
  /** The starter shelf's key (the seed never adds an item twice). */
  seedKey: string | null;
  buyUrl: string | null;
  supplier: string | null;
  /** Another store to buy it from (never Amazon). Admin-only, like buyUrl. */
  backupBuyUrl?: string | null;
  backupSupplier?: string | null;
  /** What exactly to buy ("MagSlider lid, Black"). */
  buyNote: string | null;
  tier: string | null;
  /** The usual price, in US cents (the points are worked out from it). */
  regularCostCents: number | null;
  /** The last price seen, in US cents. */
  currentCostCents: number | null;
  priceSource: string | null;
  stockStatus: StockStatus;
  onSale: boolean;
  lastCheckedAt: Date | null;
  /** The old rewards platform's price for the same item, in its coins (100 coins = $10), for the savings report. */
  compareCoins: number | null;
  notes: string | null;
  /** Why an admin set points other than the suggested ones (null = the suggestion). */
  pointsOverrideReason: string | null;
  updatedBy: string | null;
  updatedAt: Date | null;
  // The daily price and shipping check (kudos_record_bot_check()); missing = it hasn't run.
  /** When the bot last looked at the buy link (lastCheckedAt: the last check that read something). */
  botCheckedAt?: Date | null;
  /** ok: it read the page; manual: it couldn't, so an admin has to look (botNote says why). */
  botResult?: "ok" | "manual" | null;
  botNote?: string | null;
  /** Shipping the store's page showed, in US cents (0 = free); null = it never showed any. */
  shippingCents?: number | null;
  /** Shipping before a change no admin has seen yet; null = nothing to look at. */
  shippingWasCents?: number | null;
  shippingChangedAt?: Date | null;
}

/** One price check (append-only history). */
export interface PriceCheck {
  id: string;
  prizeId: string;
  checkedAt: Date;
  observedCents: number | null;
  regularCents: number | null;
  stockStatus: StockStatus;
  onSale: boolean;
  source: string | null;
  checkedBy: "admin" | "bot";
  actor: string | null;
  note: string | null;
}

export type PriceReviewStatus = "pending" | "accepted" | "dismissed" | "superseded";

/** A regular price change waiting for an admin (points never change on their own). */
export interface PriceReview {
  id: string;
  prizeId: string;
  priceCheckId: string | null;
  oldCostCents: number | null;
  newCostCents: number;
  oldPoints: number | null;
  newPoints: number;
  status: PriceReviewStatus;
  createdAt: Date;
  decidedAt: Date | null;
  decidedBy: string | null;
}

/**
 * A gift an admin sends straight to a teammate (no points). awaiting_address: the recipient was
 * asked in Slack to confirm where to ship it; then to_order → ordered → shipped → delivered, or
 * cancelled before it's ordered. Admins only.
 */
export type DirectGiftStatus = "awaiting_address" | "to_order" | "ordered" | "shipped" | "delivered" | "cancelled";

export interface DirectGift {
  id: string;
  personId: string;
  prizeId: string;
  prizeName: string;
  status: DirectGiftStatus;
  /** The sending admin's email. */
  sentBy: string;
  sentByPersonId: string | null;
  note: string | null;
  shipping: ShippingAddress | null;
  trackingUrl: string | null;
  trackingNumber: string | null;
  trackingCarrier: string | null;
  createdAt: Date;
  addressConfirmedAt: Date | null;
  orderedAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
}

/** What we ordered for a premium gift request or a direct gift (admins only). */
export interface GiftOrder {
  id: string;
  redemptionId: string | null;
  directGiftId: string | null;
  orderNumber: string;
  /** What we actually paid, in US cents. */
  actualPaidCents: number;
  /** The store actually used (null on orders from before claims). */
  retailer: string | null;
  /** What the points were worth when it was bought, at 10 points = $1. */
  pointsValueCents: number | null;
  /** Who bought it knowing it cost more than its points are worth. */
  overPriceAckBy: string | null;
  orderedBy: string;
  orderedAt: Date;
}

// ---------------------------------------------------------------------------
// Redemptions
// ---------------------------------------------------------------------------

/**
 * requested → approved → ordered → shipped → delivered, or declined from requested/approved, or
 * cancelled by the requester while it's requested.
 */
export type RedemptionStatus = "requested" | "approved" | "ordered" | "shipped" | "delivered" | "declined" | "cancelled";

export type FulfillmentProviderId = "manual" | "tremendous" | "printful";

/**
 * The latest vendor attempt (null = none; fulfilled by hand).
 * pending: sent to the vendor or waiting for its approval, not spent yet
 * placed: the vendor completed the order
 * failed: the last attempt failed (providerMessage says why)
 */
export type ProviderOrderStatus = "pending" | "placed" | "failed";

export interface ShippingAddress {
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postalCode: string;
  country: string;
  phone: string;
  // The delivery instructions and how the address was checked. Missing or null on orders from
  // before 20261228000100 ("Not provided"); every new order has them (DeliveryDetails).
  /** They said there's no apartment, suite or unit (so an empty line 2 is on purpose). */
  noUnit?: boolean | null;
  addressType?: AddressType | null;
  /** When someone is there to take it (business addresses). */
  businessHours?: string | null;
  /** Where to leave the package. */
  leaveAt?: string | null;
  gateCode?: string | null;
  validation?: AddressValidation | null;
}

export type AddressType = "residential" | "business";

/**
 * confirmed: Google confirmed it. format_only: only its format, state and ZIP were checked.
 * unconfirmed: Google couldn't confirm it and the person said it's right.
 */
export type AddressValidation = "confirmed" | "format_only" | "unconfirmed";

/** Checked delivery details for a new order or a saved address: a US address and every field the forms ask for. */
export interface DeliveryDetails extends ShippingAddress {
  region: string;
  noUnit: boolean;
  addressType: AddressType;
  businessHours: string | null;
  leaveAt: string;
  gateCode: string | null;
}

/** Delivery details whose address went through the review step. */
export interface ConfirmedDelivery extends DeliveryDetails {
  validation: AddressValidation;
}

/** A teammate's saved address (kudos_saved_addresses). */
export interface SavedAddress {
  personId: string;
  delivery: ConfirmedDelivery;
  updatedAt: Date;
}

/** A request or a direct gift: the two kinds of order the Order queue buys. */
export type OrderKind = "request" | "direct";

/** Who is buying an order (kudos_order_claims). */
export interface OrderClaim {
  id: string;
  redemptionId: string | null;
  directGiftId: string | null;
  /** Their email. */
  claimedBy: string;
  claimedByPersonId: string | null;
  claimedAt: Date;
}

export type OrderDmStage = "ordered" | "shipped" | "delivered";

/** A stage's Slack DM (kudos_order_dms): sent, or why it wasn't. */
export interface OrderDm {
  redemptionId: string | null;
  directGiftId: string | null;
  stage: OrderDmStage;
  claimedAt: Date;
  sentAt: Date | null;
  problem: string | null;
}

/** All the public status page is ever given about an order. */
export interface PublicOrderStatus {
  firstName: string;
  item: string;
  orderedAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  trackingUrl: string | null;
  trackingNumber: string | null;
  trackingCarrier: string | null;
}

export interface Redemption {
  id: string;
  personId: string;
  prizeId: string;
  denominationId: string | null;
  variantId: string | null;
  /** Snapshot at request time. */
  prizeName: string;
  /** "$25" or "M · Navy". */
  optionLabel: string | null;
  points: number;
  /** The request took a unit of stock (a decline gives it back). */
  stockReserved: boolean;
  status: RedemptionStatus;
  shipping: ShippingAddress | null;
  trackingUrl: string | null;
  adminNote: string | null;
  provider: FulfillmentProviderId;
  providerRef: string | null;
  providerStatus: ProviderOrderStatus | null;
  /** Why the last vendor attempt failed, or the vendor's waiting state. Safe to show admins. */
  providerMessage: string | null;
  providerUpdatedAt: Date | null;
  requestedAt: Date;
  approvedAt: Date | null;
  orderedAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  declinedAt: Date | null;
  /** When the requester cancelled it. */
  cancelledAt: Date | null;
  /** Who approved, declined or cancelled it (an admin's email, the auto-approver, "requester"). */
  decidedBy?: string | null;
  /** The person who did, when known (Slack shows them as a mention). */
  decidedByPersonId?: string | null;
  /** Gift cards: the currency of valueCents ("USD"). */
  currency?: string | null;
  /** Answers to the prize's questions (null or missing = none). */
  answers?: RedemptionAnswer[] | null;
  /** The checkout page's one-time key (null for older requests and seeds). */
  requestKey?: string | null;
  /** Gift cards: the Tremendous product and face value when it was requested (the order buys these). */
  tremendousProductId?: string | null;
  valueCents?: number | null;
  /** Physical items: the tracking number and carrier (the link is trackingUrl). */
  trackingNumber?: string | null;
  trackingCarrier?: string | null;
}

// ---------------------------------------------------------------------------
// Surveys
// ---------------------------------------------------------------------------

/** custom: sent once; pulse: repeats monthly or quarterly; onboarding: Day 7 / 30 / 60 / 90 after a start date. */
export type SurveyKind = "custom" | "pulse" | "onboarding";
/** anonymous: nobody can see who said what; attributed: admins see each person's answers. Onboarding is always attributed. */
export type SurveyAnonymity = "anonymous" | "attributed";
/** Who gets it: every teammate, or picked people (groups come later). */
export type SurveyAudience = "everyone" | "people";
export type SurveyStatus = "draft" | "live" | "archived";
export type PulseCadence = "monthly" | "quarterly";
export type OnboardingDay = 7 | 30 | 60 | 90;
/** enps: 0–10; scale: 1–5; single: one choice; multi: any of the choices; text: free text. */
export type SurveyQuestionType = "enps" | "scale" | "single" | "multi" | "text";

export interface SurveyQuestion {
  id: string;
  surveyId: string;
  /** 0-based order. */
  position: number;
  type: SurveyQuestionType;
  prompt: string;
  /** single / multi: 2–10 choices; empty for the others. */
  options: string[];
  required: boolean;
  /** Pulse question category (ours or an admin's own); null = none. */
  category: string | null;
}

export interface Survey {
  id: string;
  kind: SurveyKind;
  title: string;
  intro: string;
  anonymity: SurveyAnonymity;
  audience: SurveyAudience;
  /** audience "people": who (admins only; empty otherwise). */
  audienceIds: string[];
  /** Points for finishing it (0 = none; only while points are on). Super admins set it. */
  rewardPoints: number;
  /** Pulse: how often, and on which day of the month (quarterly: the quarter's first month). */
  cadence: PulseCadence | null;
  cadenceDay: number | null;
  /** Onboarding: days after the start date. */
  onboardingDay: OnboardingDay | null;
  /** Custom: when it's sent (null = when it's launched). */
  opensAt: Date | null;
  /** A round closes this many days after it opens. */
  closeAfterDays: number;
  /** Custom and pulse: also post the Start button in the surveys channel. */
  announce: boolean;
  status: SurveyStatus;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  launchedAt: Date | null;
  archivedAt: Date | null;
  questions: SurveyQuestion[];
}

/** One send of a survey: the custom survey's only round, a pulse period, or one person's check-in. */
export interface SurveyRound {
  id: string;
  surveyId: string;
  /** "once", "2026-12", "2026-Q4" or "p:<person id>:d30". */
  roundKey: string;
  /** Onboarding: the person the check-in is for. */
  personId: string | null;
  opensAt: Date;
  closesAt: Date;
  remindedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
}

/** Who was asked, and the Slack DM it went in (updated after they answer). */
export interface SurveyInvite {
  roundId: string;
  personId: string;
  dmChannel: string | null;
  dmTs: string | null;
  invitedAt: Date;
}

/** Who finished a round. Never what they answered. */
export interface SurveyCompletion {
  roundId: string;
  personId: string;
  completedAt: Date;
}

/** One answer: a number (enps / scale), a choice (single), choices (multi) or text. */
export type SurveyAnswerValue = number | string | string[];
/** Answers by question id. */
export type SurveyAnswers = Record<string, SurveyAnswerValue>;

/** One question's aggregates (kudos_survey_results()). */
export interface SurveyQuestionResult {
  id: string;
  position: number;
  type: SurveyQuestionType;
  prompt: string;
  category: string | null;
  options: string[];
  /** How many responses answered it. */
  answered: number;
  /** enps (0–10) / scale (1–5): how many picked each value, lowest first. */
  distribution?: number[];
  /** single / multi: how many picked each option, in the options' order. */
  counts?: number[];
  /** text: every answer, in a random order, with nothing to say whose. */
  texts?: string[];
}

/** An attributed survey's answers per person. */
export interface SurveyPersonAnswers {
  personId: string;
  submittedAt: Date;
  answers: SurveyAnswers;
}

/**
 * A round's results. An anonymous round is locked until it's closed AND has at least the minimum
 * responses: then only why, the threshold and how many answered.
 */
export type SurveyResults =
  | { locked: true; reason: "open" | "few"; anonymity: SurveyAnonymity; responses: number; minResponses: number; closed: boolean }
  | {
      locked: false;
      anonymity: SurveyAnonymity;
      responses: number;
      minResponses: number;
      closed: boolean;
      questions: SurveyQuestionResult[];
      /** Attributed only. */
      people?: SurveyPersonAnswers[];
    };

// ---------------------------------------------------------------------------
// Groups, spot awards and challenges
// ---------------------------------------------------------------------------

/** A named set of teammates (Admin > People > Groups); challenges are aimed at groups. */
export interface KudosGroup {
  id: string;
  /** 1–60 characters, unique (ignoring case). */
  name: string;
  /** Counted teammates only (what the reader may see: admins every member, a member only themselves). */
  memberIds: string[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** How often an award's budget resets (in KUDOS_TIMEZONE), or only when a super admin resets it. */
export type AwardPeriod = "monthly" | "quarterly" | "yearly" | "manual";

/** A spot award (Admin > Recognition > Spot awards; super admins and owners create and change them). */
export interface Award {
  id: string;
  /** 1–60 characters, unique (ignoring case). */
  name: string;
  /** A Slack emoji code (":trophy:") or an emoji; empty = the default trophy. */
  emoji: string;
  /** Up to 500 characters. */
  description: string;
  /** Points each time it's given (0 = recognition only). Paid only while points are on. */
  points: number;
  /** At most this many given per period (null = no limit). */
  budgetCount: number | null;
  period: AwardPeriod;
  /** The last "Reset budget" (manual period). */
  budgetResetAt: Date | null;
  /** Can be given now (archived awards never are). */
  active: boolean;
  archivedAt: Date | null;
  sortOrder: number;
  /** Delegated givers (admins and super admins can always give). Members see only themselves. */
  giverIds: string[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** One award given (append-only, like kudos: everyone signed in reads them). */
export interface AwardGrant {
  id: string;
  awardId: string;
  recipientId: string;
  giverId: string;
  /** Plain text, 1–1000 characters (escaped when posted to Slack). */
  message: string;
  /** Points it paid (0: recognition only, or points were off). */
  points: number;
  /** The budget period it counted against (null: a manual budget never reset). */
  periodStart: Date | null;
  slackChannelId: string | null;
  slackMessageTs: string | null;
  createdAt: Date;
}

export type ChallengeEvidence = "none" | "optional" | "required";
export type ChallengeAudience = "everyone" | "groups";
export type ChallengeStatus = "draft" | "live" | "ended" | "archived";

/** A challenge (Admin > Recognition > Challenges): admins create it; points only by super admins and owners. */
export interface Challenge {
  id: string;
  /** 1–80 characters. */
  title: string;
  /** Up to 2000 characters, plain text. */
  description: string;
  /** Points for an approved claim (0 = none). Paid only while points are on. */
  points: number;
  evidence: ChallengeEvidence;
  /** What to send as evidence (up to 300 characters), or null. */
  evidencePrompt: string | null;
  audience: ChallengeAudience;
  /** audience "groups": which (what the reader may see). */
  groupIds: string[];
  /** Claims from here (null = as soon as it's live) until endsAt (null = open-ended). */
  startsAt: Date | null;
  endsAt: Date | null;
  maxClaimsPerPerson: number;
  status: ChallengeStatus;
  /** Post the announcement with "Submit a claim" in the kudos channel when it goes live. */
  announce: boolean;
  /** Post "X completed <challenge>" in the kudos channel when a claim is approved. */
  postCompletions: boolean;
  slackChannelId: string | null;
  slackMessageTs: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  liveAt: Date | null;
  endedAt: Date | null;
  archivedAt: Date | null;
}

export type ClaimStatus = "submitted" | "approved" | "rejected" | "withdrawn";

/** A claim that someone completed a challenge (admins review it once). */
export interface ChallengeClaim {
  id: string;
  challengeId: string;
  personId: string;
  /** Up to 1000 characters, plain text (may be empty). */
  note: string;
  /** An https link (up to 500 characters), or null. */
  evidenceUrl: string | null;
  /** A file in the private kudos-challenge-evidence bucket (claims/<person id>/<uuid>.<ext>), or null. */
  evidencePath: string | null;
  /** The file's name as uploaded, for display. */
  evidenceName: string | null;
  status: ClaimStatus;
  /** Points the approval paid (0: none, or points were off). */
  points: number;
  /** The reviewer's email (or name). */
  reviewedBy: string | null;
  reviewedByPersonId: string | null;
  /** Why it was rejected (required), or an approval note. */
  reviewNote: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// ---------------------------------------------------------------------------
// QR code recognition
// ---------------------------------------------------------------------------

/** internal: teammates, signed in with Slack (a kudos, source "qr"). external: visitors (always moderated). */
export type QrMode = "internal" | "external";
/** Who a code may recognize: every counted teammate, the members of some groups, or some people. */
export type QrScope = "everyone" | "groups" | "people";

/** A QR code (Admin > Recognition > QR codes). The token is only ever shown in its URL. */
export interface QrCode {
  id: string;
  /** 1–60 characters (admins only; never on the public page). */
  label: string;
  /** 32 random bytes, base64url (43 characters). Rotating it kills the old URL. */
  token: string;
  mode: QrMode;
  /** Notes go to a moderator before anything is posted (always on for external codes). */
  moderated: boolean;
  scope: QrScope;
  groupIds: string[];
  personIds: string[];
  /** The page's headline and prompt (up to 200 characters each), or null for the defaults. */
  headline: string | null;
  prompt: string | null;
  active: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  rotatedAt: Date | null;
}

export type QrRecognitionStatus = "pending" | "approved" | "rejected" | "spam";

/**
 * A note that went to moderation (table kudos_external_recognitions): every visitor's note, and a
 * teammate's note from a moderated internal code (which becomes a kudos when approved). Admins only.
 */
export interface QrRecognition {
  id: string;
  qrCodeId: string;
  /** The code's mode when it was sent. */
  mode: QrMode;
  /** Internal: the teammate who sent it. */
  giverId: string | null;
  /** The visitor's name (or the teammate's), 1–80 characters, plain text. */
  submitterName: string;
  submitterOrg: string | null;
  /** Admins only: never shown to members or in Slack. */
  submitterEmail: string | null;
  /** Plain text, 1–1000 characters (escaped wherever it's shown). */
  message: string;
  recipientIds: string[];
  status: QrRecognitionStatus;
  moderatedBy: string | null;
  moderatedByPersonId: string | null;
  moderatedAt: Date | null;
  /** The moderator's note (admins only). */
  note: string | null;
  /** Approved internal: the kudos it became. */
  kudosId: string | null;
  slackChannelId: string | null;
  slackMessageTs: string | null;
  /** HMAC of the client's IP (never the IP). */
  clientHash: string;
  createdAt: Date;
}

/** An approved visitor note as members see it: names, organization and message only. */
export interface VisitorRecognition {
  id: string;
  submitterName: string;
  submitterOrg: string | null;
  message: string;
  recipientIds: string[];
  /** When it was approved (the feed sorts by this). */
  sharedAt: Date;
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Kudos Coach connector (bot tokens, call log, coach drafts, special dates)
// ---------------------------------------------------------------------------

/** What a bot token may do: read Kudos activity, and / or make drafts for an admin to approve. */
export type BotScope = "read" | "draft";

/** A Kudos Coach bot token as admins see it (kudos_bot_tokens; never the token or its hash). */
export interface BotToken {
  id: string;
  /** 1–60 characters. */
  name: string;
  /** The token's first characters ("kudos_coach_AbCdEf"), to tell tokens apart. */
  tokenPrefix: string;
  scopes: BotScope[];
  /** The admin who made it (email). */
  createdBy: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokedBy: string | null;
}

export type BotCallOutcome = "ok" | "denied" | "rate_limited" | "error" | "unauthorized";

/** One MCP call (kudos_bot_calls). */
export interface BotCall {
  id: string;
  /** Null: no valid token was sent. */
  tokenId: string | null;
  /** The tool (or the MCP method, e.g. "initialize"). */
  tool: string;
  outcome: BotCallOutcome;
  /** A short summary of the arguments (never their text, never the token). */
  summary: string;
  durationMs: number;
  createdAt: Date;
}

export type CoachDraftKind = "announcement" | "giveaway" | "incentive" | "spot_award";
export type CoachDraftStatus = "pending" | "approved" | "declined";

/** What the bot drafted (kudos_coach_drafts). Nothing happens until an admin approves. */
export interface CoachDraft {
  id: string;
  /** The bot (token) that drafted it. */
  tokenId: string;
  kind: CoachDraftKind;
  /** Up to 120 characters (optional for an announcement). */
  title: string | null;
  /** 1–2000 characters, plain text. */
  body: string;
  /** Announcements only: the bot's GIF link (https, a GIF service's media host; gifUrlProblem()), or null. */
  gifUrl: string | null;
  audiencePersonIds: string[];
  audienceGroupIds: string[];
  /** Proposals only: points the bot suggests (never dollars). */
  suggestedPoints: number | null;
  /** Spot award proposals: the award it suggests giving. */
  awardId: string | null;
  /** YYYY-MM-DD, or null. */
  proposedDate: string | null;
  /** Announcements only: the bot's suggested time (it only prefills the admin's scheduler), or null. */
  proposedSendAt: Date | null;
  /** Why the bot suggests it. */
  rationale: string | null;
  status: CoachDraftStatus;
  edited: boolean;
  editedBy: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  declineReason: string | null;
  /** An approved announcement's Slack message. */
  resultChannel: string | null;
  resultTs: string | null;
  /** An admin is posting it right now (a lease). */
  postingClaimedAt: Date | null;
  postingClaimedBy: string | null;
  /** The one posting attempt that holds the claim (only it may finish or release it). */
  postingAttempt: string | null;
  /** The last posting error (short, no secrets). */
  lastError: string | null;
  /**
   * Slack didn't confirm a post (it may be in the channel): nothing is posted again until an admin
   * says whether it's there. On an approved announcement: an admin said it was (no saved message).
   */
  postUncertain: boolean;
  /**
   * An admin approved this waiting announcement for a later time: the coach-scheduled cron posts
   * it once at (or within about 5 minutes after) this time. Null when it isn't scheduled. Taking a
   * posting claim or deciding the draft ends the schedule.
   */
  scheduledFor: Date | null;
  /** Who set the current schedule (their email); recorded as who approved it when it's posted. */
  scheduledBy: string | null;
  /** When the current schedule was set. */
  scheduledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The built-in special dates (computed each year in the app). */
export type BuiltinDateKey =
  | "new_years_day"
  | "valentines_day"
  | "st_patricks_day"
  | "memorial_day"
  | "independence_day"
  | "labor_day"
  | "halloween"
  | "thanksgiving"
  | "christmas_eve"
  | "christmas_day"
  | "new_years_eve"
  | "rosh_hashanah"
  | "yom_kippur"
  | "hanukkah"
  | "passover"
  | "tu_bishvat"
  | "purim"
  | "yom_hashoah"
  | "yom_hazikaron"
  | "yom_haatzmaut"
  | "lag_baomer"
  | "shavuot"
  | "tisha_bav"
  | "sukkot"
  | "shemini_atzeret";

/**
 * A saved special date (kudos_special_dates): a custom date, or a built-in's row that says it's
 * hidden (builtinKey set; no date of its own).
 */
export interface SpecialDate {
  id: string;
  name: string;
  month: number | null;
  day: number | null;
  /** A one-off date's year; null when it repeats every year. */
  year: number | null;
  recurringYearly: boolean;
  note: string | null;
  builtinKey: BuiltinDateKey | null;
  hidden: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}
