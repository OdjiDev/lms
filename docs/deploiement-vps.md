# Déploiement sur un VPS

Objectif : un seul domaine, HTTPS automatique, PostgreSQL + API NestJS + web Next.js
derrière Caddy. Les étudiants créent leur compte eux-mêmes et passent les évaluations.

```
Internet ──HTTPS──▶ Caddy ──/api/*──▶ api:4000 (NestJS)
                          └─le reste─▶ web:3000  (Next.js)
                                          │
                                          └──▶ postgres:5432
```

## 1. Prérequis et dimensionnement

| Usage | vCPU | RAM | Disque | Ordre de prix |
| ----- | ---- | --- | ------ | ------------- |
| Démo, jusqu'à ~200 apprenants | 2 | 4 Go | 40 Go SSD | 4 à 6 €/mois |
| Production, jusqu'à ~2000 apprenants | 4 | 8 Go | 80 Go SSD | 8 à 15 €/mois |

Évitez 2 Go de RAM pour un premier déploiement : le build Next.js et l'installation
des dépendances dépassent cette limite, et le serveur se met à swapper pendant
plusieurs dizaines de minutes. 4 Go sont confortables ; 2 Go restent possibles avec
2 Go de swap (le script d'amorçage le crée automatiquement).

- VPS Linux **Ubuntu 24.04 LTS** (Debian 12 fonctionne aussi).
- Un nom de domaine dont vous gérez le DNS.
- Les ports **22**, **80** et **443** accessibles.

### Amorçage en une commande

`infra/bootstrap-vps.sh` installe Docker et le plugin compose, crée le swap, active
le pare-feu (22/80/443), clone le dépôt dans `/srv/lms` et génère un
`.env.production` complet (mot de passe PostgreSQL, secrets JWT et médias) :

```bash
sudo ./infra/bootstrap-vps.sh lms.exemple.com
```

Pour une installation manuelle, les sections 3 et 4 ci-dessous détaillent les mêmes
étapes :

```bash
# Ubuntu
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"   # puis se reconnecter
docker compose version
```

### Fournisseurs courants

Tous proposent une image Ubuntu 24.04 et une IP publique :

- **Hetzner Cloud** — le meilleur rapport prix/performance en Europe (CX22 : 2 vCPU,
  4 Go, 40 Go) ; datacenters en Allemagne, Finlande, États-Unis.
- **OVHcloud VPS** — réseau européen, interface et support en français.
- **Scaleway** — bonnes performances, facturation horaire, Paris.
- **Contabo** — disque généreux, CPU plus lents (build plus long).
- **DigitalOcean / Linode** — mise en route très simple, tarifs plus élevés.

Choisissez la région la plus proche de vos apprenants : le LMS sert surtout des
pages HTML et des vidéos, la latence compte moins que pour un jeu, mais rester sur
le même continent améliore nettement le confort.

```bash
# ufw : n'ouvrir que SSH, HTTP et HTTPS
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

Téléchargez l'image Ubuntu 24.04, ajoutez votre clé SSH publique à la création du
serveur, puis connectez-vous en `root` ou avec un utilisateur `sudo`.

## 2. DNS

Créez un enregistrement **A** (et **AAAA** si IPv6) :

| Type | Nom | Valeur |
| ---- | --- | ------ |
| A    | `lms` (ou `@`) | IP publique du VPS |

Vérifiez avant de démarrer Caddy : `dig +short lms.exemple.com`.
Sans DNS correct, Let's Encrypt refusera d'émettre le certificat.

## 3. Récupérer le code

> Déjà fait par `infra/bootstrap-vps.sh`.

```bash
sudo mkdir -p /srv && sudo chown "$USER" /srv
git clone https://github.com/OdjiDev/lms.git /srv/lms
cd /srv/lms
```

## 4. Configuration

> Déjà fait par `infra/bootstrap-vps.sh`, qui écrit un `.env.production` avec des
> secrets aléatoires. Les étapes ci-dessous servent aux installations manuelles.

```bash
cp .env.production.example .env.production
```

Renseignez au minimum :

| Variable | Valeur |
| -------- | ------ |
| `DOMAIN` | `lms.exemple.com` |
| `POSTGRES_PASSWORD` | mot de passe fort, sans caractères à encoder |
| `DATABASE_URL` | même mot de passe, hôte `postgres`, port `5432` |
| `WEB_ORIGIN` | `https://lms.exemple.com` |
| `JWT_ACCESS_SECRET` | `openssl rand -hex 48` |
| `MEDIA_SIGNING_SECRET` | `openssl rand -hex 32` |
| `MEDIA_PUBLIC_URL` | `https://lms.exemple.com/api/v1` |

```bash
# Générer les secrets directement dans le fichier (hexadécimal : rien à échapper)
sed -i "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=$(openssl rand -hex 48)|" .env.production
sed -i "s|^MEDIA_SIGNING_SECRET=.*|MEDIA_SIGNING_SECRET=$(openssl rand -hex 32)|" .env.production
chmod 600 .env.production
```

> Si le mot de passe PostgreSQL contient `@ : / ? # %`, encodez-le dans
> `DATABASE_URL` (`@` → `%40`, etc.).

## 5. Démarrer

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f api
```

Le conteneur API applique les migrations Prisma au démarrage (`prisma migrate deploy`)
puis lance NestJS. Caddy obtient le certificat TLS au premier appel.

Vérifications :

```bash
curl -fsS https://lms.exemple.com/api/v1/health
curl -fsSI https://lms.exemple.com/ | head -n 1
```

### Derrière un reverse proxy existant (nginx déjà sur 80/443)

Si le serveur héberge déjà un proxy sur les ports 80 et 443 (par exemple un
conteneur `nginx_proxy` connecté au réseau Docker `webnet`), Caddy ne peut pas
s'appliquer. On utilise alors la surcharge `docker-compose.hostproxy.yml` :

1. Dans `.env.production`, mettre `LMS_HOST_PROXY=1` et
   `DOMAIN=elearning.numeriquesolution.com`.
2. `infra/deploy.sh` ajoute automatiquement `-f docker-compose.hostproxy.yml` :
   Caddy est désactivé, `lms-web` et `lms-api` rejoignent le réseau `webnet`.
3. Ajouter le bloc nginx du domaine (modèle fourni :
   `infra/nginx/elearning.numeriquesolution.com.conf`) dans `/opt/proxy/conf.d/`,
   puis recharger le proxy :

```bash
sudo cp /srv/lms/infra/nginx/elearning.numeriquesolution.com.conf /opt/proxy/conf.d/
docker exec nginx_proxy nginx -t && docker exec nginx_proxy nginx -s reload
```

Le certificat Cloudflare Origin (`/opt/proxy/certs/cloudflare.crt`, SAN
`*.numeriquesolution.com`) doit être utilisé côté proxy et le mode SSL/TLS de
Cloudflare réglé sur **Full (strict)**, l'enregistrement DNS `elearning` étant
proxifié (nuage orange). Vérifier ensuite :

```bash
curl -fsS https://elearning.numeriquesolution.com/api/v1/health
curl -fsSI https://elearning.numeriquesolution.com/ | head -n 1
```

> Avec Cloudflare, aucune émission Let's Encrypt n'est nécessaire : le proxy
> existant sert déjà le certificat d'origine pour `*.numeriquesolution.com`.

## 6. Créer l'organisation et le catalogue

### Option A — démonstration (contenu de test déjà prêt)

Le seed crée l'organisation `yellow-academy`, trois comptes de démonstration et
deux cours complets, dont « Conception et administration de bases de données ».

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml \
  exec -T api node_modules/.bin/ts-node prisma/seed.ts
```

> ⚠️ Les comptes de démonstration ont un mot de passe public (`Yellow1234`).
> Avant d'ouvrir le service, remplacez-le et révoquez leurs sessions :

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml \
  exec -T api node_modules/.bin/ts-node prisma/secure-demo.ts 'VotreMotDePasse123'
```

Le script met à jour `owner@`, `formateur@` et `apprenant@yellow.academy`, révoque
les refresh tokens existants et affiche le récapitulatif. Le nouveau mot de passe
n'est pas stocké : conservez-le dans votre gestionnaire de mots de passe. Pour ne
traiter qu'un compte, ajoutez son email en second argument.

### Option B — espace vierge

Ouvrez `https://lms.exemple.com/register`, créez votre académie : vous devenez
`OWNER`. Ajoutez ensuite vos cours, modules, leçons et quiz depuis l'interface.

## 7. Inscription autonome des étudiants

1. Connectez-vous en `OWNER` ou `ADMIN`.
2. Allez sur **Équipe & invitations** (`/team`).
3. Copiez le **lien d'inscription publique** : `https://lms.exemple.com/join/<slug>`.
4. Diffusez-le (site web, mail, QR code…). Chaque personne crée son compte avec le
   rôle **Apprenant**, sans invitation individuelle.

Parcours étudiant : inscription → catalogue → inscription à un cours → leçons →
quiz de fin de module → quiz final → certificat.

L'API correspondante :

| Méthode | Route | Usage |
| ------- | ----- | ----- |
| `GET` | `/organizations/public/:slug` | nom et nombre de cours publiés (page d'inscription) |
| `POST` | `/auth/join` | création du compte apprenant + session |

## 8. Règle d'évaluation

Chaque module doit se terminer par une leçon `QUIZ` contenant au moins une question :
la publication du cours est refusée sinon (l'API indique les modules à corriger).
Le quiz final du cours valide la dernière leçon ; à 100 % de progression, le
certificat est émis automatiquement.

## 9. Mise à jour

Une fois le pipeline GitHub Actions configuré (voir [`docs/ci-cd.md`](ci-cd.md)),
chaque push sur `main` vérifie le code puis déploie sur le VPS. Le déploiement
manuel reste possible à tout moment :

```bash
cd /srv/lms
./infra/deploy.sh
```

Le script récupère `origin/main`, reconstruit les images et attend que l'API
réponde. Les migrations sont rejouées automatiquement au redémarrage de l'API.
Faites une sauvegarde avant chaque mise à jour.

## 10. Sauvegardes

```bash
./infra/backup.sh
ls -lh backups/
```

Le script sauvegarde PostgreSQL (format `pg_dump --format=custom`, compressé) et les
médias, puis purge les archives de plus de 14 jours (`BACKUP_RETENTION_DAYS`).

Cron quotidien à 3 h :

```bash
crontab -e
# 0 3 * * * cd /srv/lms && ./infra/backup.sh >> backups/backup.log 2>&1
```

Restauration PostgreSQL :

```bash
gunzip -c backups/postgres-AAAAMMJJ-HHMMSS.dump.gz \
  | docker compose --env-file .env.production -f docker-compose.prod.yml \
      exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists'
```

Restauration des médias :

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml \
  exec -T api sh -c 'rm -rf /data/media && tar xzf - -C /data' \
  < backups/media-AAAAMMJJ-HHMMSS.tar.gz
```

Copiez régulièrement `backups/` **hors du VPS** (rsync, objet S3, autre machine).

## 11. Sécurité

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp
sudo ufw enable
```

- PostgreSQL, l'API et le web ne publient **aucun port** sur l'hôte : seul Caddy
  est exposé.
- Utilisez une clé SSH, désactivez l'authentification par mot de passe.
- Changez ou supprimez les comptes de démonstration.
- Configurez `SMTP_*` pour que les invitations par email partent réellement
  (sans SMTP, l'inscription publique fonctionne quand même).
- Les médias utilisent le stockage local sur le volume `mediadata` ; pour de gros
  volumes, passez `MEDIA_DRIVER=s3` et renseignez les variables `S3_*`.

## 12. Dépannage

| Symptôme | Piste |
| -------- | ----- |
| Caddy n'obtient pas de certificat | DNS pas propagé, port 80/443 fermé, `docker compose logs caddy` |
| `502` sur `/api/*` | `docker compose logs api` ; l'API attend PostgreSQL ou les migrations échouent |
| Écran blanc côté web | `docker compose logs web` ; vérifier `API_URL=http://api:4000/api/v1` |
| « API injoignable » dans le navigateur | le conteneur web ne joint pas l'API (réseau `lms`) |
| Build tué (OOM) | ajouter du swap : `fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile` |
| Disque plein | `docker system prune -af` (attention : supprime les images) puis vérifier `backups/` |
