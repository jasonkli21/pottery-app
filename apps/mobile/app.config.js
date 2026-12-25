const local = process.env.EXPO_PUBLIC_LOCAL === "yes";
module.exports = {
  name: "Clayday",
  slug: "clayday",
  scheme: "clayday",
  version: "1.0.0",
  userInterfaceStyle: "light",
  ios: {
    bundleIdentifier: "studio.clayday.app",
    infoPlist: { NSAppTransportSecurity: { NSAllowsLocalNetworking: local } },
  },
  android: {
    package: "studio.clayday.app",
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
