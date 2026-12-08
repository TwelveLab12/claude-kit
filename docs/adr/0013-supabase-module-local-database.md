# 0013 — Module supabase : base locale jetable, CLI en version exacte, job CI séparé

**Statut** : Acceptée (08/12/2026, #57). Les décisions ont été validées le 08/12/2026 en commentaire
de #57.

## Contexte

workout-manager et dnd-character-manager utilisent Supabase. Le pilote de workout-manager (ses ADR
0041 et 0048, workout-manager#162, #164 et #203) teste l'application contre un Supabase local et
jetable (CLI Supabase et Docker). Les clés locales sont publiques, donc aucun secret n'est
nécessaire. L'offre gratuite limite chaque compte à deux projets actifs : une base de test hébergée
par projet est exclue. Le pilote passe par un workflow propre au projet, à côté du `ci.yml` géré. Ce
workflow régénère les types de la base depuis les migrations et échoue s'ils diffèrent du dépôt.

Constats qui orientent le module :

- `test:e2e:ci` promet de reproduire la CI, mais `next build` lit `.env.local`. Un projet qui y met
  les valeurs de sa base locale teste donc, en local, une autre application que la CI.
- La CLI fixe les images Docker de la stack locale, et la v3 a inversé la cible par défaut :
  `--remote` vise le projet hébergé, et sans option, c'est la base locale. Une version de la CLI est
  donc une version de la base de test.
- Depuis le 30/10/2026, un projet hébergé n'expose plus ses nouvelles tables de `public` à l'API
  sans `GRANT` explicite ([changelog Supabase du 28/04/2026](https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically)).
  Une table exposée par un `GRANT`, mais sans sécurité par ligne, est lisible par quiconque a la clé
  publique.
- L'ADR 0003 installe les dépendances en `@latest`, avec le `^` implicite de pnpm. L'ADR 0010 fait
  suivre au Deployment Check Vercel le seul job `build`. L'ADR 0006 veut qu'une alerte importante
  tourne sans IA.

## Décision

### CLI en version exacte, celle du tag `latest` à l'installation

- Le module installe la CLI avec `pnpm add -D -E supabase` : la version du tag `latest` au moment
  de l'installation, écrite sans `^`. Le kit ne porte aucun numéro de version. Le mécanisme est un
  champ `devDependenciesExact` dans `module.json`.
- C'est une exception à l'usage implicite du `^` de l'ADR 0003, pour ce seul paquet, comme l'ADR
  0007 l'a fait pour `@types/node`. Le reste de l'ADR 0003 tient.
- Chaque montée de la CLI passe par sa propre PR Dependabot, testée par le job `supabase` : avec
  ce module, `dependabot.yml` exclut `supabase` du groupe `minor-and-patch`.
- Un sync ne touche pas une version déjà présente (ADR 0006) : un projet qui a déjà la CLI la garde
  telle quelle, `^` compris.
- C'est compatible avec #65, sans en dépendre : `latest` est une version stable au sens de #65.

### Un job `supabase` séparé dans le `ci.yml` géré

- Le job est calqué sur le pilote. Il démarre la base, l'API, l'auth et leur passerelle (le reste
  est exclu), puis enchaîne :
  1. `pnpm db:types`, puis `git status --porcelain`, qui doit être vide ;
  2. les variables tirées de `supabase status -o env`, avec un échec si l'URL ou la clé manque :
     sans elles, les tests `@supabase` seraient sautés et le job resterait vert ;
  3. le build, puis `pnpm test:e2e --grep @supabase` (avec `playwright`).
- La CI appelle `pnpm db:types`, et non la commande de la CLI : le projet garde la main sur le
  chemin de ses types, avec le point d'extension de l'ADR 0008.
- Les types sont contrôlés par `git status --porcelain`, et non par `git diff --exit-code` : ce
  dernier ne voit pas un fichier jamais ajouté au dépôt.
- Le job `build` ne change pas : il teste toujours l'application sans Supabase.
- Le job `supabase` ne pose pas de statut Vercel : le Deployment Check ne suit que `build` (ADR
  0010). Il se déclare obligatoire dans la protection de branche GitHub, un réglage hors du dépôt
  que scaffold et sync rappellent.
- La baseline locale (`core.md`) ne démarre pas Docker. La règle du module donne la commande qui
  rejoue le job en local.

### Le kit n'écrit pas de migration

- Le module ne fournit aucune migration, pas même le déclencheur `ensure_rls`. Une migration écrite
  par le kit finirait appliquée en production. Son horodatage fixe la placerait aussi avant les
  migrations déjà appliquées d'un projet existant.
- Le module fournit le contrôle : un test Vitest (seed) applique les migrations du dépôt dans PGlite
  et échoue si une table de `public` n'a pas la sécurité par ligne. Il tourne dans `pnpm test`, sans
  Docker (ADR 0006), et attrape aussi une table créée avant le déclencheur.
- La règle renvoie à la doc Supabase pour le déclencheur
  ([Event Triggers](https://supabase.com/docs/guides/database/postgres/event-triggers)). Vérifié le
  08/12/2026 : PGlite 0.6.1 exécute un déclencheur d'événements `ddl_command_end`.

### Interdits de la CLI pour les agents

Le module reprend les règles de l'ADR 0048 de workout-manager :

- Aucun script, workflow ni agent ne vise le projet hébergé. `--remote`, `link`, `config push`,
  `functions deploy` et `secrets set` se lancent à la main, par une personne qui lit la cible et
  répond elle-même à la confirmation.
- Aucun `--yes` dans le dépôt.
- Aucune variable `SUPABASE_*` destinée à la CLI dans les `.env*` ni dans la CI : la CLI les fait
  passer avant `config.toml`.
- Les types sont générés depuis la base locale, par `db:types`, sans cible.

### Variables, et `test:e2e:ci` sans Supabase

- L'application lit `NEXT_PUBLIC_SUPABASE_URL` et `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Vérifié
  le 08/12/2026 : les CLI 3.4.0 et 3.5.0 fournissent `API_URL` et `PUBLISHABLE_KEY` dans
  `supabase status -o env`.
- Les valeurs destinées à `pnpm dev` vont dans `.env.development.local`. `next build` ne lit pas ce
  fichier : la doc de Next donne l'ordre `process.env`, `.env.$(NODE_ENV).local`, `.env.local`,
  `.env.$(NODE_ENV)`, `.env`. `test:e2e:ci` construit alors la même application que le job `build`.
- C'est une règle, pas du code : un paragraphe dans `playwright.md` et l'en-tête du `.env.example`
  du module. Charger `@next/env` dans `playwright.config.ts` est écarté : cela charge
  l'environnement de Playwright, pas celui de la build.

### Propriété des fichiers (ADR 0002, 0008)

| Propriété | Contenu |
| --- | --- |
| managed | `.claude/kit/supabase.md` ; le job `supabase` du `ci.yml` ; l'exclusion du groupe dans `dependabot.yml` |
| seed | `supabase/config.toml` minimal (`project_id`, `auto_expose_new_tables = false`, `major_version`) : le gabarit complet de la CLI vieillirait avec elle |
| seed | `.env.example` |
| seed | le helper PGlite et le test de sécurité par ligne (`seed@vitest`) |
| seed | `e2e/supabase.spec.ts` (`seed@playwright`) : étiqueté `@supabase`, il refuse une base non locale et se saute sans URL. Sans lui, `--grep @supabase` ne trouverait aucun test et Playwright échouerait |
| clés de `package.json` | `db:start`, `db:stop`, `db:reset`, `db:status`, `db:types` |
| bloc `.gitignore` | `/supabase/.branches/`, `/supabase/.temp/` |
| merge | rien |

Le module ne fournit pas `database.types.ts`, que `db:types` génère, ni `docs/supabase.md`, ni
`@supabase/supabase-js` : le projet choisit son client. Le fichier de types garde le nom donné par
Supabase. La règle de nommage de l'ADR 0012 vise les types écrits à la main.

## Conséquences

- Docker devient nécessaire pour développer avec la base et pour lancer les e2e `@supabase` en
  local. Il ne l'est ni pour `pnpm test` ni pour la baseline.
- La CI démarre Supabase à chaque exécution : 1 à 2 minutes sur le pilote (relevé le 08/12/2026).
- Le job n'est bloquant qu'une fois déclaré obligatoire dans GitHub. Le kit ne peut pas le vérifier
  depuis le dépôt.
- Un projet doit committer son fichier de types. Avant le premier `pnpm db:types`, le job échoue,
  puisque `git status --porcelain` voit le fichier non suivi. Scaffold et sync le génèrent quand
  Docker est disponible, et préviennent sinon.
- Avec les ports par défaut de la CLI, deux projets ne font pas tourner leur stack en même temps.
  Le projet change les ports dans `config.toml`, qui lui appartient.
- `major_version` part de la valeur par défaut de la CLI (17). C'est la valeur de départ d'un seed,
  que le projet aligne sur sa base hébergée.
- workout-manager remplace son workflow pilote par le module : sa variable passe de `…_ANON_KEY` à
  `…_PUBLISHABLE_KEY`, ses valeurs locales vont dans `.env.development.local`, et le job devient
  obligatoire. Ce passage fait l'objet d'une issue de suite.
- Le canary génère le module avec `--modules all`. Il injecte une table sans sécurité par ligne
  (`pnpm test` échoue, sans Docker), et un job Docker rejoue le job `supabase` avec des types
  périmés.
