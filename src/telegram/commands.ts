import { Composer } from "grammy";
import type { AppContext } from "./context.js";
import { BotContext, GroupContext, PrivateContext } from "./context.js";
import type { BotDependencies } from "./dependencies.js";

export function commands(deps: BotDependencies): Composer<AppContext> {
  const composer = new Composer<AppContext>();
  composer.command("help", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.help() : undefined;
  });
  composer.command("register", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.register() : undefined;
  });
  composer.command("reconnect", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.reconnect() : undefined;
  });
  composer.command("disconnect", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.disconnect() : undefined;
  });
  composer.command("adddetails", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.addDetails() : undefined;
  });
  composer.command("addphoto", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.addPhoto() : undefined;
  });
  composer.command("status", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.status() : undefined;
  });
  composer.command("query", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.query(typeof ctx.match === "string" ? ctx.match : "") : undefined;
  });
  composer.command("settings", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof GroupContext ? view.settings() : undefined;
  });
  composer.command("start", (ctx) => {
    const view = BotContext.from(ctx, deps);
    return view instanceof PrivateContext ? view.start() : undefined;
  });
  return composer;
}
