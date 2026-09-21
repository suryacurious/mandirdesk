export abstract class Clock {
  constructor(readonly timezone: string) {}

  abstract now(): Date;

  dateKey(date: Date = this.now()): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: this.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? "";
    return `${value("year")}-${value("month")}-${value("day")}`;
  }

  dayRange(dateKey: string): { from: Date; to: Date } {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error("Invalid date");
    const probe = new Date(`${dateKey}T12:00:00.000Z`);
    if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== dateKey) throw new Error("Invalid date");
    const zoneName = new Intl.DateTimeFormat("en-US", {
      timeZone: this.timezone,
      timeZoneName: "longOffset",
    }).formatToParts(probe).find((part) => part.type === "timeZoneName")?.value ?? "GMT+00:00";
    const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(zoneName);
    if (!match) throw new Error(`Unsupported timezone offset: ${zoneName}`);
    const direction = match[1] === "+" ? 1 : -1;
    const offsetMinutes = direction * (Number(match[2]) * 60 + Number(match[3]));
    const [year, month, day] = dateKey.split("-").map(Number);
    const from = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1) - offsetMinutes * 60_000);
    return { from, to: new Date(from.getTime() + 86_400_000) };
  }

  todayRange(): { from: Date; to: Date } { return this.dayRange(this.dateKey()); }

  recentDateKeys(count: number): string[] {
    const { from } = this.todayRange();
    return Array.from({ length: count }, (_, index) =>
      this.dateKey(new Date(from.getTime() - (count - index - 1) * 86_400_000)),
    );
  }
}

export class SystemClock extends Clock {
  override now(): Date {
    return new Date();
  }
}

export class FixedClock extends Clock {
  constructor(timezone: string, private current: Date) {
    super(timezone);
  }

  override now(): Date {
    return new Date(this.current);
  }

  set(date: Date): void {
    this.current = new Date(date);
  }
}
