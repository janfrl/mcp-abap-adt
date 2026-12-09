<script setup lang="ts">
// Replaces the Docus default, a search field in the middle of the header, with
// links to the sections of the documentation. The search moves to the right,
// see AppHeaderCTA.vue.
import type { ContentNavigationItem } from '@nuxt/content'
import type { NavigationMenuItem } from '@nuxt/ui'

const route = useRoute()
const navigation = inject<Ref<ContentNavigationItem[]>>('navigation')

function firstPage(item: ContentNavigationItem): string {
  return item.children?.length ? firstPage(item.children[0]!) : item.path
}

const items = computed<NavigationMenuItem[]>(() => (navigation?.value ?? [])
  .filter(item => item.children?.length)
  .map(item => ({
    label: item.title,
    to: firstPage(item),
    active: route.path.startsWith(`${item.path}/`),
  })))
</script>

<template>
  <UNavigationMenu
    :items="items"
    variant="link"
    class="w-full justify-center"
  />
</template>
