## UI : Tailwind v4 + shadcn/ui

- Design system en tokens Tailwind v4 `@theme` dans `{{src}}app/globals.css`, pas de
  `tailwind.config.js`. Pas de couleur ni d'espacement en dur quand un token existe.
- `{{src}}components/ui/` contient les primitives générées par le CLI shadcn sur **{{uiLib}}**
  (paquet `{{uiDependency}}`). C'est un choix du projet : ne jamais mélanger avec l'autre
  bibliothèque (`{{uiForbidden}}`), ni en migrer sans ADR.
- Toujours préciser la base au CLI, son défaut peut changer d'une version à l'autre. Ajouter un
  composant : `{{run}} dlx shadcn@latest add <composant> -y` (il suit `components.json`).
  Réinitialiser : `{{run}} dlx shadcn@latest init -b {{uiBase}} -p nova -y`. Vérifier ensuite que
  `package.json` liste `{{uiDependency}}` et pas `{{uiForbidden}}`.
- Les API diffèrent entre Base UI et Radix (composition via `render` côté Base UI, `asChild` côté
  Radix, noms de props) : se référer à la documentation de **{{uiLib}}**, pas à un exemple écrit
  pour l'autre.
- On peut modifier un composant généré, mais dans un commit dédié pour garder la trace de l'écart
  avec la version shadcn.

### Styles

- Une primitive de `ui/` avant un élément natif stylé. Une surcharge `className` répétée sur une
  primitive devient une variante ou une taille cva (commit dédié).
- Un motif de classes répété trois fois devient un composant, pas une constante ni un `@apply`
  (`@utility` pour un utilitaire).
- Classes conditionnelles avec `cn()`, jamais en template literal : les conflits n'y sont pas
  fusionnés, et les deux classes restent.
- Pas de valeur arbitraire quand un utilitaire ou un token existe : `rounded-lg`, pas
  `rounded-[10px]`, qui ne suivrait pas `--radius`.{{#if a11y}}
- Pas d'anneau de focus réécrit dans un composant ou une page : il vient du bloc claude-kit de
  `globals.css`.{{/if}}
