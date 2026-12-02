import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, MarkdownPostProcessorContext, MarkdownRenderer } from "obsidian";
import { documentText } from "lib/services/document-text";
import { KeyValueStore } from "lib/services/kv/kv";
import { msgbus } from "lib/services/event-bus";
import type { WeaponItem } from "lib/types";
import { WeaponsView } from "./WeaponsView";

const mountReactive = vi.fn();
const note = vi.hoisted(() => ({
  frontmatter: { proficiency_bonus: 2 } as Record<string, unknown>,
  text: "",
}));

vi.mock("./VueMarkdown", () => ({
  VueMarkdown: class {
    containerEl: HTMLElement;
    private unloads: (() => void)[] = [];
    constructor(el: HTMLElement) {
      this.containerEl = el;
    }
    mount = vi.fn();
    mountReactive = mountReactive;
    addUnloadFn(fn: () => void) {
      this.unloads.push(fn);
    }
  },
}));

vi.mock("./filecontext", () => ({
  useFileContext: vi.fn(() => ({
    frontmatter: vi.fn(() => note.frontmatter),
    onFrontmatterChange: vi.fn(() => vi.fn()),
    onAbilitiesChange: vi.fn(() => vi.fn()),
    md: vi.fn(() => ({ getSectionInfo: vi.fn(() => ({ text: note.text })) })),
  })),
}));

class MockDataStore {
  data: unknown = {};
  async loadData() {
    return this.data;
  }
  async saveData(data: unknown) {
    this.data = data;
  }
}

const SOURCE = `
state_key: test-weapons
items:
  - name: Dagger of Venom
    damage: 1d4
    abilities:
      - name: Venom
        uses: 2
        recharge: dawn
        description: "**Action:** coat the blade."
`;

type Props = {
  items: WeaponItem[];
  used?: Record<string, number>;
  renderMarkdown: (md: string, el: HTMLElement) => void;
  onToggleUse: (key: string, index: number) => void;
};

function setup(source: string, store = new MockDataStore(), app = {} as App) {
  const kv = new KeyValueStore(store);
  const view = new WeaponsView(app, kv);
  let child: { onload(): void } | null = null;
  const ctx = {
    sourcePath: "note.md",
    addChild: vi.fn((c) => (child = c)),
  } as unknown as MarkdownPostProcessorContext;

  view.render(source, document.createElement("div"), ctx);
  child!.onload();

  const propsRef = mountReactive.mock.calls[mountReactive.mock.calls.length - 1][1] as { value: Props };
  return { kv, store, propsRef };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const KEY = "dagger of venom::venom";

const abilityBlock = (strength: number) => `\`\`\`ability\nabilities:\n  strength: ${strength}\n\`\`\`\n`;

describe("WeaponsView", () => {
  beforeEach(() => {
    mountReactive.mockClear();
    note.frontmatter = { proficiency_bonus: 2 };
    note.text = "";
  });

  afterEach(() => {
    documentText.clear();
  });

  it("fills templates from the note's frontmatter and abilities", () => {
    note.frontmatter = { proficiency_bonus: 2, weapon_bonus: 2 };
    note.text = abilityBlock(16);
    const { propsRef } = setup(`
items:
  - name: Longsword
    damage: "1d{{add 6 frontmatter.weapon_bonus}}"
    bonus: "{{frontmatter.weapon_bonus}}"
    description: "STR mod is {{modifier abilities.strength}}"
    extra_damage:
      - { damage: "{{frontmatter.weapon_bonus}}d6", type: fire }
`);
    const [item] = propsRef.value.items;
    expect(item.attackBonus).toBe(7); // +3 STR, +2 proficiency, +2 magic
    expect(item.damage).toBe("1d8+5");
    expect(item.description).toBe("STR mod is 3");
    expect(item.extraDamage).toEqual([{ damage: "2d6", type: "fire", condition: undefined }]);
  });

  it("reads abilities and frontmatter from character_file", async () => {
    note.frontmatter = { proficiency_bonus: 2, character_file: "[[Din]]" };
    note.text = abilityBlock(10);
    const app = {
      vault: { getFileByPath: (path: string) => ({ path }), cachedRead: vi.fn(async () => abilityBlock(18)) },
      metadataCache: {
        getFirstLinkpathDest: vi.fn((name: string) => (name === "Din" ? { path: "Din.md" } : null)),
        getCache: vi.fn(() => ({ frontmatter: { level: 9 } })),
      },
    } as unknown as App;
    documentText.init(app);

    const { propsRef } = setup("items:\n  - name: Greataxe\n    damage: 1d12", new MockDataStore(), app);
    // The character file's text loads async; its fm:changed re-renders the block.
    await vi.waitFor(() => expect(propsRef.value.items[0].attackBonus).toBe(8)); // +4 STR, +4 proficiency (level 9)
    expect(propsRef.value.items[0].damage).toBe("1d12+4");
  });

  it("persists toggled uses under the block's state_key", async () => {
    const { kv, propsRef } = setup(SOURCE);
    await flush();
    expect(propsRef.value.used).toEqual({});

    propsRef.value.onToggleUse(KEY, 1);
    expect(propsRef.value.used).toEqual({ [KEY]: 2 });
    await flush();
    expect(await kv.get("test-weapons")).toEqual({ used: { [KEY]: 2 } });
  });

  it("loads saved state and clears it on a long rest", async () => {
    const store = new MockDataStore();
    store.data = { state: { "test-weapons": { used: { [KEY]: 2 } } } };
    const { propsRef } = setup(SOURCE, store);
    await flush();
    expect(propsRef.value.used).toEqual({ [KEY]: 2 });

    msgbus.publish("note.md", "reset", { filePath: "note.md", eventType: "short-rest" });
    expect(propsRef.value.used).toEqual({ [KEY]: 2 });

    msgbus.publish("note.md", "reset", { filePath: "note.md", eventType: "long-rest" });
    expect(propsRef.value.used).toEqual({ [KEY]: 0 });
  });

  it("leaves uses untracked without a state_key", () => {
    const { propsRef } = setup(SOURCE.replace("state_key: test-weapons\n", ""));
    expect(propsRef.value.used).toBeUndefined();
  });

  it("renders markdown through Obsidian's renderer", () => {
    const { propsRef } = setup(SOURCE);
    const el = document.createElement("div");
    propsRef.value.renderMarkdown("**bold**", el);
    expect(MarkdownRenderer.render).toHaveBeenCalledWith(
      expect.anything(),
      "**bold**",
      el,
      "note.md",
      expect.anything()
    );
  });
});
