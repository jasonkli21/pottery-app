import React, { useState } from "react";
import { Alert, Platform } from "react-native";
import { randomUUID as uuid } from "expo-crypto";
import {
  type Draft,
  type Row,
  type Body,
  stages,
  local,
  instant,
  zone,
} from "./model";
import { Session, reason } from "./session";
import { B, Choice, Label, P, Field, Card, RowBox, ask, H } from "./ui";
import { attach, Media } from "./Media";
export function fresh(kind: Row["kind"], parent = "", row?: Row): Draft {
  const body: Body =
    kind === "piece"
      ? {
          title: "Piece · " + local(new Date()),
          stage: stages[0],
        }
      : kind === "task"
        ? {
            title: "Studio check",
            due: new Date(Date.now() + 3600000).toISOString(),
            status: "open",
            zone: zone(),
          }
        : kind === "profile"
          ? { units: "Metric", zone: zone() }
          : kind === "entry"
            ? { event: new Date().toISOString() }
            : {};
  return {
    kind,
    id: row?.id || uuid(),
    rev: row?.rev || 0,
    body: row?.body || body,
    parent: row?.parent || parent,
    files: [],
  };
}
export const names = {
  piece: "Piece",
  preset: "Workflow",
  task: "Reminder",
  entry: "Progress",
  profile: "Studio settings",
  test: "Experiment",
  glaze: "Glaze",
  clay: "Clay",
};
const labels: Partial<Record<keyof Body, string>> = {
  application: "Application & coats",
  glaze: "Glazes · bottom layer first",
  failures: "Failure tags",
  note: "Notes",
  zone: "Time zone · IANA name",
  city: "City label",
  lat: "Approx. latitude",
  lon: "Approx. longitude",
  humidity: "Indoor humidity %",
  result: "Observation",
  lesson: "Lesson learned",
  title: "Name",
  weight: "Weight · include g, kg, oz or lb",
  dimensions: "Dimensions · include units",
};
export function Editor({
  d,
  update,
  s,
  rows,
  save,
  discard,
}: {
  d: Draft;
  update: (v: Draft) => boolean;
  s: Session;
  rows: Row[];
  save: (d: Draft) => void;
  discard: () => void;
}) {
  const [staging, setStaging] = useState(!!d.rev),
    [more, setMore] = useState(!!d.rev),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState("");
  const { body: b, kind: k } = d;
  const set = (key: keyof Body, v: string) =>
    update({ ...d, body: { ...b, [key]: v } });
  const field = (key: keyof Body) => (
    <Field
      key={key}
      label={labels[key] || key[0].toUpperCase() + key.slice(1)}
      v={b[key]}
      multi={["note", "lesson", "result"].includes(key)}
      set={(v) => set(key, v)}
    />
  );
  const fields = (...keys: (keyof Body)[]) => keys.map(field);
  const choice = (key: keyof Body, values: string[]) => (
    <Choice values={values} value={b[key]} set={(v) => set(key, v)} />
  );
  const media = ["piece", "entry", "test"].includes(k);
  const pick = async (source: Parameters<typeof attach>[3]) => {
    setBusy(true);
    try {
      await attach(s, d, update, source);
    } catch (e) {
      Alert.alert(
        "Could not add file",
        reason(e) + " Try another file or save your notes.",
      );
    } finally {
      setBusy(false);
    }
  };
  function submit() {
    if (!["entry", "profile"].includes(k) && !b.title?.trim()) {
      Alert.alert("Add a name");
      return;
    }
    if (
      k === "preset" &&
      (!b.step1?.trim() ||
        (!b.step2?.trim() && b.step3) ||
        [1, 2, 3].some((i) => {
          const h = b[("hours" + i) as keyof Body];
          return (
            h &&
            (!b[("step" + i) as keyof Body]?.trim() ||
              !/^\d+$/.test(h) ||
              Number(h) > 2160)
          );
        }))
    ) {
      Alert.alert("Add steps in order and use whole hours from 0 to 2160");
      return;
    }
    if (k === "profile") {
      const { lat = "", lon = "", humidity = "" } = b;
      const valid = (input: string, max: number) =>
        /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(input) &&
        Math.abs(Number(input)) <= max;
      if ((lat || lon) && (!valid(lat, 90) || !valid(lon, 180))) {
        Alert.alert(
          "Check coordinates",
          "Enter both latitude (−90 to 90) and longitude (−180 to 180), or leave both blank.",
        );
        return;
      }
      if (humidity && (!/^\d+$/.test(humidity) || Number(humidity) > 100)) {
        Alert.alert("Use a whole humidity percentage from 0 to 100");
        return;
      }
      try {
        new Intl.DateTimeFormat(undefined, { timeZone: b.zone || "" });
      } catch {
        Alert.alert("Use a time zone such as Europe/London");
        return;
      }
    }
    if (k === "entry" && !d.parent) {
      Alert.alert("Select a piece");
      return;
    }
    const key = k === "task" ? "due" : "event";
    let data = d;
    if (k === "task" || k === "entry") {
      const value = b[key] || "",
        date =
          value.includes("T") && value.endsWith("Z") ? value : instant(value);
      if (!date) {
        Alert.alert(
          "Use a valid local date and time",
          "Example 2026-08-21 14:30. Times skipped by daylight saving are unavailable.",
        );
        return;
      }
      data = { ...d, body: { ...b, [key]: date, zone: zone() } };
    }
    const old = rows.find((r) => r.id === d.id);
    if (k === "piece" && old && old.body.stage !== b.stage)
      ask(
        "Record " + b.stage + "?",
        "This adds a permanent stage event to your journey.",
        () => save(data),
        "Record",
      );
    else save(data);
  }
  return (
    <Card>
      <H>
        {d.rev ? "Edit " : ""}
        {names[k]}
      </H>
      <Label>Private draft · saved on this device</Label>
      {media && (
        <>
          <RowBox>
            {(["Photo", "Clip", "Library"] as const).map((x) => (
              <B key={x} disabled={busy} title={x} on={() => pick(x)} />
            ))}
          </RowBox>
          <P>
            Photos or silent clips · 1080p / 30 s / 25 MB max. Camera access is
            optional.
          </P>
          {Platform.OS === "android" && (
            <B
              disabled={busy}
              title="Recover interrupted capture"
              on={() => pick("Recover")}
            />
          )}
          {d.files.map((a) => (
            <Media
              key={a.id}
              a={a}
              s={s}
              local
              remove={() => {
                if (
                  update({ ...d, files: d.files.filter((f) => f !== a) }) &&
                  s.file(a.id).exists
                )
                  s.file(a.id).delete();
              }}
            />
          ))}
        </>
      )}
      {k !== "entry" && field("title")}
      {k === "piece" && !d.rev && (
        <P>Keep this name for a quick capture or give your piece a name.</P>
      )}
      {k === "piece" && (
        <>
          <B
            title={"Stage · " + b.stage + (staging ? "   ▴" : "   ▾")}
            on={() => setStaging(!staging)}
          />
          {staging && (
            <>
              <P>
                Choose any step, including rework. Check stages are observations
                you make by hand.
              </P>
              {choice("stage", stages)}
            </>
          )}
        </>
      )}
      {k === "preset" && (
        <>
          <P>
            Copy only into empty fields. Steps become checks only after you
            select a time. Use whole elapsed hours from now (0–2160) or leave
            blank.
          </P>
          {fields("type", "technique", "clay", "glaze")}
          {([1, 2, 3] as const).map((i) => (
            <Card key={i}>
              <Field
                label={"Step " + i + (i === 1 ? " · required" : "")}
                v={b[("step" + i) as keyof Body]}
                set={(v) => set(("step" + i) as keyof Body, v)}
              />
              <Field
                label="Hours later"
                v={b[("hours" + i) as keyof Body]}
                set={(v) => set(("hours" + i) as keyof Body, v)}
              />
            </Card>
          ))}
        </>
      )}
      {media && field("note")}
      {["task", "entry", "test"].includes(k) && (
        <>
          <Label>
            Linked piece ·{" "}
            {rows.find((r) => r.id === d.parent)?.body.title || "None"}
          </Label>
          {(!d.rev || k !== "entry") && (
            <>
              <Field label="Find a piece" v={filter} set={setFilter} />
              <RowBox>
                {k !== "entry" && (
                  <B title="None" on={() => update({ ...d, parent: "" })} />
                )}
                {rows
                  .filter(
                    (r) =>
                      r.kind === "piece" &&
                      r.body.title
                        ?.toLowerCase()
                        .includes(filter.toLowerCase()),
                  )
                  .slice(0, 10)
                  .map((r) => (
                    <B
                      key={r.id}
                      title={r.body.title!}
                      active={d.parent === r.id}
                      on={() => update({ ...d, parent: r.id })}
                    />
                  ))}
              </RowBox>
            </>
          )}
        </>
      )}
      {(k === "entry" || k === "task") &&
        (() => {
          const key = k === "task" ? "due" : "event",
            v = b[key] || "";
          return (
            <>
              <Field
                label={
                  (k === "task" ? "Due" : "Observed") +
                  " · YYYY-MM-DD HH:mm · " +
                  zone()
                }
                v={v.endsWith("Z") ? local(new Date(v)) : v}
                set={(v) => set(key, v)}
              />
              {k === "task" && (
                <>
                  <P>
                    Fixed instant. Repeated times use the first occurrence. Past
                    times appear overdue.
                  </P>
                  {choice("status", ["open", "done", "cancelled"])}
                </>
              )}
            </>
          );
        })()}
      {k === "profile" && (
        <>
          {field("zone")}
          {choice("units", ["Metric", "US"])}
          <P>
            Outdoor weather is optional. Use approximate coordinates or a city
            preset. The label alone stays in your journal.
          </P>
          <RowBox>
            {[
              ["London", "51.5", "-0.1"],
              ["Seattle", "47.6", "-122.3"],
              ["Sydney", "-33.9", "151.2"],
            ].map(([city, lat, lon]) => (
              <B
                key={city}
                title={city}
                on={() => update({ ...d, body: { ...b, city, lat, lon } })}
              />
            ))}
          </RowBox>
          {fields("city", "lat", "lon", "humidity")}
          <Label>Suggest stage checks?</Label>
          {choice("suggest", ["yes", "no"])}
        </>
      )}
      {(k === "piece" || k === "entry") && (
        <B
          title={more ? "Hide details" : "Add details"}
          on={() => setMore(!more)}
        />
      )}
      {((k === "piece" && more) || k === "test") && (
        <>
          {k === "piece" && fields("type", "collection", "tags")}
          {field("technique")}
          {choice("technique", ["Wheel", "Handbuilt", "Cast"])}
          {(["clay", "glaze"] as const).map((key) => (
            <React.Fragment key={key}>
              {field(key)}
              <RowBox>
                {rows
                  .filter((r) => r.kind === key)
                  .slice(0, 15)
                  .map((r) => (
                    <B
                      key={r.id}
                      title={r.body.title!}
                      on={() =>
                        set(
                          key,
                          key === "glaze" && b.glaze
                            ? b.glaze + " → " + r.body.title
                            : r.body.title!,
                        )
                      }
                    />
                  ))}
              </RowBox>
            </React.Fragment>
          ))}
          {fields(
            "application",
            "cone",
            "atmosphere",
            "result",
            "lesson",
            "failures",
          )}
          <Label>Outcome</Label>
          {choice("outcome", ["Unknown", "Success", "Mixed", "Failure"])}
        </>
      )}
      {((media && more) || k === "test") && fields("dimensions", "weight")}
      {k === "piece" && more && (
        <>
          <Label>Covered?</Label>
          {choice("covered", ["yes", "no"])}
        </>
      )}
      {(k === "clay" || k === "glaze") && fields("cone", "note")}
      <B
        disabled={busy}
        active
        title={busy ? "Importing…" : "Save to journal"}
        on={submit}
      />
      <B
        disabled={busy}
        title="Discard draft"
        danger
        on={() =>
          ask(
            "Discard this draft?",
            "Unsaved files and changes will be removed.",
            discard,
          )
        }
      />
    </Card>
  );
}
