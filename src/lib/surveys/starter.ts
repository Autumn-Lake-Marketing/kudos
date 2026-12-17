/**
 * Starter questions admins can pick from in the survey builder: our own wording for pulse surveys
 * (by category) and onboarding check-ins (by day). Nothing here is copied from another product.
 */
import type { OnboardingDay, SurveyKind } from "@/lib/domain/types";
import type { SurveyQuestionInput } from "./rules";

export interface StarterQuestion {
  /** Stable id for the builder's "Add" buttons. */
  key: string;
  /** The heading it's listed under (a category, or "Day 30"). */
  group: string;
  question: SurveyQuestionInput;
}

const scale = (prompt: string, category: string | null = null): SurveyQuestionInput => ({ type: "scale", prompt, options: [], required: true, category });
const text = (prompt: string, category: string | null = null): SurveyQuestionInput => ({ type: "text", prompt, options: [], required: false, category });

/** Our eNPS wording (0–10). */
export const ENPS_PROMPT = "On a scale of 0 to 10, how likely are you to suggest this team to a friend who's looking for work?";

const PULSE: [string, SurveyQuestionInput[]][] = [
  ["Recommend score", [{ type: "enps", prompt: ENPS_PROMPT, options: [], required: true, category: null }]],
  ["Recognition", [scale("When I do good work, someone notices.", "Recognition"), scale("I've thanked a teammate for their help in the last two weeks.", "Recognition")]],
  ["Growth & learning", [scale("I'm learning things here that will help my career.", "Growth & learning"), scale("I have room to work on the skills I want to build next.", "Growth & learning")]],
  ["Workload & balance", [scale("My workload is manageable most weeks.", "Workload & balance"), scale("I can switch off after work without worrying I'll miss something.", "Workload & balance")]],
  ["Teamwork", [scale("I can count on my teammates when things get busy.", "Teamwork"), scale("We sort out disagreements on our team fairly.", "Teamwork")]],
  ["Manager support", [scale("My manager helps me clear what's in my way.", "Manager support"), scale("I get useful feedback on my work often enough.", "Manager support")]],
  ["Wellbeing", [scale("I have the energy I need to do my best work.", "Wellbeing"), scale("I feel comfortable taking time off when I need it.", "Wellbeing")]],
  ["Communication", [scale("I understand the reasons behind the company's decisions.", "Communication"), scale("I hear about changes that affect me before they happen.", "Communication")]],
  ["Open question", [text("What's one thing we could change that would make your work better?")]],
];

const ONBOARDING: Record<OnboardingDay, SurveyQuestionInput[]> = {
  7: [
    scale("I have the tools and access I need to do my job."),
    scale("I know who to ask when I get stuck."),
    { type: "single", prompt: "How was your first week overall?", options: ["Better than I expected", "About what I expected", "Harder than I expected"], required: true, category: null },
    text("Is there anything you expected by now that hasn't happened yet?"),
  ],
  30: [
    scale("My role is what I expected when I said yes."),
    scale("I know what doing well in my role looks like for the next few months."),
    scale("I feel welcome on my team."),
    text("What would have made your first month smoother?"),
  ],
  60: [
    scale("I've had a useful conversation with my manager about my goals."),
    scale("I'm getting enough feedback on my work."),
    { type: "multi", prompt: "Where would more help be useful right now?", options: ["Tools and systems", "How we work", "Knowing the people", "My goals", "Nothing right now"], required: false, category: null },
    text("Which part of your work do you enjoy most so far?"),
  ],
  90: [
    scale("I can see myself growing here over the next year."),
    { type: "enps", prompt: ENPS_PROMPT, options: [], required: true, category: null },
    text("What should we change for the next person who joins?"),
  ],
};

export const PULSE_STARTERS: StarterQuestion[] = PULSE.flatMap(([group, questions]) =>
  questions.map((question, i) => ({ key: `pulse-${group.toLowerCase().replace(/[^a-z]+/g, "-")}-${i}`, group, question })),
);

export const ONBOARDING_STARTERS: StarterQuestion[] = (Object.keys(ONBOARDING) as unknown as OnboardingDay[]).flatMap((day) =>
  ONBOARDING[day].map((question, i) => ({ key: `onboarding-d${day}-${i}`, group: `Day ${day}`, question })),
);

/** What the builder offers to add: pulse starters for pulse and custom surveys, the day's (then the other days') for onboarding. */
export function startersFor(kind: SurveyKind, day: OnboardingDay | null): StarterQuestion[] {
  if (kind !== "onboarding") return PULSE_STARTERS;
  const mine = ONBOARDING_STARTERS.filter((s) => s.group === `Day ${day ?? 7}`);
  return [...mine, ...ONBOARDING_STARTERS.filter((s) => !mine.includes(s))];
}

/** A new survey's questions: a ready-made pulse (the eNPS, one per category, the open question) or the day's check-in. Custom starts empty. */
export function defaultQuestions(kind: SurveyKind, day: OnboardingDay | null): SurveyQuestionInput[] {
  if (kind === "onboarding") return ONBOARDING[day ?? 7].map((q) => ({ ...q, options: [...q.options] }));
  if (kind === "pulse") {
    const seen = new Set<string>();
    return PULSE_STARTERS.filter((s) => (seen.has(s.group) ? false : (seen.add(s.group), true))).map((s) => ({ ...s.question, options: [...s.question.options] }));
  }
  return [];
}
