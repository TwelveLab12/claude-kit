# 0014 — Le job `supabase` démarre aussi Mailpit

**Statut** : Acceptée (10/12/2026, #100). Complète l'ADR 0013.

## Contexte

L'ADR 0013 fait démarrer au job `supabase` « la base, l'API, l'auth et leur passerelle (le reste est
exclu) ». La liste `SUPABASE_EXCLUDED` de `apply.mjs` exclut donc Mailpit, le serveur SMTP local de
la CLI, où l'auth envoie ses e-mails.

dnd-character-manager teste sa connexion par e-mail en e2e `@supabase` : un lien et un code à six
chiffres (dnd-character-manager#234). Le test lit l'e-mail dans Mailpit. Sans Mailpit, le job ne
peut pas faire tourner ce test :

- le test ne trouve aucun e-mail à lire ;
- l'envoi échoue côté auth. Vérifié dans le code de la CLI (branche `main`, version 3.6.0), pas à
  l'exécution : `start.handler.ts` donne `GOTRUE_SMTP_HOST=<conteneur Mailpit>` à l'auth dès que
  `local_smtp.enabled` est vrai, ce qui est le défaut. `-x mailpit` n'arrête que le conteneur.

Le projet ne peut pas corriger le job lui-même : le `ci.yml` est géré par le kit, et un sync
effacerait la correction.

## Décision

- Le job `supabase` démarre aussi Mailpit : `mailpit` sort de `SUPABASE_EXCLUDED`, pour tous les
  projets du module.
- Une option par projet est écartée : un conteneur de plus coûte peu, et `pnpm db:start` démarre
  déjà Mailpit en local. Le job reste ainsi plus proche de la base du poste.
- Le kit ne fournit pas de test e2e d'e-mail : la connexion par e-mail est un choix du projet.
- Le canary contrôle la chaîne : une demande de code à l'auth (`/auth/v1/otp`) doit arriver dans
  Mailpit. Une CLI qui renommerait le service ou cesserait de l'utiliser pour l'auth ferait échouer
  ce contrôle.
- Le reste de l'ADR 0013 tient.

## Conséquences

- Un e2e `@supabase` peut lire un e-mail de l'auth (lien, code) dans Mailpit, à l'URL que donne
  `supabase status -o env` (`MAILPIT_URL`). Le job n'exporte pas cette URL : un projet qui en a
  besoin la lit dans sa propre configuration (`supabase/config.toml`).
- Le démarrage du job prend une image Docker de plus.
- Le sync met à jour le `ci.yml`, sans action manuelle (version patch).
