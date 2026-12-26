import type { Asset, Row, Types } from "./model";

type Change = Types["SocialChange"];
export const steps = [
  "step1",
  "step2",
  "step3",
  "step4",
  "step5",
  "step6",
] as const;

// The root is slot zero. Keep a public caption with its source when removing
// an intermediate step. Never infer a caption from a private observation.
export function toggleSource(
  change: Change,
  row: Row,
  file?: string,
): Partial<Change> {
  const { sources = [], snapshot = {} } = change;
  const i = sources.findIndex((source) => source.id === row.id);
  if (i < 0) {
    if (!sources.length || sources.length > steps.length || file) return {};
    return {
      sources: [...sources, { id: row.id, rev: row.rev, media: [] }],
      snapshot: {
        ...snapshot,
        [steps[sources.length - 1]]: row.body.stage || "",
      },
    };
  }
  if (file) {
    const media = sources[i].media;
    const next = media.includes(file)
      ? media.filter((id) => id !== file)
      : [...media, file];
    return {
      sources: sources.map((s, n) => (n === i ? { ...s, media: next } : s)),
    };
  }
  if (i === 0) return {};
  const data = { ...snapshot };
  for (let j = i - 1; j < steps.length; j++) {
    const value = snapshot[steps[j + 1]];
    if (value === undefined) delete data[steps[j]];
    else data[steps[j]] = value;
  }
  return { sources: sources.filter((_, n) => n !== i), snapshot: data };
}

export function submission(
  change: Change,
  files: Asset[],
  journal: (Asset | undefined)[],
  submitted?: boolean,
): Change {
  // Once sent, the exact snapshot and cover are part of the operation digest.
  // A changed catalog must not mutate the retry, even if its preview is gone.
  if (submitted) return change;
  const selected = [...journal, ...files];
  const cover = selected.some((a) => a?.id === change.cover)
    ? change.cover
    : undefined;
  return { ...change, cover, uploads: files.map((a) => a.id) };
}
