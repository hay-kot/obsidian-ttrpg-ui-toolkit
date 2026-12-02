<script setup lang="ts">
import type { WeaponItem } from "../types";
import { formatModifier } from "../domains/dnd/modifiers";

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
        <div class="dnd-ui-weapon-meta">
          <span class="dnd-ui-weapon-ability">{{ item.ability }}</span>
          <span v-for="prop in item.properties" :key="prop" class="dnd-ui-weapon-property">{{ prop }}</span>
        </div>
        <div v-if="item.notes" class="dnd-ui-weapon-notes">{{ item.notes }}</div>
      </div>
      <div v-if="item.damage" class="dnd-ui-weapon-stat">
        <span class="dnd-ui-weapon-stat-value">{{ item.damage }}</span>
        <span class="dnd-ui-weapon-stat-label">
          {{ item.damageType ?? "Damage" }}
          <template v-if="item.versatileDamage"> · {{ item.versatileDamage }} 2H</template>
        </span>
      </div>
      <div v-if="item.range" class="dnd-ui-weapon-stat dnd-ui-weapon-range">
        <span class="dnd-ui-weapon-stat-value">{{ item.range }}</span>
        <span class="dnd-ui-weapon-stat-label">Range</span>
      </div>
    </div>
  </div>
</template>
