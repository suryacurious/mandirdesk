import nodeConfig from "config";
import { validateConfig, type AppConfig } from "./types/config.js";

export function readConfig(): AppConfig {
  return nodeConfig.util.toObject(nodeConfig.get("appConfig")) as AppConfig;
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
