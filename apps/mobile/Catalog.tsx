import React, { useState } from "react";
import { View } from "react-native";
import { B, Card, Choice, Field, H, Label, P, RowBox } from "./ui";
import { search, type Body, type Row, type Draft, type Types } from "./model";
import { fresh, names } from "./Editor";
import { Media } from "./Media";
import type { Session } from "./session";

export const latest = (a: Row, b: Row) =>
  Date.parse(b.updated) - Date.parse(a.updated) || a.id.localeCompare(b.id);

export const initialCatalog = {
  query: "",
  sort: "Recent",
  advanced: false,
  archive: false,
  limit: 12,
  filters: {} as Body,
};
type CatalogState = typeof initialCatalog;
export function Catalog({
  studio,
  state,
  set,
  rows,
  card,
  edit,
  go,
  comparing,
  pro,
  sales,
}: {
  studio: boolean;
  state: CatalogState;
  set: (v: CatalogState) => void;
  rows: Row[];
  card: (r: Row) => React.ReactNode;
  edit: (d: Draft) => void;
  go: (screen: string) => void;
  comparing: boolean;
  pro: boolean;
  sales: boolean;
}) {
  const { query, sort, advanced, archive, limit, filters } = state;
  const update = (patch: Partial<CatalogState>) =>
    set({ ...state, limit: 12, ...patch });
  const all = rows.filter((r) =>
    studio
      ? r.kind === "piece" && (r.body.archive === "yes") === archive
      : ["test", "glaze", "clay", "preset"].includes(r.kind),
  );
  const matches = all.filter(
    (r) =>
      search(r, query) &&
      Object.entries(filters).every(
        ([k, v]) =>
          !v ||
          r.body[k as keyof Body]?.toLowerCase().includes(v.toLowerCase()),
      ),
  );
  matches.sort((a, b) =>
    sort === "Created"
      ? Date.parse(b.created) - Date.parse(a.created)
      : sort === "Name"
        ? a.body.title!.localeCompare(b.body.title!)
        : sort === "Stage"
          ? (a.body.stage || "").localeCompare(b.body.stage || "")
          : latest(a, b),
  );
  return (
    <>
      <H>{studio ? "Studio" : "Journal"}</H>
      {!studio && (
        <RowBox>
          {(["test", "clay", "glaze"] as const).map((k) => (
            <B
              key={k}
              active={k === "test"}
              title={"+ " + names[k]}
              on={() => edit(fresh(k))}
            />
          ))}
        </RowBox>
      )}
      {!studio && (pro || sales) && (
        <RowBox>
          <B
            title="+ Workflow · Pro"
            on={() => (pro ? edit(fresh("preset")) : go("Plan"))}
          />
          <B title="History · Pro" on={() => go(pro ? "History" : "Plan")} />
        </RowBox>
      )}
      <Field
        label={studio ? "Search pieces" : "Search tests, materials and lessons"}
        v={query}
        set={(query) => update({ query })}
      />
      <RowBox>
        <B
          title="Filters & sort"
          active={advanced}
          selected={advanced}
          on={() => update({ advanced: !advanced, limit })}
        />
        {studio && (
          <B
            title="Archived"
            active={archive}
            selected={archive}
            on={() => update({ archive: !archive })}
          />
        )}
        <B
          title="Reset"
          on={() => {
            set(initialCatalog);
          }}
        />
      </RowBox>
      {advanced && (
        <Card>
          <Choice
            values={["Recent", "Created", "Name", ...(studio ? ["Stage"] : [])]}
            value={sort}
            set={(sort) => update({ sort })}
          />
          {(studio
            ? ["type", "stage", "technique", "collection", "tags"]
            : ["clay", "glaze", "cone", "outcome", "technique", "failures"]
          ).map((k) => (
            <Field
              key={k}
              label={k}
              v={filters[k as keyof Body]}
              set={(v) => update({ filters: { ...filters, [k]: v } })}
            />
          ))}
        </Card>
      )}
      <Label>
        {matches.length} results · {sort}{" "}
        {Object.values(filters).filter(Boolean).join(" · ")}
      </Label>
      {comparing && <P>Choose another piece or test to compare.</P>}
      {matches.slice(0, limit).map(card)}
      {matches.length > limit && (
        <B title="Load more" on={() => update({ limit: limit + 12 })} />
      )}
      {!matches.length && (
        <Card>
          <P>
            {all.length
              ? "No matches. Try clearing filters."
              : archive
                ? "No archived pieces. Tap Archived to return to active work."
                : studio
                  ? "Start with a name or a photo."
                  : "Save a glaze combination or a lesson, including what failed."}
          </P>
          {all.length || archive ? (
            <B title="Show all" on={() => set(initialCatalog)} />
          ) : (
            <B
              title={studio ? "Capture piece" : "Record experiment"}
              on={() => edit(fresh(studio ? "piece" : "test"))}
            />
          )}
        </Card>
      )}
    </>
  );
}
export function Compare({
  rows,
  media,
  s,
  clear,
}: {
  rows: Row[];
  media: (r: Row) => Types["Asset"][];
  s: Session;
  clear: () => void;
}) {
  const [idx, set] = useState([0, 0]);
  return (
    <>
      <H>Compare work</H>
      <B title="Clear selection" on={clear} />
      <View style={{ flexDirection: "row", gap: 12 }}>
        {rows.map((r, i) => {
          const files = media(r),
            a = files[idx[i]];
          return (
            <View style={{ flex: 1, gap: 9 }} key={r.id}>
              <H>{r.body.title}</H>
              {a ? <Media key={a.id} s={s} a={a} /> : <P>No photo</P>}
              {files.length > 1 && (
                <B
                  title="Next image"
                  on={() =>
                    set(
                      idx.map((n, j) => (j === i ? (n + 1) % files.length : n)),
                    )
                  }
                />
              )}
            </View>
          );
        })}
      </View>
      {[
        "technique",
        "clay",
        "glaze",
        "application",
        "cone",
        "atmosphere",
        "outcome",
        "result",
        "lesson",
        "failures",
        "note",
      ].map((key) => (
        <Card key={key}>
          <Label>{key.toUpperCase()}</Label>
          <View style={{ flexDirection: "row", gap: 12 }}>
            {rows.map((r) => (
              <View key={r.id} style={{ flex: 1 }}>
                <P>{r.body[key as keyof Body] || "—"}</P>
              </View>
            ))}
          </View>
        </Card>
      ))}
    </>
  );
}
