<script setup lang="ts">
// Replaces the Docus default, a bare copyright year.
const appConfig = useAppConfig()
</script>

<template>
  <p class="text-sm text-muted">
    Released under the
    <ULink
      :to="`${appConfig.github.url}/blob/${appConfig.github.branch}/LICENSE`"
      target="_blank"
      class="text-default underline decoration-dotted underline-offset-4 hover:text-highlighted"
    >MIT License</ULink>.
  </p>
</template>
