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
  enum: [
    "profile",
    "piece",
    "entry",
    "test",
    "clay",
    "glaze",
    "task",
    "preset",
  ],
};
const fields =
  "title note stage type technique clay glaze application cone atmosphere dimensions weight outcome failures collection tags archive event status due zone units city lat lon humidity covered push suggest dismiss source result cover lesson step1 step2 step3 hours1 hours2 hours3".split(
    " ",
  );
const choice = (values) => ({ ...str, enum: values.split(" ") });
const schemas = {
  Application: obj({
    id,
    rev: num,
    fields: { ...list(choice("type technique clay glaze")), maxItems: 4 },
    checks: { ...list(obj({ step: num, due: date, zone: str })), maxItems: 3 },
  }),
  Story: obj({
    title: { ...str, maxLength: 48 },
    photos: {
      ...list(obj({ id, rev: num, photo: id })),
      minItems: 1,
      maxItems: 3,
    },
  }),
  Plan: obj(
    {
      state: choice("free pending active nonrenewing grace ended review stale"),
      checked: date,
      until: date,
      pro: bool,
      limit: num,
      consent: bool,
      revision: num,
      metrics: bool,
      sales: bool,
      sync: bool,
      pending: bool,
      synthetic: bool,
    },
    "state pro limit consent revision metrics sales sync pending synthetic".split(
      " ",
    ),
  ),
  PlanAction: obj(
    {
      action: choice(
        "identify refresh optIn optOut simulate cancel refund defer",
      ),
      rev: num,
      op: id,
    },
    ["action"],
  ),
  PlanResult: obj(
    {
      plan: ref("Plan"),
      identity: id,
      events: list(obj({ day: str, event: str })),
    },
    ["plan"],
  ),
  Snapshot: obj(
    Object.fromEntries(
      "caption name bio type technique clay glaze cone atmosphere failures lesson outcome step1 step2 step3 step4 step5 step6"
        .split(" ")
        .map((k) => [k, str]),
    ),
    [],
  ),
  Selection: obj({ id, rev: num, media: list(id) }),
  SocialChange: obj(
    {
      op: id,
      action: choice(
        "terms profile post edit delete withdraw follow unfollow like unlike save unsave comment report block unblock",
      ),
      id,
      rev: num,
      terms: num,
      handle: str,
      reason: str,
      snapshot: ref("Snapshot"),
      sources: { ...list(ref("Selection")), maxItems: 7 },
      uploads: { ...list(id), maxItems: 10 },
      cover: id,
    },
    ["op", "action", "rev"],
  ),
  Discovery: obj(
    {
      view: choice(
        "explore following saved makers profile detail posts comments mine export blocked",
      ),
      id,
      before: str,
      filter: choice("type technique clay glaze cone outcome"),
      value: str,
      search: str,
    },
    ["view"],
  ),
  Publication: obj({
    id,
    author: id,
    authorRev: num,
    handle: str,
    kind: choice("profile post comment"),
    state: choice("pending live hidden withdrawn"),
    cursor: str,
    rev: num,
    snapshot: ref("Snapshot"),
    media: list(obj({ id, video: bool, step: num })),
    mine: bool,
    following: bool,
    saved: bool,
    liked: bool,
    followers: num,
    follows: num,
    likes: num,
    comments: num,
  }),
  Community: obj(
    {
      items: list(ref("Publication")),
      self: ref("Publication"),
      schema: num,
      terms: num,
      edges: list(obj({ id, action: str })),
      open: bool,
      posting: bool,
      clips: bool,
    },
    ["items", "schema", "terms", "open", "posting", "clips"],
  ),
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
      rev: {
        ...num,
        minimum: 0,
        description:
          "Zero for creation or immutable media deletion. Otherwise send the current record revision.",
      },
      delete: bool,
      apply: ref("Application"),
    },
    ["op", "id", "kind", "rev"],
  ),
  Page: obj({
    schema: num,
    records: { ...list(ref("Record")), maxItems: 100 },
  }),
  Me: obj({ plan: ref("Plan"), id, used: num, limit: num }),
  Device: obj({
    token: {
      ...str,
      pattern: String.raw`^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{4,160}\]$`,
    },
    remove: bool,
  }),
  Weather: obj({
    temp: { type: "number" },
    humidity: num,
    time: date,
    demo: bool,
  }),
  Error: obj({ error: str, request: str }),
  Ok: obj({ ok: bool }),
};
schemas.Body.description =
  "Allowlisted fields. Each value is limited to 2048 UTF-8 bytes, with 10000 encoded bytes total. Non-profile and non-entry titles are required and limited to 200 bytes. Units are Metric or US. Boolean preferences use yes or no.";
const binary = { type: "string", format: "binary" };
const content = (n) =>
  n === "Media"
    ? { "image/jpeg": { schema: binary }, "video/mp4": { schema: binary } }
    : { "application/json": { schema: ref(n) } };
const api = (operationId, response = "Ok", body, headers = []) => ({
  operationId,
  parameters: headers.map((name) => ({
    in: "header",
    name: "X-Clayday-" + name,
    required: ["id", "target"].includes(name),
    schema: name === "thumb" ? choice("0 1") : id,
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
  "/provider/revenuecat": {
    post: {
      ...api("revenueCat"),
      security: [{ provider: [] }],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: { event: { type: "object" } },
              required: ["event"],
            },
          },
        },
      },
    },
  },
  "/v1/story": { post: api("story", "Media", "Story") },
  "/v1/plan": {
    get: api("plan", "PlanResult"),
    post: api("planAction", "PlanResult", "PlanAction"),
  },
  "/v1/community/query": { post: api("browse", "Community", "Discovery") },
  "/v1/community/change": { post: api("participate", "Ok", "SocialChange") },
  "/v1/community/stage": { post: api("stage", "Ok", "Media", ["id"]) },
  "/v1/community/media": {
    get: api("communityMedia", "Media", null, ["id", "thumb"]),
  },
  "/v1/community/card": { get: api("progressCard", "Media", null, ["id"]) },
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
    get: {
      ...api("media", "Media", null, ["id", "thumb"]),
      description:
        "Private download. Set X-Clayday-thumb to 1 for a JPEG preview. Range requests count against the full object read budget.",
    },
  },
};
writeFileSync(
  new URL("./openapi.json", import.meta.url),
  JSON.stringify(
    {
      openapi: "3.0.3",
      info: { title: "Clayday", version: "1.3.0" },
      components: {
        schemas,
        securitySchemes: {
          provider: { type: "http", scheme: "bearer" },
          firebase: { type: "http", scheme: "bearer" },
        },
      },
      security: [{ firebase: [] }],
      paths,
    },
    null,
    2,
  ) + "\n",
);
