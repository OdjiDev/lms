# 🟡 Yellow LMS

Learning Management System **multi-tenant** : catalogue, parcours, progression, suivi des apprenants.
Web et mobile partagent une seule API métier — donc une seule vérité.

```
┌──────────────┐   ┌──────────────┐
│  Next.js     │   │  Expo / RN   │      clients
│  apps/web    │   │  apps/mobile │
└──────┬───────┘   └──────┬───────┘
       │  REST + JWT      │
       ▼                  ▼
┌──────────────────────────────────┐   ┌──────────────────┐
│  NestJS — apps/api               │──▶│ FastAPI          │
│  auth · orgs · cours · progress  │   │ services/ml      │
└──────┬───────────────────────────┘   └────────┬─────────┘
       │ Prisma                                 │ (reco, scoring)
       ▼                                        ▼
┌──────────────────────────────────────────────────────────┐
│  PostgreSQL 18 · Redis · SeaweedFS S3 · Mailpit (dev)     │
└──────────────────────────────────────────────────────────┘
```

## Stack

| Couche     | Techno                                        | Rôle |
| ---------- | --------------------------------------------- | ---- |
| Web        | Next.js 15 (App Router), React 19, Tailwind 4 | Vitrine, back-office, espace apprenant |
| Mobile     | Expo + expo-router                            | Apprenant nomade |
| API métier | NestJS 11 + Prisma 6                          | Source de vérité, auth, tenancy |
| Calcul     | FastAPI                                       | Recommandations, scoring, analytique |
| Données    | PostgreSQL 18 (+ Redis)                       | Persistance, cache |

Monorepo **pnpm + Turborepo**. Types partagés dans `packages/types`.

## Démarrage

```bash
cp .env.example .env
pnpm install

pnpm infra:up          # Postgres :5433, Redis :6380, SeaweedFS :8333, Mailpit :8025

cp apps/api/.env.example apps/api/.env   # puis changer JWT_ACCESS_SECRET
cp apps/web/.env.example apps/web/.env

pnpm --filter @lms/api db:generate
pnpm db:migrate
pnpm db:seed

pnpm dev               # web :3000 · api :4000 · mobile :8081
```

- Web : http://localhost:3000
- API : http://localhost:4000/api/v1 · Swagger : http://localhost:4000/api/docs
- ML : http://localhost:8000/docs
- Mailpit : http://localhost:8025
- Stockage S3 (SeaweedFS) : http://localhost:8333

### Comptes de démonstration

Mot de passe unique : `Yellow1234`

| Email                      | Rôle       |
| -------------------------- | ---------- |
| owner@yellow.academy       | OWNER      |
| formateur@yellow.academy   | INSTRUCTOR |
| apprenant@yellow.academy   | LEARNER    |

Organisation : `yellow-academy` (« Yellow Academy »).

## Structure

```
apps/
  api/        NestJS — modules auth, courses, enrollments, users, organizations, media
  web/        Next.js — landing, login/register, dashboard, catalogue, player
  mobile/     Expo — login, catalogue, détail cours, profil
services/
  ml/         FastAPI — POST /v1/recommend (heuristique explicable)
packages/
  types/      Contrats JSON partagés web ↔ mobile
infra/
  postgres/   Init SQL (extensions)
  seaweedfs/  Identités S3 du stockage local (docker compose)
  rls.sql     Durcissement multi-tenant (étape 2, non appliqué par défaut)
```

## Multi-tenant

Chaque requête authentifiée est rattachée à **une organisation active** :

1. `JwtAuthGuard` vérifie l'access token (`sub`, 15 min).
2. `TenantGuard` résout l'organisation via le header `X-Org-Id`
   (ou la première appartenance), **en revérifiant l'appartenance en base**.
3. `RolesGuard` applique `@Roles(...)` : `OWNER`, `ADMIN`, `INSTRUCTOR`, `LEARNER`.

Toutes les entités métier portent `organizationId`, et chaque service filtre dessus.
`infra/rls.sql` contient les policies Postgres prêtes à activer (Row Level Security)
quand on passera à un accès DB par transaction avec `SET LOCAL app.org_id`.

## API (v1)

| Méthode | Route | Accès |
| ------- | ----- | ----- |
| POST | `/auth/register` | public — crée org + OWNER |
| POST | `/auth/join` | **public** — inscription apprenant via le lien d'une organisation |
| GET | `/organizations/public/:slug` | **public** — vitrine de la page d'inscription |
| POST | `/auth/login` | public |
| POST | `/auth/refresh` | public — rotation + détection de réutilisation |
| POST | `/auth/logout` | public |
| GET | `/auth/me` | authentifié |
| GET | `/courses` | membres (apprenants : publiés uniquement) |
| POST/PATCH | `/courses`, `/courses/:id` | staff |
| POST | `/courses/:id/publish` | staff — exige un quiz final par module (≥ 1 question) |
| POST | `/courses/:id/modules`, `/modules/:id/lessons` | staff |
| POST | `/courses/:id/enroll` | membre |
| GET | `/me/enrollments`, `/courses/:id/my-progress` | membre |
| POST/DELETE | `/lessons/:id/complete` | inscrit — recalcule la progression |
| GET | `/lessons/:id/quiz` | inscrit — version sans les corrections |
| GET | `/lessons/:id/quiz/edit` | staff — version complète |
| PUT | `/lessons/:id/quiz`, `POST /lessons/:id/quiz/questions` | staff |
| DELETE | `/lessons/:id/quiz`, `/quiz-questions/:id` | staff |
| POST | `/lessons/:id/quiz/attempts` | inscrit — correction serveur, valide la leçon si réussi |
| GET | `/lessons/:id/quiz/results` | staff — résultats agrégés |
| GET | `/me/certificates` | membre — ses certificats |
| GET | `/certificates/:id` | titulaire ou staff |
| GET | `/courses/:id/certificates` | staff — certificats délivrés |
| GET | `/certificates/verify/:serial` | **public** — vérification d'authenticité |
| GET | `/invitations` | staff — invitations de l'organisation |
| POST | `/invitations` | OWNER/ADMIN — envoi d'un lien personnel |
| POST | `/invitations/import` | OWNER/ADMIN — import CSV (une invitation par ligne) |
| POST | `/invitations/:id/resend`, `DELETE /invitations/:id` | OWNER/ADMIN — renvoi / annulation |
| GET | `/invitations/:token` | **public** — aperçu avant acceptation |
| POST | `/invitations/:token/accept` | **public** — création du compte + rattachement + session |
| POST | `/media/uploads` | staff — emplacement + URL de dépôt présignée |
| POST | `/media/:id/complete` | staff — vérifie l'objet et rattache le média |
| GET | `/media/:id/url` | staff ou apprenant inscrit — URL de lecture temporaire |
| DELETE | `/media/:id` | staff |
| PUT/GET | `/media/blobs/:key` | **signé** — stockage local uniquement |
| GET | `/stats` | staff |

## Quiz

- Un quiz est rattaché à une leçon de type `QUIZ` (1 quiz par leçon, 2 à 6 propositions par question).
- **Chaque module doit se terminer par un quiz** contenant au moins une question : la publication du cours est refusée sinon (message indiquant les modules à corriger).
- La correction est **toujours serveur** : l'API apprenant ne renvoie jamais `correctOptionId` ni l'explication avant soumission.
- Une tentative est historisée (`quiz_attempts`) ; le meilleur score fait foi.
- Réussir le quiz (score ≥ seuil, 70 % par défaut) valide automatiquement la leçon et recalcule la progression.
- La complétion manuelle (`/lessons/:id/complete`) est refusée sur une leçon quiz.

## Certificats

- Émis **automatiquement** dès que la progression d'une inscription atteint 100 % (`ensureCertificate`, idempotent : un seul certificat par inscription).
- Numéro de série aléatoire `LMS-<année>-<8 hex majuscules>` (unique en base), servant à la vérification publique.
- Rendu : page imprimable A4 paysage → « Imprimer / Enregistrer en PDF ». Aucune dépendance de génération PDF côté serveur.
- Vérification publique `/verify/<série>` : n'expose que le nom du titulaire, le titre du parcours, l'organisation et la date — jamais l'email ni les résultats détaillés.
- Routes API : `GET /me/certificates`, `GET /certificates/:id` (titulaire ou staff), `GET /courses/:id/certificates` (staff), `GET /certificates/verify/:serial` (public).

## Invitations

- Le staff (OWNER/ADMIN) invite par email depuis **Équipe & invitations** : rôle (hors propriétaire), rattachement optionnel à un cours (inscription automatique).
- Jeton aléatoire de 32 octets, **seule son empreinte SHA-256 est stockée** ; validité 7 jours, usage unique.
- Email envoyé via SMTP (Mailpit en dev, UI sur `http://localhost:8025`).
- La page `/invite/<jeton>` est publique : elle affiche l'organisation, le rôle et le parcours, puis crée le compte (ou rattache un compte existant après vérification du mot de passe) et ouvre directement une session.
- Renvoi : le jeton précédent est invalidé. Annulation : l'invitation passe en `REVOKED`.
- Statuts : `PENDING`, `ACCEPTED`, `REVOKED`, `EXPIRED` (calculé à l'expiration).

### Import CSV

- Depuis **Équipe & invitations**, le staff importe un fichier CSV : chaque ligne valide devient une invitation individuelle (email envoyé, prénom/nom pré-remplis à l'acceptation).
- Colonnes reconnues (en-tête facultatif, accents et alias anglais acceptés) : `email`, `prenom`, `nom`, `role`. Séparateur virgule **ou** point-virgule, champs entre guillemets, BOM Excel géré.
- Le rôle de la colonne `role` prime sur le rôle par défaut du formulaire (valeurs acceptées : `apprenant`, `formateur`, `administrateur` ou leurs équivalents anglais).
- Un cours peut être choisi pour inscrire tout le lot ; il s'ajoute aux invitations créées.
- Limite : **200 lignes par fichier**. Les lignes invalides (email mal formé, doublon, membre déjà présent, invitation déjà en attente) sont listées dans le compte rendu sans bloquer les autres.
- Modèle téléchargeable : `/modele-invitations.csv` (bouton sur la page Équipe).

## Médias

- Le staff dépose directement depuis l'éditeur de cours (bouton **Ajouter / Remplacer / Retirer**), sans passer par l'API : le navigateur reçoit une **URL présignée** et envoie le fichier en `PUT` avec une barre de progression.
- Deux drivers (`MEDIA_DRIVER`) :
  - `s3` (défaut) — tout stockage compatible S3 : SeaweedFS en dev (docker compose), Scaleway, Cloudflare R2, AWS en production.
  - `local` — disque + URLs signées HMAC servies par l'API, pour travailler **sans Docker** (`MEDIA_ROOT`, `MEDIA_SIGNING_SECRET`).
- Formats et limites : vidéo **MP4 / WebM (500 Mo)** sur les leçons `VIDEO` ; **PDF (25 Mo)**, **JPEG / PNG / WebP (10 Mo)** sur les leçons `FILE`.
- Un seul média visible par leçon : un nouveau dépôt confirmé remplace l'ancien (l'ancien objet est supprimé), et la durée de la vidéo est mise à jour.
- `POST /media/:id/complete` contrôle la présence et la taille réelles de l'objet avant de le marquer `READY`.
- Lecture : URL présignée valable **1 h**, réservée au staff ou à un apprenant **inscrit** au cours. Les PDF sont servis en pièce jointe, les vidéos en flux direct.
- Le stockage local (SeaweedFS) est initialisé au démarrage : création du bucket `lms-media` et configuration CORS (`S3_AUTO_SETUP=true`).
- Variables : `MEDIA_*` et `S3_*` documentées dans `apps/api/.env.example`.

## Inscription autonome des apprenants

- Chaque organisation dispose d'un **lien public** `https://<domaine>/join/<slug>`, copiable depuis **Équipe & invitations**.
- La page charge la vitrine publique de l'organisation (`GET /organizations/public/:slug`), puis `POST /auth/join` crée le compte avec le rôle `LEARNER` et ouvre la session.
- Aucune invitation individuelle n'est nécessaire ; les invitations par email restent disponibles pour attribuer un rôle ou un parcours précis.
- Un compte existant ne peut pas être recréé : l'API invite à se connecter (`409`).
- Une fois connecté, l'apprenant s'inscrit au cours de son choix, progresse, passe les quiz de module puis l'évaluation finale et obtient son certificat.

## Déploiement

Le VPS mono-domaine est prêt à l'emploi. Sur un Ubuntu 24.04 neuf, un seul script
installe Docker, le swap, le pare-feu, clone le dépôt et génère les secrets :

```bash
sudo ./infra/bootstrap-vps.sh lms.exemple.com
```

Puis :

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

- `Dockerfile.api` (NestJS + migrations Prisma au démarrage) et `Dockerfile.web` (Next.js standalone).
- `docker-compose.prod.yml` : PostgreSQL 18, API, web, Caddy (HTTPS automatique) ; seul Caddy expose des ports.
- `Caddyfile` route `/api/*` vers l'API et le reste vers le web. Les handlers
  serveur de Next.js qui posent les cookies de session (login, register, join,
  logout, acceptation d'invitation) vivent sous `/bff/*` pour ne pas être
  captés par le préfixe `/api/*` du reverse proxy.
- Médias en stockage local sur le volume `mediadata` (`MEDIA_DRIVER=local`).
- Seed de démonstration : `ts-node prisma/seed.ts` ; mot de passe des comptes de démo à remplacer via `prisma/secure-demo.ts`.
- Sauvegardes : `./infra/backup.sh` (PostgreSQL + médias, rétention 14 jours).
- Reverse proxy existant sur 80/443 : `LMS_HOST_PROXY=1` active `docker-compose.hostproxy.yml` (Caddy désactivé, `lms-web`/`lms-api` sur le réseau `webnet`, bloc nginx dans `infra/nginx/`).
- Déploiement continu : `.github/workflows/deploy.yml` — push sur `main` → vérifications → SSH par clé dédiée → `infra/deploy.sh` ; secrets et variables décrits dans [`docs/ci-cd.md`](docs/ci-cd.md).

Guide complet, DNS, sauvegardes, restauration et dépannage : [`docs/deploiement-vps.md`](docs/deploiement-vps.md).

## Sécurité

- Mots de passe : Argon2id (`@node-rs/argon2`, 19 MiB / 2 passes).
- Access token 15 min, refresh token rotatif hashé en base (SHA-256).
- Réutilisation d'un refresh token → révocation de toutes les sessions.
- Cookies web `httpOnly` + rafraîchissement proactif dans le middleware edge.
- Pas d'énumération de comptes au login.
- Validation stricte des entrées (`class-validator`, `whitelist`).

## Roadmap

1. ~~**Quiz & évaluations**~~ ✅ (auto-correction côté NestJS ; scoring avancé FastAPI à venir).
2. ~~**Certificats**~~ ✅ (émission automatique, rendu imprimable A4, vérification publique).
3. ~~**Invitations**~~ ✅ (email Mailpit en dev, jeton à usage unique, rattachement + inscription, **import CSV**).
4. ~~**Médias**~~ ✅ (S3-compatible + URLs présignées, SeaweedFS en dev, driver local sans Docker). Transcodage vidéo à venir.
5. **Analytics** : temps de visionnage, taux d'abandon par leçon, cohortes.
6. **RLS Postgres** activé + tests d'isolation inter-tenant.
7. **Notifications** (Redis/BullMQ) : relances, échéances.
8. ~~**Inscription autonome**~~ ✓ (lien public par organisation, compte apprenant direct).
