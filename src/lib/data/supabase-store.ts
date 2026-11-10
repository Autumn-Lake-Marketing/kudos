import type { SupabaseClient } from "@supabase/supabase-js";
import type { CelebrationDate, CelebrationKind, CompanyValue, Kudos, KudosSource, Person, Settings } from "@/lib/domain/types";
import type { KudosQuery, KudosStore, NewKudos, SlackPersonInput, ValueInput } from "./store";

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
}

interface ValueRow {
  id: string;
  name: string;
  emoji: string;
  description: string;
  sort_order: number;
  is_active: boolean;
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
  monthly_allowance: number;
  point_options: number[];
  leaderboard_enabled: boolean;
  /** numeric comes back from PostgREST as a number or a string. */
  dollars_per_point: number | string;
  fulfillment_channel_id: string | null;
}

const PAGE_SIZE = 1000;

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
  };
}

function toValue(r: ValueRow): CompanyValue {
  return { id: r.id, name: r.name, emoji: r.emoji, description: r.description, sortOrder: r.sort_order, isActive: r.is_active };
}

function valueColumns(v: ValueInput) {
  return { name: v.name.trim(), emoji: v.emoji.trim(), description: v.description.trim(), sort_order: v.sortOrder, is_active: v.isActive };
}

function toKudos(r: KudosRow): Kudos {
  return {
    id: r.id,
    giverId: r.giver_id,
    recipientIds: (r.kudos_recipients ?? []).map((x) => x.person_id),
    valueId: r.value_id,
    message: r.message,
    source: r.source,
    contextPermalink: r.context_permalink,
    slackChannelId: r.slack_channel_id,
    slackMessageTs: r.slack_message_ts,
    createdAt: new Date(r.created_at),
  };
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
    monthlyAllowance: r.monthly_allowance,
    pointOptions: [...r.point_options].sort((a, b) => a - b),
    leaderboardEnabled: r.leaderboard_enabled,
    dollarsPerPoint: Number(r.dollars_per_point),
    fulfillmentChannelId: r.fulfillment_channel_id,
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
  if (s.monthlyAllowance !== undefined) out.monthly_allowance = s.monthlyAllowance;
  if (s.pointOptions !== undefined) out.point_options = s.pointOptions;
  if (s.leaderboardEnabled !== undefined) out.leaderboard_enabled = s.leaderboardEnabled;
  if (s.dollarsPerPoint !== undefined) out.dollars_per_point = s.dollarsPerPoint;
  if (s.fulfillmentChannelId !== undefined) out.fulfillment_channel_id = s.fulfillmentChannelId;
  return out;
}

function check(result: { data: unknown; error: { message: string } | null }, what: string): unknown {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  if (result.data === null || result.data === undefined) throw new Error(`${what}: no data`);
  return result.data;
}

/**
 * Supabase-backed store. With a user-session client, RLS decides what is visible; with the
 * service-role client (Slack + cron), everything is.
 */
export class SupabaseStore implements KudosStore {
  constructor(private readonly db: SupabaseClient) {}

  async listPeople() {
    const rows = check(await this.db.from("people").select("*").order("display_name"), "list people");
    return (rows as PersonRow[]).map(toPerson);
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

  async upsertPersonFromSlack(input: SlackPersonInput) {
    const columns = personColumns(input);
    const bySlack = await this.db.from("people").select("id").eq("slack_user_id", input.slackUserId).maybeSingle();
    if (bySlack.error) throw new Error(`find person: ${bySlack.error.message}`);
    let existingId = (bySlack.data as { id: string } | null)?.id;
    if (!existingId && columns.email) {
      const byEmail = await this.db
        .from("people")
        .select("id")
        .eq("email", columns.email)
        .is("slack_user_id", null)
        .maybeSingle();
      if (byEmail.error) throw new Error(`find person: ${byEmail.error.message}`);
      existingId = (byEmail.data as { id: string } | null)?.id;
    }
    if (existingId) {
      const row = check(await this.db.from("people").update(columns).eq("id", existingId).select("*").single(), "update person");
      return { person: toPerson(row as PersonRow), created: false };
    }
    const row = check(await this.db.from("people").insert(columns).select("*").single(), "insert person");
    return { person: toPerson(row as PersonRow), created: true };
  }

  async listValues(options: { includeInactive?: boolean } = {}) {
    let q = this.db.from("values").select("*").order("sort_order").order("name");
    if (!options.includeInactive) q = q.eq("is_active", true);
    return (check(await q, "list values") as ValueRow[]).map(toValue);
  }

  async createValue(input: ValueInput) {
    return toValue(check(await this.db.from("values").insert(valueColumns(input)).select("*").single(), "create value") as ValueRow);
  }

  async updateValue(id: string, input: ValueInput) {
    return toValue(
      check(await this.db.from("values").update(valueColumns(input)).eq("id", id).select("*").single(), "update value") as ValueRow,
    );
  }

  async insertKudos(input: NewKudos) {
    const row = check(
      await this.db
        .rpc("create_kudos", {
          p_giver_id: input.giverId,
          p_recipient_ids: input.recipientIds,
          p_value_id: input.valueId,
          p_message: input.message,
          p_source: input.source,
          p_context_permalink: input.contextPermalink,
        })
        .single(),
      "create kudos",
    ) as KudosRow;
    return toKudos({ ...row, kudos_recipients: [...new Set(input.recipientIds)].map((person_id) => ({ person_id })) });
  }

  async setKudosSlackMessage(kudosId: string, channelId: string, ts: string) {
    const res = await this.db.from("kudos").update({ slack_channel_id: channelId, slack_message_ts: ts }).eq("id", kudosId);
    if (res.error) throw new Error(`update kudos: ${res.error.message}`);
  }

  async listKudos(query: KudosQuery = {}) {
    let ids: string[] | null = null;
    if (query.personId) {
      const received = check(
        await this.db.from("kudos_recipients").select("kudos_id").eq("person_id", query.personId),
        "list received",
      ) as { kudos_id: string }[];
      ids = received.map((r) => r.kudos_id);
    }

    const out: Kudos[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      let q = this.db
        .from("kudos")
        .select("*, kudos_recipients(person_id)")
        .order("created_at", { ascending: false })
        .order("id");
      if (query.from) q = q.gte("created_at", query.from.toISOString());
      if (query.to) q = q.lt("created_at", query.to.toISOString());
      if (query.personId) {
        q = ids && ids.length > 0 ? q.or(`giver_id.eq.${query.personId},id.in.(${ids.join(",")})`) : q.eq("giver_id", query.personId);
      }
      const pageSize = query.limit ? Math.min(PAGE_SIZE, query.limit - out.length) : PAGE_SIZE;
      const rows = check(await q.range(offset, offset + pageSize - 1), "list kudos") as KudosRow[];
      out.push(...rows.map(toKudos));
      if (rows.length < pageSize || (query.limit && out.length >= query.limit)) break;
    }
    return out;
  }

  async listCelebrations() {
    const rows = check(await this.db.from("celebrations").select("person_id, kind, month, day, year"), "list celebrations");
    return (rows as CelebrationRow[]).map((r) => ({ personId: r.person_id, kind: r.kind, month: r.month, day: r.day, year: r.year }));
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

  async clearCelebration(personId: string, kind: CelebrationKind) {
    const res = await this.db.from("celebrations").delete().eq("person_id", personId).eq("kind", kind);
    if (res.error) throw new Error(`clear celebration: ${res.error.message}`);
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
}
