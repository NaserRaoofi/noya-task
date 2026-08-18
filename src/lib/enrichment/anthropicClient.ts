import "server-only";
import Anthropic, {
  APIError,
  APIConnectionError,
  APIConnectionTimeoutError,
} from "@anthropic-ai/sdk";

/**
 * Server-only Anthropic client + config resolution + typed error mapping.
 *
 * `import "server-only"` makes any file that (transitively) imports this
 * module fail to build if it's ever pulled into a client-side bundle —
 * this is the mechanism that actually guarantees the API key can't leak
 * to the browser, not just a naming convention.
 */

const DEFAULT_MODEL = "claude-sonnet-5";

export type EnrichmentErrorCode =
  | "MISSING_API_KEY"
  | "API_ERROR"
  | "NETWORK_ERROR"
  | "TIMEOUT"
  | "INVALID_RESPONSE";

/** Typed, application-level error the (future) orchestration layer can branch on — never carries the API key or raw request/response headers. */
export class EnrichmentError extends Error {
  readonly code: EnrichmentErrorCode;

  constructor(code: EnrichmentErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "EnrichmentError";
    this.code = code;
  }
}

export interface AnthropicConfig {
  apiKey: string;
  model: string;
}

/**
 * Resolves the API key and model from the environment. Reads
 * process.env lazily (on call, not on module import) so importing this
 * module — e.g. from a test — never requires an API key to be set.
 */
export function getAnthropicConfig(): AnthropicConfig {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new EnrichmentError(
      "MISSING_API_KEY",
      "ANTHROPIC_API_KEY is not set. AI enrichment cannot run without it.",
    );
  }

  return {
    apiKey,
    model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
  };
}

export function createAnthropicClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey });
}

/**
 * Maps any failure from an Anthropic SDK call into a typed EnrichmentError.
 *
 * Only ever uses `error.message`/`error.status` from the SDK's own
 * structured error classes (populated from the API's JSON error body, not
 * from request state) — never `error.headers` or anything else that could
 * carry request configuration. Truly unrecognized errors get a fixed,
 * generic message rather than having their raw content relayed, since an
 * unknown error's contents can't be assumed safe to expose.
 */
export function mapAnthropicError(error: unknown): EnrichmentError {
  if (error instanceof EnrichmentError) {
    return error;
  }

  if (error instanceof APIConnectionTimeoutError) {
    return new EnrichmentError("TIMEOUT", "The request to the AI provider timed out.", {
      cause: error,
    });
  }

  if (error instanceof APIConnectionError) {
    return new EnrichmentError("NETWORK_ERROR", "Could not reach the AI provider.", {
      cause: error,
    });
  }

  if (error instanceof APIError) {
    return new EnrichmentError("API_ERROR", `AI provider returned an error: ${error.message}`, {
      cause: error,
    });
  }

  return new EnrichmentError(
    "API_ERROR",
    "An unexpected error occurred while calling the AI provider.",
    { cause: error },
  );
}
