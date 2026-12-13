# Image Studio

The **Image Studio** generates consistent, game-ready WebP illustrations, transparent cutouts, tokens, banners, battle maps, and ability icons directly inside your vault—reading the open note's structured `rpg` blocks and prose to build each prompt automatically.

## Setup

Open **Settings › Dnd UI Toolkit › Image studio**:

- **Image provider:** Choose **Gemini** (cloud Gemini image models such as `gemini-2.5-flash-image`) or **Ollama** (local image generation server).
- **Anthropic endpoint *(optional)*:** Used when you click **Draft details** to extract visual details from a note's lore (also powers [Improve the Wording](./reword.md), PDF tab icon picking, and generated CSS in [Card Frames](./card-frames.md)).
- **Folders & style prompt:** Set your default `iconFolder` (`Icons`, where the session-log hotbar looks up tile art by card name), `portraitFolder`, and shared hotbar icon style prompt.

## Opening the Studio

- **Command Palette:** Run **Open image studio** while viewing any character sheet, spell, item, creature, map, or chapter note.
- **Battle map tokens:** Right-click any creature token on an `rpg map` and choose **Generate token image…**.
- **Hotbar tiles:** Trigger icon generation for GM Screen or character action cards (see [Hotbar Icon Prompts](./hotbar-icon-prompts.md)).

Every generated image is encoded as **lossless/high-quality WebP**. For **cut-out** kinds, the studio instructs the image model to paint on flat magenta (`#FF00FF`) and keys out the background to clean alpha transparency with tight bounds cropping (`lib/services/image-post.ts`).

## Image Kinds

| Kind | Where It Lives | Look | Aspect | Transparency |
| --- | --- | --- | --- | --- |
| **Item reference** | `item.element` / `item.magic` / `item.container` `image:`, or `reference_img` | Single painterly semi-realistic object, three-quarter view | `1:1` (`16:9` wide for bows, polearms, swords, staffs, rope) | Cut-out, cropped close |
| **Spell card** | `rpg spell` `image:` | Spell casting in action; pairs with `framed: true` (`spell` frame) | `3:4` / `16:9` | Art framed by [Card Frames](./card-frames.md) |
| **Portrait card** | `character.*` `portrait:`, or NPC `reference_img` | Waist-up character portrait; pairs with `framed: true` (`portrait` frame) | `3:4` / `16:9` | Art framed by [Card Frames](./card-frames.md) |
| **Creature** | `stat.monster` / `stat.vehicle` `image:`, or companion `reference_img` | Full body standing on a small patch of its natural habitat | `4:3` | Cut-out, cropped close |
| **Character art** | `character.description` `appearance.art.src` | Full-body heroic pose | `9:16` | Cut-out, cropped close |
| **Battle map token** | Frontmatter `token_image:` on PC sheets and creature statblocks | Head-and-shoulders bust filling a 512 px square for circular token discs | `1:1` | Opaque |
| **Chapter banner** | Frontmatter `banner:` | Wide atmospheric scene establishing the chapter or adventure | `16:9` | Opaque |
| **Battle map** | `rpg map` / `rpg log` `image:` | Top-down tactical environment with no pre-drawn grid or tokens | `1:1` | Opaque |
| **Hotbar icon** | `<iconFolder>/<Card Name>.webp` | Baldur's Gate 3 ability tile: tinted rough stone with glowing line-art pictogram | `1:1` | Opaque |

## How Prompts Are Built from Your Notes

- **Item:** Reads `name`, singular `type`, weapon `damage`, armor details, `rarity` (adding subtle arcane glow for magic items or `item.magic` blocks), and the item's description—asking strictly for the single object with no stand or props.
- **Spell:** Reads `name`, `school`, and damage type to choose the magic's palette (fire orange-red, cold pale blue, radiant gold-white, abjuration blue wards), plus `summary`, `casting`, and `range`.
- **Portrait & Token:** Resolves `lineage`, `heritage`, and `classes` links on the character sheet alongside `appearance.body` and `appearance.clothes` from `character.description` (or NPC prose).
- **Creature:** Reads `name`, `type` (size and creature family), `habitat` (for the ground patch), and description.
- **Character art:** Reads `name` plus `appearance.body` and `appearance.clothes`.
- **Banner:** Reads frontmatter `title` (or note name), the first section headings, and opening paragraphs.
- **Map:** Reads the location's name and description.
- **Hotbar icon:** Combines the **Hotbar icon style** from settings (`{tint}` and `{glow}` keyed to card type) with the card's name and summary.

Before generating, you can edit the assembled prompt freely, append custom instructions under **Your additions** (`Also: …`), or click **Draft details** to have your configured Anthropic model distill concrete visual cues from the note.
