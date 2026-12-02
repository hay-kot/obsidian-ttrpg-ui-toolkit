<script setup lang="ts">
import WeaponCards from "lib/components/WeaponCards.vue";
import { resolveWeapon } from "lib/domains/weapons";
import type { AbilityBlock, RawWeapon } from "lib/types";

const abilityBlock: AbilityBlock = {
  abilities: { strength: 16, dexterity: 14, constitution: 14, intelligence: 10, wisdom: 12, charisma: 8 },
  bonuses: [],
  proficiencies: [],
};

const weapons: RawWeapon[] = [
  {
    name: "Longsword +1",
    damage: "1d8",
    damage_type: "slashing",
    versatile: "1d10",
    bonus: 1,
    range: "5 ft",
    properties: ["Versatile"],
    notes: "Glows faintly near undead",
  },
  { name: "Rapier", damage: "1d8", damage_type: "piercing", range: "5 ft", properties: ["Finesse"] },
  {
    name: "Longbow",
    ability: "dexterity",
    damage: "1d8",
    damage_type: "piercing",
    range: "150/600 ft",
    properties: ["Ammunition", "Heavy", "Two-Handed"],
  },
  { name: "Club", damage: "1d4", damage_type: "bludgeoning", range: "5 ft", properties: ["Light"], proficient: false },
];

const items = weapons.map((w) => resolveWeapon(w, abilityBlock, 3));
</script>

<template>
  <div class="dnd-ui-demo">
    <WeaponCards :items="items" />
  </div>
</template>
