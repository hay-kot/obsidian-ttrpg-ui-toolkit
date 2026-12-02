<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import type { MarkdownRenderFn } from "../types";

const props = defineProps<{
  text: string;
  render?: MarkdownRenderFn;
}>();

const el = ref<HTMLElement | null>(null);

function draw() {
  const target = el.value;
  if (!target) return;
  target.replaceChildren();
  if (props.render) props.render(props.text, target);
  else target.textContent = props.text;
}

onMounted(draw);
watch([() => props.text, () => props.render], draw);
</script>

<template>
  <div ref="el" class="dnd-ui-markdown-text" />
</template>
