<script setup lang="ts">
import type { MarkdownRenderFn, WeaponItem } from "../types";
import { formatModifier } from "../domains/dnd/modifiers";
import MarkdownText from "./MarkdownText.vue";
import WeaponAbilities from "./WeaponAbilities.vue";

const props = defineProps<{
  items: WeaponItem[];
  used?: Record<string, number>;
  renderMarkdown?: MarkdownRenderFn;
}>();

const emit = defineEmits<{
  toggleUse: [key: string, index: number];
}>();
</script>

<template>
  <div class="dnd-ui-weapons">
    <div v-for="(item, index) in items" :key="index" class="dnd-ui-weapon-row">
      <div class="dnd-ui-weapon-hit">
        <span class="dnd-ui-weapon-hit-value">{{ formatModifier(item.attackBonus) }}</span>
        <span class="dnd-ui-weapon-hit-label">{{ item.ability }}</span>
      </div>
      <div class="dnd-ui-weapon-body">
        <div class="dnd-ui-weapon-title">
          <span class="dnd-ui-weapon-name">{{ item.name }}</span>
          <span v-if="item.properties.length" class="dnd-ui-weapon-properties">
            <span v-for="prop in item.properties" :key="prop" class="dnd-ui-weapon-property">{{ prop }}</span>
          </span>
        </div>
        <div v-if="item.subtitle" class="dnd-ui-weapon-subtitle">{{ item.subtitle }}</div>
        <div class="dnd-ui-weapon-stats">
          <span v-if="item.damage"
            ><b class="dnd-ui-weapon-stat-value">{{ item.damage }}</b> {{ item.damageType ?? "damage" }}</span
          >
          <span v-if="item.versatileDamage"
            ><b class="dnd-ui-weapon-stat-value">{{ item.versatileDamage }}</b> two-handed</span
          >
          <span v-for="(extra, i) in item.extraDamage" :key="i"
            ><b class="dnd-ui-weapon-stat-value">+{{ extra.damage }}</b> {{ extra.type }}
            <i v-if="extra.condition" class="dnd-ui-weapon-extra-condition">{{ extra.condition }}</i></span
          >
          <span v-if="item.range"
            ><b class="dnd-ui-weapon-stat-value">{{ item.range }}</b> range</span
          >
        </div>
        <div v-if="item.description || item.abilities.length" class="dnd-ui-weapon-details">
          <MarkdownText
            v-if="item.description"
            class="dnd-ui-weapon-description"
            :text="item.description"
            :render="props.renderMarkdown"
          />
          <WeaponAbilities
            :abilities="item.abilities"
            :used="props.used"
            :render-markdown="props.renderMarkdown"
            @toggle-use="(key, i) => emit('toggleUse', key, i)"
          />
        </div>
      </div>
    </div>
  </div>
</template>
