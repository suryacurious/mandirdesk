import type { Bot } from "grammy";
import type { AppContext } from "../context";
import type { AppDependencies } from "../../dependencies";
import { registerBotMembership } from "../events/bot-membership";
import { registerMemberRoleChange } from "../events/member-role-change";
import { registerSupergroupUpgrade } from "../events/supergroup-upgrade";

export function registerSystemEvents(bot: Bot<AppContext>, deps: AppDependencies): void {
  registerSupergroupUpgrade(bot, deps);
  registerBotMembership(bot, deps);
}

export function registerMemberEvents(bot: Bot<AppContext>, deps: AppDependencies): void {
  registerMemberRoleChange(bot, deps);
}
