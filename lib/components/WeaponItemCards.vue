<script setup lang="ts">
import type { WeaponItem } from "../types";
import { formatModifier } from "../domains/dnd/modifiers";
import WeaponAbilities from "./WeaponAbilities.vue";

defineProps<{
  items: WeaponItem[];
}>();
</script>

<template>
  <div class="dnd-ui-weapon-cards">
    <div v-for="(item, index) in items" :key="index" class="dnd-ui-weapon-card">
      <div class="dnd-ui-weapon-card-header">
        <div class="dnd-ui-weapon-card-name">{{ item.name }}</div>
        <div v-if="item.subtitle" class="dnd-ui-weapon-card-subtitle">{{ item.subtitle }}</div>
      </div>
      <div class="dnd-ui-weapon-card-rule" />
      <div class="dnd-ui-weapon-card-stats">
        <div class="dnd-ui-weapon-card-stat">
          <span class="dnd-ui-weapon-card-stat-label">To Hit</span>
          <span class="dnd-ui-weapon-card-stat-value">{{ formatModifier(item.attackBonus) }}</span>
          <span class="dnd-ui-weapon-card-stat-sub">{{ item.ability }}</span>
        </div>
        <div v-if="item.damage" class="dnd-ui-weapon-card-stat dnd-ui-weapon-card-stat-wide">
          <span class="dnd-ui-weapon-card-stat-label">Damage</span>
          <span class="dnd-ui-weapon-card-stat-value">{{ item.damage }}</span>
          <span class="dnd-ui-weapon-card-stat-sub">
            {{ item.damageType }}<template v-if="item.versatileDamage"> · {{ item.versatileDamage }} 2H</template>
          </span>
        </div>
        <div v-if="item.range" class="dnd-ui-weapon-card-stat">
          <span class="dnd-ui-weapon-card-stat-label">Range</span>
          <span class="dnd-ui-weapon-card-stat-value">{{ item.range }}</span>
        </div>
      </div>
      <div v-if="item.extraDamage.length" class="dnd-ui-weapon-card-line">
        <span class="dnd-ui-weapon-card-line-label">Extra Damage</span>
        <span v-for="(extra, i) in item.extraDamage" :key="i">
          {{ i > 0 ? "; " : "" }}+{{ extra.damage }} {{ extra.type
          }}<template v-if="extra.condition"> ({{ extra.condition }})</template>
        </span>
      </div>
      <div v-if="item.properties.length" class="dnd-ui-weapon-card-line">
        <span class="dnd-ui-weapon-card-line-label">Properties</span>
        <span>{{ item.properties.join(", ") }}</span>
      </div>
      <div v-if="item.description || item.abilities.length" class="dnd-ui-weapon-card-rule" />
      <div v-if="item.description" class="dnd-ui-weapon-card-description">{{ item.description }}</div>
      <WeaponAbilities :abilities="item.abilities" />
    </div>
  </div>
</template>
