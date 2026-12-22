import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  applyModules,
  deepMerge,
  installPlan,
  loadModules,
  loadProjectPrettier,
  makeRenderer,
  nodeEnginesStatus,
  nodeLtsStatus,
  nodeRuntimeStatus,
  nodeTypesStatus,
  renderCi,
  resolveSelection,
} from "../scripts/apply.mjs";
import { FAKES, KIT_ROOT, copyFixture, tmpDir } from "./helpers.mjs";

// La majeure de Node que le kit écrit par défaut (ADR 0011) : les tests en partent, sans la figer.
const KIT_NODE = JSON.parse(fs.readFileSync(path.join(KIT_ROOT, "modules/manifest.json"), "utf8"))
  .defaults.nodeVersion;

const render = (text, { vars = {}, selected = [] } = {}) => {
  const report = { unresolved: new Set() };
  const out = makeRenderer({ vars, selected: new Set(selected), report })(text);
  return { out, unresolved: [...report.unresolved] };
};

test("gabarit : {{var}} remplacée, inconnue laissée et signalée", () => {
  const { out, unresolved } = render("a {{x}} b {{y}}", { vars: { x: "1" } });
  assert.equal(out, "a 1 b {{y}}");
  assert.deepEqual(unresolved, ["y"]);
});

test("gabarit : {{#if}} évalué sur module sélectionné ou variable vraie", () => {
  const text = "{{#if a}}A{{/if}}|{{#if v}}V{{/if}}|{{#if w}}W{{/if}}";
  const { out } = render(text, { vars: { v: "1", w: "" }, selected: ["a"] });
  assert.equal(out, "A|V|");
});

test("gabarit : {{#if a+b}} exige que toutes les parties soient vraies", () => {
  const text = "{{#if a+b}}X{{/if}}";
  assert.equal(render(text, { selected: ["a", "b"] }).out, "X");
  assert.equal(render(text, { selected: ["a"] }).out, "");
});

test("deepMerge : union des tableaux sans doublon", () => {
  assert.deepEqual(deepMerge({ k: [1, 2] }, { k: [2, 3] }, false), { k: [1, 2, 3] });
});

test("deepMerge : fusion récursive, existant gagne sauf preferIncoming", () => {
  const existing = { a: { b: 1, c: 2 } };
  const incoming = { a: { b: 9, d: 4 } };
  assert.deepEqual(deepMerge(existing, incoming, false), { a: { b: 1, c: 2, d: 4 } });
  assert.deepEqual(deepMerge(existing, incoming, true), { a: { b: 9, c: 2, d: 4 } });
});

test("renderCi : une étape par module sélectionné, dans l'ordre", () => {
  const ci = renderCi(new Set(["core", "github-ci", "eslint", "vitest"]), {});
  const steps = [...ci.matchAll(/- run: pnpm (?!install)(\S+)/g)].map((m) => m[1]);
  assert.deepEqual(steps, ["typecheck", "lint:ci", "test", "build"]);
});

test("renderCi : Playwright ajoute l'installation du navigateur et test:e2e", () => {
  const ci = renderCi(new Set(["core", "github-ci", "playwright"]), {});
  assert.match(ci, /playwright install --with-deps chromium/);
  assert.match(ci, /- run: pnpm test:e2e/);
});

test("renderCi : Node lu dans package.json avec Volta, .nvmrc sinon", () => {
  const selected = new Set(["core", "github-ci"]);
  assert.match(renderCi(selected, { volta: "1" }), /node-version-file: package\.json/);
  assert.match(renderCi(selected, {}), /node-version-file: \.nvmrc/);
});

// Les variantes du ci.yml qui changent les permissions ou les jobs.
const CI_BASE = ["core", "github-ci", "prettier", "eslint", "vitest", "playwright", "a11y"];
const VERCEL = { vercelCheckName: "Vercel - demo: ci" };
const CI_VARIANTS = {
  standard: { selected: CI_BASE, vars: {} },
  "vercel-check": { selected: [...CI_BASE, "vercel-check"], vars: VERCEL },
  "a11yGate=advisory": { selected: CI_BASE, vars: { a11yGate: "advisory" } },
  // Deux jobs dans le workflow qui porte le statut Vercel (#77, ADR 0010).
  "vercel-check + a11yGate=advisory": {
    selected: [...CI_BASE, "vercel-check"],
    vars: { ...VERCEL, a11yGate: "advisory" },
  },
  // Job supabase séparé, hors du statut Vercel (ADR 0013).
  supabase: { selected: [...CI_BASE, "supabase"], vars: {} },
  "vercel-check + supabase": { selected: [...CI_BASE, "vercel-check", "supabase"], vars: VERCEL },
};
// Le mode par défaut (.nvmrc) : `run=volta` est déprécié et garde son propre test ci-dessus.
const renderVariant = ({ selected, vars }) => renderCi(new Set(selected), vars);

// Découpe le ci.yml en jobs : { nom: texte du job }.
const ciJobs = (ci) =>
  Object.fromEntries(
    ci
      .split("\njobs:\n")[1]
      .split(/\n(?=  [\w-]+:\n)/)
      .map((block) => [block.match(/^  ([\w-]+):/m)[1], block]),
  );

// Mettre à jour après un changement voulu : node --test --test-update-snapshots "test/*.test.mjs"
for (const [name, variant] of Object.entries(CI_VARIANTS)) {
  test(`renderCi : instantané du ci.yml (${name})`, (t) => {
    t.assert.snapshot(renderVariant(variant), { serializers: [(v) => v] });
  });
}

// Une étape d'un job rendu, repérée par son nom : texte, et script de `run: |` désindenté.
function ciStep(jobText, name) {
  const steps = jobText.split(/\n(?= {6}- )/).slice(1);
  const index = steps.findIndex((s) => s.includes(`- name: ${name}\n`));
  assert.notEqual(index, -1, `étape « ${name} » absente`);
  const text = steps[index];
  const run = text.split("run: |\n")[1] ?? "";
  const script = run
    .split("\n")
    .filter((l) => l.startsWith(" ".repeat(10)))
    .map((l) => l.slice(10))
    .join("\n");
  return { index, count: steps.length, text, script };
}

test("renderCi : statuses: write sur build ssi vercel-check, jamais actions: read", () => {
  for (const [name, variant] of Object.entries(CI_VARIANTS)) {
    const vercel = variant.selected.includes("vercel-check");
    const jobs = ciJobs(renderVariant(variant));
    assert.equal(/^ {6}statuses: write$/m.test(jobs.build), vercel, name);
    for (const [job, text] of Object.entries(jobs)) {
      assert.doesNotMatch(text, /actions: read/, `${name} : job ${job}`);
      if (job === "build") continue;
      assert.doesNotMatch(text, /statuses|VERCEL_CHECK/, `${name} : job ${job}`);
    }
  }
});

// L'action Vercel jugeait le premier job du run, quel qu'il soit (#77) : le job build pose son
// propre statut, en attente avant tout, puis à l'état du job en dernière étape, même après un
// échec.
test("renderCi : vercel-check, statut posé par le job build lui-même (ADR 0010)", () => {
  for (const name of ["vercel-check", "vercel-check + a11yGate=advisory"]) {
    const ci = renderVariant(CI_VARIANTS[name]);
    assert.doesNotMatch(ci, /repository-dispatch/, name);
    const { build } = ciJobs(ci);
    assert.match(build, /^ {4}env:\n {6}VERCEL_CHECK: "Vercel - demo: ci"$/m, name);
    const pending = ciStep(build, "Statut Vercel (en cours)");
    assert.equal(pending.index, 0, `${name} : statut en attente avant toute autre étape`);
    const result = ciStep(build, "Statut Vercel (résultat du job)");
    assert.equal(result.index, result.count - 1, `${name} : résultat en dernière étape`);
    assert.match(result.text, /^ {8}if: always\(\)$/m, name);
    assert.match(result.text, /^ {10}JOB_STATUS: \$\{\{ job\.status \}\}$/m, name);
    for (const step of [pending, result]) {
      assert.match(step.text, /GH_TOKEN: \$\{\{ github\.token \}\}/, name);
    }
  }
});

// Lance un script d'étape rendu avec le faux gh et l'environnement d'un runner (VERCEL_CHECK lu
// dans le job rendu) ; renvoie les appels reçus par gh.
function runStatusScript(script, env) {
  const dir = tmpDir();
  const log = path.join(dir, "gh.log");
  fs.writeFileSync(log, "");
  const result = spawnSync("bash", ["-e", "-c", script], {
    encoding: "utf8",
    env: {
      PATH: `${FAKES}${path.delimiter}${process.env.PATH}`,
      FAKE_GH_LOG: log,
      FAKE_GH_SCENARIO: JSON.stringify({ "api repos/demo/app/statuses/": {} }),
      GITHUB_REPOSITORY: "demo/app",
      GITHUB_SHA: "0123abc",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_RUN_ID: "42",
      GH_TOKEN: "jeton",
      ...env,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  return fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

const field = (call, key) => call.find((arg) => arg.startsWith(`${key}=`));

test("renderCi : vercel-check, seul un job réussi pose success", () => {
  const { build } = ciJobs(renderVariant(CI_VARIANTS["vercel-check + a11yGate=advisory"]));
  const VERCEL_CHECK = build.match(/^ {6}VERCEL_CHECK: "(.*)"$/m)[1];
  const [pending] = runStatusScript(ciStep(build, "Statut Vercel (en cours)").script, {
    VERCEL_CHECK,
  });
  assert.equal(pending[1], "repos/demo/app/statuses/0123abc");
  assert.equal(field(pending, "state"), "state=pending");
  assert.equal(field(pending, "context"), "context=Vercel - demo: ci");
  const result = ciStep(build, "Statut Vercel (résultat du job)").script;
  const expected = { success: "success", failure: "failure", cancelled: "failure", "": "failure" };
  for (const [jobStatus, state] of Object.entries(expected)) {
    const calls = runStatusScript(result, { VERCEL_CHECK, JOB_STATUS: jobStatus });
    assert.equal(calls.length, 1, `job.status=${jobStatus}`);
    assert.equal(calls[0][1], "repos/demo/app/statuses/0123abc");
    assert.equal(field(calls[0], "state"), `state=${state}`, `job.status=${jobStatus}`);
    assert.equal(field(calls[0], "context"), "context=Vercel - demo: ci");
  }
});

test("renderCi : chaque job a un délai maximum", () => {
  for (const [name, variant] of Object.entries(CI_VARIANTS)) {
    const jobs = ciJobs(renderVariant(variant));
    assert.ok(Object.keys(jobs).length > 0, name);
    for (const [job, text] of Object.entries(jobs)) {
      assert.match(text, /^ {4}timeout-minutes: \d+$/m, `${name} : job ${job}`);
    }
  }
});

test("renderCi : navigateurs Playwright en cache avant chaque installation", () => {
  for (const [name, variant] of Object.entries(CI_VARIANTS)) {
    for (const [job, text] of Object.entries(ciJobs(renderVariant(variant)))) {
      if (!text.includes("playwright install")) continue;
      const cache = text.indexOf("path: ~/.cache/ms-playwright");
      assert.ok(cache !== -1, `${name} : job ${job} sans cache`);
      assert.ok(cache < text.indexOf("playwright install"), `${name} : job ${job}`);
      assert.match(text, /key: playwright-.*steps\.playwright\.outputs\.version/);
    }
  }
});

test("resolveSelection : core toujours présent, dépendances ajoutées, ordre du manifeste", () => {
  const all = loadModules();
  const ids = resolveSelection(all, ["github-ci"]).map((m) => m.id);
  assert.equal(ids[0], "core");
  assert.ok(ids.includes("github-ci"));
  assert.throws(() => resolveSelection(all, ["inconnu"]), /Module inconnu/);
});

// ---------------------------------------------------------------------------------------------
// Sync à trois voies : un test par cas de l'ADR 0008 (base B, projet P, kit K).

const LOCK = ".claude/kit.lock.json";
const BASE = ".claude/kit/base.json";
const CI = ".github/workflows/ci.yml";
const TSCONFIG = "tsconfig.json";
const VARS = { owner: "TwelveLab12", boardNumber: "1" };
// Rendu d'une version précédente du kit : base et projet qui diffèrent du rendu actuel.
const OLD = "# rendu d'une version précédente du kit\n";

const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), "utf8");
const readJsonIn = (dir, rel) => JSON.parse(read(dir, rel));
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));
function writeIn(dir, rel, content) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
}
function editJson(dir, rel, edit) {
  const value = readJsonIn(dir, rel);
  edit(value);
  writeIn(dir, rel, JSON.stringify(value, null, 2) + "\n");
}
// Fichier et cas de chaque entrée du rapport, sans les chemins des propositions.
const cases = (entries) => entries.map(({ file, case: id }) => ({ file, case: id }));

async function applyFromLock(dir, options = {}) {
  const lock = readJsonIn(dir, LOCK);
  const mods = resolveSelection(loadModules(), lock.modules);
  return applyModules(dir, mods, lock.vars, { fresh: false, dryRun: false, install: false, ...options });
}

// Projet équipé par le kit (lock et base), sans create-next-app : `create` sur un package.json nu.
async function createProject(modules = ["core", "github-ci"]) {
  const dir = copyFixture("sample");
  fs.rmSync(path.join(dir, ".claude"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src"));
  const mods = resolveSelection(loadModules(), modules);
  await applyModules(dir, mods, VARS, { fresh: true, dryRun: false, install: false });
  return dir;
}

// Le Prettier du projet (faux : il retire les espaces en fin de ligne), avec un plugin installé dans
// le projet et absent du dossier courant, comme prettier-plugin-tailwindcss pendant `create`.
function installFakePrettier(dir) {
  fs.cpSync(path.join(KIT_ROOT, "test/fakes/prettier"), path.join(dir, "node_modules/prettier"), {
    recursive: true,
  });
  writeIn(dir, "node_modules/fake-prettier-plugin/package.json", '{ "name": "fake-prettier-plugin" }\n');
  writeIn(dir, "node_modules/fake-prettier-plugin/index.js", "module.exports = {};\n");
  writeIn(dir, ".prettierrc.json", '{ "plugins": ["fake-prettier-plugin"] }\n');
}

// Pendant `create`, Prettier est absent au premier essai et installé ensuite. Node 24 garde en cache
// une résolution qui a échoué : il ne faut pas chercher un paquet avant qu'il soit installé.
test("Prettier installé en cours de passage : trouvé malgré un premier essai sans lui", async () => {
  const dir = copyFixture("sample");
  fs.mkdirSync(path.join(dir, "node_modules/autre"), { recursive: true });
  assert.equal(await loadProjectPrettier(dir), null);
  installFakePrettier(dir);
  assert.ok(await loadProjectPrettier(dir));
});

// #73 : sans tailwindStylesheet, le plugin ignore les tokens @theme du projet (bg-card rangé en
// tête) ; sans tailwindFunctions, il ne trie pas les classes passées à cn() et cva().
const PRETTIERRC = ".prettierrc.json";
const PRETTIER_BASE = { semi: true, singleQuote: false, printWidth: 100 };

test("Prettier : avec tailwind-shadcn, feuille du projet et fonctions cn/cva déclarées", async () => {
  const dir = await createProject(["core", "prettier", "tailwind-shadcn"]);
  assert.deepEqual(readJsonIn(dir, PRETTIERRC), {
    ...PRETTIER_BASE,
    plugins: ["prettier-plugin-tailwindcss"],
    tailwindStylesheet: "./src/app/globals.css",
    tailwindFunctions: ["cn", "cva"],
  });
  assert.deepEqual((await applyFromLock(dir)).written, []);
});

test("Prettier : la feuille suit le projet dont app/ est à la racine", async () => {
  // Projet existant sans base (adoption) : le fichier est proposé, pas écrit.
  const dir = copyFixture("sample");
  const mods = resolveSelection(loadModules(), ["core", "prettier", "tailwind-shadcn"]);
  const report = await applyModules(dir, mods, VARS, { fresh: false, dryRun: false, install: false });
  const { proposal } = report.missing.find(({ file }) => file === PRETTIERRC);
  assert.equal(JSON.parse(fs.readFileSync(proposal, "utf8")).tailwindStylesheet, "./app/globals.css");
});

test("Prettier : sans tailwind-shadcn, ni plugin ni option Tailwind", async () => {
  const dir = await createProject(["core", "prettier"]);
  assert.deepEqual(readJsonIn(dir, PRETTIERRC), PRETTIER_BASE);
});

test("N1 : un fichier reformaté par le projet n'est pas un écart", async () => {
  const dir = await createProject();
  installFakePrettier(dir);
  writeIn(dir, CI, read(dir, CI).replace(/\n/g, "  \n"));
  const report = await applyFromLock(dir);
  assert.deepEqual([report.written, report.drifts], [[], []]);
});

test("N2 : une action montée par le projet n'est pas un écart et n'est pas redescendue", async () => {
  const dir = await createProject();
  writeIn(dir, CI, read(dir, CI).replace("actions/checkout@v7", "actions/checkout@v8"));
  const report = await applyFromLock(dir);
  assert.match(read(dir, CI), /actions\/checkout@v8/);
  assert.deepEqual([report.written, report.drifts], [[], []]);
});

test("N2 : une action montée par le kit est écrite, la plus haute des deux versions gagne", async () => {
  const dir = await createProject();
  // Le kit passe checkout de v6 à v7 ; Dependabot a monté setup-node en v9 dans le projet.
  const previous = read(dir, CI).replace("actions/checkout@v7", "actions/checkout@v6");
  editJson(dir, BASE, (base) => (base.files[CI] = previous));
  writeIn(dir, CI, previous.replace("actions/setup-node@v7", "actions/setup-node@v9"));
  const report = await applyFromLock(dir);
  assert.ok(report.written.includes(CI));
  assert.match(read(dir, CI), /actions\/checkout@v7/);
  assert.match(read(dir, CI), /actions\/setup-node@v9/);
  assert.deepEqual(report.drifts, []);
});

test("N2 : une référence SHA est un écart", async () => {
  const dir = await createProject();
  writeIn(dir, CI, read(dir, CI).replace("actions/checkout@v7", `actions/checkout@${"a".repeat(40)}`));
  const before = read(dir, CI);
  const report = await applyFromLock(dir);
  assert.equal(read(dir, CI), before);
  assert.deepEqual(cases(report.drifts), [{ file: CI, case: "F4" }]);
});

test("F0 : un projet identique au kit → rien n'est écrit", async () => {
  const dir = await createProject();
  // Mêmes clés, autre mise en forme : package.json n'est pas réécrit pour autant.
  writeIn(dir, "package.json", JSON.stringify(readJsonIn(dir, "package.json")));
  const report = await applyFromLock(dir);
  assert.deepEqual(report.written, []);
  assert.deepEqual([report.drifts, report.proposals, report.conflicts, report.missing], [[], [], [], []]);
});

test("F1 : un élément nouveau dans le kit → fichier écrit, clé ajoutée", async () => {
  const dir = await createProject();
  // Absents de la base et du projet : comme un fichier ou un script que le kit vient d'ajouter.
  for (const rel of [".gitattributes", TSCONFIG]) fs.rmSync(path.join(dir, rel));
  editJson(dir, "package.json", (pkg) => delete pkg.scripts.typegen);
  editJson(dir, BASE, (base) => {
    delete base.files[".gitattributes"];
    delete base.files[TSCONFIG];
    delete base.packageJson["scripts.typegen"];
  });
  const report = await applyFromLock(dir);
  for (const rel of [".gitattributes", TSCONFIG]) assert.ok(report.written.includes(rel), rel);
  assert.equal(readJsonIn(dir, "package.json").scripts.typegen, "next typegen");
});

test("F2 : sans base, un élément présent qui diffère → managed signalé, seed proposé, clé en conflit", async () => {
  const dir = await createProject();
  writeIn(dir, CI, "# ci du projet\n");
  writeIn(dir, TSCONFIG, '{ "projet": true }\n');
  editJson(dir, "package.json", (pkg) => (pkg.scripts.typecheck = "tsc --noEmit"));
  editJson(dir, BASE, (base) => {
    delete base.files[CI];
    delete base.files[TSCONFIG];
    delete base.packageJson["scripts.typecheck"];
  });
  const report = await applyFromLock(dir);
  assert.equal(read(dir, CI), "# ci du projet\n");
  assert.equal(read(dir, TSCONFIG), '{ "projet": true }\n');
  assert.deepEqual(cases(report.drifts), [{ file: CI, case: "F2" }]);
  assert.match(fs.readFileSync(report.drifts[0].proposal, "utf8"), /^name: CI$/m);
  assert.deepEqual(cases(report.proposals), [{ file: TSCONFIG, case: "F2" }]);
  assert.deepEqual(report.conflicts, [
    { field: "scripts.typecheck", case: "F2", current: "tsc --noEmit", kit: "next typegen && tsc --noEmit" },
  ]);
});

test("F3 : un élément intact, le kit a changé → fichier réécrit, clé mise à jour", async () => {
  const dir = await createProject();
  const kitCi = read(dir, CI);
  for (const rel of [CI, TSCONFIG]) writeIn(dir, rel, OLD);
  editJson(dir, "package.json", (pkg) => (pkg.scripts.typecheck = "tsc"));
  editJson(dir, BASE, (base) => {
    base.files[CI] = OLD;
    base.files[TSCONFIG] = OLD;
    base.packageJson["scripts.typecheck"] = "tsc";
  });
  const report = await applyFromLock(dir);
  assert.equal(read(dir, CI), kitCi);
  assert.notEqual(read(dir, TSCONFIG), OLD);
  assert.equal(readJsonIn(dir, "package.json").scripts.typecheck, "next typegen && tsc --noEmit");
  assert.deepEqual([report.drifts, report.proposals, report.conflicts], [[], [], []]);
});

test("F4 : managed modifié, kit inchangé → écart signalé, fichier intact ; seed ou clé modifiés → rien", async () => {
  const dir = await createProject();
  const kitCi = read(dir, CI);
  writeIn(dir, CI, kitCi.replace("contents: read", "contents: read\n      actions: read"));
  writeIn(dir, TSCONFIG, '{ "perso": true }\n');
  editJson(dir, "package.json", (pkg) => (pkg.scripts.typecheck = "tsc --noEmit"));
  const before = read(dir, CI);
  const report = await applyFromLock(dir);
  assert.equal(read(dir, CI), before);
  assert.deepEqual(cases(report.drifts), [{ file: CI, case: "F4" }]);
  assert.equal(fs.readFileSync(report.drifts[0].proposal, "utf8"), kitCi);
  assert.equal(read(dir, TSCONFIG), '{ "perso": true }\n');
  assert.equal(readJsonIn(dir, "package.json").scripts.typecheck, "tsc --noEmit");
  assert.deepEqual([report.written, report.proposals, report.conflicts], [[], [], []]);
});

test("F5 : modifié des deux côtés → écart ou proposition, rien d'écrasé ; le conflit de clé montre B, P et K", async () => {
  const dir = await createProject();
  const kitTsconfig = read(dir, TSCONFIG);
  writeIn(dir, CI, "# ci du projet\n");
  writeIn(dir, TSCONFIG, '{ "perso": true }\n');
  editJson(dir, "package.json", (pkg) => (pkg.scripts.typecheck = "tsc --noEmit"));
  editJson(dir, BASE, (base) => {
    base.files[CI] = OLD;
    base.files[TSCONFIG] = OLD;
    base.packageJson["scripts.typecheck"] = "tsc";
  });
  const report = await applyFromLock(dir);
  assert.equal(read(dir, CI), "# ci du projet\n");
  assert.equal(read(dir, TSCONFIG), '{ "perso": true }\n');
  assert.deepEqual(cases(report.drifts), [{ file: CI, case: "F5" }]);
  assert.deepEqual(cases(report.proposals), [{ file: TSCONFIG, case: "F5" }]);
  // base/ et kit/ montrent ce que le kit a changé, sans deviner.
  const [proposal] = report.proposals;
  assert.equal(fs.readFileSync(proposal.base, "utf8"), OLD);
  assert.equal(fs.readFileSync(proposal.proposal, "utf8"), kitTsconfig);
  assert.deepEqual(report.conflicts, [
    {
      field: "scripts.typecheck",
      case: "F5",
      base: "tsc",
      current: "tsc --noEmit",
      kit: "next typegen && tsc --noEmit",
    },
  ]);
});

// #76 : le canary vérifie que typecheck échoue sur un switch incomplet ; ici, que l'option atteint
// un projet équipé avant elle.
test("core : noImplicitReturns, écrit dans un tsconfig.json intact (F3), proposé s'il est modifié (F5)", async () => {
  const dir = await createProject();
  const kitTsconfig = read(dir, TSCONFIG);
  const previous = kitTsconfig.replace(/^ *"noImplicitReturns": true,\n/m, "");
  assert.notEqual(previous, kitTsconfig);
  writeIn(dir, TSCONFIG, previous);
  editJson(dir, BASE, (base) => (base.files[TSCONFIG] = previous));
  assert.ok((await applyFromLock(dir)).written.includes(TSCONFIG));
  assert.equal(read(dir, TSCONFIG), kitTsconfig);

  const custom = previous.replace('"exclude": ["node_modules", ', '"exclude": ["node_modules", "src/sw", ');
  assert.notEqual(custom, previous);
  writeIn(dir, TSCONFIG, custom);
  editJson(dir, BASE, (base) => (base.files[TSCONFIG] = previous));
  const report = await applyFromLock(dir);
  assert.equal(read(dir, TSCONFIG), custom);
  assert.deepEqual(cases(report.proposals), [{ file: TSCONFIG, case: "F5" }]);
  assert.equal(fs.readFileSync(report.proposals[0].proposal, "utf8"), kitTsconfig);
});

test("F6 : supprimé par le projet → pas recréé, le managed est signalé", async () => {
  const dir = await createProject();
  for (const rel of [CI, TSCONFIG]) fs.rmSync(path.join(dir, rel));
  editJson(dir, "package.json", (pkg) => delete pkg.scripts.typecheck);
  const report = await applyFromLock(dir);
  for (const rel of [CI, TSCONFIG]) assert.ok(!exists(dir, rel), rel);
  assert.equal(readJsonIn(dir, "package.json").scripts.typecheck, undefined);
  assert.deepEqual(cases(report.drifts), [{ file: CI, case: "F6" }]);
  assert.deepEqual([report.written, report.proposals, report.conflicts], [[], [], []]);
});

test("bloc : intact, il suit le kit (F3, module ajouté) ; modifié par le projet, il est signalé (F4)", async () => {
  const dir = await createProject();
  const withEslint = resolveSelection(loadModules(), ["core", "github-ci", "eslint"]);
  await applyModules(dir, withEslint, readJsonIn(dir, LOCK).vars, {
    fresh: false,
    dryRun: false,
    install: false,
  });
  assert.match(read(dir, "CLAUDE.md"), /^@\.claude\/kit\/eslint\.md$/m);
  writeIn(dir, "CLAUDE.md", read(dir, "CLAUDE.md").replace("@.claude/kit/core.md", "@docs/perso.md"));
  const report = await applyFromLock(dir);
  assert.match(read(dir, "CLAUDE.md"), /^@docs\/perso\.md$/m);
  assert.deepEqual(report.drifts.map(({ file, block, case: id }) => ({ file, block, case: id })), [
    { file: "CLAUDE.md", block: "claude-kit", case: "F4" },
  ]);
});

// Projet shadcn minimal (globals.css du projet, sans create-next-app) équipé par `create`.
const GLOBALS = "src/app/globals.css";
// L'anneau couvre aussi les cibles focalisées par script (#59).
const FOCUS = /:where\([^)]*\[tabindex="-1"\][^)]*\):focus-visible \{\s*outline: 3px solid var\(--ring\);/;
async function createShadcnProject(globals = '@import "tailwindcss";\n:root { --ring: oklch(0.556 0 0); }\n') {
  const dir = copyFixture("sample");
  fs.rmSync(path.join(dir, ".claude"), { recursive: true });
  if (globals !== null) writeIn(dir, GLOBALS, globals);
  const mods = resolveSelection(loadModules(), ["core", "tailwind-shadcn", "a11y"]);
  await applyModules(dir, mods, VARS, { fresh: true, dryRun: false, install: false });
  return dir;
}

test("a11y : l'anneau :focus-visible global est écrit dans globals.css, le reste du fichier est intact", async () => {
  const dir = await createShadcnProject();
  const css = read(dir, GLOBALS);
  assert.match(css, FOCUS);
  assert.match(css, /^:root \{ --ring: oklch\(0\.556 0 0\); \}$/m);
  assert.deepEqual((await applyFromLock(dir)).written, []);
});

test("a11y : un projet existant reçoit l'anneau au sync (written), puis plus rien (written: [])", async () => {
  const dir = await createShadcnProject();
  // Projet d'avant le bloc : ni le bloc dans le fichier, ni son entrée dans la base.
  writeIn(dir, GLOBALS, '@import "tailwindcss";\n/* perso */\n');
  editJson(dir, BASE, (base) => delete base.blocks[GLOBALS]);
  const report = await applyFromLock(dir);
  assert.deepEqual(report.written, [GLOBALS, BASE]);
  assert.match(read(dir, GLOBALS), /\/\* perso \*\//);
  assert.match(read(dir, GLOBALS), FOCUS);
  assert.deepEqual((await applyFromLock(dir)).written, []);
});

test("a11y : un anneau modifié par le projet n'est pas écrasé, il est signalé", async () => {
  const dir = await createShadcnProject();
  writeIn(dir, GLOBALS, read(dir, GLOBALS).replace("3px solid", "4px solid"));
  const report = await applyFromLock(dir);
  assert.match(read(dir, GLOBALS), /4px solid/);
  assert.deepEqual(report.written, []);
  assert.deepEqual(
    report.drifts.map(({ file, block, case: id }) => ({ file, block, case: id })),
    [{ file: GLOBALS, block: "claude-kit", case: "F4" }],
  );
});

test("a11y : sans globals.css, rien n'est créé et l'absence est signalée", async () => {
  const dir = await createShadcnProject(null);
  assert.equal(exists(dir, GLOBALS), false);
  const report = await applyFromLock(dir);
  assert.equal(exists(dir, GLOBALS), false);
  assert.deepEqual(report.missing, [{ file: GLOBALS, case: "H1", reason: "fichier hôte absent" }]);
});

test("M1 : la contribution de merge/ est dans la base, la fusion reste celle d'avant", async () => {
  const dir = await createProject(["core", "claude-settings"]);
  const settings = ".claude/settings.json";
  editJson(dir, settings, (s) => s.permissions.allow.push("Bash(make *)"));
  await applyFromLock(dir);
  const { allow } = readJsonIn(dir, settings).permissions;
  assert.ok(allow.includes("Bash(make *)") && allow.includes("Bash(pnpm *)"));
  const contribution = readJsonIn(dir, BASE).merge[settings].permissions.allow;
  assert.ok(contribution.includes("Bash(pnpm *)") && !contribution.includes("Bash(make *)"));
});

test("V1 : un kit plus ancien que le lock est refusé, dry-run compris", async () => {
  const dir = copyFixture("sample");
  editJson(dir, LOCK, (lock) => (lock.kitVersion = "99.0.0"));
  for (const dryRun of [true, false]) {
    await assert.rejects(applyFromLock(dir, { dryRun }), /plus ancien que celui du projet \(99\.0\.0/);
  }
  assert.ok(!exists(dir, BASE));
  assert.equal(readJsonIn(dir, LOCK).kitVersion, "99.0.0");
});

test("V2 : un sync avec la même version que le lock est permis", async () => {
  const dir = await createProject();
  const { version } = JSON.parse(read(KIT_ROOT, ".claude-plugin/plugin.json"));
  assert.equal(readJsonIn(dir, LOCK).kitVersion, version);
  assert.equal((await applyFromLock(dir)).mode, "apply");
});

test("V3 : un second sync n'écrit rien, lock et base compris ; le lock n'a plus de date", async () => {
  const dir = copyFixture("sample");
  const first = await applyFromLock(dir);
  assert.ok(first.written.includes(LOCK) && first.written.includes(BASE));
  assert.ok(!("updatedAt" in readJsonIn(dir, LOCK)));
  assert.deepEqual((await applyFromLock(dir)).written, []);
});

test("A1 : lock sans base → rien d'écrasé ni de créé, absents signalés, base écrite", async () => {
  const dir = copyFixture("sample");
  editJson(dir, LOCK, (lock) => lock.modules.push("claude-settings"));
  writeIn(dir, CI, "# ci du projet\n");
  const report = await applyFromLock(dir);
  assert.equal(report.bootstrap, "A1");
  assert.equal(read(dir, CI), "# ci du projet\n");
  assert.deepEqual(cases(report.drifts), [{ file: CI, case: "F2" }]);
  for (const rel of [".gitattributes", TSCONFIG, ".claude/kit/core.md", ".claude/settings.json"]) {
    assert.ok(!exists(dir, rel), rel);
    assert.ok(report.missing.some((m) => m.file === rel && m.proposal), rel);
  }
  assert.ok(report.missing.some((m) => m.file === "CLAUDE.md" && m.block === "claude-kit"));
  assert.ok(report.missing.some((m) => m.field === "scripts.typegen"));
  assert.equal(readJsonIn(dir, "package.json").scripts.typegen, undefined);
  assert.deepEqual(report.written, [BASE, LOCK]);
});

test("A2 : sans lock, les fichiers absents sont écrits, les fichiers existants jamais écrasés", async () => {
  const dir = copyFixture("sample");
  fs.rmSync(path.join(dir, ".claude"), { recursive: true });
  writeIn(dir, CI, "# ci du projet\n");
  writeIn(dir, TSCONFIG, '{ "projet": true }\n');
  const mods = resolveSelection(loadModules(), ["core", "github-ci"]);
  const report = await applyModules(dir, mods, VARS, { fresh: false, dryRun: false, install: false });
  assert.equal(report.bootstrap, "A2");
  assert.equal(read(dir, CI), "# ci du projet\n");
  assert.equal(read(dir, TSCONFIG), '{ "projet": true }\n');
  assert.deepEqual(cases(report.drifts), [{ file: CI, case: "F2" }]);
  assert.deepEqual(cases(report.proposals), [{ file: TSCONFIG, case: "F2" }]);
  for (const rel of [".gitattributes", ".claude/kit/core.md", "CLAUDE.md", LOCK, BASE]) {
    assert.ok(exists(dir, rel), rel);
  }
  assert.equal(readJsonIn(dir, "package.json").scripts.typegen, "next typegen");
});

test("lock : nodeVersion inscrit à la création et au premier sync, s'il manque", async () => {
  const { nodeVersion } = JSON.parse(read(KIT_ROOT, "modules/manifest.json")).defaults;
  assert.equal(readJsonIn(await createProject(), LOCK).vars.nodeVersion, nodeVersion);
  const dir = copyFixture("sample");
  await applyFromLock(dir);
  assert.equal(readJsonIn(dir, LOCK).vars.nodeVersion, nodeVersion);
});

test("apply : --dry-run n'écrit rien, ni base ni lock", async () => {
  const dir = copyFixture("sample");
  fs.rmSync(path.join(dir, ".claude"), { recursive: true });
  const mods = resolveSelection(loadModules(), ["core", "github-ci"]);
  const report = await applyModules(dir, mods, VARS, { fresh: false, dryRun: true, install: false });
  assert.ok(report.written.includes(CI) && report.written.includes(BASE));
  for (const rel of [".github", ".claude"]) assert.ok(!exists(dir, rel), rel);
});

test("apply.mjs en ligne de commande : list renvoie le catalogue", () => {
  const out = execFileSync("node", [path.join(KIT_ROOT, "scripts/apply.mjs"), "list"], {
    encoding: "utf8",
  });
  assert.ok(JSON.parse(out).modules.some((m) => m.id === "core"));
});

test("nodeTypesStatus : la majeure de Node vient de volta.node, sinon .nvmrc, sinon du kit", () => {
  const pkg = { devDependencies: { "@types/node": "^20.19.0" } };
  const vars = { nodeVersion: "24" };
  assert.equal(nodeTypesStatus({}, null, vars), null);
  const kit = nodeTypesStatus(pkg, null, vars);
  assert.deepEqual([kit.source, kit.nodeMajor, kit.ok], ["nodeVersion du kit", "24", false]);
  const nvmrc = nodeTypesStatus(pkg, "v22.1.0\n", vars);
  assert.deepEqual([nvmrc.source, nvmrc.nodeMajor, nvmrc.ok], [".nvmrc", "22", false]);
  const volta = nodeTypesStatus({ ...pkg, volta: { node: "20.19.0" } }, "v22.1.0\n", vars);
  assert.deepEqual([volta.source, volta.nodeMajor, volta.ok], ["volta.node", "20", true]);
});

test("nodeTypesStatus : un alias de version de Node donne ok: null, jamais la version du kit", () => {
  const pkg = { devDependencies: { "@types/node": "^20.19.0" } };
  const alias = nodeTypesStatus(pkg, "lts/iron\n", { nodeVersion: "24" });
  assert.deepEqual([alias.source, alias.nodeMajor, alias.ok], [".nvmrc", null, null]);
  // Aucune majeure connue, ni pour Node ni pour les types : indéterminé, pas « aligné ».
  const latest = { devDependencies: { "@types/node": "latest" } };
  assert.equal(nodeTypesStatus(latest, null, { nodeVersion: "lts/*" }).ok, null);
});

test("nodeRuntimeStatus : le Node qui exécute est comparé à .nvmrc, ou à volta.node", () => {
  // Rien de déclaré : aucune comparaison, pas même avec le défaut du kit.
  assert.equal(nodeRuntimeStatus({}, null, "26.13.1"), null);
  const gap = nodeRuntimeStatus({}, "24\n", "26.13.1");
  assert.deepEqual(gap, { source: ".nvmrc", nodeMajor: "24", running: "26", ok: false });
  assert.equal(nodeRuntimeStatus({}, "24\n", "v24.22.3").ok, true);
  const volta = nodeRuntimeStatus({ volta: { node: "22.1.0" } }, "24\n", "24.22.3");
  assert.deepEqual([volta.source, volta.nodeMajor, volta.ok], ["volta.node", "22", false]);
  assert.equal(nodeRuntimeStatus({}, "lts/*\n", "26.13.1").ok, null);
});

test("nodeEnginesStatus : engines.node doit épingler la majeure déclarée, une plage ne suffit pas", () => {
  const withEngines = (node) => ({ engines: { node } });
  assert.equal(nodeEnginesStatus(withEngines("24.x"), null), null);
  for (const pinned of ["24.x", "^24", "~24.1", "24", "24.11.0", " 24.x "]) {
    assert.equal(nodeEnginesStatus(withEngines(pinned), "24\n").ok, true, pinned);
  }
  // Une plage laisse Vercel choisir une majeure plus récente ; une autre majeure diverge.
  for (const loose of [">=24", "24.x || 26.x", "26.x", "2.x", "24-26", "*"]) {
    assert.equal(nodeEnginesStatus(withEngines(loose), "24\n").ok, false, loose);
  }
  // Sans la clé, Vercel suit son réglage, hors du dépôt.
  const absent = nodeEnginesStatus({}, "v24.1.0\n");
  assert.deepEqual(absent, { source: ".nvmrc", nodeMajor: "24", engines: null, ok: false });
  const volta = nodeEnginesStatus({ volta: { node: "22.1.0" }, engines: { node: "22.x" } }, null);
  assert.deepEqual([volta.source, volta.ok], ["volta.node", true]);
  assert.equal(nodeEnginesStatus(withEngines("24.x"), "lts/*\n").ok, null);
});

test("nodeLtsStatus : une majeure plus ancienne que le défaut du kit est en retard", () => {
  assert.equal(nodeLtsStatus({}, null, "26"), null);
  const behind = nodeLtsStatus({}, "24\n", "26");
  assert.deepEqual(behind, { source: ".nvmrc", nodeMajor: "24", kitMajor: "26", ok: false });
  assert.equal(nodeLtsStatus({}, "26.13.1\n", "26").ok, true);
  // Comparaison numérique : « 100 » n'est pas plus ancien que « 26 ».
  assert.equal(nodeLtsStatus({}, "100\n", "26").ok, true);
  assert.equal(nodeLtsStatus({}, "8\n", "26").ok, false);
  assert.equal(nodeLtsStatus({}, "lts/*\n", "26").ok, null);
});

// Le Node des tests varie (lts/* en CI) : les majeures attendues partent de celui qui tourne.
test("sync : le Node qui exécute le sync est comparé à .nvmrc, l'écart signalé sans rien écrire", async () => {
  const running = process.versions.node.split(".")[0];
  const other = String(Number(running) + 1);
  const dir = copyFixture("sample");
  const mods = resolveSelection(loadModules(), ["core"]);
  const options = { dryRun: false, install: false };
  const vars = { nodeVersion: other };
  const created = await applyModules(dir, mods, vars, { fresh: true, ...options });
  assert.equal(created.nodeRuntime, undefined);
  const synced = await applyModules(dir, mods, vars, { fresh: false, ...options });
  assert.deepEqual(synced.nodeRuntime, { source: ".nvmrc", nodeMajor: other, running, ok: false });
  assert.ok(!synced.written.includes(".nvmrc"));
  fs.writeFileSync(path.join(dir, ".nvmrc"), `${running}\n`);
  const aligned = await applyModules(dir, mods, vars, { fresh: false, ...options });
  assert.equal(aligned.nodeRuntime.ok, true);
});

test("create : engines.node porte la majeure de .nvmrc, rien pour un alias", async () => {
  const mods = resolveSelection(loadModules(), ["core"]);
  const options = { fresh: true, dryRun: false, install: false };
  for (const [nodeVersion, engines] of [
    [undefined, `${KIT_NODE}.x`],
    ["22", "22.x"],
    ["22.11.0", "22.x"],
    ["lts/*", undefined],
  ]) {
    const dir = copyFixture("sample");
    await applyModules(dir, mods, nodeVersion ? { nodeVersion } : {}, options);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.equal(pkg.engines?.node, engines, String(nodeVersion));
    const nvmrc = fs.readFileSync(path.join(dir, ".nvmrc"), "utf8").trim();
    assert.equal(nvmrc, nodeVersion ?? KIT_NODE);
  }
});

// Passage d'un projet à la majeure du kit (ADR 0011) : la variable du lock change, .nvmrc et
// engines.node intacts suivent, et le dry-run montre l'état d'après le sync, pas le disque.
test("sync nodeVersion=<n> : .nvmrc et engines.node suivent, le dry-run juge l'état d'après le sync", async () => {
  const older = String(Number(KIT_NODE) - 2);
  const dir = copyFixture("sample");
  const file = path.join(dir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...pkg, devDependencies: { "@types/node": `^${older}` } }));
  const mods = resolveSelection(loadModules(), ["core"]);
  const run = (nodeVersion, dryRun) =>
    applyModules(dir, mods, { nodeVersion }, { fresh: false, dryRun, install: false });
  await applyModules(dir, mods, { nodeVersion: older }, { fresh: true, dryRun: false, install: false });
  const stay = await run(older, true);
  assert.deepEqual(stay.nodeLts, { source: ".nvmrc", nodeMajor: older, kitMajor: KIT_NODE, ok: false });
  assert.equal(stay.nodeEngines.ok, true);
  const plan = await run(KIT_NODE, true);
  assert.ok(plan.written.includes(".nvmrc") && plan.written.includes("package.json"));
  assert.deepEqual([plan.nodeEngines.engines, plan.nodeEngines.ok], [`${KIT_NODE}.x`, true]);
  assert.deepEqual([plan.nodeTypes.nodeMajor, plan.nodeTypes.ok], [KIT_NODE, false]);
  assert.equal(plan.nodeLts.ok, true);
  assert.equal(fs.readFileSync(path.join(dir, ".nvmrc"), "utf8").trim(), older);
  const synced = await run(KIT_NODE, false);
  assert.equal(fs.readFileSync(path.join(dir, ".nvmrc"), "utf8").trim(), KIT_NODE);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).engines.node, `${KIT_NODE}.x`);
  const lock = JSON.parse(fs.readFileSync(path.join(dir, ".claude/kit.lock.json"), "utf8"));
  assert.equal(lock.vars.nodeVersion, KIT_NODE);
  assert.deepEqual([synced.nodeEngines.ok, synced.nodeTypes.ok], [true, false]);
});

test("sync : engines.node modifié par le projet n'est pas réécrit, l'écart est signalé", async () => {
  const dir = copyFixture("sample");
  const file = path.join(dir, "package.json");
  const mods = resolveSelection(loadModules(), ["core"]);
  const options = { dryRun: false, install: false };
  await applyModules(dir, mods, {}, { fresh: true, ...options });
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...pkg, engines: { node: ">=20" } }));
  const synced = await applyModules(dir, mods, {}, { fresh: false, ...options });
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).engines.node, ">=20");
  assert.deepEqual([synced.nodeEngines.engines, synced.nodeEngines.ok], [">=20", false]);
});

test("run=volta : déprécié, signalé par le rapport, toujours géré", async () => {
  for (const [run, deprecated] of [
    ["volta", ["run=volta"]],
    ["pnpm", undefined],
  ]) {
    const dir = copyFixture("sample");
    const mods = resolveSelection(loadModules(), ["core"]);
    const options = { fresh: false, dryRun: true, install: false };
    const report = await applyModules(dir, mods, { run }, options);
    assert.deepEqual(report.deprecated, deprecated);
  }
});

// La majeure de Volta (22) diffère du défaut du kit : le test prouve qu'elle est lue.
for (const [run, source, major] of [
  ["pnpm", ".nvmrc", KIT_NODE],
  ["volta", "volta.node", "22"],
]) {
  test(`create (${run}) : @types/node suit ${source}, le sync signale sans modifier`, async () => {
    const dir = copyFixture("sample");
    const file = path.join(dir, "package.json");
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.devDependencies = { "@types/node": "^20" };
    if (run === "volta") pkg.volta = { node: "22.1.0" };
    fs.writeFileSync(file, JSON.stringify(pkg));
    const mods = resolveSelection(loadModules(), ["core"]);
    const options = { dryRun: false, install: false };
    const created = await applyModules(dir, mods, { run }, { fresh: true, ...options });
    const { nodeTypes } = created;
    assert.deepEqual([nodeTypes.source, nodeTypes.nodeMajor, nodeTypes.ok], [source, major, false]);
    assert.ok(created.commands.some((c) => c.cmd === `pnpm add -D @types/node@^${major}`));
    // Projet existant : signalé, jamais modifié.
    const synced = await applyModules(dir, mods, { run }, { fresh: false, ...options });
    assert.equal(synced.nodeTypes.ok, false);
    assert.ok(!synced.commands.some((c) => c.cmd.includes("@types/node")));
  });
}

test("dependabot.yml ignore les bumps majeurs de @types/node", () => {
  const yml = fs.readFileSync(
    path.join(KIT_ROOT, "modules/dependabot/managed/.github/dependabot.yml"),
    "utf8",
  );
  assert.match(yml, /dependency-name: "@types\/node"\s+update-types: \["version-update:semver-major"\]/);
});

// pnpm 11+ refuse à l'installation une version publiée depuis moins de `minimumReleaseAge` (1440 min
// par défaut ; le kit ne le règle pas) : une PR Dependabot plus jeune arrive rouge (#103). Le
// cooldown ne couvre que les mises à jour de version ; la règle du module traite celles de sécurité.
test("dependabot.yml : cooldown npm sur toutes les dépendances, au moins l'âge minimal de pnpm", async () => {
  const pnpmMinimumReleaseAgeDays = 1440 / (24 * 60);
  const dir = await createProject(["core", "github-ci", "dependabot"]);
  const yml = read(dir, ".github/dependabot.yml");
  const npm = yml.split(/^ {2}- /m).find((entry) => entry.startsWith('package-ecosystem: "npm"'));
  const cooldown = npm.match(/^ {4}cooldown:\n((?: {6}.+\n)+)/m)?.[1];
  assert.ok(cooldown, "pas de cooldown sur l'entrée npm");
  assert.match(cooldown, /^ +default-days: \d+$/m);
  assert.doesNotMatch(cooldown, /include:/, "un include limiterait le cooldown aux dépendances listées");
  for (const [line, days] of cooldown.matchAll(/^ +[\w-]+-days: (\d+)$/gm)) {
    assert.ok(Number(days) >= pnpmMinimumReleaseAgeDays, line.trim());
  }
});

test("dependabot.yml ne pose que des labels créés par labels.json", () => {
  const yml = read(KIT_ROOT, "modules/dependabot/managed/.github/dependabot.yml");
  const used = [...yml.matchAll(/^ +labels:\n((?: +- .+\n)+)/gm)].flatMap((block) =>
    [...block[1].matchAll(/- "?([^"\n]+)"?/g)].map((m) => m[1]),
  );
  // Une entrée conditionnelle (`if`) n'est créée qu'avec son module : Dependabot ne peut pas y compter.
  const created = readJsonIn(KIT_ROOT, "modules/github-workflow/labels.json")
    .filter((label) => !label.if)
    .map((label) => label.name);
  assert.ok(used.length > 0);
  for (const label of used) assert.ok(created.includes(label), `label ${label} absent de labels.json`);
});

// Baseline (core.md) et template de PR rendus contre le ci.yml rendu, pour plusieurs combinaisons
// de modules : la baseline avant la PR couvre chaque étape de la CI.
const BASELINE_COMBOS = {
  "tous les outils": ["prettier", "eslint", "vitest", "playwright"],
  "sans prettier": ["eslint", "vitest", "playwright"],
  "sans vitest": ["prettier", "eslint", "playwright"],
  "sans playwright": ["prettier", "eslint", "vitest"],
  "ni outil ni test": [],
};
const scriptsIn = (text) => [...text.matchAll(/`pnpm ([\w:]+)`/g)].map((m) => m[1]);
// Un script de la baseline couvre lui-même, les scripts qu'il lance (`pnpm build`) et ceux qu'il
// relance en mode CI (`CI=1 playwright test` = `test:e2e`).
const coveredBy = (scripts, name) => {
  const script = scripts[name] ?? "";
  const runs = [...script.matchAll(/\bpnpm (?:run )?([\w:]+)/g)].map((m) => m[1]);
  const asCi = Object.keys(scripts).filter((key) => script.includes(`CI=1 ${scripts[key]} `));
  return [name, ...runs, ...asCi];
};

for (const [name, tools] of Object.entries(BASELINE_COMBOS)) {
  test(`baseline : dérivée des étapes de la CI (${name})`, async () => {
    const dir = await createProject(["core", "github-ci", "github-workflow", ...tools]);
    const ciSteps = [...ciJobs(read(dir, CI)).build.matchAll(/- run: pnpm (?!install|exec)(\S+)/g)]
      .map((m) => m[1]);
    const core = read(dir, ".claude/kit/core.md");
    const commit = scriptsIn(core.match(/^- Avant chaque commit : (.+)$/m)[1]);
    const pr = scriptsIn(core.match(/^- Avant d'ouvrir une PR : (.+)$/m)[1]);
    // `build` vient de create-next-app, absent du projet d'exemple.
    const scripts = { build: "next build", ...readJsonIn(dir, "package.json").scripts };

    assert.deepEqual(commit, ciSteps.filter((step) => step !== "build" && step !== "test:e2e"));
    assert.deepEqual(pr.slice(0, commit.length), commit);
    const covered = pr.flatMap((script) => coveredBy(scripts, script));
    for (const step of ciSteps) assert.ok(covered.includes(step), `étape ${step} absente de la baseline`);
    for (const script of pr) assert.ok(script in scripts, `script ${script} absent de package.json`);
    const template = read(dir, ".github/pull_request_template.md");
    assert.deepEqual(scriptsIn(template.match(/^- \[ \] Baseline avant la PR.+$/m)[0]), pr);
  });
}

// ---------------------------------------------------------------------------------------------
// Module supabase (ADR 0013).

const SUPABASE_MODULES = ["core", "prettier", "vitest", "playwright", "github-ci", "dependabot", "supabase"];

test("installPlan : la CLI Supabase en version exacte (-E), les autres sans", () => {
  const all = loadModules();
  const mods = resolveSelection(all, ["vitest", "supabase"]);
  const plan = installPlan(mods, new Set(mods.map((m) => m.id)), {});
  const [ranged, exact] = plan.commands;
  assert.equal(exact, "pnpm add -D -E supabase");
  assert.match(ranged, /^pnpm add -D (?!-E)/);
  assert.ok(ranged.split(" ").includes("@electric-sql/pglite"), ranged);
  assert.ok(!ranged.split(" ").includes("supabase"), ranged);
  assert.deepEqual(plan.installed.slice(-1), ["supabase"]);
  // PGlite ne sert qu'au test Vitest : rien sans vitest.
  const alone = resolveSelection(all, ["supabase"]);
  const noVitest = installPlan(alone, new Set(alone.map((m) => m.id)), {});
  assert.deepEqual(noVitest.commands, ["pnpm add -D -E supabase"]);
});

test("installPlan : une CLI déjà présente n'est pas touchée, même avec ^ (ADR 0006)", () => {
  const mods = resolveSelection(loadModules(), ["supabase"]);
  const plan = installPlan(mods, new Set(mods.map((m) => m.id)), {
    devDependencies: { supabase: "^3.1.0" },
  });
  assert.deepEqual([plan.installed, plan.commands], [[], []]);
});

test("supabase : db:types suit le dossier des sources et passe par Prettier s'il est là", async () => {
  const withPrettier = readJsonIn(await createProject(SUPABASE_MODULES), "package.json").scripts;
  assert.equal(
    withPrettier["db:types"],
    "mkdir -p src/lib/supabase && supabase gen types typescript > src/lib/supabase/database.types.ts" +
      " && prettier --write src/lib/supabase/database.types.ts",
  );
  for (const name of ["db:start", "db:stop", "db:reset", "db:status"]) {
    assert.match(withPrettier[name], /^supabase /, name);
  }
  // Projet adopté dont app/ est à la racine, sans Prettier.
  const dir = copyFixture("sample");
  fs.rmSync(path.join(dir, ".claude"), { recursive: true });
  const mods = resolveSelection(loadModules(), ["core", "supabase"]);
  await applyModules(dir, mods, VARS, { fresh: false, dryRun: false, install: false });
  assert.equal(
    readJsonIn(dir, "package.json").scripts["db:types"],
    "mkdir -p lib/supabase && supabase gen types typescript > lib/supabase/database.types.ts",
  );
});

test("supabase : fichiers du module, bloc .gitignore, exclusion Dependabot, puis sync idempotent", async () => {
  const dir = await createProject(SUPABASE_MODULES);
  const config = read(dir, "supabase/config.toml");
  assert.match(config, /^project_id = "sample"$/m);
  assert.match(config, /^\[api\]\n(?:(?:#.*|port = \d+)\n)*auto_expose_new_tables = false$/m);
  assert.match(config, /^major_version = \d+$/m);
  // Ports de la CLI moins 30000, sous la plage éphémère de Linux (32768 et plus), où la base échouait
  // au hasard au démarrage (#102). Un port de la CLI absent d'ici garderait sa valeur par défaut.
  const ports = {};
  let section = "";
  for (const line of config.split("\n")) {
    section = /^\[([\w.]+)\]$/.exec(line)?.[1] ?? section;
    const [, key, value] = /^(\w*port) = (\d+)$/.exec(line) ?? [];
    if (key) ports[`${section}.${key}`] = Number(value);
  }
  assert.deepEqual(ports, {
    "api.port": 24321,
    "db.port": 24322,
    "db.shadow_port": 24320,
    "db.pooler.port": 24329,
    "studio.port": 24323,
    "local_smtp.port": 24324,
    "analytics.port": 24327,
  });
  // Le test des ports du projet exige ceux que le seed écrit : un port ajouté à l'un va dans l'autre.
  const required = read(dir, "src/test/supabase-ports.test.ts").matchAll(/^ {2}"([\w.]+)",$/gm);
  assert.deepEqual([...required].map((match) => match[1]), Object.keys(ports));
  assert.match(read(dir, ".env.example"), /^NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$/m);
  assert.match(read(dir, ".env.example"), /\.env\.development\.local/);
  for (const rel of [
    "src/test/supabase-database.ts",
    "src/test/supabase-rls.test.ts",
    "src/test/supabase-ports.test.ts",
    "e2e/supabase.spec.ts",
  ]) {
    assert.ok(exists(dir, rel), rel);
  }
  assert.match(read(dir, "e2e/supabase.spec.ts"), /tag: "@supabase"/);
  assert.match(read(dir, ".gitignore"), /^\/supabase\/\.branches\/\n\/supabase\/\.temp\/$/m);
  assert.match(read(dir, ".github/dependabot.yml"), /exclude-patterns:\n\s+- "supabase"/);
  const rules = read(dir, ".claude/kit/supabase.md");
  assert.match(rules, /src\/test\/supabase-rls\.test\.ts/);
  assert.match(rules, /--grep @supabase/);
  // Ports de la plage éphémère de Linux : la base échoue au hasard au démarrage (#102).
  assert.match(rules, /Tout port de `supabase\/config\.toml` reste sous 32768/);
  assert.match(rules, /`src\/test\/supabase-ports\.test\.ts` échoue sinon/);
  assert.match(read(dir, "CLAUDE.md"), /^@\.claude\/kit\/supabase\.md$/m);
  assert.deepEqual((await applyFromLock(dir)).written, []);
});

test("supabase : sans vitest ni playwright, ni test PGlite ni spec e2e ; sans le module, rien", async () => {
  const dir = await createProject(["core", "github-ci", "dependabot", "supabase"]);
  for (const rel of ["src/test/supabase-database.ts", "src/test/supabase-ports.test.ts", "e2e/supabase.spec.ts"]) {
    assert.ok(!exists(dir, rel), rel);
  }
  const rules = read(dir, ".claude/kit/supabase.md");
  assert.doesNotMatch(rules, /supabase-rls|supabase-ports|@supabase/);
  assert.match(rules, /reste sous 32768/);
  const without = await createProject(["core", "github-ci", "dependabot"]);
  assert.doesNotMatch(read(without, ".github/dependabot.yml"), /supabase/);
  assert.ok(!("supabase" in ciJobs(read(without, CI))));
});

test("renderCi : job supabase séparé, hors du job build et du statut Vercel", () => {
  const jobs = ciJobs(renderVariant(CI_VARIANTS["vercel-check + supabase"]));
  assert.deepEqual(Object.keys(jobs), ["build", "supabase"]);
  assert.doesNotMatch(jobs.build, /supabase (?:start|status)|db:types|NEXT_PUBLIC_SUPABASE/);
  const steps = [...jobs.supabase.matchAll(/^ {6}- (?:name: (.+)|run: (.+)|uses: (\S+))$/gm)].map(
    (m) => m[1] ?? m[2] ?? m[3],
  );
  const order = ["Supabase local", "Types de la base à jour", "Variables de la base locale", "pnpm build"];
  const at = order.map((step) => steps.indexOf(step));
  assert.ok(at.every((i, k) => i !== -1 && (k === 0 || i > at[k - 1])), steps.join(" | "));
  assert.equal(steps.at(-2), "pnpm test:e2e --grep @supabase");
  assert.match(ciStep(jobs.supabase, "Supabase local").text, /supabase start -x [\w,-]*studio/);
  // L'auth envoie ses e-mails à Mailpit : exclu, l'envoi échoue et un e2e ne lit rien (ADR 0014).
  assert.doesNotMatch(ciStep(jobs.supabase, "Supabase local").text, /mailpit|inbucket/);
  // La CI passe par le script du projet, pas par la commande de la CLI (ADR 0008).
  assert.match(ciStep(jobs.supabase, "Types de la base à jour").script, /^pnpm db:types$/m);
});

test("renderCi : job supabase sans playwright, types seulement (ni build ni e2e)", () => {
  const { supabase } = ciJobs(renderCi(new Set(["core", "github-ci", "supabase"]), {}));
  ciStep(supabase, "Types de la base à jour");
  assert.doesNotMatch(supabase, /Variables de la base locale|pnpm build|playwright/);
});

// Lance un script d'étape rendu (`bash -eo pipefail`, comme un runner) dans `cwd`, avec un faux
// pnpm : `db:types` écrit FAKE_TYPES dans types.ts, `exec supabase status -o env` affiche FAKE_STATUS.
function runWithFakePnpm(script, cwd, env) {
  const bin = tmpDir();
  fs.writeFileSync(
    path.join(bin, "pnpm"),
    [
      "#!/bin/sh",
      'if [ "$1" = db:types ]; then printf "%s" "$FAKE_TYPES" > types.ts; exit 0; fi',
      'if [ "$*" = "exec supabase status -o env" ]; then printf "%s\\n" "$FAKE_STATUS"; exit 0; fi',
      'echo "pnpm inattendu : $*" >&2; exit 2',
    ].join("\n"),
    { mode: 0o755 },
  );
  return spawnSync("bash", ["-eo", "pipefail", "-c", script], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, ...env },
  });
}

test("job supabase : l'étape des types échoue sur des types périmés ou jamais committés", () => {
  const { supabase } = ciJobs(renderVariant(CI_VARIANTS.supabase));
  const { script } = ciStep(supabase, "Types de la base à jour");
  const repo = tmpDir();
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "README.md"), "x\n");
  git("add", ".");
  git("commit", "-qm", "init");
  // Jamais committé : git diff --exit-code passerait, git status le voit.
  const untracked = runWithFakePnpm(script, repo, { FAKE_TYPES: "export type A = 1;\n" });
  assert.equal(untracked.status, 1, untracked.stderr);
  assert.match(untracked.stdout, /\?\? types\.ts[\s\S]*::error::Types de la base/);
  git("add", "types.ts");
  git("commit", "-qm", "types");
  assert.equal(runWithFakePnpm(script, repo, { FAKE_TYPES: "export type A = 1;\n" }).status, 0);
  const stale = runWithFakePnpm(script, repo, { FAKE_TYPES: "export type A = 2;\n" });
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /M types\.ts/);
});

test("job supabase : sans URL ni clé publique, l'étape des variables échoue au lieu de sauter les e2e", () => {
  const { supabase } = ciJobs(renderVariant(CI_VARIANTS.supabase));
  const { script } = ciStep(supabase, "Variables de la base locale");
  const cwd = tmpDir();
  const githubEnv = path.join(cwd, "github.env");
  const url = 'API_URL="http://127.0.0.1:54321"';
  const anon = 'ANON_KEY="eyJ.anon"';
  for (const status of [anon, `${url}\n${anon}`]) {
    fs.writeFileSync(githubEnv, "");
    const result = runWithFakePnpm(script, cwd, { FAKE_STATUS: status, GITHUB_ENV: githubEnv });
    assert.equal(result.status, 1, status);
    assert.match(result.stdout, /::error::.*PUBLISHABLE_KEY/);
    assert.equal(fs.readFileSync(githubEnv, "utf8"), "");
  }
  fs.writeFileSync(githubEnv, "");
  const ok = runWithFakePnpm(script, cwd, {
    FAKE_STATUS: `${url}\n${anon}\nPUBLISHABLE_KEY="sb_publishable_x"`,
    GITHUB_ENV: githubEnv,
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(
    fs.readFileSync(githubEnv, "utf8"),
    "NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_x\n",
  );
});
