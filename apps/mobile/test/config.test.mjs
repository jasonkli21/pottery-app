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
    EXPO_PUBLIC_FIREBASE_PROJECT: "fixture-staging",
    EXPO_PUBLIC_API: "https://staging.invalid",
    EXPO_PUBLIC_FIREBASE_KEY: "fixture",
    EXPO_PUBLIC_FIREBASE_APP: "fixture",
    EXPO_PUBLIC_PROJECT_ID: "fixture",
    EXPO_PUBLIC_SUPPORT: "support@example.invalid",
  };
  for (const override of [
    { EXPO_PUBLIC_LOCAL: "yes" },
    { EXPO_PUBLIC_FIREBASE_PROJECT: "production" },
    { EAS_BUILD_PLATFORM: "android" },
    { EXPO_PUBLIC_API: "http://localhost" },
  ])
    assert.notEqual(config({ ...staging, ...override }).status, 0);
  const app = JSON.parse(config(staging).stdout);
  assert.equal(app.ios.bundleIdentifier, "studio.clayday.app.staging");
  assert.equal(app.android.package, app.ios.bundleIdentifier);
  assert.equal(app.android.allowBackup, false);
  assert.notEqual(
    JSON.parse(config({ EXPO_PUBLIC_LOCAL: "yes" }).stdout).android.package,
    app.android.package,
  );
});
