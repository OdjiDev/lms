# Intégration et déploiement continus

Chaque push sur `main` déclenche le workflow `.github/workflows/deploy.yml` :

1. **Vérifications** — installation des dépendances, `prisma generate`, typecheck API et
   web, build Next.js. Un échec ici n'atteint jamais le serveur.
2. **Déploiement** — connexion SSH avec une clé dédiée, puis exécution de
   `infra/deploy.sh` sur le VPS : `git fetch` + `reset --hard origin/main`,
   `docker compose up -d --build`, attente de l'API.

Le workflow peut aussi être lancé à la main depuis l'onglet **Actions** de GitHub
(`workflow_dispatch`). Deux déploiements ne peuvent pas se chevaucher.

## Secrets et variables GitHub

À renseigner dans **Settings → Secrets and variables → Actions**. Aucun identifiant
n'est stocké dans le dépôt.

| Type | Nom | Valeur |
| ---- | --- | ------ |
| Secret | `VPS_SSH_KEY` | clé privée OpenSSH (`-----BEGIN OPENSSH PRIVATE KEY-----`) de la clé de déploiement |
| Secret | `VPS_KNOWN_HOSTS` | empreinte du serveur : `213.136.86.156 ssh-ed25519 AAAA…` |
| Variable | `VPS_HOST` | IP ou nom d'hôte du VPS (ex. `213.136.86.156`) |
| Variable | `VPS_USER` | utilisateur SSH propriétaire du déploiement (ex. `deploy_all`) |
| Variable | `VPS_PORT` | port SSH (facultatif, `22` par défaut) |
| Variable | `DEPLOY_PATH` | dossier du dépôt sur le serveur (facultatif, `/srv/lms` par défaut) |

`VPS_KNOWN_HOSTS` se trouve dans le fichier `~/.ssh/known_hosts` du serveur ou se
calcule avec `ssh-keyscan <hôte>` depuis une machine de confiance :

```bash
ssh-keyscan -t ed25519 213.136.86.156
```

## Installer la clé de déploiement (une fois)

Sur le poste qui administre le serveur :

```bash
ssh-keygen -t ed25519 -N "" -C "github-actions@lms" -f lms_deploy_key
# 1. Ajouter la clé publique sur le VPS (dans ~/.ssh/authorized_keys de VPS_USER)
#    ou via la console du fournisseur.
cat lms_deploy_key.pub
# 2. Copier la clé privée dans le secret GitHub VPS_SSH_KEY
```

Sur le VPS, l'utilisateur de déploiement doit pouvoir lancer Docker (membre du groupe
`docker`) et être propriétaire de `DEPLOY_PATH` (par défaut `/srv/lms`).

## `infra/deploy.sh`

Le script fait toujours la même chose, que ce soit depuis GitHub Actions ou à la main :

```bash
cd /srv/lms && ./infra/deploy.sh
```

Il ne modifie jamais `.env.production` ni les volumes (base PostgreSQL, médias,
certificats Caddy). En cas d'échec de healthcheck, il affiche l'état des conteneurs
et les 100 dernières lignes des logs de l'API.

## Rotation des accès

- **Clé SSH compromise** : générer une nouvelle paire, remplacer la clé publique dans
  `~deploy_all/.ssh/authorized_keys`, mettre à jour `VPS_SSH_KEY`, puis supprimer
  l'ancienne clé du serveur.
- **Mot de passe de l'utilisateur** : il n'est jamais utilisé par le CI. Servant
  uniquement à l'administration manuelle, il peut être changé ou l'authentification
  par mot de passe désactivée (`PasswordAuthentication no` dans
  `/etc/ssh/sshd_config.d/`) une fois la clé en place.
- **Identifiants applicatifs** (mots de passe PostgreSQL, secrets JWT, SMTP) : ils
  vivent uniquement dans `/srv/lms/.env.production` sur le serveur (chmod 600).
