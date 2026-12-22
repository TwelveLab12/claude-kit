# Changelog

Chaque version est lue par `/claude-kit:sync` pour expliquer à un projet ce qui change.

## 0.18.0 — 2026-12-22

**Action possible : `typecheck` devient plus strict.** Le sync met à jour `.claude/kit/core.md` et,
avec `tailwind-shadcn`, `.claude/kit/tailwind-shadcn.md`. Pour `tsconfig.json` :

- **intact** (tel que le kit l'a écrit) : le sync y ajoute `"noImplicitReturns": true` ;
- **modifié par le projet** : le sync ne l'écrit pas, il propose la version du kit, une seule fois
  (le sync suivant n'en parle plus). Ajouter la ligne `"noImplicitReturns": true` à la main suffit,
  en gardant ses propres réglages.

Lancer ensuite `pnpm typecheck` et corriger les erreurs TS7030, sans retirer l'option.

### `noImplicitReturns` dans le `tsconfig.json` (#76, ADR 0012)

- Un `case` oublié dans un `switch` de rendu fait échouer `typecheck`. Sans l'option, TypeScript
  déduit `Element | undefined` et accepte.
- L'option refuse aussi un `useEffect` qui ne retourne son nettoyage que dans une branche : sortir
  d'abord (`if (!open) return;`), puis retourner le nettoyage.
- Elle ne voit ni un `switch` qui a un `default`, ni un `switch` qui ne retourne rien, ni une suite
  de `if` : les règles demandent alors `satisfies`.
- Mesuré le 22/12/2026 : aucune erreur sur workout-manager (`09d53fa`) ni sur dnd-character-manager
  (`cb66e02`).

### Règles de types (`core`) et de styles (`tailwind-shadcn`) (#76, ADR 0012)

- Types : chaque type chez son propriétaire, forme écrite deux fois nommée, `interface` ou `type`,
  pas d'`enum`, `satisfies z.ZodType<T>`, pas de `!` ni de `as` pour faire taire le compilateur.
- Unions : un `switch` ou une suite de `if` traite tous les cas, et `typecheck` échoue quand l'union
  en gagne un.
- Textes : un texte identique à deux endroits vient d'une constante ou d'un type.
- Styles : une primitive de `ui/` avant un élément natif stylé, variante cva pour une surcharge
  répétée, composant pour un motif répété trois fois, `cn()` pour les classes conditionnelles, pas
  de valeur arbitraire quand un token existe. Avec `a11y`, pas d'anneau de focus réécrit.
- Ces règles valent pour le code écrit ou modifié : aucun nettoyage du code existant n'est demandé.

### Tests et canary

- Test rapide : l'option est écrite dans un `tsconfig.json` intact et proposée s'il est modifié.
- Canary : `typecheck` passe sur un `switch` complet et échoue (TS7030) quand on retire un `case`.

## 0.17.3 — 2026-12-20

**Aucune action manuelle.** Avec le module `supabase`, le sync met à jour `.claude/kit/supabase.md`.
Un `supabase/config.toml` modifié par le projet n'est pas écrasé : le sync propose les ports du kit.
Avec `vitest`, il ajoute `src/test/supabase-ports.test.ts`, ou le propose si le fichier existe. Un
projet qui reprend les ports met à jour l'URL de `.env.development.local` (`pnpm db:status`).

Avec `+supabase` sur un `config.toml` qui garde les ports de la CLI (54321…), `pnpm test` échoue
jusqu'à la reprise des ports proposés.

### Ports de la base Supabase locale sous 32768 (#102, ADR 0015)

- Le job `supabase` échouait parfois au démarrage de la base : `address already in use` sur un
  port de la base (dnd-character-manager, 2 échecs sur une vingtaine de lancements). Les ports par
  défaut de la CLI (54320 à 54329) sont dans la plage où Linux choisit le port des connexions
  sortantes, 32768 à 60999 (`ip_local_port_range`). Vérifié en local : une connexion sortante
  empêche d'ouvrir son port en écoute. Supposé : c'est ce qui occupait le port sur les runners.
- `supabase/config.toml` (seed) écrit les ports de la CLI 3.6.0 moins 30000 : api 24321, db 24322,
  shadow 24320, pooler 24329, studio 24323, Mailpit 24324, analytics 24327.
- La règle : tout port de `config.toml` reste sous 32768, y compris quand un projet décale les
  siens pour faire tourner deux bases à la fois. Les skills scaffold et sync suivent.
- Avec `vitest`, seed `src/test/supabase-ports.test.ts` : `pnpm test` échoue si un port de
  `config.toml` est à 32768 ou plus, ou si un port que la CLI ouvre manque au fichier, où il
  reprendrait sa valeur par défaut.
- Test rapide : les ports du `config.toml` généré, alignés sur ceux qu'exige le test du projet.
  Canary : le test du projet échoue avec `[api] port = 54321`, puis sans `[analytics] port`, et le
  job Docker démarre la base avec ces ports.
- Skill `audit` : un nouveau port de la CLI entre sous 32768 dans le seed et dans le test.

## 0.17.2 — 2026-12-20

**Aucune action manuelle.** Avec le module `dependabot`, le sync met à jour `.github/dependabot.yml`
et `.claude/kit/dependabot.md`.

### Dependabot attend que pnpm accepte la version (#103)

- pnpm 11+ refuse d'installer une version publiée depuis moins d'un jour (`minimumReleaseAge`, 1440
  min par défaut). Une PR Dependabot plus jeune échoue à `pnpm install --frozen-lockfile`, sans
  défaut réel. Constat de workout-manager (workout-manager#268).
- L'entrée npm de `dependabot.yml` règle `cooldown.default-days: 3`. GitHub applique déjà ce délai
  par défaut aux mises à jour de version ; il est maintenant écrit, et un test vérifie qu'il reste au
  moins égal à l'âge minimal de pnpm.
- Le `cooldown` ne s'applique pas aux mises à jour de sécurité (documentation GitHub, option
  `cooldown`). La règle du module dit quoi faire d'une PR de sécurité bloquée : relancer le job
  quand la version a 24 h, sans exclure le paquet.

## 0.17.1 — 2026-12-10

**Aucune action manuelle.** Avec le module `supabase`, le sync met à jour le job `supabase` de
`ci.yml`.

### Le job `supabase` démarre Mailpit (#100, ADR 0014)

- Le job excluait Mailpit, le serveur SMTP local de la CLI. Un e2e `@supabase` de connexion par
  e-mail (lien, code) ne pouvait donc pas lire l'e-mail. L'envoi échouait aussi côté auth : la CLI
  dirige l'auth vers le conteneur Mailpit même quand `-x mailpit` l'arrête. Constat de
  dnd-character-manager (dnd-character-manager#234), vérifié dans le code de la CLI 3.6.0.
- `mailpit` sort de la liste `-x` de `supabase start`, pour tous les projets du module : `db:start`
  le démarre déjà en local. L'URL de Mailpit est celle de `supabase status -o env` (`MAILPIT_URL`) ;
  le job ne l'exporte pas.
- Test rapide : le job ne doit pas exclure Mailpit. Canary, job `supabase` : sur la base démarrée
  par l'étape du job, une demande de code à l'auth (`/auth/v1/otp`) doit arriver dans Mailpit.

## 0.17.0 — 2026-12-08

**Aucune action manuelle sans le module `supabase`.** Le sync met à jour
`.claude/kit/playwright.md` (un paragraphe sur `.env.development.local`) s'il n'a pas été modifié.

**Avec `/claude-kit:sync +supabase`, quatre gestes après le sync :**

1. `pnpm db:start`, puis `pnpm db:types`, et committer `src/lib/supabase/database.types.ts`. Sans
   ce fichier, le job `supabase` échoue.
2. Déclarer le check `supabase` obligatoire dans la protection de `main` (réglage GitHub, hors du
   dépôt).
3. Déplacer de `.env.local` vers `.env.development.local` les valeurs Supabase destinées à
   `pnpm dev`.
4. Retirer un workflow propre au projet qui démarrait déjà Supabase (pilote de workout-manager) :
   il double le job `supabase`.

Une CLI Supabase déjà installée garde sa version. Un `supabase/config.toml` ou un `.env.example` qui
existe déjà n'est pas écrasé : le sync le propose.

### Module `supabase` (#57, ADR 0013)

- Base Supabase locale et jetable (CLI Supabase et Docker), pour développer et tester sans toucher
  une base hébergée. Le module est facultatif, et entre dans `--modules all`.
- **CLI en version exacte** : `pnpm add -D -E supabase`, la version du tag `latest` à l'installation
  (3.5.0 le 08/12/2026), sans numéro dans le kit. La CLI fixe les images Docker de la base locale :
  c'est une exception au `^` implicite de l'ADR 0003. Elle passe par un nouveau champ de
  `module.json`, `devDependenciesExact`. `dependabot.yml` exclut `supabase` du groupe
  `minor-and-patch` : chaque montée a sa propre PR.
- Fichiers fournis :
  - managed : la règle `.claude/kit/supabase.md`, et le job `supabase` du `ci.yml` ;
  - seed : `supabase/config.toml` minimal (`project_id`, `auto_expose_new_tables = false`,
    `major_version`) et `.env.example` (`NEXT_PUBLIC_SUPABASE_URL`,
    `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) ;
  - seed, avec `vitest` : le helper PGlite et le test de sécurité par ligne ;
  - seed, avec `playwright` : `e2e/supabase.spec.ts`.
- Scripts `db:start`, `db:stop`, `db:reset`, `db:status` et `db:types`. `db:types` génère les types
  depuis la base locale et les passe par Prettier, s'il est installé. Le projet peut changer le
  chemin : la CI appelle le script, pas la CLI.
- **Job `supabase`** dans le `ci.yml`, séparé de `build` :
  1. il démarre la base, l'API, l'auth et leur passerelle ;
  2. il vérifie que `pnpm db:types` ne change rien, avec `git status --porcelain`, qui voit aussi un
     fichier de types jamais committé ;
  3. avec `playwright`, il construit l'application sur cette base et lance
     `pnpm test:e2e --grep @supabase`. L'étape échoue si l'URL ou la clé publique manque : un vert
     prouve que ces tests ont tourné.

  Le job `build` teste toujours l'application sans Supabase. Le Deployment Check Vercel ne suit que
  `build` (ADR 0010).
- **Sécurité par ligne contrôlée sans Docker** : le test Vitest applique les migrations du dépôt
  dans PGlite et échoue si une table de `public` n'a pas la sécurité par ligne. Le kit n'écrit
  aucune migration. La règle renvoie au déclencheur `ensure_rls` de la doc Supabase.
- La règle reprend les interdits de l'ADR 0048 de workout-manager : aucune commande vers le projet
  hébergé lancée par un agent, aucun `--yes`, jamais `config push`, aucune variable `SUPABASE_*`
  pour la CLI. Elle donne aussi la commande qui rejoue le job en local, et signale que deux projets
  partagent les ports par défaut de la CLI.
- Hors terminal, `supabase migration new` attend le SQL sur son entrée standard : la règle donne la
  commande avec `< /dev/null`. Constaté avec la CLI 3.5.0.
- Les `scripts` d'un module passent maintenant par le gabarit, comme les fichiers (`{{src}}`,
  `{{#if prettier}}`).
- Scaffold, sync et audit connaissent le module. Scaffold et sync génèrent les types quand Docker
  répond, et rappellent le check obligatoire.

### `test:e2e:ci` et `.env.local` (#57)

- `next build` lit `.env.local`. Un projet qui y met des valeurs destinées au seul serveur de dev
  teste donc, avec `test:e2e:ci`, une autre application que la CI. La règle `playwright` les envoie
  dans `.env.development.local`, que la build ne lit pas.

### Tests et canary

- Tests rapides :
  - installation exacte de la CLI, sans toucher une version présente ;
  - scripts rendus selon le dossier des sources et Prettier ;
  - instantanés du `ci.yml` avec `supabase`, avec et sans `vercel-check` ;
  - fichiers générés, idempotence ;
  - scripts des étapes exécutés avec un faux `pnpm` : l'étape des types échoue sur un fichier
    jamais committé et sur des types périmés ; celle des variables échoue sans clé publique.
- Canary, premier job : une table sans sécurité par ligne fait échouer `pnpm test`. Le déclencheur
  `ensure_rls` appliqué avant elle la couvre sous PGlite. La spec `@supabase` refuse une URL
  hébergée.
- Canary, nouveau job `supabase` avec Docker : il rejoue le job du `ci.yml` généré, avec les scripts
  tels que le kit les a rendus (`.github/canary/ci-step.mjs`). Il vérifie quatre cas :
  - les types jamais committés font échouer l'étape des types ;
  - une fois committés, ils passent la baseline et l'étape ;
  - l'e2e `@supabase` tourne sur la base locale ;
  - une migration sans types régénérés fait échouer l'étape.

## 0.16.0 — 2026-11-26

**Aucune action manuelle obligatoire.** Le sync ajoute `engines.node: "<majeure>.x"` à
`package.json`, avec la majeure de `.nvmrc`, et met à jour `.claude/kit/core.md` (et
`.claude/kit/vercel-check.md` avec `vercel-check`). Vercel suit désormais cette clé à la place du réglage Node.js Version
du projet : si ce réglage différait de `.nvmrc`, la production change de version de Node au
déploiement suivant. Un projet en Node 24 est signalé en retard sur la LTS (`nodeLts`) : passer en
26 se fait dans une PR à part, avec `/claude-kit:sync node=26`.

### Version de Node de la production et LTS active (#27, ADR 0011)

- Vercel ne lit pas `.nvmrc` : il suivait le réglage du projet, aligné sur `.nvmrc` par coïncidence.
  Le module `core` écrit maintenant `engines.node` à partir du même `nodeVersion` que `.nvmrc`. Un
  alias sans majeure (`lts/*`) n'en reçoit pas.
- Hors création, le rapport d'`apply` porte :
  - `nodeEngines` : `engines.node` manque, ou ne fixe pas la majeure déclarée (une plage comme
    `>=24` laisserait Vercel prendre une majeure plus récente) ;
  - `nodeLts` : la majeure du projet est plus ancienne que le défaut du kit, qui suit la LTS active
    de Node. Le signal arrive avec la version du kit, sans réseau.

  Sync et audit les présentent. Ce ne sont jamais des échecs, et une valeur modifiée par le projet
  n'est pas réécrite.
- `/claude-kit:sync node=<majeure>` passe `--var nodeVersion=<majeure>` : le lock l'enregistre, et
  `.nvmrc` et `engines.node` sont réécrits s'ils sont intacts. Un dry-run juge maintenant l'état
  qu'aurait le projet après le sync (`nodeTypes`, `nodeRuntime`, `nodeEngines`, `nodeLts`), pas
  celui du disque.
- Défaut du kit : Node 26, la LTS active depuis le 28/10/2026. Un projet neuf a `.nvmrc` à 26,
  `engines.node` à `26.x` et `@types/node` en `^26`. Un projet existant garde sa majeure (lock).
- Canary : le projet généré est vérifié sur le Node de son `.nvmrc`, plus sur `lts/*`, dans les
  deux jobs. Le premier job vérifie aussi que `engines.node` et `@types/node` suivent `.nvmrc`.

## 0.15.0 — 2026-11-25

**Aucune action manuelle dans le projet.** Le sync met à jour `.claude/kit/core.md`,
`.claude/kit/playwright.md` et `.github/dependabot.yml` s'ils n'ont pas été modifiés. Il signale
maintenant un Node local différent de celui du projet (`nodeRuntime`) : c'est le poste qu'il faut
corriger, pas le projet.

### Version de Node locale contrôlée par sync et audit (#35)

- Volta ne lit pas `.nvmrc` : workout-manager et dnd-character-manager, en 24 dans leur `.nvmrc` et
  leur CI, tournaient en local sur la version par défaut de Volta. La baseline locale pouvait donc
  passer sur une autre version de Node que la CI.
- Hors création, le rapport d'`apply` porte `nodeRuntime` (`source`, `nodeMajor`, `running`, `ok`) :
  la majeure du Node qui exécute `apply` comparée à celle du projet (`.nvmrc`, ou `volta.node` d'un
  lock en `run=volta`). Sync et audit, lancés depuis la racine du projet, signalent l'écart. Ce
  n'est jamais un échec : le canary tourne en `lts/*` (Node 26) sur des projets générés en 24,
  jusqu'à #27.
- README et règle `core` : le gestionnaire de Node du poste doit lire `.nvmrc` (mise avec la lecture
  de `.nvmrc` activée, nvm, fnm ; pas Volta).

### `run=volta` déprécié

- Volta n'est plus maintenu (annonce de son README depuis le 14/11/2025). Le scaffold ne propose
  plus de lanceur. Un lock en `run=volta` reste géré (épinglage dans `package.json`, CI qui le lit)
  et le rapport le signale (`deprecated: ["run=volta"]`).
- Les textes qui citaient Volta comme l'outil du poste sont généralisés : README, skills scaffold,
  sync et audit, règle `playwright` (`sudo` ne voit pas le Node de l'utilisateur, quel que soit son
  gestionnaire), commentaire de `dependabot.yml`.
- Tests rapides : les instantanés du `ci.yml` sont rendus dans le mode par défaut (`.nvmrc`), le mode
  Volta garde son propre test.

## 0.14.1 — 2026-11-20

**Aucune action manuelle.** Avec `a11y` et `playwright`, le sync met à jour `e2e/a11y.spec.ts`
s'il n'a pas été modifié (sinon il le propose).

### Test de focus par script : cible changée pendant la mesure (#84)

- Le test « a script-focused target shows a contrasted indicator » (0.14.0, #59) ajoutait sa sonde
  en tête de `<main>` juste après le chargement. Une page qui lit ses données côté client
  (application offline-first) remplace ensuite son `<main>` : la sonde partait avec, et le test
  mesurait un élément détaché (`matches :focus-visible` faux, ou `0 px at 3:1`). Relevé sur la
  route `/` de workout-manager : 5 échecs sur 5 sans réessai (workout-manager#232). Les réessais
  de la CI l'auraient rendu vert sans que personne ne le voie.
- Après la mesure, le test relit la cible. Si elle a quitté la page, ou si son texte ou sa position
  ont changé (titre mis à jour avec les données), la mesure recommence, pendant 10 s au plus.
  Au-delà, le test échoue avec `replaced or changed by the page while measured`.
- Un vrai défaut (pas d'anneau, `outline-none`) échoue toujours dès la première mesure : seule une
  cible changée relance la mesure.
- Canary : deux pages changent leur cible pendant la mesure (`<main>` remplacé, texte du `h1`
  changé). Le test doit y passer sans réessai, et échouer quand le budget est à 0 : sinon le
  scénario ne teste plus rien.

## 0.14.0 — 2026-11-20

**Action possible : la CI e2e peut passer au rouge après le sync.** Avec `a11y`, `tailwind-shadcn`
et `playwright`, le sync met à jour le bloc claude-kit de `src/app/globals.css`, `e2e/a11y.spec.ts`
et `docs/accessibility.md` s'ils n'ont pas été modifiés (sinon il les propose), et la règle
`.claude/kit/a11y.md`. Le nouveau test de focus échoue dans deux cas :

- le `h1` d'une route a `tabindex="-1"` et pas d'indicateur à 3:1, souvent à cause d'un
  `outline-none` (cas du `PageHeader` de workout-manager sur `/routines` et `/exercices`). Retirer
  `outline-none` suffit : l'anneau global couvre maintenant ce titre ;
- le bloc de `globals.css` a été modifié par le projet (signalé par le sync) : y ajouter à la main
  `[tabindex="-1"]` au sélecteur.

### Anneau de focus : cibles focalisées par script (#59)

- L'anneau global couvrait `a, button, input, textarea, select, summary, [tabindex="0"]`. Un
  élément que seul un script focalise (`tabindex="-1"` : titre après un lien d'ancre ou une action,
  message de statut) gardait le contour par défaut du navigateur, recoloré par shadcn
  (`outline-ring/50`) : environ 2,2:1, sous le 3:1 de WCAG 1.4.11 / RGAA 10.7. La règle a11y demande
  pourtant de rendre le focus à un titre. Relevé dans workout-manager#168.
- Le sélecteur du bloc couvre `[tabindex="-1"]`, toujours dans `:where()`. Un `outline-hidden` ou
  un `outline-none` posé par un composant l'emporte encore (couche `utilities`) : les menus et
  popups de shadcn ne changent pas.
- Chromium applique `:focus-visible` à tout focus posé par script, même après un clic. Le contour
  pâle qui apparaissait déjà dans ce cas devient l'anneau opaque.
- `e2e/a11y.spec.ts` : nouveau test par route. Après un Tab, il focalise par script le `h1` s'il a
  `tabindex="-1"`, sinon un élément sonde ajouté en tête de `<main>`, et mesure l'indicateur comme
  pour les arrêts de tabulation. Le test des arrêts de tabulation n'avait jamais vu ces cibles.
- Règle a11y : la liste des éléments couverts est complétée (`summary` y manquait), et
  « jamais `outline-none` » vaut aussi pour une cible `tabIndex={-1}`.
- Canary : sans `[tabindex="-1"]` dans le bloc, le test doit échouer sur l'élément sonde et sur un
  `h1` en `tabindex="-1"`.

## 0.13.0 — 2026-11-19

**Action manuelle avec `tailwind-shadcn` : reformater le projet.** Le sync réécrit
`.prettierrc.json`. Le tri des classes change dans tout le projet, donc `format:check` échoue tant
que le projet n'est pas reformaté. Après le sync, lancer `pnpm format`, puis faire un commit `chore`
dédié qui ne contient que ce reformatage. Si `.prettierrc.json` a été modifié par le projet, le sync
le signale sans l'écraser : y ajouter à la main les deux options ci-dessous, puis reformater.

Sans `tailwind-shadcn`, rien ne change.

### Prettier : tokens du projet et classes de `cn()` et `cva()` triés (#73)

- Le plugin `prettier-plugin-tailwindcss` était déclaré sans `tailwindStylesheet`. Avec Tailwind
  v4, il ne connaissait donc pas les tokens `@theme` du projet (`bg-card`, `text-primary`,
  `border-border`). Il les rangeait en tête, comme des classes inconnues. Constaté dans
  workout-manager et dnd-character-manager.
- Sans `tailwindFunctions`, les classes passées à `cn()` et `cva()` n'étaient pas triées : variantes
  des composants `ui/`, classes conditionnelles.
- `.prettierrc.json` déclare maintenant `"tailwindStylesheet": "./src/app/globals.css"`
  (`./app/globals.css` pour un projet sans `src/`) et `"tailwindFunctions": ["cn", "cva"]`.
- Prérequis : la feuille Tailwind du projet est à cet endroit, comme le supposent déjà la règle
  `tailwind-shadcn` et le module `a11y`. Sinon Prettier échoue sur chaque fichier TS/TSX (fichier
  introuvable).
- Tests : le `.prettierrc.json` rendu a les deux options avec `tailwind-shadcn` et aucune sans ;
  le chemin de la feuille suit la disposition du projet.
- Canary : le job de montée de version lance `pnpm format` quand le sync réécrit
  `.prettierrc.json`, comme le demande l'action manuelle. Dans les autres cas, `format:check` juge
  le projet synchronisé sans reformatage.

## 0.12.0 — 2026-11-19

**Aucune action manuelle**, sauf si le projet a modifié son `ci.yml`. Avec `vercel-check`, le sync
réécrit `.github/workflows/ci.yml` et la règle `.claude/kit/vercel-check.md`. Le Deployment Check
garde son nom : rien à changer dans Vercel. Si `ci.yml` a été modifié, le sync le signale : y
reporter à la main les deux étapes « Statut Vercel », la variable `VERCEL_CHECK` du job `build` et
la permission `statuses: write`, puis retirer l'étape `vercel/repository-dispatch/actions/status`
et la permission `actions: read`.

### Statut Vercel posé par le job `build` (#77, ADR 0010)

- `vercel/repository-dispatch/actions/status@v1` jugeait le premier job du run, quel que soit son
  nom (vercel/repository-dispatch#15). Avec `a11yGate=advisory`, `ci.yml` a deux jobs, et leur
  ordre dans l'API dépend de leur création : sur un projet généré, 5 tentatives sur 10 d'un build
  en échec ont posé `success`. Vercel aurait mis ce build en production.
- Le job `build` pose maintenant lui-même son statut avec `gh api` : `pending` en première étape,
  puis l'état du job (`job.status`) en dernière étape, exécutée même après un échec
  (`if: always()`). Seul un job réussi pose `success` ; un job en échec ou annulé pose `failure`.
  Si la dernière étape ne tourne pas, le statut reste `pending`, ce qui bloque aussi la mise en
  production.
- Permissions du job `build` : `statuses: write`. `actions: read` n'est plus demandé.
- Un projet sans `a11yGate=advisory` n'a qu'un job dans `ci.yml` : il n'était pas touché, et rien
  ne change pour lui en dehors du fichier.
- Canary : le job de montée de version génère son projet en mode `a11yGate=advisory`.

## 0.11.0 — 2026-11-09

**Aucune action manuelle.** Le sync met à jour `e2e/a11y.spec.ts` s'il n'a pas été modifié (sinon
il le propose) et la règle `.claude/kit/a11y.md`. Un élément arrondi qui échouait au test de focus
avec `0 px at 3:1` alors que son indicateur est net peut maintenant passer.

### Test de focus : lecture entre les coins arrondis (#51)

- Le test lisait l'indicateur à 25, 50 et 75 % de chaque côté de l'élément. Sur un petit élément
  aux coins arrondis, deux lignes sur trois tombaient dans l'arrondi, où le lissage affaiblit le
  contraste : un bouton shadcn d'origine (`ghost`, `icon-lg`, coins de 12 px), dont la bordure de
  1 px contraste à plus de 4:1, était rejeté (constaté sur dnd-character-manager).
- Les lignes de lecture sont maintenant placées sur la partie droite de chaque côté, entre les
  arrondis (rayons réduits comme le fait CSS quand ils dépassent la boîte). Un côté entièrement
  arrondi, comme celui d'une pilule, est lu en son milieu.
- Canary : un bouton d'origine aux coins de 12 px et une pilule passent ; les mêmes, avec un
  indicateur trop pâle, échouent.

## 0.10.0 — 2026-11-09

**Action possible, selon le `tsconfig.json` du projet.** Le sync ajoute `.next/dev/types` à son
`exclude` :

- `tsconfig.json` intact depuis le dernier sync : réécrit par le sync, rien à faire.
- `tsconfig.json` modifié par le projet (par exemple un `exclude` complété) : le sync propose la
  version du kit. Ajouter à la main `".next/dev/types"` à `exclude`, sans retirer
  `.next/dev/types/**/*.ts` d'`include`.

Le sync met aussi à jour la règle `.claude/kit/core.md`.

### Typecheck et build après `next dev` (#48)

- Après un `next dev`, `typecheck` et `build` échouaient sur `.next/dev/types/validator.ts`, serveur
  arrêté ou non, donc la baseline aussi. Deux défauts de Next en cause : des imports inutilisés que
  `noUnusedLocals` refuse dans une app sans route handler, depuis Next 16.4
  (vercel/next.js#99919), et un validateur périmé après la suppression d'une route
  (vercel/next.js#96620). `next build` vérifie les types avec `tsc` en ligne de commande, qui
  n'écarte pas ces fichiers.
- `tsconfig.json` (module `core`) exclut `.next/dev/types`. L'entrée d'`include` reste : Next la
  remet si elle manque. Les pages restent vérifiées par `.next/types`, que `next typegen` régénère
  avant `tsc`.
- Canary : `typecheck` et `build` passent après un `next dev` puis la suppression d'une route ; sans
  l'exclusion, `typecheck` doit échouer ; une page invalide doit faire échouer `typecheck`. Si l'une
  de ces deux dernières étapes échoue, Next a changé de comportement : réévaluer l'exclusion.

## 0.9.0 — 2026-11-08

**Aucune action manuelle.** Le sync met à jour les règles (`.claude/kit/core.md`, `playwright.md`,
`dependabot.md`, `github-workflow.md`), le template de PR et `dependabot.yml`, et ajoute le script
`test:e2e:ci` à `package.json`. Un label `github-actions` créé à la main pour Dependabot peut être
supprimé : `dependabot.yml` ne le pose plus.

Changement de pratique : la baseline avant la PR lance les e2e à chaque PR, en mode CI.

### Règles cohérentes avec la CI (#9)

- Baseline calculée à partir des étapes de la CI, à deux niveaux : avant chaque commit, toutes les
  étapes sauf le build et les e2e ; avant la PR, toutes. L'ancienne baseline omettait
  `format:check` et `test:e2e`, que la CI lance (PR rouge sur des e2e jamais lancés en local).
- `test:e2e:ci` (module `playwright`) : build de production, puis les e2e comme en CI
  (`next start`, un seul processus, deux réessais), avec un rapport lisible en local. La règle
  `playwright` donne `--repeat-each=3 --retries=0` pour repérer un test instable, et
  `/claude-kit:ship-task` le lance sur une spec ajoutée ou modifiée.
- Dependabot : merge en squash, comme toute PR. La règle demandait un merge commit, contraire au
  workflow.
- `dependabot.yml` ne pose plus le label `github-actions`, absent de `labels.json`.
- Règle « Retours vers le kit » (module `github-workflow`) : un problème qui vient peut-être du kit
  est un bug sur le kit, un signalement (cause extérieure et passagère) ou reste dans le projet.
- Tests : la baseline rendue couvre chaque étape de la CI, pour plusieurs combinaisons de modules ;
  les labels de `dependabot.yml` existent dans `labels.json`. Le canary lance `test:e2e:ci`.

## 0.8.0 — 2026-11-08

**Action possible : la CI e2e peut passer au rouge après le sync.** Le test de focus de
`e2e/a11y.spec.ts` mesure maintenant le contraste de l'indicateur. Un élément dont l'indicateur
reste sous 3:1 le fait échouer, avec son nom et le contraste mesuré. Cas connus :

- variante `destructive` du bouton shadcn (`focus-visible:border-destructive/40`, 2,12:1) :
  remplacer par `focus-visible:border-destructive` ;
- panneau d'onglet shadcn (`outline-none` sur `TabsContent`) : il échouait déjà, retirer
  `outline-none` pour que l'anneau global s'applique.

Le sync met à jour `e2e/a11y.spec.ts` s'il n'a pas été modifié (sinon il le propose), le
commentaire du bloc de `globals.css` et les règles `a11y` (`.claude/kit/a11y.md`).

### Indicateur de focus mesuré (#5)

- À chaque tabulation, le test compare deux captures de l'élément, avec et sans focus. Les pixels
  qui changent doivent contraster à 3:1 sur au moins 1 px (WCAG 1.4.11, RGAA 10.7). L'ancien test
  passait dès qu'un style changeait : un anneau à 1,96:1 passait.
- Halo translucide, contour, bordure, fond et pseudo-éléments sont mesurés tels qu'affichés, sur le
  fond réel. Un élément entièrement caché sous un en-tête ou un bandeau fixe échoue aussi
  (WCAG 2.4.11).
- Seuil AA. Le niveau AAA (WCAG 2.4.13, 2 px) est suivi dans #44.
- Canary : sans l'anneau global de `globals.css`, le test de focus doit échouer.
- Références : WCAG 2.4.11 (focus non masqué) remplacé par 1.4.11 là où il désignait le contraste
  de l'indicateur.

## 0.7.0 — 2026-11-08

**Aucune action manuelle.** Le premier sync après cette version écrit un bloc dans
`src/app/globals.css` (et met `.claude/kit/base.json` à jour), puis `written: []`.

### Anneau `:focus-visible` global (#4, ADR 0009)

- Le module `a11y` (avec `tailwind-shadcn`) installe l'anneau que sa règle annonçait déjà :
  `:where(a, button, input, textarea, select, summary, [tabindex="0"]):focus-visible` avec
  `outline: 3px solid var(--ring)` dans `@layer base`. Sans lui, le contour par défaut de shadcn
  (`outline-ring/50`) donne environ 2,2:1, sous le 3:1 de WCAG 1.4.11.
- Le bloc est placé entre `/* >>> claude-kit */` et `/* <<< claude-kit */` à la fin de `globals.css`.
  Il suit le sync à trois voies : intact, il suit le kit ; modifié, il est signalé (`drifts`) ; supprimé,
  il n'est pas recréé. Le reste du fichier reste au projet.
- Nouveau : un module peut avoir un dossier `block/` (ou `block@a+b/`) pour tenir un bloc dans une
  feuille de style du projet. Fichier hôte absent : rien n'est créé, `missing` (cas `H1`).
- Un projet qui a déjà son propre anneau le garde : supprimer le bloc suffit, il ne revient pas.

## 0.6.0 — 2026-10-15

**Premier sync après cette version : une reprise à la main, une seule fois.** Le projet n'a pas
encore de base (`.claude/kit/base.json`), et le kit ne sait donc pas ce qu'il y a écrit. Ce sync
n'écrase rien et ne crée rien ; le rapport l'indique par `bootstrap: "A1"`.

- Les fichiers managed que le kit a changés depuis la version du projet sont signalés dans
  `drifts` (cas F2), avec la version du kit (`proposal`). Ils sont à reprendre une fois à la main.
  Pour un projet en 0.3.0 : `.github/workflows/ci.yml`, `.github/dependabot.yml`,
  `.gitattributes` et les règles `core`, `dependabot` et `github-ci` (`.claude/kit/*.md`).
- Les éléments absents du projet (fichiers, scripts, bloc) sont signalés dans `missing`, pas
  recréés : le kit ne sait pas s'ils sont nouveaux ou si le projet les a supprimés. Les tests
  d'exemple supprimés par un projet ne reviennent plus.
- Les seeds et les scripts qui diffèrent du kit sont proposés (`proposals`) ou signalés
  (`conflicts`) une dernière fois.

La base est écrite à la fin de ce sync : les suivants ne signalent plus que ce qui change.

### Sync à trois voies (#17, ADR 0008)

- `.claude/kit/base.json` garde ce que le kit a écrit au dernier passage, après le Prettier du
  projet. Elle est versionnée avec le projet, et `.gitattributes` (module `core`) la marque
  `linguist-generated` : GitHub la replie dans le diff des PR.
- Chaque fichier, bloc (`.gitignore`, `CLAUDE.md`) et clé de `package.json` (`type`, `scripts.*`,
  `lint-staged`) est comparé dans trois versions : base, projet et kit. Le sync n'écrit que ce que
  le projet n'a pas touché :
  - un fichier managed modifié par le projet n'est plus réécrit. Il est signalé à chaque sync
    (`drifts`) jusqu'à ce qu'on tranche : issue sur le kit, ou script propre au projet ;
  - un seed intact suit le kit. Modifié, il n'est proposé que si le kit l'a changé aussi ;
  - un élément supprimé par le projet n'est pas recréé.
- Un reformatage n'est pas une modification. La version d'une action GitHub montée par Dependabot
  n'est ni un écart ni redescendue : le kit écrit la plus haute des deux.
- Rapport : `seedDiffers` est remplacé par `drifts`, `proposals` (seeds), `conflicts` (clés de
  `package.json`, avec `base`, `current` et `kit`) et `missing`. Chaque entrée porte son cas
  (F2 à F6, A1). Les propositions sont rangées en `kit/<fichier>` et `base/<fichier>` :
  `/claude-kit:sync` montre ce que le kit change sans deviner.
- Un kit plus ancien que celui du lock refuse de synchroniser, dry-run compris : mettre à jour le
  plugin.
- Le lock perd `updatedAt` et n'est réécrit que si son contenu change. Il inscrit `nodeVersion`
  s'il manque : un `.nvmrc` intact ne suit pas un nouveau défaut du kit.
- Adoption d'un projet sans lock : un fichier que le projet a déjà n'est plus écrasé, il est
  signalé. `package.json` n'est réécrit que si une clé change.
- Les plugins du Prettier du projet sont cherchés dans le projet. À la création, Prettier les
  cherchait dans le dossier courant (`prettier-plugin-tailwindcss` introuvable), et la mise en forme
  échouait sans message. Sous Node 24, Prettier lui-même, installé en cours de création, n'était
  pas retrouvé : Node garde en cache une résolution qui a échoué. Un paquet n'est donc cherché
  qu'une fois installé.

Dans le kit : un test nommé par cas de l'ADR 0008, un faux Prettier pour les tests, et un job
`upgrade` du canary qui synchronise un projet généré avec la version précédente du kit.

## 0.5.0 — 2026-10-14

Le sync réécrit `.github/dependabot.yml` et les règles `core` et `dependabot`. Aucune action si
`@types/node` est déjà à la majeure de Node (`nodeTypes.ok` vaut `true` dans le rapport). Sinon,
l'aligner avec la commande proposée : Dependabot ne proposera plus ce bump majeur.

- **`@types/node` suit la majeure de Node**, pas la dernière publiée (#2, ADR 0007). Un projet
  neuf reçoit `@types/node@^<majeure de Node>` (lue dans `volta.node`, sinon `.nvmrc`) à la place
  du `^20` de `create-next-app`.
- `dependabot.yml` ignore les bumps **majeurs** de `@types/node` : la majeure change avec
  l'épinglage de Node.
- Le rapport d'`apply` contient `nodeTypes` (`ok`, `nodeMajor`, `source`, `types`).
  `/claude-kit:sync` et `/claude-kit:audit` signalent `ok: false` et proposent la commande
  d'alignement. `ok: null` veut dire que la majeure de Node est indéterminée (alias comme `lts/*`
  dans `.nvmrc`), et rien n'est proposé. Un sync ne modifie jamais les dépendances d'un projet
  existant.

Dans le kit : le canary vérifie que le projet généré a `@types/node` à la majeure de `.nvmrc`
(sans Volta : le cas Volta est couvert par les tests rapides). ADR 0007.

## 0.4.0 — 2026-10-14

Le sync réécrit `.github/workflows/ci.yml`. Aucune action manuelle.

- **Vercel Deployment Check** : le job reçoit `actions: read` en plus de `statuses: write`.
  L'action de Vercel lit les jobs du run, et sans cette permission la CI était rouge dès le
  premier run (`Resource not accessible by integration`). Un projet qui avait ajouté
  `actions: read` à la main le retrouve dans le fichier généré : rien à refaire.
- **Délai maximum** : chaque job s'arrête au bout de 15 minutes (`timeout-minutes`), au lieu des
  360 minutes de GitHub. Une installation de Chromium bloquée échoue vite au lieu de laisser le
  check Vercel en attente.
- **Cache des navigateurs Playwright** (`~/.cache/ms-playwright`, clé sur la version de
  Playwright). `--with-deps` installe toujours les dépendances système.
- `actions/upload-artifact` passe de v5 à v7. Un projet que Dependabot avait monté en v6 passe en
  v7.

Dans le kit : un échec planifié du canary est relancé une fois (`canary-retry.yml`,
`scripts/canary-retry.mjs`). Si la relance échoue aussi, l'issue « Canary en échec » ouverte
reçoit un commentaire, ou est ouverte. Le `ci.yml` rendu est figé dans un instantané de test.

## 0.3.2 — 2026-10-13

Aucune action pour les projets : rien ne change dans ce qu'un sync écrit.

- Une PR qui modifie le plugin doit monter la version et compléter le CHANGELOG :
  `scripts/check-release.mjs`, job CI `release-check`. Le merge sur `main` pose le tag
  `v<version>` (workflow `Release`). Voir l'ADR 0005.

## 0.3.1 — 2026-10-13

Aucune action pour les projets : rien ne change dans ce qu'un sync écrit.

- Tests rapides du kit (`node --test "test/*.test.mjs"`, sans réseau ni dépendance) : gabarits,
  `deepMerge`, `renderCi`, `apply --from-lock` sur un projet d'exemple, `board.mjs` avec un faux
  `gh`. Workflow CI `Tests`, séparé du canary.
- `apply.mjs` exporte ses fonctions et ne lance sa commande que s'il est le point d'entrée.

## 0.3.0 — 2026-10-02

Retours d'expérience de BrunoSchvartzDev (chantier accessibilité #99 à #129, board #132).

### Board

- Colonne **Backlog** avant « À faire » (variable `statusBacklog`) et règles d'usage : on y gare une
  issue sans engagement en disant pourquoi elle attend, une nouvelle issue arrive en « À faire ».
- **Un board par dépôt.** `board.mjs init --repo <owner/nom>` crée (ou réutilise) le board, configure
  les 4 colonnes et le lie au dépôt, puis liste les workflows intégrés à activer à la main (pas
  d'API). `board.mjs` accepte l'alias `backlog`.
- `/claude-kit:start-task` sait noter une tâche sans la démarrer (`--todo`, `--backlog`) et ajoute
  le label thématique `accessibility` en plus du label de type. `/claude-kit:ship-task` laisse les
  workflows du board passer la carte en « Terminé » et transforme les suites repérées en issues.
- Label `accessibility` (thématique, jamais à la place du type) quand le module `a11y` est actif.

### Accessibilité

- ESLint : `Link` et `Image` de Next déclarés à jsx-a11y (`settings.components`), et la règle
  `alt-text` pour `Image` rétablie : le preset strict l'écrasait, et ces composants échappaient en
  partie aux règles.
- `docs/accessibility.md` : couverture RGAA par thématique (automatique, lecture du code, test
  manuel, applicabilité), checklist de tests manuels gratuits, écarts ouverts.
- ADR « stratégie accessibilité » (création de projet uniquement) : trois couches, et pas de
  déclaration publiée sans obligation légale ni audit formel.
- Règles Claude enrichies : lien d'évitement et `id` du `<main>`, landmarks hors de `<main>`, `nav`
  nommées, libellé constant des boutons à bascule, cible d'`aria-controls` gardée dans le DOM,
  zones défilantes focalisables, composant unique pour le Markdown, SVG informatifs (description,
  légende, contraste mesuré à la main), focus non masqué par un en-tête collant, `rem`, couleur
  d'erreur mesurée, saisie conservée après un échec (`<form action>` de React 19).
- e2e : règles « best-practice » d'axe en plus de WCAG, page 404 auditée, tests tagués `@a11y`.
- `not-found.tsx` accessible fourni (créé s'il manque) : la 404 par défaut de Next n'a pas de
  `<main>` (axe `landmark-one-main`, `region`). Le scaffold ajoute le lien d'évitement au layout.
- Option `a11yGate=advisory` : pour un projet existant avec de la dette, les tests `@a11y` passent
  dans un job CI séparé, non bloquant (`continue-on-error`), le temps de la résorber.
- Test de contraste : lit aussi les blocs `@theme` (palettes Tailwind v4 en hexadécimal), paires
  propres au projet à déclarer dans le test.
- `/claude-kit:a11y-audit` met à jour `docs/accessibility.md`, vérifie la sortie du RGAA 5, et ne
  génère une déclaration qu'après avoir vérifié l'obligation légale.
- Agent `a11y-reviewer` : contrôles ajoutés (focus rendu au déclencheur, libellé constant,
  conteneurs défilants, saisie perdue, SVG informatifs, défilement fluide hors `no-preference`).
- Playwright sous Linux/WSL : bibliothèques système de Chromium installées par `apt` seul sous
  `sudo`, la liste venant de `playwright install-deps --dry-run` lancé sans privilèges (un shim
  Volta ne fonctionne pas sous `sudo`).

### UI

- **Base UI ou Radix, au choix pour un nouveau projet**, Base UI par défaut : c'est désormais la
  base par défaut de shadcn (preset `base-nova`). Variable `uiBase` (`base` | `radix`), passée à
  `shadcn init -b`, inscrite dans le lockfile.
- **Projet existant** : la bibliothèque installée (`@base-ui/react` ou `radix-ui`/`@radix-ui/*`)
  est détectée et conservée, jamais remplacée. Les règles, le contrôle de dépendance et les
  commandes shadcn suivent la bibliothèque du projet. Avant, le kit imposait Radix et interdisait
  Base UI.

### Socle

- Règle « faits dérivés » : un chiffre qui se déduit d'une source du dépôt est calculé, jamais
  tapé en dur.
- **Volta** (`run=volta`) : la version de Node est épinglée dans `package.json` (`volta pin`, sans
  écraser un épinglage existant) et la CI la lit au même endroit (`node-version-file:
  package.json`). Plus de `.nvmrc` dans ce mode : avant, Volta utilisait sa version par défaut en
  local (22) pendant que la CI lisait `.nvmrc` (24). `.nvmrc` reste la source en mode `pnpm`.

Pour un projet existant : `/claude-kit:sync`. Le nouveau `docs/accessibility.md` est créé s'il
manque ; la config ESLint avec le mapping de composants apparaît dans `seedDiffers` ; les règles du
board passent à 4 colonnes (le board doit avoir la colonne Backlog : `board.mjs init` ne la crée que
sur un board qui n'a pas encore les colonnes du kit).

## 0.2.0 — 2026-09-28

Accessibilité : WCAG 2.2 AA, grille RGAA 4.1.2.

- Nouveau module `a11y` (coché par défaut) :
  - ESLint `jsx-a11y` en config strict (au lieu des quelques règles de `next/core-web-vitals`) ;
  - `test/a11y.ts` : axe-core dans Vitest, plus un test d'exemple sur la page d'accueil ;
  - test de contraste des tokens de `globals.css` (couples `--x`/`--x-foreground`, texte 4.5:1,
    anneau de focus 3:1, clair et sombre) ;
  - `e2e/a11y.spec.ts` + `e2e/routes.ts` : pour chaque route, axe WCAG 2.2 AA, reflow à 320 px,
    `lang`, `<title>`, hiérarchie des titres, focus visible à chaque arrêt clavier, titres uniques ;
  - correction à la création de deux tokens shadcn par défaut qui échouent en mode clair
    (`--muted-foreground` sur `--muted` 4.34:1, `--ring` 2.59:1) ;
  - règles Claude par thématique RGAA.
- Agent `a11y-reviewer` : revue RGAA/WCAG d'un diff, appelé par `/claude-kit:ship-task` quand
  l'UI change.
- Skill `/claude-kit:a11y-audit` + `scripts/a11y-snapshot.mjs` : audit d'une page par thématique
  RGAA, déclaration d'accessibilité en option.
- Module `playwright` : le smoke test axe couvre maintenant WCAG 2.1 et 2.2 (il s'arrêtait à 2.0).
- Scaffold : `lang` et `metadata.title` réglés selon le projet.
- Moteur : fichiers conditionnels (`seed@a+b/`), conditions composées (`{{#if a+b}}`), `patches`
  littéraux signalés quand ils ne s'appliquent plus.

Pour un projet existant : `/claude-kit:sync +a11y`. Les nouveaux fichiers sont des seeds, donc
créés seulement s'ils manquent. `eslint.config.mjs` existant n'est pas modifié : la proposition
avec jsx-a11y apparaît dans `seedDiffers`.

## 0.1.0 — 2026-09-28

Première version, extraite de BrunoSchvartzDev, dnd-character-manager et ts-project-template.

- Modules : core, tailwind-shadcn, eslint, prettier, husky, vitest, playwright (nouveau : e2e +
  audit axe), docs-adr, github-ci, vercel-check, dependabot, github-workflow, claude-settings
  (nouveau).
- Par rapport aux projets existants :
  - `format:check` en CI ;
  - Node lu depuis `.nvmrc` (24, LTS active) au lieu de 22 en dur ;
  - `.gitattributes` force LF partout, plus seulement sur `.husky/*` ;
  - lint-staged couvre aussi `js/mjs` et `yml` ;
  - templates d'issue et de PR ;
  - workflow GitHub (labels, board) écrit une seule fois dans le kit au lieu d'être renvoyé par
    lien vers BrunoSchvartzDev ;
  - `scripts/board.mjs` pour mettre à jour le board sans manipuler d'IDs GraphQL.
