import { DEFAULT_DOLLARS_PER_POINT, DEFAULT_MONTHLY_ALLOWANCE, DEFAULT_POINT_OPTIONS } from "@/lib/config";
import { DEFAULT_VALUES } from "@/lib/domain/default-values";
import type { CelebrationDate, CelebrationKind, CompanyValue, Kudos, Person, Settings } from "@/lib/domain/types";
import type { FakeData } from "@/lib/seed/fake-data";
import type { KudosQuery, KudosStore, NewKudos, SlackPersonInput, ValueInput } from "./store";

const DEFAULT_SETTINGS: Settings = {
  kudosChannelId: null,
  celebrationsChannelId: null,
  weeklyRecapEnabled: true,
  celebrationsEnabled: true,
  lastRecapWeekStart: null,
  lastCelebrationsDate: null,
  pointsEnabled: true,
  monthlyAllowance: DEFAULT_MONTHLY_ALLOWANCE,
  pointOptions: [...DEFAULT_POINT_OPTIONS],
  leaderboardEnabled: true,
  dollarsPerPoint: DEFAULT_DOLLARS_PER_POINT,
  fulfillmentChannelId: null,
};

let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `mem-${Date.now().toString(36)}-${idCounter}`;
}

/** In-memory store for unit tests and local demo mode. Mirrors the database constraints we rely on. */
export class MemoryStore implements KudosStore {
  people: Person[] = [];
  values: CompanyValue[] = DEFAULT_VALUES.map((v) => ({ ...v }));
  kudos: Kudos[] = [];
  celebrations: CelebrationDate[] = [];
  settings: Settings = { ...DEFAULT_SETTINGS };

  constructor(init: Partial<Pick<MemoryStore, "people" | "values" | "kudos" | "celebrations" | "settings">> = {}) {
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
        valueId: k.valueId,
        message: k.message,
        source: k.source,
        contextPermalink: null,
        slackChannelId: null,
        slackMessageTs: null,
        createdAt: new Date(now.getTime() - k.minutesAgo * 60_000),
      })),
      settings: { ...DEFAULT_SETTINGS, ...settings },
    });
  }

  async listPeople() {
    return [...this.people].sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  async getPeopleBySlackIds(slackUserIds: string[]) {
    return this.people.filter((p) => p.slackUserId && slackUserIds.includes(p.slackUserId));
  }

  async getPersonByEmail(email: string) {
    const e = email.trim().toLowerCase();
    return this.people.find((p) => p.email?.toLowerCase() === e) ?? null;
  }

  async upsertPersonFromSlack(input: SlackPersonInput) {
    const existing =
      this.people.find((p) => p.slackUserId === input.slackUserId) ??
      (input.email ? this.people.find((p) => !p.slackUserId && p.email?.toLowerCase() === input.email?.toLowerCase()) : undefined);
    if (existing) {
      Object.assign(existing, input);
      return { person: { ...existing }, created: false };
    }
    const person: Person = { id: newId(), ...input };
    this.people.push(person);
    return { person: { ...person }, created: true };
  }

  async listValues(options: { includeInactive?: boolean } = {}) {
    return this.values
      .filter((v) => options.includeInactive || v.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }

  async createValue(input: ValueInput) {
    this.assertUniqueValueName(input.name);
    const value: CompanyValue = { id: newId(), ...input };
    this.values.push(value);
    return { ...value };
  }

  async updateValue(id: string, input: ValueInput) {
    const value = this.values.find((v) => v.id === id);
    if (!value) throw new Error("Value not found");
    this.assertUniqueValueName(input.name, id);
    Object.assign(value, input);
    return { ...value };
  }

  private assertUniqueValueName(name: string, exceptId?: string) {
    if (this.values.some((v) => v.id !== exceptId && v.name.toLowerCase() === name.trim().toLowerCase())) {
      throw new Error(`A value named "${name}" already exists`);
    }
  }

  async insertKudos(input: NewKudos) {
    if (input.recipientIds.length === 0) throw new Error("At least one recipient is required");
    const kudos: Kudos = {
      id: newId(),
      ...input,
      recipientIds: [...new Set(input.recipientIds)],
      slackChannelId: null,
      slackMessageTs: null,
      createdAt: new Date(),
    };
    this.kudos.push(kudos);
    return { ...kudos };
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
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return (query.limit ? rows.slice(0, query.limit) : rows).map((k) => ({ ...k, recipientIds: [...k.recipientIds] }));
  }

  async listCelebrations() {
    return this.celebrations.map((c) => ({ ...c }));
  }

  async setCelebration(input: CelebrationDate) {
    const existing = this.celebrations.find((c) => c.personId === input.personId && c.kind === input.kind);
    if (existing) Object.assign(existing, input);
    else this.celebrations.push({ ...input });
  }

  async clearCelebration(personId: string, kind: CelebrationKind) {
    this.celebrations = this.celebrations.filter((c) => !(c.personId === personId && c.kind === kind));
  }

  async getSettings() {
    return { ...this.settings };
  }

  async updateSettings(patch: Partial<Settings>) {
    this.settings = { ...this.settings, ...patch };
    return { ...this.settings };
  }
}
