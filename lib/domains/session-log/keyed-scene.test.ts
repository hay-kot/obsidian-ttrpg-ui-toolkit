import { describe, it, expect } from "vitest";
import { appendKeyedScene, formatKeyedScene, nextSceneNumber } from "./keyed-scene";

describe("nextSceneNumber", () => {
  it("increments a current scene marker and keeps two-digit padding", () => {
    expect(nextSceneNumber("S03")).toBe("04");
    expect(nextSceneNumber("S09")).toBe("10");
    expect(nextSceneNumber("S9")).toBe("10");
    expect(nextSceneNumber("S12")).toBe("13");
    expect(nextSceneNumber("S099")).toBe("100");
  });

  it("starts at 01 when no scene exists yet", () => {
    expect(nextSceneNumber(undefined)).toBe("01");
    expect(nextSceneNumber("")).toBe("01");
  });
});

describe("formatKeyedScene", () => {
  it("emits a world event with CF adjustment and a scene-opening consequence", () => {
    expect(
      formatKeyedScene({
        trigger: "Encounter · Deadly Fight",
        number: "04",
        title: "Stones in the Combe",
        cf: "+1",
      })
    ).toBe(["! [CF+1] Keyed Scene: Encounter · Deadly Fight", "=> S04 Stones in the Combe"].join("\n"));
  });

  it("omits the CF tag when unchanged and handles an empty trigger", () => {
    expect(formatKeyedScene({ number: "S05", title: "Ambush at the Ford", cf: "" })).toBe(
      ["! Keyed Scene", "=> S05 Ambush at the Ford"].join("\n")
    );
  });

  it("appends cleanly to another block's emitted lines", () => {
    const out = appendKeyedScene("@(Party) Encounter · Deadly Fight: the Sentry's check", {
      trigger: "Encounter · Deadly Fight",
      number: "04",
      title: "Stones in the Combe",
      cf: "+1",
    });
    expect(out).toBe(
      [
        "@(Party) Encounter · Deadly Fight: the Sentry's check",
        "! [CF+1] Keyed Scene: Encounter · Deadly Fight",
        "=> S04 Stones in the Combe",
      ].join("\n")
    );
  });
});
