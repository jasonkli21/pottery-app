const local = process.env.EXPO_PUBLIC_LOCAL === "yes";
const beta =
  process.env.EAS_BUILD_PROFILE === "beta" ||
  process.env.EXPO_PUBLIC_ENV === "staging";
if (
  beta &&
  (local ||
    !process.env.EXPO_PUBLIC_FIREBASE_PROJECT?.endsWith("-staging") ||
    !/^https:\/\/[a-z0-9.-]+$/.test(process.env.EXPO_PUBLIC_API || "") ||
    !process.env.EXPO_PUBLIC_FIREBASE_KEY ||
    !process.env.EXPO_PUBLIC_FIREBASE_APP ||
    !process.env.EXPO_PUBLIC_PROJECT_ID ||
    !process.env.EXPO_PUBLIC_SUPPORT ||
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
  version: "1.0.0",
  userInterfaceStyle: "light",
  ios: {
    bundleIdentifier: identifier,
    infoPlist: { NSAppTransportSecurity: { NSAllowsLocalNetworking: local } },
  },
  android: {
    package: identifier,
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
        photosPermission: "Choose work to add to your private journal.",
        cameraPermission: "Photograph or film your work.",
        microphonePermission: "Allow video capture. Saved clips are silent.",
      },
    ],
    ...(local ? ["./local-network"] : []),
  ],
  extra: { eas: { projectId: process.env.EXPO_PUBLIC_PROJECT_ID } },
};
