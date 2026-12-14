<script setup lang="ts">
// Lines of the audit log as the picture of a landing page card.
// They are taken from data/examples.json, the log the tool calls of the generated examples left, which tests/unit/examples.test.ts writes.
// index.md picks the lines to show.
import generated from '../../data/examples.json'

const props = defineProps<{
  /** Which lines of the log to show, counted from 1. */
  lines: number[]
}>()

const rows = computed(() => props.lines.map((line) => {
  const entry = generated.audit[line - 1]
  if (!entry) throw new Error(`The landing page shows line ${line} of the audit log, which has ${generated.audit.length} lines.`)
  return {
    title: entry.tool,
    mono: true,
    // The time of day, as the log holds it.
    detail: `${entry.time.slice(11, 19)} · ${entry.system}`,
    state: entry.decision as 'allowed' | 'refused',
  }
}))
</script>

<template>
  <LandingPanel :rows="rows" />
</template>
