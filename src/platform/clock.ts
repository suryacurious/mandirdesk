import { Clock } from "../types/integrations";

export class SystemClock extends Clock {
  override now(): Date {
    return new Date();
  }
}
