import { ref } from "vue";
import { App, MarkdownPostProcessorContext, MarkdownRenderer, TFile } from "obsidian";
import WeaponRows from "../components/WeaponRows.vue";
import * as AbilityService from "lib/domains/abilities";
import * as Fm from "lib/domains/frontmatter";
import * as WeaponsService from "lib/domains/weapons";
import { documentText, documentTextFor } from "lib/services/document-text";
import { msgbus } from "lib/services/event-bus";
import { KeyValueStore } from "lib/services/kv/kv";
import { AbilityBlock, Frontmatter, MarkdownRenderFn, WeaponItem, WeaponsState } from "lib/types";
import { hasTemplateVariablesDeep, processTemplatesDeep, templateContextFromText } from "lib/utils/template";
import { BaseView } from "./BaseView";
import { TemplateAwareComponent } from "./TemplateAwareComponent";

export class WeaponsView extends BaseView {
  public codeblock = "weapons";
  private kv: KeyValueStore;

  constructor(app: App, kv: KeyValueStore) {
    super(app);
    this.kv = kv;
  }

  public render(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    const cmp = new WeaponsComponent(el, source, this.app, ctx, this.kv);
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

  private kv: KeyValueStore;
  private obsidianApp: App;
  private sourcePath: string;
  private propsRef = ref<Record<string, unknown>>({});
  private mounted = false;
  private items: WeaponItem[] = [];
  private state: WeaponsState = { used: {} };
  private stateKey: string | undefined;
  private characterPath: string | undefined;
  private unwatchCharacter: (() => void) | undefined;

  constructor(el: HTMLElement, source: string, app: App, ctx: MarkdownPostProcessorContext, kv: KeyValueStore) {
    super(el, source, app, ctx);
    this.kv = kv;
    this.obsidianApp = app;
    this.sourcePath = ctx.sourcePath;
  }

  onload() {
    super.onload();
    this.addUnloadFn(() => this.unwatchCharacter?.());
    if (!this.stateKey) return;

    this.addUnloadFn(
      msgbus.subscribe(this.sourcePath, "reset", (event) => {
        const abilities = this.items.flatMap((item) => item.abilities);
        this.saveState(WeaponsService.applyReset(this.state, abilities, event.eventType, event.amount));
      })
    );
    void this.loadState();
  }

  private async loadState() {
    if (!this.stateKey) return;
    try {
      const saved = await this.kv.get<WeaponsState>(this.stateKey);
      if (saved && typeof saved.used === "object" && saved.used !== null) {
        this.state = saved;
        this.updateProps();
      }
    } catch (error) {
      console.error(`Error loading weapons state for ${this.stateKey}:`, error);
    }
  }

  private saveState(next: WeaponsState) {
    this.state = next;
    this.updateProps();
    if (!this.stateKey) return;
    this.kv.set(this.stateKey, next).catch((error: unknown) => {
      console.error(`Error saving weapons state for ${this.stateKey}:`, error);
    });
  }

  private readonly renderMarkdown: MarkdownRenderFn = (markdown, el) => {
    void MarkdownRenderer.render(this.obsidianApp, markdown, el, this.sourcePath, this);
  };

  protected processAndRender() {
    const weaponsBlock = WeaponsService.parseWeaponsBlock(this.source);
    this.stateKey = weaponsBlock.state_key;
    const character = this.characterSource();

    let abilityBlock: AbilityBlock;
    try {
      abilityBlock = AbilityService.parseAbilityBlockFromText(character.text, character.frontmatter);
    } catch {
      abilityBlock = DEFAULT_ABILITY_BLOCK;
    }

    let rawItems = weaponsBlock.items;
    if (hasTemplateVariablesDeep(rawItems)) {
      rawItems = processTemplatesDeep(rawItems, templateContextFromText(character.frontmatter, character.text));
    }

    this.items = rawItems.map((raw) =>
      WeaponsService.resolveWeapon(raw, abilityBlock, character.frontmatter.proficiency_bonus)
    );

    if (!this.mounted) {
      this.updateProps();
      this.mountReactive(WeaponRows, this.propsRef);
      this.mounted = true;
    } else {
      this.updateProps();
    }
  }

  /**
   * The note that holds the character's frontmatter and ability block: the file named by
   * `character_file` when it resolves, else this note.
   */
  private characterSource(): { frontmatter: Frontmatter; text: string } {
    const local = this.fileContext.frontmatter();
    const file = local.character_file ? this.resolveFile(String(local.character_file)) : null;
    this.watchCharacter(file?.path);

    if (!file) {
      return { frontmatter: local, text: documentTextFor(this.containerEl, this.fileContext.md()) };
    }

    const remote = this.obsidianApp.metadataCache.getCache(file.path)?.frontmatter;
    return { frontmatter: Fm.anyIntoFrontMatter(remote || {}), text: documentText.get(file.path) };
  }

  // The local change listeners only cover this note, so edits to the character file need their own.
  private watchCharacter(path: string | undefined) {
    if (path === this.characterPath) return;
    this.unwatchCharacter?.();
    this.unwatchCharacter = undefined;
    this.characterPath = path;
    if (!path) return;

    const unsubscribers = [
      msgbus.subscribe(path, "fm:changed", () => this.processAndRender()),
      msgbus.subscribe(path, "abilities:changed", () => this.processAndRender()),
    ];
    this.unwatchCharacter = () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }

  private resolveFile(name: string): TFile | null {
    const linkpath = name.replace(/^\[\[|\]\]$/g, "");
    return this.obsidianApp.metadataCache.getFirstLinkpathDest(linkpath, this.sourcePath);
  }

  private updateProps() {
    this.propsRef.value = {
      items: this.items,
      used: this.stateKey ? { ...this.state.used } : undefined,
      renderMarkdown: this.renderMarkdown,
      onToggleUse: (key: string, index: number) => {
        this.saveState(WeaponsService.toggleUse(this.state, key, index));
      },
    };
  }
}
