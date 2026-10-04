import { randomBytes } from "node:crypto";
import type { ReceiptFieldDefinition, Temple } from "../../types/receipt";
import { assertSchema } from "../../types/receipt-fields";
import type { Ledger } from "../../types/integrations";
import type { TempleRepository } from "../../types/storage";
import { GroupFieldResolver } from "./group-fields";

/** Safe validation feedback that may be shown to a Telegram user. */
export class FieldInputError extends Error {
  constructor(message: string) { super(message); this.name = "FieldInputError"; }
}

export class FieldSettings {
  constructor(
    private readonly temples: TempleRepository,
    private readonly ledger: Ledger,
    private readonly groupFields = new GroupFieldResolver([]),
  ) {}

  async addField(temple: Temple, input: { label: string; type: "text" | "date" | "number" | "choice"; required: boolean; ocrHint: string; choices?: string[] }): Promise<Temple> {
    const label = input.label.trim().replace(/\s+/g, " ");
    this.assertUniqueLabel(temple, label);
    const choices = input.type === "choice" ? this.normalizedChoices(input.choices ?? []) : undefined;
    const keyBase = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "field";
    let key = `custom_${keyBase}_${randomBytes(3).toString("hex")}`;
    while (temple.schema.fields.some((field) => field.key === key)) key = `custom_${keyBase}_${randomBytes(3).toString("hex")}`;
    const displayOrder = Math.max(-1, ...this.groupFields.all(temple).map((field) => field.displayOrder)) + 1;
    temple.schema.fields.push({ key, label, type: input.type, required: input.required, active: true, ocrHint: input.ocrHint.trim(), displayOrder, ...(choices ? { choices } : {}) });
    return this.save(temple);
  }

  async rename(temple: Temple, key: string, label: string): Promise<Temple> { const normalized = label.trim().replace(/\s+/g, " "); this.assertUniqueLabel(temple, normalized, key); this.field(temple, key).label = normalized; return this.save(temple); }
  async changeHint(temple: Temple, key: string, ocrHint: string): Promise<Temple> { this.field(temple, key).ocrHint = ocrHint; return this.save(temple); }
  async changeChoices(temple: Temple, key: string, choices: string[]): Promise<Temple> { const field = this.field(temple, key); if (field.type !== "choice") throw new FieldInputError("Only choice fields have options"); field.choices = this.normalizedChoices(choices); return this.save(temple); }
  async changeType(temple: Temple, key: string, type: "text" | "date" | "number" | "choice", choices?: string[]): Promise<Temple> {
    const field = this.field(temple, key);
    field.type = type;
    if (type === "choice") field.choices = this.normalizedChoices(choices ?? field.choices ?? []);
    else delete field.choices;
    return this.save(temple);
  }
  async toggleRequired(temple: Temple, key: string): Promise<Temple> {
    const field = this.field(temple, key);
    field.required = !field.required;
    return this.savePromptConfiguration(temple);
  }
  async toggleActive(temple: Temple, key: string): Promise<Temple> { const field = this.field(temple, key); if (key === "amount" || key === "paymentMode") throw new FieldInputError("System fields must remain active"); field.active = !field.active; return this.save(temple); }
  async move(temple: Temple, key: string, direction: -1 | 1): Promise<Temple> {
    const ordered = this.groupFields.all(temple);
    const index = ordered.findIndex((field) => field.key === key);
    const other = ordered[index + direction];
    const orderedField = ordered[index];
    if (!orderedField || !other) return temple;
    const field = this.field(temple, orderedField.key);
    const otherField = this.field(temple, other.key);
    [field.displayOrder, otherField.displayOrder] = [otherField.displayOrder, field.displayOrder];
    return this.save(temple);
  }

  async deleteCustomField(temple: Temple, key: string): Promise<Temple> {
    if (this.groupFields.isProjectField(key)) throw new FieldInputError("Project fields cannot be deleted; deactivate them instead");
    this.field(temple, key);
    temple.schema.fields = temple.schema.fields.filter((candidate) => candidate.key !== key);
    this.resequence(temple);
    return this.save(temple);
  }

  async addMissingConfiguredFields(temple: Temple, configuredFields: ReceiptFieldDefinition[]): Promise<Temple> {
    const additions = configuredFields
      .filter((configured) => !temple.schema.fields.some((field) => field.key === configured.key))
      .sort((a, b) => a.displayOrder - b.displayOrder);
    if (additions.length === 0) {
      await this.ledger.synchronizeSchema(temple);
      return temple;
    }
    for (const configured of additions) {
      for (const field of temple.schema.fields) if (field.displayOrder >= configured.displayOrder) field.displayOrder += 1;
      temple.schema.fields.push({
        ...configured,
        displayOrder: configured.displayOrder,
        ...(configured.choices ? { choices: [...configured.choices] } : {}),
      });
    }
    return this.save(temple);
  }

  private field(temple: Temple, key: string) { const field = temple.schema.fields.find((candidate) => candidate.key === key); if (!field) throw new FieldInputError("Field not found"); return field; }
  private assertUniqueLabel(temple: Temple, label: string, exceptKey?: string): void {
    if (!label) throw new FieldInputError("Field name is required");
    const identity = label.toLocaleLowerCase();
    if (this.groupFields.all(temple).some((field) => field.key !== exceptKey && field.label.trim().toLocaleLowerCase() === identity)) throw new FieldInputError("A field with that name already exists");
  }
  private normalizedChoices(values: string[]): string[] {
    const choices = values.map((value) => value.trim()).filter(Boolean);
    if (choices.length === 0) throw new FieldInputError("Choice fields require at least one option");
    const unique = new Set(choices.map((choice) => choice.toLocaleLowerCase()));
    if (unique.size !== choices.length) throw new FieldInputError("Choice options must be unique");
    return choices;
  }
  private resequence(temple: Temple): void { this.groupFields.all(temple).forEach((field, index) => { this.field(temple, field.key).displayOrder = index; }); }
  private async savePromptConfiguration(temple: Temple): Promise<Temple> {
    const logical = this.groupFields.schema(temple);
    assertSchema(logical);
    temple.schema = logical;
    temple.schema.version += 1;
    await this.temples.update(temple);
    return temple;
  }
  private async save(temple: Temple): Promise<Temple> {
    const logical = this.groupFields.schema(temple);
    assertSchema(logical);
    temple.schema = logical;
    temple.schema.version += 1;
    await this.ledger.synchronizeSchema(temple);
    await this.temples.update(temple);
    return temple;
  }
}
