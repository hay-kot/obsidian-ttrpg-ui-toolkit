# Weapons

The `weapons` block lists a character's weapons with their attack bonus and damage worked out from the note's ability scores and proficiency bonus. Magic weapons can carry a description, extra damage, and special abilities, with checkboxes to track limited uses.

<WeaponsDemo />

## Example

````yaml
```weapons
items:
  - name: Longsword
    damage: 1d8
    damage_type: slashing
    versatile: 1d10
    range: 5 ft
    properties: [Versatile]
  - name: Rapier
    damage: 1d8
    damage_type: piercing
    properties: [Finesse]
  - name: Longbow
    ability: dexterity
    damage: 1d8
    damage_type: piercing
    range: 150/600 ft
    properties: [Ammunition, Heavy, Two-Handed]
```
````

The block reads the `ability` block and [frontmatter](/character-sheet/frontmatter) of the note it is in:

- **Attack bonus** = ability modifier + proficiency bonus (if proficient) + `bonus`
- **Damage** = damage dice + ability modifier + `bonus`

Weapons use Strength unless you set `ability`. Finesse weapons use the higher of Strength and Dexterity. Ranged weapons need `ability: dexterity` set by hand, because thrown weapons such as the handaxe still use Strength.

### Magic Weapons

````yaml
```weapons
state_key: din-weapons
items:
  - name: Dagger of Venom
    type: dagger
    rarity: rare
    bonus: 1
    damage: 1d4
    damage_type: piercing
    range: 20/60 ft
    properties: [Finesse, Light, Thrown]
    description: You gain a +1 bonus to attack and damage rolls made with this magic weapon.
    abilities:
      - name: Venom
        uses: 1
        recharge: dawn
        save: { ability: con, dc: 15 }
        description: "You can use an action to cause thick, black poison to coat the blade. The poison remains for 1 minute or until an attack using this weapon hits a creature. That creature must succeed on a DC 15 Constitution saving throw or take **2d10 poison damage** and become *poisoned* for 1 minute. The dagger can't be used this way again until the next dawn."
  - name: Holy Avenger
    type: any sword
    rarity: legendary
    attunement: by a paladin
    bonus: 3
    damage: 1d8
    damage_type: slashing
    versatile: 1d10
    extra_damage:
      - { damage: 2d10, type: radiant, condition: vs fiends and undead }
    abilities:
      - name: Aura of Protection
        description: While you hold the drawn sword, it creates an aura in a 10-foot radius around you. You and all creatures friendly to you in the aura have advantage on saving throws against spells and other magical effects.
```
````

Descriptions and ability text render as Markdown, so bold, italics, and `[[links]]` work.

### Tracking Ability Uses

Give the block a `state_key` and every ability with `uses` shows one checkbox per use. Without a `state_key`, the block shows the uses as a label such as "1/Dawn" and does not track them.

Uses reset on a long rest. If `recharge` mentions "short rest", they reset on a short rest instead. Set `reset_on` to pick the events yourself. It takes the same formats as [consumables](/components/consumables#reset-configuration). Trigger resets with [event buttons](/character-sheet/event-buttons).

::: tip
Some items regain a rolled number of charges, such as "regains 1d3 charges at dawn". The block does not roll these. Leave out `uses` so the recharge text shows as a label, and track the charges with a [consumable](/components/consumables).
:::

### Dynamic Values

Every text value in an item supports [dynamic content](/concepts/dynamic-content) templates. Use them for weapons that scale with level or read a value from frontmatter:

````yaml
```weapons
items:
  - name: Soulbound Blade
    damage: "{{add 1 (floor (divide frontmatter.level 4))}}d8"
    damage_type: psychic
    properties: [Finesse, Light, Thrown]
  - name: Pact Weapon
    bonus: "{{frontmatter.pact_bonus}}"
    damage: 1d10
    damage_type: slashing
```
````

### Character File

If the character's ability scores live in another note, set `character_file` in the frontmatter of the note with the `weapons` block. The block then reads the ability block, proficiency bonus, and templates from that note.

```yaml
---
character_file: "[[Din Thornewood]]"
---
```

## Configuration

| Property    | Type   | Default  | Description                                                                         |
| ----------- | ------ | -------- | ----------------------------------------------------------------------------------- |
| `items`     | Array  | Required | List of weapons                                                                     |
| `state_key` | String | —        | Unique identifier for state storage. Required to track ability uses with checkboxes |

### Item Object

| Property        | Type           | Default    | Description                                                                                             |
| --------------- | -------------- | ---------- | ------------------------------------------------------------------------------------------------------- |
| `name` †        | String         | Required   | Weapon name                                                                                             |
| `damage` †      | String         | —          | Damage dice, e.g. `1d8`. The ability modifier and `bonus` are added                                     |
| `damage_type` † | String         | —          | Damage type, e.g. `slashing`                                                                            |
| `versatile` †   | String         | —          | Two-handed damage dice                                                                                  |
| `ability` †     | String         | `strength` | Attack ability, full name or abbreviation (`dex`). Finesse weapons default to the higher of STR and DEX |
| `proficient`    | Boolean        | `true`     | Adds the proficiency bonus to the attack                                                                |
| `bonus` †       | Number         | `0`        | Magic bonus added to attack and damage rolls                                                            |
| `range` †       | String         | —          | Reach or range, e.g. `5 ft` or `80/320 ft`                                                              |
| `properties` †  | Array          | `[]`       | Weapon properties shown as chips. `Finesse` changes the attack ability                                  |
| `type` †        | String         | —          | Base weapon for magic items, e.g. `longsword`. Shown as "Weapon (longsword)"                            |
| `rarity` †      | String         | —          | Item rarity                                                                                             |
| `attunement` †  | Boolean/String | —          | `true`, or a requirement such as `by a paladin`                                                         |
| `description` † | String         | —          | Markdown text shown under the weapon                                                                    |
| `extra_damage`  | Array          | `[]`       | Additional damage lines. See [Extra Damage Object](#extra-damage-object)                                |
| `abilities`     | Array          | `[]`       | Special abilities. See [Ability Object](#ability-object)                                                |

### Extra Damage Object

| Property      | Type   | Default  | Description                                    |
| ------------- | ------ | -------- | ---------------------------------------------- |
| `damage` †    | String | Required | Damage dice, e.g. `2d6`                        |
| `type` †      | String | —        | Damage type                                    |
| `condition` † | String | —        | When it applies, e.g. `vs undead` or `on a 20` |

### Ability Object

| Property        | Type                | Default     | Description                                                                          |
| --------------- | ------------------- | ----------- | ------------------------------------------------------------------------------------ |
| `name` †        | String              | Required    | Ability name. Renaming it clears its tracked uses                                    |
| `description` † | String              | —           | Markdown text                                                                        |
| `uses` †        | Number              | —           | Number of uses. Shows checkboxes when the block has a `state_key`                    |
| `recharge` †    | String              | —           | When uses return, e.g. `dawn` or `short rest`. Shown next to the uses                |
| `reset_on`      | String/Array/Object | `long-rest` | Events that reset the uses. Defaults to `short-rest` if `recharge` says "short rest" |
| `save`          | Object              | —           | Saving throw, e.g. `{ ability: con, dc: 15 }`. Shown as "DC 15 CON"                  |

† Supports [dynamic content](/concepts/dynamic-content) templates

## Attribution

The magic weapons on this page, Dagger of Venom and Holy Avenger, come from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC, available at [https://dnd.wizards.com/resources/systems-reference-document](https://dnd.wizards.com/resources/systems-reference-document). The SRD 5.1 is licensed under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/legalcode). The live demo paraphrases SRD 5.1 text and includes more SRD weapons.
