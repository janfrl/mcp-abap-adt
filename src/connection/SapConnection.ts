import { createFetch } from 'ofetch';
import { Agent, Headers as UndiciHeaders, fetch as undiciFetch } from 'undici';

import { defaultCredentialProviders, resolveCredentials } from '../auth/resolve.js';
import type { CredentialProvider, ResolvedCredentials } from '../auth/types.js';
import type { SystemConfig } from '../config/schema.js';
import { debugEnabled, logDebug, logWarn } from '../lib/log.js';
import { ensureSystemTrustStore } from '../lib/trustStore.js';
import {
  AdtHtmlPageError,
  AdtHttpError,
  AdtTimeoutError,
  describeTlsFailure,
  findHttpStatus,
  isTimeout,
  summarizeHtmlPage,
} from './errors.js';

/** An array value becomes a repeated query parameter, as ADT facets require. */
export type QueryValue = string | number | boolean | Array<string | number>;

export interface AdtRequestOptions {
  method?: 'GET' | 'POST' | 'PUT';
  query?: Record<string, QueryValue | undefined>;
  /** Raw request body. ADT speaks XML and plain text, never JSON. */
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface AdtResponse {
  status: number;
  headers: Headers;
  data: string;
}

export interface SapConnectionDeps {
  /** Injected in tests to avoid real network access. */
  fetch?: typeof globalThis.fetch;
  providers?: CredentialProvider[];
}

/**
 * ADT error bodies are XML or plain text. Anything else would stringify to
 * "[object Object]", which tells the reader nothing.
 */
function stringifyBody(body: unknown): string {
  if (typeof body === 'string') return body;
  if (body === null || body === undefined) return '';
  try {
    return JSON.stringify(body) ?? '';
  } catch {
    return '';
  }
}

interface ExecuteOptions {
  method: 'GET' | 'POST' | 'PUT';
  extraHeaders?: Record<string, string>;
  query?: AdtRequestOptions['query'];
  body?: string;
  timeoutMs?: number;
}

/**
 * One SAP system's connection: its HTTP client, TLS policy, credentials, CSRF
 * token and cookies. Everything that used to be module-level state lives here,
 * so two systems can be used side by side without their sessions colliding.
 */
export class SapConnection {
  readonly #providers: CredentialProvider[];
  readonly #agent: Agent;
  readonly #fetcher: ReturnType<typeof createFetch>;
  #credentials?: Promise<ResolvedCredentials>;
  #csrfToken: string | null = null;
  #csrfFetch?: Promise<string>;
  #cookies = new Map<string, string>();

  constructor(
    readonly name: string,
    readonly config: SystemConfig,
    deps: SapConnectionDeps = {},
  ) {
    this.#providers = deps.providers ?? defaultCredentialProviders();
    // Where connections are born is where the OS trust store has to be in
    // effect. The CLI entry point loads it too, but anyone embedding this
    // class directly - the shipped type declarations invite that - would
    // otherwise fail on a company CA that the command line handles fine.
    // Memoised, opt-out via SAP_USE_SYSTEM_CA=false.
    ensureSystemTrustStore();
    // Certificate verification is on unless the system opts out. Pairing
    // undici's Agent with undici's own fetch keeps the dispatcher compatible;
    // mixing it with the global fetch is a known source of breakage.
    this.#agent = new Agent({ connect: { rejectUnauthorized: !config.allowSelfSigned } });
    this.#fetcher = createFetch({
      fetch: (deps.fetch ?? undiciFetch) as never,
      Headers: UndiciHeaders as never,
    });
  }

  /** Origin of the configured URL; ADT paths are absolute from the root. */
  get baseUrl(): string {
    return new URL(this.config.url).origin;
  }

  async close(): Promise<void> {
    await this.#agent.close();
  }

  async request(path: string, options: AdtRequestOptions = {}): Promise<AdtResponse> {
    // A 401 on a connection that held session cookies means SAP invalidated
    // the security session; a parallel GUI logoff by the same user is enough.
    // The credentials are usually still valid, so the dead session is dropped
    // and the call retried exactly once - more attempts would only feed the
    // failed-logon counter of a user whose password really did change.
    //
    // Whether a dead session yields a 401 at all depends on the system's
    // session security settings. Some answer the logon page and keep doing so
    // until the client stops presenting the stale cookie; others let ICF
    // re-authenticate from the Basic credentials and issue a fresh session, so
    // nothing here ever fires. Both were observed on real systems. The path is
    // therefore inert where the behaviour does not occur, and its logic is
    // pinned down by the fakes in connection.test.ts.
    const hadSession = this.#cookies.size > 0;
    try {
      return await this.#requestOnce(path, options);
    } catch (error) {
      if (error instanceof AdtHtmlPageError) {
        // With a session, the page is most likely about that session: drop it and ask once more, as after a 401.
        if (!hadSession) throw error;
        this.#resetSession();
        logWarn(`system "${this.name}" answered with an HTML page; dropped the session and retrying once.`);
        return this.#requestOnce(path, options);
      }
      if (!findHttpStatus(error, 401)) throw error;
      // Any 401 empties the credential cache, so the next attempt re-reads the
      // keychain or the environment. A rotated password then heals on the next
      // call instead of requiring a server restart. This costs nothing extra:
      // no attempt happens that would not happen anyway.
      this.#credentials = undefined;
      if (!hadSession) throw error;
      this.#resetSession();
      // Worth a line on stderr even though it heals itself: it explains the
      // extra request, and it is the difference between "SAP is flaky" and
      // "the session was replaced".
      logWarn(`session for system "${this.name}" was rejected with 401; dropped it and retrying once.`);
      try {
        return await this.#requestOnce(path, options);
      } catch (retryError) {
        if (findHttpStatus(retryError, 401)) {
          throw new Error(
            `The session for system "${this.name}" had expired, and the re-login was rejected with 401. ` +
              'The stored credentials are no longer accepted: check whether the password has changed or the user is locked.',
            { cause: retryError },
          );
        }
        throw retryError;
      }
    }
  }

  async #requestOnce(path: string, options: AdtRequestOptions): Promise<AdtResponse> {
    const method = options.method ?? 'GET';
    const execute: ExecuteOptions = {
      method,
      extraHeaders: options.headers,
      query: options.query,
      body: options.body,
      timeoutMs: options.timeoutMs,
    };

    if ((method === 'POST' || method === 'PUT') && !this.#csrfToken) {
      this.#csrfToken = await this.#sharedCsrfFetch(path, options);
    }

    try {
      return await this.#execute(path, execute);
    } catch (error) {
      // ADT rejects a stale token with 403; refresh once and retry.
      if (error instanceof AdtHttpError && error.status === 403 && error.body.includes('CSRF')) {
        this.#csrfToken = await this.#sharedCsrfFetch(path, options);
        return this.#execute(path, execute);
      }
      throw error;
    }
  }

  /**
   * The CSRF token belongs to the session the cookies identify. Discarding one
   * without the other would leave a half-session behind that keeps failing,
   * which is why there is no way to clear them separately.
   */
  #resetSession(): void {
    this.#cookies.clear();
    this.#csrfToken = null;
  }

  /**
   * MCP clients may run tool calls in parallel. Without single-flighting,
   * every concurrent first POST would fire its own token request; with it,
   * they all await the same one.
   */
  #sharedCsrfFetch(path: string, options: AdtRequestOptions): Promise<string> {
    this.#csrfFetch ??= this.#fetchCsrfToken(path, options).finally(() => {
      this.#csrfFetch = undefined;
    });
    return this.#csrfFetch;
  }

  async #fetchCsrfToken(path: string, options: AdtRequestOptions): Promise<string> {
    try {
      const response = await this.#execute(path, {
        method: 'GET',
        extraHeaders: { 'x-csrf-token': 'fetch' },
        query: options.query,
        timeoutMs: options.timeoutMs,
      });
      const token = response.headers.get('x-csrf-token');
      if (token) return token;
      throw new Error('the response carried no x-csrf-token header');
    } catch (error) {
      if (error instanceof AdtHttpError) {
        // A rejected fetch still carries a usable token often enough to matter.
        const token = error.headers?.get('x-csrf-token');
        if (token) return token;
        // A 403 without a token is an authorization answer, not a token
        // problem. Wrapping it as "could not obtain a CSRF token" once sent a
        // user chasing a connection issue when the endpoint simply did not
        // exist on their Gateway hub.
        if (error.status === 403) {
          throw new Error(
            `System "${this.name}" answered 403 for ${path}. That is an authorization result, not a token problem: ` +
              'the user may lack ADT authorization for this endpoint, or the system does not offer it at all ' +
              `(a Gateway hub, for example).${error.body ? ` SAP said: ${error.body}` : ''}`,
            { cause: error },
          );
        }
        // Everything else keeps its shape - above all a 401, which the session
        // recovery in request() has to recognise.
        throw error;
      }
      // A timeout during the prime is the query being slow, not a token
      // problem; wrapping it as one sent a user chasing the wrong cause.
      // A page instead of an answer is no token problem either.
      if (error instanceof AdtTimeoutError || error instanceof AdtHtmlPageError) throw error;
      throw new Error(
        `Could not obtain a CSRF token for system "${this.name}": ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }

  async #execute(path: string, options: ExecuteOptions): Promise<AdtResponse> {
    const credentials = await this.#getCredentials();
    const headers: Record<string, string> = {
      Authorization: `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`,
      ...(this.config.client ? { 'X-SAP-Client': this.config.client } : {}),
      ...options.extraHeaders,
    };

    if ((options.method === 'POST' || options.method === 'PUT') && this.#csrfToken) {
      headers['x-csrf-token'] = this.#csrfToken;
    }
    const cookie = this.#cookieHeader();
    if (cookie) headers.Cookie = cookie;

    const started = performance.now();
    try {
      const response = await this.#fetcher.raw<string, 'text'>(path, {
        baseURL: this.baseUrl,
        method: options.method,
        headers,
        query: this.#query(options.query),
        body: options.body,
        // ADT answers with XML and plain text; never let it be parsed as JSON.
        responseType: 'text',
        retry: 0,
        timeout: options.timeoutMs ?? this.config.timeoutMs,
        dispatcher: this.#agent,
      });
      this.#storeCookies(response.headers);
      this.#trace(options.method, path, started, response.status);
      const data = response._data ?? '';
      // No ADT answer is a web page. Passed on, a logon page would be read as source code, or as a list without entries.
      const contentType = response.headers.get('content-type') ?? '';
      const page = contentType === '' || contentType.includes('html') ? summarizeHtmlPage(data) : undefined;
      if (page) throw new AdtHtmlPageError(this.name, page);
      return { status: response.status, headers: response.headers, data };
    } catch (error) {
      if (error instanceof AdtHtmlPageError) throw error;
      const mapped = this.#mapError(error, path, options.timeoutMs ?? this.config.timeoutMs);
      this.#trace(options.method, path, started, mapped instanceof AdtHttpError ? mapped.status : 'failed');
      throw mapped;
    }
  }

  /**
   * One line per ADT call under MCP_ABAP_ADT_DEBUG, which is what makes the
   * retries and token primes visible - they are otherwise invisible to whoever
   * only sees a tool result. Deliberately no headers, no body and no query
   * string: those carry the Authorization header, session cookies and the SQL
   * a caller sent, none of which belongs in a log.
   */
  #trace(method: string, path: string, started: number, outcome: number | string): void {
    if (!debugEnabled()) return;
    logDebug(`${this.name} ${method} ${path} -> ${outcome} in ${Math.round(performance.now() - started)}ms`);
  }

  #query(extra: AdtRequestOptions['query']): Record<string, QueryValue> {
    const query: Record<string, QueryValue> = {};
    // sap-client must be a query parameter; ICF ignores the X-SAP-Client header
    // and would otherwise log on to the system default client.
    if (this.config.client) query['sap-client'] = this.config.client;
    if (this.config.language) query['sap-language'] = this.config.language;
    for (const [key, value] of Object.entries(extra ?? {})) {
      if (value !== undefined) query[key] = value;
    }
    return query;
  }

  #mapError(error: unknown, path: string, budgetMs: number): Error {
    const tlsFailure = describeTlsFailure(error, this.name);
    if (tlsFailure) return tlsFailure;
    if (isTimeout(error)) return new AdtTimeoutError(this.name, path, budgetMs);

    const response = (error as { response?: { status?: number; headers?: Headers; _data?: unknown } }).response;
    if (response?.status) {
      // Error responses carry cookies and CSRF tokens worth keeping.
      this.#storeCookies(response.headers);
      const raw = stringifyBody((error as { data?: unknown }).data ?? response._data);
      const htmlSummary = summarizeHtmlPage(raw);
      const body = htmlSummary
        ? response.status === 401
          ? `${htmlSummary} The session or credentials were not accepted.`
          : htmlSummary
        : raw;
      return new AdtHttpError(response.status, body, `${this.baseUrl}${path}`, response.headers);
    }
    return error instanceof Error ? error : new Error(String(error));
  }

  #storeCookies(headers: Headers | undefined): void {
    const setCookies = headers?.getSetCookie?.() ?? [];
    for (const raw of setCookies) {
      // Keep only name=value; attributes such as Path or HttpOnly must not be
      // echoed back on the Cookie request header.
      const pair = raw.split(';', 1)[0] ?? '';
      const separator = pair.indexOf('=');
      if (separator <= 0) continue;
      this.#cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
    }
  }

  #cookieHeader(): string {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  #getCredentials(): Promise<ResolvedCredentials> {
    if (!this.#credentials) {
      const pending = resolveCredentials(this.name, this.config, this.#providers);
      this.#credentials = pending;
      // A failed lookup must not be cached, otherwise fixing the keychain or
      // the environment would require restarting the server.
      pending.catch(() => {
        if (this.#credentials === pending) this.#credentials = undefined;
      });
    }
    return this.#credentials;
  }
}
