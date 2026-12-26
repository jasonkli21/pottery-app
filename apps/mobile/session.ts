import { initializeApp } from "firebase/app";
import {
  initializeAuth,
  getReactNativePersistence,
  type User,
} from "firebase/auth";
import * as Secure from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import { Directory, Paths, File } from "expo-file-system";
import { randomUUID as uuid } from "expo-crypto";
import { fetch } from "expo/fetch";
import type { paths } from "./contract";
import {
  retry,
  dependencies,
  runnable,
  type Job,
  type Row,
  type Types,
  type Change,
  type Draft,
} from "./model";
export const demo = __DEV__ && process.env.EXPO_PUBLIC_LOCAL === "yes";
export const base = process.env.EXPO_PUBLIC_API || "";
if (
  !(
    demo
      ? /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2):\d+$/
      : /^https:\/\/[a-z0-9.-]+$/
  ).test(base)
)
  throw Error("Configure the Clayday API URL");
const key = (s: string) => s.replace(/[^a-zA-Z0-9_.-]/g, "_");
const store = {
  getItem: (k: string) => Secure.getItemAsync(key(k)),
  setItem: (k: string, v: string) => Secure.setItemAsync(key(k), v),
  removeItem: (k: string) => Secure.deleteItemAsync(key(k)),
};
export const auth = demo
  ? null
  : initializeAuth(
      initializeApp({
        apiKey: process.env.EXPO_PUBLIC_FIREBASE_KEY,
        projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT,
        appId: process.env.EXPO_PUBLIC_FIREBASE_APP,
      }),
      { persistence: getReactNativePersistence(store) },
    );
const db = SQLite.openDatabaseSync("journal.db");
db.execSync(
  "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS data(owner TEXT,k TEXT,v TEXT NOT NULL,PRIMARY KEY(owner,k));",
);
export class Fault extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}
export function reason(e: unknown) {
  return e instanceof Fault ? e.message : "Connection interrupted. Try again.";
}
type Json<
  P extends keyof paths,
  M extends "get" | "post" | "delete",
> = paths[P][M] extends {
  responses: { 200: { content: { "application/json": infer R } } };
}
  ? R
  : never;
export class Session {
  user: User | string;
  scope: string;
  stop = new AbortController();
  busy = false;
  mediaUnavailable = false;
  actionBusy = false;
  setActionBusy(value: boolean) {
    this.actionBusy = value;
  }
  socialTask?: Promise<void>;
  // Navigation can remount Community before a picker or submission settles.
  // A new composer must read the committed draft, never an in-flight snapshot.
  async runSocial(action: () => Promise<void>) {
    if (this.socialTask) return;
    this.socialTask = Promise.resolve().then(action);
    try {
      await this.socialTask;
    } finally {
      this.socialTask = undefined;
    }
  }
  paused = false;
  inFlight = "";
  notify = () => {};
  constructor(user: User | string) {
    this.user = user;
    this.scope =
      typeof user === "string"
        ? "local-" + user
        : "firebase-" +
          key(process.env.EXPO_PUBLIC_FIREBASE_PROJECT || "") +
          "-" +
          user.uid;
    if (!/^[a-zA-Z0-9_-]+$/.test(this.scope))
      throw Error("Invalid account identifier");
    // Community media has no offline path. Reap remnants after a process kill.
    try {
      const temporary = new Directory(Paths.cache, this.scope, "member");
      if (temporary.exists) temporary.delete();
    } catch {
      this.mediaUnavailable = true;
    }
  }
  // Android exposes one pending result for the entire application.
  beginPick(draft: string) {
    this.guard();
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM data WHERE k='picker'");
      this.write("picker", draft);
    });
  }
  ownsPick(draft: string) {
    this.guard();
    return this.read<string>("picker", "") === draft;
  }
  working = false;
  failures = 0;
  nextRefresh = 0;
  failedRefresh(code: number) {
    this.failures++;
    this.nextRefresh =
      code === 429 || this.failures >= 6
        ? Number.MAX_SAFE_INTEGER
        : Date.now() + 2000 * 2 ** this.failures;
  }
  connected() {
    this.failures = 0;
    this.nextRefresh = 0;
  }
  again = false;
  beginRefresh() {
    if (this.working) {
      this.again = true;
      return false;
    }
    this.working = true;
    return true;
  }
  endRefresh() {
    this.working = false;
    const again = this.again;
    this.again = false;
    return again && !this.stop.signal.aborted;
  }
  subscribe(callback: () => void) {
    this.notify = callback;
  }
  get dir() {
    const d = new Directory(Paths.document, this.scope);
    if (!d.exists) d.create({ intermediates: true, idempotent: true });
    return d;
  }
  file(id: string) {
    return new File(this.dir, id);
  }
  read<T>(k: string, initial: T): T {
    const r = db.getFirstSync<{ v: string }>(
      "SELECT v FROM data WHERE owner=? AND k=?",
      this.scope,
      k,
    );
    return r ? JSON.parse(r.v) : initial;
  }
  bind(me: Types["Me"]) {
    const previous = this.read<Types["Me"] | null>("me", null);
    if (previous?.id && previous.id !== me.id)
      throw new Fault(403, "Account changed. Sign out to clear local data.");
    db.withTransactionSync(() => {
      this.write("me", me);
      this.write("blocked", false);
      if (me.plan?.pro && this.read("storePending", false))
        this.write("storePending", false);
    });
    this.paused = false;
  }
  block() {
    this.paused = true;
    // Commit the denial before any best-effort cleanup. Keep the ID binding
    // and unsent edits for reauthentication, even if a cleanup write fails.
    this.write("blocked", true);
    const me = this.read<Types["Me"] | null>("me", null);
    if (me) this.write("me", { id: me.id });
    this.write("rows", []);
  }
  recover(d: Draft, ids: string[]) {
    db.withTransactionSync(() => {
      this.write("draft", d);
      this.write(
        "jobs",
        this.jobs().filter((item) => !ids.includes(item.id)),
      );
    });
    this.notify();
  }
  write(k: string, v: unknown) {
    this.guard();
    db.runSync(
      "INSERT OR REPLACE INTO data VALUES(?,?,?)",
      this.scope,
      k,
      JSON.stringify(v),
    );
  }
  swapSocialDraft(next: Draft | null, parked: Draft | null) {
    db.withTransactionSync(() => {
      this.write("socialDraft", next);
      this.write("parked", parked);
    });
  }
  guard() {
    if (this.stop.signal.aborted) throw new Fault(401, "Signed out");
  }
  purge() {
    this.stop.abort();
    db.runSync("DELETE FROM data WHERE owner=?", this.scope);
    const documents = new Directory(Paths.document, this.scope);
    const cache = new Directory(Paths.cache, this.scope);
    try {
      if (documents.exists) documents.delete();
    } finally {
      if (cache.exists) cache.delete();
    }
  }
  async token() {
    this.guard();
    if (typeof this.user === "string") return this.user;
    if (auth?.currentUser?.uid !== this.user.uid)
      throw new Fault(401, "Sign in again");
    try {
      return await this.user.getIdToken();
    } catch (e) {
      if ((e as { code?: string })?.code === "auth/network-request-failed")
        throw new Fault(
          503,
          "Offline. Your pending work stays on this device.",
        );
      throw new Fault(401, "Restore your connection and sign in again");
    }
  }
  async request<
    P extends keyof paths,
    M extends "get" | "post" | "delete" = "get",
  >(
    path: P,
    method: M = "get" as M,
    body?:
      | Change
      | Types["Story"]
      | Types["PlanAction"]
      | Types["Discovery"]
      | Types["SocialChange"]
      | Types["Device"]
      | File,
    headers: Partial<
      Record<
        | "X-Clayday-after"
        | "X-Clayday-id"
        | "X-Clayday-target"
        | "X-Clayday-thumb",
        string
      >
    > = {},
    video = false,
    signal?: AbortSignal,
  ): Promise<
    P extends "/v1/story"
      ? Uint8Array
      : P extends "/v1/media" | "/v1/community/media" | "/v1/community/card"
        ? M extends "get"
          ? Uint8Array
          : Json<P, M>
        : Json<P, M>
  > {
    const token = await this.token();
    this.guard();
    const controller = new AbortController(),
      cancel = () => controller.abort(),
      timeout = setTimeout(cancel, 65000);
    signal?.addEventListener("abort", cancel);
    if (signal?.aborted) cancel();
    this.stop.signal.addEventListener("abort", cancel);
    try {
      const media = body instanceof File;
      const response = await fetch(base + path, {
        signal: controller.signal,
        method: method.toUpperCase(),
        headers: {
          ...headers,
          Authorization: "Bearer " + token,
          "Content-Type": media
            ? video
              ? "video/mp4"
              : "image/jpeg"
            : "application/json",
        },
        body: media ? body : JSON.stringify(body),
      });
      this.guard();
      if (!response.ok) {
        const msg = await response.json().catch(() => null);
        throw new Fault(response.status, msg?.error || "Service unavailable");
      }
      const data =
        path === "/v1/story" ||
        ((path === "/v1/media" ||
          path === "/v1/community/media" ||
          path === "/v1/community/card") &&
          method === "get")
          ? await response.bytes()
          : await response.json();
      this.guard();
      return data;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      this.stop.signal.removeEventListener("abort", cancel);
    }
  }
  async pages(path: "/v1/records" | "/v1/export") {
    const rows: Row[] = [];
    for (let i = 0; i < 11; i++) {
      const result = await this.request(
        path,
        "get",
        undefined,
        rows.length ? { "X-Clayday-after": rows.at(-1)!.id } : {},
      );
      rows.push(...result.records);
      if (result.records.length < 100) return rows;
    }
    throw new Fault(503, "Journal changed during download. Refresh.");
  }
  jobs() {
    return dependencies(this.read<Job[]>("jobs", []));
  }
  cancel(id: string) {
    const jobs = this.jobs();
    const removed = jobs.filter((j) => j.id === id || j.dependsOn === id);
    this.write(
      "jobs",
      jobs.filter((j) => !removed.includes(j)),
    );
    this.notify();
    return removed;
  }
  update(id: string, job?: Job) {
    this.write(
      "jobs",
      this.jobs().flatMap((j) => (j.id === id ? (job ? [job] : []) : [j])),
    );
    this.notify();
  }
  enqueueApply(change: Change) {
    this.write("jobs", [
      ...this.jobs(),
      { id: change.op, change, tries: 0, next: 0 },
    ]);
    this.notify();
  }
  enqueue(d: Draft) {
    const jobs = this.jobs(),
      op = uuid();
    const { body, id, kind, rev, parent, files } = d;
    jobs.push({
      id: op,
      change: { op, id, kind, rev, parent, body },
      tries: 0,
      next: 0,
    });
    for (const file of files)
      jobs.push({
        id: file.id,
        target: id,
        dependsOn: op,
        file,
        tries: 0,
        next: 0,
      });
    db.withTransactionSync(() => {
      this.write("jobs", jobs);
      this.write("draft", null);
    });
    this.notify();
  }
  async drain() {
    if (this.busy || this.paused) return;
    this.busy = true;
    try {
      for (const j of this.jobs()) {
        this.guard();
        const pending = this.jobs();
        if (
          !pending.some((x) => x.id === j.id) ||
          !runnable(pending, j, Date.now())
        )
          continue;
        this.inFlight = j.id;
        this.notify();
        try {
          if (j.change) await this.request("/v1/change", "post", j.change);
          else if (j.file)
            await this.request(
              "/v1/media",
              "post",
              this.file(j.id),
              { "X-Clayday-id": j.id, "X-Clayday-target": j.target },
              j.file.video,
            );
          if (j.file) this.write("uploaded", true);
          this.update(j.id);
          if (j.file && this.file(j.id).exists) this.file(j.id).delete();
        } catch (e) {
          this.guard();
          const code = e instanceof Fault ? e.code : 0;
          if (code === 401 || code === 403) {
            this.paused = true;
            throw e;
          }
          this.update(j.id, retry(j, code, reason(e), Date.now()));
        } finally {
          this.inFlight = "";
          this.notify();
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
