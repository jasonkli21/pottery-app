const local = process.env.EXPO_PUBLIC_LOCAL === "yes";
const beta =
  process.env.EAS_BUILD_PROFILE === "beta" ||
  process.env.EXPO_PUBLIC_ENV === "staging";
const production =
  process.env.EAS_BUILD_PROFILE === "production" ||
  process.env.EXPO_PUBLIC_ENV === "production";
if (
  production &&
  (beta ||
    process.env.EXPO_PUBLIC_LOCAL !== "no" ||
    process.env.EXPO_PUBLIC_ENV !== "production" ||
    !process.env.EXPO_PUBLIC_FIREBASE_PROJECT ||
    process.env.EXPO_PUBLIC_FIREBASE_PROJECT.endsWith("-staging") ||
    process.env.APPROVED_PRODUCTION_PROJECT !==
      process.env.EXPO_PUBLIC_FIREBASE_PROJECT ||
    process.env.APPROVED_PRODUCTION_API !== process.env.EXPO_PUBLIC_API ||
    !/^https:\/\/[a-z0-9.-]+$/.test(process.env.EXPO_PUBLIC_POLICY || ""))
)
  throw Error("Production identity not approved");
if (
  (beta || production) &&
  (local ||
    (beta && !process.env.EXPO_PUBLIC_FIREBASE_PROJECT?.endsWith("-staging")) ||
    !/^https:\/\/[a-z0-9.-]+$/.test(process.env.EXPO_PUBLIC_API || "") ||
    !process.env.EXPO_PUBLIC_FIREBASE_KEY ||
    !process.env.EXPO_PUBLIC_FIREBASE_APP ||
    !process.env.EXPO_PUBLIC_PROJECT_ID ||
    !/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]+$/i.test(
      process.env.EXPO_PUBLIC_SUPPORT || "",
    ) ||
    (process.env.EAS_BUILD_PLATFORM === "android" &&
      !process.env.GOOGLE_SERVICES_JSON))
) {
  throw Error("Incomplete or mixed staging build configuration");
}
const identifier =
  "studio.clayday.app" + (beta ? ".staging" : local ? ".local" : "");
module.exports = {
  name: "Clayday",
  slug: "clayday",
  scheme: beta ? "clayday-staging" : local ? "clayday-local" : "clayday",
  version: "1.2.0",
  icon: "./icon.png",
  splash: {
    image: "./icon.png",
    resizeMode: "contain",
    backgroundColor: "#993e25",
  },
  userInterfaceStyle: "light",
  ios: {
    bundleIdentifier: identifier,
    buildNumber: "2",
    infoPlist: { NSAppTransportSecurity: { NSAllowsLocalNetworking: local } },
  },
  android: {
    package: identifier,
    versionCode: 2,
    blockedPermissions: local ? [] : ["android.permission.SYSTEM_ALERT_WINDOW"],
    allowBackup: false,
    ...(process.env.GOOGLE_SERVICES_JSON
      ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON }
      : {}),
  },
  plugins: [
    "./private-documents",
    "expo-sharing",
    "expo-secure-store",
    "expo-sqlite",
    "expo-video",
    "expo-notifications",
    [
      "expo-image-picker",
      {
        photosPermission:
          "Choose media for your journal or an optional maker submission.",
        cameraPermission: "Photograph or film your work.",
        microphonePermission: "Allow video capture. Saved clips are silent.",
      },
    ],
    ...(local ? ["./local-network"] : []),
  ],
  extra: { eas: { projectId: process.env.EXPO_PUBLIC_PROJECT_ID } },
};
