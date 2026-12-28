import type { SupabaseClient } from "@supabase/supabase-js";
import { KUDOS_TYPE_IMAGE_BUCKET, PRIZE_IMAGE_BUCKET } from "@/lib/config";
import { defaultGifSettings } from "@/lib/gifs/settings";
import type {
  AllowancePeriod,
  CelebrationDate,
  CelebrationKind,
  FulfillmentProviderId,
  Kudos,
  KudosSource,
  LedgerEntry,
  LedgerKind,
  KudosRole,
  Person,
  PersonGiving,
  PointsConfig,
  Prize,
  PrizeCategory,
  PrizeImage,
  PrizeType,
  ProductType,
  ProviderOrderStatus,
  PrizeQuestion,
  Redemption,
  RedemptionAnswer,
  RedemptionApprovalMode,
  RedemptionStatus,
  Settings,
  AddressType,
  AddressValidation,
  ConfirmedDelivery,
  DirectGift,
  DirectGiftStatus,
  KudosType,
  KudosGif,
  CuratedGif,
  GifSettings,
  GifProviderName,
  GiftOrder,
  PriceCheck,
  PriceReview,
  PriceReviewStatus,
  OrderClaim,
  OrderDm,
  OrderDmStage,
  OrderKind,
  PrizeSourcing,
  PublicOrderStatus,
  SavedAddress,
  ShippingAddress,
  StockStatus,
  RewardSource,
  Survey,
  SurveyAnswers,
  SurveyCompletion,
  SurveyInvite,
  SurveyQuestion,
  SurveyQuestionResult,
  SurveyResults,
  SurveyRound,
  SurveyStatus,
  OnboardingDay,
  PulseCadence,
  SurveyAnonymity,
  Award,
  AwardGrant,
  AwardPeriod,
  Challenge,
  ChallengeClaim,
  ChallengeStatus,
  KudosGroup,
  QrCode,
  QrRecognition,
  QrRecognitionStatus,
  VisitorRecognition,
  AnalyticsSegment,
  CelebrationPrefs,
  CelebrationReward,
  CelebrationDay,
  CelebrationDue,
  ExportDataset,
  ExportLogEntry,
  MyCelebrations,
  NotificationPrefs,
  RequestReminderStage,
} from "@/lib/domain/types";
import type { QrCodeInput } from "@/lib/qr/codes";
import { SPAM_BLOCK_HOURS, type RateKind, type RateRule } from "@/lib/qr/limits";
import { BRANDING_BUCKET } from "@/lib/qr/logo";
import { QR_TOKEN } from "@/lib/qr/token";
import type { SurveyInput } from "@/lib/surveys/rules";
import type { AwardInput } from "@/lib/awards/rules";
import type { ChallengeInput } from "@/lib/challenges/rules";
import { EVIDENCE_BUCKET } from "@/lib/challenges/evidence";
import { openGiftCode, sealGiftCode } from "@/lib/points/gift-codes";
import { isAllowancePeriod, isGivingMode, isKudosRole } from "@/lib/points/giving";
import { DEFAULT_PREMIUM_MARKUP, DEFAULT_PRICE_REVIEW_THRESHOLD_PCT } from "@/lib/points/premium";
import { isProductType } from "@/lib/points/product-types";
import { isSameImageSet, PHOTO_ORDER_CHANGED_TEXT } from "@/lib/points/prize-photos";
import { denominationKey, stockToSave, syncChildren, variantKey } from "./prize-sync";
import { DEFAULT_HOLIDAY_SETS, normalizeHolidaySets } from "@/lib/dates/special";
import { DEFAULT_BLOCKED_GIFT_CARD_GROUPS } from "@/lib/points/blocked-groups";
import type { BotCall, BotCallOutcome, BotScope, BotToken, BuiltinDateKey, CoachDraft, CoachDraftStatus, SpecialDate } from "@/lib/domain/types";
import {
  type BotAuth,
  type BotCallInput,
  type CoachDraftInput,
  type CoachDraftPatch,
  type CoachScheduleResult,
  type NewBotTokenInput,
  type SpecialDateSave,
  GiftCardGroupBlockedError,
  PointsRuleError,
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
  type RedemptionActResult,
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
  type SurveyRoundQuery,
  type SurveySubmission,
  type SurveySubmitResult,
  type SurveysConfig,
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

interface PersonRow {
  id: string;
  slack_user_id: string | null;
  email: string | null;
  display_name: string;
  real_name: string | null;
  avatar_url: string | null;
  title: string | null;
  is_active: boolean;
  is_bot: boolean;
  is_guest?: boolean;
  slack_team_id?: string | null;
}

interface KudosRow {
  id: string;
  giver_id: string;
  value_id: string | null;
  message: string;
  source: KudosSource;
  context_permalink: string | null;
  slack_channel_id: string | null;
  slack_message_ts: string | null;
  created_at: string;
  kudos_recipients?: { person_id: string }[];
  /** Missing before the kudos types migration. */
  type_id?: string | null;
  card_token?: string | null;
  /** Missing before the kudos types and GIFs migration (20261216000100). */
  gif_provider?: GifProviderName | null;
  gif_id?: string | null;
  gif_url?: string | null;
  gif_preview_url?: string | null;
  gif_alt?: string | null;
}

interface KudosTypeRow {
  id: string;
  title: string;
  color: string;
  image_path: string | null;
  image_url: string | null;
  permission: KudosType["permission"];
  is_active: boolean;
  sort_order: number;
  builtin_key: string | null;
  created_by: string | null;
  emoji?: string;
  gif_keywords?: string;
  legacy_value_id?: string | null;
  /** Embedded (kudos_type_messages). */
  kudos_type_messages?: { id: string; body: string; sort_order: number; is_active: boolean }[];
}

/** A type with its messages (only active ones, in order). */
const KUDOS_TYPE_SELECT = "*, kudos_type_messages(id, body, sort_order, is_active)";

interface CuratedGifRow {
  id: string;
  type_id?: string | null;
  image_path: string | null;
  image_url: string | null;
  alt: string;
  is_active: boolean;
  sort_order: number;
}

function toCuratedGif(r: CuratedGifRow): CuratedGif {
  return { id: r.id, typeId: r.type_id ?? null, imagePath: r.image_path, imageUrl: r.image_url, alt: r.alt ?? "", isActive: r.is_active, sortOrder: r.sort_order };
}

interface GifSettingsRow {
  gifs_enabled: boolean;
  match_message: boolean;
  announce_recap: boolean;
  announce_reminder: boolean;
  announce_reminder_dm: boolean;
  announce_celebrations: boolean;
  announce_challenges: boolean;
  announce_surveys: boolean;
  last_announcement_gif_id: string | null;
}

function toGifSettings(r: GifSettingsRow): GifSettings {
  return {
    gifsEnabled: r.gifs_enabled,
    matchMessage: r.match_message,
    announce: {
      recap: r.announce_recap,
      reminder: r.announce_reminder,
      reminder_dm: r.announce_reminder_dm,
      celebrations: r.announce_celebrations,
      challenges: r.announce_challenges,
      surveys: r.announce_surveys,
    },
    lastAnnouncementGifId: r.last_announcement_gif_id,
  };
}

function toKudosGif(r: KudosRow): KudosGif | null {
  if (!r.gif_url || !r.gif_provider) return null;
  return { provider: r.gif_provider, id: r.gif_id ?? null, url: r.gif_url, previewUrl: r.gif_preview_url ?? null, alt: r.gif_alt ?? null };
}

function toKudosType(r: KudosTypeRow): KudosType {
  return {
    id: r.id,
    title: r.title,
    color: r.color,
    imagePath: r.image_path,
    imageUrl: r.image_url,
    permission: r.permission,
    isActive: r.is_active,
    sortOrder: r.sort_order,
    builtinKey: r.builtin_key,
    createdBy: r.created_by,
    emoji: r.emoji ?? "",
    gifKeywords: r.gif_keywords ?? "",
    legacyValueId: r.legacy_value_id ?? null,
    messages: (r.kudos_type_messages ?? [])
      .filter((m) => m.is_active)
      .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
      .map((m) => ({ id: m.id, body: m.body, sortOrder: m.sort_order })),
  };
}

interface CelebrationRow {
  person_id: string;
  kind: CelebrationKind;
  month: number;
  day: number;
  year: number | null;
}

interface SettingsRow {
  kudos_channel_id: string | null;
  celebrations_channel_id: string | null;
  weekly_recap_enabled: boolean;
  celebrations_enabled: boolean;
  last_recap_week_start: string | null;
  last_celebrations_date: string | null;
  points_enabled: boolean;
  /** Missing before the roles migration: "everyone". */
  giving_mode?: string | null;
  giving_enabled_default: boolean;
  monthly_allowance: number;
  allowance_period: AllowancePeriod;
  allowance_reset_at: string | null;
  point_options: number[];
  leaderboard_enabled: boolean;
  /** numeric comes back from PostgREST as a number or a string. */
  dollars_per_point: number | string;
  fulfillment_channel_id: string | null;
  /** Missing before the approval modes migration: manual. */
  redemption_approval_mode?: string | null;
  /** numeric (or missing before the low balance migration). */
  low_balance_threshold?: number | string | null;
  low_balance_alerted_at?: string | null;
  /** numeric (or missing before the premium gifts migration: 1.07 and 10). */
  premium_markup?: number | string | null;
  price_review_threshold_pct?: number | null;
  /** Missing before the surveys migration: on, 3, the kudos channel, never run. */
  surveys_enabled?: boolean | null;
  survey_min_responses?: number | null;
  surveys_channel_id?: string | null;
  last_surveys_date?: string | null;
  last_challenges_date?: string | null;
  /** Missing before the QR recognition migration: the default brand, never run. */
  brand_name?: string | null;
  brand_logo_path?: string | null;
  brand_primary?: string | null;
  brand_accent?: string | null;
  last_qr_date?: string | null;
  /** Missing before the celebrations and export migration: the defaults below. */
  celebration_dm_enabled?: boolean | null;
  celebration_upcoming_days?: number | null;
  birthday_points?: number | null;
  anniversary_points?: number | null;
  kudos_reminder_enabled?: boolean | null;
  kudos_reminder_weekday?: number | null;
  kudos_reminder_channel_id?: string | null;
  kudos_reminder_dm_enabled?: boolean | null;
  kudos_reminder_include_upcoming?: boolean | null;
  last_kudos_reminder_week_start?: string | null;
  last_kudos_reminder_dm_week_start?: string | null;
  holiday_sets?: string[] | null;
  blocked_gift_card_groups?: string[] | null;
  last_requests_digest_week_start?: string | null;
}

interface CelebrationPrefsRow {
  person_id: string;
  birthday_post: boolean;
  anniversary_post: boolean;
}

interface CelebrationRewardRow {
  id: string;
  person_id: string;
  kind: CelebrationKind;
  year: number;
  points: number;
  ledger_id: string;
  created_at: string;
}

interface SegmentRow {
  id: string;
  name: string;
  group_ids: string[];
  include_inactive: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface ExportLogRow {
  id: string;
  admin_id: string | null;
  admin_email: string;
  datasets: string[];
  format: "csv" | "xlsx";
  filters: Record<string, unknown> | null;
  row_count: number;
  created_at: string;
}

interface PersonGivingRow {
  person_id: string;
  can_give: boolean | null;
  allowance: number | null;
  reset_period: AllowancePeriod | null;
  manual_reset_at: string | null;
  /** Missing before the roles migration (select * still works): then the old flag decides. */
  role?: string | null;
  /** Before the roles migration only (it becomes role = 'super_admin'). */
  is_super_admin?: boolean | null;
}

/** What points_config() returns (members may call it; settings itself is admins only). */
interface PointsConfigRow {
  points_enabled: boolean;
  monthly_allowance: number;
  point_options: number[];
  leaderboard_enabled: boolean;
  giving_enabled_default: boolean;
  allowance_period: AllowancePeriod;
  allowance_reset_at: string | null;
  giving_mode: string;
  /** numeric; missing before the custom amounts migration. */
  dollars_per_point: number | string | null;
}

interface LedgerRow {
  id: string;
  kind: LedgerKind;
  person_id: string;
  amount: number;
  giver_id: string | null;
  kudos_id: string | null;
  redemption_id: string | null;
  reason: string | null;
  created_by: string | null;
  created_at: string;
  /** Missing before the surveys migration. */
  source?: RewardSource | null;
  source_id?: string | null;
}

interface SurveyQuestionRow {
  id: string;
  survey_id: string;
  position: number;
  type: SurveyQuestion["type"];
  prompt: string;
  options: unknown;
  required: boolean;
  category: string | null;
}

interface SurveyRow {
  id: string;
  kind: Survey["kind"];
  title: string;
  intro: string;
  anonymity: SurveyAnonymity;
  audience: Survey["audience"];
  reward_points: number;
  cadence: PulseCadence | null;
  cadence_day: number | null;
  onboarding_day: number | null;
  opens_at: string | null;
  close_after_days: number;
  announce: boolean;
  status: SurveyStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  launched_at: string | null;
  archived_at: string | null;
  kudos_survey_questions?: SurveyQuestionRow[];
  kudos_survey_audience?: { person_id: string }[];
}

interface SurveyRoundRow {
  id: string;
  survey_id: string;
  round_key: string;
  person_id: string | null;
  opens_at: string;
  closes_at: string;
  reminded_at: string | null;
  closed_at: string | null;
  created_at: string;
}

interface SurveyInviteRow {
  round_id: string;
  person_id: string;
  dm_channel: string | null;
  dm_ts: string | null;
  invited_at: string;
}

interface SurveyCompletionRow {
  round_id: string;
  person_id: string;
  completed_at: string;
}

const SURVEY_SELECT = "*, kudos_survey_questions(*), kudos_survey_audience(person_id)";

function toSurveyQuestion(r: SurveyQuestionRow): SurveyQuestion {
  return {
    id: r.id,
    surveyId: r.survey_id,
    position: r.position,
    type: r.type,
    prompt: r.prompt,
    options: Array.isArray(r.options) ? r.options.filter((o): o is string => typeof o === "string") : [],
    required: r.required,
    category: r.category,
  };
}

function toSurvey(r: SurveyRow): Survey {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    intro: r.intro,
    anonymity: r.anonymity,
    audience: r.audience,
    audienceIds: (r.kudos_survey_audience ?? []).map((a) => a.person_id).sort(),
    rewardPoints: r.reward_points,
    cadence: r.cadence,
    cadenceDay: r.cadence_day,
    onboardingDay: r.onboarding_day as OnboardingDay | null,
    opensAt: date(r.opens_at),
    closeAfterDays: r.close_after_days,
    announce: r.announce,
    status: r.status,
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
    launchedAt: date(r.launched_at),
    archivedAt: date(r.archived_at),
    questions: (r.kudos_survey_questions ?? []).map(toSurveyQuestion).sort((a, b) => a.position - b.position),
  };
}

function toSurveyRound(r: SurveyRoundRow): SurveyRound {
  return {
    id: r.id,
    surveyId: r.survey_id,
    roundKey: r.round_key,
    personId: r.person_id,
    opensAt: new Date(r.opens_at),
    closesAt: new Date(r.closes_at),
    remindedAt: date(r.reminded_at),
    closedAt: date(r.closed_at),
    createdAt: new Date(r.created_at),
  };
}

function surveyArgs(input: SurveyInput) {
  return {
    kind: input.kind,
    title: input.title,
    intro: input.intro,
    anonymity: input.anonymity,
    audience: input.audience,
    ...(input.audienceIds !== undefined ? { audienceIds: input.audienceIds } : {}),
    ...(input.rewardPoints !== undefined ? { rewardPoints: input.rewardPoints } : {}),
    cadence: input.cadence,
    cadenceDay: input.cadenceDay,
    onboardingDay: input.onboardingDay,
    opensAt: input.opensAt?.toISOString() ?? null,
    closeAfterDays: input.closeAfterDays,
    announce: input.announce,
    ...(input.questions !== undefined ? { questions: input.questions } : {}),
    ...(input.actor ? { actor: input.actor } : {}),
  };
}

/** kudos_survey_results()'s JSON (dates as strings) as SurveyResults. */
function toSurveyResults(raw: Record<string, unknown>): SurveyResults {
  const base = {
    anonymity: raw.anonymity as SurveyAnonymity,
    responses: Number(raw.responses ?? 0),
    minResponses: Number(raw.minResponses ?? 3),
    closed: raw.closed === true,
  };
  if (raw.locked !== false) return { locked: true, reason: raw.reason === "few" ? "few" : "open", ...base };
  const questions = ((raw.questions as Record<string, unknown>[] | undefined) ?? []).map((q): SurveyQuestionResult => ({
    id: String(q.id),
    position: Number(q.position),
    type: q.type as SurveyQuestionResult["type"],
    prompt: String(q.prompt),
    category: typeof q.category === "string" ? q.category : null,
    options: Array.isArray(q.options) ? (q.options as string[]) : [],
    answered: Number(q.answered ?? 0),
    ...(Array.isArray(q.distribution) ? { distribution: (q.distribution as unknown[]).map(Number) } : {}),
    ...(Array.isArray(q.counts) ? { counts: (q.counts as unknown[]).map(Number) } : {}),
    ...(Array.isArray(q.texts) ? { texts: (q.texts as unknown[]).map(String) } : {}),
  }));
  const result: SurveyResults = { locked: false, ...base, questions };
  if (Array.isArray(raw.people)) {
    result.people = (raw.people as Record<string, unknown>[]).map((p) => ({
      personId: String(p.personId),
      submittedAt: new Date(String(p.submittedAt)),
      answers: (p.answers ?? {}) as SurveyAnswers,
    }));
  }
  return result;
}

interface DenominationRow {
  id: string;
  prize_id: string;
  value_cents: number;
  point_cost: number;
  is_active: boolean;
  sort_order: number;
  tremendous_product_id: string | null;
}

interface VariantRow {
  id: string;
  prize_id: string;
  size: string;
  color: string;
  stock: number;
  is_active: boolean;
  sort_order: number;
}

interface ImageRow {
  id: string;
  prize_id: string;
  storage_path: string | null;
  url: string | null;
  alt: string;
  sort_order: number;
}

interface PrizeRow {
  id: string;
  type: PrizeType;
  category: PrizeCategory;
  name: string;
  description: string;
  brand: string | null;
  point_cost: number | null;
  stock: number | null;
  is_published: boolean;
  is_archived: boolean;
  is_example: boolean;
  sort_order: number;
  created_at: string;
  /** Missing before the custom amounts migration. */
  amount_mode?: string | null;
  amount_min_cents?: number | null;
  amount_max_cents?: number | null;
  tremendous_product_id?: string | null;
  questions?: unknown;
  /** Missing before the premium gifts migration. */
  sale_point_cost?: number | null;
  sale_ends_at?: string | null;
  stock_hidden?: boolean | null;
  /** Missing before the gift card catalog migration. */
  gift_card_group?: string | null;
  /** Missing before the Rewards store migration (20261215000100). */
  is_featured?: boolean | null;
  /** Missing before the product types migration (20261229000100). */
  product_type?: string | null;
  prize_denominations?: DenominationRow[];
  prize_variants?: VariantRow[];
  prize_images?: ImageRow[];
}

interface RedemptionRow {
  id: string;
  person_id: string;
  prize_id: string;
  denomination_id: string | null;
  variant_id: string | null;
  prize_name: string;
  option_label: string | null;
  points: number;
  stock_reserved: boolean;
  status: RedemptionStatus;
  ship_name: string | null;
  ship_line1: string | null;
  ship_line2: string | null;
  ship_city: string | null;
  ship_region: string | null;
  ship_postal_code: string | null;
  ship_country: string | null;
  ship_phone: string | null;
  /** Missing before 20261228000100. */
  ship_no_unit?: boolean | null;
  ship_address_type?: AddressType | null;
  ship_business_hours?: string | null;
  ship_leave_at?: string | null;
  ship_gate_code?: string | null;
  ship_validation?: AddressValidation | null;
  tracking_url: string | null;
  admin_note: string | null;
  provider: FulfillmentProviderId;
  provider_ref: string | null;
  provider_status: ProviderOrderStatus | null;
  provider_message: string | null;
  provider_updated_at: string | null;
  requested_at: string;
  approved_at: string | null;
  ordered_at: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  declined_at: string | null;
  request_key?: string | null;
  tremendous_product_id?: string | null;
  value_cents?: number | null;
  /** Missing before the Slack approvals migrations. */
  cancelled_at?: string | null;
  decided_by?: string | null;
  decided_by_person_id?: string | null;
  currency?: string | null;
  answers?: unknown;
  /** Missing before the premium gifts migration. */
  tracking_number?: string | null;
  tracking_carrier?: string | null;
}

interface SourcingRow {
  prize_id: string;
  seed_key: string | null;
  buy_url: string | null;
  supplier: string | null;
  buy_note: string | null;
  tier: string | null;
  regular_cost_cents: number | null;
  current_cost_cents: number | null;
  price_source: string | null;
  stock_status: StockStatus;
  on_sale: boolean;
  last_checked_at: string | null;
  compare_coins: number | null;
  notes: string | null;
  points_override_reason: string | null;
  updated_by: string | null;
  updated_at: string | null;
  // Since 20261221000100 (missing before it).
  bot_checked_at?: string | null;
  bot_result?: "ok" | "manual" | null;
  bot_note?: string | null;
  shipping_cents?: number | null;
  backup_buy_url?: string | null;
  backup_supplier?: string | null;
  shipping_was_cents?: number | null;
  shipping_changed_at?: string | null;
}

interface PriceCheckRow {
  id: string;
  prize_id: string;
  checked_at: string;
  observed_cents: number | null;
  regular_cents: number | null;
  stock_status: StockStatus;
  on_sale: boolean;
  source: string | null;
  checked_by: "admin" | "bot";
  actor: string | null;
  note: string | null;
}

interface PriceReviewRow {
  id: string;
  prize_id: string;
  price_check_id: string | null;
  old_cost_cents: number | null;
  new_cost_cents: number;
  old_points: number | null;
  new_points: number;
  status: PriceReviewStatus;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

interface GiftOrderRow {
  id: string;
  redemption_id: string | null;
  /** Missing before the direct gifts migration. */
  direct_gift_id?: string | null;
  order_number: string;
  actual_paid_cents: number;
  /** Missing before 20261228000100. */
  retailer?: string | null;
  points_value_cents?: number | null;
  over_price_ack_by?: string | null;
  ordered_by: string;
  ordered_at: string;
}

interface DirectGiftRow {
  id: string;
  person_id: string;
  prize_id: string;
  prize_name: string;
  status: DirectGiftStatus;
  sent_by: string;
  sent_by_person_id: string | null;
  note: string | null;
  ship_name: string | null;
  ship_line1: string | null;
  ship_line2: string | null;
  ship_city: string | null;
  ship_region: string | null;
  ship_postal_code: string | null;
  ship_country: string | null;
  ship_phone: string | null;
  /** Missing before 20261228000100. */
  ship_no_unit?: boolean | null;
  ship_address_type?: AddressType | null;
  ship_business_hours?: string | null;
  ship_leave_at?: string | null;
  ship_gate_code?: string | null;
  ship_validation?: AddressValidation | null;
  tracking_url: string | null;
  tracking_number: string | null;
  tracking_carrier: string | null;
  created_at: string;
  address_confirmed_at: string | null;
  ordered_at: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
}

function toDirectGift(r: DirectGiftRow): DirectGift {
  return {
    id: r.id,
    personId: r.person_id,
    prizeId: r.prize_id,
    prizeName: r.prize_name,
    status: r.status,
    sentBy: r.sent_by,
    sentByPersonId: r.sent_by_person_id,
    note: r.note,
    shipping: toShipping(r),
    trackingUrl: r.tracking_url,
    trackingNumber: r.tracking_number,
    trackingCarrier: r.tracking_carrier,
    createdAt: new Date(r.created_at),
    addressConfirmedAt: r.address_confirmed_at ? new Date(r.address_confirmed_at) : null,
    orderedAt: r.ordered_at ? new Date(r.ordered_at) : null,
    shippedAt: r.shipped_at ? new Date(r.shipped_at) : null,
    deliveredAt: r.delivered_at ? new Date(r.delivered_at) : null,
    cancelledAt: r.cancelled_at ? new Date(r.cancelled_at) : null,
  };
}

type ShipColumns = Pick<
  RedemptionRow,
  | "ship_name" | "ship_line1" | "ship_line2" | "ship_city" | "ship_region" | "ship_postal_code" | "ship_country" | "ship_phone"
  | "ship_no_unit" | "ship_address_type" | "ship_business_hours" | "ship_leave_at" | "ship_gate_code" | "ship_validation"
>;

function toShipping(r: ShipColumns): ShippingAddress | null {
  if (!r.ship_line1 || !r.ship_name || !r.ship_city || !r.ship_postal_code || !r.ship_country) return null;
  return {
    name: r.ship_name,
    line1: r.ship_line1,
    line2: r.ship_line2,
    city: r.ship_city,
    region: r.ship_region,
    postalCode: r.ship_postal_code,
    country: r.ship_country,
    phone: r.ship_phone ?? "",
    noUnit: r.ship_no_unit ?? null,
    addressType: r.ship_address_type ?? null,
    businessHours: r.ship_business_hours ?? null,
    leaveAt: r.ship_leave_at ?? null,
    gateCode: r.ship_gate_code ?? null,
    validation: r.ship_validation ?? null,
  };
}

/** What kudos_clean_delivery() reads. */
const deliveryArg = (s: ShippingAddress | null) =>
  s
    ? {
        name: s.name,
        phone: s.phone,
        line1: s.line1,
        line2: s.line2,
        no_unit: s.noUnit ?? false,
        city: s.city,
        region: s.region,
        postal_code: s.postalCode,
        country: s.country,
        address_type: s.addressType ?? null,
        business_hours: s.businessHours ?? null,
        leave_at: s.leaveAt ?? null,
        gate_code: s.gateCode ?? null,
        validation: s.validation ?? null,
      }
    : null;

interface SavedAddressRow extends ShipColumns {
  person_id: string;
  updated_at: string;
}

const toSavedAddress = (r: SavedAddressRow): SavedAddress => ({ personId: r.person_id, delivery: toShipping(r) as ConfirmedDelivery, updatedAt: new Date(r.updated_at) });

interface OrderTargetRow {
  redemption_id: string | null;
  direct_gift_id: string | null;
}

interface OrderClaimRow extends OrderTargetRow {
  id: string;
  claimed_by: string;
  claimed_by_person_id: string | null;
  claimed_at: string;
}

const toOrderClaim = (r: OrderClaimRow): OrderClaim => ({
  id: r.id,
  redemptionId: r.redemption_id,
  directGiftId: r.direct_gift_id,
  claimedBy: r.claimed_by,
  claimedByPersonId: r.claimed_by_person_id,
  claimedAt: new Date(r.claimed_at),
});

/** A function's order row as the kind it was asked about. */
const orderRow = (kind: OrderKind, row: unknown) => ({
  redemption: kind === "request" ? toRedemption(row as RedemptionRow) : null,
  gift: kind === "direct" ? toDirectGift(row as DirectGiftRow) : null,
});

function toSourcing(r: SourcingRow): PrizeSourcing {
  return {
    prizeId: r.prize_id,
    seedKey: r.seed_key,
    buyUrl: r.buy_url,
    supplier: r.supplier,
    backupBuyUrl: r.backup_buy_url ?? null,
    backupSupplier: r.backup_supplier ?? null,
    buyNote: r.buy_note,
    tier: r.tier,
    regularCostCents: r.regular_cost_cents,
    currentCostCents: r.current_cost_cents,
    priceSource: r.price_source,
    stockStatus: r.stock_status,
    onSale: r.on_sale,
    lastCheckedAt: r.last_checked_at ? new Date(r.last_checked_at) : null,
    compareCoins: r.compare_coins,
    notes: r.notes,
    pointsOverrideReason: r.points_override_reason,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at ? new Date(r.updated_at) : null,
    botCheckedAt: r.bot_checked_at ? new Date(r.bot_checked_at) : null,
    botResult: r.bot_result ?? null,
    botNote: r.bot_note ?? null,
    shippingCents: r.shipping_cents ?? null,
    shippingWasCents: r.shipping_was_cents ?? null,
    shippingChangedAt: r.shipping_changed_at ? new Date(r.shipping_changed_at) : null,
  };
}

function toPriceCheck(r: PriceCheckRow): PriceCheck {
  return {
    id: r.id,
    prizeId: r.prize_id,
    checkedAt: new Date(r.checked_at),
    observedCents: r.observed_cents,
    regularCents: r.regular_cents,
    stockStatus: r.stock_status,
    onSale: r.on_sale,
    source: r.source,
    checkedBy: r.checked_by,
    actor: r.actor,
    note: r.note,
  };
}

function toPriceReview(r: PriceReviewRow): PriceReview {
  return {
    id: r.id,
    prizeId: r.prize_id,
    priceCheckId: r.price_check_id,
    oldCostCents: r.old_cost_cents,
    newCostCents: r.new_cost_cents,
    oldPoints: r.old_points,
    newPoints: r.new_points,
    status: r.status,
    createdAt: new Date(r.created_at),
    decidedAt: r.decided_at ? new Date(r.decided_at) : null,
    decidedBy: r.decided_by,
  };
}

function toGiftOrder(r: GiftOrderRow): GiftOrder {
  return {
    id: r.id,
    redemptionId: r.redemption_id,
    directGiftId: r.direct_gift_id ?? null,
    orderNumber: r.order_number,
    actualPaidCents: r.actual_paid_cents,
    retailer: r.retailer ?? null,
    pointsValueCents: r.points_value_cents ?? null,
    overPriceAckBy: r.over_price_ack_by ?? null,
    orderedBy: r.ordered_by,
    orderedAt: new Date(r.ordered_at),
  };
}

const APPROVAL_MODES: readonly RedemptionApprovalMode[] = ["manual", "auto_notify", "auto_silent"];

/** Questions saved on a prize, keeping only well-formed ones. */
function toQuestions(value: unknown): PrizeQuestion[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((q) => {
    if (!q || typeof q !== "object" || typeof (q as { label?: unknown }).label !== "string") return [];
    const { label, choices, required } = q as { label: string; choices?: unknown; required?: unknown };
    return [{ label, choices: Array.isArray(choices) ? choices.filter((c): c is string => typeof c === "string") : [], required: required === true }];
  });
}

function toAnswers(value: unknown): RedemptionAnswer[] | null {
  if (!Array.isArray(value)) return null;
  const out = value.flatMap((a) =>
    a && typeof a === "object" && typeof (a as { label?: unknown }).label === "string" && typeof (a as { value?: unknown }).value === "string"
      ? [{ label: (a as RedemptionAnswer).label, value: (a as RedemptionAnswer).value }]
      : [],
  );
  return out.length > 0 ? out : null;
}

const PAGE_SIZE = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What a non-member sees: points off, nothing else. */
const NO_POINTS_CONFIG: PointsConfig = {
  pointsEnabled: false,
  monthlyAllowance: 0,
  pointOptions: [],
  leaderboardEnabled: false,
  givingEnabledDefault: false,
  allowancePeriod: "monthly",
  allowanceResetAt: null,
  givingMode: "everyone",
  dollarsPerPoint: 0,
};
const RUN_MARKER_COLUMNS = { lastRecapWeekStart: "last_recap_week_start", lastCelebrationsDate: "last_celebrations_date", lastSurveysDate: "last_surveys_date", lastChallengesDate: "last_challenges_date", lastQrDate: "last_qr_date", lastKudosReminderWeekStart: "last_kudos_reminder_week_start", lastRequestsDigestWeekStart: "last_requests_digest_week_start" } as const;
const PRIZE_SELECT = "*, prize_denominations(*), prize_variants(*), prize_images(*)";
/** Signed prize image URLs last an hour (pages are rendered per request). */
const SIGNED_URL_SECONDS = 3600;

const date = (v: string | null) => (v ? new Date(v) : null);
const bySort = <T extends { sort_order: number; id?: string }>(rows: T[] | undefined) =>
  // Ties (an older numbering) are broken by id, so every page shows the same order.
  [...(rows ?? [])].sort((a, b) => a.sort_order - b.sort_order || String(a.id ?? "").localeCompare(String(b.id ?? "")));

function toLedger(r: LedgerRow): LedgerEntry {
  return {
    id: r.id,
    kind: r.kind,
    personId: r.person_id,
    amount: r.amount,
    giverId: r.giver_id,
    kudosId: r.kudos_id,
    redemptionId: r.redemption_id,
    reason: r.reason,
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    ...(r.source ? { source: r.source, sourceId: r.source_id ?? null } : {}),
  };
}

function toPersonGiving(r: PersonGivingRow): PersonGiving {
  return {
    personId: r.person_id,
    canGive: r.can_give,
    allowance: r.allowance,
    resetPeriod: r.reset_period,
    manualResetAt: date(r.manual_reset_at),
    role: isKudosRole(r.role) ? r.role : r.is_super_admin === true ? "super_admin" : "member",
  };
}

function toDenomination(d: DenominationRow) {
  return {
    id: d.id,
    prizeId: d.prize_id,
    valueCents: d.value_cents,
    pointCost: d.point_cost,
    isActive: d.is_active,
    sortOrder: d.sort_order,
    tremendousProductId: d.tremendous_product_id ?? null,
  };
}

function toPrize(r: PrizeRow): Prize {
  return {
    id: r.id,
    type: r.type,
    category: r.category,
    name: r.name,
    description: r.description,
    brand: r.brand,
    pointCost: r.point_cost,
    stock: r.stock,
    isPublished: r.is_published,
    isArchived: r.is_archived,
    isExample: r.is_example,
    sortOrder: r.sort_order,
    denominations: bySort(r.prize_denominations).map(toDenomination),
    variants: bySort(r.prize_variants).map((v) => ({
      id: v.id,
      prizeId: v.prize_id,
      size: v.size,
      color: v.color,
      stock: v.stock,
      isActive: v.is_active,
      sortOrder: v.sort_order,
    })),
    images: bySort(r.prize_images).map((i) => ({
      id: i.id,
      prizeId: i.prize_id,
      storagePath: i.storage_path,
      url: i.url,
      alt: i.alt,
      sortOrder: i.sort_order,
    })),
    createdAt: new Date(r.created_at),
    amountMode: r.amount_mode === "any" ? "any" : "fixed",
    amountMinCents: r.amount_min_cents ?? null,
    amountMaxCents: r.amount_max_cents ?? null,
    tremendousProductId: r.tremendous_product_id ?? null,
    questions: toQuestions(r.questions),
    salePointCost: r.sale_point_cost ?? null,
    saleEndsAt: date(r.sale_ends_at ?? null),
    stockHidden: r.stock_hidden === true,
    giftCardGroup: r.gift_card_group ?? null,
    productType: isProductType(r.product_type) ? r.product_type : null,
    isFeatured: r.is_featured === true,
  };
}

function toRedemption(r: RedemptionRow): Redemption {
  return {
    id: r.id,
    personId: r.person_id,
    prizeId: r.prize_id,
    denominationId: r.denomination_id,
    variantId: r.variant_id,
    prizeName: r.prize_name,
    optionLabel: r.option_label,
    points: r.points,
    stockReserved: r.stock_reserved,
    status: r.status,
    shipping: toShipping(r),
    trackingUrl: r.tracking_url,
    adminNote: r.admin_note,
    provider: r.provider,
    providerRef: r.provider_ref,
    providerStatus: r.provider_status ?? null,
    providerMessage: r.provider_message ?? null,
    providerUpdatedAt: date(r.provider_updated_at ?? null),
    requestedAt: new Date(r.requested_at),
    approvedAt: date(r.approved_at),
    orderedAt: date(r.ordered_at),
    shippedAt: date(r.shipped_at),
    deliveredAt: date(r.delivered_at),
    declinedAt: date(r.declined_at),
    requestKey: r.request_key ?? null,
    tremendousProductId: r.tremendous_product_id ?? null,
    valueCents: r.value_cents ?? null,
    cancelledAt: date(r.cancelled_at ?? null),
    decidedBy: r.decided_by ?? null,
    decidedByPersonId: r.decided_by_person_id ?? null,
    currency: r.currency ?? null,
    answers: toAnswers(r.answers),
    trackingNumber: r.tracking_number ?? null,
    trackingCarrier: r.tracking_carrier ?? null,
  };
}

function prizeColumns(p: PrizeInput) {
  return {
    type: p.type,
    category: p.category,
    name: p.name.trim(),
    description: p.description.trim(),
    brand: p.brand?.trim() || null,
    point_cost: p.pointCost,
    stock: p.stock,
    is_published: p.isPublished,
    // Left out: a new prize goes to the end, an edit keeps its place (save_prize()).
    ...(typeof p.sortOrder === "number" ? { sort_order: p.sortOrder } : {}),
    // Left out = keep what's saved (save_prize() only sets the keys it's given).
    ...(p.amountMode !== undefined ? { amount_mode: p.amountMode } : {}),
    ...(p.amountMinCents !== undefined ? { amount_min_cents: p.amountMinCents } : {}),
    ...(p.amountMaxCents !== undefined ? { amount_max_cents: p.amountMaxCents } : {}),
    ...(p.tremendousProductId !== undefined ? { tremendous_product_id: p.tremendousProductId } : {}),
    ...(p.questions !== undefined ? { questions: p.questions } : {}),
    ...(p.productType !== undefined ? { product_type: p.productType } : {}),
  };
}

// ---------------------------------------------------------------------------
// Groups, spot awards and challenges
// ---------------------------------------------------------------------------

interface GroupRow {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  kudos_group_members?: { person_id: string }[] | null;
}

function toGroup(r: GroupRow): KudosGroup {
  return {
    id: r.id,
    name: r.name,
    memberIds: (r.kudos_group_members ?? []).map((m) => m.person_id).sort(),
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
}

interface AwardRow {
  id: string;
  name: string;
  emoji: string;
  description: string;
  points: number;
  budget_count: number | null;
  period: AwardPeriod;
  budget_reset_at: string | null;
  active: boolean;
  archived_at: string | null;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  kudos_award_givers?: { person_id: string }[] | null;
}

function toAward(r: AwardRow): Award {
  return {
    id: r.id,
    name: r.name,
    emoji: r.emoji ?? "",
    description: r.description ?? "",
    points: r.points,
    budgetCount: r.budget_count,
    period: r.period,
    budgetResetAt: date(r.budget_reset_at),
    active: r.active,
    archivedAt: date(r.archived_at),
    sortOrder: r.sort_order,
    giverIds: (r.kudos_award_givers ?? []).map((g) => g.person_id).sort(),
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
}

interface AwardGrantRow {
  id: string;
  award_id: string;
  recipient_id: string;
  giver_id: string;
  message: string;
  points: number;
  period_start: string | null;
  slack_channel_id: string | null;
  slack_message_ts: string | null;
  created_at: string;
}

/** A timestamp column that may hold Postgres's '-infinity' (read as "since the beginning"). */
const finiteDate = (v: string | null | undefined) => (v && !/infinity/i.test(v) ? new Date(v) : null);

function toAwardGrant(r: AwardGrantRow): AwardGrant {
  return {
    id: r.id,
    awardId: r.award_id,
    recipientId: r.recipient_id,
    giverId: r.giver_id,
    message: r.message,
    points: r.points,
    periodStart: finiteDate(r.period_start),
    slackChannelId: r.slack_channel_id,
    slackMessageTs: r.slack_message_ts,
    createdAt: new Date(r.created_at),
  };
}

interface ChallengeRow {
  id: string;
  title: string;
  description: string;
  points: number;
  evidence: Challenge["evidence"];
  evidence_prompt: string | null;
  audience: Challenge["audience"];
  starts_at: string | null;
  ends_at: string | null;
  max_claims_per_person: number;
  status: ChallengeStatus;
  announce: boolean;
  post_completions: boolean;
  slack_channel_id: string | null;
  slack_message_ts: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  live_at: string | null;
  ended_at: string | null;
  archived_at: string | null;
  kudos_challenge_groups?: { group_id: string }[] | null;
}

function toChallenge(r: ChallengeRow): Challenge {
  return {
    id: r.id,
    title: r.title,
    description: r.description ?? "",
    points: r.points,
    evidence: r.evidence,
    evidencePrompt: r.evidence_prompt,
    audience: r.audience,
    groupIds: (r.kudos_challenge_groups ?? []).map((g) => g.group_id).sort(),
    startsAt: date(r.starts_at),
    endsAt: date(r.ends_at),
    maxClaimsPerPerson: r.max_claims_per_person,
    status: r.status,
    announce: r.announce,
    postCompletions: r.post_completions,
    slackChannelId: r.slack_channel_id,
    slackMessageTs: r.slack_message_ts,
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
    liveAt: date(r.live_at),
    endedAt: date(r.ended_at),
    archivedAt: date(r.archived_at),
  };
}

interface ClaimRow {
  id: string;
  challenge_id: string;
  person_id: string;
  note: string;
  evidence_url: string | null;
  evidence_path: string | null;
  evidence_name: string | null;
  status: ChallengeClaim["status"];
  points: number;
  reviewed_by: string | null;
  reviewed_by_person_id: string | null;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** The claim columns anyone reads (never the form's key). */
const CLAIM_SELECT =
  "id, challenge_id, person_id, note, evidence_url, evidence_path, evidence_name, status, points, reviewed_by, reviewed_by_person_id, review_note, reviewed_at, created_at, updated_at";
const GRANT_SELECT = "id, award_id, recipient_id, giver_id, message, points, period_start, slack_channel_id, slack_message_ts, created_at";

function toClaim(r: ClaimRow): ChallengeClaim {
  return {
    id: r.id,
    challengeId: r.challenge_id,
    personId: r.person_id,
    note: r.note ?? "",
    evidenceUrl: r.evidence_url,
    evidencePath: r.evidence_path,
    evidenceName: r.evidence_name,
    status: r.status,
    points: r.points ?? 0,
    reviewedBy: r.reviewed_by,
    reviewedByPersonId: r.reviewed_by_person_id,
    reviewNote: r.review_note,
    reviewedAt: date(r.reviewed_at),
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
}

function awardArgs(input: AwardInput) {
  return {
    name: input.name,
    emoji: input.emoji,
    description: input.description,
    points: input.points,
    budgetCount: input.budgetCount,
    period: input.period,
    active: input.active,
    ...(input.giverIds !== undefined ? { giverIds: input.giverIds } : {}),
    ...(input.actor ? { actor: input.actor } : {}),
  };
}

function challengeArgs(input: ChallengeInput) {
  return {
    title: input.title,
    description: input.description,
    ...(input.points !== undefined ? { points: input.points } : {}),
    evidence: input.evidence,
    evidencePrompt: input.evidencePrompt,
    audience: input.audience,
    ...(input.groupIds !== undefined ? { groupIds: input.groupIds } : {}),
    startsAt: input.startsAt?.toISOString() ?? null,
    endsAt: input.endsAt?.toISOString() ?? null,
    maxClaimsPerPerson: input.maxClaimsPerPerson,
    announce: input.announce,
    postCompletions: input.postCompletions,
    ...(input.actor ? { actor: input.actor } : {}),
  };
}

interface QrCodeRow {
  id: string;
  label: string;
  token: string;
  mode: "internal" | "external";
  moderated: boolean;
  scope: "everyone" | "groups" | "people";
  headline: string | null;
  prompt: string | null;
  active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  rotated_at: string | null;
  kudos_qr_code_groups?: { group_id: string }[] | null;
  kudos_qr_code_people?: { person_id: string }[] | null;
}

const QR_CODE_SELECT = "*, kudos_qr_code_groups(group_id), kudos_qr_code_people(person_id)";

function toQrCode(r: QrCodeRow): QrCode {
  return {
    id: r.id,
    label: r.label,
    token: r.token,
    mode: r.mode,
    moderated: r.moderated,
    scope: r.scope,
    groupIds: (r.kudos_qr_code_groups ?? []).map((g) => g.group_id).sort(),
    personIds: (r.kudos_qr_code_people ?? []).map((p) => p.person_id).sort(),
    headline: r.headline,
    prompt: r.prompt,
    active: r.active,
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
    rotatedAt: date(r.rotated_at),
  };
}

interface QrRecognitionRow {
  id: string;
  qr_code_id: string;
  mode: "internal" | "external";
  giver_id: string | null;
  submitter_name: string;
  submitter_org: string | null;
  submitter_email: string | null;
  message: string;
  status: QrRecognitionStatus;
  moderated_by: string | null;
  moderated_by_person_id: string | null;
  moderated_at: string | null;
  note: string | null;
  kudos_id: string | null;
  slack_channel_id: string | null;
  slack_message_ts: string | null;
  client_hash: string;
  created_at: string;
  kudos_external_recipients?: { person_id: string }[] | null;
}

/** Every column but the form key (request_key stays in the database). */
const QR_RECOGNITION_COLUMNS =
  "id, qr_code_id, mode, giver_id, submitter_name, submitter_org, submitter_email, message, status, moderated_by, moderated_by_person_id, moderated_at, note, kudos_id, slack_channel_id, slack_message_ts, client_hash, created_at";
const QR_RECOGNITION_SELECT = `${QR_RECOGNITION_COLUMNS}, kudos_external_recipients(person_id)`;

function toQrRecognition(r: QrRecognitionRow, recipientIds?: string[]): QrRecognition {
  return {
    id: r.id,
    qrCodeId: r.qr_code_id,
    mode: r.mode,
    giverId: r.giver_id,
    submitterName: r.submitter_name,
    submitterOrg: r.submitter_org,
    submitterEmail: r.submitter_email,
    message: r.message,
    recipientIds: (recipientIds ?? (r.kudos_external_recipients ?? []).map((x) => x.person_id)).slice().sort(),
    status: r.status,
    moderatedBy: r.moderated_by,
    moderatedByPersonId: r.moderated_by_person_id,
    moderatedAt: date(r.moderated_at),
    note: r.note,
    kudosId: r.kudos_id,
    slackChannelId: r.slack_channel_id,
    slackMessageTs: r.slack_message_ts,
    clientHash: r.client_hash,
    createdAt: new Date(r.created_at),
  };
}

function qrCodeArgs(input: QrCodeInput) {
  return {
    label: input.label,
    mode: input.mode,
    moderated: input.moderated,
    scope: input.scope,
    headline: input.headline,
    prompt: input.prompt,
    active: input.active,
    groupIds: input.groupIds,
    personIds: input.personIds,
    ...(input.token ? { token: input.token } : {}),
    ...(input.actor ? { actor: input.actor } : {}),
  };
}

/** Points rules raise plain exceptions (SQLSTATE P0001) with a message meant for people. */
function rpcResult<T>(result: { data: unknown; error: { message: string; code?: string } | null }, what: string): T {
  if (result.error) {
    if (result.error.code === "P0001") throw new PointsRuleError(result.error.message);
    throw new Error(`${what}: ${result.error.message}`);
  }
  if (result.data === null || result.data === undefined) throw new Error(`${what}: no data`);
  return result.data as T;
}

function redemptionArgs(input: NewRedemption) {
  return {
    p_person_id: input.personId,
    p_prize_id: input.prizeId,
    p_denomination_id: input.denominationId,
    p_variant_id: input.variantId,
    p_shipping: deliveryArg(input.shipping),
    p_request_key: input.requestKey ?? null,
    p_amount: input.amount ?? null,
    p_answers: input.answers ?? null,
  };
}

function toPerson(r: PersonRow): Person {
  return {
    id: r.id,
    slackUserId: r.slack_user_id,
    email: r.email,
    displayName: r.display_name,
    realName: r.real_name,
    avatarUrl: r.avatar_url,
    title: r.title,
    isActive: r.is_active,
    isBot: r.is_bot,
    isGuest: r.is_guest ?? false,
    slackTeamId: r.slack_team_id ?? null,
  };
}

function personColumns(p: SlackPersonInput) {
  return {
    slack_user_id: p.slackUserId,
    email: p.email?.trim().toLowerCase() || null,
    display_name: p.displayName,
    real_name: p.realName,
    avatar_url: p.avatarUrl,
    title: p.title,
    is_active: p.isActive,
    is_bot: p.isBot,
    is_guest: p.isGuest ?? false,
    slack_team_id: p.slackTeamId ?? null,
  };
}

function toKudos(r: KudosRow): Kudos {
  return {
    id: r.id,
    giverId: r.giver_id,
    recipientIds: (r.kudos_recipients ?? []).map((x) => x.person_id),
    templateId: r.value_id,
    message: r.message,
    source: r.source,
    contextPermalink: r.context_permalink,
    slackChannelId: r.slack_channel_id,
    slackMessageTs: r.slack_message_ts,
    createdAt: new Date(r.created_at),
    typeId: r.type_id ?? null,
    cardToken: r.card_token ?? null,
    gif: toKudosGif(r),
  };
}

function toPrefs(r: CelebrationPrefsRow): CelebrationPrefs {
  return { personId: r.person_id, birthdayPost: r.birthday_post !== false, anniversaryPost: r.anniversary_post !== false };
}

function toSettings(r: SettingsRow): Settings {
  return {
    kudosChannelId: r.kudos_channel_id,
    celebrationsChannelId: r.celebrations_channel_id,
    weeklyRecapEnabled: r.weekly_recap_enabled,
    celebrationsEnabled: r.celebrations_enabled,
    lastRecapWeekStart: r.last_recap_week_start,
    lastCelebrationsDate: r.last_celebrations_date,
    pointsEnabled: r.points_enabled,
    givingMode: isGivingMode(r.giving_mode) ? r.giving_mode : "everyone",
    givingEnabledDefault: r.giving_enabled_default,
    monthlyAllowance: r.monthly_allowance,
    allowancePeriod: r.allowance_period,
    allowanceResetAt: date(r.allowance_reset_at),
    pointOptions: [...r.point_options].sort((a, b) => a - b),
    leaderboardEnabled: r.leaderboard_enabled,
    dollarsPerPoint: Number(r.dollars_per_point),
    fulfillmentChannelId: r.fulfillment_channel_id,
    redemptionApprovalMode: APPROVAL_MODES.includes(r.redemption_approval_mode as RedemptionApprovalMode)
      ? (r.redemption_approval_mode as RedemptionApprovalMode)
      : "manual",
    lowBalanceThreshold: r.low_balance_threshold === null || r.low_balance_threshold === undefined ? null : Number(r.low_balance_threshold),
    lowBalanceAlertedAt: date(r.low_balance_alerted_at ?? null),
    premiumMarkup: r.premium_markup === null || r.premium_markup === undefined ? DEFAULT_PREMIUM_MARKUP : Number(r.premium_markup),
    priceReviewThresholdPct: r.price_review_threshold_pct ?? DEFAULT_PRICE_REVIEW_THRESHOLD_PCT,
    surveysEnabled: r.surveys_enabled ?? true,
    surveyMinResponses: Math.max(3, r.survey_min_responses ?? 3),
    surveysChannelId: r.surveys_channel_id ?? null,
    lastSurveysDate: r.last_surveys_date ?? null,
    lastChallengesDate: r.last_challenges_date ?? null,
    brandName: r.brand_name ?? null,
    brandLogoPath: r.brand_logo_path ?? null,
    brandPrimary: r.brand_primary ?? null,
    brandAccent: r.brand_accent ?? null,
    lastQrDate: r.last_qr_date ?? null,
    celebrationDmEnabled: r.celebration_dm_enabled ?? false,
    celebrationUpcomingDays: r.celebration_upcoming_days ?? 7,
    birthdayPoints: r.birthday_points ?? 0,
    anniversaryPoints: r.anniversary_points ?? 0,
    kudosReminderEnabled: r.kudos_reminder_enabled ?? true,
    kudosReminderWeekday: r.kudos_reminder_weekday ?? 4,
    kudosReminderChannelId: r.kudos_reminder_channel_id ?? null,
    kudosReminderDmEnabled: r.kudos_reminder_dm_enabled ?? false,
    kudosReminderIncludeUpcoming: r.kudos_reminder_include_upcoming ?? true,
    lastKudosReminderWeekStart: r.last_kudos_reminder_week_start ?? null,
    lastKudosReminderDmWeekStart: r.last_kudos_reminder_dm_week_start ?? null,
    // Before 20261220000100 there's no column: the default sets.
    holidaySets: r.holiday_sets ? normalizeHolidaySets(r.holiday_sets) : [...DEFAULT_HOLIDAY_SETS],
    // Before 20261221000100 there's no column: the default (blocked), never "everything is fine".
    blockedGiftCardGroups: [...(r.blocked_gift_card_groups ?? DEFAULT_BLOCKED_GIFT_CARD_GROUPS)],
    lastRequestsDigestWeekStart: r.last_requests_digest_week_start ?? null,
  };
}

function settingsColumns(s: Partial<Settings>): Partial<SettingsRow> {
  const out: Partial<SettingsRow> = {};
  if (s.kudosChannelId !== undefined) out.kudos_channel_id = s.kudosChannelId;
  if (s.celebrationsChannelId !== undefined) out.celebrations_channel_id = s.celebrationsChannelId;
  if (s.weeklyRecapEnabled !== undefined) out.weekly_recap_enabled = s.weeklyRecapEnabled;
  if (s.celebrationsEnabled !== undefined) out.celebrations_enabled = s.celebrationsEnabled;
  if (s.lastRecapWeekStart !== undefined) out.last_recap_week_start = s.lastRecapWeekStart;
  if (s.lastCelebrationsDate !== undefined) out.last_celebrations_date = s.lastCelebrationsDate;
  if (s.pointsEnabled !== undefined) out.points_enabled = s.pointsEnabled;
  if (s.givingMode !== undefined) out.giving_mode = s.givingMode;
  if (s.givingEnabledDefault !== undefined) out.giving_enabled_default = s.givingEnabledDefault;
  if (s.monthlyAllowance !== undefined) out.monthly_allowance = s.monthlyAllowance;
  if (s.allowancePeriod !== undefined) out.allowance_period = s.allowancePeriod;
  if (s.allowanceResetAt !== undefined) out.allowance_reset_at = s.allowanceResetAt?.toISOString() ?? null;
  if (s.redemptionApprovalMode !== undefined) out.redemption_approval_mode = s.redemptionApprovalMode;
  if (s.lowBalanceThreshold !== undefined) out.low_balance_threshold = s.lowBalanceThreshold;
  if (s.lowBalanceAlertedAt !== undefined) out.low_balance_alerted_at = s.lowBalanceAlertedAt?.toISOString() ?? null;
  if (s.pointOptions !== undefined) out.point_options = s.pointOptions;
  if (s.leaderboardEnabled !== undefined) out.leaderboard_enabled = s.leaderboardEnabled;
  if (s.dollarsPerPoint !== undefined) out.dollars_per_point = s.dollarsPerPoint;
  if (s.fulfillmentChannelId !== undefined) out.fulfillment_channel_id = s.fulfillmentChannelId;
  if (s.premiumMarkup !== undefined) out.premium_markup = s.premiumMarkup;
  if (s.priceReviewThresholdPct !== undefined) out.price_review_threshold_pct = s.priceReviewThresholdPct;
  if (s.surveysEnabled !== undefined) out.surveys_enabled = s.surveysEnabled;
  if (s.surveyMinResponses !== undefined) out.survey_min_responses = s.surveyMinResponses;
  if (s.surveysChannelId !== undefined) out.surveys_channel_id = s.surveysChannelId;
  if (s.lastSurveysDate !== undefined) out.last_surveys_date = s.lastSurveysDate;
  if (s.lastChallengesDate !== undefined) out.last_challenges_date = s.lastChallengesDate;
  if (s.brandName !== undefined) out.brand_name = s.brandName;
  if (s.brandLogoPath !== undefined) out.brand_logo_path = s.brandLogoPath;
  if (s.brandPrimary !== undefined) out.brand_primary = s.brandPrimary;
  if (s.brandAccent !== undefined) out.brand_accent = s.brandAccent;
  if (s.lastQrDate !== undefined) out.last_qr_date = s.lastQrDate;
  if (s.celebrationDmEnabled !== undefined) out.celebration_dm_enabled = s.celebrationDmEnabled;
  if (s.celebrationUpcomingDays !== undefined) out.celebration_upcoming_days = s.celebrationUpcomingDays;
  if (s.birthdayPoints !== undefined) out.birthday_points = s.birthdayPoints;
  if (s.anniversaryPoints !== undefined) out.anniversary_points = s.anniversaryPoints;
  if (s.kudosReminderEnabled !== undefined) out.kudos_reminder_enabled = s.kudosReminderEnabled;
  if (s.kudosReminderWeekday !== undefined) out.kudos_reminder_weekday = s.kudosReminderWeekday;
  if (s.kudosReminderChannelId !== undefined) out.kudos_reminder_channel_id = s.kudosReminderChannelId;
  if (s.kudosReminderDmEnabled !== undefined) out.kudos_reminder_dm_enabled = s.kudosReminderDmEnabled;
  if (s.kudosReminderIncludeUpcoming !== undefined) out.kudos_reminder_include_upcoming = s.kudosReminderIncludeUpcoming;
  if (s.lastKudosReminderWeekStart !== undefined) out.last_kudos_reminder_week_start = s.lastKudosReminderWeekStart;
  if (s.lastKudosReminderDmWeekStart !== undefined) out.last_kudos_reminder_dm_week_start = s.lastKudosReminderDmWeekStart;
  if (s.holidaySets !== undefined) out.holiday_sets = normalizeHolidaySets(s.holidaySets);
  if (s.blockedGiftCardGroups !== undefined) out.blocked_gift_card_groups = [...s.blockedGiftCardGroups];
  if (s.lastRequestsDigestWeekStart !== undefined) out.last_requests_digest_week_start = s.lastRequestsDigestWeekStart;
  return out;
}

function check(result: { data: unknown; error: { message: string } | null }, what: string): unknown {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  if (result.data === null || result.data === undefined) throw new Error(`${what}: no data`);
  return result.data;
}

type Ranged = { range(from: number, to: number): PromiseLike<{ data: unknown; error: { message: string } | null }> };

/**
 * Every row of a list query, a page at a time: PostgREST answers at most max_rows (1000) rows per
 * request and silently drops the rest. `build` must order by a unique key so pages don't overlap.
 */
async function allRows<T>(what: string, build: () => Ranged): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const rows = check(await build().range(offset, offset + PAGE_SIZE - 1), what) as T[];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

/**
 * Supabase-backed store. With a user-session client, RLS decides what is visible; with the
 * service-role client (Slack + cron), everything is.
 */
interface NotificationPrefsRow {
  person_id: string;
  request_slack: boolean;
  request_email: boolean;
  /** Missing before 20261221000100 (= on). */
  request_digest?: boolean;
  updated_at: string | null;
}

function toNotificationPrefs(r: NotificationPrefsRow): NotificationPrefs {
  return { personId: r.person_id, requestSlack: r.request_slack !== false, requestEmail: r.request_email !== false, requestDigest: r.request_digest !== false, updatedAt: r.updated_at ? new Date(r.updated_at) : null };
}


// ---------------------------------------------------------------------------
// Kudos Coach connector rows
// ---------------------------------------------------------------------------

/** Every column of kudos_bot_tokens admins may read (never token_hash: it isn't granted). */
const BOT_TOKEN_COLUMNS = "id, name, token_prefix, scopes, created_by, created_at, last_used_at, revoked_at, revoked_by";

interface BotTokenRow {
  id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  created_by: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

const toScopes = (scopes: unknown): BotScope[] => (Array.isArray(scopes) ? (["read", "draft"] as const).filter((s) => scopes.includes(s)) : []);
const dateOrNull = (v: string | null | undefined) => (v ? new Date(v) : null);

function toBotToken(r: BotTokenRow): BotToken {
  return {
    id: r.id,
    name: r.name,
    tokenPrefix: r.token_prefix,
    scopes: toScopes(r.scopes),
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    lastUsedAt: dateOrNull(r.last_used_at),
    revokedAt: dateOrNull(r.revoked_at),
    revokedBy: r.revoked_by,
  };
}

interface BotCallRow {
  id: number | string;
  token_id: string | null;
  tool: string;
  outcome: BotCallOutcome;
  summary: string;
  duration_ms: number;
  created_at: string;
}

interface CoachDraftRow {
  id: string;
  token_id: string;
  kind: CoachDraft["kind"];
  title: string | null;
  body: string;
  gif_url: string | null;
  audience_person_ids: string[] | null;
  audience_group_ids: string[] | null;
  suggested_points: number | null;
  award_id: string | null;
  proposed_date: string | null;
  rationale: string | null;
  status: CoachDraftStatus;
  edited: boolean;
  edited_by: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decline_reason: string | null;
  result_channel: string | null;
  result_ts: string | null;
  posting_claimed_at: string | null;
  posting_claimed_by: string | null;
  posting_attempt: string | null;
  last_error: string | null;
  post_uncertain: boolean;
  proposed_send_at: string | null;
  scheduled_for: string | null;
  scheduled_by: string | null;
  scheduled_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * kudos_coach_drafts without the bot's idempotency key. The schedule columns come from
 * 20261220000100_kudos_scheduled_announcements.sql (applied before this code is deployed).
 */
const COACH_DRAFT_COLUMNS =
  "id, token_id, kind, title, body, gif_url, audience_person_ids, audience_group_ids, suggested_points, award_id, proposed_date, proposed_send_at, rationale, status, edited, edited_by, decided_by, decided_at, decline_reason, result_channel, result_ts, posting_claimed_at, posting_claimed_by, posting_attempt, last_error, post_uncertain, scheduled_for, scheduled_by, scheduled_at, created_at, updated_at";

function toCoachDraft(r: CoachDraftRow): CoachDraft {
  return {
    id: r.id,
    tokenId: r.token_id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    gifUrl: r.gif_url,
    audiencePersonIds: r.audience_person_ids ?? [],
    audienceGroupIds: r.audience_group_ids ?? [],
    suggestedPoints: r.suggested_points,
    awardId: r.award_id,
    proposedDate: r.proposed_date,
    proposedSendAt: dateOrNull(r.proposed_send_at),
    rationale: r.rationale,
    status: r.status,
    edited: r.edited,
    editedBy: r.edited_by,
    decidedBy: r.decided_by,
    decidedAt: dateOrNull(r.decided_at),
    declineReason: r.decline_reason,
    resultChannel: r.result_channel,
    resultTs: r.result_ts,
    postingClaimedAt: dateOrNull(r.posting_claimed_at),
    postingClaimedBy: r.posting_claimed_by,
    postingAttempt: r.posting_attempt,
    lastError: r.last_error,
    postUncertain: r.post_uncertain === true,
    scheduledFor: dateOrNull(r.scheduled_for),
    scheduledBy: r.scheduled_by,
    scheduledAt: dateOrNull(r.scheduled_at),
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
}

/** What kudos_coach_schedule_post() / _reschedule_post() answer. */
interface ScheduleRow {
  scheduled: boolean;
  reason: CoachScheduleResult["reason"];
  status: CoachDraftStatus;
  by: string | null;
  scheduled_for: string | null;
}

function toScheduleResult(r: ScheduleRow): CoachScheduleResult {
  return { scheduled: r.scheduled === true, reason: r.reason ?? null, status: r.status, by: r.by ?? null, scheduledFor: dateOrNull(r.scheduled_for) };
}

function draftJson(input: CoachDraftPatch & Partial<CoachDraftInput>) {
  return {
    ...(input.kind ? { kind: input.kind } : {}),
    title: input.title ?? "",
    body: input.body,
    gif_url: input.gifUrl ?? "",
    audience_person_ids: input.audiencePersonIds,
    audience_group_ids: input.audienceGroupIds,
    suggested_points: input.suggestedPoints === null ? "" : String(input.suggestedPoints),
    ...(input.kind
      ? {
          award_id: input.awardId ?? "",
          proposed_date: input.proposedDate ?? "",
          proposed_send_at: input.proposedSendAt ? input.proposedSendAt.toISOString() : "",
          rationale: input.rationale ?? "",
          idempotency_key: input.idempotencyKey ?? "",
        }
      : {}),
  };
}

interface SpecialDateRow {
  id: string;
  name: string;
  month: number | null;
  day: number | null;
  year: number | null;
  recurring_yearly: boolean;
  note: string | null;
  builtin_key: BuiltinDateKey | null;
  hidden: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function toSpecialDate(r: SpecialDateRow): SpecialDate {
  return {
    id: r.id,
    name: r.name,
    month: r.month,
    day: r.day,
    year: r.year,
    recurringYearly: r.recurring_yearly,
    note: r.note,
    builtinKey: r.builtin_key,
    hidden: r.hidden,
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
}

export class SupabaseStore implements KudosStore {
  constructor(private readonly db: SupabaseClient) {}

  async listPeople() {
    const rows = await allRows<PersonRow>("list people", () => this.db.from("people").select("*").order("display_name").order("id"));
    return rows.map(toPerson);
  }

  async getPerson(id: string) {
    const res = await this.db.from("people").select("*").eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get person: ${res.error.message}`);
    return res.data ? toPerson(res.data as PersonRow) : null;
  }

  async getPeopleBySlackIds(slackUserIds: string[]) {
    if (slackUserIds.length === 0) return [];
    const rows = check(await this.db.from("people").select("*").in("slack_user_id", slackUserIds), "get people");
    return (rows as PersonRow[]).map(toPerson);
  }

  async getPersonByEmail(email: string) {
    const res = await this.db.from("people").select("*").eq("email", email.trim().toLowerCase()).maybeSingle();
    if (res.error) throw new Error(`get person: ${res.error.message}`);
    return res.data ? toPerson(res.data as PersonRow) : null;
  }

  async upsertPersonFromSlack(input: SlackPersonInput, options: { create?: boolean } = {}) {
    // One locked step in the database, so concurrent saves of the same Slack user can't collide
    // on the unique Slack id / email (and an email only links a placeholder row with no history).
    const saved = rpcResult<{ created: boolean; person: PersonRow | null }>(
      await this.db.rpc("upsert_person_from_slack", { p: personColumns(input), p_create: options.create ?? true }),
      "save person",
    );
    return { person: saved.person ? toPerson(saved.person) : null, created: saved.created };
  }



  /** Slack saves go through create_kudos_once(): one kudos per request key, and whether this call made it. */
  private async saveOnce(input: NewKudos & { slackRequestKey: string }, points: number[] | null, timeZone: string | null): Promise<SavedKudos> {
    const saved = rpcResult<{ created: boolean; kudos: KudosRow }>(
      await this.db.rpc("create_kudos_once", {
        p_slack_request_key: input.slackRequestKey,
        p_giver_id: input.giverId,
        p_recipient_ids: input.recipientIds,
        p_points: points,
        // kudos.value_id (the old templates) is never written any more.
        p_value_id: null,
        p_message: input.message,
        p_source: input.source,
        p_context_permalink: input.contextPermalink,
        p_timezone: timeZone,
      }),
      "create kudos",
    );
    if (!saved.created) return { ...((await this.findKudosBySlackRequestKey(input.slackRequestKey)) ?? toKudos(saved.kudos)), created: false };
    return { ...toKudos({ ...saved.kudos, kudos_recipients: [...new Set(input.recipientIds)].map((person_id) => ({ person_id })) }), created: true };
  }

  async findKudosBySlackRequestKey(key: string) {
    const res = await this.db.from("kudos").select("*, kudos_recipients(person_id)").eq("slack_request_key", key).maybeSingle();
    if (res.error) throw new Error(`find kudos: ${res.error.message}`);
    return res.data ? toKudos(res.data as KudosRow) : null;
  }

  async releaseSlackEvent(eventId: string) {
    const res = await this.db.from("slack_event_receipts").delete().eq("event_id", eventId);
    if (res.error) throw new Error(`release event: ${res.error.message}`);
  }

  async claimSlackEvent(eventId: string) {
    const res = await this.db.rpc("claim_slack_event", { p_event_id: eventId });
    if (res.error) throw new Error(`claim event: ${res.error.message}`);
    return res.data === true;
  }

  async insertKudos(input: NewKudos): Promise<SavedKudos> {
    if (input.slackRequestKey) return this.saveOnce({ ...input, slackRequestKey: input.slackRequestKey }, null, null);
    const row = check(
      await this.db
        .rpc("create_kudos", {
          p_giver_id: input.giverId,
          p_recipient_ids: input.recipientIds,
          // kudos.value_id (the old templates) is never written any more.
        p_value_id: null,
          p_message: input.message,
          p_source: input.source,
          p_context_permalink: input.contextPermalink,
        })
        .single(),
      "create kudos",
    ) as KudosRow;
    return { ...toKudos({ ...row, kudos_recipients: [...new Set(input.recipientIds)].map((person_id) => ({ person_id })) }), created: true };
  }

  async setKudosSlackMessage(kudosId: string, channelId: string, ts: string) {
    const res = await this.db.from("kudos").update({ slack_channel_id: channelId, slack_message_ts: ts }).eq("id", kudosId);
    if (res.error) throw new Error(`update kudos: ${res.error.message}`);
  }

  async listKudos(query: KudosQuery = {}): Promise<Kudos[]> {
    // Given or received: the two bounded lists, merged (never a list of ids in the URL).
    if (query.personId) {
      const { personId, ...rest } = query;
      const [received, given] = await Promise.all([this.listKudos({ ...rest, receivedBy: personId }), this.listKudos({ ...rest, givenBy: personId })]);
      const merged = [...new Map([...received, ...given].map((k) => [k.id, k])).values()].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id),
      );
      return query.limit ? merged.slice(0, query.limit) : merged;
    }

    const out: Kudos[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      // Received: received_kudos() joins the recipients in the database, so only one page is read.
      let q = query.receivedBy
        ? this.db.rpc("received_kudos", { p_person_id: query.receivedBy }).select("*, kudos_recipients(person_id)")
        : this.db.from("kudos").select("*, kudos_recipients(person_id)");
      q = q.order("created_at", { ascending: false }).order("id");
      if (query.from) q = q.gte("created_at", query.from.toISOString());
      if (query.to) q = q.lt("created_at", query.to.toISOString());
      if (query.givenBy) q = q.eq("giver_id", query.givenBy);
      const pageSize = query.limit ? Math.min(PAGE_SIZE, query.limit - out.length) : PAGE_SIZE;
      const rows = check(await q.range(offset, offset + pageSize - 1), "list kudos") as KudosRow[];
      out.push(...rows.map(toKudos));
      if (rows.length < pageSize || (query.limit && out.length >= query.limit)) break;
    }
    return out;
  }

  async kudosCounts(personId: string) {
    const row = check(await this.db.rpc("person_kudos_counts", { p_person_id: personId }).single(), "count kudos") as {
      received: number;
      given: number;
      givers: number;
    };
    return { received: row.received, given: row.given, givers: row.givers };
  }

  async listCelebrations(query: { personId?: string } = {}) {
    const rows = await allRows<CelebrationRow>("list celebrations", () => {
      let q = this.db.from("celebrations").select("person_id, kind, month, day, year").order("person_id").order("kind");
      if (query.personId) q = q.eq("person_id", query.personId);
      return q;
    });
    return rows.map((r) => ({ personId: r.person_id, kind: r.kind, month: r.month, day: r.day, year: r.year }));
  }

  async setCelebration(input: CelebrationDate) {
    const res = await this.db
      .from("celebrations")
      .upsert(
        { person_id: input.personId, kind: input.kind, month: input.month, day: input.day, year: input.year },
        { onConflict: "person_id,kind" },
      );
    if (res.error) throw new Error(`save celebration: ${res.error.message}`);
  }

  async setCelebrations(inputs: CelebrationDate[]) {
    if (inputs.length === 0) return;
    // One upsert statement is one transaction: the whole import saves, or none of it.
    const res = await this.db.from("celebrations").upsert(
      inputs.map((c) => ({ person_id: c.personId, kind: c.kind, month: c.month, day: c.day, year: c.year })),
      { onConflict: "person_id,kind" },
    );
    if (res.error) throw new Error(`save celebrations: ${res.error.message}`);
  }

  async clearCelebration(personId: string, kind: CelebrationKind) {
    const res = await this.db.from("celebrations").delete().eq("person_id", personId).eq("kind", kind);
    if (res.error) throw new Error(`clear celebration: ${res.error.message}`);
  }

  async listCelebrationPrefs() {
    const rows = await allRows<CelebrationPrefsRow>("list celebration settings", () =>
      this.db.from("kudos_celebration_prefs").select("person_id, birthday_post, anniversary_post").order("person_id"),
    );
    return rows.map(toPrefs);
  }

  async getCelebrationPrefs(personId: string) {
    const res = await this.db.from("kudos_celebration_prefs").select("person_id, birthday_post, anniversary_post").eq("person_id", personId).maybeSingle();
    if (res.error) throw new Error(`celebration settings: ${res.error.message}`);
    return res.data ? toPrefs(res.data as CelebrationPrefsRow) : { personId, birthdayPost: true, anniversaryPost: true };
  }

  async getMyCelebrations(): Promise<MyCelebrations | null> {
    const res = await this.db.rpc("kudos_my_celebrations");
    if (res.error) throw new Error(`my celebrations: ${res.error.message}`);
    const row = (Array.isArray(res.data) ? res.data[0] : res.data) as
      | { birthday_month: number | null; birthday_day: number | null; has_start_date: boolean; birthday_post: boolean; anniversary_post: boolean }
      | undefined
      | null;
    if (!row) return null;
    return {
      birthday: row.birthday_month && row.birthday_day ? { month: row.birthday_month, day: row.birthday_day } : null,
      hasStartDate: row.has_start_date === true,
      birthdayPost: row.birthday_post !== false,
      anniversaryPost: row.anniversary_post !== false,
    };
  }

  async setMyBirthday(month: number, day: number) {
    rpcResult(await this.db.rpc("kudos_set_my_birthday", { p_month: month, p_day: day }), "set birthday");
  }

  async clearMyBirthday() {
    const res = await this.db.rpc("kudos_clear_my_birthday");
    if (res.error) {
      if (res.error.code === "P0001") throw new PointsRuleError(res.error.message);
      throw new Error(`clear birthday: ${res.error.message}`);
    }
  }

  async setMyCelebrationPrefs(patch: CelebrationPrefsPatch) {
    const r = rpcResult<{ birthdayPost: boolean; anniversaryPost: boolean }>(
      await this.db.rpc("kudos_set_my_celebration_prefs", { p_birthday_post: patch.birthdayPost ?? null, p_anniversary_post: patch.anniversaryPost ?? null }),
      "save celebration settings",
    );
    // The caller's own row; their person id isn't needed by any caller of this.
    return { personId: "", birthdayPost: r.birthdayPost, anniversaryPost: r.anniversaryPost };
  }

  async setCelebrationPrefsFor(personId: string, patch: CelebrationPrefsPatch) {
    const r = rpcResult<{ birthdayPost: boolean; anniversaryPost: boolean }>(
      await this.db.rpc("kudos_set_celebration_prefs_for", { p_person: personId, p_birthday_post: patch.birthdayPost ?? null, p_anniversary_post: patch.anniversaryPost ?? null }),
      "save celebration settings",
    );
    return { personId, birthdayPost: r.birthdayPost, anniversaryPost: r.anniversaryPost };
  }

  async grantCelebrationReward(input: CelebrationRewardInput): Promise<CelebrationRewardResult> {
    const r = rpcResult<CelebrationRewardResult>(
      await this.db.rpc("kudos_grant_celebration_reward", { p_person: input.personId, p_kind: input.kind, p_year: input.year, p_points: input.points }),
      "celebration reward",
    );
    return {
      granted: r.granted === true,
      ...(r.reason ? { reason: r.reason } : {}),
      ...(r.rewardId ? { rewardId: r.rewardId } : {}),
      ...(r.ledgerId ? { ledgerId: r.ledgerId } : {}),
      ...(r.points !== undefined ? { points: Number(r.points) } : {}),
    };
  }

  async recordCelebrationDay(input: { day: string; due: CelebrationDue[] }) {
    // Once: a second run's insert is ignored (the first one's dues stand).
    const res = await this.db.from("kudos_celebration_days").upsert({ day: input.day, due: input.due }, { onConflict: "day", ignoreDuplicates: true }).select("day");
    if (res.error) throw new Error(`record celebration day: ${res.error.message}`);
    return (res.data ?? []).length === 1;
  }

  async listCelebrationDays(query: { since: string }) {
    const rows = await allRows<{ day: string; due: CelebrationDue[] | null; posted_at: string }>("list celebration days", () =>
      this.db.from("kudos_celebration_days").select("day, due, posted_at").gte("day", query.since).order("day"),
    );
    return rows.map(
      (r): CelebrationDay => ({
        day: r.day,
        due: (Array.isArray(r.due) ? r.due : []).filter((d) => typeof d?.personId === "string" && (d.kind === "birthday" || d.kind === "work_anniversary") && Number.isInteger(d.points)),
        postedAt: new Date(r.posted_at),
      }),
    );
  }

  async listReminderDms(weekStart: string) {
    const rows = await allRows<{ person_id: string; sent_at: string | null }>("list reminder DMs", () =>
      this.db.from("kudos_reminder_dms").select("person_id, sent_at").eq("week_start", weekStart).order("person_id"),
    );
    return rows.map((r) => ({ personId: r.person_id, sent: r.sent_at !== null }));
  }

  async listNotificationPrefs() {
    const rows = await allRows<NotificationPrefsRow>("list notification prefs", () => this.db.from("kudos_notification_prefs").select("*").order("person_id"));
    return rows.map(toNotificationPrefs);
  }

  async getNotificationPrefs(personId: string) {
    const res = await this.db.from("kudos_notification_prefs").select("*").eq("person_id", personId).maybeSingle();
    if (res.error) throw new Error(`get notification prefs: ${res.error.message}`);
    // No row: nothing saved, all on.
    return res.data ? toNotificationPrefs(res.data as NotificationPrefsRow) : { personId, requestSlack: true, requestEmail: true, requestDigest: true, updatedAt: null };
  }

  async saveNotificationPrefs(input: { personId: string; requestSlack: boolean; requestEmail: boolean; requestDigest?: boolean }) {
    const row = check(
      await this.db
        .from("kudos_notification_prefs")
        .upsert(
          {
            person_id: input.personId,
            request_slack: input.requestSlack,
            request_email: input.requestEmail,
            ...(input.requestDigest === undefined ? {} : { request_digest: input.requestDigest }),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "person_id" },
        )
        .select("*")
        .single(),
      "save notification prefs",
    ) as NotificationPrefsRow;
    return toNotificationPrefs(row);
  }

  async claimRequestReminder(redemptionId: string, stage: RequestReminderStage) {
    return rpcResult<boolean>(await this.db.rpc("kudos_claim_request_reminder", { p_redemption: redemptionId, p_stage: stage }), "claim request reminder") === true;
  }

  async markRequestReminderSent(redemptionId: string, stage: RequestReminderStage) {
    const res = await this.db.from("kudos_request_reminders").update({ sent_at: new Date().toISOString() }).eq("redemption_id", redemptionId).eq("stage", stage).is("sent_at", null);
    if (res.error) throw new Error(`mark request reminder sent: ${res.error.message}`);
  }

  async releaseRequestReminder(redemptionId: string, stage: RequestReminderStage) {
    const res = await this.db.from("kudos_request_reminders").update({ claimed_at: "-infinity" }).eq("redemption_id", redemptionId).eq("stage", stage).is("sent_at", null);
    if (res.error) throw new Error(`release request reminder: ${res.error.message}`);
  }

  async claimReminderDm(weekStart: string, personId: string) {
    return rpcResult<boolean>(await this.db.rpc("kudos_claim_reminder_dm", { p_week: weekStart, p_person: personId }), "claim reminder DM") === true;
  }

  async markReminderDmSent(weekStart: string, personId: string) {
    const res = await this.db.from("kudos_reminder_dms").update({ sent_at: new Date().toISOString() }).eq("week_start", weekStart).eq("person_id", personId).is("sent_at", null);
    if (res.error) throw new Error(`mark reminder DM: ${res.error.message}`);
  }

  async releaseReminderDm(weekStart: string, personId: string) {
    const res = await this.db.from("kudos_reminder_dms").update({ claimed_at: "-infinity" }).eq("week_start", weekStart).eq("person_id", personId).is("sent_at", null);
    if (res.error) throw new Error(`release reminder DM: ${res.error.message}`);
  }

  async listCelebrationRewards(query: { ids?: string[]; personId?: string } = {}) {
    if (query.ids && query.ids.length === 0) return [];
    const rows = await allRows<CelebrationRewardRow>("list celebration rewards", () => {
      let q = this.db.from("kudos_celebration_rewards").select("*").order("created_at", { ascending: false }).order("id");
      if (query.ids) q = q.in("id", query.ids);
      if (query.personId) q = q.eq("person_id", query.personId);
      return q;
    });
    return rows.map(
      (r): CelebrationReward => ({ id: r.id, personId: r.person_id, kind: r.kind, year: r.year, points: r.points, ledgerId: r.ledger_id, createdAt: new Date(r.created_at) }),
    );
  }

  async getSettings() {
    return toSettings(check(await this.db.from("settings").select("*").eq("id", true).single(), "get settings") as SettingsRow);
  }

  async updateSettings(patch: Partial<Settings>) {
    return toSettings(
      check(
        await this.db.from("settings").update(settingsColumns(patch)).eq("id", true).select("*").single(),
        "update settings",
      ) as SettingsRow,
    );
  }

  async claimRunMarker(marker: RunMarker, key: string) {
    const column = RUN_MARKER_COLUMNS[marker];
    // One statement: only the run that actually moves the marker gets a row back.
    const res = await this.db
      .from("settings")
      .update({ [column]: key })
      .eq("id", true)
      .or(`${column}.is.null,${column}.neq.${key}`)
      .select("id");
    if (res.error) throw new Error(`claim ${column}: ${res.error.message}`);
    return (res.data ?? []).length === 1;
  }

  async releaseRunMarker(marker: RunMarker, key: string, previous: string | null) {
    const column = RUN_MARKER_COLUMNS[marker];
    const res = await this.db.from("settings").update({ [column]: previous }).eq("id", true).eq(column, key);
    if (res.error) throw new Error(`release ${column}: ${res.error.message}`);
  }

  // ---------------------------------------------------------------------------
  // Points
  // ---------------------------------------------------------------------------

  async getPointsConfig(): Promise<PointsConfig> {
    const res = await this.db.rpc("points_config").single();
    // PGRST116: no row (see below).
    if (res.error && (res.error as { code?: string }).code !== "PGRST116") throw new Error(`points config: ${res.error.message}`);
    const row = (res.error ? null : res.data) as
      | (Partial<PointsConfigRow> & Pick<PointsConfigRow, "points_enabled" | "monthly_allowance" | "point_options" | "leaderboard_enabled">)
      | null;
    // No row: someone signed in who isn't a member (points_config() answers members only). They see
    // points as off, which is the Phase 1 page with its "not in the team directory" notice.
    if (!row) return { ...NO_POINTS_CONFIG };
    // The giving columns arrived with the giving-controls migration. If they're missing (a
    // points_config() from before it), giving keeps the defaults that reproduce the old
    // behavior (on, monthly) instead of reading as "off" for everyone.
    return {
      pointsEnabled: row.points_enabled,
      monthlyAllowance: row.monthly_allowance,
      pointOptions: [...row.point_options].sort((a, b) => a - b),
      leaderboardEnabled: row.leaderboard_enabled,
      givingEnabledDefault: row.giving_enabled_default ?? true,
      allowancePeriod: isAllowancePeriod(row.allowance_period) ? row.allowance_period : "monthly",
      allowanceResetAt: date(row.allowance_reset_at ?? null),
      // Before the roles migration: everyone gives (today's behavior).
      givingMode: isGivingMode(row.giving_mode) ? row.giving_mode : "everyone",
      // Before the custom amounts migration: unknown (0 = any-amount gift cards can't be priced).
      dollarsPerPoint: row.dollars_per_point === null || row.dollars_per_point === undefined ? 0 : Number(row.dollars_per_point),
    };
  }

  async listOwnerEmails() {
    const rows = await allRows<{ email: string }>("list owners", () => this.db.from("admin_allowlist").select("email").order("email"));
    return rows.map((r) => r.email);
  }

  async getPersonGiving(personId: string) {
    const res = await this.db.from("people_giving_settings").select("*").eq("person_id", personId).maybeSingle();
    if (res.error) throw new Error(`get giving settings: ${res.error.message}`);
    return res.data ? toPersonGiving(res.data as PersonGivingRow) : null;
  }

  async listPersonGiving() {
    const rows = await allRows<PersonGivingRow>("list giving settings", () => this.db.from("people_giving_settings").select("*").order("person_id"));
    return rows.map(toPersonGiving);
  }

  async savePersonGiving(input: PersonGivingInput) {
    // Only these columns are sent, so an existing row keeps its manual_reset_at.
    const row = check(
      await this.db
        .from("people_giving_settings")
        .upsert(
          { person_id: input.personId, can_give: input.canGive, allowance: input.allowance, reset_period: input.resetPeriod },
          { onConflict: "person_id" },
        )
        .select("*")
        .single(),
      "save giving settings",
    ) as PersonGivingRow;
    return toPersonGiving(row);
  }

  async setRole(personId: string, role: KudosRole) {
    // Only the role is sent, so an existing row keeps its switch, amount, period and last reset
    // (a new row leaves them null = the defaults). RLS: super admins and owners only.
    const row = check(
      await this.db
        .from("people_giving_settings")
        .upsert({ person_id: personId, role }, { onConflict: "person_id" })
        .select("*")
        .single(),
      "save role",
    ) as PersonGivingRow;
    return toPersonGiving(row);
  }

  async resetAllowances(personId: string | null) {
    const at = new Date().toISOString();
    if (personId === null) {
      check(await this.db.from("settings").update({ allowance_reset_at: at }).eq("id", true).select("id").single(), "reset allowances");
      return;
    }
    // A new row leaves the other columns null (= the defaults); an existing one keeps them.
    check(
      await this.db
        .from("people_giving_settings")
        .upsert({ person_id: personId, manual_reset_at: at }, { onConflict: "person_id" })
        .select("person_id")
        .single(),
      "reset allowance",
    );
  }

  async listLedger(query: LedgerQuery = {}) {
    const out: LedgerEntry[] = [];
    const start = query.offset ?? 0;
    for (let offset = start; ; offset += PAGE_SIZE) {
      let q = this.db
        .from("points_ledger")
        .select("*")
        .order("created_at", { ascending: !query.newestFirst })
        .order("id", { ascending: !query.newestFirst });
      if (query.personId) q = q.eq("person_id", query.personId);
      if (query.giverId) q = q.eq("kind", "give").eq("giver_id", query.giverId);
      if (query.kinds) q = q.in("kind", query.kinds);
      if (query.from) q = q.gte("created_at", query.from.toISOString());
      if (query.to) q = q.lt("created_at", query.to.toISOString());
      const pageSize = query.limit !== undefined ? Math.min(PAGE_SIZE, query.limit - out.length) : PAGE_SIZE;
      if (pageSize <= 0) break;
      const rows = check(await q.range(offset, offset + pageSize - 1), "list ledger") as LedgerRow[];
      out.push(...rows.map(toLedger));
      if (rows.length < pageSize || (query.limit !== undefined && out.length >= query.limit)) break;
    }
    return out;
  }

  async pointsBalances() {
    const rows = await allRows<{ person_id: string; earned: number; held: number; spent: number; available: number }>("points balances", () =>
      this.db.rpc("points_balances").select("*").order("person_id"),
    );
    return rows.map((r) => ({ personId: r.person_id, earned: r.earned, held: r.held, spent: r.spent, available: r.available }));
  }

  async pointsLeaderboard(query: { from?: Date; to?: Date; limit: number }) {
    const rows = check(
      await this.db.rpc("points_leaderboard", {
        p_from: query.from?.toISOString() ?? null,
        p_to: query.to?.toISOString() ?? null,
        p_limit: query.limit,
      }),
      "leaderboard",
    ) as { person_id: string; earned: number; givers: number }[];
    return rows.map((r) => ({ personId: r.person_id, earned: r.earned, givers: r.givers }));
  }

  async insertKudosWithPoints(input: NewKudosWithPoints): Promise<SavedKudos> {
    if (input.slackRequestKey) return this.saveOnce({ ...input, slackRequestKey: input.slackRequestKey }, input.points, input.timeZone);
    const row = rpcResult<KudosRow>(
      await this.db
        .rpc("create_kudos_with_points", {
          p_giver_id: input.giverId,
          p_recipient_ids: input.recipientIds,
          p_points: input.points,
          // kudos.value_id (the old templates) is never written any more.
        p_value_id: null,
          p_message: input.message,
          p_source: input.source,
          p_context_permalink: input.contextPermalink,
          p_timezone: input.timeZone,
        })
        .single(),
      "create kudos with points",
    );
    return { ...toKudos({ ...row, kudos_recipients: input.recipientIds.map((person_id) => ({ person_id })) }), created: true };
  }

  async adjustPoints(input: PointsAdjustmentInput) {
    return toLedger(
      rpcResult<LedgerRow>(
        await this.db
          .rpc("adjust_points", { p_person_id: input.personId, p_amount: input.amount, p_reason: input.reason, p_actor: input.actor })
          .single(),
        "adjust points",
      ),
    );
  }

  async adjustPointsOnce(input: PointsAdjustmentInput & { requestKey: string }) {
    const done = rpcResult<{ created: boolean; entries: LedgerRow[] }>(
      await this.db.rpc("adjust_points_once", {
        p_request_key: input.requestKey,
        p_person_id: input.personId,
        p_amount: input.amount,
        p_reason: input.reason,
        p_actor: input.actor,
      }),
      "adjust points",
    );
    return { created: done.created, entry: toLedger(done.entries[0]!) };
  }

  async adjustPointsBulkOnce(input: BulkAdjustmentInput & { requestKey: string }) {
    const done = rpcResult<{ created: boolean; entries: LedgerRow[] }>(
      await this.db.rpc("adjust_points_bulk_once", {
        p_request_key: input.requestKey,
        p_person_ids: input.personIds,
        p_amount: input.amount,
        p_reason: input.reason,
        p_actor: input.actor,
      }),
      "adjust points",
    );
    return { created: done.created, entries: done.entries.map(toLedger) };
  }

  async adjustPointsBulk(input: BulkAdjustmentInput) {
    const rows = rpcResult<LedgerRow[]>(
      await this.db.rpc("adjust_points_bulk", { p_person_ids: input.personIds, p_amount: input.amount, p_reason: input.reason, p_actor: input.actor }),
      "adjust points",
    );
    return rows.map(toLedger);
  }

  // ---------------------------------------------------------------------------
  // Prize catalogue
  // ---------------------------------------------------------------------------

  async listPrizes(query: PrizeQuery = {}) {
    const rows = await allRows<PrizeRow>("list prizes", () => {
      const q = this.db.from("prizes").select(PRIZE_SELECT).order("sort_order").order("name").order("id");
      if (query.category) q.eq("category", query.category);
      return query.includeHidden ? q : q.eq("is_published", true).eq("is_archived", false);
    });
    // A gift hidden for stock stays out of the shop (filtered here, so a database without the
    // premium gifts migration still reads: the column is just missing).
    return rows.filter((r) => query.includeHidden || r.stock_hidden !== true).map(toPrize);
  }

  async getPrize(id: string) {
    // Prize ids are UUIDs: anything else (an unknown /rewards/<word>) is no prize, not a database error.
    if (!UUID.test(id)) return null;
    const res = await this.db.from("prizes").select(PRIZE_SELECT).eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get prize: ${res.error.message}`);
    return res.data ? toPrize(res.data as PrizeRow) : null;
  }

  async savePrize(id: string | null, input: PrizeInput, options: SavePrizeOptions = {}) {
    // The change is worked out here (as before) and applied by save_prize() in one transaction.
    const existing = id ? await this.getPrize(id) : null;
    if (id && !existing) throw new Error("That prize doesn't exist anymore");
    const prizeId = id ?? options.newId ?? crypto.randomUUID();
    const prize: Record<string, unknown> = prizeColumns(input);
    // Unchanged stock field: keep the current value (requests may have reserved units since).
    if (existing && input.stockWas !== undefined && input.stock === input.stockWas) delete prize.stock;

    const denoms = syncChildren(existing?.denominations ?? [], input.denominations, denominationKey, denominationKey);
    const variants = syncChildren(existing?.variants ?? [], input.variants, variantKey, variantKey);
    const plan = {
      prize,
      denominations: {
        update: denoms.update.map((u) => ({
          id: u.id,
          point_cost: u.input.pointCost,
          is_active: u.input.isActive,
          sort_order: u.sortOrder,
          // Left out = keep the saved product mapping.
          ...(u.input.tremendousProductId !== undefined ? { tremendous_product_id: u.input.tremendousProductId } : {}),
        })),
        insert: denoms.insert.map((i) => ({
          value_cents: i.input.valueCents,
          point_cost: i.input.pointCost,
          is_active: i.input.isActive,
          sort_order: i.sortOrder,
          tremendous_product_id: i.input.tremendousProductId ?? null,
        })),
        deactivate: denoms.deactivate,
      },
      variants: {
        update: variants.update.map((u) => {
          // The size and color are the row's key and never change; only stock, order and status do.
          const keep = stockToSave(u.input, u.input.id === u.id, Number.NaN);
          return { id: u.id, is_active: u.input.isActive, sort_order: u.sortOrder, ...(Number.isNaN(keep) ? {} : { stock: keep }) };
        }),
        insert: variants.insert.map((i) => ({ size: i.input.size.trim(), color: i.input.color.trim(), stock: i.input.stock, is_active: i.input.isActive, sort_order: i.sortOrder })),
        deactivate: variants.deactivate,
      },
      images: (options.images ?? []).map((i) => ({ storage_path: i.storagePath, url: i.url, alt: i.alt })),
    };
    if (options.catalogGroup !== undefined) {
      const added = await this.db.rpc("kudos_add_catalog_gift_card", { p_prize_id: prizeId, p_plan: plan, p_group: options.catalogGroup });
      if (added.error) throw new Error(`save prize: ${added.error.message}`);
      if (added.data !== true) throw new GiftCardGroupBlockedError(options.catalogGroup);
    } else {
      const res = await this.db.rpc("save_prize", { p_prize_id: prizeId, p_is_new: !existing, p_plan: plan });
      if (res.error) throw new Error(`save prize: ${res.error.message}`);
    }
    return (await this.getPrize(prizeId))!;
  }

  async setPrizeFlags(id: string, flags: PrizeFlags) {
    const patch: Record<string, boolean> = {};
    if (flags.isPublished !== undefined) patch.is_published = flags.isPublished;
    if (flags.isArchived !== undefined) patch.is_archived = flags.isArchived;
    if (flags.isFeatured !== undefined) patch.is_featured = flags.isFeatured;
    check(await this.db.from("prizes").update(patch).eq("id", id).select("id").single(), "update prize");
  }

  async setProductType(id: string, productType: ProductType | null) {
    check(await this.db.from("prizes").update({ product_type: productType }).eq("id", id).select("id").single(), "set product type");
  }

  async reorderPrizes(ids: readonly string[]) {
    rpcResult<number>(await this.db.rpc("kudos_reorder_prizes", { p_ids: ids }), "reorder prizes");
  }

  async updateCatalogGiftCard(prizeId: string, patch: CatalogGiftCardPatch) {
    // kudos_sync_gift_card(): one transaction under the prize's row lock, only on a gift card that
    // isn't archived (an admin's Archive at the same moment wins), never is_published, points or
    // order; the picture replaced in place, or added only while the card has none.
    const p: Record<string, unknown> = {};
    if (patch.name !== undefined) p.name = patch.name;
    if (patch.brand !== undefined) p.brand = patch.brand;
    if (patch.description !== undefined) p.description = patch.description;
    if (patch.giftCardGroup !== undefined) p.gift_card_group = patch.giftCardGroup;
    if (patch.amountMinCents !== undefined) p.amount_min_cents = patch.amountMinCents;
    if (patch.amountMaxCents !== undefined) p.amount_max_cents = patch.amountMaxCents;
    if (patch.image) p.image = { replace_id: patch.image.replaceId, url: patch.image.url, alt: patch.image.alt };
    if (patch.showAgain) p.show_again = true;
    if (patch.hide) p.hide = true;
    if (patch.expect) Object.assign(p, { expect_product: patch.expect.productId, expect_mode: patch.expect.amountMode });
    const res = await this.db.rpc("kudos_sync_gift_card", { p_prize_id: prizeId, p_patch: p });
    if (res.error) throw new Error(`update gift card: ${res.error.message}`);
    return res.data === true;
  }

  async setGiftCardGroupBlock(group: string, blocked: boolean) {
    const done = rpcResult<{ changed: boolean; archived: number }>(await this.db.rpc("kudos_set_gift_card_group_block", { p_group: group, p_blocked: blocked }), "block gift card group");
    return { changed: done.changed === true, archived: done.archived };
  }

  async addPrizeImage(prizeId: string, image: PrizeImageInput) {
    const count = await this.db.from("prize_images").select("id", { count: "exact", head: true }).eq("prize_id", prizeId);
    const row = check(
      await this.db
        .from("prize_images")
        .insert({ prize_id: prizeId, storage_path: image.storagePath, url: image.url, alt: image.alt, sort_order: count.count ?? 0 })
        .select("*")
        .single(),
      "add image",
    ) as ImageRow;
    return { id: row.id, prizeId: row.prize_id, storagePath: row.storage_path, url: row.url, alt: row.alt, sortOrder: row.sort_order };
  }

  async removePrizeImage(imageId: string) {
    // The Storage object is kept: duplicated prizes may share it.
    const res = await this.db.from("prize_images").delete().eq("id", imageId);
    if (res.error) throw new Error(`remove image: ${res.error.message}`);
  }

  async uploadPrizeImage(path: string, data: Blob, contentType: string, options: { upsert?: boolean } = {}) {
    const res = await this.db.storage.from(PRIZE_IMAGE_BUCKET).upload(path, data, { contentType, upsert: options.upsert === true });
    if (res.error) throw new Error(`upload image: ${res.error.message}`);
  }

  async reorderPrizeImages(prizeId: string, ids: readonly string[]) {
    const current = check(await this.db.from("prize_images").select("id").eq("prize_id", prizeId), "load photos") as { id: string }[];
    if (!isSameImageSet(current, ids)) throw new PointsRuleError(PHOTO_ORDER_CHANGED_TEXT);
    // One update per photo, each only while it is still this prize's (a photo removed meanwhile
    // is never written back); a miss is reported, and saving the order again repairs it.
    const results = await Promise.all(
      ids.map((id, n) => this.db.from("prize_images").update({ sort_order: n }).eq("id", id).eq("prize_id", prizeId).select("id")),
    );
    for (const res of results) {
      if (res.error) throw new Error(`reorder photos: ${res.error.message}`);
      if (!Array.isArray(res.data) || res.data.length !== 1) throw new PointsRuleError(PHOTO_ORDER_CHANGED_TEXT);
    }
  }

  async setPrizeImageAlt(prizeId: string, imageId: string, alt: string) {
    const res = await this.db.from("prize_images").update({ alt: alt.slice(0, 200) }).eq("id", imageId).eq("prize_id", prizeId).select("id");
    if (res.error) throw new Error(`photo description: ${res.error.message}`);
    if (!Array.isArray(res.data) || res.data.length !== 1) throw new PointsRuleError(PHOTO_ORDER_CHANGED_TEXT);
  }

  async removePrizeImages(prizeId: string, imageIds: readonly string[]) {
    if (imageIds.length === 0) return;
    const res = await this.db.from("prize_images").delete().eq("prize_id", prizeId).in("id", [...imageIds]);
    if (res.error) throw new Error(`remove photos: ${res.error.message}`);
  }

  async addPrizeImages(prizeId: string, images: readonly PrizeImageInput[]) {
    if (images.length === 0) return [];
    const last = check(
      await this.db.from("prize_images").select("sort_order").eq("prize_id", prizeId).order("sort_order", { ascending: false }).limit(1),
      "load photos",
    ) as { sort_order: number }[];
    const start = last.length > 0 ? last[0]!.sort_order + 1 : 0;
    const rows = check(
      await this.db
        .from("prize_images")
        .insert(images.map((image, n) => ({ prize_id: prizeId, storage_path: image.storagePath, url: image.url, alt: image.alt.slice(0, 200), sort_order: start + n })))
        .select("*"),
      "add photos",
    ) as ImageRow[];
    return rows
      .map((row) => ({ id: row.id, prizeId: row.prize_id, storagePath: row.storage_path, url: row.url, alt: row.alt, sortOrder: row.sort_order }))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async removeUnusedPrizeImageObjects(prizeId: string, paths: readonly string[]) {
    const own = [...new Set(paths.filter((path) => path.startsWith(`prizes/${prizeId}/`)))];
    if (own.length === 0) return;
    const inUse = await this.usedPrizeImagePaths(own);
    const unused = own.filter((path) => !inUse.has(path));
    if (unused.length === 0) return;
    const res = await this.db.storage.from(PRIZE_IMAGE_BUCKET).remove(unused);
    if (res.error) throw new Error(`remove photo files: ${res.error.message}`);
  }

  async usedPrizeImagePaths(paths: readonly string[]) {
    const unique = [...new Set(paths)];
    if (unique.length === 0) return new Set<string>();
    const rows = check(await this.db.from("prize_images").select("storage_path").in("storage_path", unique), "load photos") as { storage_path: string }[];
    return new Set(rows.map((r) => r.storage_path));
  }

  async setPrizeDescription(prizeId: string, description: string) {
    // The column's check counts code points: cut there, never in the middle of an emoji.
    const res = await this.db.from("prizes").update({ description: [...description].slice(0, 2000).join("") }).eq("id", prizeId).select("id");
    if (res.error) throw new Error(`save description: ${res.error.message}`);
    if (!Array.isArray(res.data) || res.data.length !== 1) throw new Error("save description: that prize isn't there");
  }

  async prizeImageUrls(images: PrizeImage[]) {
    const out = new Map<string, string>();
    const stored = images.filter((i) => i.storagePath);
    if (stored.length > 0) {
      const res = await this.db.storage.from(PRIZE_IMAGE_BUCKET).createSignedUrls(
        [...new Set(stored.map((i) => i.storagePath!))],
        SIGNED_URL_SECONDS,
      );
      const byPath = new Map((res.data ?? []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
      for (const i of stored) {
        const url = byPath.get(i.storagePath!);
        if (url) out.set(i.id, url);
      }
    }
    for (const i of images) if (i.url) out.set(i.id, i.url);
    return out;
  }

  // ---------------------------------------------------------------------------
  // Redemptions
  // ---------------------------------------------------------------------------

  async listRequestRows(statuses?: readonly RedemptionStatus[]) {
    // Left embeds retain requests even if RLS hides a related record. Use person_id
    // explicitly because decided_by_person_id also references people.
    type Row = Pick<RedemptionRow,
      "id" | "status" | "decided_by" | "requested_at" | "prize_id" | "prize_name" | "option_label" | "answers" | "points" |
      "denomination_id" | "variant_id" | "value_cents" | "provider" | "provider_status" | "provider_ref" | "tremendous_product_id"
    > & {
      requester: Pick<PersonRow, "real_name" | "display_name"> | null;
      prize: Pick<PrizeRow, "type"> | null;
      denomination: DenominationRow | null;
    };
    const rows = await allRows<Row>("list request rows", () => {
      const query = this.db.from("redemptions")
        .select(`
          id, status, decided_by, requested_at, prize_id, prize_name, option_label, answers, points,
          denomination_id, variant_id, value_cents, provider, provider_status, provider_ref, tremendous_product_id,
          requester:people!person_id(real_name, display_name), prize:prizes!prize_id(type),
          denomination:prize_denominations!denomination_id(id, prize_id, value_cents, point_cost, is_active, sort_order, tremendous_product_id)
        `)
        .order("requested_at", { ascending: false }).order("id");
      return statuses ? query.in("status", statuses) : query;
    });
    return rows.map((r) => ({
      redemption: {
        id: r.id, status: r.status, decidedBy: r.decided_by, requestedAt: new Date(r.requested_at), prizeType: r.prize?.type,
        prizeName: r.prize_name, optionLabel: r.option_label, answers: toAnswers(r.answers), points: r.points,
        denominationId: r.denomination_id, variantId: r.variant_id, valueCents: r.value_cents,
        provider: r.provider, providerStatus: r.provider_status, providerRef: r.provider_ref, tremendousProductId: r.tremendous_product_id,
      },
      name: r.requester?.real_name ?? r.requester?.display_name ?? "Unknown",
      prize: r.prize ? {
        type: r.prize.type,
        denominations: r.denomination?.prize_id === r.prize_id ? [toDenomination(r.denomination)] : [],
      } : undefined,
    }));
  }

  async countRedemptions(statuses: readonly RedemptionStatus[]) {
    const res = await this.db.from("redemptions").select("id", { count: "exact", head: true }).in("status", statuses);
    if (res.error) throw new Error(`count requests: ${res.error.message}`);
    return res.count ?? 0;
  }

  async listRequestStates(statuses: readonly RedemptionStatus[]) {
    const states = await allRows<Pick<RedemptionRow, "status" | "provider" | "provider_status">>("list request states", () =>
      this.db.from("redemptions").select("status, provider, provider_status").in("status", statuses).order("id"),
    );
    return states.map(({ status, provider, provider_status }) => ({ status, provider, providerStatus: provider_status }));
  }

  async listRedemptions(query: RedemptionQuery = {}) {
    const out: Redemption[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      let q = this.db.from("redemptions").select("*").order("requested_at", { ascending: false }).order("id");
      if (query.ids) q = q.in("id", query.ids);
      if (query.personId) q = q.eq("person_id", query.personId);
      if (query.statuses) q = q.in("status", query.statuses);
      if (query.from) q = q.gte("requested_at", query.from.toISOString());
      const pageSize = query.limit ? Math.min(PAGE_SIZE, query.limit - out.length) : PAGE_SIZE;
      const rows = check(await q.range(offset, offset + pageSize - 1), "list redemptions") as RedemptionRow[];
      out.push(...rows.map(toRedemption));
      if (rows.length < pageSize || (query.limit && out.length >= query.limit)) break;
    }
    return out;
  }

  async getRedemption(id: string) {
    if (!UUID.test(id)) return null;
    const res = await this.db.from("redemptions").select("*").eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get redemption: ${res.error.message}`);
    return res.data ? toRedemption(res.data as RedemptionRow) : null;
  }

  async requestRedemption(input: NewRedemption) {
    // The same checkout function (any amount, answers); without a key nothing is replayed.
    const placed = rpcResult<{ created: boolean; redemption: RedemptionRow }>(
      await this.db.rpc("kudos_request_redemption", redemptionArgs(input)),
      "request redemption",
    );
    return toRedemption(placed.redemption);
  }

  async placeRedemption(input: NewRedemption & { requestKey: string }) {
    const placed = rpcResult<{ created: boolean; redemption: RedemptionRow; address_saved: boolean }>(
      await this.db.rpc("kudos_place_redemption", { ...redemptionArgs(input), p_save_address: input.saveAddress ?? false }),
      "request redemption",
    );
    return { redemption: toRedemption(placed.redemption), created: placed.created, addressSaved: placed.address_saved };
  }

  async transitionRedemption(input: RedemptionTransitionInput) {
    return toRedemption(
      rpcResult<RedemptionRow>(
        await this.db
          .rpc("transition_redemption", {
            p_redemption_id: input.redemptionId,
            p_to: input.to,
            p_actor: input.actor,
            p_note: input.note ?? null,
            p_tracking_url: input.trackingUrl ?? null,
            // Encrypted before it leaves the server (F29); never logged.
            p_gift_card_code: input.giftCardCode?.trim() ? sealGiftCode(input.giftCardCode.trim()) : null,
            p_provider_ref: input.providerRef ?? null,
          })
          .single(),
        "update redemption",
      ),
    );
  }

  async redeemRedemption(input: { redemptionId: string; actor: string; providerRef?: string | null }) {
    const done = rpcResult<{ redeemed: boolean; redemption: RedemptionRow }>(
      await this.db.rpc("redeem_redemption", { p_redemption_id: input.redemptionId, p_actor: input.actor, p_provider_ref: input.providerRef ?? null }),
      "mark redeemed",
    );
    return { redeemed: done.redeemed, redemption: toRedemption(done.redemption) };
  }

  async recordProviderAttempt(input: ProviderAttemptInput) {
    return toRedemption(
      rpcResult<RedemptionRow>(
        await this.db
          .rpc("record_redemption_provider", {
            p_redemption_id: input.redemptionId,
            p_provider: input.provider,
            p_status: input.status,
            p_provider_ref: input.providerRef,
            p_message: input.message,
          })
          .single(),
        "record fulfillment attempt",
      ),
    );
  }

  async claimProviderAttempt(input: { redemptionId: string; provider: ProviderAttemptInput["provider"]; expectedStatus: ProviderOrderStatus | null; message: string }) {
    return toRedemption(
      rpcResult<RedemptionRow>(
        await this.db
          .rpc("claim_redemption_provider", {
            p_redemption_id: input.redemptionId,
            p_provider: input.provider,
            p_expected_status: input.expectedStatus,
            p_message: input.message,
          })
          .single(),
        "claim fulfillment attempt",
      ),
    );
  }

  async getGiftCardCode(redemptionId: string) {
    const res = await this.db.from("redemption_codes").select("code").eq("redemption_id", redemptionId).maybeSingle();
    if (res.error) throw new Error(`get code: ${res.error.message}`);
    const stored = (res.data as { code: string } | null)?.code ?? null;
    // Plain text from before encryption still reads; a code no key opens throws (nothing shown).
    return stored ? openGiftCode(stored) : null;
  }

  async actOnRedemption(input: RedemptionActInput): Promise<RedemptionActResult> {
    const done = rpcResult<{ acted: boolean; redemption: RedemptionRow }>(
      await this.db.rpc("kudos_act_on_redemption", {
        p_redemption_id: input.redemptionId,
        p_action: input.action,
        p_actor: input.actor,
        p_actor_person_id: input.actorPersonId ?? null,
        p_note: input.note ?? null,
      }),
      "act on redemption",
    );
    return { acted: done.acted, redemption: toRedemption(done.redemption) };
  }

  async cancelRedemptionFor(input: { redemptionId: string; personId: string }): Promise<RedemptionCancelResult> {
    const done = rpcResult<{ cancelled: boolean; redemption: RedemptionRow }>(
      await this.db.rpc("kudos_cancel_redemption_for", { p_redemption_id: input.redemptionId, p_person_id: input.personId }),
      "cancel redemption",
    );
    return { cancelled: done.cancelled, redemption: toRedemption(done.redemption) };
  }

  async saveAdminMessage(message: RedemptionAdminMessage) {
    // One per channel: a repeat (a retried post) keeps the first.
    const res = await this.db
      .from("redemption_admin_messages")
      .upsert({ redemption_id: message.redemptionId, channel: message.channel, ts: message.ts }, { onConflict: "redemption_id,channel", ignoreDuplicates: true });
    if (res.error) throw new Error(`save admin message: ${res.error.message}`);
  }

  async listAdminMessages(redemptionId: string) {
    const rows = check(
      await this.db.from("redemption_admin_messages").select("redemption_id, channel, ts").eq("redemption_id", redemptionId).order("created_at").limit(500),
      "list admin messages",
    ) as { redemption_id: string; channel: string; ts: string }[];
    return rows.map((r) => ({ redemptionId: r.redemption_id, channel: r.channel, ts: r.ts }));
  }

  async releaseLowBalanceAlert(claimedAt: Date) {
    // Compare-and-clear: a newer alert (another drop since) keeps its timestamp. The database
    // stores the claim to the millisecond, so it compares exactly.
    const res = await this.db
      .from("settings")
      .update({ low_balance_alerted_at: null })
      .eq("id", true)
      .eq("low_balance_alerted_at", claimedAt.toISOString());
    if (res.error) throw new Error(`release low balance alert: ${res.error.message}`);
  }

  async checkLowBalance(balance: number): Promise<LowBalanceReading> {
    const done = rpcResult<{ result: LowBalanceCheck; alerted_at: string | null }>(
      await this.db.rpc("kudos_low_balance_check", { p_balance: balance }),
      "check low balance",
    );
    return { check: done.result, claimedAt: date(done.alerted_at) };
  }
  // ---------------------------------------------------------------------------
  // Premium gift shelf (RLS: admins only)
  // ---------------------------------------------------------------------------

  async listPrizeSourcing() {
    return (await allRows<SourcingRow>("list gift sourcing", () => this.db.from("prize_sourcing").select("*").order("prize_id"))).map(toSourcing);
  }

  async getPrizeSourcing(prizeId: string) {
    const row = check(await this.db.from("prize_sourcing").select("*").eq("prize_id", prizeId).limit(1), "read gift sourcing") as SourcingRow[];
    return row[0] ? toSourcing(row[0]) : null;
  }

  async savePrizeSourcing(input: PrizeSourcingInput) {
    const row = {
      prize_id: input.prizeId,
      buy_url: input.buyUrl,
      supplier: input.supplier,
      ...(input.backupBuyUrl === undefined ? {} : { backup_buy_url: input.backupBuyUrl, backup_supplier: input.backupSupplier ?? null }),
      buy_note: input.buyNote,
      tier: input.tier,
      compare_coins: input.compareCoins,
      notes: input.notes,
      updated_by: input.actor,
    };
    return toSourcing(check(await this.db.from("prize_sourcing").upsert(row, { onConflict: "prize_id" }).select("*").single(), "save gift sourcing") as SourcingRow);
  }

  async setGiftPoints(input: { prizeId: string; points: number; reason: string | null; actor: string }) {
    rpcResult<number>(
      await this.db.rpc("kudos_set_gift_points", { p_prize_id: input.prizeId, p_points: input.points, p_reason: input.reason, p_actor: input.actor }),
      "set gift points",
    );
  }

  async setRegularCost(input: { prizeId: string; cents: number | null; actor: string }) {
    const done = rpcResult<{ changed: boolean }>(
      await this.db.rpc("kudos_set_regular_cost", { p_prize_id: input.prizeId, p_cents: input.cents, p_actor: input.actor }),
      "set regular cost",
    );
    return { changed: done.changed === true };
  }


  async setPrizeSale(prizeId: string, sale: { salePointCost: number | null; saleEndsAt: Date | null }) {
    const patch = { sale_point_cost: sale.salePointCost, sale_ends_at: sale.salePointCost === null ? null : (sale.saleEndsAt?.toISOString() ?? null) };
    check(await this.db.from("prizes").update(patch).eq("id", prizeId).select("id").single(), "set gift sale");
  }

  async recordPriceCheck(input: PriceCheckInput): Promise<PriceCheckResult> {
    const done = rpcResult<{ check: PriceCheckRow; review: PriceReviewRow | null; hidden: boolean }>(
      await this.db.rpc("kudos_record_price_check", {
        p_prize_id: input.prizeId,
        p_observed_cents: input.observedCents,
        p_regular_cents: input.regularCents,
        p_stock_status: input.stockStatus,
        p_on_sale: input.onSale,
        p_source: input.source,
        p_checked_by: input.checkedBy,
        p_actor: input.actor,
        p_note: input.note,
      }),
      "record price check",
    );
    return { check: toPriceCheck(done.check), review: done.review ? toPriceReview(done.review) : null, hidden: done.hidden === true };
  }

  async recordBotPriceCheck(input: BotPriceCheckInput): Promise<BotPriceCheckResult> {
    const done = rpcResult<{ check: PriceCheckRow; review: PriceReviewRow | null; hidden: boolean; shipping_changed: boolean }>(
      await this.db.rpc("kudos_record_bot_check", {
        p_prize_id: input.prizeId,
        p_result: input.result,
        p_observed_cents: input.observedCents,
        p_regular_cents: input.regularCents,
        p_stock_status: input.stockStatus,
        p_on_sale: input.onSale,
        p_shipping_cents: input.shippingCents,
        p_source: input.source,
        p_note: input.note,
      }),
      "record bot price check",
    );
    return { check: toPriceCheck(done.check), review: done.review ? toPriceReview(done.review) : null, hidden: done.hidden === true, shippingChanged: done.shipping_changed === true };
  }

  async ackShippingChange(input: { prizeId: string; seenCents: number; actor: string }) {
    return (
      rpcResult<boolean>(await this.db.rpc("kudos_ack_shipping_change", { p_prize_id: input.prizeId, p_seen_cents: input.seenCents, p_actor: input.actor }), "clear shipping change") === true
    );
  }

  async listPriceChecks(query: { prizeId?: string; limit?: number } = {}) {
    let q = this.db.from("prize_price_checks").select("*").order("checked_at", { ascending: false }).order("id");
    if (query.prizeId) q = q.eq("prize_id", query.prizeId);
    return (check(await q.limit(Math.min(query.limit ?? 50, PAGE_SIZE)), "list price checks") as PriceCheckRow[]).map(toPriceCheck);
  }

  async listPriceReviews(query: { statuses?: PriceReviewStatus[]; prizeId?: string } = {}) {
    const rows = await allRows<PriceReviewRow>("list price reviews", () => {
      let q = this.db.from("prize_price_reviews").select("*").order("created_at", { ascending: false }).order("id");
      if (query.statuses) q = q.in("status", query.statuses);
      if (query.prizeId) q = q.eq("prize_id", query.prizeId);
      return q;
    });
    return rows.map(toPriceReview);
  }

  async decidePriceReview(input: { reviewId: string; accept: boolean; actor: string }) {
    const done = rpcResult<{ decided: boolean; review: PriceReviewRow }>(
      await this.db.rpc("kudos_decide_price_review", { p_review_id: input.reviewId, p_accept: input.accept, p_actor: input.actor }),
      "decide price review",
    );
    return { decided: done.decided, review: toPriceReview(done.review) };
  }

  async listGiftOrders(query: { redemptionIds?: string[]; directGiftIds?: string[] } = {}) {
    if ((query.redemptionIds && query.redemptionIds.length === 0) || (query.directGiftIds && query.directGiftIds.length === 0)) return [];
    const rows = await allRows<GiftOrderRow>("list gift orders", () => {
      let q = this.db.from("gift_orders").select("*").order("ordered_at", { ascending: false }).order("id");
      if (query.redemptionIds) q = q.in("redemption_id", query.redemptionIds);
      if (query.directGiftIds) q = q.in("direct_gift_id", query.directGiftIds);
      return q;
    });
    return rows.map(toGiftOrder);
  }

  async claimOrder(input: OrderRef & { actor: string; actorPersonId: string | null }) {
    const done = rpcResult<{ claimed: boolean; claim: OrderClaimRow }>(
      await this.db.rpc("kudos_claim_order", { p_kind: input.kind, p_id: input.id, p_actor: input.actor, p_actor_person_id: input.actorPersonId }),
      "claim order",
    );
    return { claimed: done.claimed, claim: toOrderClaim(done.claim) };
  }

  async releaseOrder(input: OrderRef & { actor: string; actorIsAdmin: boolean; nothingBought: boolean }) {
    return rpcResult<{ released: boolean }>(
      await this.db.rpc("kudos_release_order", {
        p_kind: input.kind,
        p_id: input.id,
        p_actor: input.actor,
        p_actor_is_admin: input.actorIsAdmin,
        p_nothing_bought: input.nothingBought,
      }),
      "release order",
    );
  }

  async listOrderClaims(ids: { redemptionIds: string[]; directGiftIds: string[] }) {
    const rows = await this.forOrders<OrderClaimRow>("list order claims", "kudos_order_claims", "id, redemption_id, direct_gift_id, claimed_by, claimed_by_person_id, claimed_at", ids, "released_at");
    return rows.map(toOrderClaim);
  }

  async recordPurchase(input: PurchaseInput): Promise<PurchaseResult> {
    const done = rpcResult<{ ordered: boolean; recorded: boolean; order?: GiftOrderRow; over_cents?: number; row: unknown }>(
      await this.db.rpc("kudos_record_purchase", {
        p_kind: input.kind,
        p_id: input.id,
        p_retailer: input.retailer,
        p_order_number: input.orderNumber,
        p_actual_paid_cents: input.actualPaidCents,
        p_over_price_ok: input.overPriceOk,
        p_token: input.token,
        p_actor: input.actor,
      }),
      "record purchase",
    );
    return { ordered: done.ordered, recorded: done.recorded, order: done.order ? toGiftOrder(done.order) : null, overCents: done.over_cents ?? null, ...orderRow(input.kind, done.row) };
  }

  async shipOrder(input: ShipOrderInput) {
    const done = rpcResult<{ shipped: boolean; row: unknown }>(
      await this.db.rpc("kudos_ship_order", {
        p_kind: input.kind,
        p_id: input.id,
        p_carrier: input.carrier,
        p_tracking_number: input.trackingNumber,
        p_tracking_url: input.trackingUrl,
        p_actor: input.actor,
      }),
      "ship order",
    );
    return { shipped: done.shipped, ...orderRow(input.kind, done.row) };
  }

  async statusLink(input: OrderRef & { token: string; replace: boolean; personId: string | null }) {
    const res = await this.db.rpc("kudos_status_link", { p_kind: input.kind, p_id: input.id, p_token: input.token, p_replace: input.replace, p_person_id: input.personId });
    if (res.error) throw new Error(`status link: ${res.error.message}`);
    return (res.data as string | null) ?? null;
  }

  /** Rows of an order-keyed table for these requests and gifts (two short reads: `in` lists stay in the URL's limit). */
  private async forOrders<T>(what: string, table: string, columns: string, ids: { redemptionIds: string[]; directGiftIds: string[] }, open?: string): Promise<T[]> {
    const out: T[] = [];
    for (const [column, all] of [["redemption_id", ids.redemptionIds], ["direct_gift_id", ids.directGiftIds]] as const) {
      for (let i = 0; i < all.length; i += 100) {
        const part = all.slice(i, i + 100);
        out.push(
          ...(await allRows<T>(what, () => {
            const q = this.db.from(table).select(columns).in(column, part).order("id");
            return open ? q.is(open, null) : q;
          })),
        );
      }
    }
    return out;
  }

  async listStatusLinks(ids: { redemptionIds: string[]; directGiftIds: string[] }) {
    const rows = await this.forOrders<OrderTargetRow & { token: string }>("list status links", "kudos_status_links", "redemption_id, direct_gift_id, token", ids, "revoked_at");
    return new Map(rows.map((r) => [(r.redemption_id ?? r.direct_gift_id)!, r.token]));
  }

  async getPublicStatus(tokenHash: string): Promise<PublicOrderStatus | null> {
    const res = await this.db.rpc("kudos_status_by_hash", { p_token_hash: tokenHash });
    if (res.error) throw new Error(`read order status: ${res.error.message}`);
    const r = res.data as Record<"first_name" | "item" | "ordered_at" | "shipped_at" | "delivered_at" | "tracking_url" | "tracking_number" | "tracking_carrier", string | null> | null;
    if (!r) return null;
    return {
      firstName: r.first_name ?? "",
      item: r.item ?? "",
      orderedAt: date(r.ordered_at),
      shippedAt: date(r.shipped_at),
      deliveredAt: date(r.delivered_at),
      trackingUrl: r.tracking_url,
      trackingNumber: r.tracking_number,
      trackingCarrier: r.tracking_carrier,
    };
  }

  async claimOrderDm(input: OrderRef & { stage: OrderDmStage; retry: boolean }) {
    const res = await this.db.rpc("kudos_claim_order_dm", { p_kind: input.kind, p_id: input.id, p_stage: input.stage, p_retry: input.retry });
    if (res.error) throw new Error(`claim order DM: ${res.error.message}`);
    return (res.data as string | null) ?? null;
  }

  async finishOrderDm(attempt: string, problem: string | null) {
    const res = await this.db.rpc("kudos_finish_order_dm", { p_attempt: attempt, p_problem: problem });
    if (res.error) throw new Error(`finish order DM: ${res.error.message}`);
  }

  async listOrderDms(ids: { redemptionIds: string[]; directGiftIds: string[] }): Promise<OrderDm[]> {
    const rows = await this.forOrders<OrderTargetRow & { stage: OrderDmStage; claimed_at: string; sent_at: string | null; problem: string | null }>(
      "list order DMs", "kudos_order_dms", "redemption_id, direct_gift_id, stage, claimed_at, sent_at, problem", ids,
    );
    return rows.map((r) => ({ redemptionId: r.redemption_id, directGiftId: r.direct_gift_id, stage: r.stage, claimedAt: new Date(r.claimed_at), sentAt: date(r.sent_at), problem: r.problem }));
  }

  // ---------------------------------------------------------------------------
  // Saved addresses and address reviews
  // ---------------------------------------------------------------------------

  async getSavedAddress(personId: string) {
    const rows = check(await this.db.from("kudos_saved_addresses").select("*").eq("person_id", personId).limit(1), "read saved address") as SavedAddressRow[];
    return rows[0] ? toSavedAddress(rows[0]) : null;
  }

  async saveMyAddress(input: { personId: string; delivery: ConfirmedDelivery }) {
    return toSavedAddress(rpcResult<SavedAddressRow>(await this.db.rpc("kudos_save_my_address", { p_person_id: input.personId, p_delivery: deliveryArg(input.delivery) }), "save address"));
  }

  async startAddressCheck(input: { checkedBy: string; wantsGoogle: boolean; perMinute: number; perDay: number }) {
    return rpcResult<{ id: string; google: boolean }>(
      await this.db.rpc("kudos_start_address_check", { p_checked_by: input.checkedBy, p_wants_google: input.wantsGoogle, p_per_minute: input.perMinute, p_per_day: input.perDay }),
      "start address check",
    );
  }

  async finishAddressCheck(input: Pick<AddressCheck, "id" | "enteredHash" | "enteredStatus" | "suggestedHash">) {
    const res = await this.db
      .from("kudos_address_checks")
      .update({ entered_hash: input.enteredHash, entered_status: input.enteredStatus, suggested_hash: input.suggestedHash })
      .eq("id", input.id);
    if (res.error) throw new Error(`finish address check: ${res.error.message}`);
  }

  async getAddressCheck(id: string): Promise<AddressCheck | null> {
    if (!UUID.test(id)) return null;
    const rows = check(await this.db.from("kudos_address_checks").select("id, checked_by, entered_hash, entered_status, suggested_hash, created_at").eq("id", id).limit(1), "read address check") as {
      id: string;
      checked_by: string;
      entered_hash: string;
      entered_status: AddressValidation;
      suggested_hash: string | null;
      created_at: string;
    }[];
    const r = rows[0];
    return r ? { id: r.id, checkedBy: r.checked_by, enteredHash: r.entered_hash, enteredStatus: r.entered_status, suggestedHash: r.suggested_hash, createdAt: new Date(r.created_at) } : null;
  }

  // ---------------------------------------------------------------------------
  // Direct gifts (RLS: admins read; writes through the service-role functions)
  // ---------------------------------------------------------------------------

  async listDirectGifts(query: { statuses?: DirectGiftStatus[]; ids?: string[]; personId?: string } = {}) {
    const rows = await allRows<DirectGiftRow>("list direct gifts", () => {
      let q = this.db.from("direct_gifts").select("*").order("created_at", { ascending: false }).order("id");
      if (query.statuses) q = q.in("status", query.statuses);
      if (query.ids) q = q.in("id", query.ids);
      if (query.personId) q = q.eq("person_id", query.personId);
      return q;
    });
    return rows.map(toDirectGift);
  }

  async getDirectGift(id: string) {
    if (!UUID.test(id)) return null;
    const rows = check(await this.db.from("direct_gifts").select("*").eq("id", id).limit(1), "read direct gift") as DirectGiftRow[];
    return rows[0] ? toDirectGift(rows[0]) : null;
  }

  async createDirectGift(input: DirectGiftInput) {
    const done = rpcResult<{ created: boolean; gift: DirectGiftRow }>(
      await this.db.rpc("kudos_create_direct_gift", {
        p_person_id: input.personId,
        p_prize_id: input.prizeId,
        p_shipping: deliveryArg(input.shipping),
        p_note: input.note,
        p_actor: input.actor,
        p_actor_person_id: input.actorPersonId,
        p_request_key: input.requestKey,
      }),
      "create direct gift",
    );
    return { created: done.created, gift: toDirectGift(done.gift) };
  }

  async confirmGiftDelivery(input: { giftId: string; personId: string; delivery: ConfirmedDelivery; saveAddress: boolean }) {
    const done = rpcResult<{ confirmed: boolean; saved: boolean; gift: DirectGiftRow }>(
      await this.db.rpc("kudos_confirm_gift_delivery", {
        p_gift_id: input.giftId,
        p_person_id: input.personId,
        p_delivery: deliveryArg(input.delivery),
        p_save_address: input.saveAddress,
      }),
      "confirm gift delivery",
    );
    return { confirmed: done.confirmed, addressSaved: done.saved, gift: toDirectGift(done.gift) };
  }

  async finishDirectGift(input: { giftId: string; to: "delivered" | "cancelled"; actor: string }) {
    const done = rpcResult<{ changed: boolean; gift: DirectGiftRow }>(
      await this.db.rpc("kudos_finish_direct_gift", { p_gift_id: input.giftId, p_to: input.to, p_actor: input.actor }),
      "finish direct gift",
    );
    return { changed: done.changed, gift: toDirectGift(done.gift) };
  }

  // ---------------------------------------------------------------------------
  // Kudos types (RLS: signed-in teammates read, admins write)
  // ---------------------------------------------------------------------------

  async listKudosTypes(options: { includeInactive?: boolean } = {}) {
    const rows = await allRows<KudosTypeRow>("list kudos types", () => {
      const q = this.db.from("kudos_types").select(KUDOS_TYPE_SELECT).order("sort_order").order("title").order("id");
      return options.includeInactive ? q : q.eq("is_active", true);
    });
    return rows.map(toKudosType);
  }

  async getKudosType(id: string) {
    // An id from a Slack payload may be anything; only a uuid can match (and PostgREST refuses the rest).
    if (!UUID.test(id)) return null;
    const rows = check(await this.db.from("kudos_types").select(KUDOS_TYPE_SELECT).eq("id", id).limit(1), "read kudos type") as KudosTypeRow[];
    return rows[0] ? toKudosType(rows[0]) : null;
  }

  /** The type and its messages in one transaction (kudos_save_type(); the caller's RLS applies). */
  async saveKudosType(id: string | null, input: KudosTypeSave) {
    const type: Record<string, unknown> = {
      title: input.title.trim(),
      color: input.color,
      permission: input.permission,
      is_active: input.isActive,
      emoji: input.emoji.trim(),
      gif_keywords: input.gifKeywords.trim(),
    };
    if (input.image) {
      type.image_path = input.image.path;
      type.image_url = input.image.url;
    }
    if (!id) type.created_by = input.actor;
    const saved = rpcResult<{ id: string }>(await this.db.rpc("kudos_save_type", { p_id: id, p_type: type, p_messages: input.messages.map((m) => m.trim()) }), "save kudos type");
    const row = await this.getKudosType(saved.id);
    if (!row) throw new Error("save kudos type: not found after saving");
    return row;
  }

  async uploadKudosTypeImage(path: string, data: Blob, contentType: string) {
    const res = await this.db.storage.from(KUDOS_TYPE_IMAGE_BUCKET).upload(path, data, { contentType, upsert: false });
    if (res.error) throw new Error(`upload kudos type image: ${res.error.message}`);
  }

  kudosTypeImageUrl(type: Pick<KudosType, "imagePath" | "imageUrl">) {
    if (type.imageUrl) return type.imageUrl;
    if (!type.imagePath) return null;
    return this.db.storage.from(KUDOS_TYPE_IMAGE_BUCKET).getPublicUrl(type.imagePath).data.publicUrl;
  }

  async setKudosType(input: { kudosId: string; typeId: string; giverId: string }) {
    const done = rpcResult<{ set: boolean }>(
      await this.db.rpc("kudos_set_type", { p_kudos_id: input.kudosId, p_type_id: input.typeId, p_giver_id: input.giverId }),
      "set kudos type",
    );
    return { set: done.set === true };
  }

  async setKudosGif(input: { kudosId: string; giverId: string; gif: KudosGif }) {
    const g = input.gif;
    const done = rpcResult<{ set: boolean }>(
      await this.db.rpc("kudos_set_gif", {
        p_kudos_id: input.kudosId,
        p_giver_id: input.giverId,
        p_provider: g.provider,
        p_id: g.id,
        p_url: g.url,
        p_preview_url: g.previewUrl,
        p_alt: g.alt,
      }),
      "set kudos GIF",
    );
    return { set: done.set === true };
  }

  // Curated GIFs (kudos_type_gifs: members read, admins write; kudos_announcement_gifs: admins)

  private gifTable(owner: GifOwner) {
    return owner.kind === "type" ? "kudos_type_gifs" : "kudos_announcement_gifs";
  }

  private gifQuery(owner: GifOwner) {
    const q = this.db.from(this.gifTable(owner)).select("*");
    return owner.kind === "type" ? q.eq("type_id", owner.typeId) : q;
  }

  async listCuratedGifs(owner: GifOwner, options: { includeInactive?: boolean } = {}) {
    if (owner.kind === "type" && !UUID.test(owner.typeId)) return [];
    let q = this.gifQuery(owner).order("sort_order").order("id");
    if (!options.includeInactive) q = q.eq("is_active", true);
    return (check(await q, "list curated GIFs") as CuratedGifRow[]).map(toCuratedGif);
  }

  async curatedGifCounts() {
    const rows = await allRows<{ type_id: string; id: string }>("count curated GIFs", () => this.db.from("kudos_type_gifs").select("id, type_id").order("id"));
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.type_id, (counts.get(r.type_id) ?? 0) + 1);
    return counts;
  }

  async addCuratedGif(owner: GifOwner, input: { imagePath: string | null; imageUrl: string | null; alt: string; actor: string }) {
    const last = check(await this.gifQuery(owner).order("sort_order", { ascending: false }).limit(1), "read curated GIF order") as CuratedGifRow[];
    const row: Record<string, unknown> = {
      image_path: input.imagePath,
      image_url: input.imageUrl,
      alt: input.alt.trim(),
      sort_order: (last[0]?.sort_order ?? -1) + 1,
      created_by: input.actor,
    };
    if (owner.kind === "type") row.type_id = owner.typeId;
    return toCuratedGif(check(await this.db.from(this.gifTable(owner)).insert(row).select("*").single(), "add curated GIF") as CuratedGifRow);
  }

  async updateCuratedGif(owner: GifOwner, id: string, patch: { alt?: string; isActive?: boolean }) {
    const row: Record<string, unknown> = {};
    if (patch.alt !== undefined) row.alt = patch.alt.trim();
    if (patch.isActive !== undefined) row.is_active = patch.isActive;
    let q = this.db.from(this.gifTable(owner)).update(row).eq("id", id);
    if (owner.kind === "type") q = q.eq("type_id", owner.typeId);
    const rows = check(await q.select("*"), "update curated GIF") as CuratedGifRow[];
    if (!rows[0]) throw new Error("That GIF isn't there anymore");
    return toCuratedGif(rows[0]);
  }

  async removeCuratedGif(owner: GifOwner, id: string) {
    // The row only: a kudos posted with this GIF keeps its URL, so the stored file stays.
    let q = this.db.from(this.gifTable(owner)).delete().eq("id", id);
    if (owner.kind === "type") q = q.eq("type_id", owner.typeId);
    check(await q.select("id"), "remove curated GIF");
  }

  async reorderCuratedGifs(owner: GifOwner, ids: string[]) {
    const mine = await this.listCuratedGifs(owner, { includeInactive: true });
    if (ids.length !== mine.length || new Set(ids).size !== ids.length || !ids.every((id) => mine.some((g) => g.id === id))) {
      throw new Error("Reorder needs exactly this list's GIFs");
    }
    for (const [i, id] of ids.entries()) {
      let q = this.db.from(this.gifTable(owner)).update({ sort_order: i }).eq("id", id);
      if (owner.kind === "type") q = q.eq("type_id", owner.typeId);
      check(await q.select("id"), "reorder curated GIFs");
    }
  }

  curatedGifUrl(gif: Pick<CuratedGif, "imagePath" | "imageUrl">) {
    return this.kudosTypeImageUrl({ imagePath: gif.imagePath, imageUrl: gif.imageUrl });
  }

  async getGifSettings() {
    const res = await this.db.from("kudos_gif_settings").select("*").eq("id", true).maybeSingle();
    // A read error throws (callers fail closed: no GIFs), never "everything on".
    if (res.error) throw new Error(`read GIF settings: ${res.error.message}`);
    // No row (not there yet, or a member's session that can't see it): the defaults.
    return res.data ? toGifSettings(res.data as GifSettingsRow) : defaultGifSettings();
  }

  async saveGifSettings(patch: Partial<Omit<GifSettings, "lastAnnouncementGifId">>) {
    const row: Record<string, unknown> = {};
    if (patch.gifsEnabled !== undefined) row.gifs_enabled = patch.gifsEnabled;
    if (patch.matchMessage !== undefined) row.match_message = patch.matchMessage;
    for (const [kind, on] of Object.entries(patch.announce ?? {})) row[`announce_${kind}`] = on;
    const rows = check(await this.db.from("kudos_gif_settings").update(row).eq("id", true).select("*"), "save GIF settings") as GifSettingsRow[];
    if (!rows[0]) throw new Error("save GIF settings: only Kudos admins can change them");
    return toGifSettings(rows[0]);
  }

  async setLastAnnouncementGif(id: string | null) {
    check(await this.db.from("kudos_gif_settings").update({ last_announcement_gif_id: id }).eq("id", true).select("id"), "remember announcement GIF");
  }

  async findKudosByCardToken(token: string) {
    if (!/^[0-9a-f]{32}$/.test(token)) return null;
    const res = await this.db.from("kudos").select("*, kudos_recipients(person_id)").eq("card_token", token).maybeSingle();
    if (res.error) throw new Error(`find kudos card: ${res.error.message}`);
    return res.data ? toKudos(res.data as KudosRow) : null;
  }

  // ---------------------------------------------------------------------------
  // Surveys
  // ---------------------------------------------------------------------------

  async getSurveysConfig(): Promise<SurveysConfig> {
    const res = await this.db.rpc("kudos_surveys_config").single();
    // PGRST116: no row (not a member; see below).
    if (res.error && (res.error as { code?: string }).code !== "PGRST116") throw new Error(`surveys config: ${res.error.message}`);
    const row = (res.error ? null : res.data) as { surveys_enabled: boolean; survey_min_responses: number } | null;
    // No row: not a member (the function answers members only), so no surveys.
    if (!row) return { surveysEnabled: false, minResponses: 3 };
    return { surveysEnabled: row.surveys_enabled, minResponses: Math.max(3, row.survey_min_responses) };
  }

  async listSurveys(query: { statuses?: SurveyStatus[]; ids?: string[] } = {}) {
    if (query.ids && query.ids.length === 0) return [];
    const rows = await allRows<SurveyRow>("list surveys", () => {
      let q = this.db.from("kudos_surveys").select(SURVEY_SELECT).order("created_at", { ascending: false }).order("id", { ascending: false });
      if (query.statuses) q = q.in("status", query.statuses);
      if (query.ids) q = q.in("id", query.ids);
      return q;
    });
    return rows.map(toSurvey);
  }

  async getSurvey(id: string) {
    if (!UUID.test(id)) return null;
    const res = await this.db.from("kudos_surveys").select(SURVEY_SELECT).eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get survey: ${res.error.message}`);
    return res.data ? toSurvey(res.data as SurveyRow) : null;
  }

  async saveSurvey(id: string | null, input: SurveyInput) {
    return rpcResult<string>(await this.db.rpc("kudos_save_survey", { p_id: id, p: surveyArgs(input) }), "save survey");
  }

  async setSurveyStatus(id: string, status: Exclude<SurveyStatus, "draft">) {
    const res = rpcResult<{ changed: boolean }>(await this.db.rpc("kudos_set_survey_status", { p_id: id, p_status: status }), "survey status");
    return { changed: res.changed === true };
  }

  async listSurveyRounds(query: SurveyRoundQuery = {}) {
    if ((query.ids && query.ids.length === 0) || (query.surveyIds && query.surveyIds.length === 0)) return [];
    const build = () => {
      let q = this.db
        .from("kudos_survey_rounds")
        .select("*")
        .order("opens_at", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
      if (query.ids) q = q.in("id", query.ids);
      if (query.surveyIds) q = q.in("survey_id", query.surveyIds);
      if (query.unclosed) q = q.is("closed_at", null);
      return q;
    };
    const rows =
      query.limit !== undefined
        ? (check(await build().range(0, Math.max(0, query.limit - 1)), "list survey rounds") as SurveyRoundRow[])
        : await allRows<SurveyRoundRow>("list survey rounds", build);
    return rows.map(toSurveyRound);
  }

  async getSurveyRound(id: string) {
    if (!UUID.test(id)) return null;
    const res = await this.db.from("kudos_survey_rounds").select("*").eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get survey round: ${res.error.message}`);
    return res.data ? toSurveyRound(res.data as SurveyRoundRow) : null;
  }

  async openSurveyRound(input: { surveyId: string; roundKey: string; personId: string | null; opensAt: Date; closesAt: Date }) {
    // One insert: of two runs at once, one adds it and the other gets nothing back (then reads it).
    const res = await this.db
      .from("kudos_survey_rounds")
      .upsert(
        { survey_id: input.surveyId, round_key: input.roundKey, person_id: input.personId, opens_at: input.opensAt.toISOString(), closes_at: input.closesAt.toISOString() },
        { onConflict: "survey_id,round_key", ignoreDuplicates: true },
      )
      .select("*");
    if (res.error) throw new Error(`open survey round: ${res.error.message}`);
    const made = (res.data ?? []) as SurveyRoundRow[];
    if (made.length === 1) return { created: true, round: toSurveyRound(made[0]!) };
    const existing = check(
      await this.db.from("kudos_survey_rounds").select("*").eq("survey_id", input.surveyId).eq("round_key", input.roundKey).single(),
      "read survey round",
    ) as SurveyRoundRow;
    return { created: false, round: toSurveyRound(existing) };
  }

  async closeSurveyRound(roundId: string) {
    const res = await this.db.rpc("kudos_close_survey_round", { p_round_id: roundId });
    if (res.error) {
      if (res.error.code === "P0001") throw new PointsRuleError(res.error.message);
      throw new Error(`close survey round: ${res.error.message}`);
    }
    return res.data === true;
  }

  async claimSurveyReminder(roundId: string, at: Date) {
    const res = await this.db.from("kudos_survey_rounds").update({ reminded_at: at.toISOString() }).eq("id", roundId).is("reminded_at", null).select("id");
    if (res.error) throw new Error(`claim survey reminder: ${res.error.message}`);
    return (res.data ?? []).length === 1;
  }

  async releaseSurveyReminder(roundId: string, at: Date) {
    const res = await this.db.from("kudos_survey_rounds").update({ reminded_at: null }).eq("id", roundId).eq("reminded_at", at.toISOString());
    if (res.error) throw new Error(`release survey reminder: ${res.error.message}`);
  }

  async listSurveyInvites(query: { roundIds?: string[]; personId?: string }) {
    if (query.roundIds && query.roundIds.length === 0) return [];
    const rows = await allRows<SurveyInviteRow>("list survey invites", () => {
      let q = this.db.from("kudos_survey_invites").select("*").order("round_id").order("person_id");
      if (query.roundIds) q = q.in("round_id", query.roundIds);
      if (query.personId) q = q.eq("person_id", query.personId);
      return q;
    });
    return rows.map(
      (r): SurveyInvite => ({ roundId: r.round_id, personId: r.person_id, dmChannel: r.dm_channel, dmTs: r.dm_ts, invitedAt: new Date(r.invited_at) }),
    );
  }

  async inviteToSurveyRound(roundId: string, personId: string) {
    const res = await this.db
      .from("kudos_survey_invites")
      .upsert({ round_id: roundId, person_id: personId }, { onConflict: "round_id,person_id", ignoreDuplicates: true })
      .select("round_id");
    if (res.error) throw new Error(`invite to survey: ${res.error.message}`);
    return (res.data ?? []).length === 1;
  }

  async setSurveyInviteMessage(input: { roundId: string; personId: string; channel: string; ts: string }) {
    const res = await this.db
      .from("kudos_survey_invites")
      .update({ dm_channel: input.channel, dm_ts: input.ts })
      .eq("round_id", input.roundId)
      .eq("person_id", input.personId);
    if (res.error) throw new Error(`save survey DM: ${res.error.message}`);
  }

  async reclaimSurveyInvite(input: { roundId: string; personId: string; olderThan: Date; at: Date }) {
    // One conditional update: of two runs at once, only one moves invited_at.
    const res = await this.db
      .from("kudos_survey_invites")
      .update({ invited_at: input.at.toISOString() })
      .eq("round_id", input.roundId)
      .eq("person_id", input.personId)
      .is("dm_ts", null)
      .lt("invited_at", input.olderThan.toISOString())
      .select("round_id");
    if (res.error) throw new Error(`reclaim survey invite: ${res.error.message}`);
    return (res.data ?? []).length === 1;
  }

  async listSurveyCompletions(query: { roundIds?: string[]; personId?: string }) {
    if (query.roundIds && query.roundIds.length === 0) return [];
    const rows = await allRows<SurveyCompletionRow>("list survey completions", () => {
      let q = this.db.from("kudos_survey_completions").select("round_id, person_id, completed_at").order("round_id").order("person_id");
      if (query.roundIds) q = q.in("round_id", query.roundIds);
      if (query.personId) q = q.eq("person_id", query.personId);
      return q;
    });
    return rows.map((r): SurveyCompletion => ({ roundId: r.round_id, personId: r.person_id, completedAt: new Date(r.completed_at) }));
  }

  async submitSurveyResponse(input: SurveySubmission): Promise<SurveySubmitResult> {
    const res = await this.db.rpc("kudos_submit_survey_response", {
      p_round: input.roundId,
      p_person: input.personId,
      p_answers: input.answers,
      p_key: input.requestKey,
    });
    if (res.error) {
      // The function's own reasons name a question's number, never an answer. Anything else is
      // reported by its code only, so an answer can never reach a log through an error message.
      if (res.error.code === "P0001") throw new PointsRuleError(res.error.message);
      throw new Error(`submit survey failed (${res.error.code ?? "unknown"})`);
    }
    const data = (res.data ?? {}) as { submitted?: boolean; rewardPoints?: number };
    return { submitted: data.submitted === true, rewardPoints: Number(data.rewardPoints ?? 0) };
  }

  async surveyResults(roundId: string): Promise<SurveyResults> {
    return toSurveyResults(rpcResult<Record<string, unknown>>(await this.db.rpc("kudos_survey_results", { p_round: roundId }), "survey results"));
  }

  // ---------------------------------------------------------------------------
  // Groups, spot awards and challenges
  // ---------------------------------------------------------------------------

  async listGroups() {
    const rows = await allRows<GroupRow>("list groups", () => this.db.from("kudos_groups").select("*, kudos_group_members(person_id)").order("name").order("id"));
    return rows.map(toGroup);
  }

  async saveGroup(id: string | null, input: GroupInput) {
    const p = { name: input.name, ...(input.memberIds !== undefined ? { memberIds: input.memberIds } : {}), ...(input.actor ? { actor: input.actor } : {}) };
    return rpcResult<string>(await this.db.rpc("kudos_save_group", { p_id: id, p }), "save group");
  }

  async deleteGroup(id: string) {
    const res = await this.db.rpc("kudos_delete_group", { p_id: id });
    if (res.error) {
      if (res.error.code === "P0001") throw new PointsRuleError(res.error.message);
      throw new Error(`delete group: ${res.error.message}`);
    }
  }

  async listAwards(options: { includeArchived?: boolean } = {}) {
    const rows = await allRows<AwardRow>("list awards", () => {
      let q = this.db.from("kudos_awards").select("*, kudos_award_givers(person_id)").order("sort_order").order("id");
      if (!options.includeArchived) q = q.is("archived_at", null);
      return q;
    });
    return rows.map(toAward);
  }

  async getAward(id: string) {
    if (!UUID.test(id)) return null;
    const res = await this.db.from("kudos_awards").select("*, kudos_award_givers(person_id)").eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get award: ${res.error.message}`);
    return res.data ? toAward(res.data as AwardRow) : null;
  }

  async saveAward(id: string | null, input: AwardInput) {
    return rpcResult<string>(await this.db.rpc("kudos_save_award", { p_id: id, p: awardArgs(input) }), "save award");
  }

  async setAwardState(id: string, action: "archive" | "reset_budget") {
    const res = rpcResult<{ changed: boolean }>(await this.db.rpc("kudos_set_award_state", { p_id: id, p_action: action }), "award state");
    return { changed: res.changed === true };
  }

  async giveAward(input: GiveAwardInput) {
    const res = rpcResult<{ given: boolean; grant: AwardGrantRow; budgetLeft: number | null }>(
      await this.db.rpc("kudos_give_award", {
        p_award: input.awardId,
        p_giver: input.giverId,
        p_recipient: input.recipientId,
        p_message: input.message,
        p_key: input.requestKey,
        p_timezone: input.timeZone,
      }),
      "give award",
    );
    return { given: res.given === true, grant: toAwardGrant(res.grant), budgetLeft: res.budgetLeft === null || res.budgetLeft === undefined ? null : Number(res.budgetLeft) };
  }

  async listAwardGrants(query: AwardGrantQuery = {}) {
    if ((query.ids && query.ids.length === 0) || (query.awardIds && query.awardIds.length === 0)) return [];
    const build = () => {
      let q = this.db.from("kudos_award_grants").select(GRANT_SELECT).order("created_at", { ascending: false }).order("id", { ascending: false });
      if (query.ids) q = q.in("id", query.ids);
      if (query.awardIds) q = q.in("award_id", query.awardIds);
      if (query.recipientId) q = q.eq("recipient_id", query.recipientId);
      if (query.giverId) q = q.eq("giver_id", query.giverId);
      if (query.from) q = q.gte("created_at", query.from.toISOString());
      if (query.to) q = q.lt("created_at", query.to.toISOString());
      return q;
    };
    const rows =
      query.limit !== undefined
        ? (check(await build().range(0, Math.max(0, query.limit - 1)), "list award grants") as AwardGrantRow[])
        : await allRows<AwardGrantRow>("list award grants", build);
    return rows.map(toAwardGrant);
  }

  async setAwardGrantMessage(grantId: string, channel: string, ts: string) {
    // Once: only while no card is saved (the guard refuses a change of a saved one).
    const res = await this.db.from("kudos_award_grants").update({ slack_channel_id: channel, slack_message_ts: ts }).eq("id", grantId).is("slack_message_ts", null);
    if (res.error) throw new Error(`save award card: ${res.error.message}`);
  }

  async listChallenges(query: ChallengeQuery = {}) {
    if (query.ids && query.ids.length === 0) return [];
    const rows = await allRows<ChallengeRow>("list challenges", () => {
      let q = this.db.from("kudos_challenges").select("*, kudos_challenge_groups(group_id)").order("created_at", { ascending: false }).order("id", { ascending: false });
      if (query.ids) q = q.in("id", query.ids);
      if (query.statuses) q = q.in("status", query.statuses);
      return q;
    });
    return rows.map(toChallenge);
  }

  async getChallenge(id: string) {
    if (!UUID.test(id)) return null;
    const res = await this.db.from("kudos_challenges").select("*, kudos_challenge_groups(group_id)").eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get challenge: ${res.error.message}`);
    return res.data ? toChallenge(res.data as ChallengeRow) : null;
  }

  async saveChallenge(id: string | null, input: ChallengeInput) {
    return rpcResult<string>(await this.db.rpc("kudos_save_challenge", { p_id: id, p: challengeArgs(input) }), "save challenge");
  }

  async setChallengeStatus(id: string, status: Exclude<ChallengeStatus, "draft">) {
    const res = rpcResult<{ changed: boolean }>(await this.db.rpc("kudos_set_challenge_status", { p_id: id, p_status: status }), "challenge status");
    return { changed: res.changed === true };
  }

  async endDueChallenges() {
    const res = await this.db.rpc("kudos_end_due_challenges");
    if (res.error) throw new Error(`end challenges: ${res.error.message}`);
    return Array.isArray(res.data) ? (res.data as string[]) : [];
  }

  async setChallengeMessage(id: string, channel: string, ts: string) {
    // Only while none is saved: a second post never replaces the first one's ts.
    const res = await this.db.from("kudos_challenges").update({ slack_channel_id: channel, slack_message_ts: ts }).eq("id", id).is("slack_message_ts", null).select("id");
    if (res.error) throw new Error(`save challenge post: ${res.error.message}`);
    return (res.data ?? []).length === 1;
  }

  async listChallengeClaims(query: ClaimQuery = {}) {
    if ((query.ids && query.ids.length === 0) || (query.challengeIds && query.challengeIds.length === 0)) return [];
    const build = () => {
      let q = this.db.from("kudos_challenge_claims").select(CLAIM_SELECT).order("created_at", { ascending: false }).order("id", { ascending: false });
      if (query.ids) q = q.in("id", query.ids);
      if (query.challengeIds) q = q.in("challenge_id", query.challengeIds);
      if (query.personId) q = q.eq("person_id", query.personId);
      if (query.statuses) q = q.in("status", query.statuses);
      if (query.reviewedFrom) q = q.gte("reviewed_at", query.reviewedFrom.toISOString());
      if (query.reviewedTo) q = q.lt("reviewed_at", query.reviewedTo.toISOString());
      return q;
    };
    const rows =
      query.limit !== undefined
        ? (check(await build().range(0, Math.max(0, query.limit - 1)), "list claims") as ClaimRow[])
        : await allRows<ClaimRow>("list claims", build);
    return rows.map(toClaim);
  }

  async getChallengeClaim(id: string) {
    if (!UUID.test(id)) return null;
    const res = await this.db.from("kudos_challenge_claims").select(CLAIM_SELECT).eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get claim: ${res.error.message}`);
    return res.data ? toClaim(res.data as ClaimRow) : null;
  }

  async submitChallengeClaim(input: ClaimSubmission) {
    const res = rpcResult<{ submitted: boolean; claim: ClaimRow }>(
      await this.db.rpc("kudos_submit_challenge_claim", {
        p_challenge: input.challengeId,
        p_person: input.personId,
        p_note: input.note,
        p_evidence_url: input.evidenceUrl,
        p_evidence_path: input.evidencePath,
        p_evidence_name: input.evidenceName,
        p_key: input.requestKey,
      }),
      "submit claim",
    );
    return { submitted: res.submitted === true, claim: toClaim(res.claim) };
  }

  async reviewChallengeClaim(input: ClaimReviewInput) {
    const res = rpcResult<{ acted: boolean; claim: ClaimRow }>(
      await this.db.rpc("kudos_review_challenge_claim", {
        p_claim: input.claimId,
        p_admin: input.adminPersonId,
        p_decision: input.decision,
        p_note: input.note,
        p_actor: input.actor,
      }),
      "review claim",
    );
    return { acted: res.acted === true, claim: toClaim(res.claim) };
  }

  async withdrawChallengeClaim(input: { claimId: string; personId: string }) {
    const res = rpcResult<{ withdrawn: boolean; claim: ClaimRow }>(
      await this.db.rpc("kudos_withdraw_challenge_claim", { p_claim: input.claimId, p_person: input.personId }),
      "withdraw claim",
    );
    return { withdrawn: res.withdrawn === true, claim: toClaim(res.claim) };
  }

  async saveClaimAdminMessage(message: ClaimAdminMessage) {
    // One per channel: a repeat (a retried post) keeps the first.
    const res = await this.db
      .from("kudos_challenge_admin_messages")
      .upsert({ claim_id: message.claimId, channel: message.channel, ts: message.ts }, { onConflict: "claim_id,channel", ignoreDuplicates: true });
    if (res.error) throw new Error(`save claim message: ${res.error.message}`);
  }

  async listClaimAdminMessages(claimId: string) {
    const rows = check(
      await this.db.from("kudos_challenge_admin_messages").select("claim_id, channel, ts").eq("claim_id", claimId).order("created_at").limit(500),
      "list claim messages",
    ) as { claim_id: string; channel: string; ts: string }[];
    return rows.map((r) => ({ claimId: r.claim_id, channel: r.channel, ts: r.ts }));
  }

  async uploadEvidence(path: string, data: Blob, contentType: string) {
    const res = await this.db.storage.from(EVIDENCE_BUCKET).upload(path, data, { contentType, upsert: false });
    if (res.error) throw new Error(`upload evidence: ${res.error.message}`);
  }

  async removeEvidence(path: string) {
    const res = await this.db.storage.from(EVIDENCE_BUCKET).remove([path]);
    if (res.error) throw new Error(`remove evidence: ${res.error.message}`);
  }

  async evidenceUrl(path: string) {
    // Signed with the reader's own session, so Storage RLS decides (the claimant and admins only).
    const res = await this.db.storage.from(EVIDENCE_BUCKET).createSignedUrl(path, 300);
    return res.error || !res.data?.signedUrl ? null : res.data.signedUrl;
  }

  // ---------------------------------------------------------------------------
  // QR code recognition
  // ---------------------------------------------------------------------------

  async listQrCodes() {
    const rows = await allRows<QrCodeRow>("list QR codes", () => this.db.from("kudos_qr_codes").select(QR_CODE_SELECT).order("created_at", { ascending: false }).order("id", { ascending: false }));
    return rows.map(toQrCode);
  }

  async getQrCode(id: string) {
    if (!UUID.test(id)) return null;
    const res = await this.db.from("kudos_qr_codes").select(QR_CODE_SELECT).eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get QR code: ${res.error.message}`);
    return res.data ? toQrCode(res.data as QrCodeRow) : null;
  }

  async getQrCodeByToken(token: string) {
    // Checked before it goes anywhere near a query.
    if (!QR_TOKEN.test(token)) return null;
    const res = await this.db.from("kudos_qr_codes").select(QR_CODE_SELECT).eq("token", token).maybeSingle();
    if (res.error) throw new Error(`get QR code: ${res.error.message}`);
    return res.data ? toQrCode(res.data as QrCodeRow) : null;
  }

  async saveQrCode(id: string | null, input: QrCodeInput) {
    return rpcResult<string>(await this.db.rpc("kudos_save_qr_code", { p_id: id, p: qrCodeArgs(input) }), "save QR code");
  }

  async rotateQrCode(id: string, token: string) {
    rpcResult<boolean>(await this.db.rpc("kudos_rotate_qr_code", { p_id: id, p_token: token }), "rotate QR code");
  }

  async setQrCodeActive(id: string, active: boolean) {
    const changed = rpcResult<boolean>(await this.db.rpc("kudos_set_qr_code_active", { p_id: id, p_active: active }), "switch QR code");
    return { changed: changed === true };
  }

  async takeQrRate(kind: RateKind, rules: readonly RateRule[]) {
    const res = await this.db.rpc("kudos_qr_take", { p_kind: kind, p_rules: rules });
    if (res.error) throw new Error(`QR rate limit: ${res.error.message}`);
    return typeof res.data === "string" && res.data ? res.data : null;
  }

  async pruneQrRateEvents() {
    return rpcResult<number>(await this.db.rpc("kudos_qr_prune_rate_events", {}), "prune QR rate events");
  }

  async qrClientBlocked(codeId: string, clientHash: string) {
    if (!UUID.test(codeId)) return false;
    const since = new Date(Date.now() - SPAM_BLOCK_HOURS * 60 * 60_000).toISOString();
    const res = await this.db
      .from("kudos_external_recognitions")
      .select("id")
      .eq("qr_code_id", codeId)
      .eq("client_hash", clientHash)
      .eq("status", "spam")
      .gt("moderated_at", since)
      .limit(1);
    if (res.error) throw new Error(`QR spam block: ${res.error.message}`);
    return (res.data ?? []).length > 0;
  }

  async submitQr(input: QrSubmission): Promise<QrSubmitResult> {
    const res = rpcResult<{ kind: "kudos" | "recognition"; created: boolean; kudos?: KudosRow; recognition?: QrRecognitionRow }>(
      await this.db.rpc("kudos_qr_submit", {
        p_code: input.codeId,
        p: {
          key: input.requestKey,
          mode: input.mode,
          clientHash: input.clientHash,
          recipientIds: input.recipientIds,
          message: input.message,
          giverId: input.giverId ?? null,
          name: input.name ?? "",
          org: input.org ?? "",
          email: input.email ?? "",
          timezone: input.timeZone,
        },
      }),
      "QR submit",
    );
    if (res.kind === "kudos") {
      const kudos = res.kudos!;
      return { kind: "kudos", created: res.created === true, kudos: toKudos({ ...kudos, kudos_recipients: input.recipientIds.map((person_id) => ({ person_id })) }) };
    }
    const row = res.recognition!;
    const recipients = res.created === true ? [...new Set(input.recipientIds)] : undefined;
    const recognition = recipients ? toQrRecognition(row, recipients) : await this.getQrRecognition(row.id);
    return { kind: "recognition", created: res.created === true, recognition: recognition ?? toQrRecognition(row, []) };
  }

  async listQrRecognitions(query: QrRecognitionQuery = {}) {
    if (query.ids && query.ids.length === 0) return [];
    const build = () => {
      let q = this.db
        .from("kudos_external_recognitions")
        .select(QR_RECOGNITION_SELECT)
        .order("created_at", { ascending: query.oldestFirst === true })
        .order("id", { ascending: query.oldestFirst === true });
      if (query.ids) q = q.in("id", query.ids);
      if (query.statuses) q = q.in("status", query.statuses);
      if (query.createdBefore) q = q.lt("created_at", query.createdBefore.toISOString());
      if (query.createdAfter) q = q.gte("created_at", query.createdAfter.toISOString());
      if (query.moderatedAfter) q = q.gte("moderated_at", query.moderatedAfter.toISOString());
      if (query.moderatedBefore) q = q.lte("moderated_at", query.moderatedBefore.toISOString());
      return q;
    };
    const rows =
      query.limit !== undefined
        ? (check(await build().range(0, Math.max(0, query.limit - 1)), "list QR notes") as QrRecognitionRow[])
        : await allRows<QrRecognitionRow>("list QR notes", build);
    return rows.map((r) => toQrRecognition(r));
  }

  async getQrRecognition(id: string) {
    if (!UUID.test(id)) return null;
    const res = await this.db.from("kudos_external_recognitions").select(QR_RECOGNITION_SELECT).eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get QR note: ${res.error.message}`);
    return res.data ? toQrRecognition(res.data as QrRecognitionRow) : null;
  }

  async moderateQr(input: QrModerationInput) {
    // Read before deciding (who a note is for never changes): once the decision is made nothing more
    // is read, so a failed read can't hide a decision that went through (its post and DMs depend on it).
    const recipients = (await this.getQrRecognition(input.recognitionId))?.recipientIds ?? [];
    const res = rpcResult<{ acted: boolean; recognition: QrRecognitionRow; kudos: KudosRow | null }>(
      await this.db.rpc("kudos_qr_moderate", {
        p_id: input.recognitionId,
        p_admin: input.adminPersonId,
        p_decision: input.decision,
        p_note: input.note,
        p_actor: input.actor,
        p_timezone: input.timeZone,
      }),
      "moderate QR note",
    );
    const recognition = toQrRecognition(res.recognition, recipients);
    const kudos = res.kudos ? toKudos({ ...res.kudos, kudos_recipients: recipients.map((person_id) => ({ person_id })) }) : null;
    return { acted: res.acted === true, recognition, kudos };
  }

  async setQrPost(id: string, channel: string, ts: string) {
    return rpcResult<boolean>(await this.db.rpc("kudos_qr_set_post", { p_id: id, p_channel: channel, p_ts: ts }), "save QR post") === true;
  }

  async saveQrAdminMessage(message: QrAdminMessage) {
    // One per channel: a repeat (a retried post) keeps the first.
    const res = await this.db
      .from("kudos_qr_admin_messages")
      .upsert({ recognition_id: message.recognitionId, channel: message.channel, ts: message.ts }, { onConflict: "recognition_id,channel", ignoreDuplicates: true });
    if (res.error) throw new Error(`save QR moderator message: ${res.error.message}`);
  }

  async listQrAdminMessages(recognitionId: string) {
    const rows = check(
      await this.db.from("kudos_qr_admin_messages").select("recognition_id, channel, ts").eq("recognition_id", recognitionId).order("created_at").limit(500),
      "list QR moderator messages",
    ) as { recognition_id: string; channel: string; ts: string }[];
    return rows.map((r) => ({ recognitionId: r.recognition_id, channel: r.channel, ts: r.ts }));
  }

  async qrRecognitionsWithMessages(ids: readonly string[]) {
    if (ids.length === 0) return new Set<string>();
    const out = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) {
      // Every page (one note has a row per moderator, so 100 notes can be well over 1,000 rows).
      const batch = ids.slice(i, i + 100);
      const rows = await allRows<{ recognition_id: string }>("list QR moderator messages", () =>
        this.db.from("kudos_qr_admin_messages").select("recognition_id").in("recognition_id", batch).order("id"),
      );
      for (const r of rows) out.add(r.recognition_id);
    }
    return out;
  }

  async listVisitorRecognitions(query: { recipientId?: string; limit?: number } = {}): Promise<VisitorRecognition[]> {
    const rows = check(
      await this.db.rpc("kudos_visitor_recognitions", { p_recipient: query.recipientId ?? null, p_limit: query.limit ?? 20 }),
      "list visitor notes",
    ) as { id: string; submitter_name: string; submitter_org: string | null; message: string; recipient_ids: string[] | null; shared_at: string; created_at: string }[];
    return rows.map((r) => ({
      id: r.id,
      submitterName: r.submitter_name,
      submitterOrg: r.submitter_org,
      message: r.message,
      recipientIds: [...(r.recipient_ids ?? [])].sort(),
      sharedAt: new Date(r.shared_at),
      createdAt: new Date(r.created_at),
    }));
  }

  async qrCounts(query: { from: Date; to: Date }) {
    const count = async (what: string, build: () => PromiseLike<{ count: number | null; error: { message: string } | null }>) => {
      const res = await build();
      if (res.error) throw new Error(`${what}: ${res.error.message}`);
      return res.count ?? 0;
    };
    const [internal, external, waiting] = await Promise.all([
      count("count QR kudos", () => this.db.from("kudos").select("id", { count: "exact", head: true }).eq("source", "qr").gte("created_at", query.from.toISOString()).lt("created_at", query.to.toISOString())),
      count("count visitor notes", () =>
        this.db.from("kudos_external_recognitions").select("id", { count: "exact", head: true }).eq("mode", "external").eq("status", "approved").gte("moderated_at", query.from.toISOString()).lt("moderated_at", query.to.toISOString()),
      ),
      count("count waiting QR notes", () => this.db.from("kudos_external_recognitions").select("id", { count: "exact", head: true }).eq("status", "pending")),
    ]);
    return { internal, external, waiting };
  }

  async uploadBrandLogo(path: string, data: Blob, contentType: string) {
    const res = await this.db.storage.from(BRANDING_BUCKET).upload(path, data, { contentType, upsert: false });
    if (res.error) throw new Error(`upload logo: ${res.error.message}`);
  }

  async removeBrandLogo(path: string) {
    const res = await this.db.storage.from(BRANDING_BUCKET).remove([path]);
    if (res.error) throw new Error(`remove logo: ${res.error.message}`);
  }

  async brandLogoUrl(path: string) {
    const res = await this.db.storage.from(BRANDING_BUCKET).createSignedUrl(path, 3600);
    return res.error || !res.data?.signedUrl ? null : res.data.signedUrl;
  }

  async readBrandLogo(path: string) {
    const res = await this.db.storage.from(BRANDING_BUCKET).download(path);
    if (res.error || !res.data) return null;
    return { data: new Uint8Array(await res.data.arrayBuffer()), contentType: res.data.type || "application/octet-stream" };
  }

  // ---------------------------------------------------------------------------
  // Analytics segments and the export log
  // ---------------------------------------------------------------------------

  async listSegments() {
    const rows = await allRows<SegmentRow>("list segments", () => this.db.from("kudos_analytics_segments").select("*").order("name").order("id"));
    return rows.map(
      (r): AnalyticsSegment => ({
        id: r.id,
        name: r.name,
        groupIds: [...(r.group_ids ?? [])],
        includeInactive: r.include_inactive,
        createdBy: r.created_by,
        createdAt: new Date(r.created_at),
        updatedAt: new Date(r.updated_at),
      }),
    );
  }

  async saveSegment(id: string | null, input: SegmentInput) {
    const p = { name: input.name, groupIds: input.groupIds, includeInactive: input.includeInactive, ...(input.actor ? { actor: input.actor } : {}) };
    return rpcResult<string>(await this.db.rpc("kudos_save_segment", { p_id: id, p }), "save segment");
  }

  async deleteSegment(id: string) {
    const res = await this.db.rpc("kudos_delete_segment", { p_id: id });
    if (res.error) {
      if (res.error.code === "P0001") throw new PointsRuleError(res.error.message);
      throw new Error(`delete segment: ${res.error.message}`);
    }
  }

  async logExport(input: ExportLogInput) {
    return rpcResult<string>(
      await this.db.rpc("kudos_log_export", {
        p_admin: input.adminId,
        p_admin_email: input.adminEmail,
        p_datasets: input.datasets,
        p_format: input.format,
        p_range: input.range,
        p_from: input.from,
        p_to: input.to,
        p_segment: input.segmentId,
        p_group_ids: input.groupIds,
        p_row_count: input.rowCount,
      }),
      "log export",
    );
  }

  async listExportLog(query: { limit?: number } = {}) {
    const limit = Math.max(1, Math.min(query.limit ?? 20, PAGE_SIZE));
    const res = await this.db.from("kudos_export_log").select("*").order("created_at", { ascending: false }).order("id").limit(limit);
    const rows = check(res, "list export log") as ExportLogRow[];
    return rows.map((r): ExportLogEntry => {
      const f = r.filters ?? {};
      const filters: ExportLogEntry["filters"] = {};
      if (typeof f.range === "string") filters.range = f.range;
      if (typeof f.from === "string") filters.from = f.from;
      if (typeof f.to === "string") filters.to = f.to;
      if (typeof f.segment === "string") filters.segment = f.segment;
      if (Array.isArray(f.groups)) filters.groups = f.groups.filter((g): g is string => typeof g === "string");
      return { id: r.id, adminId: r.admin_id, adminEmail: r.admin_email, datasets: r.datasets as ExportDataset[], format: r.format, filters, rowCount: r.row_count, createdAt: new Date(r.created_at) };
    });
  }

  // ---------------------------------------------------------------------------
  // Kudos Coach connector
  // ---------------------------------------------------------------------------

  async listBotTokens() {
    const res = await this.db.from("kudos_bot_tokens").select(BOT_TOKEN_COLUMNS).order("created_at", { ascending: false }).order("id").limit(PAGE_SIZE);
    return (check(res, "list bot tokens") as BotTokenRow[]).map(toBotToken);
  }

  async createBotToken(input: NewBotTokenInput) {
    const scopes = (["read", "draft"] as const).filter((s) => input.scopes.includes(s));
    const res = await this.db
      .from("kudos_bot_tokens")
      .insert({ name: input.name.trim(), token_prefix: input.prefix, token_hash: input.hash, scopes, created_by: input.actor.trim().toLowerCase() })
      .select(BOT_TOKEN_COLUMNS)
      .single();
    return toBotToken(check(res, "create bot token") as BotTokenRow);
  }

  async revokeBotToken(id: string, actor: string) {
    const res = await this.db
      .from("kudos_bot_tokens")
      .update({ revoked_at: new Date().toISOString(), revoked_by: actor.trim().toLowerCase() })
      .eq("id", id)
      .is("revoked_at", null)
      .select("id");
    return { revoked: (check(res, "revoke bot token") as unknown[]).length === 1 };
  }

  async authenticateBot(hash: string): Promise<BotAuth | null> {
    const res = await this.db.rpc("kudos_bot_auth", { p_hash: hash });
    if (res.error) throw new Error(`bot auth: ${res.error.message}`);
    const r = res.data as { id: string; name: string; scopes: unknown; token_hash: string; revoked: boolean } | null;
    if (!r || typeof r !== "object" || typeof r.id !== "string") return null;
    return { id: r.id, name: r.name, scopes: toScopes(r.scopes), tokenHash: r.token_hash, revoked: r.revoked === true };
  }

  async takeBotRate(tokenId: string, limits: { perMinute: number; perDay: number }) {
    const res = await this.db.rpc("kudos_bot_take", { p_token: tokenId, p_per_minute: limits.perMinute, p_per_day: limits.perDay });
    if (res.error) throw new Error(`bot rate limit: ${res.error.message}`);
    return res.data === "minute" || res.data === "day" ? res.data : null;
  }

  async logBotCall(input: BotCallInput) {
    const res = await this.db.rpc("kudos_bot_log_call", {
      p_token: input.tokenId,
      p_tool: input.tool,
      p_outcome: input.outcome,
      p_summary: input.summary,
      p_duration_ms: Math.max(0, Math.round(input.durationMs || 0)),
    });
    if (res.error) throw new Error(`log bot call: ${res.error.message}`);
    return res.data === true;
  }

  async listBotCalls(query: { limit?: number } = {}) {
    const limit = Math.max(1, Math.min(query.limit ?? 100, PAGE_SIZE));
    const res = await this.db.from("kudos_bot_calls").select("*").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
    return (check(res, "list bot calls") as BotCallRow[]).map(
      (r): BotCall => ({ id: String(r.id), tokenId: r.token_id, tool: r.tool, outcome: r.outcome, summary: r.summary, durationMs: r.duration_ms, createdAt: new Date(r.created_at) }),
    );
  }

  async createCoachDraft(tokenId: string, input: CoachDraftInput) {
    const r = rpcResult<{ created: boolean; id: string; status: CoachDraftStatus }>(await this.db.rpc("kudos_coach_create_draft", { p_token: tokenId, p: draftJson(input) }), "create coach draft");
    return { created: r.created === true, id: r.id, status: r.status };
  }

  async coachDraftByKey(tokenId: string, key: string) {
    const res = await this.db.from("kudos_coach_drafts").select("id, status").eq("token_id", tokenId).eq("idempotency_key", key).maybeSingle();
    if (res.error) throw new Error(`find coach draft: ${res.error.message}`);
    const row = res.data as { id: string; status: CoachDraftStatus } | null;
    return row ? { id: row.id, status: row.status } : null;
  }

  async listCoachDrafts(query: { statuses?: CoachDraftStatus[]; tokenId?: string; limit?: number } = {}) {
    const build = (statuses: CoachDraftStatus[], order: "created_at" | "decided_at") => () => {
      let q = this.db.from("kudos_coach_drafts").select(COACH_DRAFT_COLUMNS).in("status", statuses);
      if (query.tokenId) q = q.eq("token_id", query.tokenId);
      return q.order(order, { ascending: false }).order("created_at", { ascending: false }).order("id");
    };
    const read = async (statuses: CoachDraftStatus[], order: "created_at" | "decided_at") => {
      // Every row (a page at a time) unless a limit is asked for, like MemoryStore.
      if (!query.limit) return (await allRows<CoachDraftRow>("list coach drafts", build(statuses, order))).map(toCoachDraft);
      const res = await build(statuses, order)().limit(Math.max(1, Math.min(query.limit, PAGE_SIZE)));
      return (check(res, "list coach drafts") as CoachDraftRow[]).map(toCoachDraft);
    };
    const wanted = query.statuses ?? ["pending", "approved", "declined"];
    const pending = wanted.includes("pending") ? await read(["pending"], "created_at") : [];
    const decidedStatuses = wanted.filter((s) => s !== "pending");
    const decided = decidedStatuses.length > 0 ? await read(decidedStatuses, "decided_at") : [];
    const all = [...pending, ...decided];
    return query.limit ? all.slice(0, query.limit) : all;
  }

  async getCoachDraft(id: string) {
    const res = await this.db.from("kudos_coach_drafts").select(COACH_DRAFT_COLUMNS).eq("id", id).maybeSingle();
    if (res.error) throw new Error(`get coach draft: ${res.error.message}`);
    return res.data ? toCoachDraft(res.data as unknown as CoachDraftRow) : null;
  }

  async pendingCoachDraftCount() {
    // Scheduled ones were approved (they post at their time): not counted.
    const res = await this.db.from("kudos_coach_drafts").select("id", { count: "exact", head: true }).eq("status", "pending").is("scheduled_for", null);
    if (res.error) throw new Error(`count coach drafts: ${res.error.message}`);
    return res.count ?? 0;
  }

  async editCoachDraft(id: string, patch: CoachDraftPatch, actor: string) {
    return rpcResult<boolean>(await this.db.rpc("kudos_coach_edit_draft", { p_id: id, p: draftJson(patch), p_actor: actor }), "edit coach draft") === true;
  }

  async decideCoachDraft(input: { id: string; decision: "approve" | "decline"; actor: string; reason: string | null }) {
    const r = rpcResult<{ acted: boolean; status: CoachDraftStatus; decided_by: string | null }>(
      await this.db.rpc("kudos_coach_decide_draft", { p_id: input.id, p_decision: input.decision, p_actor: input.actor, p_reason: input.reason }),
      "decide coach draft",
    );
    return { acted: r.acted === true, status: r.status, decidedBy: r.decided_by };
  }

  async claimCoachPost(id: string, actor: string) {
    const r = rpcResult<{ claimed: boolean; reason: "decided" | "busy" | "uncertain" | null; status: CoachDraftStatus; decided_by: string | null; attempt?: string | null }>(
      await this.db.rpc("kudos_coach_claim_post", { p_id: id, p_actor: actor }),
      "claim coach post",
    );
    return { claimed: r.claimed === true, reason: r.reason ?? null, status: r.status, decidedBy: r.decided_by, attempt: r.attempt ?? null };
  }

  async confirmCoachPost(input: { id: string; attempt: string }) {
    return rpcResult<boolean>(await this.db.rpc("kudos_coach_confirm_post", { p_id: input.id, p_attempt: input.attempt }), "confirm coach post") === true;
  }

  async finishCoachPost(input: { id: string; attempt: string; channel: string; ts: string }) {
    return rpcResult<boolean>(await this.db.rpc("kudos_coach_finish_post", { p_id: input.id, p_attempt: input.attempt, p_channel: input.channel, p_ts: input.ts }), "finish coach post") === true;
  }

  async releaseCoachPost(input: { id: string; attempt: string; error: string | null; uncertain: boolean }) {
    return (
      rpcResult<boolean>(await this.db.rpc("kudos_coach_release_post", { p_id: input.id, p_attempt: input.attempt, p_error: input.error, p_uncertain: input.uncertain }), "release coach post") === true
    );
  }

  async resolveCoachPost(input: { id: string; actor: string; resolution: "posted" | "not_posted" }) {
    return rpcResult<boolean>(await this.db.rpc("kudos_coach_resolve_post", { p_id: input.id, p_actor: input.actor, p_resolution: input.resolution }), "resolve coach post") === true;
  }

  async scheduleCoachPost(input: { id: string; actor: string; at: Date }) {
    return toScheduleResult(rpcResult<ScheduleRow>(await this.db.rpc("kudos_coach_schedule_post", { p_id: input.id, p_actor: input.actor, p_at: input.at.toISOString() }), "schedule coach post"));
  }

  async rescheduleCoachPost(input: { id: string; actor: string; at: Date }) {
    return toScheduleResult(rpcResult<ScheduleRow>(await this.db.rpc("kudos_coach_reschedule_post", { p_id: input.id, p_actor: input.actor, p_at: input.at.toISOString() }), "reschedule coach post"));
  }

  async unscheduleCoachPost(id: string) {
    const r = rpcResult<{ unscheduled: boolean; reason: "decided" | "busy" | "not_scheduled" | null; status: CoachDraftStatus; by: string | null }>(
      await this.db.rpc("kudos_coach_unschedule_post", { p_id: id }),
      "unschedule coach post",
    );
    return { unscheduled: r.unscheduled === true, reason: r.reason ?? null, status: r.status, by: r.by ?? null };
  }

  async claimScheduledCoachPosts(limit: number) {
    const rows = rpcResult<{ id: string; attempt: string; scheduled_for: string; scheduled_by: string }[]>(
      await this.db.rpc("kudos_coach_claim_scheduled", { p_limit: limit }),
      "claim scheduled coach posts",
    );
    return (Array.isArray(rows) ? rows : []).map((r) => ({ id: r.id, attempt: r.attempt, scheduledFor: new Date(r.scheduled_for), scheduledBy: r.scheduled_by }));
  }

  async listSpecialDates() {
    const rows = await allRows<SpecialDateRow>("list special dates", () => this.db.from("kudos_special_dates").select("*").order("created_at").order("id"));
    return rows.map(toSpecialDate);
  }

  async saveSpecialDate(id: string | null, input: SpecialDateSave) {
    const fields = {
      name: input.name.trim(),
      month: input.month,
      day: input.day,
      year: input.recurringYearly ? null : input.year,
      recurring_yearly: input.recurringYearly,
      note: input.note?.trim() || null,
      updated_at: new Date().toISOString(),
    };
    if (id) {
      const res = await this.db.from("kudos_special_dates").update(fields).eq("id", id).is("builtin_key", null).select("*");
      const rows = check(res, "save special date") as SpecialDateRow[];
      if (rows.length !== 1) throw new PointsRuleError("That date doesn't exist anymore");
      return toSpecialDate(rows[0]!);
    }
    const res = await this.db.from("kudos_special_dates").insert({ ...fields, created_by: input.actor.trim().toLowerCase() }).select("*").single();
    return toSpecialDate(check(res, "add special date") as SpecialDateRow);
  }

  async deleteSpecialDate(id: string) {
    const res = await this.db.from("kudos_special_dates").delete().eq("id", id).is("builtin_key", null);
    if (res.error) throw new Error(`delete special date: ${res.error.message}`);
  }

  async setBuiltinDateHidden(input: { key: BuiltinDateKey; name: string; hidden: boolean; actor: string }) {
    const res = await this.db
      .from("kudos_special_dates")
      .upsert({ builtin_key: input.key, name: input.name, hidden: input.hidden, created_by: input.actor.trim().toLowerCase(), updated_at: new Date().toISOString() }, { onConflict: "builtin_key" });
    if (res.error) throw new Error(`hide special date: ${res.error.message}`);
  }
}
