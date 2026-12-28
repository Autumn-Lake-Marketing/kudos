import { createHash, randomUUID } from "node:crypto";
import { checkDelivery, deliveryInput, firstDeliveryError } from "@/lib/address/delivery";
import { isAmazonUrl } from "@/lib/premium/amazon";
import { overPriceCents, pointsValueCents } from "@/lib/premium/price-value";
import { isPrivateAmazonLink } from "@/lib/premium/amazon";
import { firstNameOf } from "@/lib/premium/first-name";
import { isQueuePrize } from "@/lib/premium/queue";
import { CARRIERS } from "@/lib/premium/tracking";
import { isOwner, ownerEmailSet } from "@/lib/auth/allowlist";
import { DEFAULT_DOLLARS_PER_POINT, DEFAULT_MONTHLY_ALLOWANCE, DEFAULT_POINT_OPTIONS } from "@/lib/config";
import { builtinKudosTypes } from "@/lib/kudos/types";
import { defaultGifSettings } from "@/lib/gifs/settings";
import type {
  CelebrationDate,
  CelebrationKind,
  Kudos,
  KudosRole,
  LedgerEntry,
  Person,
  PersonGiving,
  PointsConfig,
  Prize,
  ProductType,
  PrizeImage,
  Redemption,
  Settings,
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
  OrderClaim,
  OrderDm,
  OrderDmStage,
  PrizeSourcing,
  PublicOrderStatus,
  SavedAddress,
  ShippingAddress,
  Survey,
  SurveyAnswers,
  SurveyCompletion,
  SurveyInvite,
  SurveyQuestion,
  SurveyResults,
  SurveyRound,
  SurveyStatus,
  Award,
  AwardGrant,
  Challenge,
  ChallengeClaim,
  ChallengeStatus,
  KudosGroup,
  QrCode,
  QrRecognition,
  VisitorRecognition,
  AnalyticsSegment,
  CelebrationPrefs,
  CelebrationReward,
  CelebrationDay,
  CelebrationDue,
  ExportLogEntry,
  MyCelebrations,
  NotificationPrefs,
  RequestReminderStage,
} from "@/lib/domain/types";
import { defaultPrefs, isValidBirthday } from "@/lib/celebrations/prefs";
import { qrCodeProblem, type QrCodeInput } from "@/lib/qr/codes";
import type { RateKind, RateRule } from "@/lib/qr/limits";
import { SPAM_BLOCK_HOURS, RATE_EVENT_KEEP_DAYS } from "@/lib/qr/limits";
import { inScope } from "@/lib/qr/scope";
import { linkCount, MAX_QR_RECIPIENTS, slackSafe } from "@/lib/qr/text";
import { QR_TOKEN } from "@/lib/qr/token";
import { awardMessageProblem, awardPeriodPhrase, awardProblem, awardWindow, isCountedPerson, type AwardInput } from "@/lib/awards/rules";
import { challengeProblem, claimProblem, claimRefusal, claimRefusalText, MAX_REVIEW_NOTE, type ChallengeInput } from "@/lib/challenges/rules";
import { isOwnEvidencePath } from "@/lib/challenges/evidence";
import { checkSurveyAnswers, defaultCloseDays, isCountedTeammate, numberRange, resultsLock, roundClosed, shuffled, surveyProblem, type SurveyInput } from "@/lib/surveys/rules";
import { activePointCost, DEFAULT_PREMIUM_MARKUP, DEFAULT_PRICE_REVIEW_THRESHOLD_PCT, hidesFromShop, premiumPoints } from "@/lib/points/premium";
import { formatDenomination, variantLabel } from "@/lib/points/catalogue";
import { openGiftCode, sealGiftCode } from "@/lib/points/gift-codes";
import { allowanceWindow, countedGiving, countedRole, effectiveGiving, hasAdminRole, isKudosRole, periodPhrase } from "@/lib/points/giving";
import { allowanceUsed, balanceOf, leaderboard, MAX_POINTS_PER_PERSON, OVER_MAX_POINTS_TEXT } from "@/lib/points/math";
import { AMOUNT_FORMAT_MESSAGE, amountLabel, amountProblem, checkAnswers, isAnyAmount, pointsForAmount, questionsOf } from "@/lib/points/amounts";
import { planTransition, redeemsInOneStep, STATUS_TIMESTAMP } from "@/lib/points/redemptions";
import type { FakeData } from "@/lib/seed/fake-data";
import { savedGiftCardProduct } from "@/lib/points/prize-form";
import { isSameImageSet, PHOTO_ORDER_CHANGED_TEXT } from "@/lib/points/prize-photos";
import { denominationKey, stockToSave, syncChildren, variantKey } from "./prize-sync";
import type { BotCall, BotToken, BuiltinDateKey, CoachDraft, CoachDraftStatus, SpecialDate } from "@/lib/domain/types";
import { MAX_PENDING_DRAFTS_PER_BOT, MAX_REFUSALS_LOGGED_PER_MINUTE, MAX_SCHEDULE_DAYS, POST_CLAIM_MINUTES } from "@/lib/coach/limits";
import { GIF_URL_PATTERN, MAX_GIF_URL } from "@/lib/coach/gif";
import { checkSpecialDate, DEFAULT_HOLIDAY_SETS, isHolidaySet } from "@/lib/dates/special";
import { DEFAULT_BLOCKED_GIFT_CARD_GROUPS, isGiftCardGroupId } from "@/lib/points/blocked-groups";
import {
  type BotAuth,
  type BotCallInput,
  type CoachDraftInput,
  type CoachDraftPatch,
  type CoachScheduleResult,
  type ScheduledCoachClaim,
  type NewBotTokenInput,
  type SpecialDateSave,
  BULK_ADJUST_MAX,
  DUPLICATE_REQUEST_MESSAGE,
  MAX_DENOMINATION_CENTS,
  DUPLICATE_REQUEST_WINDOW_MS,
  POINTS_REQUEST_KEY,
  GiftCardGroupBlockedError,
  PointsRuleError,
  PRIZE_ORDER_CHANGED_TEXT,
  type BulkAdjustmentInput,
  type KudosQuery,
  type KudosStore,
  type LedgerQuery,
  type NewKudos,
  type NewKudosWithPoints,
  type NewRedemption,
  type PersonGivingInput,
  type PointsAdjustmentInput,
  type CatalogGiftCardPatch,
  type PrizeImageInput,
  type PrizeInput,
  type PrizeFlags,
  type PrizeQuery,
  type ProviderAttemptInput,
  type LowBalanceCheck,
  type LowBalanceReading,
  type RedemptionActInput,
  type RedemptionAdminMessage,
  type RedemptionCancelResult,
  type RedemptionQuery,
  type RedemptionTransitionInput,
  type RunMarker,
  type SavePrizeOptions,
  type SavedKudos,
  type SlackPersonInput,
  type AddressCheck,
  type OrderRef,
  type PurchaseInput,
  type PurchaseResult,
  type ShipOrderInput,
  type BotPriceCheckInput,
  type BotPriceCheckResult,
  type PriceCheckInput,
  type PriceCheckResult,
  type PrizeSourcingInput,
  type DirectGiftInput,
  type KudosTypeSave,
  type GifOwner,
  MAX_ANNOUNCEMENT_GIFS,
  MAX_CURATED_GIFS,
  type SurveyRoundQuery,
  type SurveySubmission,
  type AwardGrantQuery,
  type ChallengeQuery,
  type ClaimAdminMessage,
  type ClaimQuery,
  type ClaimReviewInput,
  type ClaimSubmission,
  type GiveAwardInput,
  type GroupInput,
  type QrAdminMessage,
  type QrModerationInput,
  type QrRecognitionQuery,
  type QrSubmission,
  type QrSubmitResult,
  type CelebrationPrefsPatch,
  type CelebrationRewardInput,
  type CelebrationRewardResult,
  type ExportLogInput,
  type SegmentInput,
} from "./store";

const DEFAULT_SETTINGS: Settings = {
  kudosChannelId: null,
  celebrationsChannelId: null,
  weeklyRecapEnabled: true,
  celebrationsEnabled: true,
  lastRecapWeekStart: null,
  lastCelebrationsDate: null,
  pointsEnabled: true,
  givingMode: "everyone",
  givingEnabledDefault: true,
  monthlyAllowance: DEFAULT_MONTHLY_ALLOWANCE,
  allowancePeriod: "monthly",
  allowanceResetAt: null,
  pointOptions: [...DEFAULT_POINT_OPTIONS],
  leaderboardEnabled: true,
  dollarsPerPoint: DEFAULT_DOLLARS_PER_POINT,
  fulfillmentChannelId: null,
  redemptionApprovalMode: "manual",
  lowBalanceThreshold: null,
  lowBalanceAlertedAt: null,
  premiumMarkup: DEFAULT_PREMIUM_MARKUP,
  priceReviewThresholdPct: DEFAULT_PRICE_REVIEW_THRESHOLD_PCT,
  surveysEnabled: true,
  surveyMinResponses: 3,
  surveysChannelId: null,
  lastSurveysDate: null,
  lastChallengesDate: null,
  brandName: null,
  brandLogoPath: null,
  brandPrimary: null,
  brandAccent: null,
  lastQrDate: null,
  celebrationDmEnabled: false,
  celebrationUpcomingDays: 7,
  birthdayPoints: 0,
  anniversaryPoints: 0,
  kudosReminderEnabled: true,
  kudosReminderWeekday: 4,
  kudosReminderChannelId: null,
  kudosReminderDmEnabled: false,
  kudosReminderIncludeUpcoming: true,
  lastKudosReminderWeekStart: null,
  lastKudosReminderDmWeekStart: null,
  holidaySets: [...DEFAULT_HOLIDAY_SETS],
  blockedGiftCardGroups: [...DEFAULT_BLOCKED_GIFT_CARD_GROUPS],
  lastRequestsDigestWeekStart: null,
};

let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `mem-${Date.now().toString(36)}-${idCounter}`;
}

const clone = <T>(value: T): T => structuredClone(value);

/** Postgres char_length(): characters (code points), not UTF-16 units. */
const charLength = (text: string) => [...text].length;
const ago = (now: Date, minutes: number | undefined) => (minutes === undefined ? null : new Date(now.getTime() - minutes * 60_000));

/**
 * The owners a fresh database has: the init migration seeds these three placeholders into
 * admin_allowlist (test/db/allowlist.test.ts keeps the two the same). MemoryStore starts with them,
 * so the unit tests and demo mode have owners (sign in to the demo as one with
 * KUDOS_DEMO_USER_EMAIL=owner-1@example.com). Fake addresses only: real owners live in the
 * database, never in the code.
 */
export const PLACEHOLDER_OWNER_EMAILS: readonly string[] = ["owner-1@example.com", "owner-2@example.com", "owner-3@example.com"];

/**
 * In-memory store for unit tests and local demo mode. Mirrors the database constraints we rely
 * on, including the Phase 2 Postgres functions: every points write checks and writes with no
 * await in between, so (like a locked transaction) concurrent calls can't interleave.
 */
export class MemoryStore implements KudosStore {
  /** The owners, like the admin_allowlist table (a test may change or empty it). */
  ownerEmails: string[] = [...PLACEHOLDER_OWNER_EMAILS];
  people: Person[] = [];
  kudos: Kudos[] = [];
  celebrations: CelebrationDate[] = [];
  settings: Settings = { ...DEFAULT_SETTINGS, pointOptions: [...DEFAULT_SETTINGS.pointOptions] };
  ledger: LedgerEntry[] = [];
  /** Per-person giving settings, like the people_giving_settings table (no entry = defaults). */
  giving = new Map<string, PersonGiving>();
  prizes: Prize[] = [];
  redemptions: Redemption[] = [];
  /** Slack request keys → kudos id (kudos.slack_request_key). */
  slackRequestKeys = new Map<string, string>();
  /** Slack Events API event ids already handled (slack_event_receipts). */
  slackEvents = new Set<string>();
  /** Admin > Points form keys → the ledger entries they made (points_requests). */
  pointsRequests = new Map<string, string[]>();
  /** Checkout keys: "personId:key" → redemption id (redemptions.request_key). */
  requestKeys = new Map<string, string>();
  /** Gift-card codes, kept apart from redemptions like the redemption_codes table. */
  giftCardCodes = new Map<string, string>();
  /** Slack messages admins got about each request (redemption_admin_messages). */
  adminMessages: RedemptionAdminMessage[] = [];
  /** The signed-in person for the kudos_*_my_* celebration functions (my_person_id() in Postgres); null = nobody. */
  sessionPersonId: string | null = null;
  /** Uploaded prize images (demo mode), by Storage path. */
  uploads = new Map<string, { data: Buffer; contentType: string }>();
  /** Premium gift buying details, by prize id (prize_sourcing). */
  sourcing = new Map<string, PrizeSourcing>();
  /** Price history, oldest first (prize_price_checks, append-only). */
  priceChecks: PriceCheck[] = [];
  priceReviews: PriceReview[] = [];
  /** Order details (gift_orders). */
  giftOrders: GiftOrder[] = [];
  /** Kudos types with their messages (kudos_types, kudos_type_messages): the fifteen defaults, as the migrations seed them. */
  kudosTypes: KudosType[] = builtinKudosTypes();
  /** Curated GIFs: the types' (kudos_type_gifs) and the bot posts' pool (typeId null: kudos_announcement_gifs). */
  curatedGifs: CuratedGif[] = [];
  /** The GIF switches (kudos_gif_settings). */
  gifSettings: GifSettings = defaultGifSettings();
  /** Gifts admins sent with no points (direct_gifts). */
  directGifts: (DirectGift & { requestKey?: string })[] = [];
  // Order queue, status links, stage DMs, saved addresses and address reviews (20261228000100).
  orderClaims: (OrderClaim & { releasedAt: Date | null; releasedBy: string | null })[] = [];
  statusLinks: { redemptionId: string | null; directGiftId: string | null; token: string; revokedAt: Date | null }[] = [];
  orderDms: (OrderDm & { attempt: string | null })[] = [];
  /** Orders whose tracking went through shipOrder() (tracking_confirmed). */
  private trackingConfirmed = new Set<string>();
  savedAddresses = new Map<string, SavedAddress>();
  addressChecks: (AddressCheck & { askedGoogle: boolean })[] = [];
  /** Surveys with their questions and audience (kudos_surveys, kudos_survey_questions, kudos_survey_audience). */
  surveys: Survey[] = [];
  surveyRounds: SurveyRound[] = [];
  surveyInvites: SurveyInvite[] = [];
  /** Who finished, with the form's key (kudos_survey_completions). Never what they answered. */
  surveyCompletions: (SurveyCompletion & { requestKey: string })[] = [];
  /** What was said (kudos_survey_responses): no person and no time for an anonymous survey. */
  surveyResponses: { id: string; roundId: string; personId: string | null; submittedAt: Date | null }[] = [];
  surveyAnswers: { responseId: string; questionId: string; number: number | null; choices: string[] | null; text: string | null }[] = [];
  /** Groups (kudos_groups, kudos_group_members). */
  groups: KudosGroup[] = [];
  /** Spot awards with their givers (kudos_awards, kudos_award_givers). */
  awards: Award[] = [];
  /** Awards given, with the form's key (kudos_award_grants, append-only). */
  awardGrants: (AwardGrant & { requestKey: string })[] = [];
  /** Challenges with their groups (kudos_challenges, kudos_challenge_groups). */
  challenges: Challenge[] = [];
  /** Claims, with the form's key (kudos_challenge_claims). */
  claims: (ChallengeClaim & { requestKey: string })[] = [];
  /** Slack DMs admins got about each claim (kudos_challenge_admin_messages). */
  claimAdminMessages: ClaimAdminMessage[] = [];
  /** Evidence files (the private kudos-challenge-evidence bucket), by path. */
  evidence = new Map<string, { data: Buffer; contentType: string }>();
  /** QR codes with their groups and people (kudos_qr_codes, kudos_qr_code_groups, kudos_qr_code_people). */
  qrCodes: QrCode[] = [];
  /** What went to moderation, with the form's key (kudos_external_recognitions + recipients). */
  qrRecognitions: (QrRecognition & { requestKey: string })[] = [];
  /** Rate limit counters (kudos_qr_rate_events). */
  qrRateEvents: { bucket: string; kind: RateKind; at: Date }[] = [];
  /** Moderators' Slack DMs (kudos_qr_admin_messages). */
  qrAdminMessages: QrAdminMessage[] = [];
  /** The brand logo (the private kudos-branding bucket), by path. */
  brandLogos = new Map<string, { data: Buffer; contentType: string }>();
  /** Celebration opt-outs that differ from the default (kudos_celebration_prefs). */
  celebrationPrefs: CelebrationPrefs[] = [];
  /** Celebration rewards paid (kudos_celebration_rewards, append-only). */
  celebrationRewards: CelebrationReward[] = [];
  /** Posted celebration days and who they owed (kudos_celebration_days, append-only). */
  celebrationDays: CelebrationDay[] = [];
  /** Weekly reminder DMs by "weekStart:personId" (kudos_reminder_dms): the lease and when it was sent. */
  reminderDms = new Map<string, { claimedAt: Date; sentAt: Date | null }>();
  /** kudos_notification_prefs (no row = both on). */
  notificationPrefs = new Map<string, NotificationPrefs>();
  /** kudos_request_reminders, by `<redemption id>:<stage>`. */
  requestReminders = new Map<string, { claimedAt: Date; sentAt: Date | null }>();
  /** Saved Admin > Analytics segments (kudos_analytics_segments). */
  segments: AnalyticsSegment[] = [];
  /** Report downloads (kudos_export_log, append-only). */
  exportLog: ExportLogEntry[] = [];
  /** Kudos Coach bot tokens (kudos_bot_tokens), with the hash the table keeps. */
  botTokens: (BotToken & { tokenHash: string })[] = [];
  /** The MCP call log (kudos_bot_calls). */
  botCalls: BotCall[] = [];
  private botCallSeq = 0;
  /** Rate counters (kudos_bot_rate_events). */
  botRateEvents: { tokenId: string; at: Date }[] = [];
  /** Coach drafts (kudos_coach_drafts), with the bot's idempotency key. */
  coachDrafts: (CoachDraft & { idempotencyKey: string | null })[] = [];
  /** Custom special dates and hidden built-ins (kudos_special_dates). */
  specialDates: SpecialDate[] = [];
  /** Shuffles text answers in results (tests can pin it), like Postgres random(). */
  random: () => number = Math.random;
  /** Clock for ledger and redemption timestamps (tests can pin it). */
  now: () => Date = () => new Date();

  constructor(
    init: Partial<Pick<MemoryStore, "people" | "kudos" | "celebrations" | "settings" | "ledger" | "prizes" | "redemptions">> = {},
  ) {
    Object.assign(this, init);
  }

  /** Builds a store from the fake seed, anchoring "minutes ago" to `now`. */
  static fromFakeData(data: FakeData, now: Date = new Date(), settings: Partial<Settings> = {}): MemoryStore {
    return new MemoryStore({
      people: data.people.map((p) => ({ ...p })),
      celebrations: data.celebrations.map((c) => ({ personId: c.personId, kind: c.kind, month: c.month, day: c.day, year: c.year })),
      kudos: data.kudos.map((k) => ({
        id: k.id,
        giverId: k.giverId,
        recipientIds: [...k.recipientIds],
        templateId: k.templateId,
        typeId: k.typeKey ? `kudos-type-${k.typeKey}` : null,
        message: k.message,
        source: k.source,
        contextPermalink: null,
        slackChannelId: null,
        slackMessageTs: null,
        createdAt: new Date(now.getTime() - k.minutesAgo * 60_000),
      })),
      settings: { ...DEFAULT_SETTINGS, ...settings },
      prizes: data.prizes.map((p) => ({ ...clone(p), createdAt: new Date(now.getTime() - 60 * 24 * 60 * 60_000) })),
      ledger: data.ledger.map(({ minutesAgo, ...e }) => ({ ...e, createdAt: ago(now, minutesAgo)! })),
      redemptions: data.redemptions.map(({ minutesAgo, ...r }) => ({
        ...clone(r),
        requestedAt: ago(now, minutesAgo.requested)!,
        approvedAt: ago(now, minutesAgo.approved),
        orderedAt: ago(now, minutesAgo.ordered),
        shippedAt: ago(now, minutesAgo.shipped),
        deliveredAt: ago(now, minutesAgo.delivered),
        declinedAt: ago(now, minutesAgo.declined),
        cancelledAt: null,
      })),
    });
  }

  async listPeople() {
    return [...this.people].sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  async getPerson(id: string) {
    const person = this.people.find((p) => p.id === id);
    return person ? { ...person } : null;
  }

  async getPeopleBySlackIds(slackUserIds: string[]) {
    return this.people.filter((p) => p.slackUserId && slackUserIds.includes(p.slackUserId));
  }

  async getPersonByEmail(email: string) {
    const e = email.trim().toLowerCase();
    return this.people.find((p) => p.email?.toLowerCase() === e) ?? null;
  }

  /** Mirrors upsert_person_from_slack(): by Slack id, else a history-free placeholder with the email. */
  async upsertPersonFromSlack(input: SlackPersonInput, options: { create?: boolean } = {}) {
    const email = input.email?.trim().toLowerCase() || null;
    const blank = (id: string) =>
      !this.ledger.some((e) => e.personId === id || e.giverId === id) &&
      !this.kudos.some((k) => k.giverId === id || k.recipientIds.includes(id)) &&
      !this.redemptions.some((r) => r.personId === id);
    const existing =
      this.people.find((p) => p.slackUserId === input.slackUserId) ??
      (email ? this.people.find((p) => !p.slackUserId && p.email?.toLowerCase() === email && blank(p.id)) : undefined);
    // The email belongs to someone else: this profile doesn't take it over (an existing row keeps its own).
    const taken = email !== null && this.people.some((p) => p !== existing && p.email?.toLowerCase() === email);
    const fields = { ...input, email: taken ? null : email, isGuest: input.isGuest ?? false, slackTeamId: input.slackTeamId ?? null };
    if (existing) {
      Object.assign(existing, fields, { email: fields.email ?? (taken || existing.slackUserId === input.slackUserId ? existing.email : null) });
      return { person: { ...existing }, created: false };
    }
    if (options.create === false) return { person: null, created: false };
    const person: Person = { id: newId(), ...fields };
    this.people.push(person);
    return { person: { ...person }, created: true };
  }



  async insertKudos(input: NewKudos): Promise<SavedKudos> {
    const repeat = this.repeatOf(input);
    if (repeat) return repeat;
    return { ...this.insertKudosNow(input), created: true };
  }

  /** Mirrors create_kudos_once(): a used Slack request key gives back its kudos, before any check. */
  private repeatOf(input: NewKudos): SavedKudos | null {
    const id = input.slackRequestKey ? this.slackRequestKeys.get(input.slackRequestKey) : undefined;
    const kudos = id ? this.kudos.find((k) => k.id === id) : undefined;
    if (!kudos) return null;
    if (kudos.giverId !== input.giverId) throw new Error("duplicate key value violates unique constraint \"kudos_slack_request_key_idx\"");
    return { ...kudos, recipientIds: [...kudos.recipientIds], created: false };
  }

  async findKudosBySlackRequestKey(key: string) {
    const id = this.slackRequestKeys.get(key);
    const kudos = id ? this.kudos.find((k) => k.id === id) : undefined;
    return kudos ? { ...kudos, recipientIds: [...kudos.recipientIds] } : null;
  }

  async releaseSlackEvent(eventId: string) {
    this.slackEvents.delete(eventId);
  }

  async claimSlackEvent(eventId: string) {
    if (this.slackEvents.has(eventId)) return false;
    this.slackEvents.add(eventId);
    return true;
  }

  /** Mirrors create_kudos(): active teammates only, never a bot (F20). */
  private insertKudosNow(input: NewKudos): Kudos {
    if (input.recipientIds.length === 0) throw new Error("At least one recipient is required");
    const active = (id: string) => this.people.some((p) => p.id === id && p.isActive && !p.isBot);
    if (!active(input.giverId)) throw new Error("Only active teammates can give kudos");
    if (!input.recipientIds.every(active)) throw new Error("Kudos can only go to active teammates (not bots)");
    const { slackRequestKey, ...fields } = input;
    const kudos: Kudos = {
      id: newId(),
      ...fields,
      // kudos.value_id (the old templates) is never written any more.
      templateId: null,
      recipientIds: [...new Set(input.recipientIds)],
      slackChannelId: null,
      slackMessageTs: null,
      createdAt: this.now(),
      typeId: null,
      cardToken: randomUUID().replace(/-/g, ""),
    };
    this.kudos.push(kudos);
    if (slackRequestKey) this.slackRequestKeys.set(slackRequestKey, kudos.id);
    return kudos;
  }

  async setKudosSlackMessage(kudosId: string, channelId: string, ts: string) {
    const kudos = this.kudos.find((k) => k.id === kudosId);
    if (kudos) Object.assign(kudos, { slackChannelId: channelId, slackMessageTs: ts });
  }

  async listKudos(query: KudosQuery = {}) {
    const rows = this.kudos
      .filter((k) => !query.from || k.createdAt >= query.from)
      .filter((k) => !query.to || k.createdAt < query.to)
      .filter((k) => !query.personId || k.giverId === query.personId || k.recipientIds.includes(query.personId))
      .filter((k) => !query.receivedBy || k.recipientIds.includes(query.receivedBy))
      .filter((k) => !query.givenBy || k.giverId === query.givenBy)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return (query.limit ? rows.slice(0, query.limit) : rows).map((k) => ({ ...k, recipientIds: [...k.recipientIds] }));
  }

  async kudosCounts(personId: string) {
    const received = this.kudos.filter((k) => k.recipientIds.includes(personId));
    return {
      received: received.length,
      given: this.kudos.filter((k) => k.giverId === personId).length,
      givers: new Set(received.map((k) => k.giverId)).size,
    };
  }

  async listCelebrations(query: { personId?: string } = {}) {
    return this.celebrations.filter((c) => !query.personId || c.personId === query.personId).map((c) => ({ ...c }));
  }

  async setCelebration(input: CelebrationDate) {
    celebrationRowCheck(input);
    const existing = this.celebrations.find((c) => c.personId === input.personId && c.kind === input.kind);
    if (existing) Object.assign(existing, input);
    else this.celebrations.push({ ...input });
  }

  /** Mirrors the single upsert: every row checked first, then all saved (or none). */
  async setCelebrations(inputs: CelebrationDate[]) {
    const bad = inputs.find((c) => !this.people.some((p) => p.id === c.personId) || c.month < 1 || c.month > 12 || c.day < 1 || c.day > 31);
    if (bad) throw new Error(`insert or update on table "celebrations" violates a constraint (person ${bad.personId})`);
    for (const input of inputs) celebrationRowCheck(input);
    for (const input of inputs) await this.setCelebration(input);
  }

  async clearCelebration(personId: string, kind: CelebrationKind) {
    this.celebrations = this.celebrations.filter((c) => !(c.personId === personId && c.kind === kind));
  }

  async listCelebrationPrefs() {
    return this.celebrationPrefs.map((p) => ({ ...p }));
  }

  async getCelebrationPrefs(personId: string) {
    const found = this.celebrationPrefs.find((p) => p.personId === personId);
    return found ? { ...found } : defaultPrefs(personId);
  }

  /** kudos_my_counted_person(): the session's person while they're a counted teammate. */
  private myCountedPerson(): string | null {
    const me = this.people.find((p) => p.id === this.sessionPersonId);
    return me && isCountedPerson(me) ? me.id : null;
  }

  /** Mirrors kudos_my_celebrations(). */
  async getMyCelebrations(): Promise<MyCelebrations | null> {
    const me = this.myCountedPerson();
    if (!me) return null;
    const birthday = this.celebrations.find((c) => c.personId === me && c.kind === "birthday");
    const prefs = await this.getCelebrationPrefs(me);
    return {
      birthday: birthday ? { month: birthday.month, day: birthday.day } : null,
      hasStartDate: this.celebrations.some((c) => c.personId === me && c.kind === "work_anniversary"),
      birthdayPost: prefs.birthdayPost,
      anniversaryPost: prefs.anniversaryPost,
    };
  }

  /** Mirrors kudos_set_my_birthday(). */
  async setMyBirthday(month: number, day: number) {
    const me = this.myCountedPerson();
    if (!me) throw new Error("Only active teammates can set a birthday");
    if (!Number.isInteger(month) || month < 1 || month > 12) throw new PointsRuleError("Pick a month");
    if (!isValidBirthday(month, day)) throw new PointsRuleError("Pick a day that exists in that month");
    await this.setCelebration({ personId: me, kind: "birthday", month, day, year: null });
  }

  /** Mirrors kudos_clear_my_birthday(). */
  async clearMyBirthday() {
    const me = this.myCountedPerson();
    if (!me) throw new Error("Only active teammates can clear a birthday");
    await this.clearCelebration(me, "birthday");
  }

  /** kudos_write_celebration_prefs(): left out = keep. */
  private writePrefs(personId: string, patch: CelebrationPrefsPatch): CelebrationPrefs {
    let row = this.celebrationPrefs.find((p) => p.personId === personId);
    if (!row) {
      row = defaultPrefs(personId);
      this.celebrationPrefs.push(row);
    }
    if (patch.birthdayPost !== undefined) row.birthdayPost = patch.birthdayPost;
    if (patch.anniversaryPost !== undefined) row.anniversaryPost = patch.anniversaryPost;
    return { ...row };
  }

  /** Mirrors kudos_set_my_celebration_prefs(). */
  async setMyCelebrationPrefs(patch: CelebrationPrefsPatch) {
    const me = this.myCountedPerson();
    if (!me) throw new Error("Only active teammates can change their celebration settings");
    return this.writePrefs(me, patch);
  }

  /** Mirrors kudos_set_celebration_prefs_for() (service role). */
  async setCelebrationPrefsFor(personId: string, patch: CelebrationPrefsPatch) {
    if (!isCountedPerson(this.people.find((p) => p.id === personId))) throw new PointsRuleError("Only active teammates can change their celebration settings");
    return this.writePrefs(personId, patch);
  }

  /** Mirrors kudos_grant_celebration_reward(): checked and written with no await in between. */
  async grantCelebrationReward(input: CelebrationRewardInput): Promise<CelebrationRewardResult> {
    const thisYear = this.now().getUTCFullYear();
    if (input.kind !== "birthday" && input.kind !== "work_anniversary") throw new PointsRuleError("Unknown celebration");
    if (!Number.isInteger(input.year) || input.year < thisYear - 1 || input.year > thisYear + 1) throw new PointsRuleError("That year isn't this year");
    if (!Number.isInteger(input.points) || input.points < 0 || input.points > 10_000) throw new PointsRuleError("Celebration points are 0 to 10,000");
    if (!this.settings.pointsEnabled) return { granted: false, reason: "points_off" };
    if (input.points === 0) return { granted: false, reason: "no_points" };
    if (!isCountedPerson(this.people.find((p) => p.id === input.personId))) return { granted: false, reason: "not_counted" };
    if (!this.celebrations.some((c) => c.personId === input.personId && c.kind === input.kind)) return { granted: false, reason: "no_date" };
    const existing = this.celebrationRewards.find((r) => r.personId === input.personId && r.kind === input.kind && r.year === input.year);
    if (existing) return { granted: false, reason: "already", rewardId: existing.id, ledgerId: existing.ledgerId, points: existing.points };
    const id = randomUUID();
    const at = this.now();
    const entry: LedgerEntry = {
      id: newId(),
      kind: "reward",
      personId: input.personId,
      amount: input.points,
      giverId: null,
      kudosId: null,
      redemptionId: null,
      reason: null,
      createdBy: null,
      createdAt: at,
      source: "celebration",
      sourceId: id,
    };
    this.ledger.push(entry);
    this.celebrationRewards.push({ id, personId: input.personId, kind: input.kind, year: input.year, points: input.points, ledgerId: entry.id, createdAt: at });
    return { granted: true, rewardId: id, ledgerId: entry.id, points: input.points };
  }

  /** Mirrors the insert … on conflict do nothing into kudos_celebration_days. */
  async recordCelebrationDay(input: { day: string; due: CelebrationDue[] }) {
    if (this.celebrationDays.some((d) => d.day === input.day)) return false;
    this.celebrationDays.push({ day: input.day, due: input.due.map((d) => ({ ...d })), postedAt: this.now() });
    return true;
  }

  async listCelebrationDays(query: { since: string }) {
    return this.celebrationDays
      .filter((d) => d.day >= query.since)
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((d) => ({ ...d, due: d.due.map((x) => ({ ...x })) }));
  }

  async listNotificationPrefs() {
    return [...this.notificationPrefs.values()].map((p) => ({ ...p }));
  }

  async getNotificationPrefs(personId: string) {
    const saved = this.notificationPrefs.get(personId);
    return saved ? { ...saved } : { personId, requestSlack: true, requestEmail: true, requestDigest: true, updatedAt: null };
  }

  async saveNotificationPrefs(input: { personId: string; requestSlack: boolean; requestEmail: boolean; requestDigest?: boolean }) {
    // The foreign key on kudos_notification_prefs.person_id.
    if (!this.people.some((p) => p.id === input.personId)) throw new Error("save notification prefs: person not found");
    const requestDigest = input.requestDigest ?? this.notificationPrefs.get(input.personId)?.requestDigest ?? true;
    const row: NotificationPrefs = { personId: input.personId, requestSlack: input.requestSlack, requestEmail: input.requestEmail, requestDigest, updatedAt: this.now() };
    this.notificationPrefs.set(input.personId, row);
    return { ...row };
  }

  /** Mirrors kudos_claim_request_reminder(): a new row, or an unsent one whose 10-minute lease ran out. */
  async claimRequestReminder(redemptionId: string, stage: RequestReminderStage) {
    if (!this.redemptions.some((r) => r.id === redemptionId)) throw new Error("claim request reminder: redemption not found");
    const key = `${redemptionId}:${stage}`;
    const row = this.requestReminders.get(key);
    const now = this.now();
    if (row && (row.sentAt !== null || row.claimedAt.getTime() >= now.getTime() - 10 * 60_000)) return false;
    this.requestReminders.set(key, { claimedAt: now, sentAt: null });
    return true;
  }

  async markRequestReminderSent(redemptionId: string, stage: RequestReminderStage) {
    const row = this.requestReminders.get(`${redemptionId}:${stage}`);
    if (row && row.sentAt === null) row.sentAt = this.now();
  }

  async releaseRequestReminder(redemptionId: string, stage: RequestReminderStage) {
    const row = this.requestReminders.get(`${redemptionId}:${stage}`);
    if (row && row.sentAt === null) row.claimedAt = new Date(0);
  }

  async listReminderDms(weekStart: string) {
    return [...this.reminderDms.entries()].filter(([k]) => k.startsWith(`${weekStart}:`)).map(([k, v]) => ({ personId: k.slice(weekStart.length + 1), sent: v.sentAt !== null }));
  }

  /** Mirrors kudos_claim_reminder_dm(): checked and set with no await in between. */
  async claimReminderDm(weekStart: string, personId: string) {
    const key = `${weekStart}:${personId}`;
    const row = this.reminderDms.get(key);
    const now = this.now();
    if (row && (row.sentAt !== null || row.claimedAt.getTime() >= now.getTime() - 5 * 60_000)) return false;
    this.reminderDms.set(key, { claimedAt: now, sentAt: null });
    return true;
  }

  async markReminderDmSent(weekStart: string, personId: string) {
    const row = this.reminderDms.get(`${weekStart}:${personId}`);
    if (row && row.sentAt === null) row.sentAt = this.now();
  }

  async releaseReminderDm(weekStart: string, personId: string) {
    const row = this.reminderDms.get(`${weekStart}:${personId}`);
    if (row && row.sentAt === null) row.claimedAt = new Date(0);
  }

  async listCelebrationRewards(query: { ids?: string[]; personId?: string } = {}) {
    return this.celebrationRewards
      .filter((r) => (!query.ids || query.ids.includes(r.id)) && (!query.personId || r.personId === query.personId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => ({ ...r }));
  }

  async getSettings() {
    return { ...this.settings, holidaySets: [...this.settings.holidaySets], blockedGiftCardGroups: [...this.settings.blockedGiftCardGroups] };
  }

  async updateSettings(patch: Partial<Settings>) {
    // Mirrors kudos_settings_holiday_sets_check.
    if (patch.holidaySets !== undefined && (patch.holidaySets.length > 3 || !patch.holidaySets.every(isHolidaySet))) {
      throw new Error('new row for relation "settings" violates check constraint "kudos_settings_holiday_sets_check"');
    }
    // Mirrors kudos_settings_blocked_gift_card_groups_check.
    if (patch.blockedGiftCardGroups !== undefined && (patch.blockedGiftCardGroups.length > 50 || !patch.blockedGiftCardGroups.every(isGiftCardGroupId))) {
      throw new Error('new row for relation "settings" violates check constraint "kudos_settings_blocked_gift_card_groups_check"');
    }
    this.settings = {
      ...this.settings,
      ...patch,
      ...(patch.holidaySets ? { holidaySets: [...patch.holidaySets] } : {}),
      ...(patch.blockedGiftCardGroups ? { blockedGiftCardGroups: [...patch.blockedGiftCardGroups] } : {}),
    };
    return this.getSettings();
  }

  /** Mirrors the conditional update: checked and set with no await in between. */
  async claimRunMarker(marker: RunMarker, key: string) {
    if (this.settings[marker] === key) return false;
    this.settings = { ...this.settings, [marker]: key };
    return true;
  }

  async releaseRunMarker(marker: RunMarker, key: string, previous: string | null) {
    if (this.settings[marker] === key) this.settings = { ...this.settings, [marker]: previous };
  }

  // ---------------------------------------------------------------------------
  // Points (mirrors create_kudos_with_points / adjust_points)
  // ---------------------------------------------------------------------------

  async getPointsConfig(): Promise<PointsConfig> {
    const { pointsEnabled, monthlyAllowance, pointOptions, leaderboardEnabled, givingEnabledDefault, allowancePeriod, allowanceResetAt, givingMode, dollarsPerPoint } = this.settings;
    return { pointsEnabled, monthlyAllowance, pointOptions: [...pointOptions], leaderboardEnabled, givingEnabledDefault, allowancePeriod, allowanceResetAt, givingMode, dollarsPerPoint };
  }

  async listOwnerEmails() {
    return [...this.ownerEmails];
  }

  async getPersonGiving(personId: string) {
    const row = this.giving.get(personId);
    return row ? { ...row } : null;
  }

  async listPersonGiving() {
    return [...this.giving.values()].map((g) => ({ ...g }));
  }

  /** Mirrors the table's checks (amount 0-100,000; known periods); keeps the last reset and the role. */
  async savePersonGiving(input: PersonGivingInput) {
    if (!this.people.some((p) => p.id === input.personId)) throw new Error("Person not found");
    if (input.allowance !== null && (!Number.isInteger(input.allowance) || input.allowance < 0 || input.allowance > 100_000)) {
      throw new Error("The allowance must be a whole number from 0 to 100,000");
    }
    const old = this.giving.get(input.personId);
    const row: PersonGiving = {
      personId: input.personId,
      canGive: input.canGive,
      allowance: input.allowance,
      resetPeriod: input.resetPeriod,
      manualResetAt: old?.manualResetAt ?? null,
      role: old?.role ?? "member",
    };
    this.giving.set(input.personId, row);
    return { ...row };
  }

  /** Only the role changes (the table's check: member / admin / super_admin); a new row leaves everything else at the defaults. */
  async setRole(personId: string, role: KudosRole) {
    if (!this.people.some((p) => p.id === personId)) throw new Error("Person not found");
    if (!isKudosRole(role)) throw new Error(`Unknown role ${String(role)}`);
    const row: PersonGiving = {
      ...(this.giving.get(personId) ?? { personId, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null }),
      role,
    };
    this.giving.set(personId, row);
    return { ...row };
  }

  async resetAllowances(personId: string | null) {
    const now = this.now();
    if (personId === null) {
      this.settings = { ...this.settings, allowanceResetAt: now };
      return;
    }
    if (!this.people.some((p) => p.id === personId)) throw new Error("Person not found");
    const row = this.giving.get(personId) ?? { personId, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null };
    this.giving.set(personId, { ...row, manualResetAt: now });
  }

  async listLedger(query: LedgerQuery = {}) {
    const rows = this.ledger
      .filter((e) => !query.personId || e.personId === query.personId)
      .filter((e) => !query.giverId || (e.kind === "give" && e.giverId === query.giverId))
      .filter((e) => !query.kinds || query.kinds.includes(e.kind))
      .filter((e) => !query.from || e.createdAt >= query.from)
      .filter((e) => !query.to || e.createdAt < query.to)
      .sort((a, b) => (a.createdAt.getTime() - b.createdAt.getTime()) * (query.newestFirst ? -1 : 1));
    const start = query.offset ?? 0;
    return rows.slice(start, query.limit === undefined ? undefined : start + query.limit).map((e) => ({ ...e }));
  }

  async pointsBalances() {
    return [...new Set(this.ledger.map((e) => e.personId))].map((personId) => ({ personId, ...balanceOf(this.ledger, personId) }));
  }

  async pointsLeaderboard(query: { from?: Date; to?: Date; limit: number }) {
    const gives = this.ledger.filter(
      (e) => e.kind === "give" && (!query.from || e.createdAt >= query.from) && (!query.to || e.createdAt < query.to),
    );
    return leaderboard(gives, undefined, query.limit);
  }

  private addLedger(e: Omit<LedgerEntry, "id" | "createdAt" | "giverId" | "kudosId" | "redemptionId" | "reason" | "createdBy"> & Partial<LedgerEntry>) {
    const entry: LedgerEntry = {
      giverId: null,
      kudosId: null,
      redemptionId: null,
      reason: null,
      createdBy: null,
      ...e,
      id: newId(),
      createdAt: this.now(),
    };
    this.ledger.push(entry);
    return entry;
  }

  private available(personId: string) {
    return balanceOf(this.ledger, personId).available;
  }

  async insertKudosWithPoints(input: NewKudosWithPoints): Promise<SavedKudos> {
    const repeat = this.repeatOf(input);
    if (repeat) return repeat;
    const { recipientIds, points } = input;
    if (recipientIds.length === 0) throw new PointsRuleError("A kudos needs at least one recipient");
    if (points.length !== recipientIds.length) throw new PointsRuleError("Give a points amount for each recipient");
    if (recipientIds.includes(input.giverId)) throw new PointsRuleError("You cannot give kudos or points to yourself");
    if (new Set(recipientIds).size !== recipientIds.length) throw new PointsRuleError("Each recipient can only be listed once");
    if (points.some((a) => !Number.isInteger(a) || a < 0)) throw new PointsRuleError("Points cannot be negative");
    const total = points.reduce((n, a) => n + a, 0);
    if (total > 0) {
      if (!this.settings.pointsEnabled) throw new PointsRuleError("Points are turned off, so kudos cannot carry points right now");
      const giver = this.people.find((p) => p.id === input.giverId);
      if (!giver) throw new PointsRuleError("Unknown giver");
      const own = this.giving.get(input.giverId);
      // Mirrors create_kudos_with_points(): the role counts only for an active, non-guest, non-bot
      // teammate. A super admin: any whole number up to the limit, no switch, allowance or window.
      // Everyone else: only the preset amounts. Admin-only point giving: members are refused;
      // admins keep their switch and allowance.
      const role = countedRole(giver, own);
      if (role === "super_admin") {
        if (points.some((a) => a > MAX_POINTS_PER_PERSON)) throw new PointsRuleError(OVER_MAX_POINTS_TEXT.replace(/\.$/, ""));
      } else if (points.some((a) => a > 0 && !this.settings.pointOptions.includes(a))) {
        throw new PointsRuleError(`Points must be one of the allowed amounts (${this.settings.pointOptions.join(", ")})`);
      }
      if (role !== "super_admin") {
        if (this.settings.givingMode === "admins_only" && role !== "admin") {
          throw new PointsRuleError("Only admins can give points right now, so kudos cannot carry points. Send it without points");
        }
        const giving = effectiveGiving(this.settings, countedGiving(giver, own));
        if (!giving.canGive) throw new PointsRuleError("Giving points is turned off for you, so kudos cannot carry points. Send it without points");
        const used = allowanceUsed(this.ledger, input.giverId, allowanceWindow(this.now(), input.timeZone, giving.period, giving.resetAt));
        if (used + total > giving.allowance) {
          throw new PointsRuleError(
            `Not enough points left ${periodPhrase(giving.period)}: ${used} of ${giving.allowance} used, ${total} more requested`,
          );
        }
      }
    }
    const { points: _points, timeZone: _tz, ...kudosInput } = input;
    const kudos = this.insertKudosNow(kudosInput);
    recipientIds.forEach((personId, i) => {
      const amount = points[i]!;
      if (amount > 0) this.addLedger({ kind: "give", personId, amount, giverId: input.giverId, kudosId: kudos.id });
    });
    return { ...kudos, recipientIds: [...kudos.recipientIds], created: true };
  }

  async adjustPoints(input: PointsAdjustmentInput) {
    if (!Number.isInteger(input.amount) || input.amount === 0) throw new PointsRuleError("Enter a points amount other than zero");
    if (input.reason.trim().length < 3) throw new PointsRuleError("A reason is required for every adjustment");
    if (!this.people.some((p) => p.id === input.personId)) throw new PointsRuleError("Unknown person");
    const available = this.available(input.personId);
    if (available + input.amount < 0) throw new PointsRuleError(`That would take the balance below zero (${available} available)`);
    return { ...this.addLedger({ kind: "adjust", personId: input.personId, amount: input.amount, reason: input.reason.trim(), createdBy: input.actor }) };
  }

  /** Mirrors adjust_points_once(). */
  async adjustPointsOnce(input: PointsAdjustmentInput & { requestKey: string }) {
    const seen = this.requestEntries(input.requestKey);
    if (seen) return { created: false, entry: seen[0]! };
    const entry = await this.adjustPoints(input);
    this.pointsRequests.set(input.requestKey, [entry.id]);
    return { created: true, entry };
  }

  /** Mirrors adjust_points_bulk_once(). */
  async adjustPointsBulkOnce(input: BulkAdjustmentInput & { requestKey: string }) {
    const seen = this.requestEntries(input.requestKey);
    if (seen) return { created: false, entries: seen };
    const entries = await this.adjustPointsBulk(input);
    this.pointsRequests.set(input.requestKey, entries.map((e) => e.id));
    return { created: true, entries };
  }

  private requestEntries(key: string): LedgerEntry[] | null {
    if (!POINTS_REQUEST_KEY.test(key)) throw new PointsRuleError("This form is out of date. Reload the page and try again");
    const ids = this.pointsRequests.get(key);
    return ids ? this.ledger.filter((e) => ids.includes(e.id)).map((e) => ({ ...e })) : null;
  }

  /** Mirrors adjust_points_bulk(): every check for everyone first, then all the rows. */
  async adjustPointsBulk(input: BulkAdjustmentInput) {
    if (!Number.isInteger(input.amount) || input.amount === 0) throw new PointsRuleError("Enter a points amount other than zero");
    if (input.reason.trim().length < 3) throw new PointsRuleError("A reason is required for every adjustment");
    const ids = [...new Set(input.personIds.filter(Boolean))].sort();
    if (ids.length === 0) throw new PointsRuleError("Pick at least one person");
    if (ids.length > BULK_ADJUST_MAX) throw new PointsRuleError(`Pick at most ${BULK_ADJUST_MAX} people at once`);
    const people = ids.map((id) => this.people.find((p) => p.id === id));
    if (people.some((p) => !p)) throw new PointsRuleError("Unknown person");
    if (input.amount < 0) {
      const short = people
        .map((p) => ({ name: p!.displayName, available: this.available(p!.id) }))
        .filter((x) => x.available + input.amount < 0)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => `${x.name} (${x.available} available)`);
      if (short.length > 0) throw new PointsRuleError(`That would take these balances below zero, so nothing was changed: ${short.join(", ")}`);
    }
    return ids.map((personId) => ({ ...this.addLedger({ kind: "adjust", personId, amount: input.amount, reason: input.reason.trim(), createdBy: input.actor }) }));
  }

  // ---------------------------------------------------------------------------
  // Prize catalogue
  // ---------------------------------------------------------------------------

  async listPrizes(query: PrizeQuery = {}) {
    return this.prizes
      .filter((p) => !query.category || p.category === query.category)
      .filter((p) => query.includeHidden || (p.isPublished && !p.isArchived && !p.stockHidden))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map(clone);
  }

  async getPrize(id: string) {
    const prize = this.prizes.find((p) => p.id === id);
    return prize ? clone(prize) : null;
  }

  /** Mirrors save_prize(): checked first, then applied with no await in between (all or nothing). */
  async savePrize(id: string | null, input: PrizeInput, options: SavePrizeOptions = {}) {
    const existing = id ? this.prizes.find((p) => p.id === id) : undefined;
    if (id && !existing) throw new Error("Prize not found");
    // Mirrors kudos_add_catalog_gift_card(): the block is checked in the same step as the save.
    if (options.catalogGroup !== undefined && this.settings.blockedGiftCardGroups.includes(options.catalogGroup)) throw new GiftCardGroupBlockedError(options.catalogGroup);
    // The primary key: a new prize can't take an id that's in use (as the insert in save_prize()).
    if (!id && options.newId && this.prizes.some((p) => p.id === options.newId)) {
      throw new Error('duplicate key value violates unique constraint "prizes_pkey"');
    }
    // The table checks (prize_denominations.value_cents 1..100,000,000).
    const bad = input.denominations.find((d) => !Number.isInteger(d.valueCents) || d.valueCents < 1 || d.valueCents > MAX_DENOMINATION_CENTS);
    if (bad) throw new Error(`new row for relation "prize_denominations" violates check constraint (value_cents ${bad.valueCents})`);
    const prizeId = existing?.id ?? options.newId ?? newId();
    const denominations = (existing?.denominations ?? []).map((d) => ({ ...d }));
    const denomPlan = syncChildren(denominations, input.denominations, denominationKey, denominationKey);
    for (const id of denomPlan.deactivate) denominations.find((d) => d.id === id)!.isActive = false;
    for (const u of denomPlan.update) {
      const { id: _id, tremendousProductId, ...fields } = u.input;
      const row = denominations.find((d) => d.id === u.id)!;
      // Left out = keep the saved product mapping.
      Object.assign(row, fields, { sortOrder: u.sortOrder, tremendousProductId: tremendousProductId === undefined ? row.tremendousProductId : tremendousProductId });
    }
    for (const i of denomPlan.insert) {
      const { id: _id, tremendousProductId, ...fields } = i.input;
      denominations.push({ ...fields, id: newId(), prizeId, sortOrder: i.sortOrder, tremendousProductId: tremendousProductId ?? null });
    }
    const variants = (existing?.variants ?? []).map((v) => ({ ...v }));
    const variantPlan = syncChildren(variants, input.variants, variantKey, variantKey);
    for (const id of variantPlan.deactivate) variants.find((v) => v.id === id)!.isActive = false;
    for (const u of variantPlan.update) {
      const { id: _id, stockWas: _was, ...fields } = u.input;
      const row = variants.find((v) => v.id === u.id)!;
      Object.assign(row, fields, { stock: stockToSave(u.input, u.input.id === u.id, row.stock), sortOrder: u.sortOrder });
    }
    for (const i of variantPlan.insert) {
      const { id: _id, stockWas: _was, ...fields } = i.input;
      variants.push({ ...fields, size: fields.size.trim(), color: fields.color.trim(), id: newId(), prizeId, sortOrder: i.sortOrder });
    }
    const prize: Prize = {
      id: prizeId,
      type: input.type,
      category: input.category,
      name: input.name.trim(),
      description: input.description.trim(),
      brand: input.brand?.trim() || null,
      // A premium gift's points change only on the Gift shelf or by a price review (as save_prize()).
      pointCost: existing?.type === "premium_gift" ? existing.pointCost : input.pointCost,
      stock: existing ? stockToSave(input, true, existing.stock) : input.stock,
      isPublished: input.isPublished,
      isArchived: existing?.isArchived ?? false,
      isExample: existing?.isExample ?? false,
      // No order given: a new prize goes to the end, an edit keeps its place (as save_prize()).
      sortOrder: input.sortOrder ?? existing?.sortOrder ?? this.prizes.reduce((end, p) => Math.max(end, p.sortOrder + 1), 0),
      denominations,
      variants,
      images: [
        ...(existing?.images ?? []),
        ...(options.images ?? []).map((image, i) => ({ id: newId(), prizeId, ...image, sortOrder: (existing?.images.length ?? 0) + i })),
      ],
      createdAt: existing?.createdAt ?? this.now(),
      amountMode: input.amountMode ?? existing?.amountMode ?? "fixed",
      amountMinCents: input.amountMinCents !== undefined ? input.amountMinCents : (existing?.amountMinCents ?? null),
      amountMaxCents: input.amountMaxCents !== undefined ? input.amountMaxCents : (existing?.amountMaxCents ?? null),
      tremendousProductId: input.tremendousProductId !== undefined ? input.tremendousProductId : (existing?.tremendousProductId ?? null),
      questions: input.questions ?? existing?.questions ?? [],
      // save_prize() never sets it: an edit keeps it, a new prize (or a copy) starts unfeatured.
      isFeatured: existing?.isFeatured ?? false,
      productType: input.productType !== undefined ? input.productType : (existing?.productType ?? null),
      ...(options.catalogGroup !== undefined ? { giftCardGroup: options.catalogGroup } : {}),
    };
    // The table check (prizes_amount_mode_check).
    if (prize.amountMode === "any") {
      const { amountMinCents: min, amountMaxCents: max } = prize;
      if (prize.type !== "gift_card" || !min || !max || min < 1 || max < min || max > MAX_DENOMINATION_CENTS) {
        throw new Error('new row for relation "prizes" violates check constraint "prizes_amount_mode_check"');
      }
    }
    if (existing) Object.assign(existing, prize);
    else this.prizes.push(prize);
    return clone(prize);
  }

  /** Mirrors kudos_reorder_prizes(): exactly the unarchived prizes, each once; archived ones follow. */
  async reorderPrizes(ids: readonly string[]) {
    if (ids.length === 0) throw new PointsRuleError("Send the prizes in their new order");
    const active = this.prizes.filter((p) => !p.isArchived);
    const sent = new Set(ids);
    if (sent.size !== ids.length || active.length !== ids.length || active.some((p) => !sent.has(p.id))) throw new PointsRuleError(PRIZE_ORDER_CHANGED_TEXT);
    ids.forEach((id, i) => (this.prizes.find((p) => p.id === id)!.sortOrder = i));
    this.prizes
      .filter((p) => p.isArchived)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .forEach((p, i) => (p.sortOrder = ids.length + i));
  }

  async setPrizeFlags(id: string, flags: PrizeFlags) {
    const prize = this.prizes.find((p) => p.id === id);
    if (!prize) throw new Error("Prize not found");
    if (flags.isPublished !== undefined) prize.isPublished = flags.isPublished;
    if (flags.isArchived !== undefined) prize.isArchived = flags.isArchived;
    if (flags.isFeatured !== undefined) prize.isFeatured = flags.isFeatured;
  }

  async setProductType(id: string, productType: ProductType | null) {
    const prize = this.prizes.find((p) => p.id === id);
    if (!prize) throw new Error("Prize not found");
    prize.productType = productType;
  }

  /** Mirrors kudos_sync_gift_card(): gift cards that aren't archived; a picture added only while there's none. */
  async updateCatalogGiftCard(prizeId: string, patch: CatalogGiftCardPatch) {
    const prize = this.prizes.find((p) => p.id === prizeId);
    if (!prize || prize.type !== "gift_card" || prize.isArchived) return false;
    if (patch.expect && ((prize.amountMode ?? "fixed") !== patch.expect.amountMode || savedGiftCardProduct(prize) !== patch.expect.productId)) return false;
    if (patch.giftCardGroup !== undefined && patch.giftCardGroup !== null && !/^[a-z0-9_]{1,60}$/.test(patch.giftCardGroup)) {
      throw new Error('new row for relation "prizes" violates check constraint "prizes_gift_card_group_check"');
    }
    const min = patch.amountMinCents ?? prize.amountMinCents ?? null;
    const max = patch.amountMaxCents ?? prize.amountMaxCents ?? null;
    if ((patch.amountMinCents !== undefined || patch.amountMaxCents !== undefined) && prize.amountMode === "any") {
      if (!min || !max || min < 1 || max < min || max > MAX_DENOMINATION_CENTS) {
        throw new Error('new row for relation "prizes" violates check constraint "prizes_amount_mode_check"');
      }
    }
    if (patch.name !== undefined) prize.name = patch.name.trim();
    if (patch.brand !== undefined) prize.brand = patch.brand.trim() || null;
    if (patch.description !== undefined) prize.description = patch.description.trim();
    if (patch.giftCardGroup !== undefined) prize.giftCardGroup = patch.giftCardGroup;
    if (prize.amountMode === "any") {
      if (patch.amountMinCents !== undefined) prize.amountMinCents = patch.amountMinCents;
      if (patch.amountMaxCents !== undefined) prize.amountMaxCents = patch.amountMaxCents;
    }
    if (patch.hide) prize.stockHidden = true;
    else if (patch.showAgain) prize.stockHidden = false;
    if (patch.image) {
      const { replaceId, url, alt } = patch.image;
      const old = replaceId ? prize.images.find((i) => i.id === replaceId && !i.storagePath) : undefined;
      if (old) Object.assign(old, { url, alt });
      else if (!replaceId && prize.images.length === 0) prize.images.push({ id: newId(), prizeId, storagePath: null, url, alt, sortOrder: 0 });
    }
    return true;
  }

  /** Mirrors kudos_set_gift_card_group_block(): blocking archives the group's cards in the same step. */
  async setGiftCardGroupBlock(group: string, blocked: boolean) {
    if (!isGiftCardGroupId(group)) throw new PointsRuleError("Pick a gift card group");
    const groups = this.settings.blockedGiftCardGroups;
    const was = groups.includes(group);
    if (blocked && !was) this.settings = { ...this.settings, blockedGiftCardGroups: [...groups, group] };
    if (!blocked && was) this.settings = { ...this.settings, blockedGiftCardGroups: groups.filter((g) => g !== group) };
    let archived = 0;
    if (blocked) {
      for (const p of this.prizes) {
        if (p.type !== "gift_card" || p.isArchived || p.giftCardGroup !== group) continue;
        p.isArchived = true;
        archived += 1;
      }
    }
    return { changed: was !== blocked, archived };
  }

  async addPrizeImage(prizeId: string, image: PrizeImageInput) {
    const prize = this.prizes.find((p) => p.id === prizeId);
    if (!prize) throw new Error("Prize not found");
    if ((image.storagePath === null) === (image.url === null)) throw new Error("An image needs a Storage path or a URL");
    const created: PrizeImage = { id: newId(), prizeId, ...image, sortOrder: prize.images.length };
    prize.images.push(created);
    return { ...created };
  }

  async removePrizeImage(imageId: string) {
    for (const prize of this.prizes) prize.images = prize.images.filter((i) => i.id !== imageId);
  }

  async uploadPrizeImage(path: string, data: Blob, contentType: string, options: { upsert?: boolean } = {}) {
    // Like Storage: an object that's already there is replaced only with upsert.
    if (this.uploads.has(path) && !options.upsert) throw new Error("upload image: The resource already exists");
    this.uploads.set(path, { data: Buffer.from(await data.arrayBuffer()), contentType });
  }

  async reorderPrizeImages(prizeId: string, ids: readonly string[]) {
    const prize = this.prizes.find((p) => p.id === prizeId);
    if (!prize || !isSameImageSet(prize.images, ids)) throw new PointsRuleError(PHOTO_ORDER_CHANGED_TEXT);
    const byId = new Map(prize.images.map((i) => [i.id, i]));
    prize.images = ids.map((id, n) => Object.assign(byId.get(id)!, { sortOrder: n }));
  }

  async setPrizeImageAlt(prizeId: string, imageId: string, alt: string) {
    const image = this.prizes.find((p) => p.id === prizeId)?.images.find((i) => i.id === imageId);
    if (!image) throw new PointsRuleError(PHOTO_ORDER_CHANGED_TEXT);
    image.alt = alt.slice(0, 200);
  }

  async removePrizeImages(prizeId: string, imageIds: readonly string[]) {
    const prize = this.prizes.find((p) => p.id === prizeId);
    if (prize) prize.images = prize.images.filter((i) => !imageIds.includes(i.id));
  }

  async addPrizeImages(prizeId: string, images: readonly PrizeImageInput[]) {
    const prize = this.prizes.find((p) => p.id === prizeId);
    if (!prize) throw new Error("Prize not found");
    if (images.some((image) => (image.storagePath === null) === (image.url === null))) throw new Error("An image needs a Storage path or a URL");
    const start = prize.images.reduce((n, i) => Math.max(n, i.sortOrder + 1), 0);
    const created = images.map((image, n): PrizeImage => ({ id: newId(), prizeId, ...image, alt: image.alt.slice(0, 200), sortOrder: start + n }));
    prize.images.push(...created);
    return created.map((c) => ({ ...c }));
  }

  async removeUnusedPrizeImageObjects(prizeId: string, paths: readonly string[]) {
    const used = new Set(this.prizes.flatMap((p) => p.images.map((i) => i.storagePath).filter(Boolean)));
    for (const path of paths) if (path.startsWith(`prizes/${prizeId}/`) && !used.has(path)) this.uploads.delete(path);
  }

  async usedPrizeImagePaths(paths: readonly string[]) {
    const used = new Set(this.prizes.flatMap((p) => p.images.map((i) => i.storagePath).filter((x): x is string => Boolean(x))));
    return new Set(paths.filter((path) => used.has(path)));
  }

  async setPrizeDescription(prizeId: string, description: string) {
    const prize = this.prizes.find((p) => p.id === prizeId);
    if (!prize) throw new Error("Prize not found");
    // Like the column's check: 2000 characters (code points), never half an emoji.
    prize.description = [...description].slice(0, 2000).join("");
  }

  async prizeImageUrls(images: PrizeImage[]) {
    const out = new Map<string, string>();
    for (const image of images) {
      if (image.url) out.set(image.id, image.url);
      else if (image.storagePath) {
        const upload = this.uploads.get(image.storagePath);
        if (upload) out.set(image.id, `data:${upload.contentType};base64,${upload.data.toString("base64")}`);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Redemptions (mirrors request_redemption / transition_redemption)
  // ---------------------------------------------------------------------------

  async listRequestRows(statuses?: readonly Redemption["status"][]) {
    const people = new Map(this.people.map((p) => [p.id, p]));
    const prizes = new Map(this.prizes.map((p) => [p.id, p]));
    return this.redemptions.filter((r) => !statuses || statuses.includes(r.status)).map((r) => {
      const person = people.get(r.personId);
      const prize = prizes.get(r.prizeId);
      return {
        redemption: clone({
          id: r.id, status: r.status, decidedBy: r.decidedBy, requestedAt: r.requestedAt, prizeType: prize?.type,
          prizeName: r.prizeName, optionLabel: r.optionLabel, answers: r.answers, points: r.points,
          denominationId: r.denominationId, variantId: r.variantId, valueCents: r.valueCents,
          provider: r.provider, providerStatus: r.providerStatus, providerRef: r.providerRef, tremendousProductId: r.tremendousProductId,
        }),
        name: person?.realName ?? person?.displayName ?? "Unknown",
        prize: prize && { type: prize.type, denominations: clone(prize.denominations.filter((d) => d.id === r.denominationId)) },
      };
    });
  }

  async countRedemptions(statuses: readonly Redemption["status"][]) {
    return this.redemptions.filter((r) => statuses.includes(r.status)).length;
  }

  async listRequestStates(statuses: readonly Redemption["status"][]) {
    return this.redemptions.filter((r) => statuses.includes(r.status)).map(({ status, provider, providerStatus }) => ({ status, provider, providerStatus }));
  }

  async listRedemptions(query: RedemptionQuery = {}) {
    const rows = this.redemptions
      .filter((r) => !query.ids || query.ids.includes(r.id))
      .filter((r) => !query.personId || r.personId === query.personId)
      .filter((r) => !query.statuses || query.statuses.includes(r.status))
      .filter((r) => !query.from || r.requestedAt >= query.from)
      .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime());
    return (query.limit ? rows.slice(0, query.limit) : rows).map(clone);
  }

  async getRedemption(id: string) {
    const r = this.redemptions.find((x) => x.id === id);
    return r ? clone(r) : null;
  }

  async placeRedemption(input: NewRedemption & { requestKey: string }) {
    const seen = this.requestKeys.get(`${input.personId}:${input.requestKey}`);
    const existing = seen ? this.redemptions.find((r) => r.id === seen) : undefined;
    if (existing) return { redemption: clone(existing), created: false, addressSaved: false };
    const redemption = await this.requestRedemption(input);
    // Mirrors kudos_place_redemption(): the address and the order together, or neither.
    const addressSaved = redemption.shipping ? this.storeAddress(input.personId, redemption.shipping as ConfirmedDelivery, input.saveAddress ?? false) : false;
    return { redemption, created: true, addressSaved };
  }

  async requestRedemption(input: NewRedemption) {
    if (!this.settings.pointsEnabled) throw new PointsRuleError("Points are turned off, so the prize shop is closed");
    const person = this.people.find((p) => p.id === input.personId && p.isActive && !p.isBot && !p.isGuest);
    if (!person) throw new PointsRuleError("Only active teammates can redeem prizes");
    const key = input.requestKey ? `${person.id}:${input.requestKey}` : null;
    const replay = key ? this.redemptions.find((r) => r.id === this.requestKeys.get(key)) : undefined;
    if (replay) return clone(replay);
    const prize = this.prizes.find((p) => p.id === input.prizeId);
    if (!prize || !prize.isPublished || prize.isArchived) throw new PointsRuleError("That prize is not available");
    if (prize.stockHidden) throw new PointsRuleError("That gift is out of stock right now");

    let cost: number;
    let label: string | null = null;
    let snapshot: Pick<Redemption, "tremendousProductId" | "valueCents" | "currency"> = { tremendousProductId: null, valueCents: null, currency: null };
    const amount = input.amount ?? null;
    let reserve: (() => void) | null = null;
    let shipping: ConfirmedDelivery | null = null;
    if (prize.type === "gift_card") {
      if (input.variantId) throw new PointsRuleError("Gift cards have amounts, not sizes");
      if (isAnyAmount(prize)) {
        // Mirrors kudos_request_redemption(): dollars with at most 2 decimals, in the prize's range, priced here.
        if (input.denominationId) throw new PointsRuleError("This gift card takes an amount you type, not one from a list");
        if (amount === null) throw new PointsRuleError("Enter an amount");
        if (!(amount > 0) || !/^\d+(\.\d{1,2})?$/.test(String(amount))) throw new PointsRuleError(AMOUNT_FORMAT_MESSAGE);
        const cents = Math.round(amount * 100);
        const problem = amountProblem(prize, cents, this.settings.dollarsPerPoint);
        if (problem) throw new PointsRuleError(problem);
        if (!prize.tremendousProductId) throw new PointsRuleError("That gift card isn't set up yet. Ask an admin to pick its gift card");
        cost = pointsForAmount(cents, this.settings.dollarsPerPoint)!;
        label = amountLabel(cents);
        snapshot = { tremendousProductId: prize.tremendousProductId, valueCents: cents, currency: "USD" };
      } else {
        if (amount !== null) throw new PointsRuleError("Pick one of the gift card amounts");
        const denom = prize.denominations.find((d) => d.id === input.denominationId && d.isActive);
        if (!denom) throw new PointsRuleError("Pick one of the gift card amounts");
        cost = denom.pointCost;
        label = formatDenomination(denom.valueCents);
        snapshot = { tremendousProductId: denom.tremendousProductId ?? null, valueCents: denom.valueCents, currency: "USD" };
      }
    } else if (prize.type === "apparel" || prize.type === "premium_gift") {
      const variant = prize.type === "apparel" ? prize.variants.find((v) => v.id === input.variantId && v.isActive) : undefined;
      if (prize.type === "apparel") {
        if (input.denominationId || amount !== null) throw new PointsRuleError("Apparel has sizes and colors, not amounts");
        if (!variant) throw new PointsRuleError("Pick one of the sizes and colors");
        if (variant.stock <= 0) throw new PointsRuleError("That size and color is out of stock");
      } else if (input.denominationId || input.variantId || amount !== null) {
        throw new PointsRuleError("This gift has no options to pick");
      }
      shipping = cleanDelivery(input.shipping);
      if (variant) {
        cost = prize.pointCost!;
        label = variantLabel(variant);
        reserve = () => {
          variant.stock -= 1;
        };
      } else {
        // Priced here, never by the client: the sale points while the sale is on.
        cost = activePointCost(prize, this.now())!;
      }
    } else {
      if (input.denominationId || input.variantId || amount !== null) throw new PointsRuleError("This prize has no options to pick");
      if (prize.stock !== null && prize.stock <= 0) throw new PointsRuleError("That prize is out of stock");
      cost = prize.pointCost!;
      if (prize.stock !== null) {
        reserve = () => {
          prize.stock! -= 1;
        };
      }
    }

    const checked = checkAnswers(questionsOf(prize), input.answers);
    if (!checked.ok) throw new PointsRuleError(checked.message);
    const available = this.available(person.id);
    if (available < cost) throw new PointsRuleError(`Not enough points: ${available} available, ${cost} needed`);
    const since = this.now().getTime() - DUPLICATE_REQUEST_WINDOW_MS;
    const duplicate = this.redemptions.some(
      (r) =>
        r.personId === person.id &&
        r.prizeId === prize.id &&
        r.denominationId === (input.denominationId ?? null) &&
        r.variantId === (input.variantId ?? null) &&
        (amount === null || r.valueCents === snapshot.valueCents) &&
        r.status !== "declined" &&
        r.status !== "cancelled" &&
        r.requestedAt.getTime() > since,
    );
    if (duplicate) throw new PointsRuleError(DUPLICATE_REQUEST_MESSAGE);

    reserve?.();
    const redemption: Redemption = {
      id: newId(),
      personId: person.id,
      prizeId: prize.id,
      denominationId: input.denominationId,
      variantId: input.variantId,
      prizeName: prize.name,
      optionLabel: label,
      points: cost,
      stockReserved: reserve !== null,
      status: "requested",
      shipping,
      trackingUrl: null,
      adminNote: null,
      provider: "manual",
      providerRef: null,
      providerStatus: null,
      providerMessage: null,
      providerUpdatedAt: null,
      requestedAt: this.now(),
      approvedAt: null,
      orderedAt: null,
      shippedAt: null,
      deliveredAt: null,
      declinedAt: null,
      cancelledAt: null,
      decidedBy: null,
      decidedByPersonId: null,
      answers: checked.answers,
      requestKey: input.requestKey ?? null,
      ...snapshot,
    };
    this.redemptions.push(redemption);
    if (key) this.requestKeys.set(key, redemption.id);
    this.addLedger({ kind: "hold", personId: person.id, amount: cost, redemptionId: redemption.id });
    return clone(redemption);
  }

  async transitionRedemption(input: RedemptionTransitionInput) {
    return this.transition(input);
  }

  /** Mirrors redeem_redemption(): both steps run with no await in between, so nothing interleaves. */
  async redeemRedemption(input: { redemptionId: string; actor: string; providerRef?: string | null }) {
    const r = this.redemptions.find((x) => x.id === input.redemptionId);
    if (!r) throw new PointsRuleError("Redemption not found");
    const prize = this.prizes.find((p) => p.id === r.prizeId);
    if (!redeemsInOneStep(prize?.type)) throw new PointsRuleError("Only custom prizes and donations are marked redeemed in one step");
    if (r.status === "delivered") return { redeemed: false, redemption: clone(r) };
    const step = { redemptionId: r.id, actor: input.actor, note: null, trackingUrl: null, giftCardCode: null, providerRef: input.providerRef ?? null };
    if (r.status === "approved") this.transition({ ...step, to: "ordered" });
    if (r.status === "ordered" || r.status === "shipped") return { redeemed: true, redemption: this.transition({ ...step, to: "delivered" }) };
    throw new PointsRuleError(`Only approved requests can be marked redeemed (this one is ${r.status})`);
  }

  private transition(input: RedemptionTransitionInput): Redemption {
    const r = this.redemptions.find((x) => x.id === input.redemptionId);
    if (!r) throw new PointsRuleError("Redemption not found");
    const plan = planTransition(r.status, input.to);
    if (!plan.ok) throw new PointsRuleError(plan.message);
    const vendorBlock = vendorGuard(r, input.to, input.providerRef);
    if (vendorBlock) throw new PointsRuleError(vendorBlock);
    const prize = this.prizes.find((p) => p.id === r.prizeId);
    const code = input.giftCardCode?.trim() || null;
    if (code && prize?.type !== "gift_card") throw new PointsRuleError("Only gift cards have a code");
    if (isQueuePrize(prize?.type)) {
      const bought = this.giftOrders.find((o) => o.redemptionId === r.id);
      const claimed = this.openClaim({ kind: "request", id: r.id });
      if (input.to === "declined" && claimed) throw new PointsRuleError("Someone is buying it (it's claimed in the Order queue), so it can't be declined until they release it");
      if (input.to === "ordered" && !(bought?.retailer && claimed)) throw new PointsRuleError("Claim it in the Order queue, then record the purchase there");
      if (input.to === "shipped" && !(bought && r.trackingCarrier && (r.trackingUrl || r.trackingNumber))) throw new PointsRuleError("Mark it shipped in the Order queue, with the carrier and the tracking");
      if (input.to === "delivered" && r.status !== "shipped") throw new PointsRuleError("Mark it shipped (with the tracking) first");
    }

    if (plan.ledger) this.addLedger({ kind: plan.ledger, personId: r.personId, amount: r.points, redemptionId: r.id, createdBy: input.actor });
    if (plan.restock && prize && r.stockReserved) {
      const variant = prize.variants.find((v) => v.id === r.variantId);
      if (variant) variant.stock += 1;
      else if (prize.stock !== null) prize.stock += 1;
    }
    if (code) this.giftCardCodes.set(r.id, sealGiftCode(code));
    r.status = input.to;
    r[STATUS_TIMESTAMP[input.to]] = this.now();
    // Tracking for things we ship comes only from shipOrder(), which checks it.
    if (!isQueuePrize(prize?.type)) r.trackingUrl = input.trackingUrl?.trim() || r.trackingUrl;
    else if (input.to === "ordered" || input.to === "shipped" || input.to === "delivered") this.orderDmDue({ kind: "request", id: r.id }, input.to);
    r.adminNote = input.note?.trim() || r.adminNote;
    r.providerRef = input.providerRef?.trim() || r.providerRef;
    return clone(r);
  }

  /** Mirrors record_redemption_provider(). */
  async recordProviderAttempt(input: ProviderAttemptInput) {
    return this.recordProviderAttemptNow(input);
  }

  private recordProviderAttemptNow(input: ProviderAttemptInput) {
    const r = this.redemptions.find((x) => x.id === input.redemptionId);
    if (!r) throw new PointsRuleError("Redemption not found");
    if (r.status !== "approved" && r.status !== "ordered") {
      throw new PointsRuleError(`Only approved or ordered redemptions go to a fulfillment provider (this one is ${r.status})`);
    }
    if (r.providerStatus === "placed" && input.status !== "placed") {
      throw new PointsRuleError(`That ${r.provider} order was already completed, so it can't go back to ${input.status}`);
    }
    r.provider = input.provider;
    r.providerStatus = input.status;
    r.providerRef = input.providerRef?.trim() || r.providerRef;
    r.providerMessage = input.message?.trim().slice(0, 500) || null;
    r.providerUpdatedAt = this.now();
    return clone(r);
  }

  /** Mirrors claim_redemption_provider(): checked and set with no await in between. */
  async claimProviderAttempt(input: { redemptionId: string; provider: ProviderAttemptInput["provider"]; expectedStatus: Redemption["providerStatus"]; message: string }) {
    const r = this.redemptions.find((x) => x.id === input.redemptionId);
    if (!r) throw new PointsRuleError("Redemption not found");
    if (r.providerStatus !== input.expectedStatus) {
      const vendor = (r.provider === "manual" ? input.provider : r.provider).replace(/^./, (c) => c.toUpperCase());
      throw new PointsRuleError(`This request is already being ordered from ${vendor}. Refresh in a moment to see where it stands`);
    }
    return this.recordProviderAttemptNow({ redemptionId: r.id, provider: input.provider, status: "pending", providerRef: null, message: input.message });
  }

  async getGiftCardCode(redemptionId: string) {
    const stored = this.giftCardCodes.get(redemptionId);
    return stored ? openGiftCode(stored) : null;
  }

  // ---------------------------------------------------------------------------
  // Slack approvals (mirror kudos_act_on_redemption / kudos_cancel_redemption*)
  // ---------------------------------------------------------------------------

  /** Checked and applied with no await in between, so (like the row lock) two calls can't both act. */
  async actOnRedemption(input: RedemptionActInput) {
    if (input.action !== "approve" && input.action !== "decline") throw new PointsRuleError("Unknown action: pick approve or decline");
    const actor = input.actor?.trim();
    if (!actor) throw new PointsRuleError("Who is acting is required");
    const r = this.redemptions.find((x) => x.id === input.redemptionId);
    if (!r) throw new PointsRuleError("Redemption not found");
    if (r.status !== "requested") return { acted: false, redemption: clone(r) };
    this.transition({
      redemptionId: r.id,
      to: input.action === "approve" ? "approved" : "declined",
      actor,
      note: input.note ?? null,
      trackingUrl: null,
      giftCardCode: null,
      providerRef: null,
    });
    r.decidedBy = actor.slice(0, 320);
    r.decidedByPersonId = input.actorPersonId ?? null;
    return { acted: true, redemption: clone(r) };
  }

  async cancelRedemptionFor(input: { redemptionId: string; personId: string }): Promise<RedemptionCancelResult> {
    const { redemptionId, personId } = input;
    const r = this.redemptions.find((x) => x.id === redemptionId);
    if (!r || r.personId !== personId) throw new PointsRuleError("Only the person who asked for it can cancel this request");
    if (r.status !== "requested") return { cancelled: false, redemption: clone(r) };
    this.addLedger({ kind: "release", personId: r.personId, amount: r.points, redemptionId: r.id, createdBy: "requester" });
    const prize = this.prizes.find((p) => p.id === r.prizeId);
    if (prize && r.stockReserved) {
      const variant = prize.variants.find((v) => v.id === r.variantId);
      if (variant) variant.stock += 1;
      else if (prize.stock !== null) prize.stock += 1;
    }
    r.status = "cancelled";
    r.cancelledAt = this.now();
    r.decidedBy = "requester";
    r.decidedByPersonId = r.personId;
    return { cancelled: true, redemption: clone(r) };
  }

  async saveAdminMessage(message: RedemptionAdminMessage) {
    if (!this.redemptions.some((r) => r.id === message.redemptionId)) throw new Error("Redemption not found");
    if (this.adminMessages.some((m) => m.redemptionId === message.redemptionId && m.channel === message.channel)) return;
    this.adminMessages.push({ ...message });
  }

  async listAdminMessages(redemptionId: string) {
    return this.adminMessages.filter((m) => m.redemptionId === redemptionId).map((m) => ({ ...m }));
  }

  async releaseLowBalanceAlert(claimedAt: Date) {
    if (this.settings.lowBalanceAlertedAt?.getTime() === claimedAt.getTime()) this.settings.lowBalanceAlertedAt = null;
  }

  /** Mirrors kudos_low_balance_check() (no await in between, like its settings row lock). */
  async checkLowBalance(balance: number): Promise<LowBalanceReading> {
    const s = this.settings;
    const reading = (check: LowBalanceCheck, claimedAt: Date | null = null) => ({ check, claimedAt });
    if (s.lowBalanceThreshold === null) {
      s.lowBalanceAlertedAt = null;
      return reading("off");
    }
    if (balance < s.lowBalanceThreshold) {
      if (s.lowBalanceAlertedAt) return reading("below");
      s.lowBalanceAlertedAt = this.now();
      return reading("alert", new Date(s.lowBalanceAlertedAt));
    }
    if (s.lowBalanceAlertedAt) {
      s.lowBalanceAlertedAt = null;
      return reading("rearmed");
    }
    return reading("ok");
  }
  // ---------------------------------------------------------------------------
  // Premium gift shelf (mirrors kudos_record_price_check / kudos_decide_price_review /
  // kudos_record_gift_order / kudos_ship_gift; each checks and writes with no await in between)
  // ---------------------------------------------------------------------------

  async listPrizeSourcing() {
    return [...this.sourcing.values()].map(clone);
  }

  async getPrizeSourcing(prizeId: string) {
    const row = this.sourcing.get(prizeId);
    return row ? clone(row) : null;
  }

  async savePrizeSourcing(input: PrizeSourcingInput) {
    if (!this.prizes.some((p) => p.id === input.prizeId)) throw new Error("Prize not found");
    if (input.backupBuyUrl && (!/^https:\/\/\S+$/.test(input.backupBuyUrl) || isAmazonUrl(input.backupBuyUrl))) throw new Error('new row for relation "prize_sourcing" violates check constraint "prize_sourcing_backup_check"');
    if (input.buyUrl !== null && !/^https:\/\/\S+$/.test(input.buyUrl)) throw new Error('new row for relation "prize_sourcing" violates check constraint (buy_url)');
    const existing = this.sourcing.get(input.prizeId);
    const row: PrizeSourcing = {
      // What the daily check saw stays (a form saves only the buying details).
      ...existing,
      prizeId: input.prizeId,
      seedKey: existing?.seedKey ?? null,
      buyUrl: input.buyUrl,
      supplier: input.supplier,
      ...(input.backupBuyUrl === undefined ? {} : { backupBuyUrl: input.backupBuyUrl, backupSupplier: input.backupSupplier ?? null }),
      buyNote: input.buyNote,
      tier: input.tier,
      regularCostCents: existing?.regularCostCents ?? null,
      currentCostCents: existing?.currentCostCents ?? null,
      priceSource: existing?.priceSource ?? null,
      stockStatus: existing?.stockStatus ?? "unknown",
      onSale: existing?.onSale ?? false,
      lastCheckedAt: existing?.lastCheckedAt ?? null,
      compareCoins: input.compareCoins,
      notes: input.notes,
      pointsOverrideReason: existing?.pointsOverrideReason ?? null,
      updatedBy: input.actor,
      updatedAt: this.now(),
    };
    this.sourcing.set(input.prizeId, row);
    return clone(row);
  }

  /** Mirrors kudos_set_gift_points() (no await in between, like the gift's row lock). */
  async setGiftPoints(input: { prizeId: string; points: number; reason: string | null; actor: string }) {
    if (!input.actor?.trim()) throw new PointsRuleError("Who is setting the points is required");
    if (!Number.isInteger(input.points) || input.points < 1 || input.points > 1_000_000) throw new PointsRuleError("Points are a whole number from 1 to 1,000,000");
    const prize = this.prizes.find((p) => p.id === input.prizeId && p.type === "premium_gift");
    if (!prize) throw new PointsRuleError("That gift doesn't exist anymore");
    if (prize.salePointCost !== null && prize.salePointCost !== undefined && prize.salePointCost >= input.points) {
      if (!prize.saleEndsAt || prize.saleEndsAt.getTime() > this.now().getTime()) throw new PointsRuleError(`Its sale is ${prize.salePointCost} points; end the sale or keep the points above it`);
      prize.salePointCost = null;
      prize.saleEndsAt = null;
    }
    if (prize.pointCost !== input.points) {
      for (const r of this.priceReviews) if (r.prizeId === prize.id && r.status === "pending") r.status = "superseded";
      prize.pointCost = input.points;
    }
    // The reason, on the buying details (made now if there are none yet).
    const src = this.sourcing.get(prize.id) ?? {
      prizeId: prize.id, seedKey: null, buyUrl: null, supplier: null, buyNote: null, tier: null, regularCostCents: null, currentCostCents: null,
      priceSource: null, stockStatus: "unknown" as const, onSale: false, lastCheckedAt: null, compareCoins: null, notes: null, pointsOverrideReason: null, updatedBy: null, updatedAt: null,
    };
    src.pointsOverrideReason = input.reason?.trim().slice(0, 500) || null;
    src.updatedBy = input.actor.trim().slice(0, 320);
    src.updatedAt = this.now();
    this.sourcing.set(prize.id, src);
  }

  /** Mirrors kudos_set_regular_cost(). */
  async setRegularCost(input: { prizeId: string; cents: number | null; actor: string }) {
    if (!input.actor?.trim()) throw new PointsRuleError("Who is setting the cost is required");
    if (input.cents !== null && (!Number.isInteger(input.cents) || input.cents < 1 || input.cents > 100_000_000)) throw new PointsRuleError("The regular cost is a dollar amount like 35 or 129.95");
    if (!this.prizes.some((p) => p.id === input.prizeId)) throw new PointsRuleError("That gift doesn't exist anymore");
    const src = this.sourcing.get(input.prizeId);
    if (!src) throw new PointsRuleError("Add the gift's buying details first");
    if (src.regularCostCents === input.cents) return { changed: false };
    for (const r of this.priceReviews) if (r.prizeId === input.prizeId && r.status === "pending") r.status = "superseded";
    src.regularCostCents = input.cents;
    src.updatedBy = input.actor.trim().slice(0, 320);
    return { changed: true };
  }


  async setPrizeSale(prizeId: string, sale: { salePointCost: number | null; saleEndsAt: Date | null }) {
    const prize = this.prizes.find((p) => p.id === prizeId);
    if (!prize) throw new Error("Prize not found");
    // The table check (prizes_sale_check).
    if (sale.salePointCost !== null && (prize.type !== "premium_gift" || !Number.isInteger(sale.salePointCost) || sale.salePointCost < 1 || sale.salePointCost >= (prize.pointCost ?? 0))) {
      throw new Error('new row for relation "prizes" violates check constraint "prizes_sale_check"');
    }
    prize.salePointCost = sale.salePointCost;
    prize.saleEndsAt = sale.salePointCost === null ? null : sale.saleEndsAt;
  }

  async recordPriceCheck(input: PriceCheckInput): Promise<PriceCheckResult> {
    if (input.checkedBy !== "admin" && input.checkedBy !== "bot") throw new PointsRuleError("A price check is recorded by an admin or the bot");
    if (input.observedCents === null && input.stockStatus === "in_stock") throw new PointsRuleError("Enter the price you saw");
    const prize = this.prizes.find((p) => p.id === input.prizeId);
    if (!prize) throw new PointsRuleError("That gift doesn't exist anymore");
    const src = this.sourcing.get(prize.id);
    if (!src) throw new PointsRuleError("Add the gift's buying details first");
    const trim = (v: string | null) => v?.trim() || null;
    // The database refuses the whole check (nothing written) when the new regular price is too big for points.
    const seenRegular = input.regularCents ?? (input.onSale ? null : input.observedCents);
    if (seenRegular !== null && seenRegular !== src.regularCostCents && prize.type === "premium_gift" && (premiumPoints(seenRegular, this.settings.premiumMarkup, this.settings.dollarsPerPoint) ?? 0) > 1_000_000) {
      throw new PointsRuleError("That regular price would be more than 1,000,000 points. Check the price you entered");
    }
    const check: PriceCheck = {
      id: newId(),
      prizeId: prize.id,
      checkedAt: this.now(),
      observedCents: input.observedCents,
      regularCents: input.regularCents,
      stockStatus: input.stockStatus,
      onSale: input.onSale,
      source: trim(input.source),
      checkedBy: input.checkedBy,
      actor: trim(input.actor),
      note: trim(input.note),
    };
    this.priceChecks.push(check);
    src.currentCostCents = input.observedCents ?? src.currentCostCents;
    src.stockStatus = input.stockStatus;
    src.onSale = input.onSale;
    src.priceSource = check.source ?? src.priceSource;
    src.lastCheckedAt = check.checkedAt;
    if (hidesFromShop(input.stockStatus)) prize.stockHidden = true;
    else if (input.stockStatus === "in_stock") prize.stockHidden = false;

    let review: PriceReview | null = null;
    const regular = input.regularCents ?? (input.onSale ? null : input.observedCents);
    // A waiting review for another regular price is out of date now.
    if (regular !== null && prize.type === "premium_gift") {
      for (const r of this.priceReviews) if (r.prizeId === prize.id && r.status === "pending" && r.newCostCents !== regular) r.status = "superseded";
    }
    if (regular !== null && regular !== src.regularCostCents && prize.type === "premium_gift") {
      const points = premiumPoints(regular, this.settings.premiumMarkup, this.settings.dollarsPerPoint);
      const old = src.regularCostCents;
      const jump = old === null || Math.abs(regular - old) * 100 > old * this.settings.priceReviewThresholdPct;
      const bot = input.checkedBy === "bot";
      const mine = this.priceReviews.filter((r) => r.prizeId === prize.id);
      // The daily bot only: the same change still waiting stays as it is, and a price an admin
      // dismissed doesn't come back the next day.
      const waiting = bot && mine.some((r) => r.status === "pending" && r.newCostCents === regular && r.newPoints === points && r.oldPoints === prize.pointCost && r.oldCostCents === old);
      const decided = mine.filter((r) => r.decidedAt !== null).sort((a, b) => b.decidedAt!.getTime() - a.decidedAt!.getTime())[0];
      const saidNo = bot && decided?.status === "dismissed" && decided.newCostCents === regular && decided.newPoints === points;
      if (points !== null && (points !== prize.pointCost || jump)) {
        if (waiting || saidNo) return { check: clone(check), review: null, hidden: prize.stockHidden === true };
        for (const r of this.priceReviews) if (r.prizeId === prize.id && r.status === "pending") r.status = "superseded";
        review = {
          id: newId(),
          prizeId: prize.id,
          priceCheckId: check.id,
          oldCostCents: old,
          newCostCents: regular,
          oldPoints: prize.pointCost,
          newPoints: points,
          status: "pending",
          createdAt: this.now(),
          decidedAt: null,
          decidedBy: null,
        };
        this.priceReviews.push(review);
      } else {
        src.regularCostCents = regular;
      }
    }
    return { check: clone(check), review: review ? clone(review) : null, hidden: prize.stockHidden === true };
  }

  /** Mirrors kudos_record_bot_check() (no await that yields in between, like the gift's row lock). */
  async recordBotPriceCheck(input: BotPriceCheckInput): Promise<BotPriceCheckResult> {
    const src = this.sourcing.get(input.prizeId);
    const before = src ? { ...src } : null;
    const record = { prizeId: input.prizeId, source: input.source, checkedBy: "bot" as const, actor: "price-check", note: input.note };
    if (input.result === "manual") {
      const done = await this.recordPriceCheck({ ...record, observedCents: null, regularCents: null, stockStatus: "unknown", onSale: false });
      Object.assign(src!, {
        stockStatus: before!.stockStatus,
        onSale: before!.onSale,
        priceSource: before!.priceSource,
        lastCheckedAt: before!.lastCheckedAt,
        botCheckedAt: this.now(),
        botResult: "manual",
        botNote: input.note?.slice(0, 300).trim() || null,
      });
      return { ...done, shippingChanged: false };
    }
    // Discontinued is an admin's to undo, whatever the page says.
    const stockStatus = before?.stockStatus === "discontinued" ? "unknown" : input.stockStatus;
    const done = await this.recordPriceCheck({ ...record, observedCents: input.observedCents, regularCents: input.regularCents, stockStatus, onSale: input.onSale });
    // The regular cost is the admin's: a move too small for a review is history only.
    src!.regularCostCents = before!.regularCostCents;
    if (stockStatus === "unknown") src!.stockStatus = before!.stockStatus;
    Object.assign(src!, { botCheckedAt: this.now(), botResult: "ok", botNote: null });
    let shippingChanged = false;
    const seen = input.shippingCents;
    const saved = before!.shippingCents ?? null;
    if (seen !== null && saved === null) src!.shippingCents = seen;
    else if (seen !== null && saved !== null && ((seen === 0) !== (saved === 0) || Math.abs(seen - saved) * 100 > saved * this.settings.priceReviewThresholdPct)) {
      const was = before!.shippingWasCents ?? saved;
      shippingChanged = was !== seen;
      Object.assign(src!, { shippingCents: seen, shippingWasCents: shippingChanged ? was : null, shippingChangedAt: shippingChanged ? this.now() : null });
    }
    return { ...done, shippingChanged };
  }

  /** Mirrors kudos_ack_shipping_change(). */
  async ackShippingChange(input: { prizeId: string; seenCents: number; actor: string }) {
    const src = this.sourcing.get(input.prizeId);
    if (!src || (src.shippingWasCents ?? null) === null || src.shippingCents !== input.seenCents) return false;
    Object.assign(src, { shippingWasCents: null, shippingChangedAt: null, updatedBy: input.actor.trim().slice(0, 320) || src.updatedBy });
    return true;
  }

  async listPriceChecks(query: { prizeId?: string; limit?: number } = {}) {
    return this.priceChecks
      .filter((c) => !query.prizeId || c.prizeId === query.prizeId)
      .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime())
      .slice(0, query.limit ?? 50)
      .map(clone);
  }

  async listPriceReviews(query: { statuses?: PriceReviewStatus[]; prizeId?: string } = {}) {
    return this.priceReviews
      .filter((r) => !query.statuses || query.statuses.includes(r.status))
      .filter((r) => !query.prizeId || r.prizeId === query.prizeId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(clone);
  }

  async decidePriceReview(input: { reviewId: string; accept: boolean; actor: string }) {
    const actor = input.actor?.trim();
    if (!actor) throw new PointsRuleError("Who is deciding is required");
    const review = this.priceReviews.find((r) => r.id === input.reviewId);
    if (!review) throw new PointsRuleError("That price review doesn't exist");
    if (review.status !== "pending") return { decided: false, review: clone(review) };
    if (input.accept) {
      const prize = this.prizes.find((p) => p.id === review.prizeId)!;
      prize.pointCost = review.newPoints;
      if (prize.salePointCost !== null && prize.salePointCost !== undefined && prize.salePointCost >= review.newPoints) {
        prize.salePointCost = null;
        prize.saleEndsAt = null;
      }
      const src = this.sourcing.get(prize.id);
      if (src) {
        src.regularCostCents = review.newCostCents;
        src.pointsOverrideReason = null;
      }
    }
    review.status = input.accept ? "accepted" : "dismissed";
    review.decidedAt = this.now();
    review.decidedBy = actor.slice(0, 320);
    return { decided: true, review: clone(review) };
  }

  async listGiftOrders(query: { redemptionIds?: string[]; directGiftIds?: string[] } = {}) {
    return this.giftOrders
      .filter((o) => !query.redemptionIds || (o.redemptionId !== null && query.redemptionIds.includes(o.redemptionId)))
      .filter((o) => !query.directGiftIds || (o.directGiftId !== null && query.directGiftIds.includes(o.directGiftId)))
      .sort((a, b) => b.orderedAt.getTime() - a.orderedAt.getTime())
      .map(clone);
  }

  // ---------------------------------------------------------------------------
  // The Order queue (mirrors kudos_claim_order / kudos_release_order / kudos_record_purchase /
  // kudos_ship_order; each checks and writes with no await in between, like the order's row lock)
  // ---------------------------------------------------------------------------

  private openClaim(ref: OrderRef) {
    return this.orderClaims.find((c) => c.releasedAt === null && (ref.kind === "request" ? c.redemptionId : c.directGiftId) === ref.id);
  }

  private purchaseOf(ref: OrderRef) {
    return this.giftOrders.find((o) => (ref.kind === "request" ? o.redemptionId : o.directGiftId) === ref.id);
  }

  /** The order's own row, or the error the database gives. */
  private orderTarget(ref: OrderRef): { r: Redemption; g: null } | { r: null; g: DirectGift & { requestKey?: string } } {
    if (ref.kind === "request") {
      const r = this.redemptions.find((x) => x.id === ref.id);
      if (!r) throw new PointsRuleError("Redemption not found");
      if (!isQueuePrize(this.prizes.find((p) => p.id === r.prizeId)?.type)) throw new PointsRuleError("Only premium gifts and apparel are ordered from the Order queue");
      return { r, g: null };
    }
    const g = this.directGifts.find((x) => x.id === ref.id);
    if (!g) throw new PointsRuleError("That direct gift doesn't exist");
    return { r: null, g };
  }

  private orderResult(t: { r: Redemption | null; g: (DirectGift & { requestKey?: string }) | null }) {
    return { redemption: t.r ? clone(t.r) : null, gift: t.g ? publicGift(t.g) : null };
  }

  async claimOrder(input: OrderRef & { actor: string; actorPersonId: string | null }) {
    const actor = input.actor?.trim().toLowerCase();
    if (!actor) throw new PointsRuleError("Who is claiming it is required");
    const { r, g } = this.orderTarget(input);
    if (this.purchaseOf(input)) throw new PointsRuleError("It has already been bought, so there's nothing to claim");
    if (r && r.status !== "approved" && r.status !== "ordered") throw new PointsRuleError(`Only approved requests can be claimed (this one is ${r.status})`);
    if (g && g.status !== "to_order" && g.status !== "ordered") throw new PointsRuleError(`It can't be claimed yet (it's ${g.status.replace(/_/g, " ")})`);
    const first = this.openClaim(input);
    if (first) return { claimed: first.claimedBy === actor, claim: publicClaim(first) };
    const claim = {
      id: newId(),
      redemptionId: r?.id ?? null,
      directGiftId: g?.id ?? null,
      claimedBy: actor.slice(0, 320),
      claimedByPersonId: input.actorPersonId,
      claimedAt: this.now(),
      releasedAt: null,
      releasedBy: null,
    };
    this.orderClaims.push(claim);
    return { claimed: true, claim: publicClaim(claim) };
  }

  async releaseOrder(input: OrderRef & { actor: string; actorIsAdmin: boolean; nothingBought: boolean }) {
    const actor = input.actor?.trim().toLowerCase();
    if (!actor) throw new PointsRuleError("Who is releasing it is required");
    if (!input.nothingBought) throw new PointsRuleError("Confirm that nothing was bought first");
    this.orderTarget(input);
    if (this.purchaseOf(input)) throw new PointsRuleError("It has already been bought, so it can't be released");
    const claim = this.openClaim(input);
    if (!claim) return { released: false };
    if (claim.claimedBy !== actor && !input.actorIsAdmin) throw new PointsRuleError(`Only ${claim.claimedBy} or an admin can release it`);
    claim.releasedAt = this.now();
    claim.releasedBy = actor.slice(0, 320);
    return { released: true };
  }

  async listOrderClaims(ids: { redemptionIds: string[]; directGiftIds: string[] }) {
    return this.orderClaims
      .filter((c) => c.releasedAt === null)
      .filter((c) => (c.redemptionId ? ids.redemptionIds.includes(c.redemptionId) : ids.directGiftIds.includes(c.directGiftId!)))
      .map(publicClaim);
  }

  async recordPurchase(input: PurchaseInput): Promise<PurchaseResult> {
    const actor = input.actor?.trim().toLowerCase();
    if (!actor) throw new PointsRuleError("Who placed the order is required");
    const retailer = input.retailer?.trim();
    if (!retailer || retailer.length > 120) throw new PointsRuleError("Enter the store you bought it from (up to 120 characters)");
    const number = input.orderNumber?.trim();
    if (!number || number.length > 120) throw new PointsRuleError("Enter the order number (up to 120 characters)");
    if (!Number.isInteger(input.actualPaidCents) || input.actualPaidCents < 0 || input.actualPaidCents > 100_000_000) throw new PointsRuleError("Enter what you paid, like 37.45");
    const target = this.orderTarget(input);
    const { r, g } = target;
    const first = this.purchaseOf(input);
    if (first) return { ordered: false, recorded: false, order: clone(first), overCents: null, ...this.orderResult(target) };
    if (r && r.status !== "approved" && r.status !== "ordered") throw new PointsRuleError(`Only approved requests can be ordered (this one is ${r.status})`);
    if (g && g.status !== "to_order" && g.status !== "ordered") throw new PointsRuleError(`It can't be ordered yet (it's ${g.status.replace(/_/g, " ")})`);
    const claim = this.openClaim(input);
    if (!claim) throw new PointsRuleError("Claim it first, so nobody else buys it too");
    if (claim.claimedBy !== actor) throw new PointsRuleError(`${claim.claimedBy} claimed it, so only they can record the purchase`);
    const prize = g ? this.prizes.find((p) => p.id === g.prizeId) : null;
    const value = r ? pointsValueCents(r.points) : pointsValueCents(prize ? activePointCost(prize, this.now()) : null);
    const over = overPriceCents(input.actualPaidCents, value);
    if (over > 0 && !input.overPriceOk) return { ordered: false, recorded: false, order: null, overCents: over, ...this.orderResult(target) };
    const order: GiftOrder = {
      id: newId(),
      redemptionId: r?.id ?? null,
      directGiftId: g?.id ?? null,
      retailer,
      orderNumber: number,
      actualPaidCents: input.actualPaidCents,
      pointsValueCents: value,
      overPriceAckBy: over > 0 ? actor.slice(0, 320) : null,
      orderedBy: actor.slice(0, 320),
      orderedAt: this.now(),
    };
    this.giftOrders.push(order);
    let ordered = false;
    if (r?.status === "approved") {
      this.transition({ redemptionId: r.id, to: "ordered", actor, note: null, trackingUrl: null, giftCardCode: null, providerRef: null });
      ordered = true;
    } else if (g?.status === "to_order") {
      g.status = "ordered";
      g.orderedAt = this.now();
      this.orderDmDue({ kind: "direct", id: g.id }, "ordered");
      ordered = true;
    }
    this.linkFor({ kind: input.kind, id: input.id, token: input.token, replace: false, personId: null });
    return { ordered, recorded: true, order: clone(order), overCents: null, ...this.orderResult(target) };
  }

  async shipOrder(input: ShipOrderInput) {
    const actor = input.actor?.trim();
    if (!actor) throw new PointsRuleError("Who shipped it is required");
    if (!CARRIERS.includes(input.carrier)) throw new PointsRuleError("Pick the carrier");
    const url = input.trackingUrl?.trim() || null;
    const num = input.trackingNumber?.trim() || null;
    if ((input.carrier === "Amazon" || input.carrier === "Other") && !url) throw new PointsRuleError("Add a tracking link anyone can open");
    if (!url && !num) throw new PointsRuleError("Add a tracking number or a tracking link");
    if (url && (url.length > 1000 || !/^https:\/\/\S+$/.test(url))) throw new PointsRuleError("The tracking link must start with https://");
    if (url && isPrivateAmazonLink(url)) throw new PointsRuleError("That's a private Amazon page only the buyer can open. Use Amazon's “Share tracking” link");
    if (num && !/^[A-Za-z0-9 -]{4,60}$/.test(num)) throw new PointsRuleError("A tracking number has only letters, digits, spaces and dashes (4 to 60)");
    const target = this.orderTarget(input);
    const row = (target.r ?? target.g)!;
    const bought = this.purchaseOf(input);
    if (!bought && row.status === "ordered") throw new PointsRuleError("Record the purchase first (the store, the order number and what you paid)");
    if (row.status !== "ordered" && row.status !== "shipped") throw new PointsRuleError(`Only ordered gifts can be marked shipped (this one is ${row.status.replace(/_/g, " ")})`);
    const number = bought?.orderNumber.trim().toLowerCase();
    if (number && ((number.length >= 5 && url?.toLowerCase().includes(number)) || num?.toLowerCase() === number)) {
      throw new PointsRuleError("That has the store's order number in it. Use the shipment's own tracking, which anyone can open");
    }
    row.trackingCarrier = input.carrier;
    row.trackingNumber = num;
    row.trackingUrl = url;
    this.trackingConfirmed.add(row.id);
    const shipped = row.status === "ordered";
    if (shipped && target.r) this.transition({ redemptionId: target.r.id, to: "shipped", actor, note: null, trackingUrl: null, giftCardCode: null, providerRef: null });
    else if (shipped && target.g) {
      target.g.status = "shipped";
      target.g.shippedAt ??= this.now();
      this.orderDmDue({ kind: "direct", id: target.g.id }, "shipped");
    }
    return { shipped, ...this.orderResult(target) };
  }

  // Status links and the stage DMs (mirror kudos_status_link / kudos_status_by_hash / kudos_claim_order_dm).

  private linkFor(input: OrderRef & { token: string; replace: boolean; personId: string | null }): string | null {
    if (!/^[A-Za-z0-9_-]{43}$/.test(input.token)) throw new PointsRuleError("That status link can't be used");
    const row = input.kind === "request" ? this.redemptions.find((x) => x.id === input.id) : this.directGifts.find((x) => x.id === input.id);
    if (!row || (input.kind === "request" && !isQueuePrize(this.prizes.find((p) => p.id === row.prizeId)?.type))) return null;
    if (!this.linkable(row) || (input.personId !== null && row.personId !== input.personId)) return null;
    const open = this.statusLinks.find((l) => l.revokedAt === null && (input.kind === "request" ? l.redemptionId : l.directGiftId) === input.id);
    if (open && !input.replace) return open.token;
    if (open) open.revokedAt = this.now();
    this.statusLinks.push({ redemptionId: input.kind === "request" ? input.id : null, directGiftId: input.kind === "direct" ? input.id : null, token: input.token, revokedAt: null });
    return input.token;
  }

  /** Ordered or further, and not delivered more than 90 days ago. */
  private linkable(row: Pick<Redemption, "deliveredAt"> & { status: string }): boolean {
    if (!["ordered", "shipped", "delivered"].includes(row.status)) return false;
    return row.status !== "delivered" || !row.deliveredAt || row.deliveredAt.getTime() >= this.now().getTime() - 90 * 86_400_000;
  }

  async statusLink(input: OrderRef & { token: string; replace: boolean; personId: string | null }) {
    return this.linkFor(input);
  }

  async listStatusLinks(ids: { redemptionIds: string[]; directGiftIds: string[] }) {
    const wanted = new Set([...ids.redemptionIds, ...ids.directGiftIds]);
    return new Map(this.statusLinks.filter((l) => l.revokedAt === null && wanted.has((l.redemptionId ?? l.directGiftId)!)).map((l) => [(l.redemptionId ?? l.directGiftId)!, l.token]));
  }

  async getPublicStatus(tokenHash: string): Promise<PublicOrderStatus | null> {
    const link = this.statusLinks.find((l) => l.revokedAt === null && createHash("sha256").update(l.token, "utf8").digest("hex") === tokenHash);
    const row = link && (this.redemptions.find((x) => x.id === link.redemptionId) ?? this.directGifts.find((x) => x.id === link.directGiftId));
    if (!row || !this.linkable(row)) return null;
    const person = this.people.find((p) => p.id === row.personId);
    if (!person) return null;
    return {
      firstName: firstNameOf(person.realName?.trim() || person.displayName),
      item: row.prizeName,
      orderedAt: row.orderedAt,
      shippedAt: row.shippedAt,
      deliveredAt: row.deliveredAt,
      trackingUrl: this.trackingConfirmed.has(row.id) ? row.trackingUrl : null,
      trackingNumber: row.trackingNumber ?? null,
      trackingCarrier: row.trackingCarrier ?? null,
    };
  }

  async claimOrderDm(input: OrderRef & { stage: OrderDmStage; retry: boolean }) {
    const row = this.orderDms.find((d) => d.stage === input.stage && (input.kind === "request" ? d.redemptionId : d.directGiftId) === input.id);
    if (!row || row.sentAt) return null;
    const free = input.retry ? row.problem !== null || row.claimedAt.getTime() < this.now().getTime() - 5 * 60_000 : row.attempt === null;
    if (!free) return null;
    row.attempt = newId();
    row.claimedAt = this.now();
    row.problem = null;
    return row.attempt;
  }

  /** The stage just happened, so its DM is due (once). */
  private orderDmDue(ref: OrderRef, stage: OrderDmStage) {
    if (this.orderDms.some((d) => d.stage === stage && (ref.kind === "request" ? d.redemptionId : d.directGiftId) === ref.id)) return;
    this.orderDms.push({
      redemptionId: ref.kind === "request" ? ref.id : null,
      directGiftId: ref.kind === "direct" ? ref.id : null,
      stage,
      claimedAt: this.now(),
      sentAt: null,
      problem: null,
      attempt: null,
    });
  }

  async finishOrderDm(attempt: string, problem: string | null) {
    const row = this.orderDms.find((d) => d.attempt === attempt && !d.sentAt);
    if (!row) return;
    row.sentAt = problem === null ? this.now() : null;
    row.problem = problem?.slice(0, 300) ?? null;
  }

  async listOrderDms(ids: { redemptionIds: string[]; directGiftIds: string[] }): Promise<OrderDm[]> {
    const wanted = new Set([...ids.redemptionIds, ...ids.directGiftIds]);
    return this.orderDms.filter((d) => wanted.has((d.redemptionId ?? d.directGiftId)!)).map(({ attempt: _attempt, ...dm }) => clone(dm));
  }

  // Saved addresses and address reviews (mirror kudos_store_address / kudos_start_address_check).

  /** False = they had one and it stays. */
  private storeAddress(personId: string, delivery: ConfirmedDelivery, replace: boolean): boolean {
    if (this.savedAddresses.has(personId) && !replace) return false;
    this.savedAddresses.set(personId, { personId, delivery: clone(delivery), updatedAt: this.now() });
    return true;
  }

  async getSavedAddress(personId: string) {
    const saved = this.savedAddresses.get(personId);
    return saved ? clone(saved) : null;
  }

  async saveMyAddress(input: { personId: string; delivery: ConfirmedDelivery }) {
    const delivery = cleanDelivery(input.delivery);
    if (!this.people.some((p) => p.id === input.personId && p.isActive && !p.isBot && !p.isGuest)) throw new PointsRuleError("Only active teammates can save an address");
    this.storeAddress(input.personId, delivery, true);
    return clone(this.savedAddresses.get(input.personId)!);
  }

  async startAddressCheck(input: { checkedBy: string; wantsGoogle: boolean; perMinute: number; perDay: number }) {
    const now = this.now().getTime();
    this.addressChecks = this.addressChecks.filter((c) => c.createdAt.getTime() >= now - 86_400_000);
    const asked = this.addressChecks.filter((c) => c.checkedBy === input.checkedBy && c.askedGoogle);
    const google = input.wantsGoogle && asked.length < input.perDay && asked.filter((c) => c.createdAt.getTime() > now - 60_000).length < input.perMinute;
    const id = newId();
    this.addressChecks.push({ id, checkedBy: input.checkedBy, enteredHash: "0".repeat(64), enteredStatus: "format_only", suggestedHash: null, createdAt: this.now(), askedGoogle: google });
    return { id, google };
  }

  async finishAddressCheck(input: Pick<AddressCheck, "id" | "enteredHash" | "enteredStatus" | "suggestedHash">) {
    const row = this.addressChecks.find((c) => c.id === input.id);
    if (row) Object.assign(row, input);
  }

  async getAddressCheck(id: string): Promise<AddressCheck | null> {
    const row = this.addressChecks.find((c) => c.id === id);
    if (!row) return null;
    const { askedGoogle: _asked, ...check } = clone(row);
    return check;
  }

  // ---------------------------------------------------------------------------
  // Direct gifts (mirror kudos_create_direct_gift / kudos_confirm_gift_delivery / kudos_finish_direct_gift)
  // ---------------------------------------------------------------------------

  async listDirectGifts(query: { statuses?: DirectGiftStatus[]; ids?: string[]; personId?: string } = {}) {
    return this.directGifts
      .filter((g) => !query.personId || g.personId === query.personId)
      .filter((g) => !query.statuses || query.statuses.includes(g.status))
      .filter((g) => !query.ids || query.ids.includes(g.id))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(publicGift);
  }

  async getDirectGift(id: string) {
    const g = this.directGifts.find((x) => x.id === id);
    return g ? publicGift(g) : null;
  }

  async createDirectGift(input: DirectGiftInput) {
    const actor = input.actor?.trim();
    if (!actor) throw new PointsRuleError("Who is sending it is required");
    if (!POINTS_REQUEST_KEY.test(input.requestKey ?? "")) throw new PointsRuleError("This form is out of date. Reload the page and try again");
    const person = this.people.find((p) => p.id === input.personId && p.isActive && !p.isBot && !p.isGuest);
    if (!person) throw new PointsRuleError("Gifts go to active teammates only");
    const repeat = this.directGifts.find((g) => g.requestKey === input.requestKey);
    if (repeat) return { created: false, gift: clone(repeat) };
    const ship = input.shipping ? cleanDelivery(input.shipping) : null;
    const prize = this.prizes.find((p) => p.id === input.prizeId);
    if (!prize || prize.isArchived) throw new PointsRuleError("That gift doesn't exist anymore");
    if (prize.type !== "premium_gift") throw new PointsRuleError("Direct gifts are premium gifts");
    const now = this.now();
    const gift: DirectGift & { requestKey: string } = {
      id: newId(),
      personId: person.id,
      prizeId: prize.id,
      prizeName: prize.name,
      status: ship ? "to_order" : "awaiting_address",
      sentBy: actor.slice(0, 320),
      sentByPersonId: input.actorPersonId,
      note: input.note?.trim().slice(0, 500) || null,
      shipping: ship,
      trackingUrl: null,
      trackingNumber: null,
      trackingCarrier: null,
      createdAt: now,
      addressConfirmedAt: ship ? now : null,
      orderedAt: null,
      shippedAt: null,
      deliveredAt: null,
      cancelledAt: null,
      requestKey: input.requestKey,
    };
    this.directGifts.push(gift);
    return { created: true, gift: publicGift(gift) };
  }

  async confirmGiftDelivery(input: { giftId: string; personId: string; delivery: ConfirmedDelivery; saveAddress: boolean }) {
    const g = this.directGifts.find((x) => x.id === input.giftId);
    if (!g || g.personId !== input.personId) throw new PointsRuleError("Only the person it's for can confirm the address");
    if ((g.status !== "awaiting_address" && g.status !== "to_order") || this.openClaim({ kind: "direct", id: g.id })) return { confirmed: false, addressSaved: false, gift: publicGift(g) };
    const ship = cleanDelivery(input.delivery);
    g.shipping = ship;
    g.status = "to_order";
    g.addressConfirmedAt = this.now();
    return { confirmed: true, addressSaved: this.storeAddress(g.personId, ship, input.saveAddress), gift: publicGift(g) };
  }

  async finishDirectGift(input: { giftId: string; to: "delivered" | "cancelled"; actor: string }) {
    if (!input.actor?.trim()) throw new PointsRuleError("Who is acting is required");
    if (input.to !== "delivered" && input.to !== "cancelled") throw new PointsRuleError("Mark it delivered or cancel it");
    const g = this.directGifts.find((x) => x.id === input.giftId);
    if (!g) throw new PointsRuleError("That direct gift doesn't exist");
    if (g.status === input.to) return { changed: false, gift: publicGift(g) };
    if (input.to === "delivered" && g.status !== "shipped") throw new PointsRuleError("Mark it shipped (with the tracking) first");
    if (input.to === "cancelled" && g.status !== "awaiting_address" && g.status !== "to_order") throw new PointsRuleError("It's already ordered, so it can't be cancelled here");
    const claim = this.openClaim({ kind: "direct", id: g.id });
    if (input.to === "cancelled" && claim) throw new PointsRuleError(`${claim.claimedBy} is buying it (it's claimed), so it can't be cancelled until they release it`);
    g.status = input.to;
    if (input.to === "delivered") {
      g.deliveredAt = this.now();
      this.orderDmDue({ kind: "direct", id: g.id }, "delivered");
    } else g.cancelledAt = this.now();
    return { changed: true, gift: publicGift(g) };
  }

  // ---------------------------------------------------------------------------
  // Kudos types (mirror the kudos_types checks and kudos_set_type())
  // ---------------------------------------------------------------------------

  async listKudosTypes(options: { includeInactive?: boolean } = {}) {
    return this.kudosTypes
      .filter((t) => options.includeInactive || t.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
      .map(clone);
  }

  async getKudosType(id: string) {
    const t = this.kudosTypes.find((x) => x.id === id);
    return t ? clone(t) : null;
  }

  /** Mirrors kudos_save_type(): the type and its 1–5 messages together, or nothing at all. */
  async saveKudosType(id: string | null, input: KudosTypeSave) {
    const title = input.title.trim();
    if (charLength(title) < 1 || charLength(title) > 40) throw new Error('new row for relation "kudos_types" violates check constraint (title)');
    if (!/^#[0-9a-fA-F]{6}$/.test(input.color)) throw new Error('new row for relation "kudos_types" violates check constraint (color)');
    const emoji = input.emoji.trim();
    const gifKeywords = input.gifKeywords.trim();
    if (charLength(emoji) > 16) throw new Error('new row for relation "kudos_types" violates check constraint (emoji)');
    if (charLength(gifKeywords) > 100) throw new Error('new row for relation "kudos_types" violates check constraint (gif_keywords)');
    if (input.messages.length < 1 || input.messages.length > 5) throw new Error("A kudos type has 1 to 5 messages");
    const bodies = input.messages.map((m) => m.trim());
    if (bodies.some((b) => charLength(b) < 1 || charLength(b) > 1000)) throw new Error('new row for relation "kudos_type_messages" violates check constraint (body)');
    if (this.kudosTypes.some((t) => t.id !== id && t.title.trim().toLowerCase() === title.toLowerCase())) {
      throw new Error('duplicate key value violates unique constraint "kudos_types_title_idx"');
    }
    const existing = id ? this.kudosTypes.find((t) => t.id === id) : undefined;
    if (id && !existing) throw new Error("That kudos type doesn't exist anymore");
    const image = input.image ?? { path: existing?.imagePath ?? null, url: existing?.imageUrl ?? null };
    const typeId = existing?.id ?? newId();
    const row: KudosType = {
      id: typeId,
      title,
      color: input.color,
      imagePath: image.path,
      imageUrl: image.url,
      permission: input.permission,
      isActive: input.isActive,
      sortOrder: existing?.sortOrder ?? this.kudosTypes.reduce((end, t) => Math.max(end, t.sortOrder + 1), 0),
      builtinKey: existing?.builtinKey ?? null,
      createdBy: existing?.createdBy ?? input.actor,
      emoji,
      gifKeywords,
      legacyValueId: existing?.legacyValueId ?? null,
      messages: bodies.map((body, i) => ({ id: newId(), body, sortOrder: i })),
    };
    if (existing) Object.assign(existing, row);
    else this.kudosTypes.push(row);
    return clone(row);
  }

  async uploadKudosTypeImage(path: string, data: Blob, contentType: string) {
    this.uploads.set(`kudos-type-images/${path}`, { data: Buffer.from(await data.arrayBuffer()), contentType });
  }

  kudosTypeImageUrl(type: Pick<KudosType, "imagePath" | "imageUrl">) {
    if (type.imageUrl) return type.imageUrl;
    if (!type.imagePath) return null;
    const upload = this.uploads.get(`kudos-type-images/${type.imagePath}`);
    return upload ? `data:${upload.contentType};base64,${upload.data.toString("base64")}` : null;
  }

  async setKudosType(input: { kudosId: string; typeId: string; giverId: string }) {
    const k = this.kudos.find((x) => x.id === input.kudosId);
    if (!k || k.giverId !== input.giverId) throw new PointsRuleError("Only the person who gave this kudos can pick its card");
    const t = this.kudosTypes.find((x) => x.id === input.typeId);
    if (!t || !t.isActive) throw new PointsRuleError("That card isn't available. Pick another one");
    if (t.permission === "admins_only") {
      const p = this.people.find((x) => x.id === input.giverId);
      const role = this.giving.get(input.giverId)?.role;
      const admin = Boolean(p && p.isActive && !p.isGuest && !p.isBot && (this.isOwnerEmail(p.email) || role === "admin" || role === "super_admin"));
      if (!admin) throw new PointsRuleError(`Only admins can use the “${t.title}” card`);
    }
    if (k.typeId === t.id) return { set: false };
    k.typeId = t.id;
    return { set: true };
  }

  /** Mirrors kudos_set_gif(): the giver only, once; https URLs and the known providers (the column checks). */
  async setKudosGif(input: { kudosId: string; giverId: string; gif: KudosGif }) {
    const k = this.kudos.find((x) => x.id === input.kudosId);
    if (!k || k.giverId !== input.giverId) throw new PointsRuleError("Only the person who gave this kudos can add its GIF");
    if (k.gif) return { set: false };
    const { provider, url, previewUrl } = input.gif;
    const https = (u: string) => /^https:\/\/\S+$/.test(u) && charLength(u) <= 1000;
    if (!["klipy", "giphy", "curated"].includes(provider) || !https(url) || (previewUrl !== null && previewUrl !== "" && !https(previewUrl))) {
      throw new Error('new row for relation "kudos" violates check constraint (gif)');
    }
    const id = input.gif.id?.trim() || null;
    const alt = input.gif.alt?.trim() || null;
    if ((id && charLength(id) > 200) || (alt && charLength(alt) > 200)) throw new Error('new row for relation "kudos" violates check constraint (gif)');
    k.gif = { provider, id, url, previewUrl: previewUrl?.trim() || null, alt };
    return { set: true };
  }

  // ---------------------------------------------------------------------------
  // Curated GIFs (mirror kudos_type_gifs / kudos_announcement_gifs and their checks)
  // ---------------------------------------------------------------------------

  private ownedBy(owner: GifOwner) {
    return (g: CuratedGif) => (owner.kind === "type" ? g.typeId === owner.typeId : g.typeId === null);
  }

  async listCuratedGifs(owner: GifOwner, options: { includeInactive?: boolean } = {}) {
    return this.curatedGifs
      .filter(this.ownedBy(owner))
      .filter((g) => options.includeInactive || g.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
      .map(clone);
  }

  async curatedGifCounts() {
    const counts = new Map<string, number>();
    for (const g of this.curatedGifs) if (g.typeId) counts.set(g.typeId, (counts.get(g.typeId) ?? 0) + 1);
    return counts;
  }

  async addCuratedGif(owner: GifOwner, input: { imagePath: string | null; imageUrl: string | null; alt: string; actor: string }) {
    if (owner.kind === "type" && !this.kudosTypes.some((t) => t.id === owner.typeId)) throw new Error("That kudos type doesn't exist anymore");
    const path = input.imagePath;
    const url = input.imageUrl;
    const okPath = path === null || (charLength(path) <= 300 && /^gifs\/[A-Za-z0-9_-]+\.(gif|webp|png|jpg|jpeg)$/.test(path));
    const okUrl = url === null || (charLength(url) <= 1000 && /^(https:\/\/\S+|\/kudos-gifs\/[A-Za-z0-9_-]+\.(gif|webp|png|jpg|jpeg))$/.test(url));
    if (!okPath || !okUrl || (path === null) === (url === null) || charLength(input.alt.trim()) > 200) {
      throw new Error('new row for relation "kudos_type_gifs" violates check constraint');
    }
    const mine = this.curatedGifs.filter(this.ownedBy(owner));
    if (owner.kind === "type" && mine.length >= MAX_CURATED_GIFS) throw new Error(`A kudos type can have up to ${MAX_CURATED_GIFS} GIFs`);
    if (owner.kind === "announcement" && mine.length >= MAX_ANNOUNCEMENT_GIFS) throw new Error(`The announcement GIFs can have up to ${MAX_ANNOUNCEMENT_GIFS} GIFs`);
    const gif: CuratedGif = {
      id: newId(),
      typeId: owner.kind === "type" ? owner.typeId : null,
      imagePath: path,
      imageUrl: url,
      alt: input.alt.trim(),
      isActive: true,
      sortOrder: mine.reduce((end, g) => Math.max(end, g.sortOrder + 1), 0),
    };
    this.curatedGifs.push(gif);
    return clone(gif);
  }

  async updateCuratedGif(owner: GifOwner, id: string, patch: { alt?: string; isActive?: boolean }) {
    const gif = this.curatedGifs.find((g) => g.id === id && this.ownedBy(owner)(g));
    if (!gif) throw new Error("That GIF isn't there anymore");
    if (patch.alt !== undefined) {
      if (charLength(patch.alt.trim()) > 200) throw new Error('new row for relation "kudos_type_gifs" violates check constraint (alt)');
      gif.alt = patch.alt.trim();
    }
    if (patch.isActive !== undefined) gif.isActive = patch.isActive;
    return clone(gif);
  }

  async removeCuratedGif(owner: GifOwner, id: string) {
    this.curatedGifs = this.curatedGifs.filter((g) => !(g.id === id && this.ownedBy(owner)(g)));
  }

  async reorderCuratedGifs(owner: GifOwner, ids: string[]) {
    const mine = this.curatedGifs.filter(this.ownedBy(owner));
    if (ids.length !== mine.length || new Set(ids).size !== ids.length || !ids.every((id) => mine.some((g) => g.id === id))) {
      throw new Error("Reorder needs exactly this list's GIFs");
    }
    for (const [i, id] of ids.entries()) mine.find((g) => g.id === id)!.sortOrder = i;
  }

  curatedGifUrl(gif: Pick<CuratedGif, "imagePath" | "imageUrl">) {
    return this.kudosTypeImageUrl({ imagePath: gif.imagePath, imageUrl: gif.imageUrl });
  }

  async getGifSettings() {
    return clone(this.gifSettings);
  }

  async saveGifSettings(patch: Partial<Omit<GifSettings, "lastAnnouncementGifId">>) {
    this.gifSettings = { ...this.gifSettings, ...patch, announce: { ...this.gifSettings.announce, ...(patch.announce ?? {}) } };
    return clone(this.gifSettings);
  }

  async setLastAnnouncementGif(id: string | null) {
    this.gifSettings.lastAnnouncementGifId = id;
  }

  async findKudosByCardToken(token: string) {
    const k = this.kudos.find((x) => x.cardToken === token);
    return k ? clone(k) : null;
  }

  // ---------------------------------------------------------------------------
  // Surveys (mirrors the kudos_* survey functions in 20261130000100_kudos_surveys.sql)
  // ---------------------------------------------------------------------------

  async getSurveysConfig() {
    return { surveysEnabled: this.settings.surveysEnabled, minResponses: this.settings.surveyMinResponses };
  }

  async listSurveys(query: { statuses?: SurveyStatus[]; ids?: string[] } = {}) {
    return this.surveys
      .filter((s) => (!query.statuses || query.statuses.includes(s.status)) && (!query.ids || query.ids.includes(s.id)))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
      .map(clone);
  }

  async getSurvey(id: string) {
    const s = this.surveys.find((x) => x.id === id);
    return s ? clone(s) : null;
  }

  /** Mirrors kudos_save_survey(): checked first, then applied with no await in between. */
  async saveSurvey(id: string | null, input: SurveyInput) {
    const existing = id ? this.surveys.find((s) => s.id === id) : undefined;
    if (id && !existing) throw new PointsRuleError("That survey doesn't exist anymore");
    if (existing?.status === "archived") throw new PointsRuleError("That survey is archived, so it can't change");
    const kind = existing?.kind ?? input.kind;
    const anonymity = kind === "onboarding" ? "attributed" : input.anonymity;
    const problem = surveyProblem({ ...input, kind, anonymity });
    if (problem) throw new PointsRuleError(problem);
    const answered = existing ? this.surveyAnswered(existing.id) : false;
    const sent = existing ? this.surveyRounds.some((r) => r.surveyId === existing.id) : false;
    if (sent && anonymity !== existing!.anonymity) {
      throw new PointsRuleError("This survey has been sent, so it can't change between anonymous and attributed");
    }
    if (input.audienceIds?.some((pid) => !this.people.some((p) => p.id === pid))) throw new PointsRuleError("Unknown person");
    const now = this.now();
    const surveyId = existing?.id ?? newId();
    const audience = kind === "onboarding" ? "everyone" : input.audience;
    const live = existing?.status === "live";
    if (live && audience === "people" && (input.audienceIds ?? existing?.audienceIds ?? []).length === 0) {
      throw new PointsRuleError("Pick at least one person, or send it to everyone");
    }
    // The same questions sent again are kept (ids and all); a change needs nobody to have answered.
    const tidy = (q: { type: string; prompt: string; options: string[]; required: boolean; category: string | null }) =>
      JSON.stringify([q.type, q.prompt.trim(), q.type === "single" || q.type === "multi" ? q.options.map((o) => o.trim()) : [], q.required, q.category?.trim() || null]);
    const sameQuestions =
      !input.questions ||
      (existing !== undefined && JSON.stringify(input.questions.map(tidy)) === JSON.stringify([...existing.questions].sort((a, b) => a.position - b.position).map(tidy)));
    if (!sameQuestions) {
      if (answered) throw new PointsRuleError("Someone has already answered, so the questions can't change");
      if (live && input.questions!.length === 0) throw new PointsRuleError("A live survey needs at least one question");
    }
    const next: Survey = {
      id: surveyId,
      kind,
      title: input.title.trim(),
      intro: input.intro,
      anonymity,
      audience,
      audienceIds: audience === "people" ? [...new Set(input.audienceIds ?? existing?.audienceIds ?? [])] : [],
      rewardPoints: input.rewardPoints ?? existing?.rewardPoints ?? 0,
      cadence: kind === "pulse" ? input.cadence : null,
      cadenceDay: kind === "pulse" ? input.cadenceDay : null,
      onboardingDay: kind === "onboarding" ? input.onboardingDay : null,
      opensAt: kind === "custom" ? input.opensAt : null,
      closeAfterDays: input.closeAfterDays ?? defaultCloseDays(kind),
      announce: kind !== "onboarding" && input.announce,
      status: existing?.status ?? "draft",
      createdBy: existing?.createdBy ?? input.actor ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      launchedAt: existing?.launchedAt ?? null,
      archivedAt: existing?.archivedAt ?? null,
      questions: !sameQuestions
        ? input.questions!.map((q, position): SurveyQuestion => ({
            id: newId(),
            surveyId,
            position,
            type: q.type,
            prompt: q.prompt.trim(),
            options: q.type === "single" || q.type === "multi" ? q.options.map((o) => o.trim()) : [],
            required: q.required,
            category: q.category?.trim() || null,
          }))
        : (existing?.questions ?? []),
    };
    if (existing) Object.assign(existing, next);
    else this.surveys.push(next);
    return surveyId;
  }

  private surveyAnswered(surveyId: string): boolean {
    const rounds = new Set(this.surveyRounds.filter((r) => r.surveyId === surveyId).map((r) => r.id));
    return this.surveyCompletions.some((c) => rounds.has(c.roundId));
  }

  /** Mirrors kudos_set_survey_status(). */
  async setSurveyStatus(id: string, status: Exclude<SurveyStatus, "draft">) {
    const s = this.surveys.find((x) => x.id === id);
    if (!s) throw new PointsRuleError("That survey doesn't exist anymore");
    if (s.status === status) return { changed: false };
    const now = this.now();
    if (status === "live" && s.status === "draft") {
      if (s.questions.length === 0) throw new PointsRuleError("Add at least one question before launching");
      if (s.audience === "people" && s.audienceIds.length === 0) throw new PointsRuleError("Pick at least one person before launching");
      Object.assign(s, { status: "live", launchedAt: now, updatedAt: now });
    } else if (status === "archived") {
      for (const r of this.surveyRounds) if (r.surveyId === id && r.closedAt === null) r.closedAt = now;
      Object.assign(s, { status: "archived", archivedAt: now, updatedAt: now });
    } else {
      throw new PointsRuleError(`A ${s.status} survey can't become ${status}`);
    }
    return { changed: true };
  }

  async listSurveyRounds(query: SurveyRoundQuery = {}) {
    const rows = this.surveyRounds
      .filter((r) => (!query.ids || query.ids.includes(r.id)) && (!query.surveyIds || query.surveyIds.includes(r.surveyId)) && (!query.unclosed || r.closedAt === null))
      .sort((a, b) => b.opensAt.getTime() - a.opensAt.getTime() || b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    return (query.limit === undefined ? rows : rows.slice(0, query.limit)).map(clone);
  }

  async getSurveyRound(id: string) {
    const r = this.surveyRounds.find((x) => x.id === id);
    return r ? clone(r) : null;
  }

  /** Mirrors the insert (unique survey + key) and the kudos_survey_rounds_guard trigger. */
  async openSurveyRound(input: { surveyId: string; roundKey: string; personId: string | null; opensAt: Date; closesAt: Date }) {
    const existing = this.surveyRounds.find((r) => r.surveyId === input.surveyId && r.roundKey === input.roundKey);
    if (existing) return { created: false, round: clone(existing) };
    const s = this.surveys.find((x) => x.id === input.surveyId);
    if (!s || s.status !== "live") throw new Error("Only a live survey can open a round");
    if ((s.kind === "onboarding") !== (input.personId !== null)) throw new Error("Only an onboarding check-in round is about one person");
    if (!/^[A-Za-z0-9:_-]{1,80}$/.test(input.roundKey)) throw new Error("Bad round key");
    if (input.closesAt <= input.opensAt) throw new Error("A round closes after it opens");
    const round: SurveyRound = { id: newId(), surveyId: input.surveyId, roundKey: input.roundKey, personId: input.personId, opensAt: input.opensAt, closesAt: input.closesAt, remindedAt: null, closedAt: null, createdAt: this.now() };
    this.surveyRounds.push(round);
    return { created: true, round: clone(round) };
  }

  async closeSurveyRound(roundId: string) {
    const r = this.surveyRounds.find((x) => x.id === roundId);
    if (!r || r.closedAt !== null) return false;
    r.closedAt = this.now();
    return true;
  }

  async claimSurveyReminder(roundId: string, at: Date) {
    const r = this.surveyRounds.find((x) => x.id === roundId);
    if (!r || r.remindedAt !== null) return false;
    r.remindedAt = at;
    return true;
  }

  async releaseSurveyReminder(roundId: string, at: Date) {
    const r = this.surveyRounds.find((x) => x.id === roundId);
    if (r?.remindedAt?.getTime() === at.getTime()) r.remindedAt = null;
  }

  async listSurveyInvites(query: { roundIds?: string[]; personId?: string }) {
    return this.surveyInvites.filter((i) => (!query.roundIds || query.roundIds.includes(i.roundId)) && (!query.personId || i.personId === query.personId)).map(clone);
  }

  /** Mirrors the insert (primary key round + person) and the kudos_survey_invites_guard trigger. */
  async inviteToSurveyRound(roundId: string, personId: string) {
    if (this.surveyInvites.some((i) => i.roundId === roundId && i.personId === personId)) return false;
    const person = this.people.find((p) => p.id === personId);
    if (!person || !isCountedTeammate(person)) throw new Error("Only teammates can be asked to answer a survey");
    const round = this.surveyRounds.find((r) => r.id === roundId);
    const survey = round && this.surveys.find((s) => s.id === round.surveyId);
    if (!round || !survey) throw new Error("Unknown survey round");
    if (round.personId !== null && round.personId !== personId) throw new Error("An onboarding check-in only goes to its own person");
    if (survey.audience === "people" && !survey.audienceIds.includes(personId)) throw new Error("That person isn't in this survey's audience");
    this.surveyInvites.push({ roundId, personId, dmChannel: null, dmTs: null, invitedAt: this.now() });
    return true;
  }

  async setSurveyInviteMessage(input: { roundId: string; personId: string; channel: string; ts: string }) {
    const i = this.surveyInvites.find((x) => x.roundId === input.roundId && x.personId === input.personId);
    if (i) Object.assign(i, { dmChannel: input.channel, dmTs: input.ts });
  }

  async reclaimSurveyInvite(input: { roundId: string; personId: string; olderThan: Date; at: Date }) {
    const i = this.surveyInvites.find((x) => x.roundId === input.roundId && x.personId === input.personId);
    if (!i || i.dmTs !== null || i.invitedAt >= input.olderThan) return false;
    i.invitedAt = input.at;
    return true;
  }

  async listSurveyCompletions(query: { roundIds?: string[]; personId?: string }) {
    return this.surveyCompletions
      .filter((c) => (!query.roundIds || query.roundIds.includes(c.roundId)) && (!query.personId || c.personId === query.personId))
      .map(({ requestKey: _key, ...c }) => clone(c));
  }

  /**
   * Mirrors kudos_submit_survey_response(): every check first, then the completion, the response
   * (no person or time when anonymous), the answers and the reward, with no await in between.
   */
  async submitSurveyResponse(input: SurveySubmission) {
    if (!input.answers || typeof input.answers !== "object" || Array.isArray(input.answers)) throw new PointsRuleError("Send the answers as an object");
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(input.requestKey ?? "")) throw new PointsRuleError("This form is out of date. Open the survey again");
    if (!this.settings.surveysEnabled) throw new PointsRuleError("Surveys are turned off right now");
    const who = this.people.find((p) => p.id === input.personId);
    if (!who || !isCountedTeammate(who)) throw new PointsRuleError("Only teammates can answer surveys");
    const round = this.surveyRounds.find((r) => r.id === input.roundId);
    if (!round) throw new PointsRuleError("That survey doesn't exist");
    const survey = this.surveys.find((s) => s.id === round.surveyId)!;
    const now = this.now();
    if (survey.status !== "live" || round.closedAt !== null || now >= round.closesAt || now < round.opensAt) throw new PointsRuleError("This survey has closed");
    if (round.personId !== null) {
      if (round.personId !== input.personId) throw new PointsRuleError("This survey isn't for you");
    } else if (
      !this.surveyInvites.some((i) => i.roundId === round.id && i.personId === input.personId) &&
      !(survey.audience === "everyone" || survey.audienceIds.includes(input.personId))
    ) {
      throw new PointsRuleError("This survey isn't for you");
    }
    if (this.surveyCompletions.some((c) => c.roundId === round.id && c.personId === input.personId)) return { submitted: false, rewardPoints: 0 };
    const checked = checkSurveyAnswers(survey.questions, input.answers as Record<string, unknown>);
    if (!checked.ok) throw new PointsRuleError(checked.message);

    this.surveyCompletions.push({ roundId: round.id, personId: input.personId, requestKey: input.requestKey, completedAt: now });
    const attributed = survey.anonymity === "attributed";
    const responseId = randomUUID();
    this.surveyResponses.push({ id: responseId, roundId: round.id, personId: attributed ? input.personId : null, submittedAt: attributed ? now : null });
    for (const q of survey.questions) {
      const v = checked.answers[q.id];
      if (v === undefined) continue;
      this.surveyAnswers.push({
        responseId,
        questionId: q.id,
        number: typeof v === "number" ? v : null,
        choices: Array.isArray(v) ? [...v] : q.type === "single" ? [v as string] : null,
        text: q.type === "text" ? (v as string) : null,
      });
    }
    let rewardPoints = 0;
    if (survey.rewardPoints > 0 && this.settings.pointsEnabled) {
      this.addLedger({ kind: "reward", personId: input.personId, amount: survey.rewardPoints, source: "survey", sourceId: round.id });
      rewardPoints = survey.rewardPoints;
    }
    return { submitted: true, rewardPoints };
  }

  /** Mirrors kudos_survey_results(). */
  async surveyResults(roundId: string): Promise<SurveyResults> {
    const round = this.surveyRounds.find((r) => r.id === roundId);
    if (!round) throw new PointsRuleError("That survey round doesn't exist");
    const survey = this.surveys.find((s) => s.id === round.surveyId)!;
    const responses = this.surveyResponses.filter((r) => r.roundId === round.id);
    const minResponses = this.settings.surveyMinResponses;
    const closed = roundClosed(round);
    const lock = resultsLock({ anonymity: survey.anonymity, closed, responses: responses.length, minResponses });
    if (lock.locked) return { locked: true, reason: lock.reason, anonymity: survey.anonymity, responses: responses.length, minResponses, closed };
    const ids = new Set(responses.map((r) => r.id));
    const answers = this.surveyAnswers.filter((a) => ids.has(a.responseId));
    const questions = [...survey.questions]
      .sort((a, b) => a.position - b.position)
      .map((q) => {
        const mine = answers.filter((a) => a.questionId === q.id);
        const range = numberRange(q.type);
        return {
          id: q.id,
          position: q.position,
          type: q.type,
          prompt: q.prompt,
          category: q.category,
          options: [...q.options],
          answered: mine.length,
          ...(range ? { distribution: Array.from({ length: range.high - range.low + 1 }, (_, i) => mine.filter((a) => a.number === range.low + i).length) } : {}),
          ...(q.type === "single" || q.type === "multi" ? { counts: q.options.map((o) => mine.filter((a) => a.choices?.includes(o)).length) } : {}),
          ...(q.type === "text" ? { texts: shuffled(mine.map((a) => a.text!), this.random) } : {}),
        };
      });
    const result: SurveyResults = { locked: false, anonymity: survey.anonymity, responses: responses.length, minResponses, closed, questions };
    if (survey.anonymity === "attributed") {
      result.people = responses
        .map((r) => ({
          personId: r.personId!,
          submittedAt: r.submittedAt!,
          answers: Object.fromEntries(
            answers.filter((a) => a.responseId === r.id).map((a) => [a.questionId, a.number ?? a.choices ?? a.text!]),
          ) as SurveyAnswers,
        }))
        .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || a.personId.localeCompare(b.personId));
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Groups, spot awards and challenges (mirrors 20261130000200_kudos_awards_challenges.sql)
  // ---------------------------------------------------------------------------

  async listGroups() {
    return [...this.groups].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map(clone);
  }

  /** Mirrors kudos_save_group() and the counted-person guard. */
  async saveGroup(id: string | null, input: GroupInput) {
    const name = input.name.trim();
    if (charLength(name) < 1 || charLength(name) > 60) throw new PointsRuleError("Give the group a name (up to 60 characters)");
    if (this.groups.some((g) => g.name.trim().toLowerCase() === name.toLowerCase() && g.id !== id)) throw new PointsRuleError(`There's already a group called ${name}`);
    const existing = id ? this.groups.find((g) => g.id === id) : undefined;
    if (id && !existing) throw new PointsRuleError("That group doesn't exist anymore");
    if (input.memberIds && input.memberIds.length > 5000) throw new PointsRuleError("Pick at most 5,000 people");
    const memberIds = input.memberIds ? [...new Set(input.memberIds)] : undefined;
    if (memberIds?.some((pid) => !isCountedPerson(this.people.find((p) => p.id === pid)))) throw new PointsRuleError("Only active teammates (not guests or bots) can be added");
    const now = this.now();
    if (existing) {
      Object.assign(existing, { name, updatedAt: now, ...(memberIds ? { memberIds } : {}) });
      return existing.id;
    }
    const group: KudosGroup = { id: newId(), name, memberIds: memberIds ?? [], createdBy: input.actor ?? null, createdAt: now, updatedAt: now };
    this.groups.push(group);
    return group.id;
  }

  /** Mirrors kudos_delete_group(): refused while a challenge is aimed at it. */
  async deleteGroup(id: string) {
    const used = this.challenges.filter((c) => c.groupIds.includes(id) && c.status !== "archived").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (used) throw new PointsRuleError(`The challenge "${used.title}" is aimed at this group, so it can't be deleted`);
    for (const c of this.challenges) if (c.status === "archived") c.groupIds = c.groupIds.filter((g) => g !== id);
    this.groups = this.groups.filter((g) => g.id !== id);
  }

  async listAwards(options: { includeArchived?: boolean } = {}) {
    return this.awards
      .filter((a) => options.includeArchived || a.archivedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map(clone);
  }

  async getAward(id: string) {
    const a = this.awards.find((x) => x.id === id);
    return a ? clone(a) : null;
  }

  /** Mirrors kudos_save_award() (the caller checked super admin; the database checks it too). */
  async saveAward(id: string | null, input: AwardInput) {
    const existing = id ? this.awards.find((a) => a.id === id) : undefined;
    if (id && !existing) throw new PointsRuleError("That award doesn't exist anymore");
    if (existing?.archivedAt) throw new PointsRuleError("That award is archived, so it can't change");
    const problem = awardProblem(input);
    if (problem) throw new PointsRuleError(problem);
    const name = input.name.trim();
    if (this.awards.some((a) => a.name.trim().toLowerCase() === name.toLowerCase() && a.archivedAt === null && a.id !== id)) throw new PointsRuleError(`There's already an award called ${name}`);
    const giverIds = input.giverIds ? [...new Set(input.giverIds)] : undefined;
    if (giverIds?.some((pid) => !isCountedPerson(this.people.find((p) => p.id === pid)))) throw new PointsRuleError("Only active teammates (not guests or bots) can be added");
    const now = this.now();
    const fields = {
      name,
      emoji: input.emoji.trim(),
      description: input.description,
      points: input.points,
      budgetCount: input.budgetCount,
      period: input.period,
      active: input.active,
      updatedAt: now,
      ...(giverIds ? { giverIds } : {}),
    };
    if (existing) {
      // Switching to a manual budget starts it now (earlier grants don't count against it).
      Object.assign(existing, fields, input.period === "manual" && existing.period !== "manual" ? { budgetResetAt: now } : {});
      return existing.id;
    }
    const award: Award = {
      id: newId(),
      budgetResetAt: null,
      archivedAt: null,
      sortOrder: this.awards.reduce((n, a) => Math.max(n, a.sortOrder + 1), 0),
      giverIds: [],
      createdBy: input.actor ?? null,
      createdAt: now,
      ...fields,
    };
    this.awards.push(award);
    return award.id;
  }

  /** Mirrors kudos_set_award_state(). */
  async setAwardState(id: string, action: "archive" | "reset_budget") {
    const a = this.awards.find((x) => x.id === id);
    if (!a) throw new PointsRuleError("That award doesn't exist anymore");
    const now = this.now();
    if (action === "archive") {
      if (a.archivedAt) return { changed: false };
      Object.assign(a, { active: false, archivedAt: now, updatedAt: now });
      return { changed: true };
    }
    if (a.archivedAt) throw new PointsRuleError("That award is archived, so it can't change");
    if (a.period !== "manual") throw new PointsRuleError("Only a manual budget is reset by hand; this one resets on its own");
    Object.assign(a, { budgetResetAt: now, updatedAt: now });
    return { changed: true };
  }

  /** An email in admin_allowlist (is_admin()'s owner rule). */
  private isOwnerEmail(email: string | null | undefined): boolean {
    return isOwner(ownerEmailSet(this.ownerEmails), email);
  }

  private isAdminPersonId(personId: string): boolean {
    const p = this.people.find((x) => x.id === personId);
    if (!isCountedPerson(p)) return false;
    if (this.isOwnerEmail(p!.email)) return true;
    return hasAdminRole(countedRole(p, this.giving.get(personId)));
  }

  /** Mirrors kudos_give_award(): every check first, then the grant and the reward, with no await in between. */
  async giveAward(input: GiveAwardInput) {
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(input.requestKey ?? "")) throw new PointsRuleError("This form is out of date. Open it again");
    const a = this.awards.find((x) => x.id === input.awardId);
    if (!a) throw new PointsRuleError("That award doesn't exist anymore");
    const now = this.now();
    const window = awardWindow(now, input.timeZone, a.period, a.budgetResetAt);
    const used = this.awardGrants.filter((g) => g.awardId === a.id && (!window.start || g.createdAt >= window.start)).length;
    const repeat = this.awardGrants.find((g) => g.requestKey === input.requestKey);
    if (repeat) {
      if (repeat.giverId !== input.giverId || repeat.awardId !== a.id) throw new PointsRuleError("This form is out of date. Open it again");
      const { requestKey: _key, ...grant } = clone(repeat);
      return { given: false, grant, budgetLeft: a.budgetCount === null ? null : Math.max(a.budgetCount - used, 0) };
    }
    if (!a.active || a.archivedAt) throw new PointsRuleError(`The ${a.name} award isn't being given right now`);
    if (!isCountedPerson(this.people.find((p) => p.id === input.giverId))) throw new PointsRuleError("Only teammates can give awards");
    if (!this.isAdminPersonId(input.giverId) && !a.giverIds.includes(input.giverId)) {
      throw new PointsRuleError(`You can't give the ${a.name} award. Ask a Kudos admin to add you as a giver`);
    }
    if (input.recipientId === input.giverId) throw new PointsRuleError("You can't give an award to yourself. Pick a teammate instead");
    if (!isCountedPerson(this.people.find((p) => p.id === input.recipientId))) throw new PointsRuleError("Awards go to active teammates only (not guests or bots)");
    const messageProblem = awardMessageProblem(input.message);
    if (messageProblem) throw new PointsRuleError(messageProblem);
    if (a.budgetCount !== null && used >= a.budgetCount) {
      const phrase = a.period === "manual" ? "until it's reset" : awardPeriodPhrase(a.period);
      const reset = a.period === "manual" ? "when a super admin resets it" : "at the start of the next period";
      throw new PointsRuleError(`No ${a.name} awards left ${phrase}. The budget resets ${reset}`);
    }
    const points = this.settings.pointsEnabled ? a.points : 0;
    const grant: AwardGrant & { requestKey: string } = {
      id: newId(),
      awardId: a.id,
      recipientId: input.recipientId,
      giverId: input.giverId,
      message: input.message.trim(),
      points,
      periodStart: window.start,
      slackChannelId: null,
      slackMessageTs: null,
      createdAt: now,
      requestKey: input.requestKey,
    };
    this.awardGrants.push(grant);
    if (points > 0) this.addLedger({ kind: "reward", personId: input.recipientId, amount: points, source: "award", sourceId: grant.id });
    const { requestKey: _key, ...saved } = clone(grant);
    return { given: true, grant: saved, budgetLeft: a.budgetCount === null ? null : a.budgetCount - used - 1 };
  }

  async listAwardGrants(query: AwardGrantQuery = {}) {
    const rows = this.awardGrants
      .filter(
        (g) =>
          (!query.ids || query.ids.includes(g.id)) &&
          (!query.awardIds || query.awardIds.includes(g.awardId)) &&
          (!query.recipientId || g.recipientId === query.recipientId) &&
          (!query.giverId || g.giverId === query.giverId) &&
          (!query.from || g.createdAt >= query.from) &&
          (!query.to || g.createdAt < query.to),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    return (query.limit === undefined ? rows : rows.slice(0, query.limit)).map(({ requestKey: _key, ...g }) => clone(g));
  }

  /** Mirrors the grants guard: the card is added once. */
  async setAwardGrantMessage(grantId: string, channel: string, ts: string) {
    const g = this.awardGrants.find((x) => x.id === grantId);
    if (!g) return;
    if (g.slackMessageTs && (g.slackMessageTs !== ts || g.slackChannelId !== channel)) throw new Error("A given award is never changed (only its Slack card is added, once)");
    Object.assign(g, { slackChannelId: channel, slackMessageTs: ts });
  }

  async listChallenges(query: ChallengeQuery = {}) {
    return this.challenges
      .filter((c) => (!query.ids || query.ids.includes(c.id)) && (!query.statuses || query.statuses.includes(c.status)))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
      .map(clone);
  }

  async getChallenge(id: string) {
    const c = this.challenges.find((x) => x.id === id);
    return c ? clone(c) : null;
  }

  /** Mirrors kudos_save_challenge() (points: the caller checked super admin; the database checks it too). */
  async saveChallenge(id: string | null, input: ChallengeInput) {
    const existing = id ? this.challenges.find((c) => c.id === id) : undefined;
    if (id && !existing) throw new PointsRuleError("That challenge doesn't exist anymore");
    if (existing?.status === "archived") throw new PointsRuleError("That challenge is archived, so it can't change");
    const problem = challengeProblem(input);
    if (problem) throw new PointsRuleError(problem);
    if (input.groupIds?.some((g) => !this.groups.some((x) => x.id === g))) throw new PointsRuleError("Unknown group");
    const groupIds = input.audience === "everyone" ? [] : input.groupIds ? [...new Set(input.groupIds)] : (existing?.groupIds ?? []);
    if (input.audience === "groups" && (existing?.status === "live" || existing?.status === "ended") && groupIds.length === 0) {
      throw new PointsRuleError("Pick at least one group, or make it for everyone");
    }
    const now = this.now();
    const fields = {
      title: input.title.trim(),
      description: input.description,
      points: input.points ?? existing?.points ?? 0,
      evidence: input.evidence,
      evidencePrompt: input.evidencePrompt.trim() || null,
      audience: input.audience,
      groupIds,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      maxClaimsPerPerson: input.maxClaimsPerPerson,
      announce: input.announce,
      postCompletions: input.postCompletions,
      updatedAt: now,
    };
    if (existing) {
      Object.assign(existing, fields);
      return existing.id;
    }
    const challenge: Challenge = {
      id: newId(),
      status: "draft",
      slackChannelId: null,
      slackMessageTs: null,
      createdBy: input.actor ?? null,
      createdAt: now,
      liveAt: null,
      endedAt: null,
      archivedAt: null,
      ...fields,
    };
    this.challenges.push(challenge);
    return challenge.id;
  }

  /** Mirrors kudos_set_challenge_status(). */
  async setChallengeStatus(id: string, status: Exclude<ChallengeStatus, "draft">) {
    const c = this.challenges.find((x) => x.id === id);
    if (!c) throw new PointsRuleError("That challenge doesn't exist anymore");
    if (c.status === status) return { changed: false };
    const now = this.now();
    if (status === "live" && c.status === "draft") {
      if (c.audience === "groups" && c.groupIds.length === 0) throw new PointsRuleError("Pick at least one group before it goes live");
      if (c.endsAt && c.endsAt <= now) throw new PointsRuleError("Its end date has passed. Move it before it goes live");
      Object.assign(c, { status: "live", liveAt: now, updatedAt: now });
    } else if (status === "ended" && c.status === "live") {
      Object.assign(c, { status: "ended", endedAt: now, updatedAt: now });
    } else if (status === "archived") {
      Object.assign(c, { status: "archived", archivedAt: now, updatedAt: now });
    } else {
      throw new PointsRuleError(`A challenge that's ${c.status} can't become ${status}`);
    }
    return { changed: true };
  }

  async endDueChallenges() {
    const now = this.now();
    const ended: string[] = [];
    for (const c of this.challenges) {
      if (c.status === "live" && c.endsAt && c.endsAt <= now) {
        Object.assign(c, { status: "ended", endedAt: now, updatedAt: now });
        ended.push(c.id);
      }
    }
    return ended.sort();
  }

  async setChallengeMessage(id: string, channel: string, ts: string) {
    const c = this.challenges.find((x) => x.id === id);
    if (!c || c.slackMessageTs) return false;
    Object.assign(c, { slackChannelId: channel, slackMessageTs: ts });
    return true;
  }

  async listChallengeClaims(query: ClaimQuery = {}) {
    const rows = this.claims
      .filter(
        (x) =>
          (!query.ids || query.ids.includes(x.id)) &&
          (!query.challengeIds || query.challengeIds.includes(x.challengeId)) &&
          (!query.personId || x.personId === query.personId) &&
          (!query.statuses || query.statuses.includes(x.status)) &&
          (!query.reviewedFrom || (x.reviewedAt !== null && x.reviewedAt >= query.reviewedFrom)) &&
          (!query.reviewedTo || (x.reviewedAt !== null && x.reviewedAt < query.reviewedTo)),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    return (query.limit === undefined ? rows : rows.slice(0, query.limit)).map(({ requestKey: _key, ...x }) => clone(x));
  }

  async getChallengeClaim(id: string) {
    const x = this.claims.find((c) => c.id === id);
    if (!x) return null;
    const { requestKey: _key, ...claim } = clone(x);
    return claim;
  }

  /** Mirrors kudos_submit_challenge_claim(): every check first, then the claim, with no await in between. */
  async submitChallengeClaim(input: ClaimSubmission) {
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(input.requestKey ?? "")) throw new PointsRuleError("This form is out of date. Open it again");
    if (!isCountedPerson(this.people.find((p) => p.id === input.personId))) throw new PointsRuleError("Only teammates can claim challenges");
    const repeat = this.claims.find((x) => x.requestKey === input.requestKey);
    if (repeat) {
      if (repeat.personId !== input.personId) throw new PointsRuleError("This form is out of date. Open it again");
      const { requestKey: _key, ...claim } = clone(repeat);
      return { submitted: false, claim };
    }
    const c = this.challenges.find((x) => x.id === input.challengeId);
    if (!c) throw new PointsRuleError("That challenge doesn't exist");
    const now = this.now();
    const personGroupIds = this.groups.filter((g) => g.memberIds.includes(input.personId)).map((g) => g.id);
    const mine = this.claims.filter((x) => x.challengeId === c.id && x.personId === input.personId);
    const refusal = claimRefusal(c, { now, personGroupIds, claims: mine });
    if (refusal) throw new PointsRuleError(claimRefusalText(refusal, c.maxClaimsPerPerson));
    const url = input.evidenceUrl?.trim() || null;
    const path = input.evidencePath?.trim() || null;
    const problem = claimProblem(c, { note: input.note, url, file: path !== null });
    if (problem) throw new PointsRuleError(problem);
    if (path && !isOwnEvidencePath(path, input.personId)) throw new PointsRuleError("That file isn't yours. Upload it again");
    const claim: ChallengeClaim & { requestKey: string } = {
      id: newId(),
      challengeId: c.id,
      personId: input.personId,
      note: input.note.trim(),
      evidenceUrl: url,
      evidencePath: path,
      evidenceName: path ? (input.evidenceName?.trim() || "evidence").slice(0, 200) : null,
      status: "submitted",
      points: 0,
      reviewedBy: null,
      reviewedByPersonId: null,
      reviewNote: null,
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
      requestKey: input.requestKey,
    };
    this.claims.push(claim);
    const { requestKey: _key, ...saved } = clone(claim);
    return { submitted: true, claim: saved };
  }

  /** Mirrors kudos_review_challenge_claim(): one review per claim, one reward on approve (points on). */
  async reviewChallengeClaim(input: ClaimReviewInput) {
    if (input.decision !== "approve" && input.decision !== "reject") throw new PointsRuleError("Unknown decision: approve or reject");
    if (!this.isAdminPersonId(input.adminPersonId)) throw new PointsRuleError("Only Kudos admins can review claims");
    const note = input.note?.trim() || null;
    if (note && charLength(note) > MAX_REVIEW_NOTE) throw new PointsRuleError("Keep the note to 500 characters");
    const x = this.claims.find((c) => c.id === input.claimId);
    if (!x) throw new PointsRuleError("That claim doesn't exist");
    const out = () => {
      const { requestKey: _key, ...claim } = clone(x);
      return claim;
    };
    if (x.status !== "submitted") return { acted: false, claim: out() };
    if (x.personId === input.adminPersonId) throw new PointsRuleError("You can't review your own claim. Another admin will");
    if (input.decision === "reject" && !note) throw new PointsRuleError("Say why it wasn't approved");
    const challenge = this.challenges.find((c) => c.id === x.challengeId)!;
    const points = input.decision === "approve" && this.settings.pointsEnabled ? challenge.points : 0;
    const admin = this.people.find((p) => p.id === input.adminPersonId)!;
    const now = this.now();
    Object.assign(x, {
      status: input.decision === "approve" ? "approved" : "rejected",
      points,
      reviewedBy: (input.actor.trim() || admin.email || admin.displayName).slice(0, 320),
      reviewedByPersonId: input.adminPersonId,
      reviewNote: note,
      reviewedAt: now,
      updatedAt: now,
    });
    if (points > 0) this.addLedger({ kind: "reward", personId: x.personId, amount: points, source: "challenge", sourceId: x.id });
    return { acted: true, claim: out() };
  }

  /** Mirrors kudos_withdraw_challenge_claim(). */
  async withdrawChallengeClaim(input: { claimId: string; personId: string }) {
    const x = this.claims.find((c) => c.id === input.claimId);
    if (!x || x.personId !== input.personId) throw new PointsRuleError("Only the person who claimed it can withdraw this claim");
    const out = () => {
      const { requestKey: _key, ...claim } = clone(x);
      return claim;
    };
    if (x.status !== "submitted") return { withdrawn: false, claim: out() };
    Object.assign(x, { status: "withdrawn", updatedAt: this.now() });
    return { withdrawn: true, claim: out() };
  }

  /** One per channel: a repeat (a retried post) keeps the first, like the table's unique key. */
  async saveClaimAdminMessage(message: ClaimAdminMessage) {
    if (this.claimAdminMessages.some((m) => m.claimId === message.claimId && m.channel === message.channel)) return;
    this.claimAdminMessages.push({ ...message });
  }

  async listClaimAdminMessages(claimId: string) {
    return this.claimAdminMessages.filter((m) => m.claimId === claimId).map((m) => ({ ...m }));
  }

  async uploadEvidence(path: string, data: Blob, contentType: string) {
    if (this.evidence.has(path)) throw new Error("upload evidence: The resource already exists");
    this.evidence.set(path, { data: Buffer.from(await data.arrayBuffer()), contentType });
  }

  async removeEvidence(path: string) {
    this.evidence.delete(path);
  }

  async evidenceUrl(path: string) {
    const file = this.evidence.get(path);
    return file ? `data:${file.contentType};base64,${file.data.toString("base64")}` : null;
  }

  // ---------------------------------------------------------------------------
  // QR code recognition (mirrors the kudos_qr_* functions)
  // ---------------------------------------------------------------------------

  async listQrCodes() {
    return [...this.qrCodes].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)).map((c) => clone(c));
  }

  async getQrCode(id: string) {
    const c = this.qrCodes.find((x) => x.id === id);
    return c ? clone(c) : null;
  }

  async getQrCodeByToken(token: string) {
    if (!QR_TOKEN.test(token)) return null;
    const c = this.qrCodes.find((x) => x.token === token);
    return c ? clone(c) : null;
  }

  async saveQrCode(id: string | null, input: QrCodeInput) {
    const label = input.label.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
    const value = { ...input, label, moderated: input.mode === "external" ? true : input.moderated, groupIds: [...new Set(input.groupIds)], personIds: [...new Set(input.personIds)] };
    const problem = qrCodeProblem(value);
    if (problem) throw new PointsRuleError(problem);
    if (value.groupIds.some((g) => !this.groups.some((x) => x.id === g))) throw new PointsRuleError("One of those groups doesn't exist anymore");
    if (value.personIds.some((p) => !isCountedPerson(this.people.find((x) => x.id === p)))) throw new PointsRuleError("Only current teammates can be picked");
    const fields = {
      label: value.label,
      mode: value.mode,
      moderated: value.moderated,
      scope: value.scope,
      groupIds: value.scope === "groups" ? value.groupIds : [],
      personIds: value.scope === "people" ? value.personIds : [],
      headline: value.headline?.trim() || null,
      prompt: value.prompt?.trim() || null,
      active: value.active,
    };
    const now = this.now();
    if (id === null) {
      if (!value.token || !QR_TOKEN.test(value.token)) throw new PointsRuleError("This form is out of date. Reload the page and try again");
      if (this.qrCodes.some((c) => c.token === value.token)) throw new Error('duplicate key value violates unique constraint "kudos_qr_codes_token_key"');
      const code: QrCode = { id: randomUUID(), token: value.token, ...fields, createdBy: value.actor?.slice(0, 320) || null, createdAt: now, updatedAt: now, rotatedAt: null };
      this.qrCodes.push(code);
      return code.id;
    }
    const code = this.qrCodes.find((c) => c.id === id);
    if (!code) throw new PointsRuleError("That QR code doesn't exist anymore");
    Object.assign(code, fields, { updatedAt: now });
    return code.id;
  }

  async rotateQrCode(id: string, token: string) {
    if (!QR_TOKEN.test(token)) throw new PointsRuleError("This form is out of date. Reload the page and try again");
    const code = this.qrCodes.find((c) => c.id === id);
    if (!code) throw new PointsRuleError("That QR code doesn't exist anymore");
    code.token = token;
    code.rotatedAt = this.now();
    code.updatedAt = this.now();
  }

  async setQrCodeActive(id: string, active: boolean) {
    const code = this.qrCodes.find((c) => c.id === id);
    if (!code) throw new PointsRuleError("That QR code doesn't exist anymore");
    if (code.active === active) return { changed: false };
    code.active = active;
    code.updatedAt = this.now();
    return { changed: true };
  }

  async takeQrRate(kind: RateKind, rules: readonly RateRule[]) {
    if (rules.length < 1 || rules.length > 10) throw new Error("Rate limit rules: 1 to 10");
    const now = this.now().getTime();
    for (const r of rules) {
      const used = this.qrRateEvents.filter((e) => e.bucket === r.bucket && e.kind === kind && e.at.getTime() > now - r.seconds * 1000).length;
      if (used >= r.limit) return r.bucket;
    }
    for (const r of rules) this.qrRateEvents.push({ bucket: r.bucket, kind, at: new Date(now) });
    return null;
  }

  async pruneQrRateEvents() {
    const cutoff = this.now().getTime() - RATE_EVENT_KEEP_DAYS * 24 * 60 * 60_000;
    const before = this.qrRateEvents.length;
    this.qrRateEvents = this.qrRateEvents.filter((e) => e.at.getTime() >= cutoff);
    return before - this.qrRateEvents.length;
  }

  async qrClientBlocked(codeId: string, clientHash: string) {
    const since = this.now().getTime() - SPAM_BLOCK_HOURS * 60 * 60_000;
    return this.qrRecognitions.some((x) => x.qrCodeId === codeId && x.clientHash === clientHash && x.status === "spam" && x.moderatedAt !== null && x.moderatedAt.getTime() > since);
  }

  async submitQr(input: QrSubmission): Promise<QrSubmitResult> {
    const outOfDate = "This form is out of date. Reload the page and try again";
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(input.requestKey) || !/^[A-Za-z0-9_-]{16,128}$/.test(input.clientHash)) throw new PointsRuleError(outOfDate);
    const giverId = input.giverId || null;
    const repeat = this.qrRecognitions.find((x) => x.requestKey === input.requestKey);
    if (repeat) {
      if (repeat.qrCodeId !== input.codeId || repeat.giverId !== giverId) throw new PointsRuleError(outOfDate);
      return { kind: "recognition", created: false, recognition: publicRecognition(repeat) };
    }
    if (giverId) {
      const kudosId = this.slackRequestKeys.get(`qr:${input.requestKey}`);
      const kudos = kudosId ? this.kudos.find((k) => k.id === kudosId) : undefined;
      if (kudos) {
        if (kudos.giverId !== giverId) throw new PointsRuleError(outOfDate);
        return { kind: "kudos", created: false, kudos: { ...kudos, recipientIds: [...kudos.recipientIds] } };
      }
    }
    const code = this.qrCodes.find((c) => c.id === input.codeId);
    if (!code || !code.active) throw new PointsRuleError("This code isn't active");
    if (code.mode !== input.mode) throw new PointsRuleError(outOfDate);
    const blockedSince = this.now().getTime() - SPAM_BLOCK_HOURS * 60 * 60_000;
    if (this.qrRecognitions.some((x) => x.qrCodeId === code.id && x.clientHash === input.clientHash && x.status === "spam" && x.moderatedAt && x.moderatedAt.getTime() > blockedSince)) {
      throw new PointsRuleError("We couldn't send that right now. Please try again later");
    }
    const recipients = [...new Set(input.recipientIds)];
    if (recipients.length === 0) throw new PointsRuleError("Pick who you're recognizing");
    if (recipients.length > MAX_QR_RECIPIENTS) throw new PointsRuleError("You can recognize up to 5 people at once");
    if (recipients.some((id) => { const p = this.people.find((x) => x.id === id); return !p || !inScope(code, p, this.groups); })) throw new PointsRuleError("Pick people from the list");
    const message = input.message.trim();
    if (charLength(message) < 1 || charLength(message) > 1000) throw new PointsRuleError("Write a message (up to 1,000 characters)");
    let name = (input.name ?? "").trim();
    let org = input.org?.trim() || null;
    let email = input.email?.trim().toLowerCase() || null;
    if (/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(message) || /[\u0001-\u001F\u007F]/.test(name) || /[\u0001-\u001F\u007F]/.test(org ?? "")) {
      throw new PointsRuleError("Remove the special characters and try again");
    }
    if (linkCount(message) > 2) throw new PointsRuleError("Keep it to 2 links or fewer");
    if (code.mode === "internal") {
      if (!giverId) throw new PointsRuleError("Please sign in to recognize a teammate");
      const giver = this.people.find((p) => p.id === giverId);
      if (!isCountedPerson(giver)) throw new PointsRuleError("Only teammates can recognize teammates here");
      if (recipients.includes(giverId)) throw new PointsRuleError("You can't recognize yourself. Pick a teammate instead");
      if (charLength(slackSafe(message)) > 3000) throw new PointsRuleError("That message is too long once it's formatted for Slack. Please shorten it");
      if (!code.moderated) {
        const kudos = this.insertKudosNow({ giverId, recipientIds: recipients, message: slackSafe(message), source: "qr", contextPermalink: null, slackRequestKey: `qr:${input.requestKey}` });
        return { kind: "kudos", created: true, kudos: { ...kudos, recipientIds: [...kudos.recipientIds] } };
      }
      name = (giver!.realName?.trim() || giver!.displayName).slice(0, 80);
      org = null;
      email = null;
    } else {
      if (giverId) throw new PointsRuleError(outOfDate);
      if (charLength(name) < 1 || charLength(name) > 80) throw new PointsRuleError("Add your name (up to 80 characters)");
      if (org && charLength(org) > 80) throw new PointsRuleError("Keep the organization to 80 characters");
      if (linkCount(name) > 0) throw new PointsRuleError("Leave links out of your name");
      if (org && linkCount(org) > 0) throw new PointsRuleError("Leave links out of the organization");
      if (email && (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))) throw new PointsRuleError("That email doesn't look right");
    }
    const row: QrRecognition & { requestKey: string } = {
      id: randomUUID(),
      qrCodeId: code.id,
      mode: code.mode,
      giverId: code.mode === "internal" ? giverId : null,
      submitterName: name,
      submitterOrg: org,
      submitterEmail: email,
      message,
      recipientIds: recipients,
      status: "pending",
      moderatedBy: null,
      moderatedByPersonId: null,
      moderatedAt: null,
      note: null,
      kudosId: null,
      slackChannelId: null,
      slackMessageTs: null,
      clientHash: input.clientHash,
      createdAt: this.now(),
      requestKey: input.requestKey,
    };
    this.qrRecognitions.push(row);
    return { kind: "recognition", created: true, recognition: publicRecognition(row) };
  }

  async listQrRecognitions(query: QrRecognitionQuery = {}) {
    let rows = this.qrRecognitions.filter(
      (x) =>
        (!query.ids || query.ids.includes(x.id)) &&
        (!query.statuses || query.statuses.includes(x.status)) &&
        (!query.createdBefore || x.createdAt < query.createdBefore) &&
        (!query.createdAfter || x.createdAt >= query.createdAfter) &&
        (!query.moderatedAfter || (x.moderatedAt !== null && x.moderatedAt >= query.moderatedAfter)) &&
        (!query.moderatedBefore || (x.moderatedAt !== null && x.moderatedAt <= query.moderatedBefore)),
    );
    rows = rows.sort((a, b) => (query.oldestFirst ? a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id) : b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)));
    if (query.limit !== undefined) rows = rows.slice(0, query.limit);
    return rows.map(publicRecognition);
  }

  async getQrRecognition(id: string) {
    const x = this.qrRecognitions.find((r) => r.id === id);
    return x ? publicRecognition(x) : null;
  }

  async moderateQr(input: QrModerationInput) {
    if (!["approve", "reject", "spam"].includes(input.decision)) throw new PointsRuleError("Unknown decision: approve, reject or spam");
    const admin = this.people.find((p) => p.id === input.adminPersonId);
    if (!admin || !isCountedPerson(admin) || !(await this.isAdminPersonNow(admin))) throw new PointsRuleError("Only Kudos admins can moderate QR notes");
    const note = input.note?.trim() || null;
    if (note && charLength(note) > 500) throw new PointsRuleError("Keep the note to 500 characters");
    const x = this.qrRecognitions.find((r) => r.id === input.recognitionId);
    if (!x) throw new PointsRuleError("That note doesn't exist");
    if (x.status !== "pending") return { acted: false, recognition: publicRecognition(x), kudos: null };
    if (x.giverId === admin.id) throw new PointsRuleError("You can't moderate your own note. Another admin will");
    const left = (id: string) => !isCountedPerson(this.people.find((p) => p.id === id));
    if (input.decision === "approve" && (x.recipientIds.some(left) || (x.giverId !== null && left(x.giverId)))) {
      throw new PointsRuleError("Someone on this note has left the team, so it can't be approved. Reject it instead");
    }
    let kudos: Kudos | null = null;
    if (input.decision === "approve" && x.mode === "internal") {
      const key = `qr:${x.requestKey}`;
      const existing = this.slackRequestKeys.get(key);
      kudos = existing
        ? (this.kudos.find((k) => k.id === existing) ?? null)
        : this.insertKudosNow({ giverId: x.giverId!, recipientIds: [...x.recipientIds].sort(), message: slackSafe(x.message), source: "qr", contextPermalink: null, slackRequestKey: key });
    }
    Object.assign(x, {
      status: input.decision === "approve" ? "approved" : input.decision === "reject" ? "rejected" : "spam",
      moderatedBy: (input.actor?.trim() || admin.email || admin.displayName).slice(0, 320),
      moderatedByPersonId: admin.id,
      moderatedAt: this.now(),
      note,
      kudosId: kudos?.id ?? null,
    });
    return { acted: true, recognition: publicRecognition(x), kudos: kudos ? { ...kudos, recipientIds: [...kudos.recipientIds] } : null };
  }

  /** kudos_is_admin_person(): an owner (allowlisted email) or a counted admin / super admin role. */
  private async isAdminPersonNow(p: Person): Promise<boolean> {
    if (this.isOwnerEmail(p.email)) return true;
    const role = this.giving.get(p.id)?.role;
    return role === "admin" || role === "super_admin";
  }

  async setQrPost(id: string, channel: string, ts: string) {
    const x = this.qrRecognitions.find((r) => r.id === id);
    if (!x || x.status !== "approved" || x.mode !== "external" || x.slackMessageTs) return false;
    x.slackChannelId = channel;
    x.slackMessageTs = ts;
    return true;
  }

  async saveQrAdminMessage(message: QrAdminMessage) {
    if (this.qrAdminMessages.some((m) => m.recognitionId === message.recognitionId && m.channel === message.channel)) return;
    this.qrAdminMessages.push({ ...message });
  }

  async listQrAdminMessages(recognitionId: string) {
    return this.qrAdminMessages.filter((m) => m.recognitionId === recognitionId).map((m) => ({ ...m }));
  }

  async qrRecognitionsWithMessages(ids: readonly string[]) {
    return new Set(this.qrAdminMessages.filter((m) => ids.includes(m.recognitionId)).map((m) => m.recognitionId));
  }

  async listVisitorRecognitions(query: { recipientId?: string; limit?: number } = {}): Promise<VisitorRecognition[]> {
    const limit = Math.max(1, Math.min(query.limit ?? 20, 200));
    return this.qrRecognitions
      .filter((x) => x.status === "approved" && x.mode === "external" && (!query.recipientId || x.recipientIds.includes(query.recipientId)))
      .sort((a, b) => b.moderatedAt!.getTime() - a.moderatedAt!.getTime() || b.id.localeCompare(a.id))
      .slice(0, limit)
      .map((x) => ({ id: x.id, submitterName: x.submitterName, submitterOrg: x.submitterOrg, message: x.message, recipientIds: [...x.recipientIds].sort(), sharedAt: x.moderatedAt!, createdAt: x.createdAt }));
  }

  async qrCounts(query: { from: Date; to: Date }) {
    const inRange = (d: Date | null) => d !== null && d >= query.from && d < query.to;
    return {
      internal: this.kudos.filter((k) => k.source === "qr" && inRange(k.createdAt)).length,
      external: this.qrRecognitions.filter((x) => x.mode === "external" && x.status === "approved" && inRange(x.moderatedAt)).length,
      waiting: this.qrRecognitions.filter((x) => x.status === "pending").length,
    };
  }

  async uploadBrandLogo(path: string, data: Blob, contentType: string) {
    this.brandLogos.set(path, { data: Buffer.from(await data.arrayBuffer()), contentType });
  }

  async removeBrandLogo(path: string) {
    this.brandLogos.delete(path);
  }

  async brandLogoUrl(path: string) {
    const file = this.brandLogos.get(path);
    return file ? `data:${file.contentType};base64,${file.data.toString("base64")}` : null;
  }

  async readBrandLogo(path: string) {
    const file = this.brandLogos.get(path);
    return file ? { data: new Uint8Array(file.data), contentType: file.contentType } : null;
  }

  // ---------------------------------------------------------------------------
  // Analytics segments and the export log
  // ---------------------------------------------------------------------------

  async listSegments() {
    return [...this.segments].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map(clone);
  }

  /** Mirrors kudos_save_segment(). */
  async saveSegment(id: string | null, input: SegmentInput) {
    const name = input.name.trim();
    if (charLength(name) < 1 || charLength(name) > 60) throw new PointsRuleError("Give the segment a name (up to 60 characters)");
    const groupIds = [...new Set(input.groupIds)];
    if (groupIds.length === 0) throw new PointsRuleError("Pick at least one group");
    if (groupIds.length > 50) throw new PointsRuleError("Pick at most 50 groups");
    if (groupIds.some((g) => !this.groups.some((x) => x.id === g))) throw new PointsRuleError("One of those groups doesn't exist anymore");
    if (this.segments.some((x) => x.name.trim().toLowerCase() === name.toLowerCase() && x.id !== id)) throw new PointsRuleError(`There's already a segment called ${name}`);
    const now = this.now();
    if (id) {
      const existing = this.segments.find((x) => x.id === id);
      if (!existing) throw new PointsRuleError("That segment doesn't exist anymore");
      Object.assign(existing, { name, groupIds, includeInactive: input.includeInactive, updatedAt: now });
      return existing.id;
    }
    const segment: AnalyticsSegment = { id: randomUUID(), name, groupIds, includeInactive: input.includeInactive, createdBy: input.actor ?? null, createdAt: now, updatedAt: now };
    this.segments.push(segment);
    return segment.id;
  }

  async deleteSegment(id: string) {
    this.segments = this.segments.filter((x) => x.id !== id);
  }

  /** Mirrors kudos_log_export() and the table's checks. */
  async logExport(input: ExportLogInput) {
    const known = ["people", "kudos", "ledger", "redemptions", "awards", "challenges", "qr", "surveys"];
    if (input.datasets.length < 1 || input.datasets.length > 8 || input.datasets.some((d) => !known.includes(d))) throw new Error('new row for relation "kudos_export_log" violates check constraint');
    if (input.format !== "csv" && input.format !== "xlsx") throw new Error('new row for relation "kudos_export_log" violates check constraint');
    if (!Number.isInteger(input.rowCount) || input.rowCount < 0) throw new Error('new row for relation "kudos_export_log" violates check constraint');
    if (input.groupIds.length > 50) throw new PointsRuleError("Too many groups");
    const filters: ExportLogEntry["filters"] = {};
    if (input.range) filters.range = input.range;
    if (input.from) filters.from = input.from;
    if (input.to) filters.to = input.to;
    if (input.segmentId) filters.segment = input.segmentId;
    if (input.groupIds.length > 0) filters.groups = [...input.groupIds];
    const entry: ExportLogEntry = {
      id: randomUUID(),
      adminId: input.adminId,
      adminEmail: input.adminEmail.trim().toLowerCase(),
      datasets: [...input.datasets],
      format: input.format,
      filters,
      rowCount: input.rowCount,
      createdAt: this.now(),
    };
    this.exportLog.push(entry);
    return entry.id;
  }

  async listExportLog(query: { limit?: number } = {}) {
    const sorted = [...this.exportLog].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return (query.limit ? sorted.slice(0, query.limit) : sorted).map(clone);
  }

  // ---------------------------------------------------------------------------
  // Kudos Coach connector (mirrors 20261218000100_kudos_coach_connector.sql)
  // ---------------------------------------------------------------------------

  private publicToken(t: BotToken & { tokenHash: string }): BotToken {
    const { tokenHash: _hash, ...rest } = clone(t);
    return rest;
  }

  async listBotTokens() {
    return [...this.botTokens].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id)).map((t) => this.publicToken(t));
  }

  async createBotToken(input: NewBotTokenInput) {
    const name = input.name.trim();
    const scopes = (["read", "draft"] as const).filter((s) => input.scopes.includes(s));
    if (charLength(name) < 1 || charLength(name) > 60 || !/^kudos_coach_[A-Za-z0-9_-]{4,12}$/.test(input.prefix) || !/^[0-9a-f]{64}$/.test(input.hash) || scopes.length === 0) {
      throw new Error('new row for relation "kudos_bot_tokens" violates check constraint');
    }
    if (this.botTokens.some((t) => t.tokenHash === input.hash)) throw new Error('duplicate key value violates unique constraint "kudos_bot_tokens_token_hash_key"');
    const token = { id: randomUUID(), name, tokenPrefix: input.prefix, tokenHash: input.hash, scopes: [...scopes], createdBy: input.actor.trim().toLowerCase(), createdAt: this.now(), lastUsedAt: null, revokedAt: null, revokedBy: null };
    this.botTokens.push(token);
    return this.publicToken(token);
  }

  async revokeBotToken(id: string, actor: string) {
    const token = this.botTokens.find((t) => t.id === id);
    if (!token || token.revokedAt) return { revoked: false };
    token.revokedAt = this.now();
    token.revokedBy = actor.trim().toLowerCase();
    return { revoked: true };
  }

  /** Mirrors kudos_bot_auth(). */
  async authenticateBot(hash: string): Promise<BotAuth | null> {
    if (!/^[0-9a-f]{64}$/.test(hash)) return null;
    const token = this.botTokens.find((t) => t.tokenHash === hash);
    if (!token) return null;
    const now = this.now();
    if (!token.revokedAt && (!token.lastUsedAt || token.lastUsedAt.getTime() < now.getTime() - 60_000)) token.lastUsedAt = now;
    return { id: token.id, name: token.name, scopes: [...token.scopes], tokenHash: token.tokenHash, revoked: token.revokedAt !== null };
  }

  /** Mirrors kudos_bot_take(). */
  async takeBotRate(tokenId: string, limits: { perMinute: number; perDay: number }) {
    if (!(limits.perMinute >= 1) || !(limits.perDay >= limits.perMinute) || limits.perDay > 100_000) throw new Error("Rate limits need a token, a per-minute and a per-day limit");
    const now = this.now().getTime();
    this.botRateEvents = this.botRateEvents.filter((e) => !(e.tokenId === tokenId && e.at.getTime() < now - 2 * 86_400_000));
    const mine = this.botRateEvents.filter((e) => e.tokenId === tokenId);
    if (mine.filter((e) => e.at.getTime() > now - 60_000).length >= limits.perMinute) return "minute" as const;
    if (mine.filter((e) => e.at.getTime() > now - 86_400_000).length >= limits.perDay) return "day" as const;
    this.botRateEvents.push({ tokenId, at: new Date(now) });
    return null;
  }

  /** Mirrors kudos_bot_log_call(). */
  async logBotCall(input: BotCallInput) {
    const now = this.now();
    // The log keeps 90 days.
    this.botCalls = this.botCalls.filter((c) => c.createdAt.getTime() >= now.getTime() - 90 * 86_400_000);
    if (input.outcome === "unauthorized" || input.outcome === "rate_limited") {
      const recent = this.botCalls.filter(
        (c) => c.tokenId === input.tokenId && (c.outcome === "unauthorized" || c.outcome === "rate_limited") && c.createdAt.getTime() > now.getTime() - 60_000,
      ).length;
      if (recent >= MAX_REFUSALS_LOGGED_PER_MINUTE) return false;
    }
    this.botCalls.push({
      id: String(++this.botCallSeq),
      tokenId: input.tokenId,
      tool: (input.tool.trim() || "unknown").slice(0, 80),
      outcome: input.outcome,
      summary: input.summary.slice(0, 200),
      durationMs: Math.min(600_000, Math.max(0, Math.round(input.durationMs || 0))),
      createdAt: now,
    });
    return true;
  }

  async listBotCalls(query: { limit?: number } = {}) {
    const sorted = [...this.botCalls].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || Number(b.id) - Number(a.id));
    return (query.limit ? sorted.slice(0, query.limit) : sorted).map(clone);
  }

  private publicDraft(d: CoachDraft & { idempotencyKey: string | null }): CoachDraft {
    const { idempotencyKey: _key, ...rest } = clone(d);
    return rest;
  }

  private checkAudience(personIds: readonly string[], groupIds: readonly string[]) {
    if (personIds.length > 50 || groupIds.length > 20) throw new Error('new row for relation "kudos_coach_drafts" violates check constraint');
    if (personIds.some((id) => !isCountedPerson(this.people.find((p) => p.id === id)))) throw new PointsRuleError("Someone in the audience isn't an active teammate");
    if (groupIds.some((id) => !this.groups.some((g) => g.id === id))) throw new PointsRuleError("A group in the audience doesn't exist");
  }

  private checkDraftRow(d: Pick<CoachDraft, "kind" | "title" | "body" | "gifUrl" | "suggestedPoints" | "awardId" | "rationale">) {
    const bad =
      !["announcement", "giveaway", "incentive", "spot_award"].includes(d.kind) ||
      (d.title !== null && (charLength(d.title.trim()) < 1 || charLength(d.title) > 120)) ||
      charLength(d.body.trim()) < 1 ||
      charLength(d.body) > 2000 ||
      (d.gifUrl !== null && (charLength(d.gifUrl) > MAX_GIF_URL || !GIF_URL_PATTERN.test(d.gifUrl))) ||
      (d.kind !== "announcement" && d.gifUrl !== null) ||
      (d.suggestedPoints !== null && (!Number.isInteger(d.suggestedPoints) || d.suggestedPoints < 1 || d.suggestedPoints > 100_000)) ||
      (d.kind === "announcement" && d.suggestedPoints !== null) ||
      (d.kind !== "spot_award" && d.awardId !== null) ||
      (d.rationale !== null && charLength(d.rationale) > 1000);
    if (bad) throw new Error('new row for relation "kudos_coach_drafts" violates check constraint');
  }

  /** Mirrors kudos_coach_create_draft(). */
  async createCoachDraft(tokenId: string, input: CoachDraftInput) {
    const token = this.botTokens.find((t) => t.id === tokenId);
    if (!token || token.revokedAt || !token.scopes.includes("draft")) throw new Error("This bot can't draft");
    if (input.idempotencyKey) {
      const existing = this.coachDrafts.find((d) => d.tokenId === tokenId && d.idempotencyKey === input.idempotencyKey);
      if (existing) return { created: false, id: existing.id, status: existing.status };
    }
    // Scheduled drafts were approved for later: they don't count as waiting.
    if (this.coachDrafts.filter((d) => d.tokenId === tokenId && d.status === "pending" && d.scheduledFor === null).length >= MAX_PENDING_DRAFTS_PER_BOT) {
      throw new PointsRuleError(`This bot already has ${MAX_PENDING_DRAFTS_PER_BOT} drafts waiting for an admin`);
    }
    this.checkAudience(input.audiencePersonIds, input.audienceGroupIds);
    if (input.awardId !== null) {
      const award = this.awards.find((a) => a.id === input.awardId);
      if (!award || !award.active || award.archivedAt) throw new PointsRuleError("That spot award isn't active");
    }
    if (input.idempotencyKey !== null && !/^[A-Za-z0-9_.:-]{8,100}$/.test(input.idempotencyKey)) throw new Error('new row for relation "kudos_coach_drafts" violates check constraint');
    const now = this.now();
    const sendAt = input.proposedSendAt ?? null;
    if (sendAt && (sendAt.getTime() < now.getTime() - 5 * 60_000 || sendAt.getTime() > now.getTime() + 367 * 86_400_000)) {
      throw new PointsRuleError("proposed_send_at must be from now to a year ahead");
    }
    if (sendAt && input.kind !== "announcement") throw new Error('new row for relation "kudos_coach_drafts" violates check constraint "kudos_coach_drafts_send_at_check"');
    const draft: CoachDraft & { idempotencyKey: string | null } = {
      id: randomUUID(),
      tokenId,
      kind: input.kind,
      title: input.title || null,
      body: input.body,
      gifUrl: input.gifUrl || null,
      audiencePersonIds: [...new Set(input.audiencePersonIds)],
      audienceGroupIds: [...new Set(input.audienceGroupIds)],
      suggestedPoints: input.suggestedPoints,
      awardId: input.awardId,
      proposedDate: input.proposedDate,
      proposedSendAt: sendAt ? new Date(sendAt) : null,
      rationale: input.rationale || null,
      status: "pending",
      edited: false,
      editedBy: null,
      decidedBy: null,
      decidedAt: null,
      declineReason: null,
      resultChannel: null,
      resultTs: null,
      postingClaimedAt: null,
      postingClaimedBy: null,
      postingAttempt: null,
      lastError: null,
      postUncertain: false,
      scheduledFor: null,
      scheduledBy: null,
      scheduledAt: null,
      createdAt: now,
      updatedAt: now,
      idempotencyKey: input.idempotencyKey,
    };
    this.checkDraftRow(draft);
    this.coachDrafts.push(draft);
    return { created: true, id: draft.id, status: "pending" as const };
  }

  async coachDraftByKey(tokenId: string, key: string) {
    const d = this.coachDrafts.find((x) => x.tokenId === tokenId && x.idempotencyKey === key);
    return d ? { id: d.id, status: d.status } : null;
  }

  async listCoachDrafts(query: { statuses?: CoachDraftStatus[]; tokenId?: string; limit?: number } = {}) {
    const rows = this.coachDrafts
      .filter((d) => (!query.statuses || query.statuses.includes(d.status)) && (!query.tokenId || d.tokenId === query.tokenId))
      .sort((a, b) => {
        if ((a.status === "pending") !== (b.status === "pending")) return a.status === "pending" ? -1 : 1;
        const at = (d: CoachDraft) => (d.status === "pending" ? d.createdAt : (d.decidedAt ?? d.createdAt)).getTime();
        return at(b) - at(a) || b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id);
      });
    return (query.limit ? rows.slice(0, query.limit) : rows).map((d) => this.publicDraft(d));
  }

  async getCoachDraft(id: string) {
    const d = this.coachDrafts.find((x) => x.id === id);
    return d ? this.publicDraft(d) : null;
  }

  async pendingCoachDraftCount() {
    return this.coachDrafts.filter((d) => d.status === "pending" && d.scheduledFor === null).length;
  }

  /** Mirrors the kudos_coach_drafts_schedule_end trigger: a claim, a hold or a decision ends the schedule. */
  private endSchedule(d: CoachDraft) {
    if (d.scheduledFor !== null && (d.status !== "pending" || d.postingClaimedAt !== null || d.postUncertain)) {
      Object.assign(d, { scheduledFor: null, scheduledBy: null, scheduledAt: null });
    }
  }

  private claimLive(d: CoachDraft) {
    return d.postingClaimedAt !== null && d.postingClaimedAt.getTime() > this.now().getTime() - POST_CLAIM_MINUTES * 60_000;
  }

  /** A posting claim left past its lease (the server stopped mid-post): the post may be out, so it's held. */
  private holdAbandonedClaim(d: CoachDraft) {
    Object.assign(d, { postUncertain: true, postingClaimedAt: null, postingClaimedBy: null, postingAttempt: null, lastError: "An earlier post was interrupted. It may be in the kudos channel.", updatedAt: this.now() });
    this.endSchedule(d);
  }

  /** Mirrors kudos_coach_edit_draft(). */
  async editCoachDraft(id: string, patch: CoachDraftPatch, actor: string) {
    if (!actor.trim()) throw new Error("Who is editing?");
    const d = this.coachDrafts.find((x) => x.id === id);
    if (!d) throw new PointsRuleError("That draft doesn't exist");
    if (d.status !== "pending" || d.postUncertain || this.claimLive(d)) return false;
    if (d.postingClaimedAt) {
      this.holdAbandonedClaim(d);
      return false;
    }
    this.checkAudience(patch.audiencePersonIds, patch.audienceGroupIds);
    const next = {
      ...d,
      title: patch.title || null,
      body: patch.body,
      gifUrl: d.kind === "announcement" ? patch.gifUrl || null : null,
      audiencePersonIds: [...new Set(patch.audiencePersonIds)],
      audienceGroupIds: [...new Set(patch.audienceGroupIds)],
      suggestedPoints: d.kind === "announcement" ? null : patch.suggestedPoints,
    };
    this.checkDraftRow(next);
    Object.assign(d, next, { edited: true, editedBy: actor.trim().toLowerCase(), updatedAt: this.now() });
    return true;
  }

  /** Mirrors kudos_coach_decide_draft(). */
  async decideCoachDraft(input: { id: string; decision: "approve" | "decline"; actor: string; reason: string | null }) {
    if (!input.actor.trim()) throw new Error("Who is deciding?");
    const d = this.coachDrafts.find((x) => x.id === input.id);
    if (!d) throw new PointsRuleError("That draft doesn't exist");
    if (d.status !== "pending") return { acted: false, status: d.status, decidedBy: d.decidedBy };
    if (this.claimLive(d)) throw new PointsRuleError("This announcement is being posted right now");
    if (input.decision === "approve" && d.kind === "announcement") throw new PointsRuleError("An announcement is approved by posting it");
    const actor = input.actor.trim().toLowerCase();
    const reason = input.decision === "decline" ? [...(input.reason ?? "").trim()].slice(0, 500).join("") || null : null;
    Object.assign(d, {
      status: input.decision === "approve" ? "approved" : "declined",
      decidedBy: actor,
      decidedAt: this.now(),
      declineReason: reason,
      postingClaimedAt: null,
      postingClaimedBy: null,
      postingAttempt: null,
      updatedAt: this.now(),
    });
    this.endSchedule(d);
    return { acted: true, status: d.status, decidedBy: actor };
  }

  /** Mirrors kudos_coach_claim_post(). */
  async claimCoachPost(id: string, actor: string) {
    if (!actor.trim()) throw new Error("Who is posting?");
    const d = this.coachDrafts.find((x) => x.id === id);
    if (!d) throw new PointsRuleError("That draft doesn't exist");
    if (d.kind !== "announcement") throw new PointsRuleError("Only an announcement is posted");
    if (d.status !== "pending") return { claimed: false, reason: "decided" as const, status: d.status, decidedBy: d.decidedBy, attempt: null };
    if (this.claimLive(d)) return { claimed: false, reason: "busy" as const, status: d.status, decidedBy: d.postingClaimedBy, attempt: null };
    if (d.postingClaimedAt) {
      this.holdAbandonedClaim(d);
      return { claimed: false, reason: "uncertain" as const, status: d.status, decidedBy: null, attempt: null };
    }
    if (d.postUncertain) return { claimed: false, reason: "uncertain" as const, status: d.status, decidedBy: null, attempt: null };
    d.postingClaimedAt = this.now();
    d.postingClaimedBy = actor.trim().toLowerCase();
    d.postingAttempt = randomUUID();
    d.updatedAt = this.now();
    this.endSchedule(d);
    return { claimed: true, reason: null, status: "pending" as const, decidedBy: null, attempt: d.postingAttempt };
  }

  /** Mirrors kudos_coach_confirm_post(). */
  async confirmCoachPost(input: { id: string; attempt: string }) {
    const d = this.coachDrafts.find((x) => x.id === input.id);
    if (!d || d.status !== "pending" || !input.attempt || d.postingAttempt !== input.attempt || !this.claimLive(d)) return false;
    d.postingClaimedAt = this.now();
    d.updatedAt = this.now();
    return true;
  }

  /** Mirrors kudos_coach_finish_post(). */
  async finishCoachPost(input: { id: string; attempt: string; channel: string; ts: string }) {
    const d = this.coachDrafts.find((x) => x.id === input.id);
    if (!d || d.status !== "pending" || !input.attempt || d.postingAttempt !== input.attempt) return false;
    if (!/^[A-Z][A-Z0-9]{2,40}$/.test(input.channel) || !/^[0-9]{1,12}\.[0-9]{1,8}$/.test(input.ts)) throw new Error('new row for relation "kudos_coach_drafts" violates check constraint');
    Object.assign(d, {
      status: "approved",
      decidedBy: d.postingClaimedBy,
      decidedAt: this.now(),
      resultChannel: input.channel,
      resultTs: input.ts,
      postingClaimedAt: null,
      postingClaimedBy: null,
      postingAttempt: null,
      lastError: null,
      updatedAt: this.now(),
    });
    this.endSchedule(d);
    return true;
  }

  /** Mirrors kudos_coach_release_post(). */
  async releaseCoachPost(input: { id: string; attempt: string; error: string | null; uncertain: boolean }) {
    const d = this.coachDrafts.find((x) => x.id === input.id);
    if (!d || d.status !== "pending" || !input.attempt || d.postingAttempt !== input.attempt) return false;
    Object.assign(d, {
      postingClaimedAt: null,
      postingClaimedBy: null,
      postingAttempt: null,
      lastError: [...(input.error ?? "").trim()].slice(0, 300).join("") || null,
      postUncertain: input.uncertain === true,
      updatedAt: this.now(),
    });
    this.endSchedule(d);
    return true;
  }

  /** Mirrors kudos_coach_resolve_post(). */
  async resolveCoachPost(input: { id: string; actor: string; resolution: "posted" | "not_posted" }) {
    if (input.resolution !== "posted" && input.resolution !== "not_posted") throw new Error("Posted or not posted");
    if (!input.actor.trim()) throw new Error("Who is resolving?");
    const d = this.coachDrafts.find((x) => x.id === input.id);
    if (!d || d.status !== "pending" || !(d.postUncertain || (d.postingClaimedAt !== null && !this.claimLive(d)))) return false;
    const cleared = { postingClaimedAt: null, postingClaimedBy: null, postingAttempt: null, lastError: null, updatedAt: this.now() };
    if (input.resolution === "posted") Object.assign(d, { ...cleared, status: "approved", decidedBy: input.actor.trim().toLowerCase(), decidedAt: this.now(), postUncertain: true });
    else Object.assign(d, { ...cleared, postUncertain: false });
    this.endSchedule(d);
    return true;
  }

  /** The state checks kudos_coach_schedule_post() and _reschedule_post() share; a refusal, or null. */
  private scheduleRefusal(d: CoachDraft, mode: "schedule" | "reschedule"): CoachScheduleResult | null {
    const no = (reason: CoachScheduleResult["reason"], by: string | null, scheduledFor: Date | null = null): CoachScheduleResult => ({ scheduled: false, reason, status: d.status, by, scheduledFor });
    if (d.status !== "pending") return no("decided", d.decidedBy);
    if (this.claimLive(d)) return no("busy", d.postingClaimedBy);
    if (mode === "schedule" && d.postingClaimedAt) {
      this.holdAbandonedClaim(d);
      return no("uncertain", null);
    }
    if (d.postUncertain || d.postingClaimedAt) return no("uncertain", null);
    if (mode === "schedule" && d.scheduledFor) return no("scheduled", d.scheduledBy, new Date(d.scheduledFor));
    if (mode === "reschedule" && !d.scheduledFor) return no("not_scheduled", null);
    return null;
  }

  private setSchedule(input: { id: string; actor: string; at: Date }, mode: "schedule" | "reschedule"): CoachScheduleResult {
    if (!input.actor.trim()) throw new Error("Who is scheduling?");
    const d = this.coachDrafts.find((x) => x.id === input.id);
    if (!d) throw new PointsRuleError("That draft doesn't exist");
    if (d.kind !== "announcement") throw new PointsRuleError("Only an announcement can be scheduled");
    const refused = this.scheduleRefusal(d, mode);
    if (refused) return refused;
    const now = this.now();
    if (input.at.getTime() <= now.getTime()) throw new PointsRuleError("Pick a time in the future");
    if (input.at.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) throw new PointsRuleError("Pick a time within a year");
    const actor = input.actor.trim().toLowerCase();
    Object.assign(d, { scheduledFor: new Date(input.at), scheduledBy: actor, scheduledAt: now, updatedAt: now, ...(mode === "schedule" ? { lastError: null } : {}) });
    return { scheduled: true, reason: null, status: "pending", by: actor, scheduledFor: new Date(input.at) };
  }

  /** Mirrors kudos_coach_schedule_post(). */
  async scheduleCoachPost(input: { id: string; actor: string; at: Date }) {
    return this.setSchedule(input, "schedule");
  }

  /** Mirrors kudos_coach_reschedule_post(). */
  async rescheduleCoachPost(input: { id: string; actor: string; at: Date }) {
    return this.setSchedule(input, "reschedule");
  }

  /** Mirrors kudos_coach_unschedule_post(). */
  async unscheduleCoachPost(id: string) {
    const d = this.coachDrafts.find((x) => x.id === id);
    if (!d) throw new PointsRuleError("That draft doesn't exist");
    if (d.status !== "pending") return { unscheduled: false, reason: "decided" as const, status: d.status, by: d.decidedBy };
    if (this.claimLive(d)) return { unscheduled: false, reason: "busy" as const, status: d.status, by: d.postingClaimedBy };
    if (!d.scheduledFor) return { unscheduled: false, reason: "not_scheduled" as const, status: d.status, by: null };
    Object.assign(d, { scheduledFor: null, scheduledBy: null, scheduledAt: null, updatedAt: this.now() });
    return { unscheduled: true, reason: null, status: "pending" as const, by: null };
  }

  /** Mirrors kudos_coach_claim_scheduled(): due scheduled announcements, soonest first, each claimed by a new attempt. */
  async claimScheduledCoachPosts(limit: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error("Claim 1 to 20 scheduled posts at a time");
    const now = this.now();
    const due = this.coachDrafts
      .filter((d) => d.scheduledFor !== null && d.scheduledFor.getTime() <= now.getTime() && d.status === "pending" && d.kind === "announcement" && d.postingClaimedAt === null && !d.postUncertain)
      .sort((a, b) => a.scheduledFor!.getTime() - b.scheduledFor!.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit);
    const out: ScheduledCoachClaim[] = [];
    for (const d of due) {
      const claim: ScheduledCoachClaim = { id: d.id, attempt: randomUUID(), scheduledFor: new Date(d.scheduledFor!), scheduledBy: d.scheduledBy! };
      Object.assign(d, { postingClaimedAt: now, postingClaimedBy: d.scheduledBy, postingAttempt: claim.attempt, updatedAt: now });
      this.endSchedule(d);
      out.push(claim);
    }
    return out;
  }

  async listSpecialDates() {
    return [...this.specialDates].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)).map(clone);
  }

  /** Mirrors the table's checks (kudos_special_dates_date_check). */
  async saveSpecialDate(id: string | null, input: SpecialDateSave) {
    const note = input.note?.trim() || null;
    if (checkSpecialDate({ ...input, note })) throw new Error('new row for relation "kudos_special_dates" violates check constraint "kudos_special_dates_date_check"');
    const now = this.now();
    const fields = { name: input.name.trim(), month: input.month, day: input.day, year: input.recurringYearly ? null : input.year, recurringYearly: input.recurringYearly, note };
    if (id) {
      const row = this.specialDates.find((d) => d.id === id && d.builtinKey === null);
      if (!row) throw new PointsRuleError("That date doesn't exist anymore");
      Object.assign(row, fields, { updatedAt: now });
      return clone(row);
    }
    const row: SpecialDate = { id: randomUUID(), ...fields, builtinKey: null, hidden: false, createdBy: input.actor.trim().toLowerCase(), createdAt: now, updatedAt: now };
    this.specialDates.push(row);
    return clone(row);
  }

  async deleteSpecialDate(id: string) {
    this.specialDates = this.specialDates.filter((d) => !(d.id === id && d.builtinKey === null));
  }

  async setBuiltinDateHidden(input: { key: BuiltinDateKey; name: string; hidden: boolean; actor: string }) {
    const row = this.specialDates.find((d) => d.builtinKey === input.key);
    const now = this.now();
    if (row) {
      Object.assign(row, { hidden: input.hidden, updatedAt: now });
      return;
    }
    this.specialDates.push({ id: randomUUID(), name: input.name, month: null, day: null, year: null, recurringYearly: true, note: null, builtinKey: input.key, hidden: input.hidden, createdBy: input.actor.trim().toLowerCase(), createdAt: now, updatedAt: now });
  }
}

/** Mirrors the celebrations checks: a birthday never has a year (kudos_celebrations_birthday_no_year_check); an anniversary needs one. */
function celebrationRowCheck(c: CelebrationDate): void {
  if (c.kind === "birthday" && c.year !== null) throw new Error('new row for relation "celebrations" violates check constraint "kudos_celebrations_birthday_no_year_check"');
  if (c.kind === "work_anniversary" && c.year === null) throw new Error('new row for relation "celebrations" violates check constraint "celebrations_check"');
}

/** A QR recognition without its private form key. */
function publicRecognition(x: QrRecognition & { requestKey?: string }): QrRecognition {
  const { requestKey: _key, ...rest } = clone(x);
  return { ...rest, recipientIds: [...rest.recipientIds].sort() };
}

/** A direct gift without its private request key. */
function publicGift(g: DirectGift & { requestKey?: string }): DirectGift {
  const { requestKey: _key, ...rest } = clone(g);
  return rest;
}

/** An order's claim without who released it. */
function publicClaim({ releasedAt: _at, releasedBy: _by, ...claim }: OrderClaim & { releasedAt: Date | null; releasedBy: string | null }): OrderClaim {
  return clone(claim);
}

/** Mirrors kudos_clean_delivery(): the whole delivery details of a new order, or why not. */
function cleanDelivery(s: ShippingAddress | null): ConfirmedDelivery {
  if (!s) throw new PointsRuleError("A shipping address is required for physical items");
  const checked = checkDelivery(deliveryInput(s));
  if (!checked.ok) throw new PointsRuleError(firstDeliveryError(checked.errors)!.message.replace(/\.$/, ""));
  if (!s.validation) throw new PointsRuleError("Review the address before you confirm it");
  return { ...checked.delivery, validation: s.validation };
}

/** Mirrors the redemptions_vendor_guard trigger: no decline or hand-placed order while a vendor order is open. */
function vendorGuard(r: Redemption, to: Redemption["status"], providerRef?: string | null): string | null {
  const vendor = r.provider.charAt(0).toUpperCase() + r.provider.slice(1);
  if (r.status === "approved" && to === "declined" && (r.providerStatus === "pending" || r.providerStatus === "placed")) {
    return `A ${vendor} order is open for this redemption, so it can't be declined yet. Check its status first`;
  }
  if (r.status === "approved" && to === "ordered" && r.providerStatus === "pending") {
    return `A ${vendor} order is still pending for this redemption. Check its status instead of ordering it again`;
  }
  if (r.provider !== "manual" && r.providerRef && providerRef?.trim() && providerRef.trim() !== r.providerRef) {
    return `This redemption already has ${vendor} order ${r.providerRef}, so its reference can't be replaced`;
  }
  return null;
}
