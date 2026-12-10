<script setup lang="ts">
// The table of every tool on the tools page. Its rows come from data/tools.json,
// which a test writes from the tools the server offers, so the table cannot fall
// behind the code: name, description, arguments with their defaults, limits and
// allowed values, exactly as an MCP client sees them.
import reference from '../../data/tools.json'

interface Argument {
  name: string
  required: boolean
  default?: unknown
  minimum?: number
  maximum?: number
  enum?: string[]
}

/**
 * What a tool returns, without the guidance for the model that follows: the first
 * sentence, up to a dash that starts an explanation.
 */
function summary(description = ''): string {
  return description.split(/(?<=\.)\s+(?=[A-Z])/)[0]!.split(' - ')[0]!.replace(/\.$/, '')
}

/** Default, range or allowed values of an argument, where it has any. */
function details(argument: Argument): string {
  const parts: string[] = []
  if (argument.default !== undefined) parts.push(`default ${argument.default}`)
  if (argument.maximum !== undefined) {
    parts.push(argument.default !== undefined ? `max ${argument.maximum}` : `${argument.minimum} to ${argument.maximum}`)
  }
  return parts.join(', ')
}
</script>

<template>
  <ProseTable>
    <ProseThead>
      <ProseTr>
        <ProseTh>Tool</ProseTh>
        <ProseTh>Description</ProseTh>
        <ProseTh>Arguments</ProseTh>
      </ProseTr>
    </ProseThead>
    <ProseTbody>
      <ProseTr
        v-for="tool in reference.tools"
        :key="tool.name"
      >
        <ProseTd>
          <ProseCode>{{ tool.name }}</ProseCode>
        </ProseTd>
        <ProseTd>{{ summary(tool.description) }}</ProseTd>
        <ProseTd>
          <template v-if="tool.arguments.length === 0">
            none
          </template>
          <!-- On one line each, so that no space comes before a comma or a bracket. -->
          <span
            v-for="(argument, index) in (tool.arguments as Argument[])"
            :key="argument.name"
          ><template v-if="index > 0">, </template><ProseCode>{{ argument.name }}</ProseCode><template v-if="argument.enum"> (one of <span
            v-for="(value, position) in argument.enum"
            :key="value"
          ><template v-if="position > 0">, </template><ProseCode>{{ value }}</ProseCode></span>)</template><template v-else-if="details(argument)"> ({{ details(argument) }})</template></span>
        </ProseTd>
      </ProseTr>
    </ProseTbody>
  </ProseTable>
</template>
