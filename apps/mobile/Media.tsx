import React, { useEffect, useState } from "react";
import { Image, Alert, View, Platform } from "react-native";
import { File, Paths, Directory } from "expo-file-system";
import { useVideoPlayer, VideoView } from "expo-video";
import * as Sharing from "expo-sharing";
import * as Picker from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { randomUUID as uuid } from "expo-crypto";
import type { Asset, Draft } from "./model";
import { Session, Fault, reason } from "./session";
import { B, RowBox, P, styles, ask, Label, Card } from "./ui";
export function cache(s: Session) {
  const d = new Directory(Paths.cache, s.scope);
  if (!d.exists) d.create({ idempotent: true });
  return d;
}
export function Player({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return <VideoView player={player} style={styles.image} nativeControls />;
}
export function Media({
  s,
  a,
  remove,
  local = false,
  small = false,
}: {
  s: Session;
  a: Asset;
  remove?: () => void;
  local?: boolean;
  small?: boolean;
}) {
  const [uri, setUri] = useState(""),
    [full, setFull] = useState(local),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (local) return s.file(a.id).uri;
      const f = new File(
        cache(s),
        a.id + (full ? (a.video ? ".mp4" : ".jpg") : "-thumb.jpg"),
      );
      if (!f.exists) {
        const bytes = await s.request(
          "/v1/media",
          "get",
          undefined,
          {
            "X-Clayday-id": a.id,
            ...(full ? {} : { "X-Clayday-thumb": "1" }),
          },
          false,
          controller.signal,
        );
        s.guard();
        if (controller.signal.aborted) return "";
        const partial = new File(cache(s), uuid() + ".part");
        try {
          await partial.write(bytes);
          s.guard();
          if (!f.exists) partial.moveSync(f);
        } finally {
          if (partial.exists && partial.uri !== f.uri) partial.delete();
        }
      }
      return f.uri;
    }
    load()
      .then((u) => {
        if (!controller.signal.aborted) setUri(u);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(reason(e));
      });
    return () => {
      controller.abort();
    };
  }, [a.id, a.video, s, full, retry, local]);
  return (
    <View style={{ gap: 6 }}>
      {error ? (
        <>
          <P>{error}</P>
          <B
            title="Retry media"
            on={() => {
              setError("");
              setRetry(retry + 1);
            }}
          />
        </>
      ) : !uri ? (
        <P>Loading…</P>
      ) : full && a.video ? (
        <Player uri={uri} />
      ) : (
        <Image
          accessible
          accessibilityLabel={a.video ? "Clip preview" : "Journal photograph"}
          source={{ uri }}
          resizeMode={full ? "contain" : "cover"}
          style={[styles.image, small && { height: 125 }]}
        />
      )}
      {!small && (
        <RowBox>
          {!full ? (
            <B
              title={a.video ? "Play clip" : "Full photo"}
              on={() => {
                setUri("");
                setFull(true);
              }}
            />
          ) : (
            !local &&
            !!uri && (
              <B
                title="Save a copy"
                on={() =>
                  Sharing.shareAsync(uri).catch(() =>
                    Alert.alert("Sharing unavailable"),
                  )
                }
              />
            )
          )}
          {remove && (
            <B
              danger
              title="Remove"
              on={() =>
                ask(
                  "Remove attachment?",
                  "The journal text stays. Community copies remain until deleted in My work.",
                  remove,
                )
              }
            />
          )}
        </RowBox>
      )}
    </View>
  );
}
export async function attach(
  s: Session,
  d: Draft,
  update: (d: Draft) => boolean,
  source: "Photo" | "Clip" | "Library" | "Recover",
  draftKey = "draft",
  maxFiles = 12,
  stillsOnly = false,
) {
  const options: Picker.ImagePickerOptions = {
    mediaTypes:
      source === "Photo" || stillsOnly
        ? ["images"]
        : source === "Clip"
          ? ["videos"]
          : ["images", "videos"],
    videoQuality: Picker.UIImagePickerControllerQualityType.Medium,
    videoMaxDuration: 30,
    quality: 0.9,
  };
  if (source === "Photo" || source === "Clip") {
    if (!(await Picker.requestCameraPermissionsAsync()).granted)
      throw new Fault(
        422,
        "Camera access denied. Choose Library or save without a photo.",
      );
  }
  s.guard();
  if (Platform.OS === "android") {
    if (source === "Recover") {
      if (!s.ownsPick(d.id))
        throw new Fault(409, "No interrupted capture for this draft.");
    } else {
      // Drain any older native result before binding a new launch.
      await Picker.getPendingResultAsync();
      s.beginPick(d.id);
    }
  }
  const result =
    source === "Recover"
      ? await Picker.getPendingResultAsync()
      : source === "Library"
        ? await Picker.launchImageLibraryAsync({
            ...options,
            allowsMultipleSelection: true,
            selectionLimit: Math.max(1, maxFiles - d.files.length),
          })
        : await Picker.launchCameraAsync(options);
  s.guard();
  if (Platform.OS === "android") {
    if (!s.ownsPick(d.id)) throw new Fault(409, "Capture no longer active.");
    s.write("picker", "");
  }
  if (!result || "code" in result)
    throw new Fault(422, "No file was recovered. Choose it again.");
  if (result.canceled) return;
  for (const a of result.assets) {
    if (d.files.length >= maxFiles)
      throw new Fault(422, "Attachment limit reached.");
    const video = a.type === "video";
    let uri = a.uri;
    if (video) {
      if (stillsOnly) throw new Fault(422, "Choose a photograph.");
      if ((a.duration ?? 0) > 30000)
        throw new Fault(422, "Choose a clip under 30 seconds.");
    } else {
      uri = (
        await manipulateAsync(
          uri,
          Math.max(a.width, a.height) > 2048
            ? [
                {
                  resize:
                    a.width > a.height ? { width: 2048 } : { height: 2048 },
                },
              ]
            : [],
          { format: SaveFormat.JPEG, compress: 0.8 },
        )
      ).uri;
    }
    const f = new File(uri);
    if (f.size > (video ? 25000000 : 5000000))
      throw new Fault(
        413,
        "Use a smaller file. Photos up to 5 MB and clips up to 25 MB.",
      );
    const file = { id: uuid(), video };
    s.guard();
    const destination = s.file(file.id);
    try {
      await f.copy(destination);
      s.guard();
      if (!destination.size || destination.size !== f.size)
        throw new Fault(503, "Incomplete copy. Check device storage.");
    } catch (e) {
      if (destination.exists) destination.delete();
      throw e;
    }
    const latest = s.read<Draft | null>(draftKey, null);
    if (
      s.paused ||
      !latest ||
      latest.id !== d.id ||
      latest.files.length >= maxFiles
    ) {
      s.file(file.id).delete();
      throw new Fault(409, "Draft was closed.");
    }
    d = { ...latest, files: [...latest.files, file] };
    if (!update(d)) {
      destination.delete();
      return;
    }
  }
}
export function BeforeAfter({ files, s }: { files: Asset[]; s: Session }) {
  const [choice, set] = useState([0, 1]);
  return (
    <Card>
      <Label>BEFORE / AFTER</Label>
      <View style={{ flexDirection: "row", gap: 10 }}>
        {["Before", "After"].map((title, i) => {
          const idx = choice[i] % files.length,
            a = files[idx];
          return (
            <View key={title} style={{ flex: 1, gap: 8 }}>
              <Label>
                {title} · {idx + 1}/{files.length}
              </Label>
              <Media key={a.id} s={s} a={a} />
              <B
                title={"Next · " + title}
                on={() =>
                  set(
                    choice.map((n, j) =>
                      i === j ? (n + 1) % files.length : n,
                    ),
                  )
                }
              />
            </View>
          );
        })}
      </View>
    </Card>
  );
}
