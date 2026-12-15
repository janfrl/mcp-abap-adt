import convert from 'xml-js';

/** An element as xml-js returns it when asked to keep the order of a document. */
export interface XmlElement {
  type?: string;
  name?: string;
  text?: string | number | boolean;
  attributes?: Record<string, string | number | undefined>;
  elements?: XmlElement[];
}

/** A name without its namespace prefix, which is the system's choice and differs between releases. */
export function localName(name = ''): string {
  return name.slice(name.indexOf(':') + 1);
}

/** The root element of a document; undefined for text that is no XML. */
export function rootElement(xml: string): XmlElement | undefined {
  try {
    const document = convert.xml2js(xml, { compact: false }) as XmlElement;
    return document.elements?.find((element) => element.type === 'element');
  } catch {
    return undefined;
  }
}

/** The elements below one, without the links ADT adds for its own navigation. */
export function childElements(node: XmlElement | undefined): XmlElement[] {
  return (node?.elements ?? []).filter((element) => element.type === 'element' && localName(element.name) !== 'link');
}

export function childNamed(node: XmlElement | undefined, name: string): XmlElement | undefined {
  return childElements(node).find((element) => localName(element.name) === name);
}

export function textOf(node: XmlElement | undefined): string {
  return (node?.elements ?? [])
    .filter((element) => element.type === 'text' || element.type === 'cdata')
    .map((element) => String(element.text ?? (element as { cdata?: string }).cdata ?? ''))
    .join('')
    .trim();
}

export function attribute(node: XmlElement | undefined, name: string): string {
  const key = Object.keys(node?.attributes ?? {}).find((candidate) => localName(candidate) === name);
  return key === undefined ? '' : String(node?.attributes?.[key] ?? '');
}

/** SAP pads lengths and positions with zeros. Only they are trimmed: a label or a fixed value may well be 007. */
const PADDED = /length|decimals|position/iu;

function leafValue(name: string, node: XmlElement): string {
  // A reference to another object holds its name in an attribute and no text.
  const value = textOf(node) || attribute(node, 'name');
  return PADDED.test(name) && /^\d+$/u.test(value) ? String(Number(value)) : value;
}

/** One fixed value of a domain: the value or range in quotes, so that a blank stays visible, and its text. */
function fixValueLine(node: XmlElement): string {
  const low = textOf(childNamed(node, 'low'));
  const high = textOf(childNamed(node, 'high'));
  const range = high ? `"${low}".."${high}"` : `"${low}"`;
  return `${range}: ${textOf(childNamed(node, 'text'))}`;
}

/**
 * What a document says below one element, as indented lines of `name: value`.
 * Nothing is picked by name, so a field a newer release adds shows up without a change here.
 * Left out is only what says nothing: an empty element, and a switch that is off.
 */
export function elementLines(node: XmlElement | undefined, indent = ''): string[] {
  const lines: string[] = [];
  for (const element of childElements(node)) {
    const name = localName(element.name);
    const below = childElements(element);
    if (name === 'fixValue') {
      lines.push(`${indent}${fixValueLine(element)}`);
    } else if (below.length === 0) {
      const value = leafValue(name, element);
      if (value && value !== 'false') lines.push(`${indent}${name}: ${value}`);
    } else {
      const inner = elementLines(element, `${indent}  `);
      if (inner.length > 0) lines.push(`${indent}${name}:`, ...inner);
    }
  }
  return lines;
}
