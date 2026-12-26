import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Linking,
  AppState,
  BackHandler,
  View,
  Text,
} from "react-native";
import { File } from "expo-file-system";
import * as N from "expo-notifications";
import * as Sharing from "expo-sharing";
import { randomUUID as uuid } from "expo-crypto";
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  signOut,
} from "firebase/auth";
import { Session, auth, reason, demo, Fault } from "./session";
import { B, Card, Field, H, Label, P, Page, RowBox, ask, TabBar } from "./ui";
import {
  type Change,
  type Row,
  type Types,
  type Draft,
  type Job,
  type Body,
  runnable,
  snooze,
  suggested,
} from "./model";
import { Editor, fresh, names } from "./Editor";
import { Media, cache, BeforeAfter } from "./Media";
import { Clock, permission } from "./Timer";
import Community, { startProcess } from "./Community";
import { Plan, Manage, disconnect } from "./Plan";
import { Apply, Story, Insights, Nudge } from "./Pro";
import { entitled } from "./model";
import { Catalog, Compare, latest, initialCatalog } from "./Catalog";
const when = (s: string) => new Date(s).toLocaleString();
const summary = (r: Row) =>
  [
    r.body.stage,
    r.body.type,
    r.body.clay,
    r.body.glaze,
    r.body.cone,
    r.body.outcome,
  ]
    .filter(Boolean)
    .join("  ·  ");
type Props = { s: Session; exit: () => void; support: () => void };
export default function Studio({ s, exit, support }: Props) {
  const [screen, setScreen] = useState("Today"),
    [rows, setRows] = useState<Row[]>(() => s.read("rows", [])),
    [me, setMe] = useState<Types["Me"] | null>(() =>
      s.read("blocked", false) ? null : s.read("me", null),
    ),
    [draft, setDraft] = useState<Draft | null>(() => s.read("draft", null)),
    [jobs, setJobs] = useState(() => s.jobs()),
    [status, setStatus] = useState("Connecting…"),
    [time, setTime] = useState(Date.now),
    [selected, setSelected] = useState(""),
    [password, setPassword] = useState(""),
    [weather, setWeather] = useState<
      Types["Weather"] & { profileRev: number }
    >(),
    [pair, setPair] = useState<string[]>([]),
    [studio, setStudio] = useState(initialCatalog),
    [journal, setJournal] = useState(initialCatalog),
    [limit, setLimit] = useState(12),
    [origin, setOrigin] = useState("Studio"),
    [compareFrom, setCompareFrom] = useState("Journal"),
    [inflight, setInflight] = useState(""),
    [pending, setPending] = useState(false);

  const pro = entitled(me?.plan, time);
  const refresh = useCallback(
    async function sync() {
      if (!s.beginRefresh()) return;
      try {
        const m = await s.request("/v1/me");
        s.bind(m);
        setMe(m);
        await s.drain();
        if (s.read("uploaded", false)) {
          const updated = await s.request("/v1/me");
          s.bind(updated);
          setMe(updated);
          s.write("uploaded", false);
        }
        const list = (await s.pages("/v1/records")).sort(latest);
        s.write("rows", list);
        s.write("fresh", Date.now());
        setRows(list);
        s.connected();
        setStatus("");
      } catch (e) {
        if (e instanceof Fault && [401, 403].includes(e.code)) {
          if (s.stop.signal.aborted) return;
          disconnect(s);
          setWeather(undefined);
          setRows([]);
          setMe(null);
          try {
            s.block();
          } catch {
            Alert.alert(
              "Storage unavailable",
              "Local data may remain. Free space and sign out before sharing this device.",
            );
          }
        }
        if (s.stop.signal.aborted) return;
        s.failedRefresh(e instanceof Fault ? e.code : 0);
        setStatus(
          reason(e) +
            (s.nextRefresh === Number.MAX_SAFE_INTEGER
              ? " Automatic sync paused. Tap Retry to reconnect."
              : ""),
        );
      } finally {
        if (s.endRefresh()) void sync();
      }
    },
    [s],
  );
  useEffect(() => {
    s.subscribe(() => {
      setJobs(s.jobs());
      setInflight(s.inFlight);
    });
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => {
      setTime(Date.now());
      const pending = s.jobs();
      if (
        !s.working &&
        !s.paused &&
        Date.now() >= s.nextRefresh &&
        pending.some((j) => runnable(pending, j, Date.now()))
      )
        void refresh();
    }, 5000);
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
      else setWeather(undefined);
    });
    const sub = N.addNotificationResponseReceivedListener(() => {
      setScreen("Today");
      void refresh();
    });
    return () => {
      app.remove();
      sub.remove();
      clearTimeout(first);
      clearInterval(timer);
      s.subscribe(() => {});
      s.stop.abort();
      disconnect(s);
    };
  }, [s, refresh]);
  const profile = rows.find((r) => r.kind === "profile"),
    prefs = profile?.body || {},
    current = rows.find((r) => r.id === selected);
  const find = (id: string) => rows.find((r) => r.id === id);
  const children = (r: Row) => rows.filter((x) => x.parent === r.id);
  const media = (r: Row) => [
    ...r.media,
    ...children(r)
      .filter((x) => x.kind === "entry")
      .flatMap((x) => x.media),
  ];
  const cover = (r: Row) => {
    const files = media(r);
    return files.find((a) => a.id === r.body.cover) || files[0];
  };
  const tasks = rows
    .filter((r) => r.kind === "task" && r.body.status === "open")
    .sort((a, b) => Date.parse(a.body.due!) - Date.parse(b.body.due!));
  const pieces = rows.filter(
    (r) => r.kind === "piece" && r.body.archive !== "yes",
  );
  const update = (d: Draft | null) => {
    try {
      s.write("draft", d);
    } catch {
      Alert.alert(
        "Draft change could not be saved",
        "Free some device storage and try again.",
      );
      return false;
    }
    setDraft(d);
    return true;
  };
  function edit(d: Draft) {
    if (draft && draft.id !== d.id) {
      Alert.alert(
        "One draft is open",
        "Save or discard it before starting another.",
      );
      setScreen("Capture");
      return;
    }
    if (update(draft || d)) setScreen("Capture");
  }
  function go(tab: string) {
    if (tab === "Capture" && !draft && !update(fresh("piece"))) return;
    setScreen(tab);
    setLimit(12);
  }
  function detail(r: Row) {
    setOrigin(
      ["Studio", "Journal", "Today"].includes(screen)
        ? screen
        : r.kind === "piece"
          ? "Studio"
          : "Journal",
    );
    setSelected(r.id);
    setScreen("Journey");
  }
  const parentScreen =
    screen === "Journey"
      ? origin
      : screen === "Story" ||
          screen === "Apply" ||
          (screen === "Timer" && current)
        ? "Journey"
        : screen === "History"
          ? "Journal"
          : screen === "Compare"
            ? compareFrom
            : "Today";
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (screen === "Today") return false;
      setScreen(parentScreen);
      return true;
    });
    return () => sub.remove();
  }, [screen, parentScreen]);
  async function run(action: () => Promise<void>) {
    if (s.actionBusy || s.stop.signal.aborted) return;
    s.setActionBusy(true);
    setPending(true);
    try {
      await action();
    } catch (e) {
      Alert.alert("Could not finish", reason(e));
      void refresh();
    } finally {
      s.setActionBusy(false);
      setPending(false);
    }
  }
  async function modify(r: Row, patch: Body = {}, remove = false) {
    await s.request("/v1/change", "post", {
      kind: r.kind,
      id: r.id,
      op: uuid(),
      parent: r.parent,
      rev: r.rev,
      body: { ...r.body, ...patch },
      delete: remove,
    });
    await refresh();
  }
  function save(d: Draft) {
    if (d.kind === "profile") setWeather(undefined);
    if (s.read<Draft | null>("draft", null)?.id !== d.id) return;
    try {
      s.enqueue(d);
    } catch {
      Alert.alert(
        "Could not queue this draft",
        "Free some device storage and try saving again.",
      );
      return;
    }
    setDraft(null);
    setScreen("Sync");
    void refresh();
  }
  function discard() {
    if (!update(null)) return;
    for (const a of draft?.files || [])
      if (s.file(a.id).exists) s.file(a.id).delete();
    setScreen("Today");
  }
  function cancel(j: Job) {
    if (s.busy) {
      Alert.alert("Wait for the current sync to finish");
      return;
    }
    const items = s.cancel(j.id);
    for (const item of items) {
      if (item.file && s.file(item.id).exists) s.file(item.id).delete();
    }
  }
  function reapply(j: Job) {
    if (s.busy || draft || !j.change || j.change.kind === "media") {
      Alert.alert("Finish the active draft and sync first");
      return;
    }
    const c = j.change,
      r = c.kind === "profile" ? profile : find(c.id),
      files = jobs.flatMap((x) =>
        x.dependsOn === j.id && x.file ? [x.file] : [],
      );
    const d = {
      ...fresh(j.change.kind, c.parent, r),
      parent: c.parent || "",
      body: c.body || {},
      files,
    };
    try {
      s.recover(
        d,
        jobs
          .filter((x) => x.id === j.id || x.dependsOn === j.id)
          .map((x) => x.id),
      );
    } catch {
      Alert.alert(
        "Could not reopen",
        "Your queued work remains on this device. Free space and try again.",
      );
      return;
    }
    setDraft(d);
    setScreen("Capture");
  }
  async function logout(del = false) {
    if (del) {
      if (auth && typeof s.user !== "string")
        await reauthenticateWithCredential(
          s.user,
          EmailAuthProvider.credential(s.user.email!, password),
        );
      await s.request("/v1/me", "delete");
    } else {
      const token = s.read("token", "");
      if (token)
        await s
          .request("/v1/device", "post", { token, remove: true })
          .catch(() =>
            Alert.alert(
              "Offline sign-out",
              "Generic checks may still arrive. Disable push in Settings on your next sign-in.",
            ),
          );
    }
    try {
      s.purge();
    } catch {
      Alert.alert(
        "Some app cache could not be cleared. Clear device app data before sharing this device.",
      );
    }
    await Promise.allSettled([
      N.cancelAllScheduledNotificationsAsync(),
      N.dismissAllNotificationsAsync(),
    ]);
    try {
      if (auth) await signOut(auth);
    } finally {
      // The account may already be deleted. Do not leave a stopped session
      // displaying journal data when the native sign-out fails.
      exit();
    }
  }
  const leave = (
    <B
      danger
      title="Sign out"
      on={() =>
        ask(
          "Sign out and clear this device?",
          jobs.length ||
            draft ||
            s.read("socialDraft", null) ||
            s.read("pendingComment", null)
            ? "Pending drafts and uploads will be lost. Sync first to keep your work."
            : "Local data and timers will be cleared.",
          () => run(() => logout()),
          "Sign out",
        )
      }
    />
  );
  async function push() {
    if (prefs.push === "yes" && s.read("token", "")) {
      await modify(profile!, { push: "no" });
      s.write("token", "");
      return;
    }
    if (!(await permission()))
      throw new Fault(
        403,
        "Allow notifications in system settings, or use Today.",
      );
    const token = demo
      ? "ExpoPushToken[local" + s.scope + "]"
      : (await N.getExpoPushTokenAsync()).data;
    await s.request("/v1/device", "post", { token, remove: false });
    s.write("token", token);
    if (prefs.push !== "yes") await modify(profile!, { push: "yes" });
    else await refresh();
  }
  const open = (r: Row) => (
    <B title={"Open " + (r.body.title || names[r.kind])} on={() => detail(r)} />
  );
  function task(r: Row) {
    const due = Date.parse(r.body.due!),
      piece = find(r.parent);
    return (
      <Card key={r.id}>
        <Label>
          {due < time
            ? "OVERDUE"
            : due - time < 86400000
              ? "NEXT 24 HOURS"
              : "UPCOMING"}{" "}
          · {when(r.body.due!)}
        </Label>
        <H>{r.body.title}</H>
        {piece && open(piece)}
        <RowBox>
          <B
            title="Done"
            active
            on={() => run(() => modify(r, { status: "done" }))}
          />
          <B
            title="+1 hour"
            on={() =>
              run(() =>
                modify(r, {
                  due: snooze(due, Date.now()),
                }),
              )
            }
          />
          <B title="Edit" on={() => edit(fresh("task", "", r))} />
          <B
            title="Cancel"
            on={() => run(() => modify(r, { status: "cancelled" }))}
          />
        </RowBox>
      </Card>
    );
  }
  function card(r: Row) {
    const a = cover(r);
    return (
      <Card key={r.id}>
        {a && <Media key={a.id} s={s} a={a} small />}
        <Label>
          {names[r.kind]} · {when(r.updated)}
        </Label>
        <H>{r.body.title || r.body.stage || "Observation"}</H>
        {!!summary(r) && <P>{summary(r)}</P>}
        {!!(r.body.lesson || r.body.note) && (
          <P>{(r.body.lesson || r.body.note)?.slice(0, 170)}</P>
        )}
        <RowBox>
          <B
            title="View"
            label={"View " + r.body.title}
            active
            on={() => detail(r)}
          />
          {["test", "piece"].includes(r.kind) && (
            <B
              title={pair.includes(r.id) ? "Selected" : "Compare"}
              active={pair.includes(r.id)}
              selected={pair.includes(r.id)}
              on={() => {
                const next = pair.includes(r.id)
                  ? pair.filter((i) => i !== r.id)
                  : [...pair.slice(-1), r.id];
                setPair(next);
                if (next.length === 2) {
                  setCompareFrom(screen);
                  setScreen("Compare");
                }
              }}
            />
          )}
        </RowBox>
      </Card>
    );
  }
  function actions(r: Row) {
    if (r.kind === "entry" && r.body.stage) return null;
    return (
      <RowBox>
        <B title="Edit" on={() => edit(fresh(r.kind, "", r))} />
        {(r.kind === "piece" || r.kind === "test") && (
          <B
            title="Share process"
            on={() => {
              startProcess(s, r);
              go("Community");
            }}
          />
        )}
        {r.kind === "piece" && (
          <B
            title={r.body.archive === "yes" ? "Restore" : "Archive"}
            on={() =>
              run(() =>
                modify(r, { archive: r.body.archive === "yes" ? "no" : "yes" }),
              )
            }
          />
        )}
        {r.kind === "test" && (
          <B
            title="Reuse recipe"
            on={() =>
              edit({
                ...fresh("test", r.parent),
                body: {
                  ...r.body,
                  title: "Copy · " + r.body.title,
                  result: "",
                  outcome: "Unknown",
                  failures: "",
                  lesson: "",
                  note: "",
                },
              })
            }
          />
        )}
        <B
          title="Delete"
          danger
          on={() =>
            ask(
              "Delete " + names[r.kind].toLowerCase() + "?",
              r.kind === "piece"
                ? "Entries, reminders and attached media will be deleted. Experiments stay unlinked. Community copies remain until deleted in My work."
                : "Attached media will be deleted. Material names on earlier records stay. Community copies remain until deleted in My work.",
              () =>
                run(async () => {
                  await modify(r, {}, true);
                  setScreen(r.kind === "piece" ? "Studio" : "Journal");
                }),
            )
          }
        />
      </RowBox>
    );
  }
  function assets(r: Row) {
    return r.media.map((a) => (
      <View key={a.id}>
        <Media
          s={s}
          a={a}
          remove={() =>
            run(async () => {
              await s.request("/v1/change", "post", {
                op: uuid(),
                id: a.id,
                kind: "media",
                delete: true,
                rev: 0,
              });
              for (const ext of [".jpg", "-thumb.jpg", ".mp4"]) {
                const f = new File(cache(s), a.id + ext);
                if (f.exists) f.delete();
              }
              await refresh();
            })
          }
        />
        {current?.kind === "piece" && (
          <B
            title="Use as cover"
            on={() => run(() => modify(current, { cover: a.id }))}
          />
        )}
      </View>
    ));
  }
  function journey(r: Row) {
    const linked = find(r.parent),
      kids = children(r),
      pic = cover(r);
    return (
      <>
        <H>{r.body.title || names[r.kind]}</H>
        {linked && open(linked)}
        {(pro || me?.plan?.sales) && r.kind === "preset" && (
          <B
            title="Duplicate workflow · Pro"
            on={() =>
              pro
                ? edit({
                    ...fresh("preset"),
                    body: { ...r.body, title: "Copy · " + r.body.title },
                  })
                : go("Plan")
            }
          />
        )}
        {r.kind === "piece" && (
          <>
            <Label>
              {r.body.stage} / since {when(r.since)}
            </Label>
            {pic && <Media key={pic.id} s={s} a={pic} />}
            <RowBox>
              <B
                active
                title="+ Progress"
                on={() => edit(fresh("entry", r.id))}
              />
              <B title="Change stage" on={() => edit(fresh("piece", "", r))} />
              <B title="Reminder" on={() => edit(fresh("task", r.id))} />
              <B title="Timer" on={() => setScreen("Timer")} />
              <B
                title="+ Test"
                on={() =>
                  edit({
                    ...fresh("test", r.id),
                    body: { clay: r.body.clay, glaze: r.body.glaze },
                  })
                }
              />
            </RowBox>
            {tasks.filter((t) => t.parent === r.id).map(task)}
          </>
        )}
        <Card>
          {Object.entries(r.body)
            .filter(([k, v]) => v && !["title", "cover", "dismiss"].includes(k))
            .map(([k, v]) => (
              <P key={k}>
                {k} · {v}
              </P>
            ))}
          {assets(r)}
          {actions(r)}
        </Card>
        {(pro || me?.plan?.sales) && r.kind === "piece" && (
          <RowBox>
            <B
              title="Apply workflow · Pro"
              on={() => go(pro ? "Apply" : "Plan")}
            />
            <B
              title="Photo story · Pro"
              on={() => go(pro ? "Story" : "Plan")}
            />
          </RowBox>
        )}
        {media(r).length > 1 && <BeforeAfter s={s} files={media(r)} />}
        {r.kind === "piece" && (
          <>
            <H>Journey</H>
            {kids.filter((x) => x.kind === "test").map(card)}
            {kids
              .filter((x) => x.kind === "entry")
              .sort(
                (a, b) =>
                  Date.parse(b.body.event || b.created) -
                  Date.parse(a.body.event || a.created),
              )
              .map((x) => (
                <Card key={x.id}>
                  <Label>{when(x.body.event || x.created)}</Label>
                  <P>
                    {x.body.stage
                      ? "Stage recorded · " + x.body.stage
                      : x.body.note || "Progress"}
                  </P>
                  <P>
                    {[x.body.weight, x.body.dimensions]
                      .filter(Boolean)
                      .join(" ")}
                  </P>
                  {assets(x)}
                  {actions(x)}
                </Card>
              ))}
            {kids
              .filter((x) => x.kind === "task" && x.body.status !== "open")
              .map((x) => (
                <P key={x.id}>
                  {x.body.status} · {x.body.title}
                </P>
              ))}
          </>
        )}
      </>
    );
  }
  function today() {
    const closed = rows.filter(
      (r) => r.kind === "task" && r.body.status !== "open",
    );
    const tips =
      prefs.suggest === "no"
        ? []
        : pieces
            .filter(
              (r) =>
                suggested(r, time) &&
                !rows.some(
                  (t) =>
                    t.kind === "task" &&
                    t.parent === r.id &&
                    (t.body.status === "open" ||
                      (t.body.source === "suggestion" &&
                        Date.parse(t.created) >= Date.parse(r.since))),
                ),
            )
            .slice(0, 2);
    return (
      <>
        <Label>
          {new Date(time).toLocaleDateString(undefined, {
            weekday: "long",
            month: "long",
            day: "numeric",
          })}
        </Label>

        <H>{prefs.title ? "Today at " + prefs.title : "Today in the studio"}</H>
        <RowBox>
          <B title="+ Check" on={() => edit(fresh("task"))} />
          <B
            title="Timer"
            on={() => {
              setSelected("");
              setScreen("Timer");
            }}
          />
          <B title="Sync" on={() => void refresh()} />
        </RowBox>
        {!pieces.length && !tasks.length && (
          <Card>
            <H>Start your first piece</H>
            <P>
              Save a quick photo or a name. Add clay, dimensions and tests
              whenever you like.
            </P>
            <B title="Capture a piece" active on={() => go("Capture")} />
          </Card>
        )}
        {tasks.length ? (
          <>
            <Label>YOUR REMINDERS</Label>
            {tasks.slice(0, limit).map(task)}
            {tasks.length > limit && (
              <B title="More reminders" on={() => setLimit(limit + 10)} />
            )}
          </>
        ) : (
          <P>No checks scheduled.</P>
        )}
        <PastChecks
          closed={closed}
          find={find}
          open={open}
          edit={(r) => edit(fresh("task", "", r))}
          remove={(r) => run(() => modify(r, {}, true))}
        />
        {pro && prefs.suggest !== "no" && (
          <Nudge s={s} rows={rows} now={time} />
        )}
        {tips.map((r) => (
          <Card key={r.id}>
            <Label>SUGGESTED · OPTIONAL</Label>
            <H>{r.body.title}</H>
            <P>
              Consider checking{" "}
              {r.body.stage === "Forming"
                ? "leather-hardness"
                : "drying progress"}
              . {Math.floor((time - Date.parse(r.since)) / 3600000)} h in{" "}
              {r.body.stage}. Timing considers technique and covering. Assess
              the clay yourself.
            </P>
            <RowBox>
              <B
                title="Schedule"
                on={() => {
                  const d = fresh("task", r.id);
                  edit({ ...d, body: { ...d.body, source: "suggestion" } });
                }}
              />
              <B
                title="Dismiss"
                on={() => run(() => modify(r, { dismiss: r.since }))}
              />
              {open(r)}
            </RowBox>
          </Card>
        ))}
        {(prefs.lat || prefs.humidity) && (
          <Card>
            <H>{prefs.city || "Studio conditions"}</H>
            {prefs.humidity && (
              <P>Indoor · {prefs.humidity}% humidity · entered by you</P>
            )}
            {prefs.lat && (
              <>
                <B
                  title="Check outdoor weather"
                  on={() =>
                    run(async () => {
                      setWeather(undefined);
                      const reading = await s.request("/v1/weather");
                      const active = s
                        .read<Row[]>("rows", [])
                        .find((r) => r.kind === "profile");
                      if (
                        active?.rev === profile?.rev &&
                        AppState.currentState === "active"
                      )
                        setWeather({ ...reading, profileRev: profile!.rev });
                    })
                  }
                />
                {weather && weather.profileRev === profile?.rev && (
                  <View
                    style={{ padding: 12, backgroundColor: "white", gap: 8 }}
                  >
                    <P>
                      Outdoor ·{" "}
                      {prefs.units === "US"
                        ? Math.round(weather.temp * 1.8 + 32) + " °F"
                        : weather.temp + " °C"}{" "}
                      · {weather.humidity}% humidity
                    </P>
                    <P>
                      {time - Date.parse(weather.time) > 3600000
                        ? "Older reading · "
                        : ""}
                      {when(weather.time)}
                    </P>
                    <Text style={{ color: "#444" }}>
                      {weather.demo ? "Simulated weather" : "Google Maps"}
                    </Text>
                  </View>
                )}
                <P>
                  Outdoor air may differ from your studio. Check the surface by
                  hand.
                </P>
              </>
            )}
          </Card>
        )}
        {!!pieces.length && (
          <>
            <H>Recent work</H>
            {pieces.slice(0, 3).map(card)}
          </>
        )}
      </>
    );
  }
  function queue() {
    return (
      <>
        <H>Sync</H>
        <P>Notes save before attachments. Keep the app open while syncing.</P>
        <B title="Refresh & sync" on={() => void refresh()} />
        {!jobs.length && (
          <Card>
            <H>{status ? "No pending changes" : "All changes saved"}</H>
            {rows
              .filter(
                (r) =>
                  (r.kind !== "profile" && !r.body.stage) || r.kind === "piece",
              )
              .slice(0, 1)
              .map((r) => (
                <React.Fragment key={r.id}>{open(r)}</React.Fragment>
              ))}
            <RowBox>
              <B active title="View studio" on={() => go("Studio")} />
              <B title="Today" on={() => go("Today")} />
            </RowBox>
          </Card>
        )}
        {jobs.map((j) => (
          <Card key={j.id}>
            <Label>
              {(j.change?.apply
                ? "Workflow → " + (find(j.change.id)?.body.title || "piece")
                : "") ||
                j.change?.body?.title ||
                j.change?.body?.note ||
                find(j.target || "")?.body.title ||
                "Attachment"}
            </Label>
            <P>
              {j.id === inflight
                ? j.file
                  ? "Uploading & processing…"
                  : "Saving…"
                : j.file && jobs.some((parent) => parent.id === j.dependsOn)
                  ? "Waiting for the journal entry"
                  : j.error || "Pending"}
            </P>
            {j.file && !jobs.some((parent) => parent.id === j.dependsOn) && (
              <P>
                Journal entry saved. This attachment is still on your device.
              </P>
            )}
            {j.file && <Media a={j.file} s={s} local />}
            {j.error && (
              <>
                <B
                  title="Retry"
                  disabled={!!inflight}
                  on={() => {
                    s.update(j.id, {
                      ...j,
                      next: 0,
                      tries: 0,
                      error: undefined,
                    });
                    void refresh();
                  }}
                />
                {j.change && j.next === Number.MAX_SAFE_INTEGER && (
                  <>
                    <Conflict change={j.change} current={find(j.change.id)} />
                    {j.change.apply ? (
                      <P>
                        Cancel this request and preview again to change the
                        selection.
                      </P>
                    ) : (
                      <B title="Review as new draft" on={() => reapply(j)} />
                    )}
                  </>
                )}
              </>
            )}
            <B
              danger
              title="Cancel pending work"
              disabled={!!inflight}
              on={() =>
                ask(
                  "Remove local work?",
                  "Any pending files for this change will also be discarded. Acknowledged changes stay on the server.",
                  () => cancel(j),
                )
              }
            />
          </Card>
        ))}
      </>
    );
  }
  async function exportData(community = false) {
    const records = community ? undefined : await s.pages("/v1/export");
    const account = community ? undefined : await s.request("/v1/plan");
    const publications: Types["Publication"][] = [];
    let connections: Types["Community"]["edges"];
    let social: Types["Community"] | undefined;
    if (community) {
      social = await s.request("/v1/community/query", "post", {
        view: "export",
      });
      connections = social.edges;
      for (let i = 0; i < 85; i++) {
        publications.push(...social.items);
        if (social.items.length < 12) break;
        social = await s.request("/v1/community/query", "post", {
          view: "export",
          before: social.items.at(-1)?.cursor,
        });
      }
    }
    const f = new File(
      cache(s),
      community ? "clayday-community.json" : "clayday.json",
    );
    try {
      s.guard();
      await f.write(
        JSON.stringify(
          {
            schema: 3,
            account,
            records,
            publications: community ? publications : undefined,
            terms: social?.terms,
            connections,
          },
          null,
          2,
        ),
      );
      s.guard();
      await Sharing.shareAsync(f.uri, { mimeType: "application/json" });
    } finally {
      if (f.exists) f.delete();
    }
  }
  function settings() {
    return (
      <>
        <H>Settings</H>
        <B title="Studio plan & privacy" on={() => go("Plan")} />
        <Card>
          <Label>PRIVATE JOURNAL</Label>
          <P>
            {prefs.title || "My studio"} · {prefs.zone || "Device time"} ·{" "}
            {prefs.units || "Metric"}
          </P>
          <B
            title="Profile, suggestions & weather"
            on={() => edit(fresh("profile", "", profile))}
          />
          {profile ? (
            <>
              <P>
                Generic alerts only. Turning off reminders removes all
                registered devices.
              </P>
              {prefs.push === "yes" && !s.read("token", "") && (
                <B
                  title="Disable push on all devices"
                  on={() => run(() => modify(profile, { push: "no" }))}
                />
              )}
              <B
                title={
                  prefs.push === "yes" && s.read("token", "")
                    ? "Disable push"
                    : "Enable push on this device"
                }
                on={() => run(push)}
              />
            </>
          ) : (
            <P>Save your profile to enable reminder notifications.</P>
          )}
          <P>
            {Math.ceil((me?.used || 0) / 100000) / 10} MB used or reserved of{" "}
            {(me?.limit || 0) / 1000000} MB
            {me && me.used >= me.limit
              ? " · Existing files are safe. Remove attachments from a piece or withdraw and delete retained community copies, then wait for cleanup before adding more."
              : ""}
          </P>
          <B
            title={"Sync · " + jobs.length + " pending"}
            on={() => setScreen("Sync")}
          />
        </Card>
        <Card>
          <H>Privacy</H>
          <P>
            Only your account can read the journal. Drafts stay on this device
            until synced. Optional weather sends rounded coordinates to Google.
            Media copies and shared exports leave the app’s protection.
          </P>
          <B title="Export journal JSON" on={() => run(() => exportData())} />
          <B
            title="Export community JSON"
            on={() => run(() => exportData(true))}
          />
          <P>
            Member profiles and selected copies go through human review.
            Deleting a journal source leaves its community copy in My work. Use
            Export my file there for published media.
          </P>
          <P>Open any attachment and choose Save a copy to export its file.</P>
          {process.env.EXPO_PUBLIC_POLICY && (
            <B
              title="Privacy, guidelines and deletion"
              on={() =>
                Linking.openURL(process.env.EXPO_PUBLIC_POLICY!).catch(() =>
                  Alert.alert("Could not open policy"),
                )
              }
            />
          )}
          <B title="Contact support" on={support} />
          {leave}
        </Card>
        <Card>
          <H>Delete account</H>
          <P>
            Deleting Clayday does not cancel a store subscription. Manage
            renewal separately in the purchasing store.
          </P>
          <Manage />
          <P>
            Immediately blocks access and removes community work. Your records,
            media and identity are queued for removal. Backups may persist for
            30 days.
          </P>
          {!demo && (
            <Field
              secret
              label="Confirm password"
              v={password}
              set={setPassword}
            />
          )}
          <B
            danger
            disabled={pending || (!demo && !password)}
            title="Delete account"
            on={() =>
              ask(
                "Permanently delete account?",
                "All work, including pending changes, will be lost. Store subscriptions continue until canceled separately.",
                () => run(() => logout(true)),
              )
            }
          />
        </Card>
      </>
    );
  }
  const footer = me ? (
    <TabBar screen={screen === "Journey" ? origin : screen} go={go} />
  ) : undefined;
  if (me && screen === "Community")
    return (
      <Community
        s={s}
        rows={rows}
        footer={footer}
        settings={() => go("Settings")}
        support={support}
      />
    );
  return (
    <Page screen={screen + selected} footer={footer}>
      <RowBox>
        <Label>CLAYDAY / {demo ? "LOCAL" : "PRIVATE"}</Label>
        {me && screen !== "Settings" && (
          <B title="Settings" on={() => go("Settings")} />
        )}
        {me && (jobs.length > 0 || inflight) && (
          <B title={jobs.length + " pending"} on={() => setScreen("Sync")} />
        )}
        {me && draft && screen !== "Capture" && (
          <B title="Draft" on={() => setScreen("Capture")} />
        )}
      </RowBox>
      {me && ["Story", "Apply", "History", "Timer"].includes(screen) && (
        <B
          title={
            parentScreen === "Journey" ? "‹ Back to piece" : "‹ " + parentScreen
          }
          on={() => setScreen(parentScreen)}
        />
      )}
      {pending && <P>Working…</P>}
      {!!status && (
        <Card>
          <P>{status}</P>
          {me && (
            <P>
              Cached ·{" "}
              {s.read("fresh", 0)
                ? when(new Date(s.read("fresh", 0)).toISOString())
                : "first sync pending"}
            </P>
          )}
          <B title="Retry" on={() => void refresh()} />
        </Card>
      )}
      {!me ? (
        <>
          {!demo && typeof s.user !== "string" && (
            <Card>
              <Manage />
              <Field label="Password" secret v={password} set={setPassword} />
              <B
                title="Sign in again and keep drafts"
                on={() =>
                  run(async () => {
                    if (typeof s.user === "string") return;
                    await reauthenticateWithCredential(
                      s.user,
                      EmailAuthProvider.credential(s.user.email!, password),
                    );
                    setPassword("");
                    await refresh();
                  })
                }
              />
              <B
                danger
                title="Delete account"
                disabled={pending || !password}
                on={() =>
                  ask(
                    "Delete account and all work?",
                    "This removes your login. Store subscriptions continue until you cancel separately.",
                    () => run(() => logout(true)),
                  )
                }
              />
            </Card>
          )}
          {leave}
          <B title="Request access or support" on={support} />
        </>
      ) : screen === "Today" ? (
        today()
      ) : screen === "Plan" ||
        (["Story", "Apply", "History"].includes(screen) && !pro) ? (
        me.plan ? (
          <Plan
            s={s}
            p={
              me.plan.pro && !pro
                ? {
                    ...me.plan,
                    pro: false,
                    state:
                      me.plan.until && Date.parse(me.plan.until) <= time
                        ? "ended"
                        : "stale",
                  }
                : me.plan
            }
            refresh={refresh}
            support={support}
            close={() => go("Today")}
          />
        ) : (
          <P>Connect to check plan status.</P>
        )
      ) : screen === "Story" ? (
        current ? (
          <Story s={s} target={current} rows={rows} />
        ) : (
          <P>Piece removed.</P>
        )
      ) : screen === "Apply" ? (
        current ? (
          <Apply
            now={time}
            key={current.id + current.rev}
            s={s}
            target={current}
            rows={rows}
            done={() => {
              go("Sync");
              void refresh();
            }}
          />
        ) : (
          <P>Piece removed.</P>
        )
      ) : screen === "History" ? (
        <Insights s={s} rows={rows} now={time} />
      ) : screen === "Settings" ? (
        settings()
      ) : screen === "Sync" ? (
        queue()
      ) : screen === "Timer" ? (
        <Clock
          s={s}
          piece={current}
          rows={rows}
          record={(id, note) => {
            const d = fresh("entry", id);
            edit({ ...d, body: { ...d.body, note } });
          }}
        />
      ) : screen === "Capture" && draft ? (
        <>
          {!draft.rev && ["piece", "entry"].includes(draft.kind) && (
            <RowBox>
              <B
                title={
                  draft.kind === "piece"
                    ? "Add to existing piece"
                    : "Create new piece"
                }
                on={() =>
                  ask(
                    "Switch capture type?",
                    "Only notes and attachments carry over. Other fields will be discarded.",
                    () => {
                      const d = fresh(
                        draft.kind === "piece" ? "entry" : "piece",
                      );
                      update({
                        ...d,
                        body: { ...d.body, note: draft.body.note },
                        files: draft.files,
                      });
                    },
                    "Switch",
                  )
                }
              />
            </RowBox>
          )}
          <Editor
            s={s}
            rows={rows}
            d={draft}
            update={update}
            save={save}
            discard={discard}
          />
        </>
      ) : screen === "Journey" ? (
        current ? (
          <>
            <B title={"‹ " + origin} on={() => setScreen(origin)} />
            {journey(current)}
          </>
        ) : (
          <P>Record unavailable. Refresh Studio.</P>
        )
      ) : screen === "Compare" ? (
        <Compare
          rows={pair.map(find).filter((r): r is Row => !!r)}
          media={media}
          s={s}
          clear={() => {
            setPair([]);
            setScreen(compareFrom);
          }}
        />
      ) : (
        <Catalog
          studio={screen === "Studio"}
          state={screen === "Studio" ? studio : journal}
          set={screen === "Studio" ? setStudio : setJournal}
          rows={rows}
          card={card}
          edit={edit}
          go={go}
          comparing={pair.length === 1}
          pro={pro}
          sales={!!me.plan?.sales}
        />
      )}
    </Page>
  );
}

function PastChecks({
  closed,
  find,
  open,
  edit,
  remove,
}: {
  closed: Row[];
  find: (id: string) => Row | undefined;
  open: (r: Row) => React.ReactNode;
  edit: (r: Row) => void;
  remove: (r: Row) => void;
}) {
  const [past, setPast] = useState(0);
  return (
    <>
      {!!closed.length && (
        <>
          <B
            title={past ? "Hide past checks" : "Past checks · " + closed.length}
            on={() => setPast(past ? 0 : 12)}
          />
          {closed.slice(0, past).map((r) => (
            <Card key={r.id}>
              <Label>
                {r.body.status} · {when(r.body.due!)}
              </Label>
              <H>{r.body.title}</H>
              {r.parent && find(r.parent) && open(find(r.parent)!)}
              <RowBox>
                <B title="Edit or reopen" on={() => edit(r)} />
                <B
                  danger
                  title="Delete check"
                  on={() =>
                    ask(
                      "Delete check?",
                      "The linked piece stays in your journal.",
                      () => remove(r),
                    )
                  }
                />
              </RowBox>
            </Card>
          ))}
          {past > 0 && closed.length > past && (
            <B title="More past checks" on={() => setPast(past + 12)} />
          )}
        </>
      )}
    </>
  );
}

function Conflict({ change, current }: { change: Change; current?: Row }) {
  const { apply, body } = change;
  if (apply)
    return (
      <>
        <Label>Workflow selection</Label>
        {apply.fields.length > 0 && <P>Fill · {apply.fields.join(", ")}</P>}
        {apply.checks.map((check) => (
          <P key={check.step}>
            Step {check.step} · {when(check.due)}
          </P>
        ))}
      </>
    );
  const saved = current?.body || {};
  const fields = Array.from(
    new Set([...Object.keys(saved), ...Object.keys(body || {})]),
  ) as (keyof Body)[];
  return (
    <>
      <Label>Compare with the last synced copy</Label>
      {!current && (
        <P>No synced copy on this device. Refresh before saving as new.</P>
      )}
      {fields
        .filter((k) => body?.[k] !== saved[k])
        .map((k) => (
          <View key={k}>
            <Label>{k.toUpperCase()}</Label>
            <P>Synced · {saved[k] || "—"}</P>
            <P>Your draft · {body?.[k] || "—"}</P>
          </View>
        ))}
      <P>
        Review opens your version for editing. Saving it replaces the current
        fields.
      </P>
    </>
  );
}
