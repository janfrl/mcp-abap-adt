/** Whether a qualified name has this local name, under any namespace prefix or none. */
function hasLocalName(qualified: string, localName: string): boolean {
  return qualified === localName || qualified.endsWith(`:${localName}`);
}

/**
 * The child element, or among attributes the attribute, with this local name.
 * The prefix of a namespace is the system's choice: one release writes usageReferences, another usagereferences.
 */
export function child(node: any, localName: string): any {
  if (!node || typeof node !== 'object') return undefined;
  const key = Object.keys(node).find((name) => hasLocalName(name, localName));
  return key === undefined ? undefined : node[key];
}

export function attr(node: any, localName: string): string {
  const value = child(node?._attributes, localName);
  return typeof value === 'string' ? value : '';
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replaceAll(/&(amp|lt|gt|quot|apos);/gu, (_, name: string) => ENTITIES[name]);
}

/**
 * An XML answer without what no reader of it needs: the declaration, the links ADT adds for its own navigation, and the namespace declarations.
 * Every element and value that describes the object stays.
 */
export function leanXml(xml: string): string {
  return xml
    .replace(/^\s*<\?xml[^>]*\?>\s*/u, '')
    .replaceAll(/<(?:[\w-]+:)?link\b[^>]*\/>/gu, '')
    .replaceAll(/\s+xmlns(?::[\w-]+)?="[^"]*"/gu, '');
}

/**
 * What to answer where SAP sent something a tool does not recognise.
 * Text is passed on as it came, so that an answer in a shape this server has not met is not lost.
 * No text at all is an error: passed on, it would read as a result that happens to be empty.
 */
export function unrecognized(answer: string, expected: string): string {
  if (answer.trim() === '') {
    throw new Error(`SAP answered without content where ${expected} was expected, so this is not a result.`);
  }
  return leanXml(answer);
}

/** What an exception type means, for the answers in which SAP sends a message key instead of a sentence. */
const PLAIN: Record<string, string | undefined> = {
  ExceptionResourceNotFound: 'The system has no object of this kind with this name.',
};

/**
 * What an ADT exception says, in one line; undefined for a body that is no exception.
 * SAP sends the message twice and wraps it in its message key, which a reader of the error has no use for.
 */
export function adtExceptionText(body: string, status: number): string | undefined {
  if (!/<(?:[\w-]+:)?exception\b/u.test(body)) return undefined;
  const type = /<type\s+id="([^"]*)"/u.exec(body)?.[1] ?? '';
  const message = decodeEntities(/<(?:localizedMessage|message)\b[^>]*>([^<]*)</u.exec(body)?.[1] ?? '').trim();
  // A message without a text comes as its bare key, such as I::000.
  // An unknown Dictionary object comes as "Error while importing object X from the database", which reads like a breakdown.
  const unknown = type === 'ExceptionResourceNotFound' && message.startsWith('Error while importing object');
  const said = unknown || /^\w*::\d+$/u.test(message) ? '' : message;
  if (said) return type ? `${said} (${type})` : said;
  if (!type) return undefined;
  const plain = PLAIN[type];
  return plain ? `${plain} (${type})` : `${type} (HTTP ${status})`;
}
