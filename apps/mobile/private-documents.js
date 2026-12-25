const { withAppDelegate } = require("expo/config-plugins");

// SQLite and durable captures both live in Documents. Only the server is backed up.
module.exports = (config) =>
  withAppDelegate(config, (c) => {
    const marker = "let delegate = ReactNativeDelegate()";
    const code = c.modResults.contents;
    if (code.includes("isExcludedFromBackup = true")) return c;
    if (c.modResults.language !== "swift" || !code.includes(marker))
      throw Error("Review the iOS backup plugin after upgrading Expo");
    c.modResults.contents = code.replace(
      marker,
      `if var documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? documents.setResourceValues(values)
    }
    ${marker}`,
    );
    return c;
  });
