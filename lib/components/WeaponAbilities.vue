<script setup lang="ts">
import type { WeaponAbility } from "../types";

defineProps<{
  abilities: WeaponAbility[];
}>();
</script>

<template>
  <div v-if="abilities.length" class="dnd-ui-weapon-abilities">
    <div v-for="(ability, index) in abilities" :key="index" class="dnd-ui-weapon-ability-entry">
      <span class="dnd-ui-weapon-ability-name">{{ ability.name }}.</span>
      <span v-if="ability.usage || ability.save" class="dnd-ui-weapon-ability-tags">
        <span v-if="ability.usage" class="dnd-ui-weapon-tag">{{ ability.usage }}</span>
        <span v-if="ability.save" class="dnd-ui-weapon-tag dnd-ui-weapon-tag-save">{{ ability.save }}</span>
      </span>
      <span v-if="ability.description" class="dnd-ui-weapon-ability-text">{{ ability.description }}</span>
    </div>
  </div>
</template>
