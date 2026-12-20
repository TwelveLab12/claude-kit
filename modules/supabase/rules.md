## Base de données : Supabase local

```bash
{{run}} db:start     # démarre la base locale (Docker) et applique les migrations
{{run}} db:status    # URL et clés de la base locale
{{run}} db:reset     # recrée la base locale : migrations, puis supabase/seed.sql s'il existe
{{run}} db:types     # régénère les types de la base depuis la base locale
{{run}} db:stop      # arrête la base locale
```

- **Aucun développement ni test ne touche une base hébergée.** `{{run}} dev` et les tests visent la
  base locale et jetable que `db:start` démarre depuis `supabase/config.toml` et
  `supabase/migrations/`. Ses clés sont publiques et les mêmes pour toute base locale : aucun secret
  n'est nécessaire pour tester.
- Les valeurs destinées à `{{run}} dev` (URL et clé publique de la base locale, voir `.env.example`)
  vont dans `.env.development.local`, jamais dans `.env.local` : `next build` lit `.env.local`, et
  `test:e2e:ci` construirait une autre application que le job `build` de la CI.
- La CLI Supabase est une devDependency en version exacte (ADR 0013 du kit) : elle fixe les images
  Docker de la base locale. Chaque montée passe par sa propre PR Dependabot, testée par le job
  `supabase`. Ne pas la monter au passage d'une autre tâche, ni lui ajouter de `^`.
- Tout port de `supabase/config.toml` reste sous 32768. À partir de là, Linux prend ses ports pour
  les connexions sortantes (`ip_local_port_range`) : une base qui y écoute échoue au hasard au
  démarrage (`address already in use`), en CI comme sur le poste. Le kit écrit les ports par défaut
  de la CLI moins 30000 (54321 → 24321) ; un port changé ou ajouté se prend lui aussi sous 32768.
{{#if vitest}}  `{{src}}test/supabase-ports.test.ts` échoue sinon, ou si un port que la CLI ouvre manque au
  fichier : il y reprendrait sa valeur par défaut.
{{/if}}- Ces ports sont les mêmes pour tous les projets du kit : deux bases locales ne tournent pas en
  même temps sur le poste. Décaler les ports de l'un des projets (24331 et suivants), ou arrêter
  l'autre base depuis son dossier, après accord : ne jamais arrêter la base d'un autre projet sans
  le demander. Après un changement de ports, l'URL de `.env.development.local` suit
  (`{{run}} db:status`).

### La CLI et le projet hébergé

- Sans option, une commande de la CLI vise la base locale ; `--remote` vise le projet hébergé.
  **Un agent ne lance jamais une commande qui vise le projet hébergé** (`--remote`, `link`,
  `config push`, `functions deploy`, `secrets set`) : il la propose. Une personne la lance à la
  main, lit la ligne `Target:` et répond elle-même à la confirmation.
- Aucun `--yes` dans le dépôt (scripts, CI, documentation) : la confirmation est le garde-fou.
- Jamais `config push` : `config.toml` décrit la base locale (`site_url` en localhost). Les réglages
  du projet hébergé se font dans son tableau de bord.
- Aucune variable `SUPABASE_*` destinée à la CLI dans les `.env*` ni dans la CI : la CLI les fait
  passer avant `config.toml`, sans que le fichier le montre.
- Seules l'URL et la clé publique (`sb_publishable_…`) vont dans un `.env*`. Une clé secrète
  (`sb_secret_…`, `service_role`) n'y apparaît jamais.

### Migrations

- Un changement de schéma = une nouvelle migration :
  `{{run}} exec supabase migration new <nom> < /dev/null`, puis écrire le fichier créé. Hors terminal,
  la CLI attend sinon le SQL sur son entrée standard. Une migration déjà appliquée n'est jamais
  modifiée.
- Chaque table de `public` reçoit dans sa migration ses `GRANT` explicites aux rôles de l'API,
  la sécurité par ligne, puis ses politiques. `auto_expose_new_tables = false` met la base locale
  au régime des projets hébergés : sans `GRANT`, l'API répond `permission denied` (42501). Sans
  sécurité par ligne, toute ligne est lisible avec la clé publique.
{{#if vitest}}- `{{src}}test/supabase-rls.test.ts` applique les migrations dans PGlite et échoue si une table de
  `public` n'a pas la sécurité par ligne : il tourne dans `{{run}} test`, sans Docker. Pour tester une
  politique, `createSupabaseTestDatabase()` de `{{src}}test/supabase-database.ts` et sa méthode
  `as(sub, sql)` font une requête comme l'API, par un compte connecté ou par un visiteur.
{{/if}}- Le déclencheur `ensure_rls` de la doc Supabase active la sécurité par ligne des tables créées
  après lui ([Event Triggers](https://supabase.com/docs/guides/database/postgres/event-triggers)).
  Le kit n'écrit aucune migration : le projet l'ajoute dans la sienne s'il le veut.
- Après une migration : `{{run}} db:reset`, `{{run}} db:types`, puis committer le fichier de types avec
  la migration, sinon le job `supabase` échoue. Les types se génèrent toujours depuis la base
  locale, jamais avec `--remote`.

### CI

- Le job `supabase` de `ci.yml` démarre une base locale et vérifie que `{{run}} db:types` ne change
  rien (`git status --porcelain`, qui voit aussi un fichier de types jamais committé){{#if playwright}}, puis
  construit l'application sur cette base et lance les e2e `@supabase`{{/if}}. Le job `build` teste
  l'application sans Supabase.
- Il ne bloque le merge qu'une fois déclaré obligatoire dans la protection de branche GitHub,
  réglage du dépôt hors du code{{#if vercel-check}}. Le Deployment Check Vercel ne suit que le job `build`{{/if}}.
- Avant une PR qui touche la base, le rejouer en local : `{{run}} db:start`, puis `{{run}} db:types`,
  qui ne doit rien changer{{#if playwright}}, puis
  `(eval "$({{run}} exec supabase status -o env)" && NEXT_PUBLIC_SUPABASE_URL=$API_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$PUBLISHABLE_KEY {{run}} test:e2e:ci --grep @supabase)`{{/if}}.
{{#if playwright}}- Un test e2e qui a besoin de la base porte l'étiquette `@supabase` et reprend la garde de
  `e2e/supabase.spec.ts` : sauté sans `NEXT_PUBLIC_SUPABASE_URL`, en échec si l'URL n'est pas
  locale.
{{/if}}