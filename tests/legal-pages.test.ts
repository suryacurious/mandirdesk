import assert from "node:assert/strict";
import test from "node:test";
import { privacyPolicyPage, termsPage } from "../src/server/legal-pages.js";

test("privacy policy describes Google data use and credential storage", () => {
  assert.match(privacyPolicyPage, /Google API Services User Data Policy/);
  assert.match(privacyPolicyPage, /Limited Use/);
  assert.match(privacyPolicyPage, /authenticated AES-256-GCM ciphertext/);
  assert.match(privacyPolicyPage, /protected environment settings/);
  assert.match(privacyPolicyPage, /Google Sheet ledger information and the user’s question/);
  assert.match(privacyPolicyPage, /\/query/);
  assert.match(privacyPolicyPage, /\/terms/);
});

test("terms cover permitted use, verification, and service availability", () => {
  assert.match(termsPage, /Permitted use/);
  assert.match(termsPage, /independently verifying financial and administrative records/);
  assert.match(termsPage, /as is/);
  assert.match(termsPage, /\/privacy-policy/);
});
