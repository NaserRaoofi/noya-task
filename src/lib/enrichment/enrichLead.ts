import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import type { AIEnrichment, RawLeadRow } from "@/types/domain";
import type { NormalizedFields } from "@/lib/normalization/normalizeLead";
import { createAnthropicClient, getAnthropicConfig, mapAnthropicError, EnrichmentError } from "./anthropicClient";
import { matchCannedPhrase } from "./cannedPhrases";
import { buildEnrichmentInput, buildEnrichmentPrompt } from "./enrichmentPrompt";
import { ENRICHMENT_JSON_SCHEMA, validateAIEnrichment } from "./enrichmentSchema";

/** Structured JSON output only needs to hold ~12 short fields — generous but bounded. */
const MAX_OUTPUT_TOKENS = 1024;

/**
 * Enriches a single lead's sales_notes.
 *
 * First checks the deterministic canned-phrase lookup (STEP 6B) — if
 * sales_notes is blank or matches a known recurring dispatcher phrase, a
 * deterministic AIEnrichment is returned and the Anthropic API is never
 * called. Only notes that need real semantic interpretation fall through
 * to the LLM (STEP 6A). Both paths are validated through the exact same
 * validateAIEnrichment() gate before returning, so nothing is trusted
 * just because it came from deterministic code.
 *
 * No normalization, duplicate detection, or scoring happens here or
 * anywhere in this module. Fails safely: every LLM failure mode (missing
 * key, API/network error, invalid structured output) surfaces as a typed
 * EnrichmentError rather than an unhandled exception or a silently wrong
 * result.
 */
export async function enrichLead(raw: RawLeadRow, normalized: NormalizedFields): Promise<AIEnrichment> {
  const canned = matchCannedPhrase(raw.salesNotes);
  if (canned) {
    return validateAIEnrichment(canned);
  }

  const config = getAnthropicConfig(); // throws EnrichmentError("MISSING_API_KEY", ...) if unset
  const client = createAnthropicClient(config.apiKey);

  const input = buildEnrichmentInput(raw, normalized);
  const { system, userMessage } = buildEnrichmentPrompt(input);

  let message;
  try {
    message = await client.messages.parse({
      model: config.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system,
      messages: [{ role: "user", content: userMessage }],
      output_config: {
        format: jsonSchemaOutputFormat(ENRICHMENT_JSON_SCHEMA),
      },
    });
  } catch (error) {
    throw mapAnthropicError(error);
  }

  if (message.stop_reason === "refusal") {
    throw new EnrichmentError(
      "INVALID_RESPONSE",
      "The model declined to produce a structured response for this lead.",
    );
  }

  if (message.parsed_output === null || message.parsed_output === undefined) {
    throw new EnrichmentError(
      "INVALID_RESPONSE",
      `The model did not return a structured response (stop_reason: ${message.stop_reason ?? "unknown"}).`,
    );
  }

  return validateAIEnrichment(message.parsed_output);
}
