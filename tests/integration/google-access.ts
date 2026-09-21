import { GoogleAccessChecker } from "../../src/integrations/google-access-checker.js";
import { readConfig } from "../../src/load-config.js";

await new GoogleAccessChecker(readConfig().google).verify();
console.log("Full Google access check passed: OAuth refresh, folder access, create, and delete");

