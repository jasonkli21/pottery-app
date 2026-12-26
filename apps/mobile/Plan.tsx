import React, { useState, useRef, useEffect } from "react";
import { Platform, Linking, AppState, Alert } from "react-native";
import { randomUUID } from "expo-crypto";
import { demo, Session, reason } from "./session";
import type { Types } from "./model";
import { B, H, P, Card, Label, ask } from "./ui";

const sandbox =
  !demo &&
  process.env.EXPO_PUBLIC_ENV === "staging" &&
  process.env.EXPO_PUBLIC_RC_SANDBOX === "yes";
const key =
  Platform.OS === "ios"
    ? process.env.EXPO_PUBLIC_RC_IOS
    : process.env.EXPO_PUBLIC_RC_ANDROID;
type Offer = {
  identity: string;
  cycle: string;
  price: string;
  sku: string;
  at: number;
};
let queue = Promise.resolve(),
  owner: Session | undefined;
function serial<T>(fn: () => Promise<T>) {
  const task = queue.then(fn);
  queue = task.then(
    () => {},
    () => {},
  );
  return task;
}
function guard(s: Session) {
  s.guard();
  if (s.paused || !sandbox || !key) throw Error();
}
export function disconnect(s: Session) {
  if (!sandbox) return;
  void serial(async () => {
    if (owner !== s) return;
    owner = undefined;
    const { default: rc } = await import("react-native-purchases");
    if ((await rc.isConfigured()) && !(await rc.isAnonymous()))
      await rc.logOut();
  }).catch(() => {});
}
export async function store(
  s: Session,
  action: "restore" | "offers" | "buy",
  choice?: Offer,
  stillHere: () => boolean = () => true,
) {
  return serial(async () => {
    const ready = () => {
      guard(s);
      if (!stillHere() || AppState.currentState !== "active") throw Error();
    };
    ready();
    const { identity, plan } = await s.request("/v1/plan", "post", {
      action: "identify",
    });
    if (
      !identity ||
      plan.synthetic ||
      !plan.sync ||
      (action !== "restore" && !plan.sales)
    )
      throw Error();
    const { default: rc } = await import("react-native-purchases");
    ready();
    rc.setLogHandler(() => {});
    if (!(await rc.isConfigured())) {
      guard(s);
      rc.configure({
        apiKey: key!,
        appUserID: identity,
        diagnosticsEnabled: false,
        adTrackingEnabled: false,
        deviceIdentifierCollectionMode:
          rc.DEVICE_IDENTIFIER_COLLECTION_MODE.MANUAL_ONLY,
        shouldShowInAppMessagesAutomatically: false,
      });
    } else if ((await rc.getAppUserID()) !== identity) {
      guard(s);
      await rc.logIn(identity);
    }
    owner = s;
    if ((await rc.getAppUserID()) !== identity || (await rc.isAnonymous()))
      throw Error();
    ready();
    if (action === "restore") {
      await rc.restorePurchases();
      guard(s);
      return [];
    }
    const offering = (await rc.getOfferings()).current;
    if (offering?.identifier !== "clayday_pro") throw Error();
    const packages = [offering.monthly, offering.annual];
    const offers = packages.map((p, i) => {
      const product = p?.product,
        cycle = i ? "year" : "month",
        sku =
          "clayday_pro_" +
          (i ? "annual" : "monthly") +
          (Platform.OS === "android" ? ":base" : "");
      if (
        !product ||
        product.identifier !== sku ||
        !product.priceString ||
        !Number.isFinite(product.price) ||
        product.price <= 0 ||
        product.introPrice ||
        product.subscriptionPeriod !== (i ? "P1Y" : "P1M") ||
        (Platform.OS === "android" && !product.defaultOption?.isBasePlan)
      )
        throw Error();
      return {
        identity,
        sku,
        price: product.priceString,
        cycle,
        at: Date.now(),
      };
    });
    ready();
    if (action === "offers") {
      if (plan.state !== "ended" || plan.pending) {
        await s.request("/v1/plan", "post", { action: "refresh" });
        return [];
      }
      return offers;
    }
    const index = offers.findIndex(
      (o) => o.sku === choice?.sku && o.price === choice.price,
    );
    if (
      index < 0 ||
      !choice ||
      choice.identity !== identity ||
      plan.pending ||
      plan.pro ||
      plan.state !== "ended" ||
      s.read("storePending", false)
    )
      throw Error();
    const fresh = await s.request("/v1/plan");
    // Offer retrieval and the server round trip can outlive the confirmation,
    // the screen, or the SDK login. Check again at the point of store handoff.
    const sdkID = await rc.getAppUserID();
    ready();
    const age = Date.now() - choice.at;
    if (
      sdkID !== identity ||
      age < 0 ||
      age >= 120000 ||
      !fresh.plan.sync ||
      fresh.plan.synthetic ||
      fresh.plan.pro ||
      !fresh.plan.sales ||
      fresh.plan.pending ||
      fresh.plan.state !== "ended"
    )
      throw Error();
    s.write("storePending", true);
    try {
      await rc.purchasePackage(packages[index]!);
    } catch (e) {
      // Only a cancellation from this purchase may clear its pending marker.
      guard(s);
      if ((e as { code?: string }).code === "1") s.write("storePending", false);
      throw e;
    }
    guard(s);
    return [];
  });
}
export function Manage() {
  return (
    <B
      title="Manage or cancel in store"
      on={() =>
        void Linking.openURL(
          Platform.OS === "ios"
            ? "https://apps.apple.com/account/subscriptions"
            : "https://play.google.com/store/account/subscriptions",
        ).catch(() => Alert.alert("Open subscriptions in your store account"))
      }
    />
  );
}
export function Plan({
  s,
  p,
  refresh,
  support,
  close,
}: {
  s: Session;
  p: Types["Plan"];
  refresh: () => Promise<void>;
  support: () => void;
  close: () => void;
}) {
  const [offers, setOffers] = useState<Offer[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    lock = useRef(false),
    generation = useRef(0);
  useEffect(() => {
    const invalidate = () => {
      generation.current++;
    };
    const sub = AppState.addEventListener("change", () => {
      invalidate();
      setOffers([]);
    });
    return () => {
      invalidate();
      sub.remove();
    };
  }, []);
  useEffect(() => {
    if (offers.length) {
      const t = setTimeout(() => setOffers([]), 120000);
      return () => clearTimeout(t);
    }
  }, [offers]);
  const act = async (
    action: Types["PlanAction"]["action"] | "offers" | "buy" | "restore",
    offer?: Offer,
    confirmed = generation.current,
  ) => {
    if (lock.current || confirmed !== generation.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    setOffers([]);
    try {
      if (action === "offers" || action === "buy" || action === "restore") {
        const list = await store(
          s,
          action,
          offer,
          () => generation.current === confirmed,
        );
        s.guard();
        if (action === "offers") {
          setOffers(list);
          if (!list.length)
            setMessage(
              "Checking your store account. Check status after verification, then view prices again.",
            );
          return;
        }
      }
      const a = action === "buy" || action === "restore" ? "refresh" : action;
      const result = await s.request("/v1/plan", "post", {
        action: a,
        rev: p.revision,
        op: randomUUID(),
      });
      if (result.plan.pro) s.write("storePending", false);
      setMessage(
        action === "defer"
          ? "Deferred. No access change."
          : a.startsWith("opt")
            ? "Preference saved."
            : "Checking with the store. Use Check status in a few minutes. Do not buy again.",
      );
    } catch (e) {
      if (s.stop.signal.aborted) return;
      const code = (e as { code?: string }).code;
      if (action === "buy" && code === "1") {
        setMessage("Purchase canceled.");
      } else if (action === "buy" || action === "restore") {
        setMessage(
          code === "20"
            ? "Store approval pending. Check status later."
            : "Store result uncertain. Refresh or restore with the original account. Do not buy again. Contact support if unresolved.",
        );
        await s
          .request("/v1/plan", "post", { action: "refresh" })
          .catch(() => {});
      } else setMessage(reason(e));
    } finally {
      lock.current = false;
      setBusy(false);
      if (!s.stop.signal.aborted) await refresh();
    }
  };
  return (
    <>
      <H>Studio plan</H>
      <Card>
        <H>{p.pro ? "Clayday Pro" : "Free studio"}</H>
        <P>
          Last known status · {p.state}
          {p.pending ? " · verifying" : ""}
        </P>
        {p.checked && (
          <P>
            Verified {new Date(p.checked).toLocaleString()}. Access checks
            expire after 24 hours.
          </P>
        )}
        {p.until && (
          <P>Store period through {new Date(p.until).toLocaleString()}</P>
        )}
        <P>
          Pro tools include reusable workflows, deeper comparisons and private
          photo stories. {p.sales ? "" : "New subscriptions are unavailable."}
        </P>
        <P>
          Your journal, manual checks, basic comparison, community, export and
          deletion stay free. Saved workflows remain yours.
        </P>
        {p.sync && (
          <B
            disabled={busy}
            title="Refresh verification"
            on={() => act("refresh")}
          />
        )}
        <B
          title="Check status"
          on={() => {
            void refresh();
          }}
        />
        {p.synthetic && demo && p.sync && (
          <>
            <Label>Synthetic only · no charges</Label>
            {(
              ["simulate", "cancel", "defer", "refund", "refresh"] as const
            ).map((a) =>
              a === "simulate" && !p.sales ? null : (
                <B
                  key={a}
                  title={
                    {
                      simulate: "Simulate purchase",
                      cancel: "Stop synthetic renewal",
                      defer: "Simulate deferred purchase",
                      refund: "Simulate refund",
                      refresh: "Simulate restore",
                    }[a]
                  }
                  disabled={busy}
                  on={() => act(a)}
                />
              ),
            )}
          </>
        )}
        {sandbox && p.sync && !p.synthetic && (
          <>
            <Label>Store sandbox · test accounts only</Label>
            <P>
              Pro includes reusable workflows, private photo stories and history
              comparisons. Subscriptions automatically renew at the displayed
              rate each cycle until canceled in store settings. Cancel at least
              24 hours before renewal. Access normally continues through the
              paid period.
            </P>
            {p.sales &&
              !p.pro &&
              (["ended", "free", "pending"].includes(p.state) &&
              !s.read("storePending", false) ? (
                <B
                  disabled={busy}
                  title="View store prices"
                  on={() => act("offers")}
                />
              ) : (
                <P>
                  Refresh verification before subscribing. For a pending
                  transaction, restore or contact support.
                </P>
              ))}
            {p.sales &&
              !p.pro &&
              !p.pending &&
              p.state === "ended" &&
              offers.map((o) => (
                <B
                  key={o.sku}
                  disabled={busy}
                  title={"Subscribe · " + o.price + " / " + o.cycle}
                  on={() => {
                    const confirmed = generation.current;
                    ask(
                      "Confirm auto-renewal",
                      o.price + " every " + o.cycle + " until canceled.",
                      () => void act("buy", o, confirmed),
                      "Subscribe",
                    );
                  }}
                />
              ))}
            <B
              disabled={busy}
              title="Restore purchases"
              on={() => act("restore")}
            />
            <B
              title="Terms and privacy"
              on={() =>
                void Linking.openURL(process.env.EXPO_PUBLIC_POLICY!).catch(
                  support,
                )
              }
            />
          </>
        )}
        {busy && <P>Contacting service…</P>}
        {!!message && <P>{message}</P>}
        {p.state === "review" && (
          <P>
            Store identity needs review. Contact support with your original
            account before trying again.
          </P>
        )}
        <Manage />
        <B title="Support & feedback" on={support} />
        <B title="Return to studio" on={close} />
      </Card>
      {(p.metrics || p.consent) && (
        <Card>
          <H>Help improve Clayday</H>
          <P>
            Optional. Count days with journal changes, new pieces, stages,
            experiment edits and verified subscription changes for up to 91 UTC
            days. No notes, media or location. Turning off erases these counts
            on the server when confirmed.
          </P>
          <B
            disabled={busy}
            title={
              p.consent
                ? "Stop and erase activity counts"
                : "Allow activity counts"
            }
            on={() => act(p.consent ? "optOut" : "optIn")}
          />
        </Card>
      )}
    </>
  );
}
