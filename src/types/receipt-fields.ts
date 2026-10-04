import type { ReceiptFieldDefinition, ReceiptFieldValue, ReceiptSchema } from "./receipt";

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

export function normalizeFieldValue(field: ReceiptFieldDefinition, raw: string, fromOcr = false): ReceiptFieldValue | undefined {
  const value = raw.trim();
  if (value === "" && !field.required) return "";
  if (value === "") return undefined;
  if (field.type === "number") {
    const withoutSeparators = value.replace(/,/g, "");
    const leadingSign = fromOcr
      ? withoutSeparators.match(/^[^\d]*([+-])/)?.[1] ?? ""
      : "";
    const normalized = fromOcr
      ? leadingSign + withoutSeparators.replace(/[^\d.]/g, "")
      : withoutSeparators;
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return undefined;
    const amount = Number(normalized);
    return Number.isFinite(amount) ? amount : undefined;
  }
  if (field.type === "date") {
    const parts = value.match(/\d+/g);
    if (!parts || parts.length !== 3) return undefined;
    const [rawDay, rawMonth, rawYear] = parts;
    const day = Number(rawDay);
    const month = Number(rawMonth);
    const year = Number(rawYear) + (rawYear?.length === 2 ? 2000 : 0);
    if (day < 1 || day > 31 || month < 1 || month > 12 || year < 2000 || year > 2100) return undefined;
    return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
  }
  if (field.type === "choice") return field.choices?.find((choice) => choice.toLowerCase() === value.toLowerCase());
  return value;
}

export function assertSchema(schema: ReceiptSchema): void {
  const keys = new Set(schema.fields.map((field) => field.key));
  if (keys.size !== schema.fields.length) throw new Error("Receipt field keys must be unique");
  const labels = schema.fields.map((field) => field.label.trim().toLocaleLowerCase());
  if (new Set(labels).size !== labels.length) throw new Error("Receipt field labels must be unique");
  for (const key of [AMOUNT_KEY, PAYMENT_MODE_KEY]) {
    const field = schema.fields.find((candidate) => candidate.key === key);
    if (!field?.active) throw new Error(`${key} must remain active`);
  }
}
