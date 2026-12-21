/** The parts every Kudos email shares (pure): escaping, one-line subjects, and the plain HTML pieces. */

export const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** One line for a subject: no line breaks, at most 150 characters. */
export const oneLine = (text: string, max = 150) => {
  const flat = text.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  return flat.length <= max ? flat : `${[...flat].slice(0, max - 1).join("")}…`;
};

export const htmlWrap = (parts: readonly string[]) =>
  ['<div style="font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; font-size: 15px; line-height: 1.5; color: #0b0b0b; max-width: 560px">', ...parts, "</div>"].join("\n");

export const htmlButton = (href: string, label: string) =>
  `<p style="margin: 20px 0"><a href="${escapeHtml(href)}" style="display: inline-block; padding: 10px 18px; border-radius: 8px; background: #5b45c9; color: #ffffff; text-decoration: none; font-weight: 600">${escapeHtml(label)}</a></p>`;

/** The small print: `text`, then a link to change it (when the site's address is known). */
export const htmlFooter = (text: string, link: { href: string | null; label: string } | null = null) =>
  `<p style="margin: 24px 0 0; font-size: 13px; color: #898781">${escapeHtml(text)}${link?.href ? ` <a href="${escapeHtml(link.href)}" style="color: #5b45c9">${escapeHtml(link.label)}</a>` : ""}</p>`;
