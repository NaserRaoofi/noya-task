import type { AIEnrichment } from "@/types/domain";
import { EnrichmentError } from "./anthropicClient";

/**
 * The output contract for AI enrichment, defined once and used two ways:
 *  1. ENRICHMENT_JSON_SCHEMA is sent to Anthropic's structured-outputs
 *     feature (output_config.format), constraining what the model can
 *     generate in the first place.
 *  2. validateAIEnrichment() independently re-checks the parsed result
 *     against the same shape before the application ever trusts it — the
 *     API's own schema enforcement is not treated as sufficient on its
 *     own; nothing is accepted without passing this local check too.
 *
 * Both are hand-written rather than derived from a validation library
 * (e.g. zod): the shape is small, fixed, and fully under this file's
 * control, so a ~100-line hand-rolled validator is simpler to audit than
 * introducing a new dependency for it.
 */

const LANGUAGES = ["en", "he", "other"] as const;
const PRICE_SENSITIVITIES = ["flexible", "normal", "tight", "unknown"] as const;
const DEAL_TYPES = ["retail", "fleet_b2b"] as const;

export const ENRICHMENT_JSON_SCHEMA = {
  type: "object",
  properties: {
    language: { type: "string", enum: LANGUAGES },
    noteTranslation: { type: ["string", "null"] },
    intentCategory: { type: "string" },
    urgency: {
      type: "object",
      properties: {
        flag: { type: "boolean" },
        reason: { type: ["string", "null"] },
      },
      required: ["flag", "reason"],
      additionalProperties: false,
    },
    priceSensitivity: { type: "string", enum: PRICE_SENSITIVITIES },
    decisionMakerNote: { type: ["string", "null"] },
    dealType: { type: "string", enum: DEAL_TYPES },
    competitorMention: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          properties: {
            name: { type: ["string", "null"] },
            price: { type: ["number", "null"] },
          },
          required: ["name", "price"],
          additionalProperties: false,
        },
      ],
    },
    processFailureFlag: { type: "boolean" },
    loyaltySignal: { type: "boolean" },
    statusContradiction: {
      type: "object",
      properties: {
        flag: { type: "boolean" },
        explanation: { type: ["string", "null"] },
      },
      required: ["flag", "explanation"],
      additionalProperties: false,
    },
    rationale: { type: "string" },
  },
  required: [
    "language",
    "noteTranslation",
    "intentCategory",
    "urgency",
    "priceSensitivity",
    "decisionMakerNote",
    "dealType",
    "competitorMention",
    "processFailureFlag",
    "loyaltySignal",
    "statusContradiction",
    "rationale",
  ],
  additionalProperties: false,
} as const;

// ---------------------------------------------------------------------------
// Runtime validation
// ---------------------------------------------------------------------------

function invalid(field: string, detail: string): never {
  throw new EnrichmentError(
    "INVALID_RESPONSE",
    `AI response failed validation at "${field}": ${detail}`,
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
}

/**
 * Validates an unknown value against the AIEnrichment contract, field by
 * field, with a specific error naming which field failed. Throws
 * EnrichmentError("INVALID_RESPONSE", ...) rather than returning a
 * boolean, so a caller can't accidentally forget to check the result.
 */
export function validateAIEnrichment(value: unknown): AIEnrichment {
  if (!isPlainObject(value)) {
    invalid("root", `expected an object, got ${value === null ? "null" : typeof value}`);
  }

  if (!isOneOf(value.language, LANGUAGES)) {
    invalid("language", `expected one of ${LANGUAGES.join("/")}`);
  }
  if (!isStringOrNull(value.noteTranslation)) {
    invalid("noteTranslation", "expected a string or null");
  }
  if (!isString(value.intentCategory) || value.intentCategory.trim() === "") {
    invalid("intentCategory", "expected a non-empty string");
  }

  const urgency = value.urgency;
  if (!isPlainObject(urgency) || !isBoolean(urgency.flag) || !isStringOrNull(urgency.reason)) {
    invalid("urgency", "expected { flag: boolean, reason: string | null }");
  }

  if (!isOneOf(value.priceSensitivity, PRICE_SENSITIVITIES)) {
    invalid("priceSensitivity", `expected one of ${PRICE_SENSITIVITIES.join("/")}`);
  }
  if (!isStringOrNull(value.decisionMakerNote)) {
    invalid("decisionMakerNote", "expected a string or null");
  }
  if (!isOneOf(value.dealType, DEAL_TYPES)) {
    invalid("dealType", `expected one of ${DEAL_TYPES.join("/")}`);
  }

  const competitorMention = value.competitorMention;
  if (competitorMention !== null) {
    if (
      !isPlainObject(competitorMention) ||
      !isStringOrNull(competitorMention.name) ||
      !isNumberOrNull(competitorMention.price)
    ) {
      invalid("competitorMention", "expected null or { name: string | null, price: number | null }");
    }
  }

  if (!isBoolean(value.processFailureFlag)) {
    invalid("processFailureFlag", "expected a boolean");
  }
  if (!isBoolean(value.loyaltySignal)) {
    invalid("loyaltySignal", "expected a boolean");
  }

  const statusContradiction = value.statusContradiction;
  if (
    !isPlainObject(statusContradiction) ||
    !isBoolean(statusContradiction.flag) ||
    !isStringOrNull(statusContradiction.explanation)
  ) {
    invalid("statusContradiction", "expected { flag: boolean, explanation: string | null }");
  }

  if (!isString(value.rationale) || value.rationale.trim() === "") {
    invalid("rationale", "expected a non-empty string");
  }

  // Every field has been checked above against exactly the AIEnrichment shape.
  return value as unknown as AIEnrichment;
}
