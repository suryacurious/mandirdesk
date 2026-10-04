console.log("Running live ledger query verification");
await import("./ledger-query");

console.log("Running encrypted Mongo token vault verification");
await import("./token-vault");

console.log("Running local Google access verification");
await import("./google-access");

console.log("Running protected Production verification");
await import("./production-health");

export {};
