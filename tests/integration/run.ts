console.log("Running live ledger query verification");
await import("./ledger-query.js");

console.log("Running encrypted Mongo token vault verification");
await import("./token-vault.js");

console.log("Running local Google access verification");
await import("./google-access.js");

console.log("Running protected Production verification");
await import("./production-health.js");

export {};
