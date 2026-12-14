import { describe, expect, it } from "vitest";
import {
  detectPageGate,
  importDdbBook,
  normalizeBookUrl,
  parseChapterHtml,
  parseSourceHref,
  parseToc,
  reconcileEmittedLinks,
  type DdbImportHost,
  type DdbImportOptions,
} from "./pipeline";

function createMemoryHost(existingNotes: string[] = []): {
  host: DdbImportHost;
  files: Map<string, string>;
  binaries: Map<string, Uint8Array>;
} {
  const files = new Map<string, string>();
  const binaries = new Map<string, Uint8Array>();
  for (const p of existingNotes) files.set(p, "# Existing\n");

  const host: DdbImportHost = {
    async writeText(path, text) {
      files.set(path, text);
    },
    async writeBinary(path, bytes) {
      binaries.set(path, bytes);
    },
    async remove(path) {
      files.delete(path);
      binaries.delete(path);
    },
    async rename(from, to) {
      const bin = binaries.get(from);
      if (bin) {
        binaries.delete(from);
        binaries.set(to, bin);
      }
      const txt = files.get(from);
      if (txt !== undefined) {
        files.delete(from);
        files.set(to, txt);
      }
    },
    async listNotes(dir) {
      const prefix = `${dir.replace(/\/+$/, "")}/`;
      return [...files.keys()].filter((k) => k.startsWith(prefix) && k.endsWith(".md"));
    },
    async fetchImage(url) {
      const wide = /banner|center|cover/i.test(url);
      return {
        width: wide ? 1200 : 400,
        height: wide ? 600 : 400,
        bytes: new Uint8Array([1, 2, 3, 4]),
        ext: "webp",
      };
    },
  };

  return { host, files, binaries };
}

const DEFAULT_DDB_OPTIONS: DdbImportOptions = {
  title: "The Book of Many Things",
  maxLines: 300,
  catalogMin: 8,
  images: true,
  ocr: false,
  entities: true,
};

describe("D&D Beyond URL & gate detection", () => {
  it("normalizes shorthand slugs and legacy /sources/<slug> URLs", () => {
    expect(normalizeBookUrl("tbomt")).toEqual({
      bookUrl: "https://www.dndbeyond.com/sources/dnd/tbomt",
      bookSlug: "tbomt",
    });
    expect(normalizeBookUrl("https://www.dndbeyond.com/sources/tbomt/")).toEqual({
      bookUrl: "https://www.dndbeyond.com/sources/dnd/tbomt",
      bookSlug: "tbomt",
    });
    expect(parseSourceHref("/sources/tbomt/rogue#DeckofMiscellany")).toEqual({
      bookSlug: "tbomt",
      chapterSlug: "rogue",
      anchor: "DeckofMiscellany",
    });
  });

  it("detects Marketplace redirects, sign-in pages, and bot challenges", () => {
    expect(
      detectPageGate("<html><body>Buy now</body></html>", "https://marketplace.dndbeyond.com/category/SRC-00109")?.kind
    ).toBe("marketplace");
    expect(detectPageGate("<html><body>Sign in</body></html>", "https://www.dndbeyond.com/sign-in")?.kind).toBe(
      "login"
    );
    expect(detectPageGate('<html><body><div id="px-captcha"></div></body></html>')?.kind).toBe("challenge");
    expect(
      detectPageGate(
        '<div class="p-article-content"><p>Open rules text.</p></div>',
        "https://www.dndbeyond.com/sources/dnd/free-rules"
      )
    ).toBeNull();
  });
});

describe("D&D Beyond Table of Contents", () => {
  it("extracts chapters, cover art, nested headings, and skips Credits by default", () => {
    const html = `
      <html>
        <head><title>The Book of Many Things - The Book of Many Things - Dungeons &amp; Dragons - Sources - D&amp;D Beyond</title></head>
        <body>
          <blockquote class="compendium-toc-blockquote">
            <a class="view-cover-art display-as-button ddb-lightbox-outer compendium-image-center"
               href="https://media.dndbeyond.com/compendium-images/tbomt/ui/book-of-many-things-cover-art.jpg">View Cover Art</a>
          </blockquote>
          <div class="compendium-toc-full">
            <div class="compendium-toc-full-text">
              <h3><a href="/sources/tbomt/fool">Ch. 1: Fool</a></h3>
              <ul>
                <li><a href="/sources/tbomt/fool#TheDeckinDD">The Deck in D&amp;D</a></li>
              </ul>
              <h3><a href="/sources/tbomt/key">Ch. 2: Key</a></h3>
              <ul>
                <li><a href="/sources/tbomt/key#ADeckofManyStories">A Deck of Many Stories</a></li>
                <ul>
                  <li><a href="/sources/tbomt/key#CustomizingYourDeck">Customizing Your Deck</a></li>
                </ul>
              </ul>
              <h3><a href="/sources/tbomt/rogue">Ch. 6: Rogue</a></h3>
              <ul>
                <li class="toc--index"><a href="/sources/tbomt/rogue#AmbitiousAssassin"><strong>Stat Block:</strong> Ambitious Assassin</a></li>
              </ul>
              <h3><a href="/sources/tbomt/credits">Credits</a></h3>
            </div>
          </div>
        </body>
      </html>
    `;
    const toc = parseToc(html, "tbomt");
    expect(toc.bookTitle).toBe("The Book of Many Things");
    expect(toc.coverUrl).toBe(
      "https://media.dndbeyond.com/compendium-images/tbomt/ui/book-of-many-things-cover-art.jpg"
    );
    expect(toc.chapters.map((c) => ({ num: c.number, title: c.title, slug: c.slug, skip: !!c.skip }))).toEqual([
      { num: "01", title: "Fool", slug: "fool", skip: false },
      { num: "02", title: "Key", slug: "key", skip: false },
      { num: "06", title: "Rogue", slug: "rogue", skip: false },
      { num: "", title: "Credits", slug: "credits", skip: true },
    ]);
    expect(toc.chapters[1].headings.map((h) => h.title)).toEqual(["A Deck of Many Stories", "Customizing Your Deck"]);
    expect(toc.chapters[2].headings.map((h) => h.title)).toEqual(["Ambitious Assassin"]);
  });
});

describe("D&D Beyond chapter & entity extraction (2014 + 2024)", () => {
  it("converts 2024 and 2014 statblocks, spells, magic items, feats, sidebars, Asteria notes, tables, artwork, and tooltips", async () => {
    const tocHtml = `
      <html>
        <head><title>The Book of Many Things - Dungeons &amp; Dragons - Sources - D&amp;D Beyond</title></head>
        <body>
          <div class="compendium-toc-full">
            <div class="compendium-toc-full-text">
              <h3><a href="/sources/tbomt/key">Ch. 2: Key</a></h3>
              <ul>
                <li><a href="/sources/tbomt/key#ADeckofManyStories">A Deck of Many Stories</a></li>
                <li><a href="/sources/tbomt/key#PreparingtoUsetheDeck">Preparing to Use the Deck</a></li>
              </ul>
              <h3><a href="/sources/tbomt/sage">Ch. 7: Sage</a></h3>
              <ul>
                <li><a href="/sources/tbomt/sage#FeatCartomancer">Feat: Cartomancer</a></li>
                <li><a href="/sources/tbomt/sage#Spells">Spells</a></li>
                <li><a href="/sources/tbomt/sage#MagicItems">Magic Items</a></li>
                <li><a href="/sources/tbomt/sage#Bestiary">Bestiary</a></li>
              </ul>
            </div>
          </div>
        </body>
      </html>
    `;
    const toc = parseToc(tocHtml, "tbomt");

    const keyChapterHtml = `
      <div class="p-article-content">
        <h1 id="Key">Ch. 2: Key</h1>
        <h2 id="ADeckofManyStories"><a href="#ADeckofManyStories" aria-hidden="true"></a>A Deck of Many Stories</h2>
        <p>
          Those affected have the
          <a class="tooltip-hover condition-tooltip" href="/sources/dnd/free-rules/rules-glossary#RestrainedCondition">restrained</a>
          condition until cured by
          <a class="tooltip-hover spell-tooltip" href="/spells/2129-greater-restoration">Greater Restoration</a>.
          Mischievous fey called
          <a class="tooltip-hover monster-tooltip" href="/monsters/3960630-riffler">Rifflers</a>
          carry the
          <a class="tooltip-hover magic-item-tooltip" href="/magic-items/7526643-deck-of-wonder">Deck of Wonder</a>
          (see <a href="/sources/tbomt/sage#DeckofWonder">chapter 7</a> and
          <a href="#CustomizingYourDeck">Customizing Your Deck</a>).
        </p>
        <a class="ddb-lightbox-outer compendium-image-center" href="https://media.dndbeyond.com/compendium-images/tbomt/banner-key.png">
          <img src="https://www.dndbeyond.com/attachments/thumbnails/tbomt/banner-key-thumb.png" class="ddb-lightbox-inner compendium-center-banner-img" />
        </a>
        <blockquote>
          <p>Hello there! I’ve snuck some notes throughout this book.</p>
          <p>−Asteria</p>
        </blockquote>
        <aside class="text--rules-sidebar" id="HandlingCards">
          <p>Handling the Deck</p>
          <p>Declare how many cards you draw before drawing.</p>
        </aside>
        <h2 id="PreparingtoUsetheDeck">Preparing to Use the Deck</h2>
        <h3 id="CustomizingYourDeck">Customizing Your Deck</h3>
        <table class="table-compendium">
          <caption><h4>d4 Card Quirks</h4></caption>
          <thead><tr><th>d4</th><th>Quirk</th></tr></thead>
          <tbody>
            <tr><td>1</td><td>Warm to the touch</td></tr>
            <tr><td>2</td><td>Whispers in Sylvan</td></tr>
            <tr><td>3</td><td>Smells of ozone</td></tr>
            <tr><td>4</td><td>Shimmers in moonlight</td></tr>
          </tbody>
        </table>
      </div>
    `;

    const sageChapterHtml = `
      <div class="p-article-content">
        <h2 id="CharacterOptions">Character Options</h2>
        <h3 id="FeatCartomancer">Feat: Cartomancer</h3>
        <p><em>Prerequisite: 4th Level, Spellcasting Feature</em></p>
        <p>You have learned to channel your magic through a deck of cards.</p>
        <h2 id="Spells">Spells</h2>
        <h3 id="SprayOfCards"><a href="#SprayOfCards" aria-hidden="true"></a><a class="tooltip-hover spell-tooltip" href="/spells/7526500-spray-of-cards">Spray of Cards</a></h3>
        <p><em>Level 2 Conjuration (Bard, Sorcerer, Warlock, Wizard)</em></p>
        <div class="spell-components">
          <p><strong>Casting Time:</strong> Action</p>
          <p><strong>Range:</strong> Self (15-foot cone)</p>
          <p><strong>Components:</strong> V, S, M (a deck of cards)</p>
          <p><strong>Duration:</strong> Instantaneous</p>
        </div>
        <p>You spray a 15-foot cone of spectral cards. Each creature in that area takes 2d10 Force damage.</p>
        <h3 id="AcidSplash"><a class="tooltip-hover spell-tooltip" href="/spells/1989-acid-splash">Acid Splash</a></h3>
        <p class="Core-Styles_Core-Metadata">Conjuration cantrip</p>
        <p class="Core-Styles_Core-Hanging"><span class="Serif-Character-Style_Bold-Serif">Casting T</span><span class="Serif-Character-Style_Bold-Serif">ime:</span> 1 action</p>
        <p class="Core-Styles_Core-Hanging"><span class="Serif-Character-Style_Bold-Serif">Range:</span> 60 feet</p>
        <p class="Core-Styles_Core-Hanging"><span class="Serif-Character-Style_Bold-Serif">Components:</span> V, S</p>
        <p class="Core-Styles_Core-Hanging-Last"><span class="Serif-Character-Style_Bold-Serif">Duration:</span> Instantaneous</p>
        <p class="Core-Styles_Core-Body">You hurl a bubble of acid.</p>
        <h2 id="MagicItems">Magic Items</h2>
        <h3 id="DeckofWonder"><a class="tooltip-hover magic-item-tooltip" href="/magic-items/7526643-deck-of-wonder">Deck of Wonder</a></h3>
        <p class="Core-Styles_Core-Metadata">Wondrous Item, Uncommon</p>
        <p>This ivory card box holds glimmering cards.</p>
        <h2 id="Bestiary">Bestiary</h2>
        <div class="stat-block">
          <h3 id="Riffler"><a class="tooltip-hover monster-tooltip" href="/monsters/3960630-riffler">Riffler</a></h3>
          <p>Small Fey, Chaotic Neutral</p>
          <p><strong>AC</strong> 15 <strong>Initiative</strong> +4 (14)</p>
          <p><strong>HP</strong> 49 (11d6 + 11)</p>
          <p><strong>Speed</strong> 30 ft.</p>
          <div class="stats">
            <table class="physical abilities-saves">
              <tbody>
                <tr><th>Str</th><td>8</td><td>−1</td><td>−1</td></tr>
                <tr><th>Dex</th><td>18</td><td>+4</td><td>+6</td></tr>
                <tr><th>Con</th><td>12</td><td>+1</td><td>+1</td></tr>
              </tbody>
            </table>
            <table class="mental abilities-saves">
              <tbody>
                <tr><th>Int</th><td>13</td><td>+1</td><td>+1</td></tr>
                <tr><th>Wis</th><td>14</td><td>+2</td><td>+4</td></tr>
                <tr><th>Cha</th><td>16</td><td>+3</td><td>+3</td></tr>
              </tbody>
            </table>
          </div>
          <p><strong>Skills</strong> <a class="tooltip-hover skill-tooltip" href="/skills/5">Stealth</a> +6</p>
          <p><strong>Immunities</strong> Psychic; Charmed, Frightened</p>
          <p><strong>Senses</strong> Darkvision 60 ft.; Passive Perception 12</p>
          <p><strong>Languages</strong> Common, Sylvan</p>
          <p><strong>CR</strong> 2 (XP 450; PB +2)</p>
          <p class="monster-header">Traits</p>
          <p><strong><em>Card Trickster.</em></strong> The riffler knows when a magical deck is within 60 feet.</p>
          <p class="monster-header">Actions</p>
          <p><strong><em>Card Slash.</em></strong> <em>Melee Attack Roll:</em> +6, reach 5 ft. <em>Hit:</em> 8 (1d8 + 4) Slashing damage.</p>
          <p><strong><em>Spellcasting.</em></strong> The riffler casts one of the following spells:</p>
          <p><strong>At Will:</strong> <a class="tooltip-hover spell-tooltip" href="/spells/2129-greater-restoration">Greater Restoration</a></p>
          <p class="monster-header">Legendary Actions</p>
          <p class="legendary-actions">Legendary Action Uses: 2. Immediately after another creature's turn, the riffler can expend a use.</p>
          <p><strong><em>Shuffle Step.</em></strong> The riffler teleports 15 feet.</p>
        </div>
        <div class="Basic-Text-Frame">
          <p class="Stat-Block-Styles_Stat-Block-Title"><a class="tooltip-hover monster-tooltip" href="/monsters/27734-avatar-of-death">Avatar of Death</a></p>
          <p class="Stat-Block-Styles_Stat-Block-Metadata">Medium undead, neutral evil</p>
          <p class="Stat-Block-Styles_Stat-Block-Data"><span class="Sans-Serif-Character-Styles_Bold-Sans-Serif">Armor Class</span> 20</p>
          <p class="Stat-Block-Styles_Stat-Block-Data"><span class="Sans-Serif-Character-Styles_Bold-Sans-Serif">Hit Points</span> 40 (8d8)</p>
          <p class="Stat-Block-Styles_Stat-Block-Data"><span class="Sans-Serif-Character-Styles_Bold-Sans-Serif">Speed</span> 60 ft., fly 60 ft. (hover)</p>
          <div class="stat-block-ability-scores">
            <div class="stat-block-ability-scores-stat"><div class="stat-block-ability-scores-heading">STR</div><div class="stat-block-ability-scores-data"><span class="stat-block-ability-scores-score">16</span><span class="stat-block-ability-scores-modifier">(+3)</span></div></div>
            <div class="stat-block-ability-scores-stat"><div class="stat-block-ability-scores-heading">DEX</div><div class="stat-block-ability-scores-data"><span class="stat-block-ability-scores-score">16</span><span class="stat-block-ability-scores-modifier">(+3)</span></div></div>
            <div class="stat-block-ability-scores-stat"><div class="stat-block-ability-scores-heading">CON</div><div class="stat-block-ability-scores-data"><span class="stat-block-ability-scores-score">16</span><span class="stat-block-ability-scores-modifier">(+3)</span></div></div>
            <div class="stat-block-ability-scores-stat"><div class="stat-block-ability-scores-heading">INT</div><div class="stat-block-ability-scores-data"><span class="stat-block-ability-scores-score">16</span><span class="stat-block-ability-scores-modifier">(+3)</span></div></div>
            <div class="stat-block-ability-scores-stat"><div class="stat-block-ability-scores-heading">WIS</div><div class="stat-block-ability-scores-data"><span class="stat-block-ability-scores-score">16</span><span class="stat-block-ability-scores-modifier">(+3)</span></div></div>
            <div class="stat-block-ability-scores-stat"><div class="stat-block-ability-scores-heading">CHA</div><div class="stat-block-ability-scores-data"><span class="stat-block-ability-scores-score">16</span><span class="stat-block-ability-scores-modifier">(+3)</span></div></div>
          </div>
          <p class="Stat-Block-Styles_Stat-Block-Data-Last"><span class="Sans-Serif-Character-Styles_Bold-Sans-Serif">Challenge</span> 0 (0 XP)</p>
          <p class="Stat-Block-Styles_Stat-Block-Body"><span class="Sans-Serif-Character-Styles_Inline-Subhead-Sans-Serif">Incorporeal Movement.</span> The avatar can move through other creatures.</p>
          <p class="Stat-Block-Styles_Stat-Block-Heading">Actions</p>
          <p class="Stat-Block-Styles_Stat-Block-Body"><span class="Sans-Serif-Character-Styles_Inline-Subhead-Sans-Serif">Reaping Scythe.</span> Melee Weapon Attack: +8 to hit, reach 5 ft., one creature.</p>
        </div>
      </div>
    `;

    const { host, files, binaries } = createMemoryHost([
      "tales-of-the-valiant/concepts/conditions/Restrained.md",
      "tales-of-the-valiant/worldbuilding/spells/5th-circle/Greater Restoration.md",
    ]);

    const result = await importDdbBook(
      toc,
      [
        { chapter: toc.chapters[0], html: keyChapterHtml },
        { chapter: toc.chapters[1], html: sageChapterHtml },
      ],
      {
        ...DEFAULT_DDB_OPTIONS,
        system: "tales-of-the-valiant",
        shelf: "rules",
        marker: "ᴰ",
        source: 'From **D&D 5e** "The Book of Many Things" by **Wizards of the Coast**.',
        bannerFolder: "banners/D&D 5e",
        pictureFolder: "pictures/Compendium/D&D 5e/The Book of Many Things",
      },
      host
    );

    expect(result.folder).toBe("tales-of-the-valiant/compendium/rules/the-book-of-many-things");
    expect(result.entities).toEqual({
      creature: 2,
      spell: 2,
      "magic item": 1,
      talent: 1,
    });

    // Chapter 2 note checks: banner, tooltip wikilinks, Asteria note, rules sidebar, rollable d4 table
    const keyNote = files.get("tales-of-the-valiant/compendium/rules/the-book-of-many-things/02. Key.md") ?? "";
    expect(keyNote).toContain('banner: "[[key.webp]]"');
    expect(binaries.has("banners/D&D 5e/key.webp")).toBe(true);
    expect(keyNote).toContain("[[Restrained|restrained]]");
    expect(keyNote).toContain("[[Greater Restoration]]");
    expect(keyNote).toContain("[[Riffler ᴰ|Rifflers]]");
    expect(keyNote).toContain("[[Deck of Wonder ᴰ|Deck of Wonder]]");
    expect(keyNote).toContain("[[#Customizing Your Deck]]");
    // Cross-chapter link reconciled to placed entity or chapter note
    expect(keyNote).toContain("|chapter 7]]");
    expect(keyNote).toContain("type: note\ntitle: Asteria");
    expect(keyNote).toContain("type: rules\ntitle: Handling the Deck");
    expect(keyNote).toContain("|d4*|Quirk|");
    expect(keyNote).toContain("|= {{ roll }} =|");

    // 2024 Riffler creature + shared Fey traits check
    const rifflerNote = files.get("tales-of-the-valiant/worldbuilding/bestiary/families/fey/Riffler ᴰ.md") ?? "";
    expect(rifflerNote).toContain("```rpg stat.monster");
    expect(rifflerNote).toContain('ac: "15"');
    expect(rifflerNote).toContain('initiative: "+4 (14)"');
    expect(rifflerNote).toContain('saves: "Dex +6, Wis +4"');
    expect(rifflerNote).toContain('immune: "Psychic"');
    expect(rifflerNote).toContain('condition_immune: "Charmed, Frightened"');
    expect(rifflerNote).toContain("dex: 4");

    const feyTraits =
      files.get("tales-of-the-valiant/worldbuilding/traits/features/The Book of Many Things Fey Traits ᴰ.md") ?? "";
    expect(feyTraits).toContain('name: "Spellcasting"');
    // `At Will:` stayed inside Spellcasting as a bullet item rather than splitting into a separate action
    expect(feyTraits).not.toContain('name: "At Will"');
    expect(feyTraits).toContain("- **At Will:** [[Greater Restoration]]");
    expect(feyTraits).toContain('name: "Shuffle Step"\ntype: legendary');
    expect(feyTraits).not.toContain("Legendary Action Uses");

    // 2014 Avatar of Death creature check
    const avatarNote =
      files.get("tales-of-the-valiant/worldbuilding/bestiary/families/undead/Avatar of Death ᴰ.md") ?? "";
    expect(avatarNote).toContain("```rpg stat.monster");
    expect(avatarNote).toContain('hp: "40 (8d8)"');

    // 2024 Spray of Cards spell + 2014 Acid Splash cantrip check
    const sprayNote = files.get("tales-of-the-valiant/worldbuilding/spells/2nd-circle/Spray of Cards ᴰ.md") ?? "";
    expect(sprayNote).toContain("```rpg spell\ncircle: 2nd-Circle\nschool: Conjuration");
    expect(sprayNote).toContain('casting: "Action"');

    const acidNote = files.get("tales-of-the-valiant/worldbuilding/spells/cantrips/Acid Splash ᴰ.md") ?? "";
    expect(acidNote).toContain("circle: Cantrip\nschool: Conjuration");

    // Magic item + Feat check
    const wonderNote = files.get("tales-of-the-valiant/worldbuilding/enchantments/wondrous/Deck of Wonder ᴰ.md") ?? "";
    expect(wonderNote).toContain("```rpg item.magic");
    expect(wonderNote).toContain("rarity: Uncommon");

    const featNote = files.get("tales-of-the-valiant/worldbuilding/traits/talents/Cartomancer ᴰ.md") ?? "";
    expect(featNote).toContain("```rpg feature.details");
    expect(featNote).toContain('subtitle: "Prerequisite: 4th Level, Spellcasting Feature"');
  });

  it("extracts full-resolution lightbox URLs instead of thumbnail URLs", () => {
    const html = `
      <div class="p-article-content">
        <h2>Gallery</h2>
        <a class="ddb-lightbox-outer compendium-image-right" href="https://www.dndbeyond.com/attachments/4/986/403-full.png">
          <img src="https://www.dndbeyond.com/attachments/thumbnails/4/986/280/784/403-thumb.png" class="ddb-lightbox-inner" />
        </a>
      </div>
    `;
    let n = 0;
    const parsed = parseChapterHtml(html, {
      chapterNum: 1,
      chapterTitle: "Gallery",
      chapterUrl: "https://www.dndbeyond.com/sources/dnd/tbomt/gallery",
      nextImageIndex: () => ++n,
    });
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images[0].url).toBe("https://www.dndbeyond.com/attachments/4/986/403-full.png");
    expect(parsed.images[0].fallbackUrl).toBe(
      "https://www.dndbeyond.com/attachments/thumbnails/4/986/280/784/403-thumb.png"
    );
    expect(parsed.images[0].wide).toBe(false);
  });

  it("expands rowspan/colspan tables and reconciles cross-chapter links when long chapters split into subnotes", async () => {
    const tocHtml = `
      <div class="compendium-toc-full">
        <div class="compendium-toc-full-text">
          <h3><a href="/sources/tbomt/fool">Ch. 1: Fool</a></h3>
          <h3><a href="/sources/tbomt/balance">Ch. 3: Balance</a></h3>
        </div>
      </div>
    `;
    const toc = parseToc(tocHtml, "tbomt");
    const ch1Html = `
      <div class="p-article-content">
        <h2>Intro</h2>
        <p>See <a href="/sources/tbomt/balance#JourneySpread">Journey Spread</a> for details.</p>
        <table>
          <thead><tr><th>Tier</th><th>Cards</th></tr></thead>
          <tbody>
            <tr><td rowspan="2">1–4</td><td>Comet</td></tr>
            <tr><td>Key</td></tr>
          </tbody>
        </table>
      </div>
    `;
    const longParas = Array.from(
      { length: 40 },
      (_, i) => `<p>Paragraph ${i + 1} with plenty of text on spreads.</p>`
    ).join("\n");
    const ch3Html = `
      <div class="p-article-content">
        <h2 id="CardSparks">Card Sparks</h2>
        ${longParas}
        <h2 id="JourneySpread">Journey Spread</h2>
        ${longParas}
      </div>
    `;

    const { host, files } = createMemoryHost();
    await importDdbBook(
      toc,
      [
        { chapter: toc.chapters[0], html: ch1Html },
        { chapter: toc.chapters[1], html: ch3Html },
      ],
      {
        ...DEFAULT_DDB_OPTIONS,
        maxLines: 30,
        system: "tales-of-the-valiant",
        shelf: "rules",
      },
      host
    );

    const ch1Note = files.get("tales-of-the-valiant/compendium/rules/the-book-of-many-things/01. Fool.md") ?? "";
    expect(ch1Note).toContain("|1–4|Comet|\n|1–4|Key|");
    // Because Ch. 3 exceeded maxLines=30, Journey Spread split into its own subnote `03. Balance/02. Journey Spread.md`
    expect(
      files.has("tales-of-the-valiant/compendium/rules/the-book-of-many-things/03. Balance/02. Journey Spread.md")
    ).toBe(true);
    expect(ch1Note).toContain(
      "[[tales-of-the-valiant/compendium/rules/the-book-of-many-things/03. Balance/02. Journey Spread#Journey Spread|Journey Spread]]"
    );
  });

  it("parses 2023 monster--stat-block DOM, aside callout presets, nested Feat headings, and CR/check lookup tables cleanly", async () => {
    const toc = parseToc(
      `<div class="compendium-toc-full"><div class="compendium-toc-full-text">
         <h3><a href="/sources/tbomt/sage">Ch. 7: Sage</a></h3>
         <ul><li><a href="/sources/tbomt/sage#GemShards">Master Table: Gem Shards</a></li></ul>
       </div></div>`,
      "tbomt"
    );
    const chHtml = `
      <div class="p-article-content">
        <aside class="text--quote-box">
          <p>A shimmering crystal formation hums in the center of the chamber.</p>
        </aside>
        <aside class="text--asteria-notes-signed">
          <p>Keep your cards dry in the Abyss!</p>
          <p>−Asteria</p>
        </aside>
        <aside class="block-torn-paper">
          <p><em><strong>Burning Corpse.</strong></em> When the creature dies, embers remain for 1 minute.</p>
        </aside>
        <h3 id="FeatCartomancer">Feat: Cartomancer</h3>
        <p>Cartomancers channel magic through cards.</p>
        <h4 id="Cartomancer">Cartomancer</h4>
        <p><em>Prerequisite: 4th Level, Spellcasting Feature</em></p>
        <p>You gain card magic benefits.</p>
        <div class="monster--stat-block">
          <h4 id="ReaperSpirit">Reaper Spirit</h4>
          <p>Medium Undead, Neutral</p>
          <p><strong>Armor Class</strong> 11 + the level of the spell (natural armor)</p>
          <p><strong>Hit Points</strong> 40 + 10 for each spell level above 4th</p>
          <p><strong>Speed</strong> 30 ft., fly 30 ft. (hover)</p>
          <div class="monster--stats">
            <p>STR</p><p>16 (+3)</p>
            <p>DEX</p><p>16 (+3)</p>
            <p>CON</p><p>16 (+3)</p>
            <p>INT</p><p>16 (+3)</p>
            <p>WIS</p><p>16 (+3)</p>
            <p>CHA</p><p>16 (+3)</p>
          </div>
          <p><strong>Condition Immunities</strong> charmed, frightened</p>
          <p><strong>Senses</strong> darkvision 60 ft., passive Perception 13</p>
          <p><strong>Languages</strong> understands the languages you speak</p>
          <p class="monster--data-last"><strong>Challenge</strong> — <strong>Proficiency Bonus</strong> equals your bonus</p>
          <p><em><strong>Incorporeal Movement.</strong></em> The spirit can move through objects.</p>
          <p class="monster--action-header">Actions</p>
          <p><em><strong>Reaping Scythe.</strong> Melee Weapon Attack:</em> your spell attack modifier to hit, reach 5 ft., one target. <em>Hit:</em> 1d8 + 3 necrotic damage.</p>
        </div>
        <table>
          <caption><h5 id="GemShards">Gem Shards</h5></caption>
          <thead><tr><th>Attack Roll or Check Total</th><th>Value</th></tr></thead>
          <tbody>
            <tr><td>5 or lower</td><td>10 gp</td></tr>
            <tr><td>10–14</td><td>50 gp</td></tr>
            <tr><td>15–19</td><td>100 gp</td></tr>
            <tr><td>20–24</td><td>500 gp</td></tr>
            <tr><td>25–29</td><td>1,000 gp</td></tr>
            <tr><td>30 or higher</td><td>5,000 gp</td></tr>
          </tbody>
        </table>
        <table>
          <caption><h3>Stat Blocks by Challenge Rating</h3></caption>
          <thead><tr><th>CR</th><th>Stat Block</th></tr></thead>
          <tbody>
            <tr><td>1/4</td><td>Scout</td></tr>
            <tr><td>1</td><td>Hawk</td></tr>
            <tr><td>3</td><td>Hound</td></tr>
            <tr><td>22</td><td>Worm</td></tr>
          </tbody>
        </table>
      </div>
    `;

    const { host, files } = createMemoryHost();
    const result = await importDdbBook(
      toc,
      [{ chapter: toc.chapters[0], html: chHtml }],
      { ...DEFAULT_DDB_OPTIONS, system: "dnd5e", shelf: "rules" },
      host
    );

    expect(result.entities).toEqual({ creature: 1, talent: 1 });
    expect(result.review.counts.fix).toBe(0);
    expect(result.review.counts.check).toBe(0);

    const chNote = files.get("dnd5e/compendium/rules/the-book-of-many-things/07. Sage.md") ?? "";
    expect(chNote).toContain("type: quote\n---\nA shimmering crystal formation");
    expect(chNote).toContain("type: note\ntitle: Asteria\n---\nKeep your cards dry");
    expect(chNote).toContain("type: rules\n---\n***Burning Corpse.***");

    const spirit = files.get("dnd5e/worldbuilding/bestiary/families/undead/Reaper Spirit.md") ?? "";
    expect(spirit).toContain("```rpg stat.monster");
    expect(spirit).toContain("str: 3");
    expect(spirit).not.toContain("Challenge —");

    const feat = files.get("dnd5e/worldbuilding/traits/talents/Cartomancer.md") ?? "";
    expect(feat).toContain("```rpg feature.details");
  });

  it("reconciles bare [[#Heading]] and escaped table [[#Heading\\|alias]] links across split chapter notes and filed entities", () => {
    const outFiles = [
      {
        path: "17. Donjon/01. Overview.md",
        text: "# Overview\nSee [[#7: Drone Containment|area 7]] and |[[#Harrow Hawk\\|Harrow hawk]]|.",
      },
      {
        path: "17. Donjon/7, Drone Containment.md",
        text: "# 7, Drone Containment\nDrones rest here.",
      },
    ];
    reconcileEmittedLinks(outFiles, "sys/compendium/rules/tbomt", [
      { title: "Harrow Hawk º", path: "sys/worldbuilding/bestiary/families/undead/Harrow Hawk º" },
    ]);

    expect(outFiles[0].text).toContain(
      "[[sys/compendium/rules/tbomt/17. Donjon/7, Drone Containment#7, Drone Containment|area 7]]"
    );
    expect(outFiles[0].text).toContain("|[[sys/worldbuilding/bestiary/families/undead/Harrow Hawk º\\|Harrow hawk]]|");
  });
});
