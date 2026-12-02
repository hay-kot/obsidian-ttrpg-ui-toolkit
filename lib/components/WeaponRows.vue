<script setup lang="ts">
import type { WeaponItem } from "../types";
import { formatModifier } from "../domains/dnd/modifiers";
import WeaponAbilities from "./WeaponAbilities.vue";

defineProps<{
  items: WeaponItem[];
}>();
</script>

<template>
  <div class="dnd-ui-weapons">
    <div v-for="(item, index) in items" :key="index" class="dnd-ui-weapon-row">
      <div class="dnd-ui-weapon-hit">
        <span class="dnd-ui-weapon-hit-value">{{ formatModifier(item.attackBonus) }}</span>
        <span class="dnd-ui-weapon-hit-label">To Hit</span>
      </div>
      <div class="dnd-ui-weapon-info">
        <div class="dnd-ui-weapon-name">{{ item.name }}</div>
        <div v-if="item.subtitle" class="dnd-ui-weapon-subtitle">{{ item.subtitle }}</div>
        <div class="dnd-ui-weapon-meta">
          <span class="dnd-ui-weapon-ability">{{ item.ability }}</span>
          <span v-for="prop in item.properties" :key="prop" class="dnd-ui-weapon-property">{{ prop }}</span>
        </div>
      </div>
      <div v-if="item.damage" class="dnd-ui-weapon-stat">
        <span class="dnd-ui-weapon-stat-value">{{ item.damage }}</span>
        <span class="dnd-ui-weapon-stat-label">
          {{ item.damageType ?? "Damage" }}
          <template v-if="item.versatileDamage"> · {{ item.versatileDamage }} 2H</template>
        </span>
        <span v-for="(extra, i) in item.extraDamage" :key="i" class="dnd-ui-weapon-extra">
          +{{ extra.damage }} {{ extra.type }}
          <span v-if="extra.condition" class="dnd-ui-weapon-extra-condition">{{ extra.condition }}</span>
        </span>
      </div>
      <div v-if="item.range" class="dnd-ui-weapon-stat dnd-ui-weapon-range">
        <span class="dnd-ui-weapon-stat-value">{{ item.range }}</span>
        <span class="dnd-ui-weapon-stat-label">Range</span>
      </div>
      <div v-if="item.description || item.abilities.length" class="dnd-ui-weapon-details">
        <div v-if="item.description" class="dnd-ui-weapon-description">{{ item.description }}</div>
        <WeaponAbilities :abilities="item.abilities" />
      </div>
    </div>
  </div>
</template>
