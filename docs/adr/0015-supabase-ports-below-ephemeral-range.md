# 0015 — Les ports de la base Supabase locale restent sous 32768

**Statut** : Acceptée (20/12/2026, #102). Complète l'ADR 0013.

## Contexte

L'ADR 0013 donne au module un `supabase/config.toml` minimal (`project_id`,
`auto_expose_new_tables`, `major_version`) : tout le reste, ports compris, prend la valeur par défaut
de la CLI installée.

Le job `supabase` de dnd-character-manager a échoué deux fois sur une vingtaine de lancements, du
09/12 au 11/12/2026, à `supabase start` : `failed to bind host port 0.0.0.0:54332/tcp: address
already in use`, puis la même erreur sur 54334. Une relance a suffi les deux fois. Ses ports sont
ceux de la CLI + 10.

- Les ports par défaut de la CLI 3.6.0 (54320 à 54329) sont dans la plage où Linux choisit le port
  des connexions sortantes, 32768 à 60999 par défaut
  ([ip_local_port_range](https://docs.kernel.org/networking/ip-sysctl.html)).
- Vérifié en local : une connexion sortante empêche d'ouvrir son port en écoute, et Linux prend
  d'abord des ports pairs pour ces connexions. Les deux ports bloqués (base, Mailpit) sont pairs,
  comme 54322 et 54324, ceux de la CLI.
- Supposé : c'est ce qui occupait le port sur les runners. Le journal ne le dit pas, et GitHub ne
  documente pas les ports de ses runners.

Le job deviendra obligatoire sur `main` dans workout-manager (workout-manager#265) : un échec au
hasard y bloquerait un merge. Le projet peut corriger son `config.toml`, qui lui appartient, mais
chaque nouveau projet partirait des ports à risque.

## Décision

- Le seed `config.toml` écrit chaque port que la CLI ouvre sur le poste, à sa valeur par défaut
  moins 30000 : api 24321, db 24322, shadow 24320, pooler 24329, studio 24323, Mailpit 24324,
  analytics 24327. L'inspecteur des fonctions (8083) est déjà sous la limite et n'est pas écrit.
- Le décalage garde la fin du numéro de la CLI (54321 → 24321) : on retrouve le port de la CLI sans
  table de correspondance.
- La règle du module : tout port de `config.toml` reste sous 32768, y compris quand un projet
  décale les siens pour faire tourner deux bases à la fois.
- Avec `vitest`, le seed `supabase-ports.test.ts` fait échouer `pnpm test` si un port est à 32768 ou
  plus, ou si un port de la CLI manque au fichier : il y reprendrait sa valeur par défaut. Le
  canary vérifie les deux échecs.
- Écartés :
  - les seuls ports du job CI (api, base, Mailpit) : `db:start` ouvre aussi studio, pooler et
    analytics sur le poste, et le seed contredirait sa règle ;
  - une base de ports par projet (variable du scaffold) : la cohabitation de deux bases relève de la
    pile sans ports fixes de la CLI, encore expérimentale (#97) ;
  - aucun port écrit : chaque nouveau projet garderait des ports à risque.
- Le reste de l'ADR 0013 tient. Le `config.toml` reste minimal : les ports sont un réglage du
  projet, pas le gabarit complet de la CLI.

## Conséquences

- Les projets du kit partagent les ports 24320 à 24329, comme ils partageaient 54320 à 54329 : deux
  bases ne tournent toujours pas ensemble sans décaler les ports de l'une.
- Un port que la CLI ajouterait dans une version future prendrait sa valeur par défaut. Le skill
  `audit` le cherche dans les notes de version de la CLI. Il entre alors dans le seed et dans
  `CLI_PORTS` du test, qu'un test du kit garde alignés.
- Le test lit les lignes `*port = <nombre>` par section, sans analyseur TOML. Une clé pointée
  (`db.port = …` hors section) lui échappe.
- Un `config.toml` qui existe déjà n'est pas écrasé : le sync propose les ports. Avec `vitest`, un
  projet qui garde les ports de la CLI voit `pnpm test` échouer jusqu'à leur reprise, ce qui est le
  cas de workout-manager à son `+supabase`.
- Après un changement de ports, l'URL de `.env.development.local` est à mettre à jour sur le poste,
  hors du dépôt.
- Version patch : dnd-character-manager, seul projet du module, a déjà des ports sous 32768 et son
  propre test au même chemin. Le sync ne lui fait que des propositions.
