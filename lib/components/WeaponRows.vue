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
        <span class="dnd-ui-weapon-hit-label">To Hit</span>
      </div>
      <div class="dnd-ui-weapon-body">
        <div class="dnd-ui-weapon-head">
          <div class="dnd-ui-weapon-info">
            <div class="dnd-ui-weapon-name">{{ item.name }}</div>
            <div v-if="item.subtitle" class="dnd-ui-weapon-subtitle">{{ item.subtitle }}</div>
            <div class="dnd-ui-weapon-meta">
              <span class="dnd-ui-weapon-ability">{{ item.ability }}</span>
              <span v-for="prop in item.properties" :key="prop" class="dnd-ui-weapon-property">{{ prop }}</span>
            </div>
          </div>
          <div v-if="item.damage" class="dnd-ui-weapon-stat dnd-ui-weapon-damage">
            <span class="dnd-ui-weapon-stat-value">{{ item.damage }}</span>
            <span class="dnd-ui-weapon-stat-label">{{ item.damageType ?? "Damage" }}</span>
            <span v-if="item.versatileDamage" class="dnd-ui-weapon-stat-sub"
              >{{ item.versatileDamage }} two-handed</span
            >
            <span v-for="(extra, i) in item.extraDamage" :key="i" class="dnd-ui-weapon-extra">
              +{{ extra.damage }} {{ extra.type }}
              <span v-if="extra.condition" class="dnd-ui-weapon-extra-condition">{{ extra.condition }}</span>
            </span>
          </div>
          <div v-if="item.range" class="dnd-ui-weapon-stat dnd-ui-weapon-range">
            <span class="dnd-ui-weapon-stat-value">{{ item.range }}</span>
            <span class="dnd-ui-weapon-stat-label">Range</span>
          </div>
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
