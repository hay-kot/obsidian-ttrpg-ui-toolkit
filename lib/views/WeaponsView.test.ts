import { beforeEach, describe, expect, it, vi } from "vitest";
import { App, MarkdownPostProcessorContext, MarkdownRenderer } from "obsidian";
import { KeyValueStore } from "lib/services/kv/kv";
import { msgbus } from "lib/services/event-bus";
import { WeaponsView } from "./WeaponsView";

const mountReactive = vi.fn();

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
    frontmatter: vi.fn(() => ({ proficiency_bonus: 2 })),
    onFrontmatterChange: vi.fn(() => vi.fn()),
    onAbilitiesChange: vi.fn(() => vi.fn()),
    md: vi.fn(() => ({ getSectionInfo: vi.fn().mockReturnValue({ text: "" }) })),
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
  used?: Record<string, number>;
  renderMarkdown: (md: string, el: HTMLElement) => void;
  onToggleUse: (key: string, index: number) => void;
};

function setup(source: string, store = new MockDataStore()) {
  const kv = new KeyValueStore(store);
  const view = new WeaponsView({} as App, kv);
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

describe("WeaponsView", () => {
  beforeEach(() => {
    mountReactive.mockClear();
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
