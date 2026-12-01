/**
 * Seed de démonstration — idempotent.
 *
 *   pnpm --filter @lms/api db:seed
 *
 * Comptes créés (mot de passe commun : Yellow1234)
 *   owner@yellow.academy      OWNER
 *   formateur@yellow.academy  INSTRUCTOR
 *   apprenant@yellow.academy  LEARNER
 */
import { CourseStatus, EnrollmentStatus, LessonType, PrismaClient, Role } from '@prisma/client';
import { hash } from '@node-rs/argon2';

const prisma = new PrismaClient();
const PASSWORD = 'Yellow1234';
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

async function upsertUser(email: string, firstName: string, lastName: string) {
  const passwordHash = await hash(PASSWORD, ARGON);
  return prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, firstName, lastName, passwordHash, locale: 'fr' },
  });
}

interface SeedQuizQuestion {
  prompt: string;
  options: Array<{ id: string; text: string }>;
  correctOptionId: string;
  explanation: string;
}

/**
 * Garantit qu'un module se termine par un quiz.
 * Idempotent : réutilise le quiz existant et ne recrée pas les questions.
 */
async function ensureModuleQuiz(
  moduleId: string,
  title: string,
  questions: SeedQuizQuestion[],
  durationSec = 300,
) {
  const lessons = await prisma.lesson.findMany({
    where: { moduleId },
    orderBy: { position: 'desc' },
  });
  const lastPosition = lessons[0]?.position ?? -1;
  const existing = lessons.find((lesson) => lesson.type === LessonType.QUIZ);

  const quizLesson =
    existing ??
    (await prisma.lesson.create({
      data: {
        moduleId,
        title,
        type: LessonType.QUIZ,
        durationSec,
        position: lastPosition + 1,
      },
    }));

  if (existing && existing.position !== lastPosition) {
    await prisma.lesson.update({
      where: { id: existing.id },
      data: { position: lastPosition + 1 },
    });
  }

  const quiz = await prisma.quiz.findUnique({ where: { lessonId: quizLesson.id } });
  if (!quiz) {
    await prisma.quiz.create({
      data: {
        lessonId: quizLesson.id,
        passingScore: 70,
        questions: {
          create: questions.map((question, index) => ({ ...question, position: index })),
        },
      },
    });
  }

  return quizLesson;
}

async function main(): Promise<void> {
  const passwordHash = await hash(PASSWORD, ARGON);

  const organization = await prisma.organization.upsert({
    where: { slug: 'yellow-academy' },
    update: {},
    create: {
      name: 'Yellow Academy',
      slug: 'yellow-academy',
      locale: 'fr',
    },
  });

  const [owner, instructor, learner] = await Promise.all([
    upsertUser('owner@yellow.academy', 'Awa', 'Diallo'),
    upsertUser('formateur@yellow.academy', 'Marc', 'Lefèvre'),
    upsertUser('apprenant@yellow.academy', 'Sofia', 'Benali'),
  ]);

  const memberships: Array<[string, Role]> = [
    [owner.id, Role.OWNER],
    [instructor.id, Role.INSTRUCTOR],
    [learner.id, Role.LEARNER],
  ];

  for (const [userId, role] of memberships) {
    await prisma.membership.upsert({
      where: { organizationId_userId: { organizationId: organization.id, userId } },
      update: { role },
      create: { organizationId: organization.id, userId, role },
    });
  }

  // ── Cours de démonstration ──────────────────────────────────────────
  const existing = await prisma.course.findUnique({
    where: { organizationId_slug: { organizationId: organization.id, slug: 'reussir-son-onboarding' } },
    include: { modules: { include: { lessons: true } } },
  });

  const course =
    existing ??
    (await prisma.course.create({
      data: {
        organizationId: organization.id,
        authorId: instructor.id,
        title: 'Réussir son onboarding',
        slug: 'reussir-son-onboarding',
        summary: 'Les 30 premiers jours qui font la différence : posture, outils, rituels.',
        description:
          'Un parcours court et actionnable pour les nouvelles recrues : comprendre l’organisation, ' +
          'trouver ses alliés, livrer une première victoire et installer ses rituels de travail.',
        status: CourseStatus.PUBLISHED,
        publishedAt: new Date(),
        level: 'BEGINNER',
        durationMin: 95,
        modules: {
          create: [
            {
              title: 'Module 1 — Comprendre l’écosystème',
              position: 0,
              lessons: {
                create: [
                  {
                    title: 'Bienvenue et objectifs du parcours',
                    type: LessonType.VIDEO,
                    durationSec: 420,
                    position: 0,
                    isPreview: true,
                    videoUrl: 'https://example.com/video/bienvenue.mp4',
                  },
                  {
                    title: 'Cartographier les parties prenantes',
                    type: LessonType.TEXT,
                    durationSec: 600,
                    position: 1,
                    content: {
                      blocks: [
                        { type: 'paragraph', text: 'Listez les 10 personnes qui influencent votre travail.' },
                        { type: 'callout', tone: 'info', text: 'Une carte à jour vaut mieux qu’un organigramme.' },
                      ],
                    },
                  },
                ],
              },
            },
            {
              title: 'Module 2 — Livrer sa première victoire',
              position: 1,
              lessons: {
                create: [
                  {
                    title: 'Choisir une victoire rapide',
                    type: LessonType.VIDEO,
                    durationSec: 780,
                    position: 0,
                    videoUrl: 'https://example.com/video/quick-win.mp4',
                  },
                  {
                    title: 'Checklist des 30 premiers jours',
                    type: LessonType.FILE,
                    durationSec: 300,
                    position: 1,
                    content: { fileUrl: 'https://example.com/files/checklist-30-jours.pdf' },
                  },
                ],
              },
            },
          ],
        },
      },
      include: { modules: { include: { lessons: true } } },
    }));

  const orderedModules = [...course.modules].sort((a, b) => a.position - b.position);
  const lessons = orderedModules.flatMap((module) =>
    [...module.lessons].sort((a, b) => a.position - b.position),
  );

  // ── Quiz de fin de module 1 (idempotent) ─────────────────────────────
  if (orderedModules[0]) {
    await ensureModuleQuiz(orderedModules[0].id, 'Quiz — Comprendre l’écosystème', [
      {
        prompt: 'Que faut-il cartographier en priorité à votre arrivée ?',
        options: [
          { id: 'o0', text: 'Les parties prenantes et leurs attentes' },
          { id: 'o1', text: 'Toutes les tâches de l’entreprise' },
          { id: 'o2', text: 'Les mots de passe des outils' },
        ],
        correctOptionId: 'o0',
        explanation:
          'Comprendre qui influence votre travail et ce qu’ils attendent de vous accélère votre intégration.',
      },
      {
        prompt: 'À quoi sert une carte des influences ?',
        options: [
          { id: 'o0', text: 'À reproduire l’organigramme officiel' },
          {
            id: 'o1',
            text: 'À comprendre qui décide et qui influence réellement les décisions',
          },
          { id: 'o2', text: 'À lister toutes les réunions de l’année' },
        ],
        correctOptionId: 'o1',
        explanation:
          'L’organigramme montre la structure ; la carte des influences montre comment les décisions se prennent.',
      },
      {
        prompt: 'Quel réflexe adopter pendant les premiers jours ?',
        options: [
          { id: 'o0', text: 'Proposer immédiatement une réorganisation' },
          {
            id: 'o1',
            text: 'Observer, poser des questions et documenter ce que vous apprenez',
          },
          { id: 'o2', text: 'Attendre que les consignes arrivent' },
        ],
        correctOptionId: 'o1',
        explanation:
          'Comprendre avant d’agir permet de poser les bonnes questions et de gagner la confiance.',
      },
    ]);
  }

  // ── Quiz de démonstration (idempotent) ───────────────────────────────
  const QUIZ_TITLE = 'Quiz — Les fondamentaux de l’onboarding';
  const quizLesson =
    lessons.find((lesson) => lesson.title === QUIZ_TITLE) ??
    (await prisma.lesson.create({
      data: {
        moduleId: course.modules[1]?.id ?? course.modules[0]!.id,
        title: QUIZ_TITLE,
        type: LessonType.QUIZ,
        durationSec: 300,
        position: 2,
      },
    }));

  const existingQuiz = await prisma.quiz.findUnique({ where: { lessonId: quizLesson.id } });

  if (!existingQuiz) {
    await prisma.quiz.create({
      data: {
        lessonId: quizLesson.id,
        passingScore: 70,
        questions: {
          create: [
            {
              prompt: 'Quel est l’objectif principal des 30 premiers jours ?',
              options: [
                { id: 'o0', text: 'Tout comprendre immédiatement' },
                { id: 'o1', text: 'Livrer une première victoire et créer des relations' },
                { id: 'o2', text: 'Attendre les consignes' },
              ],
              correctOptionId: 'o1',
              explanation:
                'L’objectif est de créer de la confiance : une victoire rapide et un réseau de relations utiles.',
              position: 0,
            },
            {
              prompt: 'Combien de personnes faut-il cartographier en priorité ?',
              options: [
                { id: 'o0', text: 'Une seule, son manager' },
                { id: 'o1', text: 'Une dizaine de personnes influentes' },
                { id: 'o2', text: 'Toute l’entreprise' },
              ],
              correctOptionId: 'o1',
              explanation:
                'Une dizaine de relations clés suffisent pour comprendre l’organisation sans se disperser.',
              position: 1,
            },
            {
              prompt: 'Qu’est-ce qu’une « victoire rapide » ?',
              options: [
                { id: 'o0', text: 'Un projet long et complexe' },
                { id: 'o1', text: 'Un résultat utile et visible en quelques jours' },
                { id: 'o2', text: 'Une réunion supplémentaire' },
              ],
              correctOptionId: 'o1',
              explanation: 'Elle doit être utile, visible et réalisable rapidement.',
              position: 2,
            },
          ],
        },
      },
    });
  }

  // Inscription de l'apprenant + une leçon terminée.
  const enrollment = await prisma.enrollment.upsert({
    where: { courseId_userId: { courseId: course.id, userId: learner.id } },
    update: {},
    create: {
      organizationId: organization.id,
      courseId: course.id,
      userId: learner.id,
    },
  });

  const firstLesson = lessons[0];
  if (firstLesson) {
    await prisma.lessonProgress.upsert({
      where: { enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId: firstLesson.id } },
      update: {},
      create: {
        enrollmentId: enrollment.id,
        lessonId: firstLesson.id,
        completedAt: new Date(),
        watchedSec: firstLesson.durationSec,
      },
    });
  }

  const [total, completed] = await Promise.all([
    prisma.lesson.count({ where: { module: { courseId: course.id } } }),
    prisma.lessonProgress.count({
      where: { enrollmentId: enrollment.id, completedAt: { not: null } },
    }),
  ]);

  const onboardingProgress = total === 0 ? 0 : Math.round((completed / total) * 100);
  const onboardingDone = onboardingProgress >= 100;

  await prisma.enrollment.update({
    where: { id: enrollment.id },
    data: {
      progressPct: onboardingProgress,
      status: onboardingDone ? EnrollmentStatus.COMPLETED : EnrollmentStatus.ACTIVE,
      completedAt: onboardingDone ? new Date() : null,
      lastAccessAt: new Date(),
    },
  });

  // ── Cours : conception et administration de bases de données ────────
  const DB_SLUG = 'conception-administration-bases-de-donnees';
  const dbCourseInclude = { modules: { include: { lessons: true } } } as const;

  const existingDbCourse = await prisma.course.findUnique({
    where: { organizationId_slug: { organizationId: organization.id, slug: DB_SLUG } },
    include: dbCourseInclude,
  });

  const dbCourse =
    existingDbCourse ??
    (await prisma.course.create({
      data: {
        organizationId: organization.id,
        authorId: instructor.id,
        title: 'Conception et administration de bases de données',
        slug: DB_SLUG,
        summary:
          'Modéliser juste, écrire du SQL solide et exploiter PostgreSQL sans mauvaise surprise.',
        description:
          'Un parcours complet pour les développeurs et les administrateurs : du modèle conceptuel ' +
          'à la normalisation, du SQL quotidien à la performance, puis l’exploitation d’un serveur ' +
          'PostgreSQL (rôles, transactions, maintenance, sauvegardes et reprise).',
        status: CourseStatus.PUBLISHED,
        publishedAt: new Date(),
        level: 'INTERMEDIATE',
        durationMin: 120,
        modules: {
          create: [
            {
              title: 'Module 1 — Concevoir avant de coder',
              position: 0,
              lessons: {
                create: [
                  {
                    title: 'Pourquoi le modèle de données décide de tout',
                    type: LessonType.TEXT,
                    durationSec: 480,
                    position: 0,
                    isPreview: true,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Un schéma de données se paie pendant toute la vie du produit : chaque ' +
                            'contrainte oubliée devient une incohérence, chaque table mal nommée devient ' +
                            'une dette de compréhension. Concevoir, c’est décider tôt ce que la base ' +
                            'garantit — et ce qu’elle laisse au code.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Trois questions structurent tout modèle : quelles sont les entités du ' +
                            'domaine, quelles relations les unissent, et quelles règles doivent être ' +
                            'vraies en permanence (unicité, appartenance, ordre, montants positifs…).',
                        },
                        {
                          type: 'callout',
                          text:
                            'Règle pratique : si une règle peut être garantie par une contrainte, ' +
                            'ne la confiez pas uniquement à l’application. Le code change, la base reste.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Entités, relations et cardinalités : le modèle conceptuel',
                    type: LessonType.TEXT,
                    durationSec: 600,
                    position: 1,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Le modèle conceptuel décrit le métier sans parler de tables. On y trouve ' +
                            'des entités (Client, Commande, Produit), des attributs et des relations ' +
                            'avec leur cardinalité : un client passe zéro ou plusieurs commandes ; ' +
                            'une commande appartient à un seul client.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'La cardinalité n’est pas un détail : elle détermine où placer la clé ' +
                            'étrangère. Relation 1-N : la clé étrangère va du côté « N ». Relation N-N : ' +
                            'une table d’association apparaît, souvent porteuse d’attributs propres ' +
                            '(quantité, date d’affectation, rôle).',
                        },
                        {
                          type: 'callout',
                          text:
                            'Atelier : modélisez une plateforme de formation (apprenants, cours, ' +
                            'inscriptions, leçons, progression). Cherchez d’abord les relations N-N, ' +
                            'elles révèlent les tables manquantes.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Choisir ses clés : naturelles, substituts, UUID',
                    type: LessonType.TEXT,
                    durationSec: 540,
                    position: 2,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Une clé primaire identifie une ligne de façon stable et minimale. La clé ' +
                            'naturelle (email, ISBN, code pays) a du sens métier mais peut changer ou ' +
                            'être longue. La clé de substitution (entier auto-incrémenté, UUID) est ' +
                            'stable, compacte et indépendante du métier.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'En pratique : clé primaire technique, et contrainte d’unicité sur la clé ' +
                            'métier quand elle doit rester unique. Les UUID facilitent les imports et ' +
                            'les systèmes distribués, au prix d’index plus volumineux ; les entiers ' +
                            'restent imbattables pour les jointures massives.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Ne réutilisez jamais une clé supprimée, et ne faites jamais dépendre ' +
                            'une jointure d’une donnée modifiable (email, nom).',
                        },
                      ],
                    },
                  },
                ],
              },
            },
            {
              title: 'Module 2 — Le relationnel et la normalisation',
              position: 1,
              lessons: {
                create: [
                  {
                    title: 'Tables, contraintes et intégrité référentielle',
                    type: LessonType.TEXT,
                    durationSec: 600,
                    position: 0,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Une table relationnelle est un ensemble : pas d’ordre garanti, pas de ' +
                            'doublon. La clé primaire l’impose. Les contraintes NOT NULL, UNIQUE, CHECK ' +
                            'et FOREIGN KEY décrivent les invariants du domaine et protègent des écrans ' +
                            'comme des scripts.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Une clé étrangère relie deux tables et fixe le comportement en cas de ' +
                            'suppression : RESTRICT (refus), CASCADE (suppression en chaîne), SET NULL ' +
                            '(détachement). Choisissez consciemment : un CASCADE mal placé efface ' +
                            'l’historique.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Les contraintes se vérifient à chaque écriture. Ce coût est dérisoire ' +
                            'comparé au prix d’une base incohérente.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Normaliser jusqu’à la 3FN — sans dogme',
                    type: LessonType.TEXT,
                    durationSec: 660,
                    position: 1,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            '1FN : des valeurs atomiques, pas de listes dans une colonne. 2FN : chaque ' +
                            'attribut dépend de toute la clé, pas d’une partie. 3FN : aucun attribut ne ' +
                            'dépend d’un autre attribut non clé. Ces règles suppriment les redondances ' +
                            'et les anomalies de mise à jour.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Exemple : stocker le nom du client dans chaque commande duplique ' +
                            'l’information. Si le client se marie, il faut mettre à jour des milliers ' +
                            'de lignes — et un oubli crée deux vérités. Une table clients + une clé ' +
                            'étrangère règlent le problème.',
                        },
                        {
                          type: 'callout',
                          text:
                            'La normalisation est le point de départ, pas la ligne d’arrivée : ' +
                            'dénormalisez seulement après avoir mesuré un besoin de lecture.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Dénormaliser avec discernement',
                    type: LessonType.TEXT,
                    durationSec: 480,
                    position: 2,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Certaines lectures agrègent des millions de lignes : compter les ' +
                            'inscriptions d’un cours à chaque affichage devient intenable. On stocke ' +
                            'alors un compteur, un total, un instantané — en assumant le risque de ' +
                            'désynchronisation.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Trois conditions avant de dénormaliser : la mesure montre un vrai ' +
                            'problème, le gain est significatif, et un mécanisme garantit la cohérence ' +
                            '(transaction, trigger, job de réconciliation). Sinon, on ajoute de la ' +
                            'dette pour rien.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Un cache ou une colonne calculée doit toujours pouvoir être reconstruit ' +
                            'depuis la source de vérité.',
                        },
                      ],
                    },
                  },
                ],
              },
            },
            {
              title: 'Module 3 — SQL : définir et interroger',
              position: 2,
              lessons: {
                create: [
                  {
                    title: 'DDL : créer et faire évoluer un schéma',
                    type: LessonType.TEXT,
                    durationSec: 600,
                    position: 0,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Le DDL (CREATE, ALTER, DROP) décrit la structure. Une migration doit être ' +
                            'relue comme du code : irréversible ? bloquante sur une grosse table ? ' +
                            'compatible avec l’ancienne version de l’application pendant le déploiement ?',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Ajouter une colonne NOT NULL sans défaut échoue sur une table peuplée. ' +
                            'Renommer une colonne casse les requêtes en cours. La bonne séquence : ' +
                            'ajouter, remplir, basculer le code, puis supprimer l’ancienne colonne.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Toute migration doit être testée sur une copie représentative, avec le ' +
                            'volume réel si possible.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Jointures et agrégats sans piège',
                    type: LessonType.TEXT,
                    durationSec: 720,
                    position: 1,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'INNER JOIN ne garde que les correspondances ; LEFT JOIN conserve la table ' +
                            'de gauche. Filtrer une colonne de la table de droite dans le WHERE annule ' +
                            'le LEFT JOIN : la condition doit aller dans le ON.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Les agrégats (COUNT, SUM, AVG) se combinent avec GROUP BY et HAVING. ' +
                            'Attention aux doublons créés par une jointure 1-N : un COUNT sur la table ' +
                            'jointe compte les lignes dupliquées, pas les entités distinctes.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Avant d’optimiser une requête, vérifiez qu’elle renvoie le bon résultat : ' +
                            'un COUNT faux est plus dangereux qu’un COUNT lent.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Window functions : classer sans perdre de lignes',
                    type: LessonType.TEXT,
                    durationSec: 540,
                    position: 2,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'ROW_NUMBER, RANK et DENSE_RANK numérotent des lignes selon un ordre, ' +
                            'sans réduire le résultat comme le ferait GROUP BY. LAG et LEAD comparent ' +
                            'une ligne à la précédente ou à la suivante : idéal pour les séries ' +
                            'temporelles.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Cas classique : le dernier événement par utilisateur. On numérote par ' +
                            'utilisateur et par date décroissante, puis on garde la ligne numéro 1. ' +
                            'Plus lisible et souvent plus rapide qu’une sous-requête corrélée.',
                        },
                      ],
                    },
                  },
                ],
              },
            },
            {
              title: 'Module 4 — Administrer PostgreSQL',
              position: 3,
              lessons: {
                create: [
                  {
                    title: 'Rôles, privilèges et moindre privilège',
                    type: LessonType.TEXT,
                    durationSec: 600,
                    position: 0,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Un rôle PostgreSQL est à la fois un compte et un groupe. On crée des ' +
                            'rôles métier (lecture, écriture applicative, administration) et on accorde ' +
                            'des privilèges sur des schémas et des tables, jamais sur tout par défaut.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'L’application ne doit pas se connecter en superutilisateur. Elle a besoin ' +
                            'de SELECT, INSERT, UPDATE, DELETE sur son schéma — pas de DROP, pas de ' +
                            'création de rôles. Les migrations utilisent un rôle distinct.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Activez des rôles en lecture seule pour l’analytique et les outils de BI : ' +
                            'ils ne peuvent pas casser la production.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Transactions, isolation et verrous',
                    type: LessonType.TEXT,
                    durationSec: 720,
                    position: 1,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Une transaction regroupe des opérations : tout réussit ou tout est annulé. ' +
                            'PostgreSQL isole par défaut en READ COMMITTED ; REPEATABLE READ et ' +
                            'SERIALIZABLE renforcent la cohérence au prix de conflits possibles.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Les verrous protègent les écritures concurrentes. Une transaction longue ' +
                            'bloque les autres : gardez-les courtes, ne faites jamais d’appel réseau ' +
                            'entre BEGIN et COMMIT, et surveillez pg_stat_activity.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Un deadlock n’est pas un bug fatal : l’application doit savoir réessayer ' +
                            'la transaction concernée.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'VACUUM, ANALYZE et autovacuum',
                    type: LessonType.TEXT,
                    durationSec: 540,
                    position: 2,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'PostgreSQL ne réécrit pas les lignes sur place : un UPDATE crée une ' +
                            'nouvelle version et marque l’ancienne comme morte. VACUUM récupère cet ' +
                            'espace et évite le gonflement des tables et index.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'ANALYZE collecte les statistiques utilisées par le planificateur. Sans ' +
                            'statistiques à jour, les plans d’exécution déraillent. Autovacuum fait les ' +
                            'deux automatiquement : surveillez-le, ne le désactivez pas.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Surveillez pg_stat_user_tables : n_dead_tup élevé et last_autovacuum ' +
                            'ancien annoncent souvent des ralentissements.',
                        },
                      ],
                    },
                  },
                ],
              },
            },
            {
              title: 'Module 5 — Performance et continuité',
              position: 4,
              lessons: {
                create: [
                  {
                    title: 'Index : ce qu’ils accélèrent et ce qu’ils coûtent',
                    type: LessonType.TEXT,
                    durationSec: 660,
                    position: 0,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Un index B-tree accélère les recherches par égalité et par intervalle, ' +
                            'les tris et certaines jointures. Il ralentit les écritures et occupe de ' +
                            'l’espace : chaque index doit répondre à une requête réelle.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Les index composites suivent l’ordre des colonnes : (cours_id, date) sert ' +
                            'les requêtes filtrant sur cours_id, puis sur les deux. Les index partiels ' +
                            '(WHERE statut = \'ACTIF\') sont parfaits pour les sous-ensembles chauds.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Un index inutilisé est une taxe permanente sur les écritures. ' +
                            'Recherchez-les avec pg_stat_user_indexes (idx_scan = 0).',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Lire un plan d’exécution (EXPLAIN ANALYZE)',
                    type: LessonType.TEXT,
                    durationSec: 600,
                    position: 1,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'EXPLAIN montre le plan choisi ; EXPLAIN ANALYZE l’exécute et compare ' +
                            'coût estimé et temps réel. Lisez de l’intérieur vers l’extérieur : ' +
                            'Seq Scan sur une grosse table, Nested Loop coûteux ou tri sur disque ' +
                            'signalent souvent un index manquant.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Un écart fort entre lignes estimées et lignes réelles trahit des ' +
                            'statistiques périmées ou une corrélation mal prise en compte. Commencez ' +
                            'par ANALYZE, puis envisagez un index ou une réécriture.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Mesurez toujours avant et après : une optimisation non mesurée est une ' +
                            'opinion.',
                        },
                      ],
                    },
                  },
                  {
                    title: 'Sauvegardes, PITR et plan de reprise',
                    type: LessonType.TEXT,
                    durationSec: 720,
                    position: 2,
                    content: {
                      blocks: [
                        {
                          type: 'paragraph',
                          text:
                            'Un dump logique (pg_dump) restaure un état à un instant, pratique pour ' +
                            'les petites bases et les migrations. Une sauvegarde physique (pg_basebackup) ' +
                            'combinée à l’archivage des WAL permet le PITR : revenir à la seconde près ' +
                            'avant un incident.',
                        },
                        {
                          type: 'paragraph',
                          text:
                            'Une sauvegarde n’existe que si elle a été restaurée. Testez ' +
                            'régulièrement, documentez le RPO et le RTO, et conservez une copie hors ' +
                            'du serveur de production.',
                        },
                        {
                          type: 'callout',
                          text:
                            'Checklist : sauvegarde automatique, chiffrement, rétention, restauration ' +
                            'testée, responsable identifié.',
                        },
                      ],
                    },
                  },
                ],
              },
            },
            {
              title: 'Module 6 — Évaluation',
              position: 5,
              lessons: {
                create: [
                  {
                    title: 'Quiz — Concevoir et administrer une base de données',
                    type: LessonType.QUIZ,
                    durationSec: 480,
                    position: 0,
                  },
                ],
              },
            },
          ],
        },
      },
      include: dbCourseInclude,
    }));

  const dbLessons = dbCourse.modules.flatMap((module) => module.lessons);
  const dbModules = [...dbCourse.modules].sort((a, b) => a.position - b.position);

  // ── Un quiz de fin de module pour les modules 1 à 5 ─────────────────
  const DB_MODULE_QUIZZES: Array<{ title: string; questions: SeedQuizQuestion[] }> = [
    {
      title: 'Quiz — Module 1 : Concevoir avant de coder',
      questions: [
        {
          prompt: 'Quelles sont les trois questions qui structurent un modèle de données ?',
          options: [
            { id: 'o0', text: 'Entités, relations et règles de gestion' },
            { id: 'o1', text: 'Couleurs, polices et mise en page' },
            { id: 'o2', text: 'Langage, framework et hébergeur' },
          ],
          correctOptionId: 'o0',
          explanation:
            'Un modèle décrit les entités du domaine, leurs relations et les invariants à garantir.',
        },
        {
          prompt: 'Dans une relation 1-N, de quel côté placer la clé étrangère ?',
          options: [
            { id: 'o0', text: 'Du côté « 1 »' },
            { id: 'o1', text: 'Du côté « N »' },
            { id: 'o2', text: 'Dans une table d’association systématique' },
          ],
          correctOptionId: 'o1',
          explanation:
            'La table du côté « N » porte la clé étrangère vers la table du côté « 1 ».',
        },
        {
          prompt: 'Pourquoi préférer une clé de substitution à une clé métier ?',
          options: [
            { id: 'o0', text: 'Elle est plus lisible pour les utilisateurs' },
            { id: 'o1', text: 'Elle reste stable même si la donnée métier change' },
            { id: 'o2', text: 'Elle supprime le besoin d’index' },
          ],
          correctOptionId: 'o1',
          explanation:
            'Un email ou un code peut changer ; une clé technique stable évite de propager ces changements.',
        },
      ],
    },
    {
      title: 'Quiz — Module 2 : Le relationnel et la normalisation',
      questions: [
        {
          prompt: 'Que garantit une clé étrangère ?',
          options: [
            {
              id: 'o0',
              text: 'Qu’une ligne référence une ligne existante dans une autre table',
            },
            { id: 'o1', text: 'Que toutes les colonnes sont indexées' },
            { id: 'o2', text: 'Que les données sont chiffrées' },
          ],
          correctOptionId: 'o0',
          explanation: 'La clé étrangère assure l’intégrité référentielle entre deux tables.',
        },
        {
          prompt: 'Que supprime la troisième forme normale (3FN) ?',
          options: [
            { id: 'o0', text: 'Les valeurs atomiques' },
            { id: 'o1', text: 'Les dépendances transitives entre attributs non clés' },
            { id: 'o2', text: 'Les clés primaires composites' },
          ],
          correctOptionId: 'o1',
          explanation:
            'En 3FN, chaque attribut non clé dépend uniquement de la clé, pas d’un autre attribut.',
        },
        {
          prompt: 'Quand la dénormalisation est-elle acceptable ?',
          options: [
            { id: 'o0', text: 'Dès le premier jour, pour simplifier le schéma' },
            {
              id: 'o1',
              text: 'Après une mesure de performance, avec un mécanisme garantissant la cohérence',
            },
            { id: 'o2', text: 'Quand on ne veut pas écrire de jointures' },
          ],
          correctOptionId: 'o1',
          explanation:
            'On dénormalise pour un besoin mesuré, jamais par confort, et la cohérence doit être garantie.',
        },
      ],
    },
    {
      title: 'Quiz — Module 3 : SQL, définir et interroger',
      questions: [
        {
          prompt: 'Que fait un LEFT JOIN ?',
          options: [
            { id: 'o0', text: 'Il ne garde que les lignes présentes des deux côtés' },
            { id: 'o1', text: 'Il conserve toutes les lignes de la table de gauche' },
            { id: 'o2', text: 'Il trie automatiquement le résultat' },
          ],
          correctOptionId: 'o1',
          explanation:
            'LEFT JOIN conserve la table de gauche, même sans correspondance à droite.',
        },
        {
          prompt: 'Où filtrer une colonne de la table de droite dans un LEFT JOIN ?',
          options: [
            { id: 'o0', text: 'Dans le WHERE' },
            { id: 'o1', text: 'Dans le ON' },
            { id: 'o2', text: 'Dans le ORDER BY' },
          ],
          correctOptionId: 'o1',
          explanation:
            'Un filtre dans le WHERE sur la table de droite annule le LEFT JOIN : la condition doit aller dans le ON.',
        },
        {
          prompt: 'À quoi sert ROW_NUMBER() ?',
          options: [
            { id: 'o0', text: 'À numéroter des lignes sans les regrouper' },
            { id: 'o1', text: 'À supprimer les doublons' },
            { id: 'o2', text: 'À créer une clé primaire' },
          ],
          correctOptionId: 'o0',
          explanation:
            'ROW_NUMBER attribue un numéro par ligne selon un ordre, sans réduire le résultat.',
        },
      ],
    },
    {
      title: 'Quiz — Module 4 : Administrer PostgreSQL',
      questions: [
        {
          prompt: 'Pourquoi l’application ne doit-elle pas se connecter en superutilisateur ?',
          options: [
            { id: 'o0', text: 'Pour appliquer le principe du moindre privilège' },
            { id: 'o1', text: 'Parce que PostgreSQL l’interdit' },
            { id: 'o2', text: 'Pour accélérer les requêtes' },
          ],
          correctOptionId: 'o0',
          explanation:
            'Un rôle applicatif limité ne peut pas casser la structure ni administrer le serveur.',
        },
        {
          prompt: 'Quel niveau d’isolation PostgreSQL applique-t-il par défaut ?',
          options: [
            { id: 'o0', text: 'READ COMMITTED' },
            { id: 'o1', text: 'REPEATABLE READ' },
            { id: 'o2', text: 'SERIALIZABLE' },
          ],
          correctOptionId: 'o0',
          explanation:
            'Par défaut, PostgreSQL est en READ COMMITTED ; chaque requête voit un instantané cohérent.',
        },
        {
          prompt: 'Que fait VACUUM sur une table PostgreSQL ?',
          options: [
            { id: 'o0', text: 'Il supprime les colonnes inutilisées' },
            {
              id: 'o1',
              text: 'Il récupère l’espace des lignes mortes et limite le gonflement',
            },
            { id: 'o2', text: 'Il réindexe automatiquement toutes les clés primaires' },
          ],
          correctOptionId: 'o1',
          explanation:
            'PostgreSQL conserve les anciennes versions de lignes : VACUUM réutilise cet espace.',
        },
      ],
    },
    {
      title: 'Quiz — Module 5 : Performance et continuité',
      questions: [
        {
          prompt: 'Quel est le coût principal d’un index ?',
          options: [
            { id: 'o0', text: 'Il ralentit les lectures' },
            {
              id: 'o1',
              text: 'Il alourdit les écritures et occupe de l’espace disque',
            },
            { id: 'o2', text: 'Il empêche les transactions' },
          ],
          correctOptionId: 'o1',
          explanation:
            'Chaque INSERT, UPDATE ou DELETE doit maintenir l’index : c’est une taxe sur les écritures.',
        },
        {
          prompt: 'Que compare EXPLAIN ANALYZE ?',
          options: [
            { id: 'o0', text: 'Le coût estimé et le temps réel d’exécution' },
            { id: 'o1', text: 'Le disque et la mémoire du serveur' },
            { id: 'o2', text: 'Deux requêtes SQL différentes' },
          ],
          correctOptionId: 'o0',
          explanation:
            'EXPLAIN ANALYZE exécute la requête et compare les estimations aux mesures réelles.',
        },
        {
          prompt: 'Que permet le PITR (Point-In-Time Recovery) ?',
          options: [
            { id: 'o0', text: 'Revenir à un instant précis en rejouant les WAL' },
            { id: 'o1', text: 'Compresser automatiquement les tables' },
            { id: 'o2', text: 'Répliquer les données vers MySQL' },
          ],
          correctOptionId: 'o0',
          explanation:
            'Le PITR combine une sauvegarde physique et l’archivage des WAL pour viser un instant précis.',
        },
      ],
    },
  ];

  for (const [index, moduleQuiz] of DB_MODULE_QUIZZES.entries()) {
    const module = dbModules[index];
    if (module) {
      await ensureModuleQuiz(module.id, moduleQuiz.title, moduleQuiz.questions);
    }
  }

  const dbQuizTitle = 'Quiz — Concevoir et administrer une base de données';
  const dbQuizLesson =
    dbLessons.find((lesson) => lesson.title === dbQuizTitle) ??
    (await prisma.lesson.create({
      data: {
        moduleId: dbModules[dbModules.length - 1]?.id ?? dbModules[0]!.id,
        title: dbQuizTitle,
        type: LessonType.QUIZ,
        durationSec: 480,
        position: 0,
      },
    }));

  const existingDbQuiz = await prisma.quiz.findUnique({ where: { lessonId: dbQuizLesson.id } });
  if (!existingDbQuiz) {
    await prisma.quiz.create({
      data: {
        lessonId: dbQuizLesson.id,
        passingScore: 70,
        questions: {
          create: [
            {
              prompt: 'À quoi sert une clé étrangère ?',
              options: [
                { id: 'o0', text: 'À accélérer les recherches dans une table' },
                {
                  id: 'o1',
                  text: 'À garantir qu’une ligne référence une ligne existante dans une autre table',
                },
                { id: 'o2', text: 'À chiffrer les données sensibles' },
              ],
              correctOptionId: 'o1',
              explanation:
                'La clé étrangère assure l’intégrité référentielle : impossible de référencer une ligne absente.',
              position: 0,
            },
            {
              prompt: 'Que garantit la troisième forme normale (3FN) ?',
              options: [
                { id: 'o0', text: 'Aucune valeur répétée dans une colonne' },
                {
                  id: 'o1',
                  text: 'Aucun attribut non clé ne dépend d’un autre attribut non clé',
                },
                { id: 'o2', text: 'Toutes les tables ont une clé primaire UUID' },
              ],
              correctOptionId: 'o1',
              explanation:
                'La 3FN élimine les dépendances transitives : chaque attribut dépend de la clé, rien d’autre.',
              position: 1,
            },
            {
              prompt: 'Quel est le coût principal d’un index ?',
              options: [
                { id: 'o0', text: 'Il ralentit les lectures' },
                {
                  id: 'o1',
                  text: 'Il alourdit les écritures et occupe de l’espace disque',
                },
                { id: 'o2', text: 'Il empêche les transactions' },
              ],
              correctOptionId: 'o1',
              explanation:
                'Chaque INSERT, UPDATE ou DELETE doit maintenir l’index : c’est une taxe sur les écritures.',
              position: 2,
            },
            {
              prompt: 'Que fait VACUUM sur une table PostgreSQL ?',
              options: [
                { id: 'o0', text: 'Il supprime les colonnes inutilisées' },
                {
                  id: 'o1',
                  text: 'Il récupère l’espace des lignes mortes et limite le gonflement',
                },
                { id: 'o2', text: 'Il réindexe automatiquement toutes les clés primaires' },
              ],
              correctOptionId: 'o1',
              explanation:
                'PostgreSQL conserve les anciennes versions de lignes : VACUUM réutilise cet espace.',
              position: 3,
            },
            {
              prompt: 'Quel niveau d’isolation PostgreSQL applique-t-il par défaut ?',
              options: [
                { id: 'o0', text: 'READ COMMITTED' },
                { id: 'o1', text: 'REPEATABLE READ' },
                { id: 'o2', text: 'SERIALIZABLE' },
              ],
              correctOptionId: 'o0',
              explanation:
                'Par défaut, PostgreSQL est en READ COMMITTED ; chaque requête voit un instantané cohérent.',
              position: 4,
            },
            {
              prompt: 'Pourquoi préférer une clé de substitution à une clé métier ?',
              options: [
                { id: 'o0', text: 'Parce qu’elle est plus lisible pour les utilisateurs' },
                {
                  id: 'o1',
                  text: 'Parce qu’elle reste stable même si la donnée métier change',
                },
                { id: 'o2', text: 'Parce qu’elle supprime le besoin d’index' },
              ],
              correctOptionId: 'o1',
              explanation:
                'Un email ou un code peut changer ; une clé technique stable évite de propager ces changements.',
              position: 5,
            },
            {
              prompt: 'Quelle est la différence entre un dump logique et le PITR ?',
              options: [
                {
                  id: 'o0',
                  text: 'Le dump restaure un état logique ; le PITR rejoue les WAL pour viser un instant précis',
                },
                { id: 'o1', text: 'Le dump est plus rapide à restaurer dans tous les cas' },
                { id: 'o2', text: 'Le PITR ne fonctionne qu’avec MySQL' },
              ],
              correctOptionId: 'o0',
              explanation:
                'Le PITR combine une sauvegarde physique et l’archivage des WAL : il permet de revenir à la seconde près.',
              position: 6,
            },
            {
              prompt: 'Quand la dénormalisation est-elle acceptable ?',
              options: [
                { id: 'o0', text: 'Dès le premier jour, pour simplifier le schéma' },
                {
                  id: 'o1',
                  text: 'Après une mesure de performance, avec un mécanisme garantissant la cohérence',
                },
                { id: 'o2', text: 'Quand on ne veut pas écrire de jointures' },
              ],
              correctOptionId: 'o1',
              explanation:
                'On dénormalise pour un besoin mesuré, jamais par confort, et la cohérence doit être garantie.',
              position: 7,
            },
          ],
        },
      },
    });
  }

  const dbEnrollment = await prisma.enrollment.upsert({
    where: { courseId_userId: { courseId: dbCourse.id, userId: learner.id } },
    update: {},
    create: {
      organizationId: organization.id,
      courseId: dbCourse.id,
      userId: learner.id,
    },
  });

  const [dbTotalLessons, dbCompletedLessons] = await Promise.all([
    prisma.lesson.count({ where: { module: { courseId: dbCourse.id } } }),
    prisma.lessonProgress.count({
      where: { enrollmentId: dbEnrollment.id, completedAt: { not: null } },
    }),
  ]);

  await prisma.enrollment.update({
    where: { id: dbEnrollment.id },
    data: {
      progressPct:
        dbTotalLessons === 0 ? 0 : Math.round((dbCompletedLessons / dbTotalLessons) * 100),
    },
  });

  const dbLessonCount = await prisma.lesson.count({
    where: { module: { courseId: dbCourse.id } },
  });

  console.log(`📚 Cours de démonstration : ${dbCourse.title} (${dbLessonCount} leçons)`);

  console.log(`
✅ Seed terminé

   Organisation : ${organization.name} (slug: ${organization.slug})
   Mot de passe : ${PASSWORD}

   owner@yellow.academy      → OWNER
   formateur@yellow.academy  → INSTRUCTOR
   apprenant@yellow.academy  → LEARNER

   Hash de démo : ${passwordHash.slice(0, 12)}…
`);
}

main()
  .catch((error) => {
    console.error('Seed échoué', error);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
