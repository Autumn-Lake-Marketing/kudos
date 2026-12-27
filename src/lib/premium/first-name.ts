/**
 * The first name for the public status page, however a name was saved: "Dana Levi", "Levi, Dana",
 * "dana.levi", "dana.levi@…". Never the last name. kudos_first_name() in the database is the same.
 */
const AFTER_A_NAME = /^(jr|sr|ii|iii|iv|esq|phd|md|do|np|pa|rn|lpn|cna|cpa|mba|msw|lcsw|lnha)$/;

export function firstNameOf(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim();
  const [before = "", after = ""] = clean.split(",").map((part) => part.trim());
  // "Levi, Dana", but not "Dana Levi, RN".
  const given = after && !AFTER_A_NAME.test(after.replaceAll(".", "").toLowerCase()) ? after : before;
  if (given.includes(" ")) return given.split(" ")[0]!;
  return /[^._]+/.exec(given.split("@")[0]!)?.[0] ?? given;
}
