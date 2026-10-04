import nodeConfig from "config";
import { validateConfig, type AppConfig } from "./types/config";

export function readConfig(): AppConfig {
  return nodeConfig.util.toObject(nodeConfig.get("appConfig")) as AppConfig;
}

export function loadConfig(): AppConfig {
  return validateConfig(readConfig());
}
