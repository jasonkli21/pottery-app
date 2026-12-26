// Runtime substitutions only at the native boundaries. Use Node's real SQLite and HTTP.
import React from "react";
import { act, create } from "react-test-renderer";
import ts from "typescript";
import { DatabaseSync } from "node:sqlite";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const [url, dir] = process.argv.slice(2);
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
process.env.EXPO_PUBLIC_LOCAL = "yes";
process.env.EXPO_PUBLIC_API = url;
globalThis.__DEV__ = true;
const db = new DatabaseSync(dir + "/journey.sqlite");
let lost = true;
globalThis.adapter = {
  execSync: (sql) => db.exec(sql),
  getFirstSync: (sql, ...params) => db.prepare(sql).get(...params),
  runSync: (sql, ...params) => db.prepare(sql).run(...params),
  withTransactionSync: (f) => {
    db.exec("BEGIN");
    try {
      f();
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  },
};
globalThis.send = async (url, opts) => {
  assert.equal(new URL(url).search, "");
  const result = await fetch(url, opts);
  if (lost && url.endsWith("/change")) {
    lost = false;
    assert.equal(result.status, 200);
    throw Error("response lost");
  }
  return result;
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const mocks = {
  "react-native": `export const useWindowDimensions=()=>({width:320,fontScale:1.6}),Linking={},Image="Image",FlatList=({data,renderItem,ListHeaderComponent,ListFooterComponent})=>[ListHeaderComponent,...data.map(item=>renderItem({item})),ListFooterComponent],Alert={alert:(t,m,opts)=>{if(opts)opts[1].onPress();else throw Error(t+m)}},Text='Text',Pressable='Pressable',TextInput='Input',View='View',Platform={OS:'ios'},ScrollView='ScrollView',KeyboardAvoidingView='Keyboard',StyleSheet={create:x=>x},AppState={addEventListener:()=>({remove(){}})},BackHandler=AppState`,
  "react-native-safe-area-context": 'export const SafeAreaView="SafeAreaView"',
  "expo-notifications":
    "export const addNotificationResponseReceivedListener=()=>({remove(){}})",
  "expo-sharing": "export const shareAsync=async uri=>{globalThis.shared=uri}",
  "./Media":
    'export const Player="Player",Media="Media",BeforeAfter="BeforeAfter",cache=()=>{},attach=async()=>{}',
  "./Timer": 'export const Clock="Timer",permission=async()=>false',
  "firebase/app": "export const initializeApp=null",
  "firebase/auth":
    "export const initializeAuth=null,getReactNativePersistence=null,EmailAuthProvider=null,reauthenticateWithCredential=null,signOut=null",
  "expo-crypto": 'export {randomUUID} from "node:crypto"',
  "expo-secure-store": "export const noop=null",
  "expo-sqlite": "export const openDatabaseSync=()=>globalThis.adapter",
  "expo-file-system":
    "export const Paths={};export class Directory{exists=true;delete(){}};export class File extends Blob{constructor(d,id){super([globalThis.content]);this.id=id;this.uri=id}write(data){globalThis.previewFile=this;this.data=data}exists=true;delete(){this.exists=false}}",
  "expo/fetch": "export const fetch=globalThis.send",
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in mocks)
      return {
        url: "data:text/javascript," + encodeURIComponent(mocks[specifier]),
        shortCircuit: true,
      };
    if (
      [
        "./Catalog",
        "./Pro",
        "./Plan",
        "./Editor",
        "./ui",
        "./Community",
        "./CommunityMedia",
      ].includes(specifier)
    )
      return next(specifier + ".tsx", context);
    return next(
      ["./model", "./session", "./selection"].includes(specifier)
        ? specifier + ".ts"
        : specifier,
      context,
    );
  },
  load(url, ctx, next) {
    if (!url.endsWith(".tsx")) return next(url, ctx);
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
const { Session } = await import("../session.ts");
let s = new Session("alice");
await s.request("/v1/me");
const id = randomUUID(),
  a = randomUUID();
const draft = {
  kind: "piece",
  id,
  parent: "",
  rev: 0,
  body: { title: "Slip cup", stage: "Drying" },
  files: [{ id: a, video: false }],
};
s.beginPick(id);
const other = new Session("bob");
assert.equal(other.ownsPick(id), false);
assert.equal(new Session("alice").ownsPick(id), true);
other.beginPick(id);
assert.equal(s.ownsPick(id), false);
other.purge();
for (let i = 0; i < 6; i++) s.failedRefresh(503);
assert.equal(s.nextRefresh, Number.MAX_SAFE_INTEGER);
s.connected();
assert.equal(s.nextRefresh, 0);
const binding = await s.request("/v1/me");
s.bind(binding);
s.write("draft", draft);
s.write("rows", [draft]);
s.block();
assert.deepEqual(s.read("rows", null), []);
assert.throws(
  () => s.bind({ ...binding, id: randomUUID() }),
  /Account changed/,
);
assert.equal(s.read("blocked", false), true);
assert.deepEqual(s.read("draft", null), draft);
s.bind(binding);
const write = globalThis.adapter.runSync;
globalThis.adapter.runSync = (sql, ...args) => {
  if (args[1] === "draft") throw Error("disk full");
  return write(sql, ...args);
};
assert.throws(() => s.enqueue(draft), /disk full/);
globalThis.adapter.runSync = write;
assert.deepEqual(s.read("draft", null), draft);
assert.deepEqual(s.jobs(), []);
s = new Session("alice");
s.enqueue(s.read("draft", null));
assert.equal(s.jobs().length, 2);
assert.equal(new Session("bob").jobs().length, 0);
await s.drain();
assert.equal(s.jobs()[0].tries, 1);
assert.equal(s.jobs().length, 2);
s = new Session("alice");
const job = s.jobs()[0];
s.update(job.id, { ...job, next: 0 });
globalThis.content = readFileSync(dir + "/photo.jpg");
await s.drain();
assert.deepEqual(s.jobs(), []);
const rows = await s.pages("/v1/records");
assert.equal(rows.length, 2);
const row = rows.find((r) => r.id === id);
assert.equal(row.media[0].id, a);
assert.ok(
  (await s.request("/v1/media", "get", undefined, { "X-Clayday-id": a }))
    .length,
);
const test = {
  kind: "test",
  parent: id,
  id: randomUUID(),
  rev: 0,
  files: [{ id: randomUUID(), video: false }],
  body: { title: "Test tile", glaze: "Ash", outcome: "Failure" },
};
s.enqueue(test);
globalThis.content = "broken";
await s.drain();
assert.equal(s.jobs()[0].next, Number.MAX_SAFE_INTEGER);
assert.equal(
  (await s.pages("/v1/export")).find((r) => r.id === test.id).body.outcome,
  "Failure",
);
s.enqueue({
  ...draft,
  rev: 1,
  body: { ...draft.body, stage: "Forming" },
  files: [],
});
s.enqueue({ ...draft, rev: 1, files: [] });
await s.drain();
assert.equal(s.jobs().length, 2);
assert.match(s.jobs()[1].error, /Changed/);
assert.equal(
  (await s.pages("/v1/records")).find((r) => r.id === id).body.stage,
  "Forming",
);
const preserved = s.jobs();
s.enqueue(draft);
const first = s.jobs().at(-2);
const second = randomUUID();
s.enqueue({ ...draft, files: [{ id: second, video: false }] });
assert.deepEqual(
  s.cancel(first.id).map((x) => x.id),
  [first.id, a],
);
assert.equal(s.jobs().at(-1).id, second);
assert.deepEqual(s.jobs().slice(0, 2), preserved);
const late = s.request("/v1/me");
s.purge();
await assert.rejects(late);
assert.deepEqual(new Session("alice").jobs(), []);
await assert.rejects(s.request("/v1/me"));

const { default: Studio } = await import("../Studio.tsx");
const bob = new Session("bob");
let outstanding = 0;
const request = bob.request.bind(bob);
bob.request = async (...args) => {
  outstanding++;
  try {
    return await request(...args);
  } finally {
    outstanding--;
  }
};
let tree;
const wait = async () => {
  for (let i = 0; i < 500; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (!bob.working && !outstanding && !bob.socialTask) return;
  }
  throw Error("Sync timed out");
};
const press = (label) =>
  act(async () => {
    const btn = tree.root
      .findAllByType("Pressable")
      .find((n) =>
        n.findAllByType("Text").some((t) => t.children.join("") === label),
      );
    assert.ok(
      btn,
      "Missing button " +
        label +
        ". Visible: " +
        tree.root
          .findAllByType("Text")
          .map((t) => t.children.join(""))
          .join(" | ")
          .slice(0, 400),
    );
    assert.ok(!btn.props.disabled, "Disabled button " + label);
    assert.ok(btn.props.accessibilityLabel, "No accessible name for " + label);
    await btn.props.onPress();
    await wait();
  });
const input = (label, value) =>
  act(async () =>
    tree.root
      .findAllByType("Input")
      .find((n) => n.props.accessibilityLabel === label)
      .props.onChangeText(value),
  );
await act(async () => {
  tree = create(
    React.createElement(Studio, { s: bob, exit: () => {}, support: () => {} }),
  );
});
await act(wait);
await press("Capture");
await input("Name", "Pinch pot");
await input("Notes", "Keep damp");
await press("Save to journal");
await press("View studio");
await input("Search pieces", "Pinch");
await press("View");
await press("‹ Studio");
assert.equal(
  tree.root
    .findAllByType("Input")
    .find((x) => x.props.accessibilityLabel === "Search pieces").props.value,
  "Pinch",
);
await press("View");
await press("+ Progress");
await input("Notes", "Trim foot");
await press("Save to journal");
await press("Studio");
await press("View");
await press("Change stage");
await press("Trimming");
await press("Save to journal");
await press("Studio");
await press("View");
await press("Reminder");
await press("Save to journal");
await press("Today");
await press("Done");
await press("Past checks · 1");
await press("Edit or reopen");
await press("open");
await press("Save to journal");
await press("Today");
await press("Done");
await press("Journal");
await press("+ Experiment");
await input("Name", "Tile");
await press("Pinch pot");
await press("Mixed");
await press("Save to journal");
await press("Journal");
await press("Compare");
await press("Studio");
await press("Compare");
await press("Clear selection");
await press("Studio");
await press("View");
await press("Archive");
await press("Studio");
await press("Archived");
await press("View");
await press("Restore");
await press("‹ Studio");
await press("Show all");
await press("View");
const result = await bob.pages("/v1/export");
assert.equal(result.find((r) => r.kind === "piece").body.stage, "Trimming");
assert.equal(result.find((r) => r.kind === "piece").body.archive, "no");
assert.equal(result.find((r) => r.kind === "task").body.status, "done");
assert.equal(result.find((r) => r.kind === "test").body.outcome, "Mixed");
assert.ok(result.some((r) => r.body.note === "Trim foot"));
assert.ok(!result.some((r) => r.id === id));
// Navigation starts its fetch in an effect after the press has committed.
const settle = () => act(wait);
await press("Share process");
await settle();
await input("Caption", "Three turns");
await press("Preview");
assert.equal(
  bob.read("socialDraft", null).change.snapshot.caption,
  "Three turns",
);
assert.equal(new Session("alice").read("socialDraft", null), null);
const expectedOp = bob.read("socialDraft", null).change.op;
lost = true;
await press("Confirm for member review");
await settle();
assert.equal(bob.read("socialDraft", null).submitted, true);
await press("Today");
await press("Community");
await settle();
assert.equal(bob.read("socialDraft", null).change.op, expectedOp);
await press("Retry submission");
await settle();
assert.equal(bob.read("socialDraft", null), null);
const mine = await bob.request("/v1/community/query", "post", { view: "mine" });
assert.equal(mine.items.length, 1);
assert.equal(mine.items[0].state, "pending");
assert.deepEqual(mine.items[0].snapshot, { caption: "Three turns" });
await press("Explore");
await settle();
await press("@kiln_test");
await settle();
await press("Follow");
await settle();
await press("Following");
await settle();
await press("Save inspiration");
await settle();
await press("Saved");
await settle();
await press("Process · 0 comments");
await settle();
await press("Like · 0");
await settle();
await input("Comment", "How many layers?");
await press("Send for review");
await settle();
const activity = await bob.request("/v1/community/query", "post", {
  view: "mine",
});
assert.equal(activity.items[0].kind, "comment");
assert.equal(activity.items[0].state, "pending");
await press("Report");
await press("privacy");
await press("Submit report");
await settle();
await press("Block");
await settle();
assert.deepEqual(
  (await bob.request("/v1/community/query", "post", { view: "saved" })).items,
  [],
);
await press("Settings");
// A native operation started in an earlier mount finishes after returning.
// The new screen must wait before reading the draft from SQLite.
let finish;
const old = bob.runSocial(
  () =>
    new Promise((resolve) => {
      finish = resolve;
    }),
);
await act(async () => {
  tree.root
    .findAllByType("Pressable")
    .find((b) => b.props.accessibilityLabel === "Community")
    .props.onPress();
});
assert.ok(
  tree.root
    .findAllByType("Text")
    .some((t) => t.children.join("").includes("Finishing your last action")),
);
await act(async () => {
  finish();
  await old;
});
await settle();
await press("New post");
await input("Caption", "Draft stays");
await press("Today");
await press("Community");
await settle();
assert.equal(
  bob.read("socialDraft", null).change.snapshot.caption,
  "Draft stays",
);
const savedDraft = bob.read("socialDraft", null);
globalThis.adapter.runSync = (sql, ...params) => {
  if (params[1] === "parked") throw Error("disk full");
  return write(sql, ...params);
};
assert.throws(() => bob.swapSocialDraft(null, savedDraft), /disk full/);
globalThis.adapter.runSync = write;
assert.deepEqual(bob.read("socialDraft", null), savedDraft);
assert.equal(bob.read("parked", null), null);
await press("Settings");
await press("Studio plan & privacy");
await press("Allow activity counts");
await settle();
assert.equal((await bob.request("/v1/plan")).plan.consent, true);
await press("Journal");
await press("+ Workflow · Pro");
await input("Name", "Throwing routine");
await input("Clay", "Buff");
await input("Step 1 · required", "Check foot");
await press("Save to journal");
await press("Studio");
await press("View");
await press("Apply workflow · Pro");
await press("Throwing routine");
await press("clay · Buff");
lost = true;
await press("Confirm 1 fields and 0 checks");
assert.ok(bob.jobs()[0].change.apply);
await press("Retry");
assert.equal(
  (await bob.pages("/v1/export")).find((r) => r.kind === "piece").body.clay,
  "Buff",
);
await press("Journal");
await press("History · Pro");
await press("Clear selection");
const pot = (await bob.pages("/v1/records")).find((r) => r.kind === "piece");
const photo = randomUUID();
globalThis.content = readFileSync(dir + "/photo.jpg");
await bob.request("/v1/media", "post", bob.file(photo), {
  "X-Clayday-id": photo,
  "X-Clayday-target": pot.id,
});
await press("Settings");
await press("Studio plan & privacy");
await press("Check status");
await press("Studio");
await press("View");
await press("Photo story · Pro");
await input("Title · up to 48 plain English characters", "From wheel to shelf");
await press("Include photo");
globalThis.previewFile = undefined;
await press("Preview story");
for (let i = 0; i < 50 && !globalThis.previewFile; i++) await settle();
assert.ok(globalThis.previewFile, "timed out waiting for story bytes");
assert.equal(globalThis.previewFile.data[0], 255);
await press("Discard preview");
assert.equal(globalThis.previewFile.exists, false);
assert.equal(globalThis.shared, undefined);
globalThis.previewFile = undefined;
await press("Preview story");
for (let i = 0; i < 50 && !globalThis.previewFile; i++) await settle();
assert.ok(globalThis.previewFile, "timed out waiting for story bytes");
await press("Share image");
await settle();
assert.equal(globalThis.shared, globalThis.previewFile.uri);
assert.equal(globalThis.previewFile.exists, false);
await bob.request("/v1/change", "post", {
  id: photo,
  op: randomUUID(),
  kind: "media",
  rev: 0,
  delete: true,
});
await act(async () => tree.unmount());
db.close();
