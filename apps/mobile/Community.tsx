import React, { useState, useEffect, useCallback } from "react";
import {
  Alert,
  AppState,
  BackHandler,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { randomUUID as uuid } from "expo-crypto";
import {
  Page,
  B,
  H,
  P,
  Label,
  Card,
  RowBox,
  Field,
  Choice,
  ask,
  styles,
} from "./ui";
import { Session, reason, Fault } from "./session";
import { Media, attach } from "./Media";
import { CommunityMedia } from "./CommunityMedia";
import { steps, submission, toggleSource } from "./selection";
import type { Types, Row, Draft } from "./model";

type Pub = Types["Publication"];
type Query = Types["Discovery"];
type Change = Types["SocialChange"];
type Snapshot = Types["Snapshot"];
type SocialDraft = Draft & {
  change: Change;
  submitted?: boolean;
  original?: Pub;
};
const key = "socialDraft";
const filters = [
  "type",
  "technique",
  "clay",
  "glaze",
  "cone",
  "outcome",
] as const;
const attributes = [...filters, "atmosphere", "failures", "lesson"] as const;

const views = {
  explore: "Explore",
  following: "Following",
  saved: "Saved",
  makers: "Makers",
  mine: "My work",
  blocked: "Blocked",
};
function draft(action: Change["action"], item?: Pub, r?: Row): SocialDraft {
  return {
    id: uuid(),
    rev: 0,
    files: [],
    kind: "piece",
    body: {},
    parent: r?.id || "",
    original: item,
    change: {
      action,
      id: item?.id,
      handle: item?.handle,
      rev: item?.rev || 0,
      op: uuid(),
      snapshot: { ...item?.snapshot },
      sources: r ? [{ id: r.id, rev: r.rev, media: [] }] : [],
      reason: item?.kind === "profile" ? "keep" : undefined,
    },
  };
}
export function startProcess(s: Session, r: Row) {
  if (s.read(key, null)) {
    Alert.alert(
      "Draft already open",
      "Finish or discard the community draft before choosing another piece.",
    );
    return;
  }
  try {
    s.write(key, draft("post", undefined, r));
  } catch {
    Alert.alert("Cannot start draft", "Check device storage and try again.");
  }
}
function Story({ data }: { data: Snapshot }) {
  return (
    <>
      {data.name && <H>{data.name}</H>}
      {data.bio && <P>{data.bio}</P>}
      {data.caption && <P>{data.caption}</P>}
      {attributes.map((k) =>
        data[k] ? (
          <P key={k}>
            <Label>{k.toUpperCase()} </Label>
            {data[k]}
          </P>
        ) : null,
      )}
      {steps.map((k, i) =>
        data[k] ? (
          <View key={k}>
            <Label>STEP {i + 1}</Label>
            <P>{data[k]}</P>
          </View>
        ) : null,
      )}
    </>
  );
}
export default function Community(
  props: React.ComponentProps<typeof MemberScreen>,
) {
  const [waiting, setWaiting] = useState(() => props.s.socialTask);
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const done = () => {
      if (live) setWaiting(undefined);
    };
    void waiting.then(done, done);
    return () => {
      live = false;
    };
  }, [waiting]);
  return waiting ? (
    <Page footer={props.footer}>
      <P>Finishing your last action…</P>
    </Page>
  ) : (
    <MemberScreen {...props} />
  );
}
function MemberScreen({
  s,
  rows,
  footer,
  settings,
  support,
}: {
  s: Session;
  rows: Row[];
  footer: React.ReactNode;
  settings: () => void;
  support: () => void;
}) {
  const [route, navigate] = useState<Query>({ view: "mine" }),
    [history, stack] = useState<Query[]>([]),
    [page, show] = useState<Types["Community"]>(),
    [focus, select] = useState<Pub>(),
    [message, say] = useState(""),
    [busy, wait] = useState(false),
    [query, search] = useState(""),
    [filter, choose] = useState<Query["filter"]>(),
    [value, match] = useState(""),
    [current, setDraft] = useState<SocialDraft | null>(() => s.read(key, null)),
    [editing, edit] = useState(!!current),
    [preview, review] = useState(false),
    [comment, write] = useState(""),
    [report, flag] = useState<Pub>(),
    [issue, setIssue] = useState("abuse"),
    [refresh, reload] = useState(0),
    [active, foreground] = useState(true),
    [version, bump] = useState(0),
    [eventPage, eventsPage] = useState(0),
    [gallery, expand] = useState(""),
    [album, openAlbum] = useState("");
  const [visible, setVisible] = useState<string[]>([]);
  const visibility = useCallback(
    ({ viewableItems }: { viewableItems: readonly { item: Pub }[] }) => {
      setVisible(viewableItems.map((v) => v.item.id));
    },
    [],
  );
  const invalidate = useCallback((message: string) => {
    show(undefined);
    select(undefined);
    flag(undefined);
    say(message);
  }, []);
  const entries = rows
    .filter((x) => x.parent === current?.parent && x.kind === "entry")
    .sort(
      (a, b) =>
        Date.parse(a.body.event || a.created) -
        Date.parse(b.body.event || b.created),
    );
  const self = page?.self,
    ready = self?.state === "live" && page?.posting;
  const profile = current?.change.action === "profile";
  const composing = editing && current;
  const root = rows.find((r) => r.id === current?.parent);
  const snapshot = current?.change.snapshot || {};
  const sources = current?.change.sources || [];
  const files = sources.flatMap((x) =>
    x.media.map((id) =>
      rows.find((r) => r.id === x.id)?.media.find((a) => a.id === id),
    ),
  );
  const fields = (patch: Snapshot) =>
    change({ snapshot: { ...snapshot, ...patch } });
  function persist(d: SocialDraft | null) {
    try {
      s.write(key, d);
      setDraft(d);
      return true;
    } catch {
      say("Cannot save. Check device storage.");
      return false;
    }
  }
  function change(patch: Partial<Change>) {
    if (current && !current.submitted)
      persist({ ...current, change: { ...current.change, ...patch } });
  }
  function clear(d: SocialDraft) {
    try {
      const parked = s.read<SocialDraft | null>("parked", null);
      if (s.read<SocialDraft | null>(key, null)?.id !== d.id) return false;
      s.swapSocialDraft(parked, null);
      setDraft(parked);
    } catch {
      say("Could not close draft. Check storage and My work before retrying.");
      return false;
    }
    edit(false);
    review(false);
    try {
      for (const a of d.files) {
        const f = s.file(a.id);
        if (f.exists) f.delete();
      }
    } catch {
      Alert.alert(
        "Local files remain",
        "Clear app data before sharing this device.",
      );
    }
    return true;
  }
  function open(d: SocialDraft) {
    eventsPage(0);
    expand("");
    if (!current) {
      if (!persist(d)) return;
    } else if (
      current.change.action !== d.change.action ||
      current.change.id !== d.change.id
    ) {
      say("Finish your other draft first, or discard it.");
      return;
    }
    edit(true);
    review(false);
    say("");
  }
  function go(q: Query, push = false) {
    stack(push ? [...history.slice(-8), route] : []);
    navigate(q);
    show(undefined);
    select(undefined);
    flag(undefined);
    say("");
    write("");
    edit(false);
    review(false);
  }
  function back() {
    if (busy) return true;
    if (report) flag(undefined);
    else if (preview) review(false);
    else if (editing) edit(false);
    else if (history.length) {
      go(history.at(-1)!);
      stack(history.slice(0, -1));
    } else return false;
    return true;
  }
  useEffect(() => {
    const b = BackHandler.addEventListener("hardwareBackPress", back);
    return () => b.remove();
  });
  useEffect(() => {
    const sub = AppState.addEventListener("change", (v) => {
      foreground(v === "active");
      if (v !== "active") {
        show(undefined);
        select(undefined);
        flag(undefined);
      }
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const fetchPage = (q: Query) =>
      s.request("/v1/community/query", "post", q, {}, false, controller.signal);
    async function load() {
      const extra =
        route.view === "detail"
          ? "comments"
          : route.view === "profile"
            ? "posts"
            : null;
      const data = await fetchPage(
        extra ? { ...route, before: undefined } : route,
      );
      const children =
        extra && data.items.length
          ? await fetchPage({ ...route, view: extra })
          : undefined;
      if (controller.signal.aborted) return;
      if (route.view === "detail" && data.items[0]) {
        const prior = s.read<Change | null>("pendingComment", null);
        if (prior && prior.id === route.id && prior.rev === data.items[0].rev)
          write((v) => v || prior.snapshot?.caption || "");
      }
      select(extra ? data.items[0] : undefined);
      show(children || data);
      bump((x) => x + 1);
    }
    load().catch((e) => {
      if (!controller.signal.aborted) {
        show(undefined);
        select(undefined);
        say(reason(e));
      }
    });
    return () => controller.abort();
  }, [s, route, refresh, active]);
  // Expire rendered member data even if the app stays open offline.
  // Refresh is explicit to avoid polling and background media charges.
  useEffect(() => {
    if (!page || route.view === "mine" || route.view === "blocked") return;
    const timer = setTimeout(() => {
      show(undefined);
      select(undefined);
      flag(undefined);
      say("Refresh to check that this work is still available.");
    }, 120000);
    return () => clearTimeout(timer);
  }, [page, route.view]);
  async function run(fn: () => Promise<void>) {
    if (s.socialTask) return;
    wait(true);
    say("");
    try {
      await s.runSocial(fn);
    } catch (e) {
      if (!(e instanceof Fault) || [401, 403, 404, 409, 503].includes(e.code)) {
        show(undefined);
        select(undefined);
        flag(undefined);
      }
      say(reason(e));
    } finally {
      wait(false);
    }
  }
  const send = (c: Change) => s.request("/v1/community/change", "post", c);
  function act(action: Change["action"], p?: Pub, extra: Partial<Change> = {}) {
    return run(async () => {
      const request: Change = {
        action,
        op: uuid(),
        id: p?.id,
        rev: p?.rev || 0,
        ...extra,
      };
      if (action === "comment") {
        const prior = s.read<Change | null>("pendingComment", null);
        if (
          prior &&
          prior.id === request.id &&
          prior.rev === request.rev &&
          prior.snapshot?.caption === request.snapshot?.caption
        )
          request.op = prior.op;
        s.write("pendingComment", request);
      }
      await send(request);
      if (action === "comment") s.write("pendingComment", null);
      flag(undefined);
      if (action === "block" || action === "withdraw" || action === "delete")
        go({ view: "mine" });
      else {
        show(undefined);
        select(undefined);
        reload((n) => n + 1);
      }
      say(
        action === "comment"
          ? "Comment waiting for review."
          : action === "report"
            ? "Report received. You can also block this maker."
            : "Updated.",
      );
      if (action === "comment") write("");
    });
  }
  async function submit(d: SocialDraft) {
    const c = submission(d.change, d.files, files, d.submitted);
    if (!persist({ ...d, change: c, submitted: true })) return;
    let sending = false;
    try {
      for (const a of d.files)
        await s.request(
          "/v1/community/stage",
          "post",
          s.file(a.id),
          { "X-Clayday-id": a.id },
          a.video,
        );
      sending = true;
      await send(c);
    } catch (e) {
      if (
        e instanceof Fault &&
        (!d.submitted || sending) &&
        ([404, 409, 413, 422, 507].includes(e.code) ||
          (!d.submitted && e.code < 500))
      )
        persist({ ...d, submitted: false });
      throw e;
    }
    if (!clear(d)) return;
    go({ view: "mine" });
    say("Submitted for review. Only you and reviewers can see it for now.");
  }
  function pin(r: Row, id?: string) {
    if (current) change(toggleSource(current.change, r, id));
  }
  function pickMedia(r: Row) {
    if (!r.media.length) return null;
    if (gallery !== r.id)
      return (
        <B
          title={"Choose from " + r.media.length + " attachments"}
          on={() => expand(r.id)}
        />
      );
    return r.media.map((a) => (
      <View key={a.id}>
        <Media key={a.id} s={s} a={a} small />
        <B
          title={
            files.some((f) => f?.id === a.id)
              ? "Remove from post"
              : "Include in post"
          }
          disabled={
            files.length + (current?.files.length || 0) >= 10 &&
            !files.some((f) => f?.id === a.id)
          }
          on={() => pin(r, a.id)}
        />
      </View>
    ));
  }
  function composer(d: SocialDraft) {
    const editingPost = d.change.action === "edit";
    const stale =
      sources.some(
        (x) => !rows.some((r) => r.id === x.id && r.rev === x.rev),
      ) || files.includes(undefined);
    const selection = [...files, ...d.files].filter((a) => !!a);
    const cover =
      selection.find((a) => a.id === d.change.cover) || selection[0];
    const checking = preview || d.submitted;
    const blockedClip = selection.some((a) => a.video) && page && !page.clips;
    const normalized = Object.fromEntries(
      Object.entries(snapshot).map(([k, v]) => [k, v?.trim()]),
    );
    return (
      <Card>
        <H>
          {checking
            ? "Member preview"
            : profile
              ? "Maker profile"
              : editingPost
                ? "Revise your post"
                : "Share a process"}
        </H>
        <P>
          Signed-in members can keep copies. Changes in your private journal
          won’t update a post. Check photos for faces and location clues. Clips
          are silent.
        </P>
        {checking ? (
          <>
            <Label>@{profile ? d.change.handle?.trim() : self?.handle}</Label>
            <Story data={normalized} />
            {selection
              .sort((a, b) => (a === cover ? -1 : b === cover ? 1 : 0))
              .map((a, i) => (
                <View key={a.id}>
                  <Label>
                    {i === 0 ? "COVER" : "PHOTO OR CLIP " + (i + 1)}
                  </Label>
                  {sources
                    .slice(1)
                    .map((source, idx) =>
                      source.media.includes(a.id) ? (
                        <Label key={source.id}>STEP {idx + 1}</Label>
                      ) : null,
                    )}
                  <Media s={s} a={a} local={d.files.includes(a)} />
                  {i > 0 && !d.submitted && (
                    <B
                      title="Use as cover"
                      on={() => change({ cover: a.id })}
                    />
                  )}
                </View>
              ))}
            {(editingPost || d.change.reason === "keep") &&
              d.original?.media.map((a) => (
                <CommunityMedia detail key={a.id} s={s} a={a} />
              ))}
          </>
        ) : profile ? (
          <>
            {d.original ? (
              <Label>@{d.original.handle} · permanent</Label>
            ) : (
              <Field
                label="Permanent handle · 3–24 letters, numbers or _"
                v={d.change.handle}
                set={(handle) => change({ handle: handle.toLowerCase() })}
              />
            )}
            <Field
              label="Display name"
              v={snapshot.name}
              set={(name) => fields({ name })}
            />
            <Field
              label="Bio"
              v={snapshot.bio}
              set={(bio) => fields({ bio })}
              multi
            />
            {d.original?.media.length === 1 && d.change.reason === "keep" && (
              <B
                title="Remove avatar"
                on={() => change({ reason: "remove" })}
              />
            )}
          </>
        ) : (
          <>
            <Field
              label="Caption"
              multi
              v={snapshot.caption}
              set={(caption) => fields({ caption })}
            />
            {root && (
              <>
                <Label>PRIVATE SOURCE · {root.body.title}</Label>
                <P>
                  Choose individual details. Review and edit each one below. The
                  first image is the cover.
                </P>
                <RowBox>
                  {attributes.map((k) =>
                    root.body[k] ? (
                      <B
                        key={k}
                        title={(snapshot[k] ? "Clear " : "Copy ") + k}
                        on={() =>
                          fields({ [k]: snapshot[k] ? "" : root.body[k] })
                        }
                      />
                    ) : null,
                  )}
                </RowBox>
                {pickMedia(root)}
                {entries.length > 12 && (
                  <RowBox>
                    <B
                      title="Earlier steps"
                      disabled={!eventPage}
                      on={() => eventsPage(eventPage - 1)}
                    />
                    <B
                      title="Later steps"
                      disabled={12 * (eventPage + 1) >= entries.length}
                      on={() => eventsPage(eventPage + 1)}
                    />
                  </RowBox>
                )}
                {entries
                  .slice(12 * eventPage, 12 * (eventPage + 1))
                  .map((r) => {
                    const idx = sources.findIndex((x) => x.id === r.id);
                    return (
                      <View key={r.id}>
                        <B
                          active={idx > 0}
                          selected={idx > 0}
                          title={
                            (idx > 0 ? "Remove " : "Include ") +
                            (r.body.stage ||
                              r.body.note?.slice(0, 32) ||
                              "Observation")
                          }
                          disabled={idx < 0 && sources.length >= 7}
                          on={() => pin(r)}
                        />
                        {idx > 0 && (
                          <>
                            {pickMedia(r)}
                            <Field
                              label={"Public step " + idx}
                              v={snapshot[steps[idx - 1]]}
                              set={(v) => fields({ [steps[idx - 1]]: v })}
                            />
                          </>
                        )}
                      </View>
                    );
                  })}
              </>
            )}
            {attributes.map((k) => (
              <Field
                key={k}
                label={k}
                v={snapshot[k]}
                set={(v) => fields({ [k]: v })}
              />
            ))}
          </>
        )}
        {!checking &&
          editingPost &&
          steps.map((k, i) =>
            snapshot[k] !== undefined ? (
              <Field
                key={k}
                label={"Public step " + (i + 1)}
                v={snapshot[k]}
                set={(v) => fields({ [k]: v })}
                multi
              />
            ) : null,
          )}
        {blockedClip && (
          <P>Community clips are paused. Remove the clip or keep this draft.</P>
        )}
        {!checking &&
          d.files.map((a) => (
            <View key={a.id}>
              <Media s={s} a={a} local />
              {!checking && (
                <B
                  title="Remove selection"
                  on={() => {
                    if (
                      persist({ ...d, files: d.files.filter((x) => x !== a) })
                    )
                      s.file(a.id).delete();
                  }}
                />
              )}
            </View>
          ))}
        {!checking &&
          !editingPost &&
          d.files.length + files.length < (profile ? 1 : 10) && (
            <RowBox>
              {(["Library", "Recover"] as const).map((source) =>
                source === "Recover" && Platform.OS !== "android" ? null : (
                  <B
                    key={source}
                    disabled={busy}
                    title={
                      source === "Recover"
                        ? "Recover interrupted picker"
                        : profile
                          ? "Choose avatar"
                          : "Add photos or clip"
                    }
                    on={() =>
                      run(() =>
                        attach(
                          s,
                          d,
                          (x) => {
                            const next = x as SocialDraft;
                            return persist({
                              ...next,
                              change: {
                                ...next.change,
                                reason: profile ? "replace" : undefined,
                              },
                            });
                          },
                          source,
                          key,
                          profile ? 1 : 10 - files.length,
                          profile || !page?.clips,
                        ),
                      )
                    }
                  />
                ),
              )}
            </RowBox>
          )}
        {stale && (
          <P>
            The source changed. Keep a copy of your text before discarding and
            reselecting from the latest journal.
          </P>
        )}
        {editingPost && (
          <P>
            Revising hides the old post and clears its comments, likes and
            saves.
          </P>
        )}
        {d.submitted && (
          <P>
            Confirmation interrupted. Retry the same submission or check My work
            before discarding.
          </P>
        )}
        {!profile && !ready && (
          <P>
            Choose Keep draft, then open My work to join or check your profile
            review.
          </P>
        )}
        {checking ? (
          <B
            title={
              d.submitted ? "Retry submission" : "Confirm for member review"
            }
            active
            disabled={
              busy ||
              (!d.submitted &&
                (stale ||
                  !!blockedClip ||
                  !page?.posting ||
                  (!profile && !ready)))
            }
            on={() => run(() => submit(d))}
          />
        ) : (
          <B
            active
            title="Preview"
            disabled={busy || (!profile && !snapshot.caption?.trim())}
            on={() => review(true)}
          />
        )}
        <RowBox>
          <B
            title={preview && !d.submitted ? "Back to editing" : "Keep draft"}
            disabled={busy}
            on={() => {
              if (preview && !d.submitted) review(false);
              else edit(false);
            }}
          />
          <B
            title="Discard draft"
            danger
            disabled={busy}
            on={() =>
              ask(
                "Discard draft?",
                "Local selections will be lost. Submitted work stays in My work.",
                () => clear(d),
                "Discard",
              )
            }
          />
        </RowBox>
      </Card>
    );
  }
  function item(p: Pub, detail = false) {
    const maker = p.kind === "profile",
      post = p.kind === "post",
      main = detail || route.view === "mine";
    const toggle = (
      on: boolean,
      add: Change["action"],
      remove: Change["action"],
      title: string,
    ) => (
      <B
        active={on}
        selected={on}
        disabled={busy}
        title={title}
        on={() => act(on ? remove : add, p)}
      />
    );
    return (
      <Card>
        <RowBox>
          {maker && detail ? (
            <H>@{p.handle}</H>
          ) : (
            <B
              title={"@" + p.handle}
              on={() => go({ view: "profile", id: p.author }, true)}
            />
          )}
          {maker && (
            <Label>
              {p.followers} followers · {p.follows} following
            </Label>
          )}
          {p.mine && (
            <Label>
              {p.state.toUpperCase()} · Revision {p.rev}
            </Label>
          )}
          {p.mine && p.state === "hidden" && (
            <P>
              Reviewers hid this submission. Contact Help &amp; appeals for
              details or to request another review.
            </P>
          )}
        </RowBox>
        {(detail || visible.includes(p.id) ? p.media : [])
          .slice(0, detail || album === p.id ? p.media.length : 1)
          .map((a) => (
            <View key={version + a.id}>
              {main && a.step > 0 && <Label>STEP {a.step}</Label>}
              {a.video && !page?.clips && !p.mine ? (
                <P>Clip playback paused.</P>
              ) : (
                <CommunityMedia
                  a={a}
                  s={s}
                  detail={main}
                  own={p.mine}
                  invalidate={p.mine ? undefined : invalidate}
                  share={
                    p.mine &&
                    p.state === "live" &&
                    post &&
                    page?.open &&
                    self?.state === "live"
                  }
                />
              )}
            </View>
          ))}
        {!detail && p.media.length > 0 && !visible.includes(p.id) && (
          <View style={styles.image} />
        )}
        {main && !detail && p.media.length > 1 && (
          <B
            title={
              album === p.id
                ? "Show cover"
                : "View all " + p.media.length + " files"
            }
            on={() => openAlbum(album === p.id ? "" : p.id)}
          />
        )}
        {main || p.kind === "comment" ? (
          <Story data={p.snapshot} />
        ) : (
          <>
            <P>
              {(
                p.snapshot.caption ||
                p.snapshot.name ||
                p.snapshot.bio ||
                ""
              ).slice(0, 180)}
            </P>
            <Label>
              {[p.snapshot.type, p.snapshot.technique, p.snapshot.outcome]
                .filter(Boolean)
                .join("  ·  ")}
            </Label>
          </>
        )}
        {post && (
          <RowBox>
            {!detail && p.state === "live" && (
              <B
                title={"Process · " + p.comments + " comments"}
                on={() => go({ view: "detail", id: p.id }, true)}
              />
            )}
            {ready && p.state === "live" && (
              <>
                {toggle(
                  p.liked,
                  "like",
                  "unlike",
                  (p.liked ? "Unlike" : "Like") + " · " + p.likes,
                )}
                {toggle(
                  p.saved,
                  "save",
                  "unsave",
                  p.saved ? "Unsave" : "Save inspiration",
                )}
              </>
            )}
          </RowBox>
        )}
        {maker &&
          ready &&
          !p.mine &&
          toggle(
            p.following,
            "follow",
            "unfollow",
            p.following ? "Unfollow" : "Follow",
          )}
        {!p.mine ? (
          <RowBox>
            <B
              danger
              title="Report"
              label={"Report " + p.kind + " by @" + p.handle}
              on={() => flag(p)}
            />
            <B
              danger
              title="Block"
              label={"Block @" + p.handle}
              on={() =>
                ask(
                  "Block @" + p.handle + "?",
                  "Neither of you will see the other’s work. Connections are removed.",
                  () =>
                    run(async () => {
                      await send({
                        op: uuid(),
                        action: "block",
                        id: p.author,
                        rev: p.authorRev,
                      });
                      go({ view: "mine" });
                      say("Maker blocked.");
                    }),
                  "Block",
                )
              }
            />
          </RowBox>
        ) : (
          main && (
            <RowBox>
              {p.kind !== "comment" && p.state !== "pending" && (
                <B
                  title={maker ? "Edit profile" : "Edit post"}
                  on={() => open(draft(maker ? "profile" : "edit", p))}
                />
              )}
              {p.kind !== "comment" && p.state !== "withdrawn" && (
                <B
                  title={maker ? "Deactivate" : "Unpublish"}
                  on={() =>
                    ask(
                      "Withdraw from members?",
                      maker
                        ? "Followers are removed. Your profile and work disappear. Approving a new profile revision will show your previous live work again."
                        : "This copy stays private in My work. Comments, saves and likes will be cleared.",
                      () => act("withdraw", p),
                      "Withdraw",
                    )
                  }
                />
              )}
              {!maker && (
                <B
                  danger
                  title={post ? "Delete post" : "Delete comment"}
                  on={() =>
                    ask(
                      "Delete permanently?",
                      "The public copy and its thread will be removed. Your journal stays private.",
                      () => act("delete", p),
                    )
                  }
                />
              )}
            </RowBox>
          )
        )}
      </Card>
    );
  }
  const body = (
    <View style={{ gap: 14 }}>
      <RowBox>
        <Label>CLAYDAY / COMMUNITY</Label>
        <B title="Settings" on={settings} />
        <B
          title="Guidelines"
          on={() =>
            Alert.alert(
              "Maker guidelines · version 1",
              "For adults 18 and over. Share work you have permission to post. Respect privacy and copyright. No harassment, hate, explicit material, exploitation, unsafe instructions, spam, links or contact details. Report concerns using Report. Reviewers can hide content and suspend participation. Contact support for urgent issues, deletion and appeals.",
            )
          }
        />
        <B title="Help & appeals" on={support} />
      </RowBox>
      <H>Maker community</H>
      {!composing && !report && !focus && (
        <P>Members see approved submissions. Your journal stays private.</P>
      )}
      {(history.length > 0 || editing || report) && (
        <B title="Back" on={back} />
      )}
      {!!message && <P>{message}</P>}
      {busy && <P>Working…</P>}
      {!page && !message && <P>Connecting…</P>}
      {!page && !!message && (
        <B title="Retry" on={() => reload((n) => n + 1)} />
      )}
      {report ? (
        <Card>
          <H>Report {report.kind}</H>
          <P>
            Only reviewers see your report. Contact support for urgent concerns
            or rights requests.
          </P>
          <Choice
            values={["abuse", "spam", "objectionable", "privacy", "other"]}
            value={issue}
            set={setIssue}
          />
          <B
            active
            title="Submit report"
            disabled={busy}
            on={() => act("report", report, { reason: issue })}
          />
        </Card>
      ) : composing ? (
        composer(composing)
      ) : (
        <>
          <RowBox>
            {Object.entries(views).map(([k, title]) => (
              <B
                key={k}
                active={k === route.view}
                selected={k === route.view}
                title={title}
                on={() => go({ view: k as Query["view"] })}
              />
            ))}
            <B title="Refresh" on={() => go({ ...route, before: undefined })} />
          </RowBox>
          {current && <B title="Resume draft" on={() => edit(true)} />}
          {page && !page.open && (
            <P>
              Community is paused or unavailable. Manage your copies here. Your
              studio stays private.
            </P>
          )}
          {route.view === "mine" && page && (
            <>
              {self ? (
                item(self, true)
              ) : (
                <Card>
                  <H>Make a space of your own</H>
                  <P>
                    Explore without joining. Your journal, private name and
                    location stay separate. Members can keep copies of what you
                    choose to publish.
                  </P>
                </Card>
              )}
              {page.terms !== 1 && page.open && (
                <Card>
                  <Label>TERMS & GUIDELINES · VERSION 1</Label>
                  <P>
                    Adults only. Share your own pottery and respect privacy and
                    copyright. No harassment, hate, explicit material,
                    exploitation, spam, unsafe instructions, links or personal
                    contact details. Report concerns. Reviewers can hide work or
                    suspend participation. Contact support for appeals or
                    deletion.
                  </P>
                  <B
                    title="I’m 18+ and accept"
                    active
                    on={() => act("terms", undefined, { terms: 1 })}
                  />
                </Card>
              )}
              {!self && page.terms === 1 && page.posting && (
                <B
                  title="Create maker profile"
                  on={() => {
                    if (current && current.change.action !== "profile") {
                      try {
                        const next = draft("profile");
                        s.swapSocialDraft(next, current);
                        setDraft(next);
                        edit(true);
                      } catch {
                        say("Cannot save profile draft. Check device storage.");
                      }
                    } else open(draft("profile"));
                  }}
                />
              )}
              {ready && (
                <B title="New post" active on={() => open(draft("post"))} />
              )}
              {self && !ready && (
                <P>
                  Posting requires a reviewed profile and an open review queue.
                </P>
              )}
            </>
          )}
          {["explore", "makers"].includes(route.view) && (
            <Card>
              <Field label="Search process or handle" v={query} set={search} />
              {route.view === "explore" && (
                <>
                  <Choice
                    values={["All", ...filters]}
                    value={filter || "All"}
                    set={(x) =>
                      choose(x === "All" ? undefined : (x as Query["filter"]))
                    }
                  />
                  {!!filter && (
                    <Field label={"Exact " + filter} v={value} set={match} />
                  )}
                </>
              )}
              <B
                title="Search"
                on={() =>
                  go({
                    view: route.view,
                    search: query.trim(),
                    ...(route.view === "explore" && filter && value
                      ? { filter, value: value.trim() }
                      : {}),
                  })
                }
              />
            </Card>
          )}
          {focus && item(focus, true)}
          {focus?.kind === "post" && ready && (
            <Card>
              <Field label="Comment" v={comment} set={write} multi />
              <B
                title="Send for review"
                disabled={busy || !comment.trim()}
                on={() =>
                  act("comment", focus, { snapshot: { caption: comment } })
                }
              />
            </Card>
          )}
          {route.view === "blocked" &&
            page?.edges?.map((e, i) => (
              <B
                key={e.id}
                title={"Unblock maker " + (i + 1)}
                on={() => act("unblock", undefined, { id: e.id })}
              />
            ))}
          {page && !page.items.length && !focus && !page.edges?.length && (
            <P>
              {route.view === "following"
                ? "Follow a maker in Explore to see their latest work."
                : route.view === "blocked"
                  ? "No blocked makers."
                  : route.view === "saved"
                    ? "Use Save inspiration on a process to find it here."
                    : route.view === "mine"
                      ? "No posts yet. Start from a piece or experiment, or tell a story in a new post."
                      : route.view === "detail" || route.view === "profile"
                        ? "This work is unavailable."
                        : "Nothing here yet. Try Explore."}
            </P>
          )}
        </>
      )}
    </View>
  );
  return (
    <SafeAreaView style={styles.page}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {active && (
          <FlatList
            key={
              JSON.stringify(route) +
              String(!!composing) +
              String(preview) +
              String(!!report)
            }
            data={composing || report ? [] : page?.items || []}
            keyboardShouldPersistTaps="handled"
            onViewableItemsChanged={visibility}
            initialNumToRender={3}
            windowSize={3}
            contentContainerStyle={styles.stack}
            ListHeaderComponent={body}
            keyExtractor={(p) => p.id}
            renderItem={({ item: p }) => item(p)}
            ListFooterComponent={
              !composing && !report && page?.items.length === 12 ? (
                <B
                  title="Next page"
                  on={() =>
                    go({ ...route, before: page.items.at(-1)?.cursor }, true)
                  }
                />
              ) : undefined
            }
          />
        )}
      </KeyboardAvoidingView>
      {footer}
    </SafeAreaView>
  );
}
