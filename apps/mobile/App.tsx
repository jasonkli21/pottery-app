import React, { useEffect, useState } from "react";
import { Alert, Linking, StatusBar } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  onAuthStateChanged,
  signOut,
  type User,
} from "firebase/auth";
import { ask, B, Card, Field, H, Page, P, Label } from "./ui";
import { auth, demo, Session } from "./session";
import { Manage } from "./Plan";
import Studio from "./Studio";
export const support = () =>
  !process.env.EXPO_PUBLIC_SUPPORT
    ? Alert.alert(
        "Local support",
        "For this development build, contact the project owner.",
      )
    : Linking.openURL(
        "mailto:" + process.env.EXPO_PUBLIC_SUPPORT + "?subject=Clayday%20beta",
      ).catch(() => Alert.alert("Set up an email app first"));
function Gate() {
  const [session, enter] = useState<Session>(),
    [user, setUser] = useState<User | null>(null),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (auth)
      return onAuthStateChanged(auth, (u) => {
        setUser(u);
        setPassword("");
        if (u?.emailVerified) enter(new Session(u));
        else enter(undefined);
      });
  }, []);
  async function run(action: () => Promise<unknown>, success = "") {
    setBusy(true);
    try {
      await action();
      setMessage(success);
    } catch {
      setMessage(
        "Could not continue. Check your connection, email and password or try later.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (session)
    return (
      <Studio
        key={session.scope}
        s={session}
        exit={() => {
          enter(undefined);
          setEmail("");
          setMessage("");
        }}
        support={support}
      />
    );
  return (
    <Page>
      <Label>CLAYDAY / PRIVATE BETA</Label>
      <H>Every piece has a story.</H>
      <P>
        Keep your process, studio checks and glaze tests together. Only you can
        see your journal.
      </P>
      {process.env.EXPO_PUBLIC_POLICY && (
        <B
          title="Privacy and community guidelines"
          on={() =>
            Linking.openURL(process.env.EXPO_PUBLIC_POLICY!).catch(support)
          }
        />
      )}
      {demo ? (
        <Card>
          <H>Local studio</H>
          <P>Use synthetic work only.</P>
          {["alice", "bob"].map((u) => (
            <B
              key={u}
              title={"Open as " + u}
              on={() => enter(new Session(u))}
            />
          ))}
        </Card>
      ) : user ? (
        <Card>
          <H>Verify your email</H>
          <P>Follow the link in your inbox, then return here.</P>
          <B
            active
            title="I’ve verified"
            on={() =>
              run(async () => {
                await user.reload();
                await user.getIdToken(true);
                if (user.emailVerified) enter(new Session(user));
                else throw Error();
              })
            }
          />
          <B
            title="Send another link"
            on={() =>
              run(() => sendEmailVerification(user), "Check your inbox.")
            }
          />
          <Manage />
          <Field
            label="Confirm password to delete account"
            secret
            v={password}
            set={setPassword}
          />
          <B
            danger
            title="Delete account"
            disabled={busy || !password}
            on={() =>
              ask(
                "Delete this login and any studio work?",
                "All journal and community work will be removed. Cancel any store subscription separately.",
                () =>
                  run(async () => {
                    await reauthenticateWithCredential(
                      user,
                      EmailAuthProvider.credential(user.email!, password),
                    );
                    const closing = new Session(user);
                    await closing.request("/v1/me", "delete");
                    try {
                      closing.purge();
                    } finally {
                      await signOut(auth!);
                    }
                  }, "Deletion requested."),
              )
            }
          />
          <B title="Sign out" on={() => run(() => signOut(auth!))} />
        </Card>
      ) : (
        <Card>
          <P>
            Creating a login does not reserve a studio. Verify your email first.
            Access may require an invitation and space is limited.
          </P>
          <Field label="Email" v={email} set={setEmail} />
          <Field label="Password" secret v={password} set={setPassword} />
          <B
            disabled={busy}
            active
            title="Sign in"
            on={() =>
              run(() =>
                signInWithEmailAndPassword(auth!, email.trim(), password),
              )
            }
          />
          <B
            disabled={busy}
            title="Create account"
            on={() =>
              run(async () => {
                const u = await createUserWithEmailAndPassword(
                  auth!,
                  email.trim(),
                  password,
                );
                await sendEmailVerification(u.user);
              }, "Check your email.")
            }
          />
          <B
            disabled={busy}
            title="Reset password"
            on={() =>
              run(
                () =>
                  sendPasswordResetEmail(auth!, email.trim()).catch((e) => {
                    // Keep unknown logins indistinguishable from successful requests.
                    if (e?.code !== "auth/user-not-found") throw e;
                  }),
                "If eligible, check your email for a reset link.",
              )
            }
          />
        </Card>
      )}
      {!!message && <P>{message}</P>}
      <B title="Request an invite or get support" on={support} />
    </Page>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <Gate />
    </SafeAreaProvider>
  );
}
