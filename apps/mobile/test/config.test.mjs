import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function config(env) {
  return spawnSync(
    process.execPath,
    ["-e", 'console.log(JSON.stringify(require("./app.config.js")))'],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env,
      encoding: "utf8",
    },
  );
}
test("beta rejects missing or mixed credentials and uses a separate app sandbox", () => {
  const staging = {
    EAS_BUILD_PROFILE: "beta",
    EXPO_PUBLIC_ENV: "staging",
    EXPO_PUBLIC_LOCAL: "no",
    EXPO_PUBLIC_POLICY: "https://policy.invalid",
    EXPO_PUBLIC_FIREBASE_PROJECT: "fixture-staging",
    EXPO_PUBLIC_API: "https://staging.invalid",
    EXPO_PUBLIC_FIREBASE_KEY: "fixture",
    EXPO_PUBLIC_FIREBASE_APP: "fixture",
    EXPO_PUBLIC_PROJECT_ID: "fixture",
    EXPO_PUBLIC_SUPPORT: "support@example.invalid",
  };
  const keys = {
    EXPO_PUBLIC_RC_SANDBOX: "yes",
    EXPO_PUBLIC_RC_IOS: "appl_example",
    EXPO_PUBLIC_RC_ANDROID: "goog_example",
  };
  assert.notEqual(config(keys).status, 0);
  assert.equal(config({ ...staging, ...keys }).status, 0);
  for (const override of [
    { ...keys, EXPO_PUBLIC_RC_IOS: "test_example" },
    { EXPO_PUBLIC_LOCAL: "yes" },
    { EXPO_PUBLIC_POLICY: "http://policy.invalid" },
    { EAS_BUILD_PROFILE: "unknown" },
    { EXPO_PUBLIC_FIREBASE_PROJECT: "production" },
    { EAS_BUILD_PLATFORM: "android" },
    { EXPO_PUBLIC_API: "http://localhost" },
  ])
    assert.notEqual(config({ ...staging, ...override }).status, 0);
  assert.equal(
    JSON.parse(config({}).stdout).ios.bundleIdentifier,
    "studio.clayday.app.preview",
  );
  const app = JSON.parse(config(staging).stdout);
  assert.equal(app.ios.bundleIdentifier, "studio.clayday.app.staging");
  assert.equal(app.android.package, app.ios.bundleIdentifier);
  assert.equal(app.android.allowBackup, false);
  assert.notEqual(
    JSON.parse(config({ EXPO_PUBLIC_LOCAL: "yes" }).stdout).android.package,
    app.android.package,
  );
});

test("production requires explicit matching project and API", () => {
  const prod = {
    EAS_BUILD_PROFILE: "production",
    EXPO_PUBLIC_ENV: "production",
    EXPO_PUBLIC_LOCAL: "no",
    EXPO_PUBLIC_API: "https://api.invalid",
    EXPO_PUBLIC_FIREBASE_PROJECT: "fixture-prod",
    EXPO_PUBLIC_PROJECT_ID: "fixture",
    EXPO_PUBLIC_SUPPORT: "contact@example.invalid",
    EXPO_PUBLIC_FIREBASE_KEY: "fixture",
    EXPO_PUBLIC_FIREBASE_APP: "fixture",
    EXPO_PUBLIC_POLICY: "https://policy.invalid",
  };
  assert.notEqual(config(prod).status, 0);
  const approved = {
    ...prod,
    APPROVED_PRODUCTION_API: prod.EXPO_PUBLIC_API,
    APPROVED_PRODUCTION_PROJECT: prod.EXPO_PUBLIC_FIREBASE_PROJECT,
  };
  assert.equal(
    JSON.parse(config(approved).stdout).ios.bundleIdentifier,
    "studio.clayday.app",
  );
  assert.notEqual(
    config({ ...approved, EXPO_PUBLIC_ENV: "staging" }).status,
    0,
  );
});
