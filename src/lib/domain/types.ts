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
}

export interface CompanyValue {
  id: string;
  name: string;
  emoji: string;
  description: string;
  sortOrder: number;
  isActive: boolean;
}

export type KudosSource = "slash_command" | "modal" | "message_shortcut";

export interface Kudos {
  id: string;
  giverId: string;
  recipientIds: string[];
  valueId: string | null;
  message: string;
  source: KudosSource;
  contextPermalink: string | null;
  slackChannelId: string | null;
  slackMessageTs: string | null;
  createdAt: Date;
}

export type CelebrationKind = "birthday" | "work_anniversary";

export interface CelebrationDate {
  personId: string;
  kind: CelebrationKind;
  month: number;
  day: number;
  /** Birth year is optional; start year is required for work anniversaries. */
  year: number | null;
}

export interface Settings {
  kudosChannelId: string | null;
  celebrationsChannelId: string | null;
  weeklyRecapEnabled: boolean;
  celebrationsEnabled: boolean;
  lastRecapWeekStart: string | null;
  lastCelebrationsDate: string | null;
}
