import { MarkdownPostProcessorContext } from "obsidian";
import WeaponItemCards from "../components/WeaponItemCards.vue";
import WeaponRows from "../components/WeaponRows.vue";
import * as AbilityService from "lib/domains/abilities";
import * as WeaponsService from "lib/domains/weapons";
import { documentTextFor } from "lib/services/document-text";
import { AbilityBlock } from "lib/types";
import { BaseView } from "./BaseView";
import { TemplateAwareComponent } from "./TemplateAwareComponent";

export class WeaponsView extends BaseView {
  public codeblock = "weapons";

  public render(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    const cmp = new WeaponsComponent(el, source, this.app, ctx);
    ctx.addChild(cmp);
  }
}

const DEFAULT_ABILITY_BLOCK: AbilityBlock = {
  abilities: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10 },
  bonuses: [],
  proficiencies: [],
};

class WeaponsComponent extends TemplateAwareComponent {
  protected alwaysRerenderOnChange = true;

  protected processAndRender() {
    const weaponsBlock = WeaponsService.parseWeaponsBlock(this.source);
    const frontmatter = this.fileContext.frontmatter();
    const documentText = documentTextFor(this.containerEl, this.fileContext.md());

    let abilityBlock: AbilityBlock;
    try {
      abilityBlock = AbilityService.parseAbilityBlockFromText(documentText, frontmatter);
    } catch {
      abilityBlock = DEFAULT_ABILITY_BLOCK;
    }

    const items = weaponsBlock.items.map((raw) =>
      WeaponsService.resolveWeapon(raw, abilityBlock, frontmatter.proficiency_bonus)
    );

    this.mount(weaponsBlock.layout === "cards" ? WeaponItemCards : WeaponRows, { items });
  }
}
