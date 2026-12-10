<script setup lang="ts">
// A framed list as the picture of a landing page card: an optional head, either
// a shell command or a caption, over rows. Framed like a code block, so the two
// read as one family. The rows live in index.md.
interface Row {
  title: string
  /** Set the title in the monospace face: a name the tools print. */
  mono?: boolean
  detail?: string
  /** A mark in front of the row: the check of a finished step. */
  icon?: string
  /** Plain text at the end of the row. */
  trailing?: string
  /** The outcome of a call, as a badge at the end of the row. */
  state?: 'allowed' | 'refused'
}

defineProps<{
  command?: string
  caption?: string
  /** The icon in front of the caption. */
  icon?: string
  rows: Row[]
  /** Lay the rows out side by side where there is room: the steps of one run. */
  across?: boolean
  /** Put a row's detail next to its title instead of under it. */
  inline?: boolean
}>()
</script>

<template>
  <div class="overflow-hidden rounded-md border border-muted bg-(--sheet-bg) text-sm/6">
    <div
      v-if="command || caption"
      class="flex items-baseline gap-2 border-b border-muted bg-(--panel-head-bg) px-4 py-3"
    >
      <template v-if="command">
        <span class="select-none font-mono text-dimmed">$</span>
        <code class="min-w-0 font-mono text-highlighted">{{ command }}</code>
      </template>
      <template v-else>
        <UIcon
          v-if="icon"
          :name="icon"
          class="size-4 shrink-0 self-center text-primary"
        />
        <span class="text-default">{{ caption }}</span>
      </template>
    </div>

    <ul
      class="divide-y divide-muted"
      :class="{ 'sm:flex sm:divide-x sm:divide-y-0': across }"
    >
      <li
        v-for="row in rows"
        :key="`${row.title}-${row.detail}`"
        class="flex gap-3 px-4"
        :class="across ? 'items-start py-3 sm:flex-1' : 'items-center py-2.5'"
      >
        <UIcon
          v-if="row.icon"
          :name="row.icon"
          class="state-allowed size-4 shrink-0"
          :class="{ 'mt-1': across }"
        />
        <div
          class="min-w-0 flex-1"
          :class="{ 'flex items-baseline gap-3': inline }"
        >
          <p
            class="text-highlighted"
            :class="[row.mono ? 'font-mono' : 'font-medium', { truncate: !across }]"
          >
            {{ row.title }}
          </p>
          <p
            v-if="row.detail"
            class="text-muted"
            :class="{ truncate: inline }"
          >
            {{ row.detail }}
          </p>
        </div>
        <span
          v-if="row.trailing"
          class="shrink-0 font-mono text-dimmed"
        >{{ row.trailing }}</span>
        <StateBadge
          v-if="row.state"
          :state="row.state"
        />
      </li>
    </ul>
  </div>
</template>
