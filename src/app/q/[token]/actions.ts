"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { appTimezone, siteUrl } from "@/lib/config";
import { getNotificationSlack } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { turnstileKeys } from "@/lib/qr/config";
import { checkFormToken, clientHash, clientIp, personClientHash } from "@/lib/qr/form-token";
import { clientRules, codeRules, HONEYPOT_FIELD } from "@/lib/qr/limits";
import { announceQrKudos, notifyQrModerators } from "@/lib/qr/moderation";
import { allowedOrigins, isSameOrigin } from "@/lib/qr/origin";
import { QR_TEXT, qrTeammate, resolveQrCode } from "@/lib/qr/public";
import { cleanLine, cleanMessage, MAX_QR_RECIPIENTS, messageProblem, visitorProblem } from "@/lib/qr/text";
import { TURNSTILE_FIELD, verifyTurnstile } from "@/lib/qr/turnstile";

export type QrFormResult = { ok: boolean; message: string; field?: "recipients" | "message" | "name" | "org" | "email" } | null;

/** Refusals the database words for the sender (their own input); anything else is generic. */
const SENDER_FIXABLE = /^(Pick who you're recognizing|You can recognize up to|Pick people from the list|Write a message|Keep it to 2 links|Remove the special characters|Add your name|Keep the organization|That email doesn't look right|You can't recognize yourself|Leave links out|That message is too long)/;

/**
 * The QR form (internal and external). In order: same origin; the token resolves to an active code
 * (nothing else is read before); internal codes need the signed-in teammate. Then, with nothing
 * counted yet: the honeypot (a bot is told "thanks" and nothing is saved); the signed form token
 * (3 seconds to 2 hours old, this code; its nonce is the one-time key); the 24-hour spam block; the
 * fields. Then one send is counted for the client (a visitor's address, by its /64 for IPv6; the
 * teammate on an internal code); Turnstile on visitor forms when it's set up; and only then one
 * for the code's daily budget, so requests that never loaded the page or solved the captcha can't
 * use it up. Finally kudos_qr_submit() (service role), which checks scope, limits, the spam block
 * and the sender again. Visitors' notes always wait for a moderator; nothing is posted before an
 * approval.
 */
export async function submitQrAction(token: string, _prev: QrFormResult, formData: FormData): Promise<QrFormResult> {
  const h = await headers();
  if (!isSameOrigin(h.get("origin"), allowedOrigins(h, siteUrl()))) return { ok: false, message: QR_TEXT.tryLater };
  const resolved = await resolveQrCode(token);
  if (!resolved) return { ok: false, message: `${QR_TEXT.inactive}.` };
  const { code, store, key } = resolved;

  let giverId: string | null = null;
  if (code.mode === "internal") {
    const me = await qrTeammate();
    if (!me.ok) return { ok: false, message: me.reason === "signed_out" ? QR_TEXT.signIn : QR_TEXT.notTeammate };
    giverId = me.person.id;
  }

  const thanks = code.mode === "external" ? QR_TEXT.thanksVisitor : code.moderated ? QR_TEXT.thanksReview : QR_TEXT.sent;
  if ((formData.get(HONEYPOT_FIELD)?.toString() ?? "") !== "") return { ok: true, message: thanks };

  const checked = checkFormToken(formData.get("formToken")?.toString() ?? "", { key, codeId: code.id, now: new Date() });
  if (!checked.ok) return { ok: false, message: checked.reason === "expired" ? QR_TEXT.expired : checked.reason === "too_fast" ? QR_TEXT.tooFast : QR_TEXT.tryLater };

  const ip = clientIp(h);
  const hash = giverId ? personClientHash(giverId, key) : clientHash(ip, key);
  if (await store.qrClientBlocked(code.id, hash)) return { ok: false, message: QR_TEXT.tryLater };

  const recipientIds = [...new Set(formData.getAll("recipientIds").map((v) => v.toString()).filter(Boolean))];
  if (recipientIds.length === 0) return { ok: false, field: "recipients", message: "Pick who you're recognizing." };
  if (recipientIds.length > MAX_QR_RECIPIENTS) return { ok: false, field: "recipients", message: `You can recognize up to ${MAX_QR_RECIPIENTS} people at once.` };
  const message = cleanMessage(formData.get("message")?.toString() ?? "");
  const messageError = messageProblem(message, { kudos: code.mode === "internal" });
  if (messageError) return { ok: false, field: "message", message: `${messageError}.` };
  const visitor = { name: cleanLine(formData.get("name")?.toString() ?? ""), org: cleanLine(formData.get("org")?.toString() ?? ""), email: cleanLine(formData.get("email")?.toString() ?? "").toLowerCase() };
  if (code.mode === "external") {
    const problem = visitorProblem(visitor);
    if (problem) return { ok: false, field: problem.field, message: `${problem.error}.` };
  }

  if (await store.takeQrRate("submit", clientRules("submit", code.id, hash))) return { ok: false, message: QR_TEXT.tryLater };
  const turnstile = turnstileKeys();
  if (code.mode === "external" && turnstile) {
    const passed = await verifyTurnstile({ secret: turnstile.secretKey, token: formData.get(TURNSTILE_FIELD)?.toString() ?? "", ip });
    if (!passed) return { ok: false, message: QR_TEXT.tryLater };
  }
  if (await store.takeQrRate("submit", codeRules("submit", code.id))) return { ok: false, message: QR_TEXT.tryLater };

  let result;
  try {
    result = await store.submitQr({
      codeId: code.id,
      mode: code.mode,
      requestKey: checked.nonce,
      clientHash: hash,
      recipientIds,
      message,
      giverId,
      ...(code.mode === "external" ? { name: visitor.name, org: visitor.org || null, email: visitor.email || null } : {}),
      timeZone: appTimezone(),
    });
  } catch (error) {
    if (error instanceof PointsRuleError) {
      if (/^This code isn't active/.test(error.message)) return { ok: false, message: `${QR_TEXT.inactive}.` };
      if (SENDER_FIXABLE.test(error.message)) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
      if (/out of date/.test(error.message)) return { ok: false, message: QR_TEXT.expired };
      return { ok: false, message: QR_TEXT.tryLater };
    }
    console.error("QR submit failed", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: QR_TEXT.tryLater };
  }

  const slack = getNotificationSlack();
  if (result.created && slack) {
    if (result.kind === "recognition") {
      const recognition = result.recognition;
      after(async () => {
        const sent = await notifyQrModerators({ store, slack }, recognition);
        if (sent.errors.length > 0) console.error("QR moderator DM errors", recognition.id, sent.errors);
      });
    } else {
      const kudos = result.kudos;
      after(async () => {
        const errors = await announceQrKudos({ store, slack }, kudos);
        if (errors.length > 0) console.error("QR kudos announce errors", kudos.id, errors);
      });
    }
  }
  return { ok: true, message: thanks };
}
