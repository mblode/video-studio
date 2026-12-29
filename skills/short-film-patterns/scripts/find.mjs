#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const FIELDS = {
  by: "turn_by",
  ending: "ending",
  engine: "engine",
  kind: "kind",
  span: "span",
  turn: "turn_type",
  words: "words",
};

const print = (text) => process.stdout.write(`${text}\n`);

const HELP = `Find award-level shorts that solve a similar story problem.

  node find.mjs [filters] [--limit 8] [--json]
  node find.mjs --stats [filters]

  --engine bond|pursuit|quest|rivalry|deception|transformation|life-span|moral-test|misunderstanding|escalation|portrait
  --turn   gives-something-up|discovery|recognition|refusal|acceptance|choice-to-stay|rescue|accident|trick
  --by     protagonist|helper|antagonist|chance|none
  --ending reunion|loss-accepted|irony|triumph|passing-on|return|defeat|open
  --words  none|sparse|narrated|spoken        --span scene|day|weeks|years|lifetime
  --set    pixar|oscar-animated|oscar-live-action|oscar-documentary
  --kind   story (default)|gag|nonfiction|essay|abstract|any
  --carrier            only films where one object changes meaning
  --generations        only films driven by family generations
  --since 1980         from this year on
  --grep "chair|shoe"  match any text field

Repeat a filter or separate values with commas to accept several.`;

const list = { multiple: true, type: "string" };
const { values: opt } = parseArgs({
  options: {
    by: list,
    carrier: { type: "boolean" },
    ending: list,
    engine: list,
    generations: { type: "boolean" },
    grep: { type: "string" },
    help: { short: "h", type: "boolean" },
    json: { type: "boolean" },
    kind: { default: ["story"], ...list },
    limit: { default: "8", type: "string" },
    set: list,
    since: { type: "string" },
    span: list,
    stats: { type: "boolean" },
    turn: list,
    words: list,
  },
});

const films = readFileSync(
  new URL("../data/films.jsonl", import.meta.url),
  "utf-8"
)
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));

const split = (value) => value?.flatMap((item) => item.split(","));

for (const [flag, field] of Object.entries(FIELDS)) {
  const known = new Set(films.map((film) => film[field]));
  for (const value of split(opt[flag]) ?? []) {
    if (!known.has(value) && value !== "any") {
      throw new Error(
        `--${flag} ${value} matches no coded value. Use one of: ${[...known].filter(Boolean).toSorted().join(", ")}`
      );
    }
  }
}

const pattern = opt.grep ? new RegExp(opt.grep, "iu") : undefined;
const hits = films.filter(
  (film) =>
    Object.entries(FIELDS).every(([flag, field]) => {
      const wanted = split(opt[flag]);
      return !wanted || wanted.includes("any") || wanted.includes(film[field]);
    }) &&
    (!opt.set || split(opt.set).some((name) => film.sets.includes(name))) &&
    (!opt.carrier || film.carrier) &&
    (!opt.generations || film.generations) &&
    (!opt.since || film.year >= Number(opt.since)) &&
    (!pattern || pattern.test(JSON.stringify(film)))
);

const shown = hits.slice(0, Number(opt.limit));

if (opt.help) {
  print(HELP);
} else if (opt.stats) {
  const count = (field) => {
    const totals = {};
    for (const film of hits) {
      const key =
        field === "carrier" ? Boolean(film.carrier) : (film[field] ?? "null");
      totals[key] = (totals[key] ?? 0) + 1;
    }
    return Object.fromEntries(
      Object.entries(totals).toSorted((a, b) => b[1] - a[1])
    );
  };
  const minutes = hits
    .map((film) => film.runtime_min)
    .filter((value) => typeof value === "number")
    .toSorted((a, b) => a - b);
  print(
    JSON.stringify(
      {
        films: hits.length,
        medianMinutes: minutes[Math.floor(minutes.length / 2)] ?? null,
        ...Object.fromEntries(
          [
            "engine",
            "turn_type",
            "turn_by",
            "ending",
            "words",
            "span",
            "carrier",
            "principals",
          ].map((field) => [field, count(field)])
        ),
      },
      null,
      2
    )
  );
} else if (opt.json) {
  print(JSON.stringify(shown, null, 2));
} else {
  for (const film of shown) {
    print(
      [
        `${film.title} (${film.year}) ${film.sets.join(", ")}`,
        `  ${film.logline}`,
        `  turn: ${film.turn} [${film.turn_type}, by ${film.turn_by}]`,
        film.carrier &&
          `  object: ${film.carrier}: ${(film.carrier_states ?? []).join(" > ")}`,
        film.final_image && `  last image: ${film.final_image}`,
        `  borrow: ${film.craft}`,
        `  ${film.confidence} confidence, ${film.evidence_url}`,
      ]
        .filter(Boolean)
        .join("\n")
    );
  }
  print(`\n${shown.length} of ${hits.length} matches`);
}
