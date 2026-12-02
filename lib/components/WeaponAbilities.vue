<script setup lang="ts">
import type { MarkdownRenderFn, WeaponAbility } from "../types";
import Checkbox from "./Checkbox.vue";
import MarkdownText from "./MarkdownText.vue";

const props = defineProps<{
  abilities: WeaponAbility[];
  used?: Record<string, number>; // Present only when the block has a state_key
  renderMarkdown?: MarkdownRenderFn;
}>();

const emit = defineEmits<{
  toggleUse: [key: string, index: number];
}>();

function isTracked(ability: WeaponAbility): boolean {
  return props.used !== undefined && ability.uses !== undefined;
}
</script>

<template>
  <div v-if="abilities.length" class="dnd-ui-weapon-abilities">
    <div v-for="ability in abilities" :key="ability.key" class="dnd-ui-weapon-ability-entry">
      <div class="dnd-ui-weapon-ability-head">
        <span class="dnd-ui-weapon-ability-name">{{ ability.name }}</span>
        <span v-if="ability.save" class="dnd-ui-weapon-tag dnd-ui-weapon-tag-save">{{ ability.save }}</span>
        <span v-if="isTracked(ability)" class="dnd-ui-weapon-uses">
          <Checkbox
            v-for="i in ability.uses"
            :key="i - 1"
            :id="`weapon-${ability.key}-${i - 1}`"
            :checked="i - 1 < (props.used?.[ability.key] ?? 0)"
            @toggle="emit('toggleUse', ability.key, i - 1)"
          />
          <span v-if="ability.recharge" class="dnd-ui-weapon-uses-recharge">{{ ability.recharge }}</span>
        </span>
        <span v-else-if="ability.usage" class="dnd-ui-weapon-tag">{{ ability.usage }}</span>
      </div>
      <MarkdownText
        v-if="ability.description"
        class="dnd-ui-weapon-ability-text"
        :text="ability.description"
        :render="props.renderMarkdown"
      />
    </div>
  </div>
</template>
