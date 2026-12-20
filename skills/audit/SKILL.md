---
name: audit
description: Vérifie la fraîcheur des standards — dans un projet, l'écart avec le kit et les dépendances obsolètes ; dans le repo claude-kit, l'écart entre les modules et l'écosystème actuel (Next.js, ESLint, TypeScript, Vitest, Playwright, Tailwind, shadcn, Supabase CLI, Node, GitHub Actions). À utiliser quand l'utilisateur demande si ses outils sont à jour, avant une montée de version majeure, ou périodiquement pour faire évoluer le kit.
---

# /claude-kit:audit

`KIT` = le répertoire de base de ce skill, remonté de deux niveaux (`<base>/../..`).

## Dans un projet (`.claude/kit.lock.json` présent)

1. Version du kit : lock vs `$KIT/.claude-plugin/plugin.json`.
2. Dérive : `node "$KIT/scripts/apply.mjs" apply . --from-lock --dry-run` → fichiers gérés modifiés
   ou supprimés à la main (`drifts`), seeds et clés de `package.json` que le kit a changés alors
   que le projet les a modifiés (`proposals`, `conflicts`), éléments absents d'un projet sans base
   (`missing`). `written` = mises à jour du kit en attente d'un sync. Lecture des catégories :
   `/claude-kit:sync`, étape 3.
3. Node : `nodeTypes` du dry-run. `ok: false` = la majeure de `@types/node` ne suit pas celle
   de Node (`nodeMajor`, lue dans `source`) : proposer `pnpm add -D @types/node@^<nodeMajor>`.
   `ok: null` = majeure de Node indéterminée (alias comme `lts/*` dans `.nvmrc`) : le dire, sans
   proposer de version. `nodeRuntime` du même dry-run, `ok: false` = le Node local (`running`)
   n'est pas celui du projet : le gestionnaire de Node du poste doit lire `.nvmrc` (README du kit).
   `nodeEngines`, `ok: false` = `engines.node` manque ou ne fixe pas la majeure de `.nvmrc` : Vercel
   déploierait une autre version. `nodeLts`, `ok: false` = la majeure du projet est plus ancienne
   que le défaut du kit, qui suit la LTS active : proposer une PR à part (`/claude-kit:sync
   node=<kitMajor>`). `deprecated` : options du lock dépréciées (`run=volta`), à signaler.
4. Dépendances : `pnpm outdated`. Distinguer patch/minor (Dependabot s'en charge) et **majeures**.
   Une majeure de `@types/node` plus récente que celle de Node n'est pas un retard : ne pas la
   proposer (étape 3).
5. Rapport court : ce qui est à jour, ce qui dérive, ce qui mérite `/claude-kit:sync` ou une issue.
   Ne rien modifier.

## Dans le repo claude-kit (faire évoluer les standards)

1. **Versions** : `npm view <pkg> version` pour next, create-next-app, react, typescript, eslint,
   eslint-config-next, prettier, vitest, @playwright/test, tailwindcss, shadcn, husky, lint-staged,
   supabase (et ses notes de version : défauts de `config.toml`, services de `supabase start -x`
   du job CI, nouveau port ouvert sur le poste : il entre sous 32768 dans le seed `config.toml` et
   dans `CLI_PORTS` du test des ports, ADR 0015), et la ligne LTS active de Node. Comparer avec ce que produit le canary. Si la LTS active a
   changé, proposer de monter `nodeVersion` de `modules/manifest.json` (ADR 0011), après avoir
   vérifié que Vercel accepte la nouvelle majeure.
2. **Compatibilité** : pour chaque majeure non adoptée, vérifier la compatibilité avec
   l'écosystème Next (peer deps d'`eslint-config-next`, support de TypeScript par Next…). Lire les
   notes de version / guides de migration officiels (WebFetch) : on n'adopte pas une majeure que
   `create-next-app` n'a pas encore adoptée sans raison forte.
3. **Pratiques** : ce qui a changé dans les recommandations officielles et qui touche un module
   (nouvelle option de config, flag de `create-next-app`, défaut du CLI shadcn, action GitHub
   dépréciée…). Chaque constat cite sa source.
4. **Canary local** : `node scripts/apply.mjs create <tmp> --modules all --var owner=TwelveLab12
   --var boardNumber=1`, puis la baseline avant la PR de `<tmp>/.claude/kit/core.md`.
5. **Proposer**, sans appliquer : une issue par évolution (label `enhancement` ou `chore`), avec
   module touché, changement, source et risque. L'implémentation suit ensuite le workflow normal
   (`/claude-kit:start-task`), avec bump de version dans `plugin.json` et entrée dans
   `CHANGELOG.md`.
