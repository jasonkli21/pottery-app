import { writeFileSync } from "node:fs";
const str = { type: "string" },
  num = { type: "integer" },
  bool = { type: "boolean" },
  id = { ...str, format: "uuid" },
  date = { ...str, format: "date-time" };
const ref = (n) => ({ $ref: "#/components/schemas/" + n }),
  list = (items) => ({ type: "array", items });
const obj = (properties, required = Object.keys(properties)) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const kind = {
  ...str,
  enum: ["profile", "piece", "entry", "test", "clay", "glaze", "task"],
};
const fields =
  "title note stage type technique clay glaze application cone atmosphere dimensions weight outcome failures collection tags archive event status due zone units city lat lon humidity covered push suggest dismiss source result cover lesson".split(
    " ",
  );
const schemas = {
  Body: obj(
    Object.fromEntries(fields.map((k) => [k, { ...str, maxLength: 2048 }])),
    [],
  ),
  Asset: obj({ id, video: bool }),
  Record: obj({
    id,
    kind,
    parent: str,
    body: ref("Body"),
    rev: num,
    created: date,
    updated: date,
    since: date,
    media: list(ref("Asset")),
  }),
  Change: obj(
    {
      op: id,
      id,
      kind: { ...kind, enum: [...kind.enum, "media"] },
      parent: str,
      body: ref("Body"),
      rev: num,
      delete: bool,
    },
    ["op", "id", "kind", "rev"],
  ),
  Page: obj({
    schema: num,
    records: { ...list(ref("Record")), maxItems: 100 },
  }),
  Me: obj({ id, used: num, limit: num }),
  Device: obj({ token: str, remove: bool }),
  Weather: obj({
    temp: { type: "number" },
    humidity: num,
    time: date,
    demo: bool,
  }),
  Error: obj({ error: str, request: str }),
  Ok: obj({ ok: bool }),
};
const binary = { type: "string", format: "binary" };
const content = (n) =>
  n === "Media"
    ? { "image/jpeg": { schema: binary }, "video/mp4": { schema: binary } }
    : { "application/json": { schema: ref(n) } };
const api = (operationId, response = "Ok", body, query = []) => ({
  operationId,
  parameters: query.map((name) => ({
    in: "query",
    name,
    required: ["id", "target"].includes(name),
    schema: name === "thumb" ? str : id,
  })),
  ...(body ? { requestBody: { required: true, content: content(body) } } : {}),
  responses: {
    200: { description: "OK", content: content(response) },
    default: {
      description:
        "401 sign in, 403 access, 404 absent, 409 conflict, 413 size, 422 validation, 429 quota, 503 retry, 507 storage",
      content: content("Error"),
    },
  },
});
const paths = {
  "/v1/me": { get: api("me", "Me"), delete: api("deleteAccount") },
  "/v1/records": { get: api("records", "Page", null, ["after"]) },
  "/v1/export": { get: api("exportJournal", "Page", null, ["after"]) },
  "/v1/change": { post: api("change", "Ok", "Change") },
  "/v1/device": { post: api("register", "Ok", "Device") },
  "/v1/weather": { get: api("weather", "Weather") },
  "/v1/media": {
    post: {
      ...api("upload", "Ok", "Media", ["id", "target"]),
      description: "5 MB JPEG or 25 MB 30s MP4/MOV, immutable per ID",
    },
    get: api("media", "Media", null, ["id", "thumb"]),
  },
};
writeFileSync(
  new URL("./openapi.json", import.meta.url),
  JSON.stringify(
    {
      openapi: "3.0.3",
      info: { title: "Clayday", version: "1.0.0" },
      components: {
        schemas,
        securitySchemes: { firebase: { type: "http", scheme: "bearer" } },
      },
      security: [{ firebase: [] }],
      paths,
    },
    null,
    2,
  ) + "\n",
);
