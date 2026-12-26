import React from "react";
import {
  Alert,
  Text,
  Pressable,
  StyleSheet,
  View,
  TextInput,
  Platform,
  ScrollView,
  KeyboardAvoidingView,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
export const ink = "#292824",
  muted = "#605d55",
  paper = "#fffefa",
  divider = "#dedbd3",
  clay = "#913e29",
  cream = "#f7f6f2";
const accent = "#393b36";
export const styles = StyleSheet.create({
  page: { backgroundColor: cream, flex: 1 },
  stack: {
    padding: 18,
    gap: 14,
    paddingBottom: 42,
    maxWidth: 730,
    width: "100%",
    alignSelf: "center",
  },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  card: {
    padding: 16,
    borderRadius: 14,
    gap: 10,
    backgroundColor: paper,
    borderWidth: 1,
    borderColor: divider,
  },
  body: { fontSize: 16, color: ink, lineHeight: 23 },
  heading: {
    fontFamily: Platform.OS === "ios" ? "Georgia" : "serif",
    color: ink,
    fontSize: 25,
    fontWeight: "500",
  },
  label: { fontSize: 14, fontWeight: "600", color: muted },
  input: {
    minHeight: 48,
    padding: 12,
    fontSize: 16,
    color: ink,
    borderRadius: 12,
    backgroundColor: paper,
    borderColor: "#908c82",
    borderWidth: 1,
  },
  button: {
    minHeight: 48,
    minWidth: 48,
    maxWidth: "100%",
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: "#eeede8",
  },
  image: {
    backgroundColor: "#eae8e2",
    height: 205,
    width: "100%",
    borderRadius: 14,
  },
});
type Child = { children: React.ReactNode };
export const RowBox = ({ children }: Child) => (
  <View style={styles.row}>{children}</View>
);
export const Card = ({ children }: Child) => (
  <View style={styles.card}>{children}</View>
);
export const P = ({ children }: Child) => (
  <Text selectable style={styles.body}>
    {children}
  </Text>
);
export const H = ({ children }: Child) => (
  <Text accessibilityRole="header" style={styles.heading}>
    {children}
  </Text>
);
export const Label = ({ children }: Child) => (
  <Text style={styles.label}>{children}</Text>
);
export function B({
  title,
  label,
  on,
  active = false,
  danger = false,
  disabled = false,
  selected,
}: {
  title: string;
  label?: string;
  on: () => void;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label || title}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={on}
      style={({ pressed }) => [
        styles.button,
        active && { backgroundColor: accent },
        { opacity: pressed || disabled ? 0.55 : 1 },
      ]}
    >
      <Text
        style={{
          fontWeight: "600",
          fontSize: 15,
          color: active ? "white" : danger ? clay : ink,
          textAlign: "center",
        }}
      >
        {title}
      </Text>
    </Pressable>
  );
}
export function Field({
  label,
  v = "",
  set,
  secret = false,
  multi = false,
}: {
  label: string;
  v?: string;
  set: (s: string) => void;
  secret?: boolean;
  multi?: boolean;
}) {
  return (
    <View style={{ gap: 5, maxWidth: "100%" }}>
      <Label>{label}</Label>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={secret || label === "Email" ? "none" : "sentences"}
        keyboardType={label === "Email" ? "email-address" : "default"}
        autoCorrect={!secret && label !== "Email"}
        secureTextEntry={secret}
        value={v}
        multiline={multi}
        maxLength={multi ? 1800 : 160}
        style={[
          styles.input,
          multi && { minHeight: 98, textAlignVertical: "top" },
        ]}
        onChangeText={set}
      />
    </View>
  );
}
export function Choice({
  values,
  value,
  set,
}: {
  values: string[];
  value?: string;
  set: (s: string) => void;
}) {
  return (
    <RowBox>
      {values.map((x) => (
        <B
          key={x}
          title={x}
          active={x === value}
          selected={x === value}
          on={() => set(x)}
        />
      ))}
    </RowBox>
  );
}
export const ask = (
  title: string,
  message: string,
  action: () => void,
  button = "Delete",
) =>
  Alert.alert(title, message, [
    { text: "Cancel" },
    {
      text: button,
      style: button === "Delete" ? "destructive" : "default",
      onPress: action,
    },
  ]);
export function Page({
  children,
  footer,
  screen,
}: { footer?: React.ReactNode; screen?: string } & Child) {
  return (
    <SafeAreaView style={styles.page}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          keyboardDismissMode="on-drag"
          key={screen}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.stack}
        >
          {children}
        </ScrollView>
        {footer}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const tabs = ["Today", "Studio", "Capture", "Journal", "Community"];
export function TabBar({
  screen,
  go,
}: {
  screen: string;
  go: (tab: string) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  // Let labels grow onto a second row instead of shrinking accessibility text.
  const compact = width / fontScale < 365;
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        borderTopWidth: 1,
        borderColor: divider,
        backgroundColor: paper,
      }}
    >
      {tabs.map((tab, i) => {
        const selected = tab === screen;
        return (
          <Pressable
            key={tab}
            accessibilityLabel={tab}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => go(tab)}
            style={({ pressed }) => ({
              minHeight: 48,
              flexGrow: 1,
              flexBasis: compact ? "32%" : i === 4 ? "24%" : "19%",
              borderTopWidth: 3,
              borderColor: selected ? clay : "transparent",
              alignItems: "center",
              justifyContent: "center",
              paddingVertical: compact ? 5 : 8,
              backgroundColor: pressed ? "#eeede8" : paper,
            })}
          >
            {!compact && (
              <Text
                style={{
                  fontSize: 19,
                  color: selected || i === 2 ? clay : muted,
                }}
              >
                {["☼", "▦", "＋", "≡", "◎"][i]}
              </Text>
            )}
            <Text
              style={{
                fontSize: 14,
                textAlign: "center",
                fontWeight: selected || i === 2 ? "700" : "500",
                color: selected || i === 2 ? clay : ink,
              }}
            >
              {tab}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
