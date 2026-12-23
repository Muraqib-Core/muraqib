/**
 * ArkType Validation Engine
 * Wrapper for ArkType schema validation with structured error reporting
 */
/**
 * NOTE: these are the PUBLIC schema wrappers (exported from src/index.ts).
 * Each wraps a schema supplied by the caller and reports structured issues.
 * They are intentionally separate from src/scan/guard/engines, which build
 * schemas from preset rules and implement the scan-layer ValidationEngine
 * contract. The two sets share no logic, so they are not merged.
 */

import type { Type } from "arktype";
import { nonEmpty } from "../../utils/defaults.js";

import type { ValidationIssue } from "./validation-issue.js";
import { dataOrThrow, unknownErrorIssue } from "./validation-issue.js";

export type { ValidationIssue };

export interface ArktypeValidationResult {
  success: boolean;
  data?: unknown;
  errors: ValidationIssue[];
  raw?: string;
}

/**
 * ArkType marks its error result with this key. Reading it avoids a runtime import of `arktype`,
 * an optional peer: the package must load for users who have not installed it.
 */
function isArkErrors(result: unknown): boolean {
  return typeof result === "object" && result !== null && (result as { " arkKind"?: unknown })[" arkKind"] === "errors";
}

/**
 * ArkType Validation Engine - Unified validation interface for ArkType schemas
 */
export class ArktypeEngine {
  private schema: Type<unknown>;
  private strict: boolean;

  constructor(schema: Type<unknown>, strict = false) {
    if (!schema) {
      throw new Error("Schema is required");
    }
    this.schema = schema;
    this.strict = strict;
  }

  /**
   * Validate data against the schema
   */
  validate(data: unknown): ArktypeValidationResult {
    try {
      const result = this.schema(data);

      // ArkType 3 returns an ArkErrors instance (no `message`); older builds and
      // custom schemas may return a bare string or an object with a message.
      if (
        typeof result === "string" ||
        isArkErrors(result) ||
        (result && typeof result === "object" && "message" in result)
      ) {
        return {
          success: false,
          errors: this.parseArktypeError(result),
        };
      }

      return {
        success: true,
        data: result,
        errors: [],
      };
    } catch (error) {
      return {
        success: false,
        errors: [unknownErrorIssue(error)],
        raw: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Validate data with strict mode (throws on error)
   */
  validateStrict(data: unknown): unknown {
    return dataOrThrow(this.validate(data));
  }

  /**
   * Partial validation - validate subset of fields
   */
  validatePartial(data: unknown): ArktypeValidationResult {
    try {
      if (typeof data === "object" && data !== null && !Array.isArray(data)) {
        return this.validate(data);
      }

      return this.validate(data);
    } catch (error) {
      return {
        success: false,
        errors: [unknownErrorIssue(error)],
        raw: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Get schema description or metadata
   */
  getSchemaInfo(): { type: string; description?: string | undefined } {
    const type = this.schema.constructor.name;
    return {
      type,
      description: (this.schema as { description?: string }).description,
    };
  }

  /**
   * Transform validated data
   */
  transform(fn: (data: unknown) => unknown): ArktypeEngine {
    const transformed = {
      ...this.schema,
      _transform: fn,
    } as unknown as Type<unknown>;
    return new ArktypeEngine(transformed, this.strict);
  }

  /**
   * Make schema optional
   */
  optional(): ArktypeEngine {
    const optional = {
      ...this.schema,
      _optional: true,
    } as unknown as Type<unknown>;
    return new ArktypeEngine(optional, this.strict);
  }

  /**
   * Make schema nullable
   */
  nullable(): ArktypeEngine {
    const nullable = {
      ...this.schema,
      _nullable: true,
    } as unknown as Type<unknown>;
    return new ArktypeEngine(nullable, this.strict);
  }

  /**
   * Parse ArkType validation errors
   */
  private parseArktypeError(error: unknown): ValidationIssue[] {
    const errorString = String(error);
    const lines = errorString.split("\n").filter(l => l.trim());

    return lines.map((line, index) => {
      const fieldMatch = line.match(/(?:at\s)?([a-zA-Z_$][a-zA-Z0-9_$]*)/);
      const field = nonEmpty(fieldMatch?.[1], `error_${index}`);
      const pathArray: (string | number)[] = [field];

      return {
        field,
        message: line.replace(/^at\s/, "").trim(),
        code: "ARKTYPE_ERROR",
        path: pathArray,
      };
    });
  }

  /**
   * Get raw ArkType schema
   */
  getSchema(): Type<unknown> {
    return this.schema;
  }
}

/**
 * Create an ArkType validation engine from a schema
 */
export function createArktypeEngine(schema: Type<unknown>, strict = false): ArktypeEngine {
  return new ArktypeEngine(schema, strict);
}

/**
 * Batch validate multiple data items
 */
export function batchValidateArktype(
  schema: Type<unknown>,
  items: unknown[]
): Array<{ item: unknown; valid: boolean; errors: ValidationIssue[] }> {
  const engine = new ArktypeEngine(schema);
  return items.map(item => {
    const result = engine.validate(item);
    return {
      item,
      valid: result.success,
      errors: result.errors,
    };
  });
}
