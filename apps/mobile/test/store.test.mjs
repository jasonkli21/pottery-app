import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import ts from "typescript";
process.env.EXPO_PUBLIC_ENV = "staging";
process.env.EXPO_PUBLIC_RC_SANDBOX = "yes";
process.env.EXPO_PUBLIC_RC_IOS = "appl_example";
const mocks = {
  "./session": "export const demo=false,reason=()=>''",
  "./ui": "export const B=0,H=0,P=0,Card=0,Label=0,ask=0",
  "react-native":
    "export const Platform={OS:'ios'}, AppState={currentState:'active'},Alert={},Linking={}",
  "expo-crypto": 'export {randomUUID} from "node:crypto"',
  "react-native-purchases": "export default globalThis.storeFixture",
};
registerHooks({
  resolve(id, ctx, next) {
    return id in mocks
      ? {
          shortCircuit: true,
          url: "data:text/javascript," + encodeURIComponent(mocks[id]),
        }
      : next(id, ctx);
  },
  load(url, ctx, next) {
    if (!url.endsWith("Plan.tsx")) return next(url, ctx);
    return {
      shortCircuit: true,
      format: "module",
      source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ESNext,
        },
      }).outputText,
    };
  },
});
test("native bridge serializes identified accounts, bounds offers and ignores late results", async () => {
  const make = (identity) => ({
    identity,
    paused: false,
    guard() {
      if (this.paused) throw Error("inactive");
    },
    read() {
      return this.pending;
    },
    write(k, v) {
      this.pending = v;
    },
    request: async () => ({
      identity,
      plan: { sync: true, sales: true, state: "ended" },
    }),
  });
  const a = make("first"),
    b = make("second");
  let current = "",
    buys = 0,
    restores = 0,
    amount = "€4",
    release;
  const sku = (cycle, subscriptionPeriod) => ({
    product: {
      identifier: "clayday_pro_" + cycle,
      price: 4,
      priceString: amount,
      subscriptionPeriod,
    },
  });
  globalThis.storeFixture = {
    DEVICE_IDENTIFIER_COLLECTION_MODE: { MANUAL_ONLY: "manual" },
    configure(opt) {
      assert.equal(opt.deviceIdentifierCollectionMode, "manual");
      assert.equal(opt.adTrackingEnabled, false);
      current = opt.appUserID;
    },
    isConfigured: () => !!current,
    getAppUserID: () => current,
    isAnonymous: () => current === "anon",
    setLogHandler() {},
    logIn: (id) => {
      current = id;
    },
    logOut: () => {
      current = "anon";
    },
    getOfferings: () => ({
      current: {
        identifier: "clayday_pro",
        monthly: sku("monthly", "P1M"),
        annual: sku("annual", "P1Y"),
      },
    }),
    restorePurchases() {
      assert.equal(current, "second");
      restores++;
    },
    purchasePackage() {
      buys++;
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  };
  const { store, disconnect } = await import("../Plan.tsx");
  const [choice] = await store(a, "offers");
  assert.equal(current, "first");
  amount = "€5";
  await assert.rejects(store(a, "buy", choice));
  amount = "€4";
  await assert.rejects(store(b, "buy", choice));
  const request = a.request;
  let here = true;
  a.request = async (path, method) => {
    if (!method) here = false;
    return request();
  };
  await assert.rejects(store(a, "buy", choice, () => here));
  a.request = request;
  await assert.rejects(store(a, "buy", { ...choice, at: Date.now() - 120001 }));
  assert.equal(buys, 0);
  assert.equal(a.pending, undefined);
  const buy = globalThis.storeFixture.purchasePackage;
  for (const code of ["1", "20"]) {
    globalThis.storeFixture.purchasePackage = async () => {
      throw Object.assign(Error(), { code });
    };
    await assert.rejects(store(a, "buy", choice), { code });
    assert.equal(a.pending, code === "20");
  }
  await assert.rejects(store(a, "buy", choice));
  // The server verifies the previously pending purchase before the next scenario.
  a.pending = false;
  globalThis.storeFixture.purchasePackage = buy;
  const first = store(a, "buy", choice),
    duplicate = store(a, "buy", choice);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(a.pending, true);
  assert.equal(buys, 1);
  a.paused = true;
  disconnect(a);
  const restore = store(b, "restore");
  release({ customerInfo: { active: true } });
  await assert.rejects(first);
  await assert.rejects(duplicate);
  await restore;
  assert.equal(current, "second");
  assert.equal(restores, 1);
  assert.equal(buys, 1);
  assert.equal(b.pending, undefined);
});
