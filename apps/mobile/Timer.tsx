import React, { useEffect, useState } from "react";
import { Alert, AppState, Platform } from "react-native";
import { AndroidImportance } from "expo-notifications";
import * as N from "expo-notifications";
import { blank, elapsed, timerForPiece, type Timer, type Row } from "./model";
import { Session } from "./session";
import { B, Card, Field, H, P, RowBox } from "./ui";
export async function permission() {
  if (Platform.OS === "android")
    await N.setNotificationChannelAsync("studio", {
      name: "Studio",
      importance: AndroidImportance.DEFAULT,
    });
  return (await N.requestPermissionsAsync()).granted;
}
export function Clock({
  s,
  piece,
  rows,
  record,
}: {
  s: Session;
  piece?: Row;
  rows: Row[];
  record: (id: string, note: string) => void;
}) {
  const [timer, setTimer] = useState(() =>
      timerForPiece(s.read<Timer>("timer", blank), piece?.id || ""),
    ),
    [now, setNow] = useState(Date.now),
    [minutes, setMinutes] = useState(String(timer.duration / 60000 || "")),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let wall = Date.now(),
      mono = performance.now();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        wall = Date.now();
        mono = performance.now();
        setNow(wall);
      }
    });
    const interval = setInterval(
      () => setNow(wall + performance.now() - mono),
      400,
    );
    return () => {
      sub.remove();
      clearInterval(interval);
    };
  }, [timer.start]);
  const linked = rows.find((r) => r.kind === "piece" && r.id === timer.parent);
  const spent = elapsed(timer, now),
    remaining = timer.duration ? timer.duration - spent : spent,
    finished = !!timer.duration && !remaining;
  const seconds = timer.duration
    ? Math.ceil(remaining / 1000)
    : Math.floor(remaining / 1000);
  const display = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  function persist(next: Timer) {
    s.write("timer", next);
    setTimer(next);
  }
  async function apply(action: string) {
    setBusy(true);
    try {
      const duration = Number(minutes) * 60000;
      if (
        action !== "Reset" &&
        (!Number.isFinite(duration) || duration < 0 || duration >= 86400000)
      ) {
        Alert.alert("Choose less than 24 hours");
        return;
      }
      const next =
        action === "Reset"
          ? { ...blank, parent: piece?.id || "" }
          : {
              ...timer,
              duration,
              elapsed: spent,
              start: action === "Start" ? Date.now() : 0,
            };
      if (action === "Reset") setMinutes("");
      persist(next);
      s.guard();
      await N.cancelScheduledNotificationAsync("timer");
      if (next.start && duration && (await permission())) {
        s.guard();
        await N.scheduleNotificationAsync({
          identifier: "timer",
          content: {
            title: "Clayday",
            body: "Your timer has ended.",
            sound: "default",
          },
          trigger: {
            type: N.SchedulableTriggerInputTypes.DATE,
            date: new Date(next.start + duration - spent),
            channelId: "studio",
          },
        });
      } else if (next.start && duration)
        Alert.alert("Timer running without notifications");
    } catch {
      Alert.alert(
        "Check notifications",
        "The timer works in the app. System alerts may be delayed or unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <H>{finished ? "Time’s up" : display}</H>
      <P>
        {timer.label} · {timer.duration ? "Countdown" : "Stopwatch"}
      </P>
      {!!timer.parent && (
        <P>{linked?.body.title || "Linked piece unavailable"}</P>
      )}
      {!!(timer.start || spent) && !!piece && piece.id !== timer.parent && (
        <P>Another timer is active. Reset to start timing this piece.</P>
      )}
      {!timer.start && !spent && (
        <>
          <Field
            label="Label"
            v={timer.label}
            set={(label) => persist({ ...timer, label })}
          />
          <Field
            label="Minutes · leave blank for stopwatch"
            v={minutes}
            set={setMinutes}
          />
          <P>Countdown alerts are optional and may arrive late.</P>
        </>
      )}
      <RowBox>
        {!finished && (
          <B
            disabled={busy}
            active
            title={timer.start ? "Pause" : spent ? "Resume" : "Start"}
            on={() => apply(timer.start ? "Pause" : "Start")}
          />
        )}
        <B title="Reset" disabled={busy} on={() => apply("Reset")} />
      </RowBox>
      {linked && spent > 0 && (!timer.start || finished) ? (
        <B
          title="Add elapsed time to piece"
          on={() =>
            record(
              timer.parent,
              timer.label + " · " + Math.floor(spent / 1000) + " seconds",
            )
          }
        />
      ) : null}
    </Card>
  );
}
