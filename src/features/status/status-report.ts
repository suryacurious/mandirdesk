import type { DashboardTotals, StatusReport as StatusReportData } from "../../types/receipt";
import type { ReceiptRepository } from "../../types/storage";
import type { Clock } from "../../types/integrations";

export class StatusReport {
  constructor(private readonly receipts: ReceiptRepository, private readonly clock: Clock) {}

  async day(templeId: string, date: string): Promise<DashboardTotals> {
    const { from, to } = this.clock.dayRange(date);
    return this.receipts.totals(templeId, from, to);
  }

  today(templeId: string): Promise<DashboardTotals> { return this.day(templeId, this.clock.dateKey()); }

  async build(templeId: string, selectedDate?: string): Promise<StatusReportData> {
    const dates = this.clock.recentDateKeys(7);
    const days = await Promise.all(dates.map(async (date) => ({ date, totals: await this.day(templeId, date) })));
    const selected = days.find((day) => day.date === selectedDate)
      ?? { date: selectedDate ?? this.clock.dateKey(), totals: await this.day(templeId, selectedDate ?? this.clock.dateKey()) };
    const periodTotal = days.reduce<DashboardTotals>((total, day) => ({
      totalCash: total.totalCash + day.totals.totalCash,
      totalUpi: total.totalUpi + day.totals.totalUpi,
      incomeTotal: total.incomeTotal + day.totals.incomeTotal,
      expenseTotal: total.expenseTotal + day.totals.expenseTotal,
      grandTotal: total.grandTotal + day.totals.grandTotal,
    }), { totalCash: 0, totalUpi: 0, incomeTotal: 0, expenseTotal: 0, grandTotal: 0 });
    const allTimeTotal = await this.receipts.totals(templeId, new Date(0), new Date("9999-12-31T23:59:59.999Z"));
    return { selected, days, periodTotal, allTimeTotal };
  }
}
