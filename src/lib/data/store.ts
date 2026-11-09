import type { CelebrationDate, CelebrationKind, CompanyValue, Kudos, KudosSource, Person, Settings } from "@/lib/domain/types";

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
}

export interface NewKudos {
  giverId: string;
  recipientIds: string[];
  valueId: string | null;
  message: string;
  source: KudosSource;
  contextPermalink: string | null;
}

export interface KudosQuery {
  /** Inclusive lower bound. */
  from?: Date;
  /** Exclusive upper bound. */
  to?: Date;
  /** Kudos given or received by this person. */
  personId?: string;
  limit?: number;
}

export type ValueInput = Pick<CompanyValue, "name" | "emoji" | "description" | "sortOrder" | "isActive">;

/**
 * Everything the app reads and writes. Implemented by SupabaseStore (production) and
 * MemoryStore (tests and local demo mode).
 */
export interface KudosStore {
  listPeople(): Promise<Person[]>;
  getPeopleBySlackIds(slackUserIds: string[]): Promise<Person[]>;
  getPersonByEmail(email: string): Promise<Person | null>;
  /** Insert or update by Slack id; links an existing person with the same email. */
  upsertPersonFromSlack(input: SlackPersonInput): Promise<{ person: Person; created: boolean }>;

  listValues(options?: { includeInactive?: boolean }): Promise<CompanyValue[]>;
  createValue(input: ValueInput): Promise<CompanyValue>;
  updateValue(id: string, input: ValueInput): Promise<CompanyValue>;

  /** Saves the kudos and its recipients atomically. */
  insertKudos(input: NewKudos): Promise<Kudos>;
  setKudosSlackMessage(kudosId: string, channelId: string, ts: string): Promise<void>;
  /** Newest first. */
  listKudos(query?: KudosQuery): Promise<Kudos[]>;

  listCelebrations(): Promise<CelebrationDate[]>;
  setCelebration(input: CelebrationDate): Promise<void>;
  clearCelebration(personId: string, kind: CelebrationKind): Promise<void>;

  getSettings(): Promise<Settings>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
}
