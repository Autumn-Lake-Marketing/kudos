import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { GIFT_CODE_PREFIX, GiftCodeKeyError, GiftCodeUnreadableError, giftCodeKeys, openGiftCode, sealGiftCode } from "@/lib/points/gift-codes";
import { notifyRequester } from "@/lib/redemptions/notify";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const KEY = randomBytes(32).toString("base64");
const OTHER = randomBytes(32).toString("base64");
const CODE = "TEST-CODE-ENCRYPT-1234";
const keys = (current: string | undefined, previous?: string) => giftCodeKeys({ KUDOS_GIFT_CODE_KEY: current, KUDOS_GIFT_CODE_PREVIOUS_KEY: previous });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("F29: gift card codes are encrypted at rest", () => {
  it("round-trips, and what's stored isn't the code", () => {
    const sealed = sealGiftCode(CODE, keys(KEY));
    expect(sealed.startsWith(GIFT_CODE_PREFIX)).toBe(true);
    expect(sealed).not.toContain(CODE);
    expect(sealed.split(":")).toHaveLength(5);
    expect(openGiftCode(sealed, keys(KEY))).toBe(CODE);
    // A fresh IV every time.
    expect(sealGiftCode(CODE, keys(KEY))).not.toBe(sealed);
  });

  it("older plain-text codes still read", () => {
    expect(openGiftCode("LEGACY-PLAIN-CODE", keys(KEY))).toBe("LEGACY-PLAIN-CODE");
    expect(openGiftCode("https://testflight.tremendous.com/rewards/redeem/abc", keys(undefined))).toBe("https://testflight.tremendous.com/rewards/redeem/abc");
  });

  it("a wrong key fails closed (no code), with a message that's safe to show an admin", () => {
    const sealed = sealGiftCode(CODE, keys(KEY));
    expect(() => openGiftCode(sealed, keys(OTHER))).toThrow(GiftCodeUnreadableError);
    expect(() => openGiftCode(sealed, keys(OTHER))).toThrow(/can't be read with the current KUDOS_GIFT_CODE_KEY/);
    expect(() => openGiftCode(sealed, keys(undefined))).toThrow(/encrypted, but KUDOS_GIFT_CODE_KEY isn't set/);
    // Flip one byte of the ciphertext: the auth tag no longer matches.
    const [prefix, version, iv, ct, tag] = sealed.split(":");
    const bytes = Buffer.from(ct!, "base64url");
    bytes[0] = bytes[0]! ^ 0xff;
    const tampered = [prefix, version, iv, bytes.toString("base64url"), tag].join(":");
    expect(() => openGiftCode(tampered, keys(KEY))).toThrow(GiftCodeUnreadableError);
    try {
      openGiftCode(sealed, keys(OTHER));
    } catch (error) {
      expect(String(error)).not.toContain(CODE);
      expect(String(error)).not.toContain(sealed);
    }
  });

  it("rotation: the previous key still reads older codes; new ones use the current key", () => {
    const old = sealGiftCode(CODE, keys(OTHER));
    const rotated = keys(KEY, OTHER);
    expect(openGiftCode(old, rotated)).toBe(CODE);
    expect(openGiftCode(sealGiftCode(CODE, rotated), keys(KEY))).toBe(CODE);
  });

  it("no key: saved as before (plain text), with one warning that never includes the code", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/points/gift-codes");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(fresh.sealGiftCode(CODE, keys(undefined))).toBe(CODE);
    fresh.sealGiftCode(CODE, keys(undefined));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/KUDOS_GIFT_CODE_KEY isn't set/);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CODE);
  });

  it("a malformed key is refused rather than used", () => {
    expect(() => keys("not-a-real-key")).toThrow(GiftCodeKeyError);
    expect(() => keys(randomBytes(16).toString("base64"))).toThrow(/must be 32 random bytes/);
  });

  describe("through the store", () => {
    async function shippedWithCode() {
      const store = MemoryStore.fromFakeData(buildFakeData());
      store.people.forEach((p, i) => (p.slackUserId = `U0SEED${i}`));
      const r = store.redemptions.find((x) => x.status === "ordered" && x.denominationId)!;
      await store.transitionRedemption({ redemptionId: r.id, to: "shipped", actor: "admin@example.com", giftCardCode: CODE });
      return { store, id: r.id };
    }

    it("stores the sealed value and reads the code back", async () => {
      vi.stubEnv("KUDOS_GIFT_CODE_KEY", KEY);
      const { store, id } = await shippedWithCode();
      expect(store.giftCardCodes.get(id)!.startsWith(GIFT_CODE_PREFIX)).toBe(true);
      expect(await store.getGiftCardCode(id)).toBe(CODE);
    });

    it("with the wrong key nothing is shown or sent, and the DM error doesn't contain the code", async () => {
      vi.stubEnv("KUDOS_GIFT_CODE_KEY", KEY);
      const { store, id } = await shippedWithCode();
      vi.stubEnv("KUDOS_GIFT_CODE_KEY", OTHER);
      await expect(store.getGiftCardCode(id)).rejects.toThrow(GiftCodeUnreadableError);
      const slack = new FakeSlackClient();
      const result = await notifyRequester({ store, slack }, (await store.getRedemption(id))!);
      expect(result.sent).toBe(0);
      expect(slack.posted).toHaveLength(0);
      expect(JSON.stringify(result.errors)).not.toContain(CODE);
    });
  });
});

describe("F29 (review round 1): a malformed key setting never crashes a read", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("plain-text codes still read, and encrypted ones fail closed with a notice", async () => {
    const sealed = sealGiftCode(CODE, keys(KEY));
    vi.stubEnv("KUDOS_GIFT_CODE_KEY", "not-a-real-key");
    expect(openGiftCode("LEGACY-PLAIN-CODE")).toBe("LEGACY-PLAIN-CODE");
    expect(() => openGiftCode(sealed)).toThrow(GiftCodeUnreadableError);
    expect(() => openGiftCode(sealed)).toThrow(/KUDOS_GIFT_CODE_KEY must be 32 random bytes/);
  });
});
