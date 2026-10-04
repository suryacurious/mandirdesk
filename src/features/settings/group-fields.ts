import type { ReceiptFieldDefinition, ReceiptSchema, Temple } from "../../types/receipt";
import { cloneSchema } from "../../types/receipt-fields";

/**
 * The single source of truth for the fields configured for a group.
 *
 * Project fields seed a new group. From then on the group's schema owns the
 * prompt order, required/active state, choices, labels, and OCR instructions.
 * Spreadsheet column ownership deliberately lives in Google Sheet developer
 * metadata, never in this logical group configuration.
 */
export class GroupFieldResolver {
  private readonly projectKeys: ReadonlySet<string>;

  constructor(projectFields: readonly ReceiptFieldDefinition[]) {
    this.projectKeys = new Set(projectFields.map((field) => field.key));
  }

  all(temple: Temple): ReceiptFieldDefinition[] {
    return temple.schema.fields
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
