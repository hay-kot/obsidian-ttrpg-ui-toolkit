# Inventory & Loadouts

`rpg character.inventory` tracks a character's carried gear, worn armor, nested containers, named hand loadouts, currency, and carrying encumbrance. Each item links to its compendium note (`[[Quarterstaff]]`, `[[Chain Mail]]`, `[[Kowyn's Bag]]`), pulling weight, cost, armor class, weapon damage, properties, and weapon options automatically.

![Character sheet inventory with hand loadouts, containers, and encumbrance bar](../images/character-sheet-inventory.webp){.dark-only}
![Character sheet inventory with hand loadouts, containers, and encumbrance bar](../images/character-sheet-inventory-light.webp){.light-only}

*`rpg character.inventory` showing named hand loadouts (`Staff & Shield`, `Staff & Totem`, `Staff`), currency, equipped slots, nested Pouch contents, and carrying encumbrance.*

## Example (`rpg character.inventory`)

````md
```rpg character.inventory
items:
  - name: "[[Quarterstaff]]"
    notes: SC Focus
    slot: main_hand
  - name: "[[Leather]]"
    slot: armor
  - name: "[[Shield]]"
  - name: "[[Druidic Focus]]"
    notes: Totem
    slot: off_hand
  - name: "[[Arrows]]"
    qty: 20
  - name: "[[Pouch]]"
    contents:
      - "[[Incense (one block) ᴺ]]"
      - name: "[[Healing Potion]]"
        qty: 2
loadouts:
  Staff & Shield: { main_hand: "[[Quarterstaff]]", shield: "[[Shield]]" }
  Staff & Totem:  { main_hand: "[[Quarterstaff]]", off_hand: "[[Druidic Focus]]" }
  Staff:          { main_hand: "[[Quarterstaff]]" }
currency:
  pp: 0
  gp: 10
  sp: 5
  cp: 0
```
````

## Key Capabilities

### Equipment Slots & Automatic Calculations

- **`slot: armor`** — Feeds your character's AC calculation (light, medium with DEX cap, or heavy armor, plus properties like `[[Noisy]]` applying Stealth disadvantage).
- **`slot: main_hand` / `off_hand` / `shield`** — Determines what is currently held in hand.
- **Versatile & Two-Weapon rules:** Holding a versatile weapon (`1d6` / `1d8`) with the off-hand empty automatically upgrades its attack row in `character.rolls` and the session-log hotbar to its two-handed die. Holding two light melee weapons surfaces the off-hand bonus attack.
- **Spellcasting focuses & components:** Holding a shield, weapon, or spellcasting focus (`notes: SC Focus` or a focus item in `off_hand`) feeds the session log's spell-component check (V, S, M in hand).

### Named Loadouts (`loadouts:`)

`loadouts:` defines named hand configurations (`Staff & Shield`, `Staff & Totem`, `Staff`). Switching loadouts—either on the character sheet or via the **Gear** button in the [Session Log](../session-log.md) HUD—updates `main_hand` / `off_hand` / `shield`, recalculates AC (when equipping or stowing a shield), and updates weapon dice and available spellcasting hands immediately.

### Containers & Extradimensional Storage

- Any item with `contents:` renders as a collapsible container holding nested items, keeping your main pack uncluttered.
- Linking a custom `rpg item.container` note (such as a Bag of Holding with fixed external weight or internal capacity) applies that container's weight rules automatically so extradimensional contents don't inflate carried encumbrance.

### Session Log Integration

- **Ammunition:** Ranged attacks in `rpg log` track ammunition from your inventory and offer recovery after combat.
- **Loot & Wealth tags:** `[Inv:[[Healing Potion]]+1]`, `[Inv:Kowyn/Pouch/[[Ruby]]+1]`, and `[Wealth:gp+25]` in a session log route items into specific characters or containers and update `currency:` when you click **Update sheet**.

## Standalone `rpg inventory` Block

Outside of a mapped `character` entity, a standalone `rpg inventory` block accepts a flat `items:` list (`name`, `qty`, `weight`, `notes`) and optional `currency:` (`pp`, `gp`, `ep`, `sp`, `cp`) for quick NPC, stash, or party-wagon inventories.
