/**
 * The words a GIF service searches with: the type's GIF words (or its title), plus up to four
 * significant words from the message when "Match my message" is on. Never the whole message:
 * mentions, channels, links, digits and short or common words are dropped. Pure.
 */

export const MAX_MESSAGE_WORDS = 4;
export const MAX_QUERY_LENGTH = 100;

/** Common words that say nothing about a GIF (four letters or more; shorter words are dropped anyway). */
const STOP_WORDS = new Set(
  "about above after again also always amazing another anything appreciate appreciated around because been before being best better between both came cannot could did does doing done each else even every everyone everything from gave give given going good great have having help helped helping here hers into just know last made make making many more most much need never next only other over really said same since some something still such sure take than thank thanks thats that their them then there these they thing things this those through today together truly very want week well were what when where which while will with without work worked working would year your yours youre".split(" "),
);

/** Lower-cased words with mentions, channels, links, emails and HTML entities taken out. */
function plainWords(message: string): string[] {
  return message
    .replace(/<[@#!][^>]*>/g, " ") // <@U123>, <#C123|general>, <!here>
    .replace(/<https?:[^>]*>/gi, " ") // Slack links
    .replace(/https?:\/\/\S+|www\.\S+/gi, " ")
    .replace(/&[a-z]+;|&#\d+;/gi, " ")
    .replace(/\S*@\S+/g, " ") // emails, @names
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u);
}

/** The message's significant words, in order, lower-cased, each once. */
export function messageKeywords(message: string, max = MAX_MESSAGE_WORDS, skip: ReadonlySet<string> = new Set()): string[] {
  const words: string[] = [];
  for (const raw of plainWords(message)) {
    const word = raw.replace(/'/g, "");
    if (word.length < 4 || /\d/.test(word) || !/^\p{L}+$/u.test(word)) continue;
    if (STOP_WORDS.has(word) || skip.has(word) || words.includes(word)) continue;
    words.push(word);
    if (words.length >= max) break;
  }
  return words;
}

/** The type's own words: its GIF words, or its title (commas become spaces). */
export function typeWords(type: { title: string; gifKeywords: string }): string {
  const words = type.gifKeywords.trim() || type.title.trim();
  return words.toLowerCase().replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim();
}

/** The search: type words, then (Match my message) up to four from the message; at most 100 characters. */
export function gifQuery(input: { type: { title: string; gifKeywords: string }; message?: string; matchMessage: boolean; search?: string | null }): string {
  // A search the giver typed wins (provider mode only): its words, without mentions, links or digits.
  const typed = (input.search ?? "").trim();
  if (typed) {
    const words = plainWords(typed).map((w) => w.replace(/'/g, "")).filter((w) => /^\p{L}+$/u.test(w));
    const search = words.slice(0, 6).join(" ").slice(0, MAX_QUERY_LENGTH).trim();
    if (search) return search;
  }
  const base = typeWords(input.type);
  const extra = input.matchMessage && input.message ? messageKeywords(input.message, MAX_MESSAGE_WORDS, new Set(base.split(" "))) : [];
  return [base, ...extra].filter(Boolean).join(" ").slice(0, MAX_QUERY_LENGTH).trim();
}
