import React, { useState, useEffect, useRef } from "react";
import { View, Image, Alert } from "react-native";
import { Directory, Paths, File } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { randomUUID as uuid } from "expo-crypto";
import { Player } from "./Media";
import { Session, reason, Fault } from "./session";
import type { Asset } from "./model";
import { B, P, ask, styles } from "./ui";

function temporary(s: Session, name: string) {
  s.guard();
  if (s.mediaUnavailable)
    throw new Fault(503, "Clear device cache before opening community media.");
  const d = new Directory(Paths.cache, s.scope, "member");
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return new File(d, name);
}
export function CommunityMedia({
  s,
  a,
  detail,
  own,
  share,
  invalidate,
}: {
  s: Session;
  a: Asset;
  detail?: boolean;
  own?: boolean;
  share?: boolean;
  invalidate?: (message: string) => void;
}) {
  const [full, setFull] = useState(false),
    [uri, setUri] = useState(""),
    [error, setError] = useState(""),
    [attempt, retry] = useState(0),
    [sharing, setSharing] = useState(false),
    transfer = useRef<AbortController | null>(null);
  useEffect(() => () => transfer.current?.abort(), [s, a.id]);
  useEffect(() => {
    const controller = new AbortController();
    let f: File | undefined;
    async function load() {
      f = temporary(
        s,
        "social-" + uuid() + (full && a.video ? ".mp4" : ".jpg"),
      );
      const data = await s.request(
        "/v1/community/media",
        "get",
        undefined,
        { "X-Clayday-id": a.id, "X-Clayday-thumb": full ? "0" : "1" },
        false,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      await f.write(data);
      if (controller.signal.aborted || s.stop.signal.aborted) purge();
      else setUri(f.uri);
    }
    function purge() {
      try {
        if (f?.exists) f.delete();
      } catch {
        Alert.alert("Clear device cache before sharing this device.");
      }
    }
    load().catch((e) => {
      purge();
      if (controller.signal.aborted) return;
      if (
        invalidate &&
        (!(e instanceof Fault) || [401, 403, 404].includes(e.code))
      )
        invalidate(reason(e));
      else setError(reason(e));
    });
    return () => {
      controller.abort();
      purge();
    };
  }, [s, a.id, a.video, full, attempt, invalidate]);
  async function send(card: boolean) {
    if (transfer.current) return;
    const controller = new AbortController();
    transfer.current = controller;
    setSharing(true);
    let f: File | undefined;
    try {
      f = temporary(s, uuid() + (a.video ? ".mp4" : ".jpg"));
      const data = await s.request(
        card ? "/v1/community/card" : "/v1/community/media",
        "get",
        undefined,
        { "X-Clayday-id": a.id },
        false,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      await f.write(data);
      if (controller.signal.aborted) return;
      s.guard();
      await Sharing.shareAsync(f.uri);
    } catch (e) {
      if (!controller.signal.aborted) Alert.alert("Unable to share", reason(e));
    } finally {
      transfer.current = null;
      setSharing(false);
      try {
        if (f?.exists) f.delete();
      } catch {
        Alert.alert("Clear device cache before sharing this device.");
      }
    }
  }
  return (
    <View style={{ gap: 6 }}>
      {error ? (
        <>
          <P>{error}</P>
          <B
            title="Retry media"
            on={() => {
              setError("");
              retry((n) => n + 1);
            }}
          />
        </>
      ) : !uri ? (
        <P>Loading preview…</P>
      ) : full && a.video ? (
        <Player uri={uri} />
      ) : (
        <Image
          accessible
          accessibilityLabel={
            a.video ? "Silent clip preview" : "Maker photograph"
          }
          style={styles.image}
          resizeMode="contain"
          source={{ uri }}
        />
      )}
      {detail && !full && !!uri && (
        <B
          title={a.video ? "Play silent clip" : "Full photo"}
          on={() => {
            setUri("");
            setFull(true);
          }}
        />
      )}
      {detail && own && (
        <B disabled={sharing} title="Export my file" on={() => send(false)} />
      )}
      {detail && share && !a.video && (
        <B
          disabled={sharing}
          title="Share progress card"
          on={() =>
            ask(
              "Share this photograph and handle?",
              "Recipients outside Clayday may keep copies even after you remove this post.",
              () => send(true),
              "Share",
            )
          }
        />
      )}
    </View>
  );
}
