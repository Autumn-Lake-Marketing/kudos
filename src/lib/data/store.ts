import type {
  AllowancePeriod,
  CelebrationDate,
  CelebrationKind,
  Kudos,
  KudosSource,
  LedgerEntry,
  KudosRole,
  LedgerKind,
  Person,
  PersonGiving,
  PointsConfig,
  Prize,
  PrizeCategory,
  PrizeImage,
  PrizeType,
  ProductType,
  ProviderOrderStatus,
  Redemption,
  RedemptionAnswer,
  RedemptionStatus,
  AmountMode,
  AddressValidation,
  ConfirmedDelivery,
  DirectGift,
  DirectGiftStatus,
  KudosType,
  KudosGif,
  CuratedGif,
  GifSettings,
  GiftOrder,
  PriceCheck,
  PriceReview,
  PriceReviewStatus,
  PrizeQuestion,
  OrderClaim,
  OrderDm,
  OrderDmStage,
  OrderKind,
  PrizeSourcing,
  PublicOrderStatus,
  SavedAddress,
  Settings,
  ShippingAddress,
  StockStatus,
  Survey,
  SurveyAnswerValue,
  SurveyCompletion,
  SurveyInvite,
  SurveyResults,
  SurveyRound,
  SurveyStatus,
  Award,
  AwardGrant,
  Challenge,
  ChallengeClaim,
  ChallengeStatus,
  ClaimStatus,
  KudosGroup,
  QrCode,
  QrRecognition,
  QrRecognitionStatus,
  QrMode,
  VisitorRecognition,
  AnalyticsSegment,
  CelebrationPrefs,
  CelebrationReward,
  CelebrationDay,
  CelebrationDue,
  ExportDataset,
  ExportFormat,
  ExportLogEntry,
  MyCelebrations,
  NotificationPrefs,
  RequestReminderStage,
  BotCall,
  BotCallOutcome,
  BotScope,
  BotToken,
  CoachDraft,
  CoachDraftKind,
  CoachDraftStatus,
  SpecialDate,
  BuiltinDateKey,
} from "@/lib/domain/types";
import type { Carrier } from "@/lib/premium/tracking";
import type { AwardInput } from "@/lib/awards/rules";
import type { QrCodeInput } from "@/lib/qr/codes";
import type { RateKind, RateRule } from "@/lib/qr/limits";
import type { ChallengeInput } from "@/lib/challenges/rules";
import type { LeaderboardRow } from "@/lib/points/math";
import type { SurveyInput } from "@/lib/surveys/rules";

/** Person fields we learn from Slack (users.list / users.info / events). */
export interface SlackPersonInput {
  slackUserId: string;
  email: string | null;
  displayName: string;
  realName: string | null;
  avatarUrl: string | null;
  title: string | null;
  isActive: boolean;
  isBot: boolean;
  /** Restricted / ultra-restricted (guest) in Slack. */
  isGuest?: boolean;
  /** The user's Slack workspace (team_id). */
  slackTeamId?: string | null;
}

/** A new kudos (kudos.value_id, the old templates' link, is never written). */
export interface NewKudos {
  giverId: string;
  recipientIds: string[];
  message: string;
  source: KudosSource;
  contextPermalink: string | null;
  /**
   * The Slack request that made it (the modal's view id, the slash command's trigger id).
   * Saving the same key again returns the first kudos and writes nothing (create_kudos_once()).
   */
  slackRequestKey?: string | null;
}

/** A saved kudos, and whether this call made it (false = its Slack request key was already used). */
export type SavedKudos = Kudos & { created: boolean };

export interface KudosQuery {
  /** Inclusive lower bound. */
  from?: Date;
  /** Exclusive upper bound. */
  to?: Date;
  /** Kudos given or received by this person. */
  personId?: string;
  /** Kudos this person received. */
  receivedBy?: string;
  /** Kudos this person gave. */
  givenBy?: string;
  limit?: number;
}

/** One person's kudos totals (person_kudos_counts()). */
export interface KudosCounts {
  received: number;
  given: number;
  /** Different people who gave them kudos. */
  givers: number;
}

/** The settings columns that say a cron already posted (week start / day, as YYYY-MM-DD). */
export type RunMarker = "lastRecapWeekStart" | "lastCelebrationsDate" | "lastSurveysDate" | "lastChallengesDate" | "lastQrDate" | "lastKudosReminderWeekStart" | "lastRequestsDigestWeekStart";

// ---------------------------------------------------------------------------
// Phase 2: points, prizes and redemptions
// ---------------------------------------------------------------------------

/** kudos_reorder_prizes()'s refusal: the list sent isn't the current prizes. */
export const PRIZE_ORDER_CHANGED_TEXT = "The prize list changed. Reload the page and try again";

/**
 * A points rule refused a write (not enough points, out of stock, points turned off…). The
 * message comes from the Postgres function (or MemoryStore's mirror of it) and is safe to show.
 */
export class PointsRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PointsRuleError";
  }
}

export interface LedgerQuery {
  /** Entries about this person (recipient / requester / adjusted). */
  personId?: string;
  /** give entries by this giver. */
  giverId?: string;
  kinds?: LedgerKind[];
  /** Inclusive. */
  from?: Date;
  /** Exclusive. */
  to?: Date;
  /** Newest first instead of oldest first (with `limit`: the latest entries). */
  newestFirst?: boolean;
  limit?: number;
  /** Skip this many (for exports read page by page). */
  offset?: number;
}

/** A person's balance, added up from the ledger (points_balances(); mirrors balanceOf()). */
export interface PointsBalanceRow {
  personId: string;
  earned: number;
  held: number;
  spent: number;
  available: number;
}

export interface NewKudosWithPoints extends NewKudos {
  /** Points for each recipient, aligned with recipientIds (0 = kudos only). */
  points: number[];
  /** For the allowance window (reset periods are local to it). */
  timeZone: string;
}

/** An admin's giving settings for one person (null = the company default). Keeps their last reset. */
export interface PersonGivingInput {
  personId: string;
  canGive: boolean | null;
  allowance: number | null;
  resetPeriod: AllowancePeriod | null;
}

/** The same adjustment for many people at once (adjust_points_bulk()): all of them, or none. */
export interface BulkAdjustmentInput {
  personIds: string[];
  /** Either sign, never zero; the same for everyone. */
  amount: number;
  reason: string;
  /** Admin email. */
  actor: string;
}

export const BULK_ADJUST_MAX = 1000;

/** An Admin > Points form's one-time key (a UUID made when the form renders). */
export const POINTS_REQUEST_KEY = /^[A-Za-z0-9-]{16,64}$/;
export const POINTS_FORM_OUT_OF_DATE = "This form is out of date. Reload the page and try again.";
export const POINTS_ALREADY_RECORDED = "Already recorded: this form was sent before, so nothing changed.";

export interface PointsAdjustmentInput {
  personId: string;
  /** Either sign, never zero. */
  amount: number;
  reason: string;
  /** Admin email. */
  actor: string;
}

export interface PrizeQuery {
  category?: PrizeCategory;
  /** Include unpublished and archived prizes (admin views). */
  includeHidden?: boolean;
}

/** Admin > Prizes switches (setPrizeFlags(); admins, through RLS). Left out = unchanged. */
export interface PrizeFlags {
  isPublished?: boolean;
  isArchived?: boolean;
  /** The Rewards home's Featured and new row (prizes.is_featured). */
  isFeatured?: boolean;
}

export interface DenominationInput {
  /** The row the form loaded this from (rows are matched by amount). */
  id?: string;
  valueCents: number;
  pointCost: number;
  isActive: boolean;
  /** Tremendous product id (null or left out = not mapped). */
  tremendousProductId?: string | null;
}

export interface VariantInput {
  /** The row the form loaded this from (rows are matched by size + color). */
  id?: string;
  size: string;
  color: string;
  stock: number;
  /** Stock shown when the form loaded; unchanged means "keep the current stock". */
  stockWas?: number;
  isActive: boolean;
}

export interface PrizeInput {
  type: PrizeType;
  category: PrizeCategory;
  name: string;
  description: string;
  brand: string | null;
  pointCost: number | null;
  stock: number | null;
  /** Custom prizes: stock shown when the form loaded; unchanged means "keep the current stock". */
  stockWas?: number | null;
  isPublished: boolean;
  /**
   * Its place in the list. Left out (the prize form no longer sends it): a new prize goes to the
   * end, an existing one keeps its place. The order is set with reorderPrizes().
   */
  sortOrder?: number | null;
  /** Gift cards. Existing denominations left out are deactivated (never deleted). */
  denominations: DenominationInput[];
  /** Apparel. Existing variants left out are deactivated (never deleted). */
  variants: VariantInput[];
  /** Gift cards: fixed amounts or any amount in a range (left out = keep what's saved). */
  amountMode?: AmountMode;
  amountMinCents?: number | null;
  amountMaxCents?: number | null;
  /** Any-amount gift cards: the Tremendous product (left out = keep). */
  tremendousProductId?: string | null;
  /** Asked when it's redeemed (left out = keep). */
  questions?: PrizeQuestion[];
  /** Things we ship: the kind of product (left out = keep; null = not set). */
  productType?: ProductType | null;
}

export interface PrizeImageInput {
  storagePath: string | null;
  url: string | null;
  alt: string;
}

export interface SavePrizeOptions {
  newId?: string;
  /** Photos to add after the existing ones, in the same transaction. */
  images?: PrizeImageInput[];
  /**
   * A new card from the Tremendous sync: its group, saved with it (kudos_add_catalog_gift_card(),
   * service role). Throws GiftCardGroupBlockedError, saving nothing, when that group is blocked now.
   */
  catalogGroup?: string;
}

/** The sync's new card isn't added: an admin blocked its group since the run was planned. */
export class GiftCardGroupBlockedError extends Error {
  constructor(group: string) {
    super(`The ${group} gift card group is blocked`);
    this.name = "GiftCardGroupBlockedError";
  }
}

/**
 * What the Tremendous catalog sync changes on a gift card it already has (left out = unchanged).
 * Never the publish switch, archive, points, amounts or place in the list.
 */
export interface CatalogGiftCardPatch {
  name?: string;
  brand?: string;
  description?: string;
  /** Any-amount cards only: a range Tremendous no longer sells is reset to one it does. */
  amountMinCents?: number;
  amountMaxCents?: number;
  giftCardGroup?: string | null;
  /** The catalog picture: replaces the URL picture `replaceId`, or (null) is added while the card has none. */
  image?: { replaceId: string | null; url: string; alt: string };
  /** Shows a card the sync hid again, in the same step as the rest (so never with an old range). */
  showAgain?: true;
  /** Hides it from the shop (stock_hidden): its product is gone from Tremendous, or its range can't be sold. */
  hide?: true;
  /** Only while the card still sells this product in this mode (an admin may have changed it since the plan). */
  expect?: { productId: string; amountMode: "fixed" | "any" };
}

/** The database's cap on a gift-card amount (prize_denominations.value_cents): $1,000,000. */
export const MAX_DENOMINATION_CENTS = 100_000_000;

/** A Requests row includes just its requester's name, prize type and chosen denomination. */
export interface RequestListRow {
  redemption: Pick<Redemption,
    "id" | "status" | "decidedBy" | "requestedAt" | "prizeName" | "optionLabel" | "answers" | "points" |
    "denominationId" | "variantId" | "valueCents" | "provider" | "providerStatus" | "providerRef" | "tremendousProductId"
  > & { prizeType?: PrizeType };
  name: string;
  prize: Pick<Prize, "type" | "denominations"> | undefined;
}

export interface RedemptionQuery {
  /** Only these redemptions. */
  ids?: string[];
  personId?: string;
  statuses?: RedemptionStatus[];
  /** Requested at or after. */
  from?: Date;
  limit?: number;
}

export interface NewRedemption {
  personId: string;
  prizeId: string;
  denominationId: string | null;
  variantId: string | null;
  shipping: ShippingAddress | null;
  /** The checkout page's one-time key: sending it again returns the first redemption. */
  requestKey?: string | null;
  /** Any-amount gift cards: dollars, at most 2 decimals (priced on the server). */
  amount?: number | null;
  /** Answers to the prize's questions. */
  answers?: RedemptionAnswer[] | null;
  /** "Update my saved address with these details" (a first address is saved without it). */
  saveAddress?: boolean;
}

/** What a checkout made: the redemption, and whether this call created it (false = a repeat). */
export interface PlacedRedemption {
  redemption: Redemption;
  created: boolean;
  /** This order saved or updated their address. */
  addressSaved: boolean;
}

/** Which order: a request or a direct gift. */
export interface OrderRef {
  kind: OrderKind;
  id: string;
}

/** The claimant's purchase (kudos_record_purchase()). */
export interface PurchaseInput extends OrderRef {
  /** The store actually used. */
  retailer: string;
  orderNumber: string;
  /** What we paid, in cents (tax and shipping included). */
  actualPaidCents: number;
  /** They saw that it costs more than its points are worth. */
  overPriceOk: boolean;
  /** For the order's status link, if it has none yet (newStatusToken()). */
  token: string;
  /** The claimant's email. */
  actor: string;
}

export interface PurchaseResult {
  /** This call moved it to ordered. */
  ordered: boolean;
  /** This call saved the purchase. */
  recorded: boolean;
  /** The saved purchase (an earlier one when it was already bought); null while a warning waits. */
  order: GiftOrder | null;
  /** Not saved: it costs this much more than its points are worth, and nobody acknowledged it. */
  overCents: number | null;
  redemption: Redemption | null;
  gift: DirectGift | null;
}

/** A review step's record (kudos_address_checks): hashes, never the address. */
export interface AddressCheck {
  id: string;
  checkedBy: string;
  enteredHash: string;
  enteredStatus: AddressValidation;
  suggestedHash: string | null;
  createdAt: Date;
}

/** Same prize and option again within this long (another tab) is refused. */
export const DUPLICATE_REQUEST_WINDOW_MS = 60_000;

export const DUPLICATE_REQUEST_MESSAGE = "You asked for this same prize less than a minute ago, so we didn't place it twice. Check My redemptions";

export interface RedemptionTransitionInput {
  redemptionId: string;
  to: RedemptionStatus;
  /** Admin email. */
  actor: string;
  note?: string | null;
  trackingUrl?: string | null;
  /** Gift cards only. Stored apart from the redemption; never logged. */
  giftCardCode?: string | null;
  providerRef?: string | null;
}

/** Approve or decline a request that's still waiting (kudos_act_on_redemption()). */
export interface RedemptionActInput {
  redemptionId: string;
  action: "approve" | "decline";
  /** Admin email (or the auto-approver's name). */
  actor: string;
  /** The admin's person row, when known (Slack mentions them). */
  actorPersonId?: string | null;
  note?: string | null;
}

/** What an approve / decline did: acted = false when it was no longer requested (nothing changed). */
export interface RedemptionActResult {
  acted: boolean;
  redemption: Redemption;
}

/** What a cancel did: cancelled = false when it was no longer requested (nothing changed). */
export interface RedemptionCancelResult {
  cancelled: boolean;
  redemption: Redemption;
}

/** A Slack message Kudos posted to admins about a request (so it can be updated later). */
export interface RedemptionAdminMessage {
  redemptionId: string;
  channel: string;
  ts: string;
}

/** What one low-balance reading means (kudos_low_balance_check()). */
export type LowBalanceCheck = "off" | "ok" | "alert" | "below" | "rearmed";

/** One reading's result, and (only with "alert") the claim it wrote, to give back if nobody was told. */
export interface LowBalanceReading {
  check: LowBalanceCheck;
  claimedAt: Date | null;
}

/** The state of a vendor order on an approved or ordered redemption (never points or status). */
export interface ProviderAttemptInput {
  redemptionId: string;
  provider: Exclude<Redemption["provider"], "manual">;
  status: ProviderOrderStatus;
  /** The vendor's order id, when known (an empty value keeps the saved one). */
  providerRef: string | null;
  /** Why it failed, or the vendor's waiting state. Never a key, link or code. */
  message: string | null;
}

// ---------------------------------------------------------------------------
// Round 1: the premium gift shelf (admin-only data)
// ---------------------------------------------------------------------------

/** The Gift shelf's buying details (prize_sourcing). Price checks set the current cost and stock. */
export interface PrizeSourcingInput {
  prizeId: string;
  buyUrl: string | null;
  supplier: string | null;
  /** Another store (https, never Amazon); left out = keep it as it is. */
  backupBuyUrl?: string | null;
  backupSupplier?: string | null;
  buyNote: string | null;
  tier: string | null;
  compareCoins: number | null;
  notes: string | null;
  /** Admin email. */
  actor: string;
}

/** One price check (kudos_record_price_check()). */
export interface PriceCheckInput {
  prizeId: string;
  /** The price seen, in cents (null: none to see, e.g. out of stock). */
  observedCents: number | null;
  /** The regular price, when the check saw one (a price seen off sale counts as regular). */
  regularCents: number | null;
  stockStatus: StockStatus;
  onSale: boolean;
  source: string | null;
  checkedBy: "admin" | "bot";
  /** Admin email or the bot's name. */
  actor: string | null;
  note: string | null;
}

export interface PriceCheckResult {
  check: PriceCheck;
  /** A review it opened (the points or a big move), or null. */
  review: PriceReview | null;
  /** Hidden from the shop after the check (out of stock or discontinued). */
  hidden: boolean;
}

/** What the daily check saw on a gift's buy page (kudos_record_bot_check()). */
export interface BotPriceCheckInput {
  prizeId: string;
  /** manual: the page couldn't be read; `note` says why, and nothing else is saved from it. */
  result: "ok" | "manual";
  observedCents: number | null;
  regularCents: number | null;
  /** unknown: the page didn't say (the saved stock stays as it is). */
  stockStatus: StockStatus;
  onSale: boolean;
  /** Shipping the page showed, in cents (0 = free); null when it showed none. */
  shippingCents: number | null;
  /** The page's address. */
  source: string | null;
  note: string | null;
}

export interface BotPriceCheckResult extends PriceCheckResult {
  /** Shipping moved enough to flag it for an admin. */
  shippingChanged: boolean;
}

/** Shipped, or the tracking corrected (kudos_ship_order()): the three replace what was there, as a set. */
export interface ShipOrderInput extends OrderRef {
  carrier: Carrier;
  trackingNumber: string | null;
  trackingUrl: string | null;
  actor: string;
}

/** Whose curated GIFs: a kudos type's, or the pool for the bot's own posts. */
export type GifOwner = { kind: "type"; typeId: string } | { kind: "announcement" };

/** At most this many curated GIFs per type, and in the bot posts' pool (the database checks too). */
export const MAX_CURATED_GIFS = 12;
export const MAX_ANNOUNCEMENT_GIFS = 24;

/** What the kudos type editor saves (kudos_types + its messages, in one transaction: kudos_save_type()). */
export interface KudosTypeSave {
  title: string;
  color: string;
  permission: KudosType["permission"];
  isActive: boolean;
  emoji: string;
  gifKeywords: string;
  /** 1–5 whole messages, in order; they replace the type's messages. */
  messages: string[];
  /** A new image: a Storage path (kudos-type-images) or a URL; left out = keep the current one. */
  image?: { path: string | null; url: string | null };
  /** Admin email (new types). */
  actor: string;
}

/** An admin's direct gift (kudos_create_direct_gift()): no points; with an address, or the recipient confirms it in Slack. */
export interface DirectGiftInput {
  personId: string;
  prizeId: string;
  /** Null: DM them to confirm their address. */
  shipping: ConfirmedDelivery | null;
  note: string | null;
  /** Admin email. */
  actor: string;
  actorPersonId: string | null;
  /** The form's one-time key (the same key again returns the first gift). */
  requestKey: string;
}

// ---------------------------------------------------------------------------
// Surveys
// ---------------------------------------------------------------------------

/** The surveys settings any signed-in teammate may read (kudos_surveys_config()). */
export interface SurveysConfig {
  surveysEnabled: boolean;
  minResponses: number;
}

export interface SurveyRoundQuery {
  ids?: string[];
  surveyIds?: string[];
  /** Only rounds not closed yet (closed_at is null; one past its close may still be listed until the cron closes it). */
  unclosed?: boolean;
  /** Newest first, at most this many. */
  limit?: number;
}

/** A finished survey form (kudos_submit_survey_response()). */
export interface SurveySubmission {
  roundId: string;
  /** Matched on the server (Slack's signature, the signed-in email), never from the browser. */
  personId: string;
  /** By question id; null = left blank (forms send every question they showed, so a stale form is refused). */
  answers: Record<string, SurveyAnswerValue | null>;
  /** The form's one-time key (a Slack view id, or the site form's key). Kept on the completion only. */
  requestKey: string;
}

/** submitted = false: they had already answered (nothing written, no second reward). */
export interface SurveySubmitResult {
  submitted: boolean;
  rewardPoints: number;
}

// ---------------------------------------------------------------------------
// Groups, spot awards and challenges
// ---------------------------------------------------------------------------

/** What the group editor saves (kudos_save_group()). memberIds left out = keep the members. */
export interface GroupInput {
  name: string;
  memberIds?: string[];
  /** Admin email (new groups). */
  actor?: string;
}

export interface AwardGrantQuery {
  ids?: string[];
  awardIds?: string[];
  recipientId?: string;
  giverId?: string;
  /** Given at or after. */
  from?: Date;
  /** Given before. */
  to?: Date;
  /** Newest first, at most this many. */
  limit?: number;
}

/** Give an award (kudos_give_award(), service role, after the giver was matched on the server). */
export interface GiveAwardInput {
  awardId: string;
  /** Matched on the server (Slack's signature, the signed-in email), never from the browser. */
  giverId: string;
  recipientId: string;
  /** Plain text (escaped when posted to Slack). */
  message: string;
  /** The form's one-time key (a Slack view id, or the site form's key). */
  requestKey: string;
  /** KUDOS_TIMEZONE: the budget's periods. */
  timeZone: string;
}

/** given = false: the same form was sent before (nothing written); `grant` is the first one. */
export interface GiveAwardResult {
  given: boolean;
  grant: AwardGrant;
  /** How many more can be given this period after this one (null = no limit). */
  budgetLeft: number | null;
}

export interface ChallengeQuery {
  ids?: string[];
  statuses?: ChallengeStatus[];
}

export interface ClaimQuery {
  ids?: string[];
  challengeIds?: string[];
  personId?: string;
  statuses?: ClaimStatus[];
  /** Reviewed at or after / before (approved and rejected claims). */
  reviewedFrom?: Date;
  reviewedTo?: Date;
  /** Newest first, at most this many. */
  limit?: number;
}

/** A claim (kudos_submit_challenge_claim(), service role, after the person was matched on the server). */
export interface ClaimSubmission {
  challengeId: string;
  personId: string;
  note: string;
  evidenceUrl: string | null;
  /** A file the server uploaded for this person (claims/<their id>/...). */
  evidencePath: string | null;
  evidenceName: string | null;
  /** The form's one-time key (a Slack view id, or the site form's key). */
  requestKey: string;
}

/** Approve or reject a submitted claim (kudos_review_challenge_claim()). */
export interface ClaimReviewInput {
  claimId: string;
  /** The reviewing admin's person row (checked again in the database; never the claimant). */
  adminPersonId: string;
  decision: "approve" | "reject";
  /** Why it was rejected (required), or a note on an approval. */
  note: string | null;
  /** The admin's email (or name). */
  actor: string;
}

/** A Slack DM Kudos sent an admin about a claim (so it can be redrawn after a review). */
export interface ClaimAdminMessage {
  claimId: string;
  channel: string;
  ts: string;
}

/**
 * Everything the app reads and writes. Implemented by SupabaseStore (production) and
 * MemoryStore (tests and local demo mode).
 */
/** What the public QR form sends (after the token resolved and every abuse check passed). */
export interface QrSubmission {
  codeId: string;
  /** The mode the form was made for (a code switched since refuses it). */
  mode: QrMode;
  /** The form token's nonce: the same form again returns what the first one made. */
  requestKey: string;
  /** HMAC of the client's IP (never the IP). */
  clientHash: string;
  recipientIds: string[];
  /** Plain text, already cleaned (cleanMessage()). */
  message: string;
  /** Internal: the signed-in teammate (matched on the server, never from the browser). */
  giverId?: string | null;
  /** External: the visitor's name, organization and email (cleaned). */
  name?: string;
  org?: string | null;
  email?: string | null;
  /** KUDOS_TIMEZONE. */
  timeZone: string;
}

export type QrSubmitResult =
  /** An unmoderated internal code: the kudos (source "qr", no points). */
  | { kind: "kudos"; created: boolean; kudos: Kudos }
  /** Waiting for a moderator. */
  | { kind: "recognition"; created: boolean; recognition: QrRecognition };

export interface QrRecognitionQuery {
  ids?: string[];
  statuses?: QrRecognitionStatus[];
  /** Sent before (the daily run's untold ones). */
  createdBefore?: Date;
  createdAfter?: Date;
  /** Decided in [moderatedAfter, moderatedBefore] (the daily run's reposts of approved notes). */
  moderatedAfter?: Date;
  moderatedBefore?: Date;
  /** Newest first, at most this many (oldest first with `oldestFirst`). */
  limit?: number;
  oldestFirst?: boolean;
}

export interface QrModerationInput {
  recognitionId: string;
  /** The moderating admin's person row (checked again in the database; never the teammate who sent it). */
  adminPersonId: string;
  decision: "approve" | "reject" | "spam";
  note: string | null;
  /** The admin's email (or name). */
  actor: string;
  /** KUDOS_TIMEZONE (an approved teammate's note becomes a kudos). */
  timeZone: string;
}

export interface QrAdminMessage {
  recognitionId: string;
  channel: string;
  ts: string;
}

/** A change to someone's celebration opt-outs (left out = keep). */
export interface CelebrationPrefsPatch {
  birthdayPost?: boolean;
  anniversaryPost?: boolean;
}

/** One celebration reward to pay (kudos_grant_celebration_reward(), service role, the daily cron only). */
export interface CelebrationRewardInput {
  personId: string;
  kind: CelebrationKind;
  /** The calendar year it is in KUDOS_TIMEZONE on the day. */
  year: number;
  points: number;
}

/**
 * What a reward call did: granted, or why not (points_off, no_points, not_counted, no_date, or
 * already: this person was paid for this kind this year; rewardId is the first one).
 */
export interface CelebrationRewardResult {
  granted: boolean;
  reason?: "points_off" | "no_points" | "not_counted" | "no_date" | "already";
  rewardId?: string;
  ledgerId?: string;
  points?: number;
}

/** What the segment editor saves (kudos_save_segment()). */
export interface SegmentInput {
  name: string;
  groupIds: string[];
  includeInactive: boolean;
  /** Admin email (new segments). */
  actor?: string;
}

/** One report download (kudos_log_export(), service role after assertAdmin()): never row data. */
export interface ExportLogInput {
  adminId: string | null;
  adminEmail: string;
  datasets: ExportDataset[];
  format: ExportFormat;
  range: "4w" | "3m" | "6m" | "12m" | "all" | "custom" | null;
  /** YYYY-MM-DD (inclusive), local to KUDOS_TIMEZONE. */
  from: string | null;
  /** YYYY-MM-DD (inclusive), local to KUDOS_TIMEZONE. */
  to: string | null;
  segmentId: string | null;
  groupIds: string[];
  rowCount: number;
}

// ---------------------------------------------------------------------------
// Kudos Coach connector
// ---------------------------------------------------------------------------

export interface NewBotTokenInput {
  name: string;
  /** The token's first characters (tokenDisplayPrefix()). */
  prefix: string;
  /** SHA-256 of the token, hex. */
  hash: string;
  scopes: BotScope[];
  /** Admin email. */
  actor: string;
}

/** What kudos_bot_auth() says about a token hash. */
export interface BotAuth {
  id: string;
  name: string;
  scopes: BotScope[];
  /** The stored hash, compared again in constant time by the route. */
  tokenHash: string;
  revoked: boolean;
}

export interface BotCallInput {
  /** Null: no valid token. */
  tokenId: string | null;
  tool: string;
  outcome: BotCallOutcome;
  summary: string;
  durationMs: number;
}

/** A draft as the bot sends it (already checked by checkDraftInput()). */
export interface CoachDraftInput {
  kind: CoachDraftKind;
  title: string | null;
  body: string;
  /** Announcements only (already checked: checkGifUrl()). */
  gifUrl: string | null;
  audiencePersonIds: string[];
  audienceGroupIds: string[];
  suggestedPoints: number | null;
  awardId: string | null;
  proposedDate: string | null;
  /** Announcements only: the bot's suggested time (already checked: from now to a year ahead). */
  proposedSendAt?: Date | null;
  rationale: string | null;
  idempotencyKey: string | null;
}

/** Why a schedule change didn't happen ("by": who decided, is posting it, or set the schedule). */
export type CoachScheduleRefusal = "decided" | "busy" | "uncertain" | "scheduled" | "not_scheduled";

/** What kudos_coach_schedule_post() / _reschedule_post() answer. */
export interface CoachScheduleResult {
  scheduled: boolean;
  reason: CoachScheduleRefusal | null;
  status: CoachDraftStatus;
  by: string | null;
  scheduledFor: Date | null;
}

/** One due scheduled announcement the cron claimed (kudos_coach_claim_scheduled()). */
export interface ScheduledCoachClaim {
  id: string;
  attempt: string;
  scheduledFor: Date;
  scheduledBy: string;
}

/** What an admin may change on a waiting draft. */
export type CoachDraftPatch = Pick<CoachDraftInput, "title" | "body" | "gifUrl" | "audiencePersonIds" | "audienceGroupIds" | "suggestedPoints">;

/** A custom special date to save. */
export interface SpecialDateSave {
  name: string;
  month: number;
  day: number;
  year: number | null;
  recurringYearly: boolean;
  note: string | null;
  /** Admin email (new dates). */
  actor: string;
}

export interface KudosStore {
  /** Everyone in the directory (all pages). */
  listPeople(): Promise<Person[]>;
  /** One person by id (use this instead of searching listPeople()). */
  getPerson(id: string): Promise<Person | null>;
  getPeopleBySlackIds(slackUserIds: string[]): Promise<Person[]>;
  getPersonByEmail(email: string): Promise<Person | null>;
  /**
   * Insert or update by Slack id, in one locked step (upsert_person_from_slack()). Links an
   * existing row with the same email only if it's a placeholder with no history. `create: false`
   * only updates someone already there (person null when there's no one).
   */
  upsertPersonFromSlack(input: SlackPersonInput, options?: { create?: boolean }): Promise<{ person: Person | null; created: boolean }>;

  /** Saves the kudos and its recipients atomically (once per Slack request key). */
  insertKudos(input: NewKudos): Promise<SavedKudos>;
  /** The kudos a Slack request already made, if any. */
  findKudosBySlackRequestKey(key: string): Promise<Kudos | null>;
  /** True the first time a Slack Events API event id is seen (claim_slack_event()); false for a retry. */
  claimSlackEvent(eventId: string): Promise<boolean>;
  /** Gives a claim back when the work it guarded failed, so a retry can do it (service role only). */
  releaseSlackEvent(eventId: string): Promise<void>;
  setKudosSlackMessage(kudosId: string, channelId: string, ts: string): Promise<void>;
  /** Newest first. */
  listKudos(query?: KudosQuery): Promise<Kudos[]>;
  /** How many kudos a person received and gave (without loading them). */
  kudosCounts(personId: string): Promise<KudosCounts>;

  /** Admins and the service role (RLS: admins only). `personId`: just that person's dates. */
  listCelebrations(query?: { personId?: string }): Promise<CelebrationDate[]>;
  /** Admins and Admin > People only: a birthday's year is refused (kudos_celebrations_birthday_no_year_check). */
  setCelebration(input: CelebrationDate): Promise<void>;
  /** Saves many dates in one statement: all of them or none (the CSV import). */
  setCelebrations(inputs: CelebrationDate[]): Promise<void>;
  clearCelebration(personId: string, kind: CelebrationKind): Promise<void>;
  /** Everyone's opt-outs that differ from the default (admins and the service role; a member's session reads their own). */
  listCelebrationPrefs(): Promise<CelebrationPrefs[]>;
  /** One person's opt-outs (both on when they never changed them). */
  getCelebrationPrefs(personId: string): Promise<CelebrationPrefs>;
  /** The signed-in teammate's own birthday, start-date flag and switches (kudos_my_celebrations()); null when they aren't a counted teammate. */
  getMyCelebrations(): Promise<MyCelebrations | null>;
  /** The signed-in teammate sets their own birthday (kudos_set_my_birthday(); month and day only). Throws PointsRuleError with the reason. */
  setMyBirthday(month: number, day: number): Promise<void>;
  /** The signed-in teammate clears their own birthday (kudos_clear_my_birthday()). */
  clearMyBirthday(): Promise<void>;
  /** The signed-in teammate's own switches (kudos_set_my_celebration_prefs()). */
  setMyCelebrationPrefs(patch: CelebrationPrefsPatch): Promise<CelebrationPrefs>;
  /** A known teammate's switches (kudos_set_celebration_prefs_for(); service role, after Slack's signature check). */
  setCelebrationPrefsFor(personId: string, patch: CelebrationPrefsPatch): Promise<CelebrationPrefs>;
  /** Pays one celebration reward, at most once per person, kind and year (kudos_grant_celebration_reward(); service role). */
  grantCelebrationReward(input: CelebrationRewardInput): Promise<CelebrationRewardResult>;
  /** Celebration rewards paid (admins; a member's session reads their own). */
  listCelebrationRewards(query?: { ids?: string[]; personId?: string }): Promise<CelebrationReward[]>;
  /** Records a day whose post went out and who it owed (once; false when it was already recorded). Service role. */
  recordCelebrationDay(input: { day: string; due: CelebrationDue[] }): Promise<boolean>;
  /** Days recorded on or after `since` (YYYY-MM-DD), oldest first. */
  listCelebrationDays(query: { since: string }): Promise<CelebrationDay[]>;
  /** This week's reminder DM rows: sent, or claimed and not sent yet. */
  listReminderDms(weekStart: string): Promise<{ personId: string; sent: boolean }[]>;
  /**
   * Claims one person's reminder DM for the week with a 5-minute lease (kudos_claim_reminder_dm()):
   * true when this call holds it (no row yet, or an unsent one whose lease ran out). Service role.
   */
  claimReminderDm(weekStart: string, personId: string): Promise<boolean>;
  /** The DM went out: it's never sent again. Service role. */
  markReminderDmSent(weekStart: string, personId: string): Promise<void>;
  /** Slack refused the DM: its lease ends now, so a later run sends it. Service role. */
  releaseReminderDm(weekStart: string, personId: string): Promise<void>;

  getSettings(): Promise<Settings>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
  /**
   * Claims a cron run before it posts (a conditional update of the marker): true for the one run
   * that moved the marker to `key`, false if it was already there (another run has it).
   */
  claimRunMarker(marker: RunMarker, key: string): Promise<boolean>;
  /** Gives a claim back when posting failed: the marker returns to `previous`, if it's still `key`. */
  releaseRunMarker(marker: RunMarker, key: string, previous: string | null): Promise<void>;

  // Points. Writes go through the service-role Postgres functions (transactional).
  /** Points settings any signed-in teammate may read. */
  getPointsConfig(): Promise<PointsConfig>;
  /** Oldest first. With a member's session, RLS limits this to their own entries. */
  listLedger(query?: LedgerQuery): Promise<LedgerEntry[]>;
  /** Every person's balance, added up in the database. With a member's session, RLS limits it to their own. */
  pointsBalances(): Promise<PointsBalanceRow[]>;
  /** Points received in kudos per person (totals only), most first. */
  pointsLeaderboard(query: { from?: Date; to?: Date; limit: number }): Promise<LeaderboardRow[]>;
  /** Saves the kudos, its recipients and the give entries atomically, within the allowance (once per Slack request key). */
  insertKudosWithPoints(input: NewKudosWithPoints): Promise<SavedKudos>;
  adjustPoints(input: PointsAdjustmentInput): Promise<LedgerEntry>;
  /** "Adjust points" once per form (adjust_points_once()): a repeat of the key returns the first entry, created = false. */
  adjustPointsOnce(input: PointsAdjustmentInput & { requestKey: string }): Promise<{ created: boolean; entry: LedgerEntry }>;
  /** One adjust entry per person, in one transaction; throws PointsRuleError and writes nothing if anyone fails. */
  adjustPointsBulk(input: BulkAdjustmentInput): Promise<LedgerEntry[]>;
  /** "Give points" (bulk) once per form (adjust_points_bulk_once()): a repeat returns the first entries, created = false. */
  adjustPointsBulkOnce(input: BulkAdjustmentInput & { requestKey: string }): Promise<{ created: boolean; entries: LedgerEntry[] }>;
  /**
   * The owners: every email in admin_allowlist (lowercase), the only list of owners (allowlist.ts).
   * Row level security shows the table to admins only, so the app reads it with the service role
   * (getOwnerReader()) or with a store that already is the service role (Slack, crons).
   */
  listOwnerEmails(): Promise<string[]>;
  /** A person's own giving settings (null = all defaults). With a member's session, RLS allows their own only. */
  getPersonGiving(personId: string): Promise<PersonGiving | null>;
  /** Everyone's own giving settings (admins). */
  listPersonGiving(): Promise<PersonGiving[]>;
  /** Saves a person's giving settings (super admins and owners); their last reset and role are kept. */
  savePersonGiving(input: PersonGivingInput): Promise<PersonGiving>;
  /** Sets a person's role (super admins and owners); everything else in their row is kept. */
  setRole(personId: string, role: KudosRole): Promise<PersonGiving>;
  /** Starts a fresh allowance now for one person, or for everyone (null). Points already given stay given. */
  resetAllowances(personId: string | null): Promise<void>;

  // Prize catalogue (admins write through RLS).
  /** Shop order (sort order, then name). Published, unarchived prizes unless includeHidden. */
  listPrizes(query?: PrizeQuery): Promise<Prize[]>;
  getPrize(id: string): Promise<Prize | null>;
  /**
   * Creates (id null) or updates a prize with its denominations, variants and any new photos, all
   * in one transaction (save_prize(); service role only). `newId` picks a new prize's id (so its
   * photos can be uploaded under it first).
   */
  savePrize(id: string | null, input: PrizeInput, options?: SavePrizeOptions): Promise<Prize>;
  setPrizeFlags(id: string, flags: PrizeFlags): Promise<void>;
  /** The Gift shelf's product type (admins, through RLS; the prize form saves it with savePrize()). */
  setProductType(id: string, productType: ProductType | null): Promise<void>;
  /**
   * Admin > Prizes drag and drop: saves the whole order at once (kudos_reorder_prizes(), admins
   * only, through RLS). `ids` must be exactly the prizes that aren't archived, each once, in their
   * new order; they get 0..n-1 and archived prizes follow. Anything else is refused with
   * PRIZE_ORDER_CHANGED_TEXT and nothing changes.
   */
  reorderPrizes(ids: readonly string[]): Promise<void>;
  /**
   * Tremendous catalog sync (service role, after the cron secret or assertSuperAdmin()): updates
   * one gift card's catalog details, or hides it / shows it again, only while it is a gift card
   * that isn't archived and (with `expect`) still sells the planned product (false = it was left
   * alone). Never changes whether it's published, its points, amounts or order.
   */
  updateCatalogGiftCard(prizeId: string, patch: CatalogGiftCardPatch): Promise<boolean>;
  /**
   * Blocks or unblocks a gift card group (kudos_set_gift_card_group_block(), service role, after
   * assertAdmin()). Blocking also archives its cards; unblocking restores none.
   */
  setGiftCardGroupBlock(group: string, blocked: boolean): Promise<{ changed: boolean; archived: number }>;
  addPrizeImage(prizeId: string, image: PrizeImageInput): Promise<PrizeImage>;
  removePrizeImage(imageId: string): Promise<void>;
  /** Uploads to the kudos-prize-images Storage bucket (admins only). */
  uploadPrizeImage(path: string, data: Blob, contentType: string, options?: { upsert?: boolean }): Promise<void>;
  /** Displayable URL per image id: short-lived signed URLs for Storage, the URL itself otherwise. */
  prizeImageUrls(images: PrizeImage[]): Promise<Map<string, string>>;
  /**
   * Admin > Prizes gallery (admins only, through RLS): saves one prize's photo order, `ids` getting
   * sort_order 0..n-1 (the first is the cover). `ids` must be exactly that prize's photos, each
   * once; anything else (an id of another prize, a photo added or removed meanwhile) is refused
   * with PHOTO_ORDER_CHANGED_TEXT and nothing changes.
   */
  reorderPrizeImages(prizeId: string, ids: readonly string[]): Promise<void>;
  /** A photo's alt text (admins only). Refused (PointsRuleError) when the photo isn't this prize's. */
  setPrizeImageAlt(prizeId: string, imageId: string, alt: string): Promise<void>;
  /** Removes these photos of this prize (rows only; ids of another prize are left alone). */
  removePrizeImages(prizeId: string, imageIds: readonly string[]): Promise<void>;
  /**
   * Adds photos after a prize's existing ones, in order, in one insert (admins only). Returns them
   * with their sort_order.
   */
  addPrizeImages(prizeId: string, images: readonly PrizeImageInput[]): Promise<PrizeImage[]>;
  /**
   * Deletes kudos-prize-images objects under `prizes/<prizeId>/` that no prize_images row uses
   * any more (a duplicated prize may share an object, so those stay). Admins only.
   */
  removeUnusedPrizeImageObjects(prizeId: string, paths: readonly string[]): Promise<void>;
  /** Which of these kudos-prize-images paths any prize_images row (of any prize) uses. */
  usedPrizeImagePaths(paths: readonly string[]): Promise<Set<string>>;
  /** The photo import's description write (admins only, through RLS): only that prize's description. */
  setPrizeDescription(prizeId: string, description: string): Promise<void>;

  // Redemptions. Writes go through the service-role Postgres functions (transactional).
  /** Newest first. */
  listRedemptions(query?: RedemptionQuery): Promise<Redemption[]>;
  listRequestRows(statuses?: readonly RedemptionStatus[]): Promise<RequestListRow[]>;
  countRedemptions(statuses: readonly RedemptionStatus[]): Promise<number>;
  /** Just the fields behind the sidebar count. No shipping addresses, notes or order details. */
  listRequestStates(statuses: readonly RedemptionStatus[]): Promise<Pick<Redemption, "status" | "provider" | "providerStatus">[]>;
  getRedemption(id: string): Promise<Redemption | null>;
  /** Checks the option, reserves stock and holds the points, or throws PointsRuleError. */
  requestRedemption(input: NewRedemption): Promise<Redemption>;
  /**
   * The checkout: like requestRedemption, once per key (request_redemption_once()). A repeat of
   * the key returns the first redemption with created = false, so nothing runs twice.
   */
  placeRedemption(input: NewRedemption & { requestKey: string }): Promise<PlacedRedemption>;
  /** Approve / decline (releases) / ordered (spends) / shipped / delivered, or throws PointsRuleError. */
  transitionRedemption(input: RedemptionTransitionInput): Promise<Redemption>;
  /**
   * "Mark redeemed" for a custom prize or donation (redeem_redemption()): ordered (one spend)
   * then delivered in one transaction. Already delivered: returned unchanged with
   * `redeemed: false`, nothing spent.
   */
  redeemRedemption(input: { redemptionId: string; actor: string; providerRef?: string | null }): Promise<{ redeemed: boolean; redemption: Redemption }>;
  /** Saves a vendor attempt (pending / placed / failed) without touching points or status. */
  recordProviderAttempt(input: ProviderAttemptInput): Promise<Redemption>;
  /**
   * Marks a vendor attempt as in flight, only if the vendor status is still `expectedStatus`
   * (claim_redemption_provider(), compare-and-set): of two clicks at once, one wins and the
   * other gets a PointsRuleError saying it's already in progress.
   */
  claimProviderAttempt(input: { redemptionId: string; provider: ProviderAttemptInput["provider"]; expectedStatus: ProviderOrderStatus | null; message: string }): Promise<Redemption>;
  /** The requester and admins only (RLS). */
  getGiftCardCode(redemptionId: string): Promise<string | null>;

  // Slack approvals (service role).
  /**
   * Approve or decline a request still waiting, under a row lock (kudos_act_on_redemption()): of
   * two admins at once, one acts and the other gets acted = false with the row as it is now.
   */
  actOnRedemption(input: RedemptionActInput): Promise<RedemptionActResult>;
  /**
   * The requester cancels their own waiting request (kudos_cancel_redemption_for(); service role).
   * `personId` is who the server matched: the web's signed-in teammate, or Slack's verified user.
   */
  cancelRedemptionFor(input: { redemptionId: string; personId: string }): Promise<RedemptionCancelResult>;
  /** Remembers a Slack message posted to admins about a request (one per channel; a repeat keeps the first). */
  saveAdminMessage(message: RedemptionAdminMessage): Promise<void>;
  /** The Slack messages admins got about a request. */
  listAdminMessages(redemptionId: string): Promise<RedemptionAdminMessage[]>;
  /** Everyone's saved request notification settings (no row = all on). */
  listNotificationPrefs(): Promise<NotificationPrefs[]>;
  /** One person's request notification settings (the defaults, all on, when nothing is saved). */
  getNotificationPrefs(personId: string): Promise<NotificationPrefs>;
  /**
   * Saves one person's request notification settings (service role, for the signed-in person the
   * server matched; never a person id from the browser). A digest switch left out stays as it is.
   */
  saveNotificationPrefs(input: { personId: string; requestSlack: boolean; requestEmail: boolean; requestDigest?: boolean }): Promise<NotificationPrefs>;
  /**
   * Claims a request's reminder for this stage with a 10-minute lease (kudos_claim_request_reminder()):
   * true when this call holds it (no row yet, or an unsent one whose lease ran out).
   */
  claimRequestReminder(redemptionId: string, stage: RequestReminderStage): Promise<boolean>;
  /** Marks a claimed reminder sent: it's never claimed again. */
  markRequestReminderSent(redemptionId: string, stage: RequestReminderStage): Promise<void>;
  /** Gives an unsent reminder's lease back at once (it reached nobody), so the next run tries again. */
  releaseRequestReminder(redemptionId: string, stage: RequestReminderStage): Promise<void>;
  /** Records a Tremendous balance reading against the low-balance threshold (kudos_low_balance_check()). */
  checkLowBalance(balance: number): Promise<LowBalanceReading>;
  /** Re-arms the alert only if it's still the claim made at `claimedAt` (nobody could be told). */
  releaseLowBalanceAlert(claimedAt: Date): Promise<void>;

  // Premium gift shelf. Admin-only data (RLS: admins only); the admin's own store reads it and saves
  // the buying details, prices and sales; checks, reviews and orders go through the service-role
  // functions after assertAdmin(). Never sent to member pages, Slack member views or member JSON.
  /** Every gift's buying details (admins). */
  listPrizeSourcing(): Promise<PrizeSourcing[]>;
  getPrizeSourcing(prizeId: string): Promise<PrizeSourcing | null>;
  /** Saves the buying details (insert or update). The regular cost and the points reason go through setRegularCost() / setGiftPoints(); current cost, stock and last checked through price checks. */
  savePrizeSourcing(input: PrizeSourcingInput): Promise<PrizeSourcing>;
  /**
   * An admin's points for a premium gift (kudos_set_gift_points(), service role): one locked step
   * that keeps a running sale below them (clears an ended one), supersedes a waiting price review
   * and saves the reason (null = the suggestion).
   */
  setGiftPoints(input: { prizeId: string; points: number; reason: string | null; actor: string }): Promise<void>;
  /** An admin's regular cost (kudos_set_regular_cost(), service role): a change supersedes a waiting review. */
  setRegularCost(input: { prizeId: string; cents: number | null; actor: string }): Promise<{ changed: boolean }>;
  /** Starts, changes or ends (null) a premium gift's sale. */
  setPrizeSale(prizeId: string, sale: { salePointCost: number | null; saleEndsAt: Date | null }): Promise<void>;
  /** Records a price check: history, current cost and stock, the shop hide, and a review if the points would change. */
  recordPriceCheck(input: PriceCheckInput): Promise<PriceCheckResult>;
  /**
   * Records the daily bot's look at a gift's page (service role, the price-check cron only): through
   * recordPriceCheck()'s rules, so it can hide a sold-out gift and open a review, never change
   * points or the regular cost; plus shipping, and "needs a manual check" when it couldn't read it.
   */
  recordBotPriceCheck(input: BotPriceCheckInput): Promise<BotPriceCheckResult>;
  /** An admin has seen the shipping change to `seenCents`; false when there was nothing to clear or it moved again since. */
  ackShippingChange(input: { prizeId: string; seenCents: number; actor: string }): Promise<boolean>;
  /** Newest first. */
  listPriceChecks(query?: { prizeId?: string; limit?: number }): Promise<PriceCheck[]>;
  /** Newest first. */
  listPriceReviews(query?: { statuses?: PriceReviewStatus[]; prizeId?: string }): Promise<PriceReview[]>;
  /** Accept (the gift gets the new points) or dismiss a waiting review; decided = false if it was no longer waiting. */
  decidePriceReview(input: { reviewId: string; accept: boolean; actor: string }): Promise<{ decided: boolean; review: PriceReview }>;
  /** Order details (admins). */
  listGiftOrders(query?: { redemptionIds?: string[]; directGiftIds?: string[] }): Promise<GiftOrder[]>;

  // The Order queue, for requests and direct gifts alike. Service role, after assertFulfilment().
  /** Claims an order to buy it. claimed = false: someone else has it (`claim` says who and when). */
  claimOrder(input: OrderRef & { actor: string; actorPersonId: string | null }): Promise<{ claimed: boolean; claim: OrderClaim }>;
  /** Gives a claim back: the claimant, or a full admin (the caller checked), once nothing was bought. */
  releaseOrder(input: OrderRef & { actor: string; actorIsAdmin: boolean; nothingBought: boolean }): Promise<{ released: boolean }>;
  /** Open claims on these orders (admins and rewards managers). */
  listOrderClaims(ids: { redemptionIds: string[]; directGiftIds: string[] }): Promise<OrderClaim[]>;
  /** The claimant's purchase; the order becomes ordered (a request's one spend) and gets its status link. */
  recordPurchase(input: PurchaseInput): Promise<PurchaseResult>;
  /** Shipped with its tracking, or the tracking corrected (shipped = true only for the move). */
  shipOrder(input: ShipOrderInput): Promise<{ shipped: boolean; redemption: Redemption | null; gift: DirectGift | null }>;
  /**
   * The order's status link token (service role): the one it has, or `token` as a new one. replace:
   * the old one stops working. Null while it isn't ordered, 90 days after delivery, or when it isn't `personId`'s.
   */
  statusLink(input: OrderRef & { token: string; replace: boolean; personId: string | null }): Promise<string | null>;
  /** Open status link tokens of these orders (service role), by order id. */
  listStatusLinks(ids: { redemptionIds: string[]; directGiftIds: string[] }): Promise<Map<string, string>>;
  /** What the public page may show for a token's SHA-256, or null (unknown, replaced, expired). */
  getPublicStatus(tokenHash: string): Promise<PublicOrderStatus | null>;
  /** Takes a stage's DM to send it, once per order and stage; retry: again after a failure. Null = not due (the order never reached that stage here), sent, or being sent. */
  claimOrderDm(input: OrderRef & { stage: OrderDmStage; retry: boolean }): Promise<string | null>;
  /** How an attempt ended (problem null = sent). */
  finishOrderDm(attempt: string, problem: string | null): Promise<void>;
  listOrderDms(ids: { redemptionIds: string[]; directGiftIds: string[] }): Promise<OrderDm[]>;

  // Saved addresses and the address review. The person's own address, or any for full admins (RLS);
  // writes and checks through the service role for the person the server matched.
  getSavedAddress(personId: string): Promise<SavedAddress | null>;
  saveMyAddress(input: { personId: string; delivery: ConfirmedDelivery }): Promise<SavedAddress>;
  /** Starts a review; google = this person may ask Google now (within the limits). */
  startAddressCheck(input: { checkedBy: string; wantsGoogle: boolean; perMinute: number; perDay: number }): Promise<{ id: string; google: boolean }>;
  finishAddressCheck(input: Pick<AddressCheck, "id" | "enteredHash" | "enteredStatus" | "suggestedHash">): Promise<void>;
  getAddressCheck(id: string): Promise<AddressCheck | null>;

  // Direct gifts (admins only; no points, never a ledger entry). Writes go through the service-role
  // functions after assertAdmin(), or (the address) after Slack's signature check for the recipient.
  /** Newest first. */
  listDirectGifts(query?: { statuses?: DirectGiftStatus[]; ids?: string[]; personId?: string }): Promise<DirectGift[]>;
  getDirectGift(id: string): Promise<DirectGift | null>;
  createDirectGift(input: DirectGiftInput): Promise<{ created: boolean; gift: DirectGift }>;
  /**
   * The recipient's address, and their saved one with it (kept when they have none yet, replaced
   * only with saveAddress); confirmed = false once someone is buying it or it's ordered.
   */
  confirmGiftDelivery(input: { giftId: string; personId: string; delivery: ConfirmedDelivery; saveAddress: boolean }): Promise<{ confirmed: boolean; addressSaved: boolean; gift: DirectGift }>;
  /** Delivered (once shipped) or cancelled (before it's ordered, and not while it's claimed). */
  finishDirectGift(input: { giftId: string; to: "delivered" | "cancelled"; actor: string }): Promise<{ changed: boolean; gift: DirectGift }>;

  // Kudos types (cards). Everyone signed in reads them; admins write (RLS); the type on a kudos is
  // set by the service-role kudos_set_type(), which re-checks the giver may use it.
  /** In order; active ones unless includeInactive. */
  listKudosTypes(options?: { includeInactive?: boolean }): Promise<KudosType[]>;
  getKudosType(id: string): Promise<KudosType | null>;
  /** Creates (id null) or updates a type; a new title that's already used is refused. */
  saveKudosType(id: string | null, input: KudosTypeSave): Promise<KudosType>;
  /** Uploads to the public kudos-type-images bucket (admins only). */
  uploadKudosTypeImage(path: string, data: Blob, contentType: string): Promise<void>;
  /** The image URL for a type (public Storage URL, the built-in art's site path, or the URL), or null. */
  kudosTypeImageUrl(type: Pick<KudosType, "imagePath" | "imageUrl">): string | null;
  /** Sets a saved kudos's card for its giver (kudos_set_type()): refused if they can't use it. */
  setKudosType(input: { kudosId: string; typeId: string; giverId: string }): Promise<{ set: boolean }>;
  /** Adds the chosen GIF to a saved kudos for its giver, once (kudos_set_gif(); set: false = it already has one). */
  setKudosGif(input: { kudosId: string; giverId: string; gif: KudosGif }): Promise<{ set: boolean }>;

  // Curated GIFs: a type's (kudos_type_gifs; members read, admins write) or the bot posts' pool
  // (kudos_announcement_gifs; admins). Removing one deletes its row, never the stored file.
  /** In admin order; active ones unless includeInactive. */
  listCuratedGifs(owner: GifOwner, options?: { includeInactive?: boolean }): Promise<CuratedGif[]>;
  /** How many GIFs each type has (active or not), by type id. */
  curatedGifCounts(): Promise<Map<string, number>>;
  /** Adds one at the end (at most MAX_CURATED_GIFS per type, MAX_ANNOUNCEMENT_GIFS in the pool). */
  addCuratedGif(owner: GifOwner, input: { imagePath: string | null; imageUrl: string | null; alt: string; actor: string }): Promise<CuratedGif>;
  updateCuratedGif(owner: GifOwner, id: string, patch: { alt?: string; isActive?: boolean }): Promise<CuratedGif>;
  removeCuratedGif(owner: GifOwner, id: string): Promise<void>;
  /** Exactly that owner's GIF ids, in their new order (anything else is refused). */
  reorderCuratedGifs(owner: GifOwner, ids: string[]): Promise<void>;
  /** A curated GIF's picture URL: the public Storage URL, the https URL, or the site path. */
  curatedGifUrl(gif: Pick<CuratedGif, "imagePath" | "imageUrl">): string | null;
  /** The GIF switches (kudos_gif_settings; the defaults when there's no row). Throws on a read error (callers fail closed). */
  getGifSettings(): Promise<GifSettings>;
  saveGifSettings(patch: Partial<Omit<GifSettings, "lastAnnouncementGifId">>): Promise<GifSettings>;
  /** Remembers the pool GIF a bot post used, so the next one picks another (service role). */
  setLastAnnouncementGif(id: string | null): Promise<void>;
  /** The kudos behind a card URL's token. */
  findKudosByCardToken(token: string): Promise<Kudos | null>;

  // Surveys. Config writes go through kudos_save_survey() / kudos_set_survey_status() /
  // kudos_close_survey_round() (admins, through their own session, or the service role after
  // assertAdmin()); answers through kudos_submit_survey_response() (service role only, after the
  // person is matched on the server); rounds and invites are written by the cron (service role).
  /** Surveys on / off and the anonymity threshold (members may read it). */
  getSurveysConfig(): Promise<SurveysConfig>;
  /** Newest first, with their questions. With a member's session, RLS limits it to surveys they were invited to. */
  listSurveys(query?: { statuses?: SurveyStatus[]; ids?: string[] }): Promise<Survey[]>;
  getSurvey(id: string): Promise<Survey | null>;
  /** Creates (id null) or updates a survey (kudos_save_survey()); throws PointsRuleError with the reason. Returns its id. */
  saveSurvey(id: string | null, input: SurveyInput): Promise<string>;
  /** Launch (live) or archive (open rounds close); changed = false when it already was. */
  setSurveyStatus(id: string, status: Exclude<SurveyStatus, "draft">): Promise<{ changed: boolean }>;
  /** Latest opened first. */
  listSurveyRounds(query?: SurveyRoundQuery): Promise<SurveyRound[]>;
  getSurveyRound(id: string): Promise<SurveyRound | null>;
  /** Opens a round once (unique per survey and key); created = false returns the existing one. Service role. */
  openSurveyRound(input: { surveyId: string; roundKey: string; personId: string | null; opensAt: Date; closesAt: Date }): Promise<{ created: boolean; round: SurveyRound }>;
  /** Closes it now (kudos_close_survey_round()); true only for the call that closed it. */
  closeSurveyRound(roundId: string): Promise<boolean>;
  /** Claims the round's one reminder (reminded_at was null); false when another run has it. Service role. */
  claimSurveyReminder(roundId: string, at: Date): Promise<boolean>;
  /** Gives the reminder claim back (only if it's still the one made at `at`) when no reminder could be sent. */
  releaseSurveyReminder(roundId: string, at: Date): Promise<void>;
  listSurveyInvites(query: { roundIds?: string[]; personId?: string }): Promise<SurveyInvite[]>;
  /** Invites once (the insert is the claim): true for the call that added it. Service role. */
  inviteToSurveyRound(roundId: string, personId: string): Promise<boolean>;
  /** Remembers the DM the invite went in. Service role. */
  setSurveyInviteMessage(input: { roundId: string; personId: string; channel: string; ts: string }): Promise<void>;
  /**
   * Claims a retry of an invite whose DM never went out (no DM saved, invited before `olderThan`):
   * moves invited_at to `at`, true for the one run that did. Service role.
   */
  reclaimSurveyInvite(input: { roundId: string; personId: string; olderThan: Date; at: Date }): Promise<boolean>;
  /** Who finished (never what they answered). */
  listSurveyCompletions(query: { roundIds?: string[]; personId?: string }): Promise<SurveyCompletion[]>;
  /** kudos_submit_survey_response(): throws PointsRuleError with a reason that never quotes an answer. */
  submitSurveyResponse(input: SurveySubmission): Promise<SurveySubmitResult>;
  /** kudos_survey_results() (admins): aggregates, locked for an anonymous round until it's closed with enough responses. */
  surveyResults(roundId: string): Promise<SurveyResults>;

  // Groups (admins, through their own session: kudos_save_group() / kudos_delete_group()).
  /** By name. With a member's session, RLS shows only their own groups, with only them as a member. */
  listGroups(): Promise<KudosGroup[]>;
  /** Creates (id null) or updates a group; throws PointsRuleError with the reason. Returns its id. */
  saveGroup(id: string | null, input: GroupInput): Promise<string>;
  /** Deletes a group no challenge uses (PointsRuleError names the challenge otherwise). */
  deleteGroup(id: string): Promise<void>;

  // Spot awards. Saved by super admins and owners (kudos_save_award() / kudos_set_award_state(),
  // their own session); given through kudos_give_award() (service role only, after the giver was
  // matched on the server). Everyone signed in reads awards and grants (public, like kudos).
  /** In admin order; archived ones only with includeArchived. */
  listAwards(options?: { includeArchived?: boolean }): Promise<Award[]>;
  getAward(id: string): Promise<Award | null>;
  /** Creates (id null) or updates an award; throws PointsRuleError with the reason. Returns its id. */
  saveAward(id: string | null, input: AwardInput): Promise<string>;
  /** Archive it (never given again), or "Reset budget" (manual period). */
  setAwardState(id: string, action: "archive" | "reset_budget"): Promise<{ changed: boolean }>;
  /** kudos_give_award(): throws PointsRuleError with the reason (budget, giver, recipient, message). */
  giveAward(input: GiveAwardInput): Promise<GiveAwardResult>;
  /** Newest first. */
  listAwardGrants(query?: AwardGrantQuery): Promise<AwardGrant[]>;
  /** Remembers the award's card in the kudos channel (once). Service role. */
  setAwardGrantMessage(grantId: string, channel: string, ts: string): Promise<void>;

  // Challenges. Saved by admins (kudos_save_challenge(); points need a super admin or owner) and
  // moved by kudos_set_challenge_status(); claims through kudos_submit_challenge_claim(),
  // kudos_review_challenge_claim() and kudos_withdraw_challenge_claim() (service role only).
  /** Newest first. With a member's session, RLS shows only live / ended ones they're in the audience of (or claimed). */
  listChallenges(query?: ChallengeQuery): Promise<Challenge[]>;
  getChallenge(id: string): Promise<Challenge | null>;
  /** Creates (id null) or updates a challenge; throws PointsRuleError with the reason. Returns its id. */
  saveChallenge(id: string | null, input: ChallengeInput): Promise<string>;
  /** Go live, end or archive; changed = false when it already was. */
  setChallengeStatus(id: string, status: Exclude<ChallengeStatus, "draft">): Promise<{ changed: boolean }>;
  /** The daily run: ends every live challenge past its end date (database clock). Returns their ids. Service role. */
  endDueChallenges(): Promise<string[]>;
  /** Remembers the announcement in the kudos channel, only while none is saved; true when this one was. Service role. */
  setChallengeMessage(id: string, channel: string, ts: string): Promise<boolean>;
  /** Newest first. With a member's session, RLS shows only their own. */
  listChallengeClaims(query?: ClaimQuery): Promise<ChallengeClaim[]>;
  getChallengeClaim(id: string): Promise<ChallengeClaim | null>;
  /** kudos_submit_challenge_claim(): submitted = false for a repeat of the same form (the first claim). */
  submitChallengeClaim(input: ClaimSubmission): Promise<{ submitted: boolean; claim: ChallengeClaim }>;
  /** kudos_review_challenge_claim(): acted = false when it was no longer waiting (nothing changed). */
  reviewChallengeClaim(input: ClaimReviewInput): Promise<{ acted: boolean; claim: ChallengeClaim }>;
  /** The claimant takes back a waiting claim; withdrawn = false once it was decided. */
  withdrawChallengeClaim(input: { claimId: string; personId: string }): Promise<{ withdrawn: boolean; claim: ChallengeClaim }>;
  saveClaimAdminMessage(message: ClaimAdminMessage): Promise<void>;
  listClaimAdminMessages(claimId: string): Promise<ClaimAdminMessage[]>;
  /** Uploads an evidence file to the private bucket. Service role, after the person was matched. */
  uploadEvidence(path: string, data: Blob, contentType: string): Promise<void>;
  /** Removes an evidence file nothing points to (a claim that wasn't saved). Service role. */
  removeEvidence(path: string): Promise<void>;
  /** A short-lived link to an evidence file, or null when the reader may not see it (Storage RLS). */
  evidenceUrl(path: string): Promise<string | null>;

  // QR code recognition. Codes are saved by admins (kudos_save_qr_code() / kudos_rotate_qr_code() /
  // kudos_set_qr_code_active(), their own session). The public routes use the service role, and
  // only after getQrCodeByToken() found an active code: kudos_qr_take() (rate limits), then
  // kudos_qr_submit(). Moderation through kudos_qr_moderate() (service role, after the admin was
  // matched on the server).
  /** Newest first (admins). */
  listQrCodes(): Promise<QrCode[]>;
  getQrCode(id: string): Promise<QrCode | null>;
  /** The code a token belongs to, active or not (null: no such token). The public routes' first read. */
  getQrCodeByToken(token: string): Promise<QrCode | null>;
  /** Creates (id null; input.token required) or updates a code; throws PointsRuleError with the reason. Returns its id. */
  saveQrCode(id: string | null, input: QrCodeInput): Promise<string>;
  /** A new token: the old URL stops working. */
  rotateQrCode(id: string, token: string): Promise<void>;
  setQrCodeActive(id: string, active: boolean): Promise<{ changed: boolean }>;
  /** Counts one lookup or submit against every rule: null = allowed (counted), else the bucket at its limit (nothing counted). */
  takeQrRate(kind: RateKind, rules: readonly RateRule[]): Promise<string | null>;
  /** Deletes rate events older than 2 days. Returns how many. */
  pruneQrRateEvents(): Promise<number>;
  /** Is this client blocked on this code (a note of theirs marked spam in the last 24 hours)? kudos_qr_submit() checks it again. */
  qrClientBlocked(codeId: string, clientHash: string): Promise<boolean>;
  /** kudos_qr_submit(): throws PointsRuleError with the reason (shown to the sender, or a generic one). */
  submitQr(input: QrSubmission): Promise<QrSubmitResult>;
  /** Newest first (admins). */
  listQrRecognitions(query?: QrRecognitionQuery): Promise<QrRecognition[]>;
  getQrRecognition(id: string): Promise<QrRecognition | null>;
  /** kudos_qr_moderate(): acted = false when it was no longer pending (nothing changed). */
  moderateQr(input: QrModerationInput): Promise<{ acted: boolean; recognition: QrRecognition; kudos: Kudos | null }>;
  /** Remembers an approved visitor note's channel post, only while none is saved; true when this one was. */
  setQrPost(id: string, channel: string, ts: string): Promise<boolean>;
  saveQrAdminMessage(message: QrAdminMessage): Promise<void>;
  listQrAdminMessages(recognitionId: string): Promise<QrAdminMessage[]>;
  /** Which of these have a saved moderator DM. */
  qrRecognitionsWithMessages(ids: readonly string[]): Promise<Set<string>>;
  /** Approved visitor notes (names, organization and message only), newest shared first. */
  listVisitorRecognitions(query?: { recipientId?: string; limit?: number }): Promise<VisitorRecognition[]>;
  /** Analytics: kudos from internal codes and approved visitor notes in [from, to), and how many wait now. */
  qrCounts(query: { from: Date; to: Date }): Promise<{ internal: number; external: number; waiting: number }>;
  /** Uploads the brand logo (admins, their own session). */
  uploadBrandLogo(path: string, data: Blob, contentType: string): Promise<void>;
  removeBrandLogo(path: string): Promise<void>;
  /** A short-lived link to the logo (an admin's session, or the service role for the public page). */
  brandLogoUrl(path: string): Promise<string | null>;
  /** The logo's bytes (for the QR image and poster), or null. */
  readBrandLogo(path: string): Promise<{ data: Uint8Array; contentType: string } | null>;

  // Analytics segments (admins, through their own session: kudos_save_segment() / kudos_delete_segment())
  // and the export log (kudos_log_export(), service role after assertAdmin(); admins read it).
  /** By name (admins only). */
  listSegments(): Promise<AnalyticsSegment[]>;
  /** Creates (id null) or updates a segment; throws PointsRuleError with the reason. Returns its id. */
  saveSegment(id: string | null, input: SegmentInput): Promise<string>;
  deleteSegment(id: string): Promise<void>;
  /** Writes one export log row (no data). Returns its id. */
  logExport(input: ExportLogInput): Promise<string>;
  /** Newest first (admins). */
  listExportLog(query?: { limit?: number }): Promise<ExportLogEntry[]>;

  // Kudos Coach connector. Reads: admins (RLS), or the service role after the bot token check
  // (/api/mcp). Writes: the service role only, after assertAdmin() or the bot token check
  // (getCoachStore()); the token itself is never stored, only its hash.
  /** Every bot token, newest first (never the hash). */
  listBotTokens(): Promise<BotToken[]>;
  /** Saves a new token's hash (the plain token is never passed here). */
  createBotToken(input: NewBotTokenInput): Promise<BotToken>;
  /** Revokes a token for good; revoked = false if it already was (or doesn't exist). */
  revokeBotToken(id: string, actor: string): Promise<{ revoked: boolean }>;
  /** The token with this hash (and its stored hash, to compare again), or null; a valid one's last use moves on (kudos_bot_auth()). */
  authenticateBot(hash: string): Promise<BotAuth | null>;
  /** Counts one call for the token: "minute" / "day" when that limit is already reached (nothing counted), else null. */
  takeBotRate(tokenId: string, limits: { perMinute: number; perDay: number }): Promise<"minute" | "day" | null>;
  /** One call log row (unauthorized and rate-limited ones at most 20 a minute); whether it was written. */
  logBotCall(input: BotCallInput): Promise<boolean>;
  /** The latest calls, newest first. */
  listBotCalls(query?: { limit?: number }): Promise<BotCall[]>;
  /** A bot's draft (kudos_coach_create_draft()): the same idempotency key again returns the first one (created false) and its status now. Throws PointsRuleError with the reason. */
  createCoachDraft(tokenId: string, input: CoachDraftInput): Promise<{ created: boolean; id: string; status: CoachDraftStatus }>;
  /** The bot's draft with this idempotency key, if any (so a retry answers before anything is checked again). */
  coachDraftByKey(tokenId: string, key: string): Promise<{ id: string; status: CoachDraftStatus } | null>;
  /** Pending first (newest first; every waiting one unless `limit`), then decided ones (newest decision first). */
  listCoachDrafts(query?: { statuses?: CoachDraftStatus[]; tokenId?: string; limit?: number }): Promise<CoachDraft[]>;
  getCoachDraft(id: string): Promise<CoachDraft | null>;
  /** How many drafts wait for an admin (the sidebar badge): waiting ones, not the scheduled ones (those were approved). */
  pendingCoachDraftCount(): Promise<number>;
  /** An admin's edit of a waiting draft; false when it's no longer waiting (or is being posted). Throws PointsRuleError with the reason. */
  editCoachDraft(id: string, patch: CoachDraftPatch, actor: string): Promise<boolean>;
  /** Decline a waiting draft, or approve a waiting proposal (never an announcement: that's posted). */
  decideCoachDraft(input: { id: string; decision: "approve" | "decline"; actor: string; reason: string | null }): Promise<{ acted: boolean; status: CoachDraftStatus; decidedBy: string | null }>;
  /** Claims a waiting announcement for posting (a 5-minute lease). */
  claimCoachPost(id: string, actor: string): Promise<{ claimed: boolean; reason: "decided" | "busy" | "uncertain" | null; status: CoachDraftStatus; decidedBy: string | null; attempt: string | null }>;
  /** The last check before Slack: true (lease renewed) only while this attempt still holds a live claim. */
  confirmCoachPost(input: { id: string; attempt: string }): Promise<boolean>;
  /** The claimed announcement went out: approved, with its Slack message (false if this attempt doesn't hold the claim). */
  finishCoachPost(input: { id: string; attempt: string; channel: string; ts: string }): Promise<boolean>;
  /** The claim is given back, the draft keeps waiting with the error; `uncertain`: Slack didn't confirm, so nothing is posted again until resolveCoachPost(). */
  releaseCoachPost(input: { id: string; attempt: string; error: string | null; uncertain: boolean }): Promise<boolean>;
  /** An admin checked the channel after an unconfirmed post: "posted" (approved) or "not_posted" (may be approved again). False: nothing to resolve. */
  resolveCoachPost(input: { id: string; actor: string; resolution: "posted" | "not_posted" }): Promise<boolean>;
  /** Approve a waiting announcement for a later time (kudos_coach_schedule_post(); nothing is posted). Throws PointsRuleError for a time in the past or over a year ahead. */
  scheduleCoachPost(input: { id: string; actor: string; at: Date }): Promise<CoachScheduleResult>;
  /** A new time for a scheduled announcement (kudos_coach_reschedule_post()). */
  rescheduleCoachPost(input: { id: string; actor: string; at: Date }): Promise<CoachScheduleResult>;
  /** Cancel a schedule: a plain waiting draft again (kudos_coach_unschedule_post()). */
  unscheduleCoachPost(id: string): Promise<{ unscheduled: boolean; reason: "decided" | "busy" | "not_scheduled" | null; status: CoachDraftStatus; by: string | null }>;
  /** The cron: up to `limit` (1–20) due scheduled announcements, each claimed for posting by a new attempt (kudos_coach_claim_scheduled()). */
  claimScheduledCoachPosts(limit: number): Promise<ScheduledCoachClaim[]>;
  /** Custom dates and hidden built-ins. */
  listSpecialDates(): Promise<SpecialDate[]>;
  /** Adds (id null) or changes a custom date. */
  saveSpecialDate(id: string | null, input: SpecialDateSave): Promise<SpecialDate>;
  deleteSpecialDate(id: string): Promise<void>;
  /** Hides or shows a built-in date. */
  setBuiltinDateHidden(input: { key: BuiltinDateKey; name: string; hidden: boolean; actor: string }): Promise<void>;
}
