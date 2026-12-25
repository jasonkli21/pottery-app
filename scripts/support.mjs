// Build locally only, never upload. Refuse missing operator decisions.
import { readFileSync, writeFileSync } from "node:fs";
const { CONTACT, OPERATOR, DATE } = process.env;
if (
  !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]+$/i.test(CONTACT || "") ||
  /\.invalid$/i.test(CONTACT) ||
  !OPERATOR?.trim() ||
  !/^\d{4}-\d\d-\d\d$/.test(DATE || "") ||
  !process.argv[2]
)
  throw Error("Supply reviewed CONTACT, OPERATOR, DATE and a new output path");
const page = readFileSync(
  new URL("../support/index.html", import.meta.url),
  "utf8",
);
writeFileSync(
  process.argv[2],
  page
    .replaceAll("{{CONTACT}}", CONTACT)
    .replaceAll("{{OPERATOR}}", () =>
      OPERATOR.replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;"),
    )
    .replaceAll("{{DATE}}", DATE),
  { flag: "wx" },
);
