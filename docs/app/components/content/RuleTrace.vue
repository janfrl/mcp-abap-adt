<script setup lang="ts">
// How a read is checked, as a chain: the object asked for, what it reads, and
// the rule that settles it. The steps live in index.md.
defineProps<{
  steps: {
    name: string
    kind: string
    icon: string
    /** The outcome, on the step that settles it. */
    state?: 'allowed' | 'refused'
  }[]
}>()
</script>

<template>
  <ol class="text-sm/6">
    <template
      v-for="(step, index) in steps"
      :key="step.name"
    >
      <li
        v-if="index > 0"
        aria-hidden="true"
        class="ms-6 h-4 border-s border-dashed border-accented"
      />
      <li
        class="flex items-center gap-3 rounded-md border border-muted bg-muted px-4 py-2.5"
      >
        <UIcon
          :name="step.icon"
          class="size-4 shrink-0 text-dimmed"
        />
        <div class="min-w-0 flex-1">
          <p class="truncate font-mono text-highlighted">
            {{ step.name }}
          </p>
          <p class="text-muted">
            {{ step.kind }}
          </p>
        </div>
        <StateBadge
          v-if="step.state"
          :state="step.state"
        />
      </li>
    </template>
  </ol>
</template>
