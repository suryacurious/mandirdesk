import type { ReceiptFieldDefinition, ReceiptSchema, Temple } from "../types/receipt.js";
import { cloneSchema } from "../types/receipt-fields.js";

/**
 * The single source of truth for the fields configured for a group.
 *
 * Project fields seed a new group. From then on the group's schema owns the
 * prompt order, required/active state, choices, labels, and OCR instructions.
 * Deleted custom fields remain as tombstones so their Sheet columns are never
 * reused or removed, but they are excluded from every user-facing workflow.
 */
export class GroupFieldResolver {
  private readonly projectKeys: ReadonlySet<string>;

  constructor(projectFields: readonly ReceiptFieldDefinition[]) {
    this.projectKeys = new Set(projectFields.map((field) => field.key));
  }

  all(temple: Temple): ReceiptFieldDefinition[] {
    return temple.schema.fields
      .filter((field) => !field.deleted)
      .map((field) => ({ ...field, ...(field.choices ? { choices: [...field.choices] } : {}) }))
      .sort((left, right) => left.displayOrder - right.displayOrder);
  }

  active(temple: Temple): ReceiptFieldDefinition[] {
    return this.all(temple).filter((field) => field.active);
  }

  schema(temple: Temple): ReceiptSchema {
    return cloneSchema(this.all(temple), temple.schema.version);
  }

  withResolvedSchema(temple: Temple): Temple {
    return { ...temple, schema: this.schema(temple) };
  }

  isProjectField(key: string): boolean {
    return this.projectKeys.has(key);
  }

  isCustomField(key: string): boolean {
    return !this.isProjectField(key);
  }
}
