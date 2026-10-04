import type { Context, MiddlewareFn, Transformer } from "grammy";
import { conversations, type ConversationData, type VersionedState } from "@grammyjs/conversations";
import type { AppContext } from "./context";
import type { AppDependencies } from "../dependencies";

export function persistentConversations(deps: AppDependencies, apiTransformer?: Transformer): MiddlewareFn<AppContext> {
  return conversations<Context, Context>({
    ...(apiTransformer ? { plugins: [async (ctx: Context, next) => {
      ctx.api.config.use(apiTransformer);
      await next();
    }] } : {}),
    storage: {
      type: "key",
      version: 1,
      getStorageKey: (ctx) => ctx.chat?.id !== undefined && ctx.from?.id !== undefined ? `${ctx.chat.id}:${ctx.from.id}` : undefined,
      adapter: {
        read: async (key): Promise<VersionedState<ConversationData> | undefined> =>
          await deps.conversations.read(key) as VersionedState<ConversationData> | undefined,
        write: (key, state) => deps.conversations.write(key, state),
        delete: (key) => deps.conversations.delete(key),
      },
    },
  });
}
