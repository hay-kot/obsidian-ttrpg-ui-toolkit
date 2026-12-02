<script setup lang="ts">
import { ref } from "vue";
import WeaponItemCards from "lib/components/WeaponItemCards.vue";
import WeaponRows from "lib/components/WeaponRows.vue";
import { resolveWeapon, toggleUse } from "lib/domains/weapons";
import type { AbilityBlock, MarkdownRenderFn, RawWeapon, WeaponsLayout, WeaponsState } from "lib/types";

const props = withDefaults(defineProps<{ layout?: WeaponsLayout }>(), { layout: "rows" });

const state = ref<WeaponsState>({ used: { "trident of fish command::dominate beast": 1 } });

function onToggleUse(key: string, index: number) {
  state.value = toggleUse(state.value, key, index);
}

// Obsidian renders markdown in the plugin; the docs site has no Obsidian, so this covers
// the bold, italic, and wiki-link syntax the demo text uses.
const renderMarkdown: MarkdownRenderFn = (markdown, el) => {
  const escaped = markdown.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = escaped
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/\[\[(.+?)\]\]/g, '<a class="internal-link">$1</a>');
  const p = document.createElement("p");
  p.innerHTML = html;
  el.appendChild(p);
};

const abilityBlock: AbilityBlock = {
  abilities: { strength: 16, dexterity: 14, constitution: 14, intelligence: 10, wisdom: 12, charisma: 8 },
  bonuses: [],
  proficiencies: [],
};

// SRD 5.1 items; descriptions are paraphrased.
const weapons: RawWeapon[] = [
  {
    name: "Flame Tongue",
    type: "longsword",
    rarity: "rare",
    attunement: true,
    damage: "1d8",
    damage_type: "slashing",
    versatile: "1d10",
    extra_damage: [{ damage: "2d6", type: "fire", condition: "while ignited" }],
    range: "5 ft",
    properties: ["Versatile"],
    abilities: [
      {
        name: "Ignite",
        description:
          "**Bonus action:** speak the command word to wreathe the blade in flame, or to put it out. While lit it sheds bright light for 40 feet.",
      },
    ],
  },
  {
    name: "Dagger of Venom",
    type: "dagger",
    rarity: "rare",
    bonus: 1,
    damage: "1d4",
    damage_type: "piercing",
    range: "20/60 ft",
    properties: ["Finesse", "Light", "Thrown"],
    description: "A black-bladed dagger that can call up poison on command. See [[Poisons]].",
    abilities: [
      {
        name: "Venom",
        uses: 1,
        recharge: "dawn",
        save: { ability: "con", dc: 15 },
        description:
          "**Action:** coat the blade in poison for 1 minute. The next creature you hit takes **2d10 poison** damage and is *poisoned* for 1 minute on a failed save.",
      },
    ],
  },
  {
    name: "Javelin of Lightning",
    type: "javelin",
    rarity: "uncommon",
    damage: "1d6",
    damage_type: "piercing",
    range: "30/120 ft",
    properties: ["Thrown"],
    abilities: [
      {
        name: "Lightning Bolt",
        uses: 1,
        recharge: "dawn",
        save: { ability: "dex", dc: 13 },
        description:
          "Throw it and speak the command word to turn it into a 5-foot-wide line of lightning. Each creature in the line takes 4d6 lightning damage, half on a success.",
      },
    ],
  },
  {
    name: "Holy Avenger",
    type: "any sword",
    rarity: "legendary",
    attunement: "by a paladin",
    bonus: 3,
    damage: "1d8",
    damage_type: "slashing",
    versatile: "1d10",
    extra_damage: [{ damage: "2d10", type: "radiant", condition: "vs fiends and undead" }],
    range: "5 ft",
    properties: ["Versatile"],
    abilities: [
      {
        name: "Aura of Protection",
        description:
          "While the sword is drawn, you and friendly creatures within 10 feet have advantage on saves against spells and magical effects.",
      },
    ],
  },
  {
    name: "Trident of Fish Command",
    type: "trident",
    rarity: "uncommon",
    attunement: true,
    damage: "1d6",
    damage_type: "piercing",
    versatile: "1d8",
    range: "20/60 ft",
    properties: ["Thrown", "Versatile"],
    abilities: [
      {
        name: "Dominate Beast",
        uses: 3,
        recharge: "regains 1d3 at dawn",
        save: { ability: "wis", dc: 15 },
        description: "**Action:** charm a beast with a swimming speed that you can see within 30 feet.",
      },
    ],
  },
  { name: "Handaxe", damage: "1d6", damage_type: "slashing", range: "20/60 ft", properties: ["Light", "Thrown"] },
];

const items = weapons.map((w) => resolveWeapon(w, abilityBlock, 3));
</script>

<template>
  <div class="dnd-ui-demo">
    <WeaponItemCards
      v-if="props.layout === 'cards'"
      :items="items"
      :used="state.used"
      :render-markdown="renderMarkdown"
      @toggle-use="onToggleUse"
    />
    <WeaponRows v-else :items="items" :used="state.used" :render-markdown="renderMarkdown" @toggle-use="onToggleUse" />
  </div>
</template>
