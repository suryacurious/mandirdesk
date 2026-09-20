import type { ReceiptFieldDefinition, ReceiptFieldValue, ReceiptSchema } from "./receipt.js";

export const AMOUNT_KEY = "amount";
export const PAYMENT_MODE_KEY = "paymentMode";

export function cloneSchema(fields: ReceiptFieldDefinition[], version = 1): ReceiptSchema {
  return { version, fields: fields.map((field) => ({ ...field, ...(field.choices ? { choices: [...field.choices] } : {}) })) };
}

export function activeFields(schema: ReceiptSchema): ReceiptFieldDefinition[] {
  return schema.fields.filter((field) => field.active).sort((a, b) => a.displayOrder - b.displayOrder);
}

export function missingRequiredFields(schema: ReceiptSchema, values: Record<string, ReceiptFieldValue>): ReceiptFieldDefinition[] {
  return activeFields(schema).filter((field) => field.required && (values[field.key] === undefined || values[field.key] === ""));
}

export function normalizeFieldValue(field: ReceiptFieldDefinition, raw: string): ReceiptFieldValue | undefined {
  const value = raw.trim();
  if (value === "" && !field.required) return "";
  if (value === "") return undefined;
  if (field.type === "money") {
    const amount = Number(value.replace(/,/g, ""));
    return Number.isFinite(amount) && amount > 0 ? amount : undefined;
  }
  if (field.type === "choice") return field.choices?.find((choice) => choice.toLowerCase() === value.toLowerCase());
  return value;
}

export function assertSchema(schema: ReceiptSchema): void {
  const keys = new Set(schema.fields.map((field) => field.key));
  if (keys.size !== schema.fields.length) throw new Error("Receipt field keys must be unique");
  for (const key of [AMOUNT_KEY, PAYMENT_MODE_KEY]) {
    const field = schema.fields.find((candidate) => candidate.key === key);
    if (!field?.active || !field.required) throw new Error(`${key} must remain active and required`);
  }
}
