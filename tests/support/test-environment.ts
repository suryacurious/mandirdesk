import { Socket } from "node:net";

const blocked = (target: unknown): Error => new Error(
  `Tests cannot access external services. Inject a mock integration instead of connecting to ${String(target)}.`,
);

globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
  throw blocked(input);
}) as typeof fetch;

Object.defineProperty(Socket.prototype, "connect", {
  configurable: true,
  value() {
    throw blocked("a network socket");
  },
});
