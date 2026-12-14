<script setup lang="ts">
// The exchange next to the landing page's headline: a question, the tool calls it leads to and the answer.
// Question and answer are an illustration and live in index.md.
// The calls are real: data/examples.json holds what the server did with them against the demo landscape, written by tests/unit/examples.test.ts, so a call shown as refused is one the rules refused.
// All examples are laid out in one grid cell and only one is shown, so the card is as tall as the tallest and switching never moves the page.
import generated from '../../data/examples.json'

interface Call {
  tool: string
  system?: string
  subject?: string
  decision?: string
}

const props = defineProps<{
  examples: {
    /** The short name on the button that selects it. */
    label: string
    question: string
    /** The generated examples whose calls the question leads to, by name. */
    from: string[]
    answer: string
  }[]
}>()

const shown = computed(() => props.examples.map(example => ({
  ...example,
  calls: example.from.flatMap((name) => {
    const calls: Call[] | undefined = (generated.calls as Record<string, Call[]>)[name]
    if (!calls) throw new Error(`The landing page shows the calls of "${name}", which data/examples.json does not hold.`)
    return calls.map(call => ({
      tool: call.tool,
      subject: [call.system, call.subject].filter(Boolean).join(' · '),
      refused: call.decision === 'refused',
    }))
  }),
})))

const active = ref(0)
// The entrance plays for an example the visitor picked, not for the one the page loads with.
const picked = ref(false)

function pick(index: number) {
  active.value = index
  picked.value = true
}
</script>

<template>
  <div class="relative">
    <div
      aria-hidden="true"
      class="absolute -inset-x-4 -inset-y-10 -z-10 hidden rounded-full bg-primary/15 blur-3xl sm:-inset-x-6 lg:-inset-x-8 dark:block"
    />

    <div class="overflow-hidden rounded-xl bg-default ring ring-default shadow-xl shadow-neutral-900/10 dark:shadow-2xl dark:shadow-black/40">
      <div class="flex items-center gap-2 border-b border-default bg-elevated/50 px-4 py-3 text-sm text-muted">
        <UIcon
          name="i-simple-icons-modelcontextprotocol"
          class="size-4 shrink-0"
        />
        <span class="truncate">Your MCP client</span>
        <span class="ms-auto inline-flex shrink-0 items-center gap-1.5 font-mono">
          <span class="size-1.5 rounded-full bg-primary" />
          mcp-abap-adt
        </span>
      </div>

      <div class="grid grid-cols-1 p-4 sm:p-6">
        <div
          v-for="(example, index) in shown"
          :key="example.label"
          class="col-start-1 row-start-1 flex min-w-0 flex-col gap-4"
          :class="index === active ? { 'hero-chat-picked': picked } : 'invisible'"
          :aria-hidden="index !== active"
          :inert="index !== active"
        >
          <UChatMessage
            :id="`question-${index}`"
            role="user"
            side="right"
            variant="soft"
            :parts="[{ type: 'text', text: example.question }]"
            class="hero-chat-step"
            :ui="{ container: 'pb-0', content: 'text-[15px]' }"
          />

          <ul class="space-y-2">
            <li
              v-for="(call, step) in example.calls"
              :key="`${call.tool}-${call.subject}`"
              class="hero-chat-step flex min-w-0 items-center gap-2 rounded-md bg-elevated/50 px-3 py-2 font-mono text-sm ring ring-default"
              :style="{ '--step': step + 1 }"
            >
              <UIcon
                name="i-lucide-wrench"
                class="size-4 shrink-0 text-dimmed"
              />
              <span class="shrink-0 text-highlighted">{{ call.tool }}</span>
              <span
                v-if="call.subject"
                class="truncate text-muted"
              >{{ call.subject }}</span>
              <span
                v-if="call.refused"
                class="state-refused ms-auto inline-flex shrink-0 items-center gap-1.5"
              >
                refused
                <UIcon
                  name="i-lucide-ban"
                  class="size-4"
                />
              </span>
              <UIcon
                v-else
                name="i-lucide-check"
                class="state-allowed ms-auto size-4 shrink-0"
              />
            </li>
          </ul>

          <p
            class="hero-chat-step text-[15px]/7 text-toned"
            :style="{ '--step': example.calls.length + 1 }"
          >
            {{ example.answer }}
          </p>
        </div>
      </div>

      <div
        role="group"
        aria-label="Example questions"
        class="flex flex-wrap items-center gap-1.5 border-t border-default bg-elevated/50 px-4 py-2.5 sm:px-6"
      >
        <span class="me-1 text-sm text-muted">Try</span>
        <UButton
          v-for="(example, index) in shown"
          :key="example.label"
          :label="example.label"
          :aria-pressed="index === active"
          :color="index === active ? 'primary' : 'neutral'"
          :variant="index === active ? 'subtle' : 'outline'"
          size="sm"
          class="rounded-full"
          @click="pick(index)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The parts of the example that was just selected come in one after the other. */
@media (prefers-reduced-motion: no-preference) {
  .hero-chat-picked .hero-chat-step {
    animation: hero-chat-in 0.4s ease-out both;
    animation-delay: calc(var(--step, 0) * 160ms);
  }
}

@keyframes hero-chat-in {
  from {
    opacity: 0;
    transform: translateY(0.25rem);
  }
}
</style>
