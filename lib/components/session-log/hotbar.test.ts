import { describe, expect, it } from "vitest";
import type { SessionFeatureCard } from "../../domains/session-log/card-types";
import { tabOf } from "./hotbar";

const card = (over: Partial<SessionFeatureCard> = {}): SessionFeatureCard =>
  ({ id: "c", name: "Spend Downtime", bucket: "list", ...over }) as SessionFeatureCard;

describe("tabOf", () => {
  it("puts a GM stack played for the party under Party", () => {
    expect(tabOf(card(), { actorType: "gm", bucket: "list", party: true })).toBe("Party");
  });
  it("keeps other GM cards under Story", () => {
    expect(tabOf(card(), { actorType: "gm", bucket: "list" })).toBe("Story");
  });
});
