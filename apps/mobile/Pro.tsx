import React, { useState, useRef, useEffect } from "react";
import { Image, Alert, AppState } from "react-native";
import { File, Directory, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { randomUUID } from "expo-crypto";
import {
  type Row,
  type Body,
  type Types,
  history,
  outcomeOf,
  intervals,
  normalizeWeight,
  local,
  instant,
  zone,
} from "./model";
import { Session, reason } from "./session";
import { Card, P, H, Label, B, Field, Choice, ask } from "./ui";
import { Media } from "./Media";

const fields = ["type", "technique", "clay", "glaze"] as const;
const toggle = <T,>(list: T[], v: T) =>
  list.includes(v) ? list.filter((k) => k !== v) : [...list, v];
export function Apply({
  s,
  rows,
  target,
  now,
  done,
}: {
  s: Session;
  rows: Row[];
  target: Row;
  now: number;
  done: () => void;
}) {
  const [preset, set] = useState<Row>(),
    [selected, choose] = useState<Types["Application"]["fields"]>([]),
    [times, edit] = useState<string[]>([]),
    [enabled, enable] = useState<number[]>([]),
    submitted = useRef(false);
  const choices = rows.filter((r) => r.kind === "preset");
  if (!preset)
    return (
      <Card>
        <H>Apply to {target.body.title}</H>
        <P>
          {choices.length
            ? "Pick a workflow to preview."
            : "Create a workflow in Journal first."}
        </P>
        {choices.map((p) => (
          <B
            key={p.id}
            title={p.body.title!}
            on={() => {
              set(p);
              edit(
                [1, 2, 3].map((i) => {
                  const h = p.body[("hours" + i) as keyof Body];
                  return h
                    ? local(new Date(Date.now() + Number(h) * 3600000))
                    : "";
                }),
              );
            }}
          />
        ))}
      </Card>
    );
  const checks = [...enabled]
    .sort((a, b) => a - b)
    .map((i) => ({
      step: i + 1,
      due: instant(times[i]),
      zone: zone(),
    }));
  return (
    <Card>
      <H>
        {preset.body.title} → {target.body.title}
      </H>
      <P>
        Only selected blanks change. Existing values, stages and checks stay
        intact.
      </P>
      {fields.map(
        (k) =>
          preset.body[k] && (
            <B
              key={k}
              title={
                k +
                " · " +
                preset.body[k] +
                (target.body[k] ? " · keeping " + target.body[k] : "")
              }
              disabled={!!target.body[k]}
              active={selected.includes(k)}
              selected={selected.includes(k)}
              on={() => choose(toggle(selected, k))}
            />
          ),
      )}
      <Label>Optional checks · {zone()}</Label>
      <P>
        Times are fixed once confirmed. Repeated local times use the first
        occurrence. Skipped times are unavailable.
      </P>
      {times.map((v, i) => {
        const title = preset.body[("step" + (i + 1)) as keyof Body],
          duplicate = rows.some(
            (r) =>
              r.kind === "task" &&
              r.parent === target.id &&
              r.body.status === "open" &&
              r.body.title === title,
          );
        return title ? (
          <Card key={i}>
            <B
              title={
                (duplicate
                  ? "Already open · "
                  : enabled.includes(i)
                    ? "Include · "
                    : "Skip · ") + title
              }
              disabled={duplicate}
              active={enabled.includes(i)}
              selected={enabled.includes(i)}
              on={() => enable(toggle(enabled, i))}
            />
            {enabled.includes(i) && (
              <>
                <Field
                  label="YYYY-MM-DD HH:mm"
                  v={v}
                  set={(x) => edit(times.map((t, j) => (j === i ? x : t)))}
                />
                <P>
                  {!instant(v)
                    ? "Enter a valid local time."
                    : Date.parse(instant(v)) <= now
                      ? "Choose a future time."
                      : Date.parse(instant(v)) >= now + 366 * 86400000
                        ? "Choose a time within 366 days."
                        : instant(v)}
                </P>
              </>
            )}
          </Card>
        ) : null;
      })}
      <B
        active
        disabled={
          (!selected.length && !checks.length) ||
          checks.some(
            (c) =>
              !c.due ||
              Date.parse(c.due) <= now ||
              Date.parse(c.due) >= now + 366 * 86400000,
          )
        }
        title={
          "Confirm " +
          selected.length +
          " fields and " +
          checks.length +
          " checks"
        }
        on={() => {
          if (submitted.current) return;
          try {
            s.enqueueApply({
              id: target.id,
              rev: target.rev,
              kind: "piece",
              op: randomUUID(),
              apply: {
                id: preset.id,
                rev: preset.rev,
                fields: selected,
                checks,
              },
            });
            submitted.current = true;
            done();
          } catch {
            Alert.alert("Unable to queue. Check device storage.");
          }
        }}
      />
      <P>
        Queued changes require Pro and current copies of both records at sync.
      </P>
    </Card>
  );
}

export function Insights({
  s,
  rows,
  now,
}: {
  s: Session;
  rows: Row[];
  now: number;
}) {
  const [filters, set] = useState<Body>({}),
    [period, range] = useState("All"),
    [ids, pick] = useState<string[]>([]),
    [limit, more] = useState(12),
    [pair, compare] = useState("Forming → Trimming");
  const matches = history(rows, filters, Number(period) || 0, now);
  const [from, to] = pair.split(" → "),
    stats = intervals(rows, matches, from, to, now);
  const selected = matches.filter((r) => ids.includes(r.id));
  const outcomes = ["Success", "Mixed", "Failure", "Unknown"];
  return (
    <>
      <H>Studio history</H>
      <Card>
        <Label>Pieces & experiments · days since creation</Label>
        <Choice
          values={["All", "30", "90", "365"]}
          value={period}
          set={range}
        />
        {fields.map((k) => (
          <Field
            key={k}
            label={k}
            v={filters[k]}
            set={(v) => set({ ...filters, [k]: v })}
          />
        ))}
        <Choice
          values={["Any", ...outcomes]}
          value={filters.outcome || "Any"}
          set={(v) => set({ ...filters, outcome: v === "Any" ? "" : v })}
        />
        <H>{matches.length} results</H>
        <P>
          {outcomes
            .map(
              (o) => o + " " + matches.filter((r) => outcomeOf(r) === o).length,
            )
            .join(" · ")}
        </P>
        <Choice
          value={pair}
          set={compare}
          values={[
            "Forming → Trimming",
            "Forming → Leather-hard check",
            "Drying → Bone-dry check",
            "Glazing → Glaze firing",
          ]}
        />
        <P>
          {stats.n} adjacent stage pairs ·{" "}
          {stats.summary || "Need at least three observations"}
        </P>
        <P>
          Recorded stage changes, 1 hour to 90 days. Excludes repeated endpoints
          and failed or abandoned work. Includes archives. Sync delays can
          distort timing. Check in person.
        </P>
      </Card>
      <Label>Compare up to four · {selected.length} visible</Label>
      {ids.length > selected.length && (
        <P>
          {ids.length - selected.length} selected outside these results. Clear
          selection to start again.
        </P>
      )}
      <B title="Clear selection" on={() => pick([])} />
      {matches.slice(0, limit).map((r) => (
        <B
          key={r.id}
          active={ids.includes(r.id)}
          disabled={ids.length >= 4 && !ids.includes(r.id)}
          title={r.body.title + " · " + outcomeOf(r)}
          on={() => pick(toggle(ids, r.id))}
        />
      ))}
      {matches.length > limit && (
        <B title="More results" on={() => more(limit + 12)} />
      )}
      {selected.map((r) => (
        <Card key={r.id}>
          <H>{r.body.title}</H>
          <Label>
            {r.kind} · {new Date(r.created).toLocaleDateString()}
          </Label>
          {r.media
            .filter((a) => !a.video)
            .slice(0, 2)
            .map((a) => (
              <Media s={s} a={a} key={a.id} />
            ))}
          {(
            [
              ...fields,
              "application",
              "cone",
              "atmosphere",
              "stage",
              "dimensions",
              "weight",
              "note",
              "outcome",
              "result",
              "failures",
              "lesson",
            ] as const
          ).map((k) => (
            <P key={k}>
              {k} ·{" "}
              {(k === "weight" ? normalizeWeight(r.body.weight) : r.body[k]) ||
                "—"}
            </P>
          ))}
        </Card>
      ))}
    </>
  );
}

export function Nudge({
  s,
  rows,
  now,
}: {
  s: Session;
  rows: Row[];
  now: number;
}) {
  const [hidden, hide] = useState(() => s.read("historyDismiss", ""));
  const piece = rows.find(
    (r) =>
      r.kind === "piece" &&
      r.body.stage === "Forming" &&
      r.body.technique &&
      r.body.archive !== "yes",
  );
  if (!piece || piece.since === hidden) return null;
  const stats = intervals(
    rows,
    rows.filter(
      (r) => r.id !== piece.id && r.body.technique === piece.body.technique,
    ),
    "Forming",
    "Leather-hard check",
    now,
  );
  if (!stats.summary) return null;
  return (
    <Card>
      <Label>
        {piece.body.title} · {piece.body.technique}
      </Label>
      <P>
        You recorded {stats.n} checks after forming · {stats.summary}. Timing
        varies. Check in person.
      </P>
      <B
        title="Dismiss history"
        on={() => {
          hide(piece.since);
          try {
            s.write("historyDismiss", piece.since);
          } catch {
            Alert.alert("Dismissed for this visit only.");
          }
        }}
      />
    </Card>
  );
}

export function Story({
  s,
  rows,
  target,
}: {
  s: Session;
  rows: Row[];
  target: Row;
}) {
  const [title, set] = useState(""),
    [photos, pick] = useState<Types["Story"]["photos"]>([]),
    [uri, preview] = useState(""),
    [busy, wait] = useState(false),
    [limit, more] = useState(6);
  const sharing = useRef(false),
    file = useRef<File | null>(null),
    request = useRef<AbortController | null>(null);
  const options = rows
    .filter(
      (r) =>
        r.id === target.id || (r.parent === target.id && r.kind === "entry"),
    )
    .sort((a, b) => a.created.localeCompare(b.created))
    .flatMap((r) => r.media.filter((a) => !a.video).map((a) => ({ a, r })));
  function clear() {
    request.current?.abort();
    request.current = null;
    try {
      if (file.current?.exists) file.current.delete();
    } catch {
      Alert.alert("Clear the device cache before sharing this device.");
    }
    file.current = null;
    preview("");
    wait(false);
  }
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background" && !sharing.current) clear();
    });
    return () => {
      sub.remove();
      clear();
    };
  }, []);
  async function render() {
    if (request.current) return;
    const ctl = new AbortController();
    request.current = ctl;
    wait(true);
    try {
      const data = await s.request(
        "/v1/story",
        "post",
        { title, photos },
        {},
        false,
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      s.guard();
      if (s.mediaUnavailable) throw Error();
      const dir = new Directory(Paths.cache, s.scope, "member");
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const f = new File(dir, randomUUID() + ".jpg");
      file.current = f;
      await f.write(data);
      if (ctl.signal.aborted || s.stop.signal.aborted) {
        if (f.exists) f.delete();
        return;
      }
      preview(f.uri);
      wait(false);
    } catch (e) {
      if (!ctl.signal.aborted) {
        clear();
        Alert.alert("Unable to preview", reason(e));
      }
    }
  }
  async function share() {
    if (sharing.current || !file.current || file.current.uri !== uri || busy)
      return;
    sharing.current = true;
    try {
      s.guard();
      wait(true);
      await Sharing.shareAsync(uri, { mimeType: "image/jpeg" });
    } catch {
      Alert.alert("Could not share");
    } finally {
      sharing.current = false;
      clear();
    }
  }
  return (
    <>
      <H>Private story</H>
      {uri ? (
        <Card>
          <Image
            accessibilityLabel="Exact story preview"
            source={{ uri }}
            resizeMode="contain"
            style={{
              width: "100%",
              aspectRatio: 768 / (132 + 460 * photos.length),
            }}
          />
          <P>
            Only this image leaves Clayday. External copies cannot be recalled.
          </P>
          <B
            title="Share image"
            disabled={busy}
            on={() =>
              ask(
                "Open the share sheet?",
                "Check photos for personal details.",
                () => void share(),
                "Share",
              )
            }
          />
          <B title="Discard preview" disabled={busy} on={clear} />
        </Card>
      ) : (
        <>
          <P>
            Choose up to three stills in the order you want them to appear. No
            notes or dates are added. No community post is created.
          </P>
          <Field
            label="Title · up to 48 plain English characters"
            v={title}
            set={set}
          />
          {!options.length && <P>Add a still photo first.</P>}
          {options.slice(0, limit).map(({ a, r }) => {
            const n = photos.findIndex((p) => p.photo === a.id);
            return (
              <Card key={a.id}>
                <Media a={a} s={s} small />
                <B
                  active={n >= 0}
                  selected={n >= 0}
                  disabled={busy || (n < 0 && photos.length >= 3)}
                  title={
                    n >= 0
                      ? "Selected " + (n + 1) + " · remove"
                      : "Include photo"
                  }
                  on={() =>
                    pick(
                      n >= 0
                        ? photos.filter((p) => p.photo !== a.id)
                        : [...photos, { id: r.id, rev: r.rev, photo: a.id }],
                    )
                  }
                />
              </Card>
            );
          })}
          {options.length > limit && (
            <B title="More photos" on={() => more(limit + 6)} />
          )}
          <B
            title={busy ? "Rendering…" : "Preview story"}
            disabled={
              busy ||
              !photos.length ||
              !title.trim() ||
              !/^[ -~]{1,48}$/.test(title)
            }
            on={() => void render()}
          />
          {busy && <B title="Cancel preview" on={clear} />}
        </>
      )}
    </>
  );
}
