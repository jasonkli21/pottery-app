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
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
export const ink = "#332e28",
  clay = "#963f26",
  cream = "#faf5eb",
  sage = "#34594c";
export const styles = StyleSheet.create({
  page: { backgroundColor: cream, flex: 1 },
  stack: {
    padding: 18,
    gap: 14,
    paddingBottom: 80,
    maxWidth: 730,
    width: "100%",
    alignSelf: "center",
  },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  card: {
    padding: 16,
    borderRadius: 20,
    gap: 10,
    backgroundColor: "#fffdf9",
    borderWidth: 1,
    borderColor: "#e9dfd1",
  },
  body: { fontSize: 16, color: ink, lineHeight: 23 },
  heading: {
    fontFamily: Platform.OS === "ios" ? "Georgia" : "serif",
    color: ink,
    fontSize: 27,
    fontWeight: "500",
  },
  label: { fontSize: 14, fontWeight: "600", color: sage },
  input: {
    minHeight: 48,
    padding: 12,
    fontSize: 16,
    color: ink,
    borderRadius: 12,
    backgroundColor: "#f1ece3",
    borderColor: "#d0c3b5",
    borderWidth: 1,
  },
  button: {
    minHeight: 48,
    minWidth: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: "#e8ede5",
  },
  image: {
    backgroundColor: "#eee4d8",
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
  on,
  active = false,
  danger = false,
  disabled = false,
}: {
  title: string;
  on: () => void;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={on}
      style={({ pressed }) => [
        styles.button,
        active && { backgroundColor: clay },
        { opacity: pressed || disabled ? 0.55 : 1 },
      ]}
    >
      <Text
        style={{
          fontWeight: "600",
          fontSize: 15,
          color: active ? "white" : danger ? clay : sage,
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
    <View style={{ gap: 5 }}>
      <Label>{label}</Label>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={secret || label === "Email" ? "none" : "sentences"}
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
        <B key={x} title={x} active={x === value} on={() => set(x)} />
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
