<script setup lang="ts">
// A layer of hatching that answers the pointer where no card does the tracking:
// it keeps the pointer's position, relative to itself, in --spotlight-x and
// --spotlight-y, the names a card with a spotlight uses, so that .hatch-fade-pointer
// in app.css works on it. The position is measured again when the page scrolls
// under a resting pointer. Pattern, tone and fade come from the classes it is given.
const layer = ref<HTMLElement>()
let pointer: { x: number, y: number } | undefined
let frame = 0

function measure() {
  frame = 0
  const element = layer.value
  if (!element) return
  if (!pointer) {
    element.style.removeProperty('--spotlight-x')
    element.style.removeProperty('--spotlight-y')
    return
  }
  const rect = element.getBoundingClientRect()
  element.style.setProperty('--spotlight-x', `${pointer.x - rect.left}px`)
  element.style.setProperty('--spotlight-y', `${pointer.y - rect.top}px`)
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(measure)
}

function track(event: PointerEvent) {
  pointer = event.pointerType === 'touch' ? undefined : { x: event.clientX, y: event.clientY }
  schedule()
}

onMounted(() => {
  window.addEventListener('pointermove', track, { passive: true })
  window.addEventListener('scroll', schedule, { passive: true, capture: true })
  window.addEventListener('resize', schedule, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', track)
  window.removeEventListener('scroll', schedule, { capture: true })
  window.removeEventListener('resize', schedule)
  cancelAnimationFrame(frame)
})
</script>

<template>
  <div
    ref="layer"
    aria-hidden="true"
    class="hatch"
  />
</template>
