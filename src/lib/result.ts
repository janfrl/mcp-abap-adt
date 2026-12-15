import { AdtHttpError } from '../connection/errors.js';
import { adtExceptionText } from './adtXml.js';

export interface ToolResult {
  isError: boolean;
  content: Array<{ type: 'text'; text: string }>;
  /** The MCP CallToolResult is open for extension (_meta and friends). */
  [key: string]: unknown;
}

export function return_text(text: string): ToolResult {
  return { isError: false, content: [{ type: 'text', text }] };
}

export function return_response(response: { data: string }): ToolResult {
  // An empty text reads as a failed call to some clients and as nothing at all to a model.
  return return_text(
    response.data.trim() === '' ? '(SAP returned no text for this object: its source is empty.)' : response.data,
  );
}

/** What went wrong, in the words worth showing: ADT puts a readable explanation in the error body, which says more than the status line. */
export function errorText(error: unknown): string {
  if (error instanceof AdtHttpError) return adtExceptionText(error.body, error.status) ?? (error.body || error.message);
  return error instanceof Error ? error.message : String(error);
}

export function return_error(error: unknown): ToolResult {
  return { isError: true, content: [{ type: 'text', text: `Error: ${errorText(error)}` }] };
}
