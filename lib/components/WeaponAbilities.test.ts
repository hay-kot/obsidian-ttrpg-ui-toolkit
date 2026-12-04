import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import WeaponAbilities from "./WeaponAbilities.vue";
import type { WeaponAbility } from "../types";

const venom: WeaponAbility = {
  key: "dagger of venom::venom",
  name: "Venom",
  description: "**Action:** coat the blade.",
  uses: 2,
  recharge: "Dawn",
  usage: "2/Dawn",
  resetOn: [{ event: "long-rest" }],
  save: "DC 15 CON",
};

describe("WeaponAbilities", () => {
  it("shows a static usage tag when uses are not tracked", () => {
    const wrapper = mount(WeaponAbilities, { props: { abilities: [venom] } });
    expect(wrapper.findAll(".dnd-ui-checkbox-button")).toHaveLength(0);
    expect(wrapper.text()).toContain("2/Dawn");
    expect(wrapper.text()).toContain("DC 15 CON");
  });

  it("renders one checkbox per use and emits toggles", async () => {
    const wrapper = mount(WeaponAbilities, { props: { abilities: [venom], used: { [venom.key]: 1 } } });
    const boxes = wrapper.findAll(".dnd-ui-checkbox-button");
    expect(boxes.map((b) => b.attributes("aria-pressed"))).toEqual(["true", "false"]);

    await boxes[1].trigger("click");
    expect(wrapper.emitted("toggleUse")).toEqual([[venom.key, 1]]);
  });

  it("passes descriptions to the markdown renderer, or falls back to text", () => {
    const render = vi.fn((md: string, el: HTMLElement) => {
      el.innerHTML = `<p>rendered:${md}</p>`;
    });
    const rendered = mount(WeaponAbilities, { props: { abilities: [venom], renderMarkdown: render } });
    expect(render).toHaveBeenCalledWith(venom.description, expect.any(HTMLElement));
    expect(rendered.find(".dnd-ui-weapon-ability-text p").text()).toBe(`rendered:${venom.description}`);

    const plain = mount(WeaponAbilities, { props: { abilities: [venom] } });
    expect(plain.find(".dnd-ui-weapon-ability-text").text()).toBe(venom.description);
  });
});
