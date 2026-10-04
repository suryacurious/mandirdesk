import { InlineKeyboard, type Context } from "grammy";
import type { ReceiptFieldDefinition, ReceiptFieldValue } from "../../types/receipt";
import { buttonData } from "./button-data";
import type { ConversationHandle } from "./guided-input";

interface CalendarMonth { year: number; month: number }

function zonedToday(timezone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day") };
}

function shiftMonth({ year, month }: CalendarMonth, difference: number): CalendarMonth {
  const shifted = new Date(Date.UTC(year, month - 1 + difference, 1));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
}

export function datePickerKeyboard(year: number, month: number, optional: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const previous = shiftMonth({ year, month }, -1);
  const next = shiftMonth({ year, month }, 1);
  const label = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
  keyboard
    .text("‹", buttonData.dateNavigate(previous.year, previous.month))
    .text(label, buttonData.dateNoop)
    .text("›", buttonData.dateNavigate(next.year, next.month)).row();
  for (const day of ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]) keyboard.text(day, buttonData.dateNoop);
  keyboard.row();
  const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let slot = 0; slot < firstWeekday + days; slot += 1) {
    if (slot < firstWeekday) keyboard.text(" ", buttonData.dateNoop);
    else {
      const day = slot - firstWeekday + 1;
      const ymd = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      keyboard.text(String(day), buttonData.datePick(ymd));
    }
    if (slot % 7 === 6) keyboard.row();
  }
  if ((firstWeekday + days) % 7 !== 0) keyboard.row();
  keyboard.text("Today", buttonData.dateToday);
  if (optional) keyboard.text("Skip", buttonData.dateSkip);
  return keyboard;
}

export async function askDate(
  conversation: ConversationHandle,
  ctx: Context,
  field: ReceiptFieldDefinition,
  timezone: string,
): Promise<ReceiptFieldValue> {
  const today = await conversation.external(() => zonedToday(timezone));
  let shown: CalendarMonth = { year: today.year, month: today.month };
  const messageId = ctx.msg?.message_id;
  const prompt = await ctx.reply(`Choose ${field.label}:`, {
    reply_markup: datePickerKeyboard(shown.year, shown.month, !field.required),
    ...(messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {}),
  });
  while (true) {
    const answer = await conversation.waitUntil((candidate) => {
      const data = candidate.callbackQuery?.data;
      return candidate.from?.id === ctx.from?.id
        && candidate.callbackQuery?.message?.message_id === prompt.message_id
        && typeof data === "string" && data.startsWith("date_");
    }, { otherwise: () => conversation.skip({ next: true }) });
    const data = answer.callbackQuery?.data ?? "";
    await answer.answerCallbackQuery();
    if (data === buttonData.dateNoop) continue;
    if (data === buttonData.dateSkip && !field.required) {
      await answer.api.editMessageText(ctx.chat?.id ?? 0, prompt.message_id, `${field.label}: skipped`);
      return "";
    }
    if (data === buttonData.dateToday) {
      const value = `${String(today.day).padStart(2, "0")}/${String(today.month).padStart(2, "0")}/${today.year}`;
      await answer.api.editMessageText(ctx.chat?.id ?? 0, prompt.message_id, `${field.label}: ${value}`);
      return value;
    }
    if (data.startsWith("date_nav:")) {
      const match = /^date_nav:(\d{4})-(\d{2})$/.exec(data);
      if (!match?.[1] || !match[2]) continue;
      shown = { year: Number(match[1]), month: Number(match[2]) };
      await answer.api.editMessageReplyMarkup(ctx.chat?.id ?? 0, prompt.message_id, {
        reply_markup: datePickerKeyboard(shown.year, shown.month, !field.required),
      });
      continue;
    }
    const selected = /^date_pick:(\d{4})-(\d{2})-(\d{2})$/.exec(data);
    if (!selected?.[1] || !selected[2] || !selected[3]) continue;
    const value = `${selected[3]}/${selected[2]}/${selected[1]}`;
    await answer.api.editMessageText(ctx.chat?.id ?? 0, prompt.message_id, `${field.label}: ${value}`);
    return value;
  }
}
