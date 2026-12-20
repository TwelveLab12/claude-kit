## Dependabot

Les PR Dependabot ne reçoivent ni issue ni entrée sur le board : ce n'est pas du travail planifié.
Merge direct en squash, comme toute PR (`gh pr merge --squash --delete-branch`), une fois la CI
verte pour un bump minor/patch ou une GitHub Action officielle. Un bump **majeur** d'une dépendance
applicative mérite une lecture du changelog avant merge, et un ADR s'il change une convention.

Les bumps majeurs de `@types/node` sont ignorés (`dependabot.yml`) : la majeure suit celle de Node,
et change avec elle.

pnpm refuse d'installer une version publiée depuis moins d'un jour (`minimumReleaseAge`). Le
`cooldown` de `dependabot.yml` (3 jours) en protège les mises à jour de version, pas celles de
sécurité : une PR de sécurité peut arriver rouge sur `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`, sans
défaut réel. Relancer alors le job (`gh run rerun <run-id> --failed`) quand la version la plus
récente citée par l'erreur a 24 h. Ne pas exclure le paquet ni baisser `minimumReleaseAge` : un
correctif publié dans l'urgence est aussi une cible d'attaque de la chaîne d'approvisionnement.
