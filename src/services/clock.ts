export abstract class Clock {
  constructor(readonly timezone: string) {}

  abstract now(): Date;

  todayRange(): { from: Date; to: Date } {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: this.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(this.now());
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? "";
    const from = new Date(`${value("year")}-${value("month")}-${value("day")}T00:00:00+05:30`);
    return { from, to: new Date(from.getTime() + 86_400_000) };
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
