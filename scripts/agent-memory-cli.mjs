// SPDX-License-Identifier: AGPL-3.0-only
// The memory commands of noyau-agent.mjs beyond notes: work card, search, recall and project facts.
export const MEMORY_ACTIONS = ["work", "search", "recall", "project"];

export const MEMORY_HELP = `- memory self work [--objective "…"] [--done "…"] [--doing "…"] [--next "…"] [--blocked "…"]
                            : Update your work card. It comes first at launch and in a move to another engine.
- memory self search "words" : Search facts, notes (archived too) and the conversations of the previous engines.
- memory self recall <id> [--from <n>] : Read one item found by a search or named in an excerpt.
- memory self project list  : Facts shared by the agents of your project, with their state.
- memory self project set <subject.key> "fact" [--kind constraint|state|decision|howto] [--days <n>] [--commit <sha>] [--file <path>]… [--private]
                            : One fact per subject; writing it again replaces it. A state expires after 7 days unless --days says otherwise.
- memory self project confirm <key> --commit <sha> | --file <path> | --proof "command you ran" : A fact is still true, and how you checked it. Only a person confirms a constraint.
- memory self project archive <key> : A fact is no longer true. A constraint, or a fact a person wrote, chose, confirmed or pinned, only changes once a person agrees.`;

const WORK = ["objective", "done", "doing", "next", "blocked"];

// Takes `--name value` out of the list, wherever it is. Repeated: every value.
function options(list, names, flags = []) {
  const found = {};
  const rest = [];
  for (let index = 0; index < list.length; index += 1) {
    const name = list[index].startsWith("--") ? list[index].slice(2) : null;
    if (flags.includes(name)) found[name] = true;
    else if (names.includes(name)) {
      const value = list[index += 1];
      if (value === undefined) throw new Error(`Missing value after --${name}.`);
      (found[name] ||= []).push(value);
    } else if (name) throw new Error(`Unknown option --${name}.`);
    else rest.push(list[index]);
  }
  return { found, rest };
}

const one = (values) => values?.at(-1);

async function projectAction({ api, pathname, args }) {
  const [action = "list", ...others] = args;
  const { found, rest } = options(others, ["kind", "days", "commit", "file", "proof"], ["private"]);
  const [key, ...words] = rest;
  if (action === "list") {
    const { facts } = await api(`${pathname}/facts`);
    return facts.length ? facts.map((fact) => `${fact.id} [${fact.key}] ${fact.text} (${[fact.kind, fact.status, ...(fact.doubt?.reasons || []).map(({ kind, name }) => (kind === "file" ? `${name} no longer exists` : `${name} has been merged since`)), fact.visibility === "private" && "private", fact.request && "change waiting for a person"].filter(Boolean).join(", ")})`).join("\n") : "No project facts yet.";
  }
  if (!key) throw new Error("Missing the fact's key.");
  if (action === "set") {
    const body = { key, text: words.join(" "), kind: one(found.kind), days: one(found.days), commit: one(found.commit), files: found.file, ...(found.private ? { visibility: "private" } : {}) };
    const { fact, ...result } = await api(`${pathname}/facts`, { method: "POST", body: JSON.stringify(body) });
    return { ...(fact ? { id: fact.id, key: fact.key, expiresAt: fact.expiresAt } : {}), ...result, ...(result.similar?.length ? { hint: "Close to existing facts: if one says the same, archive it." } : {}) };
  }
  if (!["confirm", "archive"].includes(action)) throw new Error("Usage: memory self project [list | set <key> \"fact\" | confirm <key> | archive <key>]");
  const body = action === "confirm" ? { commit: one(found.commit), files: found.file, proof: one(found.proof) } : {};
  return api(`${pathname}/facts/${encodeURIComponent(key)}/${action}`, { method: "POST", body: JSON.stringify(body) });
}

/** @returns what to print. */
export async function memoryAction({ api, pathname, action, args }) {
  if (action === "project") return projectAction({ api, pathname, args });
  if (action === "work") {
    const { found, rest } = options(args, WORK);
    if (rest.length) throw new Error(`Name the field: ${WORK.map((name) => `--${name}`).join(", ")}.`);
    return api(`${pathname}/work`, { method: "PUT", body: JSON.stringify(Object.fromEntries(Object.entries(found).map(([name, values]) => [name, one(values)]))) });
  }
  if (action === "search") {
    const { results } = await api(`${pathname}/search?q=${encodeURIComponent(args.join(" "))}`);
    return results.length ? results.map((item) => `${item.id} · ${item.source} · ${item.status} · ${String(item.at || "").slice(0, 10)}\n${item.text}`).join("\n\n") : "Nothing found.";
  }
  const { found, rest } = options(args, ["from"]);
  if (!rest[0]) throw new Error("Missing the item's ID.");
  return (await api(`${pathname}/items/${encodeURIComponent(rest[0])}${found.from ? `?from=${encodeURIComponent(one(found.from))}` : ""}`)).text;
}
