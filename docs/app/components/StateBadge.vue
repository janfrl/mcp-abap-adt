<script setup lang="ts">
// The outcome of a call as a badge, in the words of the audit log. Allowed and
// refused are told apart by weight and sign, not by colour: allowed is the rule
// and quiet, an outline with a check; refused is the exception and heavy, the
// inverted badge with a ban sign.
defineProps<{ state: 'allowed' | 'refused' }>()
</script>

<template>
  <UBadge
    :label="state"
    :icon="state === 'refused' ? 'i-lucide-ban' : 'i-lucide-check'"
    color="neutral"
    :variant="state === 'refused' ? 'solid' : 'outline'"
    class="w-22 shrink-0 justify-center"
  />
</template>
