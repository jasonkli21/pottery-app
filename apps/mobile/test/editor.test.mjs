import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import ts from "typescript";
import React from "react";
import { create, act } from "react-test-renderer";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const stubs = {
  "react-native": `export const useWindowDimensions=()=>({width:390,fontScale:1}),Alert={alert:(...args)=>globalThis.alertArgs=args},Text='Text',Pressable='Pressable',TextInput='Input',View='View',Platform={OS:'ios'},ScrollView='ScrollView',KeyboardAvoidingView='Keyboard',StyleSheet={create:x=>x}`,
  "react-native-safe-area-context": 'export const SafeAreaView="SafeAreaView"',
  "expo-crypto": 'export {randomUUID} from "node:crypto"',
  "./session": "export const reason=e=>e.message",
  "./Media":
    'export const Media="Media",attach=async()=>{throw Error("Denied")}',
};
registerHooks({
  resolve(id, ctx, next) {
    if (id in stubs)
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(stubs[id]),
      };
    return next(
      ["./ui", "./Editor"].includes(id)
        ? id + ".tsx"
        : id === "./model"
          ? id + ".ts"
          : id,
      ctx,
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
const { Editor, fresh } = await import("../Editor.tsx");
const button = (tree, name) =>
  tree.root
    .findAllByType("Pressable")
    .find((n) => n.findByType("Text").children.join("") === name);
test("capture remains editable after denial, then saves a note with a human-selected stage", async () => {
  let tree, saved;
  function Form() {
    const [draft, update] = React.useState(() => fresh("piece"));
    return React.createElement(Editor, {
      d: draft,
      rows: [],
      s: {},
      update,
      save: (d) => (saved = d),
    });
  }
  await act(async () => {
    tree = create(React.createElement(Form));
  });
  await act(async () => button(tree, "Photo").props.onPress());
  assert.match(globalThis.alertArgs[1], /Denied/);
  await act(async () =>
    tree.root
      .findAllByType("Input")
      .find((x) => x.props.accessibilityLabel === "Notes")
      .props.onChangeText("rim cracked"),
  );
  await act(async () => button(tree, "Stage · Forming   ▾").props.onPress());
  await act(async () => button(tree, "Failed").props.onPress());
  await act(async () => button(tree, "Save to journal").props.onPress());
  assert.equal(saved.body.stage, "Failed");
  assert.equal(saved.body.note, "rim cracked");
  assert.deepEqual(saved.files, []);
  await act(async () => tree.unmount());
});
test("editing a stage requires confirmation and preserves revision", async () => {
  const draft = fresh("piece");
  draft.rev = 3;
  let tree, saved;
  await act(async () => {
    tree = create(
      React.createElement(Editor, {
        d: draft,
        rows: [{ id: draft.id, body: { stage: "Bisque" } }],
        s: {},
        update: () => {},
        save: (d) => (saved = d),
      }),
    );
  });
  await act(async () => button(tree, "Save to journal").props.onPress());
  assert.equal(saved, undefined);
  globalThis.alertArgs[2][1].onPress();
  assert.equal(saved.rev, 3);
  await act(async () => tree.unmount());
});

test("incomplete weather settings stay editable until both coordinates are valid", async () => {
  let tree, saved;
  function Settings() {
    const [draft, update] = React.useState(() => fresh("profile"));
    return React.createElement(Editor, {
      d: draft,
      rows: [],
      s: {},
      update,
      save: (d) => (saved = d),
    });
  }
  await act(async () => {
    tree = create(React.createElement(Settings));
  });
  const enter = (label, value) =>
    act(async () =>
      tree.root
        .findAllByType("Input")
        .find((n) => n.props.accessibilityLabel === label)
        .props.onChangeText(value),
    );
  await enter("Approx. latitude", "51.5");
  await act(async () => button(tree, "Save to journal").props.onPress());
  assert.equal(saved, undefined);
  assert.match(globalThis.alertArgs[0], /coordinates/);
  await enter("Approx. longitude", "-0.1");
  await act(async () => button(tree, "Save to journal").props.onPress());
  assert.equal(saved.body.lat, "51.5");
  assert.equal(saved.body.lon, "-0.1");
  await act(async () => tree.unmount());
});
