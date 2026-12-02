/**
 * Remplace le mot de passe des comptes de démonstration créés par le seed et
 * révoque leurs sessions actives. À lancer juste après le seed sur un serveur
 * accessible depuis Internet.
 *
 *   pnpm --filter @lms/api exec ts-node prisma/secure-demo.ts 'NouveauMotDePasse123'
 *   pnpm --filter @lms/api exec ts-node prisma/secure-demo.ts 'NouveauMotDePasse123' autre@exemple.com
 *
 * En production (conteneur API) :
 *   docker compose --env-file .env.production -f docker-compose.prod.yml \
 *     exec -T api node_modules/.bin/ts-node prisma/secure-demo.ts '...'
 */
import { hash } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const DEMO_EMAILS = [
  'owner@yellow.academy',
  'formateur@yellow.academy',
  'apprenant@yellow.academy',
];

function usage(): never {
  console.error(
    "Usage : ts-node prisma/secure-demo.ts 'MotDePasse123' [email ...]\n" +
      'Le mot de passe doit contenir au moins 8 caractères, une lettre et un chiffre.\n' +
      `Sans email, les comptes modifiés sont : ${DEMO_EMAILS.join(', ')}`,
  );
  process.exit(1);
}

async function main() {
  const password = process.argv[2];
  if (!password || password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    usage();
  }

  const emails = process.argv.slice(3).length ? process.argv.slice(3) : DEMO_EMAILS;
  const passwordHash = await hash(password, ARGON);

  let updated = 0;
  let revoked = 0;

  for (const email of emails) {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) {
      console.warn(`  ignoré : ${email} (compte absent)`);
      continue;
    }

    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    const sessions = await prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    updated += 1;
    revoked += sessions.count;
    console.log(`  mis à jour : ${email}`);
  }

  console.log(
    `\n${updated} compte(s) mis à jour, ${revoked} session(s) révoquée(s).` +
      '\nNotez le nouveau mot de passe hors du serveur : il n’est pas conservé ici.',
  );

  if (updated === 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
