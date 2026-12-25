// Every version renovate.json5 holds back on purpose, and what its watcher
// reads to learn that the reason is gone. The weekly workflow and the check in
// check.test.mjs both read this list: a hold in renovate.json5 that no entry
// here names, or names with another range, fails the unit tests.
//
// `rules` and `constraints` repeat the hold as renovate.json5 writes it.
// `watch.kind` picks the condition (verdicts.mjs); `issue` is what the opened
// issue says.

export const WORKFLOW_PATH = ".github/workflows/hold-watch.yml";
export const WATCH_SCRIPT = "scripts/ci/hold-watch/run.mjs";

/** The jobs that install or build a version newer than the project uses. */
export const PROBES = {
  npm: { job: "probe-npm", script: "scripts/ci/hold-watch/probe-npm.mjs", env: "NPM_PROBE" },
  otel: { job: "probe-otel", script: "scripts/ci/hold-watch/probe-otel.mjs", env: "OTEL_PROBE" },
};

export const OTEL_PACKAGES = [
  "@opentelemetry/api",
  "@opentelemetry/auto-instrumentations-node",
  "@opentelemetry/exporter-trace-otlp-http",
  "@opentelemetry/resources",
  "@opentelemetry/sdk-node",
];

const MLS_README = "mobile/modules/two42-mls/README.md";

// checkHolds() fails the unit tests while the config and this file name different ranges.
const SAME_RANGE =
  "If the pull request raises a range and keeps the rule, set the same range in this hold's entry in " +
  "`scripts/ci/hold-watch/holds.mjs`. The `Unit tests` check fails while the two differ.";

export const HOLDS = [
  {
    id: "npm-12-guard",
    name: "npm below 12",
    constraints: { npm: "^11" },
    rules: [{ packages: ["npm"], allowedVersions: "<12.0.0" }],
    watch: { kind: "npm-probe", probe: PROBES.npm },
    issue: {
      title: ({ versions }) =>
        `npm ${versions.npm} fixes the lockfile failure — remove Renovate's npm 11 constraint`,
      why: ({ versions }) =>
        `npm ${versions.npm} runs a lockfile-only install of \`@tailwindcss/oxide\` without ` +
        "`EALLOWREMOTE`, so [npm/cli#9800](https://github.com/npm/cli/issues/9800) no longer blocks Renovate.",
      move: ["Delete the `constraints` entry and the `npm` package rule. No other file moves with them."],
      check: [
        'Tick the rebase box on an open Renovate npm pull request, or wait for the next one, and confirm it has no "Artifact update problem" comment.',
        "Renovate uses the newest npm that has passed its minimum release age, so a release from the last few days may not be the one it runs yet.",
      ],
    },
  },
  {
    id: "fullcalendar-v7-guard",
    name: "FullCalendar below 7",
    rules: [{ packages: ["@fullcalendar/**"], allowedVersions: "<7.0.0" }],
    watch: { kind: "all-stable", prefix: "@fullcalendar/" },
    issue: {
      title: () => "FullCalendar v7 is fully stable — enable the Renovate upgrade",
      why: () => "Every `@fullcalendar` package the project installs now has a stable version 7.",
      move: [
        'Change the rule\'s `allowedVersions` from `"<7.0.0"` to `"<8.0.0"`, or delete the rule. Renovate then opens one grouped pull request that moves every `@fullcalendar` package in `package.json` and the lockfile.',
        "`components/events/EventCalendarView.impl.tsx` is the only code that uses FullCalendar; it moves in that pull request if version 7 changes what it calls.",
        SAME_RANGE,
      ],
      check: [
        "The build passes and the calendar still works, checked against the [FullCalendar v7 upgrade guide](https://fullcalendar.io/docs/upgrading-from-v6).",
      ],
    },
  },
  {
    id: "node-runtime-guard",
    name: "Node and its types below 27",
    rules: [{ packages: ["node", "@types/node"], allowedVersions: "<27.0.0" }],
    // On `reviewBy` the watcher opens a review issue even if Vercel has not moved.
    watch: { kind: "vercel-node", reviewBy: "2027-04-01" },
    issue: {
      title: ({ versions }) => `Vercel now runs Node ${versions.node} — lift the node-runtime-guard`,
      why: ({ versions }) =>
        "Vercel's [supported Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) " +
        `now include **${versions.node}.x**.`,
      move: [
        "Raise the rule's `allowedVersions`.",
        "In the same pull request, set `engines.node` in `package.json` to the new major, move `@types/node` to it, and set every `setup-node` `node-version` in `.github/workflows/` to it. Renovate reads its config from `main`, so it cannot make those bumps inside that pull request.",
        SAME_RANGE,
      ],
      check: ["CI is green on the new major before the merge, so Vercel never deploys a runtime CI has not tested."],
    },
    reviewIssue: {
      title: ({ heldMajor }) => `Review the Node ${heldMajor} runtime guard`,
      why: ({ date, heldMajor }) =>
        `The hold passed its review date (${date}), and Vercel still lists nothing newer than Node ${heldMajor}.`,
      move: [
        "Nothing in the rule changes unless the project moves to another Node major.",
        "To keep the hold, set `reviewBy` in `scripts/ci/hold-watch/holds.mjs` to a new date.",
      ],
      check: [
        "Whether the held Node major is still the right target: its support window, and Vercel's changelog. Then set a new date or upgrade.",
      ],
    },
  },
  {
    id: "eslint-10-guard",
    name: "ESLint below 10",
    rules: [{ packages: ["eslint"], allowedVersions: "<10.0.0" }],
    watch: { kind: "peer", reads: "eslint-plugin-react", peer: "eslint" },
    issue: {
      title: ({ versions }) =>
        `eslint-plugin-react ${versions["eslint-plugin-react"]} accepts ESLint 10 — lift the ESLint hold`,
      why: ({ versions, range, candidate }) =>
        `\`eslint-plugin-react\` ${versions["eslint-plugin-react"]} accepts \`eslint\` \`${range}\`, ` +
        `and eslint ${candidate} is inside that range.`,
      move: [
        "Delete the rule, or raise its `allowedVersions`. Renovate then opens the pull request that moves `eslint` in `package.json` and the lockfile.",
        SAME_RANGE,
      ],
      check: [
        "The other plugins `eslint-config-next` brings in accept ESLint 10.",
        "`npm run lint` passes on the new version.",
      ],
    },
  },
  {
    id: "typescript-7-guard",
    name: "TypeScript below 7",
    rules: [{ packages: ["typescript"], allowedVersions: "<7.0.0" }],
    watch: { kind: "peer", reads: "typescript-eslint", peer: "typescript" },
    issue: {
      title: ({ versions }) =>
        `typescript-eslint ${versions["typescript-eslint"]} accepts TypeScript 7 — lift the TypeScript hold`,
      why: ({ versions, range, candidate }) =>
        `\`typescript-eslint\` ${versions["typescript-eslint"]} accepts \`typescript\` \`${range}\`, ` +
        `and typescript ${candidate} is inside that range.`,
      move: [
        "Delete the rule, or raise its `allowedVersions`. Renovate then opens the pull request that moves `typescript` in `package.json` and the lockfile.",
        SAME_RANGE,
      ],
      check: [
        "`eslint-config-next` has its own `typescript` peer range; it must accept TypeScript 7 too.",
        "The type check, `npm run lint` and the build pass on the new version.",
      ],
    },
  },
  {
    id: "otel-3-guard",
    name: "the OpenTelemetry family",
    rules: [
      { packages: ["@opentelemetry/api"], allowedVersions: "<1.10.0" },
      {
        packages: ["@opentelemetry/sdk-node", "@opentelemetry/exporter-trace-otlp-http"],
        allowedVersions: "<0.300.0",
      },
      { packages: ["@opentelemetry/auto-instrumentations-node"], allowedVersions: "<0.82.0" },
      { packages: ["@opentelemetry/resources"], allowedVersions: "<3.0.0" },
    ],
    watch: { kind: "otel-trace", probe: PROBES.otel },
    issue: {
      title: () =>
        "The newest OpenTelemetry family builds with its packages traced — check a preview before lifting the hold",
      why: () =>
        "A production build with the versions below lists `forwarded-parse` and every dependency of " +
        "`@opentelemetry/auto-instrumentations-node` in `.next/server/instrumentation.js.nft.json`.\n\n" +
        "The watcher proved only that the build traces the packages. It did not deploy the build or send it a request.",
      move: [
        "Delete all four rules, or raise each `allowedVersions`, in one pull request.",
        "`package.json` and `package-lock.json` move with them: the five packages go up together, because each release pins the others.",
        SAME_RANGE,
      ],
      check: [
        "Deploy a preview with `OTEL_EXPORTER_OTLP_ENDPOINT` set and confirm that it serves requests. The failure this hold guards against shows only in the deployed function.",
      ],
    },
  },
  {
    id: "rusqlite-guard",
    name: "rusqlite below 0.38",
    rules: [{ packages: ["rusqlite"], managers: ["cargo"], allowedVersions: "<0.38.0" }],
    watch: { kind: "cargo-requirement", reads: "openmls_sqlite_storage", crate: "rusqlite" },
    issue: {
      title: ({ versions }) =>
        `openmls_sqlite_storage ${versions.openmls_sqlite_storage} needs a newer rusqlite — move the OpenMLS crates and rusqlite together`,
      why: ({ versions, range, held }) =>
        `\`openmls_sqlite_storage\` ${versions.openmls_sqlite_storage} needs \`rusqlite\` \`${range}\`, ` +
        `and no \`rusqlite\` release inside the held range \`${held}\` meets that.`,
      move: [
        `Move the OpenMLS crates and \`rusqlite\` together, in one pull request, as "Moving to a newer OpenMLS" in \`${MLS_README}\` says. Raise or delete the rule in that pull request.`,
        "`mobile/modules/two42-mls/rust/Cargo.toml` and `Cargo.lock` change, the library is rebuilt, and `rust/licenses.json` is regenerated.",
        SAME_RANGE,
      ],
      check: [
        "A store written by the old version still opens: copy one from a simulator before the move.",
        "The release notes of each OpenMLS crate, for storage changes.",
      ],
    },
  },
];

/** The holds a run covers: all of them, or the one named. Throws on an unknown id. */
export function selectHolds(input, holds = HOLDS) {
  const name = String(input ?? "").trim();
  if (name === "" || name === "all") return holds;
  const hold = holds.find((entry) => entry.id === name);
  if (!hold) throw new Error(`No hold is named "${name}".`);
  return [hold];
}
