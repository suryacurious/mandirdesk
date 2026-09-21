import nodeConfig from "config";
import { validateConfig, type AppConfig } from "./types/config.js";

export function readConfig(): AppConfig {
  const config = nodeConfig.util.toObject(nodeConfig.get("appConfig")) as AppConfig;
  const configured = config.telegram.requireBotAdmin as boolean | string;
  if (typeof configured === "string") {
    if (configured !== "true" && configured !== "false") {
      throw new Error("TELEGRAM_REQUIRE_BOT_ADMIN must be true or false");
    }
    config.telegram.requireBotAdmin = configured === "true";
  }
  return config;
}

export function loadConfig(): AppConfig {
  return validateConfig(readConfig());
}

export function loadMongoConfig(): AppConfig["mongo"] {
  const mongo = readConfig().mongo;
  if (mongo.uri.trim() === "") throw new Error("Missing configuration: MONGODB_URI");
  if (mongo.databaseName.trim() === "") throw new Error("Missing configuration: MONGODB_DATABASE");
  return mongo;
}
