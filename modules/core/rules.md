## Commandes

Toujours passer par `{{run}} <script>`{{#if volta}}, jamais `pnpm` nu. L'alias shell `vrp` est
équivalent, mais il n'existe pas dans le shell non interactif de Claude : y écrire la forme longue{{/if}}.

```bash
{{run}} dev          # serveur de dev (Turbopack)
{{run}} build        # build de production
{{run}} start        # sert le build de production
{{run}} typecheck    # next typegen && tsc --noEmit
```

`next typegen` est nécessaire avant `tsc` : les helpers `LayoutProps`/`PageProps` ne sont générés
qu'au dev/build/typegen, et sans eux `tsc` échoue sur un clone frais.

**Baseline** : les étapes de la CI, lancées en local (ce n'est pas optionnel).

- Avant chaque commit : {{baselineCommit}}.
- Avant d'ouvrir une PR : {{baselinePr}}.{{#if playwright}} `test:e2e:ci` refait le build de
  production et lance les e2e comme la CI (voir `.claude/kit/playwright.md`).{{/if}}

Version de Node : {{#if volta}}épinglée par Volta dans `package.json` (champ `volta`), que Volta
applique en local et que la CI lit aussi. La changer avec `volta pin node@<version>`, jamais en
ajoutant un `.nvmrc` (deux sources finiraient par diverger).{{/if}}{{#if nodeFromNvmrc}}`.nvmrc`, lu
aussi par la CI. Le gestionnaire de Node du poste doit le lire (mise avec la lecture de `.nvmrc`
activée, nvm, fnm ; pas Volta) : sinon la baseline locale tourne sur une autre version que la CI,
ce que sync et audit signalent. La changer avec `/claude-kit:sync node=<majeure>`, qui réécrit aussi
`engines.node`.{{/if}} `engines.node` de `package.json` porte la même majeure pour Vercel, qui ne lit
ni `.nvmrc` ni `volta.node` et suivrait sinon le réglage du projet, hors du dépôt. `@types/node`
suit la majeure de Node (`{{run}} add -D @types/node@^<majeure>` quand on change Node) : les types
doivent décrire l'exécution, pas la dernière version publiée.

## TypeScript

Strict : `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`,
`verbatimModuleSyntax` (imports de type toujours via `import type`),
`forceConsistentCasingInFileNames`, `noFallthroughCasesInSwitch`, `noImplicitReturns`. Ne jamais
relâcher une option du `tsconfig.json` pour faire passer du code : corriger le code.

- Un type vit chez son propriétaire : modèle dans le domaine, port à côté de son implémentation,
  props au-dessus du composant, contrat d'un hook exporté par le hook. Pas de dossier `types/`
  global ni de `foo.types.ts` ; un `types.ts` de feature seulement pour un type partagé sans
  propriétaire.
- Une forme d'objet écrite deux fois devient un type nommé : un type dupliqué diverge sans bruit.
- `interface` pour une forme d'objet, `type` pour une union ou un alias ; pas d'`enum`, qui ajoute
  du code à l'exécution (union de chaînes ou tuple `as const`).
- Schéma zod et type écrit à la main : `satisfies z.ZodType<T>` sur le schéma, sinon rien ne les
  relie.
- Pas de `!` ni de `as` pour faire taire le compilateur : rétrécir le type.
- Un `switch` ou une suite de `if` sur une union traite tous les cas, et `typecheck` échoue quand
  l'union en gagne un :
  - `switch` dont chaque `case` retourne une valeur : pas de `default`, il cacherait le cas oublié
    à `noImplicitReturns` ;
  - `switch` qui ne retourne rien : `default: value satisfies never;` ;
  - suite de `if` : `sheet.kind satisfies "edit";` avant le dernier `return`, qui prendrait sinon
    tout nouveau cas sans que `noImplicitReturns` le voie.
- Un texte qui doit être identique à deux endroits (nom, clé, cible de focus) vient d'une constante
  ou d'un type : TypeScript ne voit pas deux chaînes qui divergent.

Garder `.next/dev/types` dans `exclude`. `next dev` y écrit des types qui restent après l'arrêt du
serveur et peuvent être faux : route supprimée depuis (vercel/next.js#96620), imports inutilisés
depuis Next 16.4 (vercel/next.js#99919). `typecheck` et `build` échoueraient. Les pages restent
vérifiées par `.next/types`, que `next typegen` régénère. Laisser aussi `.next/dev/types/**/*.ts`
dans `include` : Next le remet s'il manque, et `exclude` l'emporte.

## Next.js

La version installée peut être plus récente que tes connaissances : lire le guide concerné dans
`node_modules/next/dist/docs/` avant d'utiliser une API dont tu n'es pas sûr (voir `AGENTS.md`).

## Faits dérivés

Un chiffre ou un fait affiché qui se déduit d'une source déjà présente dans le dépôt (une date, un
dossier, une liste) est **calculé** au build ou au rendu, jamais tapé en dur : il serait exact
aujourd'hui et faux demain (« 5 ans d'expérience », « 12 décisions documentées »…). Avant d'écrire
un nombre, vérifier s'il est dérivable. Exception : un contenu daté par nature (article publié,
changelog) reste un instantané.
