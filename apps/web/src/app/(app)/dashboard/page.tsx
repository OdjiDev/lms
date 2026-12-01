import Link from 'next/link';
import { apiSafe } from '@/lib/api';
import { canManage, requireSession } from '@/lib/session';
import type {
  Certificate,
  CourseCard as CourseCardType,
  CourseDetail,
  Enrollment,
  MyProgress,
  OrgStats,
  Paginated,
  Role,
} from '@/lib/types';
import { CourseCard } from '@/components/course-card';
import {
  AwardIcon,
  BookIcon,
  CheckIcon,
  ChevronRightIcon,
  LayersIcon,
  PlusIcon,
  UsersIcon,
} from '@/components/icons';
import { EmptyState, ProgressBar, ProgressRing, StatCard, formatMinutes } from '@/components/ui';

const ROLE_LABELS: Record<Role, string> = {
  OWNER: 'Propriétaire',
  ADMIN: 'Administrateur',
  INSTRUCTOR: 'Formateur',
  LEARNER: 'Apprenant',
};

const LESSON_TYPE_LABELS: Record<string, string> = {
  VIDEO: 'Vidéo',
  TEXT: 'Lecture',
  QUIZ: 'Quiz',
  FILE: 'Ressource',
};

function relativeDate(iso: string | null): string {
  if (!iso) return 'jamais consulté';
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `il y a ${days} j`;
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(iso));
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(iso));
}

export default async function DashboardPage() {
  const { me, active } = await requireSession();
  const staff = canManage(active.role);

  const [stats, enrollments, courses, certificates] = await Promise.all([
    staff ? apiSafe<OrgStats>('/stats') : Promise.resolve(null),
    apiSafe<Enrollment[]>('/me/enrollments'),
    apiSafe<Paginated<CourseCardType>>('/courses?limit=6'),
    apiSafe<Certificate[]>('/me/certificates'),
  ]);

  const myEnrollments = (enrollments ?? []).filter((item) => item.status !== 'CANCELLED');
  const inProgress = myEnrollments.filter((item) => item.status === 'ACTIVE');
  const completed = myEnrollments.filter((item) => item.status === 'COMPLETED');
  const myCertificates = certificates ?? [];
  const certificateByCourse = new Map(myCertificates.map((item) => [item.course.id, item]));
  const enrolledCourseIds = new Set(myEnrollments.map((item) => item.courseId));

  const suggestions = (courses?.items ?? [])
    .filter((course) => course.status === 'PUBLISHED' && !enrolledCourseIds.has(course.id))
    .slice(0, 4);

  if (staff) {
    return (
      <StaffDashboard
        firstName={me.firstName}
        organizationName={active.organization.name}
        stats={stats}
        inProgress={inProgress}
        certificates={myCertificates}
        certificateByCourse={certificateByCourse}
        courses={courses?.items ?? []}
      />
    );
  }

  const activeEnrollment = inProgress[0] ?? null;

  const [heroCourse, heroProgress] = activeEnrollment
    ? await Promise.all([
        apiSafe<CourseDetail>(`/courses/${activeEnrollment.courseId}`),
        apiSafe<MyProgress>(`/courses/${activeEnrollment.courseId}/my-progress`),
      ])
    : [null, null];

  const heroLessons =
    heroCourse?.modules.flatMap((module) =>
      module.lessons.map((lesson) => ({ ...lesson, moduleTitle: module.title })),
    ) ?? [];
  const completedLessonIds = new Set(heroProgress?.completedLessonIds ?? []);
  const nextLesson = heroLessons.find((lesson) => !completedLessonIds.has(lesson.id)) ?? null;
  const completedLessons = heroLessons.filter((lesson) => completedLessonIds.has(lesson.id)).length;
  const estimatedMinutes = myEnrollments.reduce(
    (total, enrollment) =>
      total + Math.round((enrollment.course.durationMin * enrollment.progressPct) / 100),
    0,
  );
  const initials = `${me.firstName[0] ?? ''}${me.lastName[0] ?? ''}`.toUpperCase();

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-ink-500">{active.organization.name}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Bonjour {me.firstName}
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            {myEnrollments.length > 0
              ? 'Reprenez votre formation là où vous l’avez laissée.'
              : 'Votre espace d’apprentissage, en un coup d’œil.'}
          </p>
        </div>
        <Link href="/courses" className="btn btn-primary self-start">
          Explorer le catalogue
        </Link>
      </div>

      {activeEnrollment ? (
        <section className="relative overflow-hidden rounded-2xl bg-ink-950 text-white shadow-lg">
          {activeEnrollment.course.coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={activeEnrollment.course.coverUrl}
              alt=""
              className="absolute inset-0 size-full object-cover opacity-20"
            />
          ) : null}
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_15%_20%,rgba(245,197,24,0.28),transparent_55%)]" />
          <div className="relative flex flex-col gap-7 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-brand-400">
                <BookIcon className="size-4" />
                Reprendre mon parcours
              </p>
              <h2 className="mt-3 text-2xl font-black leading-tight tracking-tight sm:text-3xl">
                {activeEnrollment.course.title}
              </h2>
              <p className="mt-2 text-sm text-white/60">
                {nextLesson ? (
                  <>
                    Prochaine leçon ·{' '}
                    <span className="font-semibold text-white/85">{nextLesson.title}</span>
                    <span className="text-white/40">
                      {' '}
                      ({LESSON_TYPE_LABELS[nextLesson.type] ?? nextLesson.type})
                    </span>
                  </>
                ) : (
                  'Toutes les leçons sont terminées. Il reste peut-être le quiz final.'
                )}
              </p>

              <div className="mt-5 max-w-md">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-white/55">
                  <span>
                    {completedLessons} / {heroLessons.length} leçons terminées
                  </span>
                  <span className="text-white">{activeEnrollment.progressPct} %</span>
                </div>
                <ProgressBar value={activeEnrollment.progressPct} className="bg-white/15" />
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Link
                  href={
                    nextLesson
                      ? `/learn/${activeEnrollment.courseId}?lesson=${nextLesson.id}`
                      : `/learn/${activeEnrollment.courseId}`
                  }
                  className="btn btn-primary"
                >
                  Continuer
                  <ChevronRightIcon className="size-4" />
                </Link>
                <Link
                  href={`/courses/${activeEnrollment.courseId}`}
                  className="btn border border-white/20 text-white hover:bg-white/10"
                >
                  Voir le programme
                </Link>
              </div>

              <p className="mt-4 text-xs text-white/40">
                Dernière activité {relativeDate(activeEnrollment.lastAccessAt)}
              </p>
            </div>

            <ProgressRing
              value={activeEnrollment.progressPct}
              size={112}
              stroke={8}
              label="progression"
              className="text-brand-400"
            />
          </div>
        </section>
      ) : (
        <section className="relative overflow-hidden rounded-2xl bg-ink-950 text-white shadow-lg">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_15%_20%,rgba(245,197,24,0.28),transparent_55%)]" />
          <div className="relative flex flex-col gap-4 p-6 sm:p-8">
            <p className="text-xs font-bold uppercase tracking-widest text-brand-400">
              {completed.length > 0 ? 'Parcours terminé' : 'Première étape'}
            </p>
            <h2 className="text-2xl font-black leading-tight tracking-tight sm:text-3xl">
              {completed.length > 0
                ? 'Bravo, tous vos parcours sont terminés.'
                : 'Choisissez votre première formation.'}
            </h2>
            <p className="max-w-2xl text-sm text-white/60">
              {completed.length > 0
                ? 'Vos certificats sont disponibles dans la colonne de droite. Le catalogue vous attend pour la suite.'
                : 'Parcourez le catalogue de votre organisation et inscrivez-vous en un clic. Votre progression sera enregistrée automatiquement.'}
            </p>
            <Link href="/courses" className="btn btn-primary mt-2 self-start">
              Découvrir le catalogue
            </Link>
          </div>
        </section>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-8">
          <section>
            <SectionHeader
              title="Mes formations"
              subtitle={
                inProgress.length > 0
                  ? `${inProgress.length} parcours en cours`
                  : 'Aucun parcours en cours'
              }
              href="/courses"
              linkLabel="Catalogue"
            />
            {inProgress.length > 0 ? (
              <div className="grid gap-3">
                {inProgress.map((enrollment) => (
                  <EnrollmentRow key={enrollment.id} enrollment={enrollment} />
                ))}
              </div>
            ) : (
              <div className="card p-5 text-sm text-ink-500">
                {completed.length > 0
                  ? 'Tous vos parcours sont terminés. Explorez le catalogue pour en démarrer un nouveau.'
                  : 'Inscrivez-vous à un cours du catalogue pour le retrouver ici.'}
              </div>
            )}
          </section>

          {completed.length > 0 ? (
            <section>
              <SectionHeader
                title="Parcours terminés"
                subtitle={`${completed.length} formation${completed.length > 1 ? 's' : ''} validée${
                  completed.length > 1 ? 's' : ''
                }`}
              />
              <div className="grid gap-3">
                {completed.map((enrollment) => {
                  const certificate = certificateByCourse.get(enrollment.courseId);
                  return (
                    <div
                      key={enrollment.id}
                      className="card flex flex-col gap-4 p-4 sm:flex-row sm:items-center"
                    >
                      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700">
                        <CheckIcon className="size-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold">{enrollment.course.title}</p>
                        <p className="mt-0.5 text-xs text-ink-500">
                          Terminé le{' '}
                          {formatDate(enrollment.completedAt ?? enrollment.lastAccessAt ?? enrollment.enrolledAt)}
                          {certificate ? (
                            <span className="font-mono"> · {certificate.serial}</span>
                          ) : null}
                        </p>
                      </div>
                      {certificate ? (
                        <Link
                          href={`/certificates/${certificate.id}`}
                          className="btn btn-ghost shrink-0"
                        >
                          <AwardIcon className="size-4" />
                          Certificat
                        </Link>
                      ) : (
                        <Link
                          href={`/courses/${enrollment.courseId}`}
                          className="btn btn-ghost shrink-0"
                        >
                          Revoir
                        </Link>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {suggestions.length > 0 ? (
            <section>
              <SectionHeader
                title="À découvrir"
                subtitle="Des parcours qui pourraient vous intéresser"
                href="/courses"
                linkLabel="Tout voir"
              />
              <div className="grid gap-4 sm:grid-cols-2">
                {suggestions.map((course) => (
                  <CourseCard key={course.id} course={course} />
                ))}
              </div>
            </section>
          ) : null}
        </div>

        <aside className="space-y-5">
          <div className="card p-5">
            <div className="flex items-center gap-3">
              <span className="grid size-12 shrink-0 place-items-center rounded-full bg-ink-900 text-sm font-bold text-brand-400">
                {initials || '?'}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">
                  {me.firstName} {me.lastName}
                </p>
                <p className="truncate text-xs text-ink-500">{me.email}</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="badge bg-brand-200 text-ink-800">{ROLE_LABELS[active.role]}</span>
              <span className="badge bg-black/5 text-ink-500">{active.organization.name}</span>
            </div>
          </div>

          <div className="card p-5">
            <h2 className="text-sm font-bold tracking-tight">Mon activité</h2>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5">
              <div>
                <dt className="text-xs text-ink-500">Parcours suivis</dt>
                <dd className="mt-1 text-2xl font-bold tracking-tight">{myEnrollments.length}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-500">En cours</dt>
                <dd className="mt-1 text-2xl font-bold tracking-tight">{inProgress.length}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-500">Terminés</dt>
                <dd className="mt-1 text-2xl font-bold tracking-tight">{completed.length}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-500">Certificats</dt>
                <dd className="mt-1 text-2xl font-bold tracking-tight">{myCertificates.length}</dd>
              </div>
            </dl>
            <div className="mt-4 border-t border-black/5 pt-4">
              <p className="text-xs text-ink-500">Temps d’apprentissage estimé</p>
              <p className="mt-1 text-sm font-bold">{formatMinutes(estimatedMinutes)}</p>
            </div>
          </div>

          {myCertificates.length > 0 ? (
            <div className="card p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold tracking-tight">Mes certificats</h2>
                <span className="text-xs text-ink-500">{myCertificates.length}</span>
              </div>
              <ul className="mt-3 space-y-3">
                {myCertificates.slice(0, 4).map((certificate) => (
                  <li key={certificate.id}>
                    <Link
                      href={`/certificates/${certificate.id}`}
                      className="group flex items-start gap-3 rounded-xl p-1 -m-1 hover:bg-black/[0.03]"
                    >
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-200 text-ink-800">
                        <AwardIcon className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-ink-900 group-hover:underline group-hover:decoration-brand-500 group-hover:decoration-2 group-hover:underline-offset-2">
                          {certificate.course.title}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[11px] text-ink-500">
                          {certificate.serial}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="card bg-ink-950 p-5 text-white">
            <p className="text-xs font-bold uppercase tracking-widest text-brand-400">Astuce</p>
            <p className="mt-2 text-sm leading-relaxed text-white/65">
              Votre progression est enregistrée à chaque leçon terminée. Vous pouvez fermer
              l’onglet et reprendre exactement où vous en étiez.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function SectionHeader({
  title,
  subtitle,
  href,
  linkLabel,
}: {
  title: string;
  subtitle?: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 className="text-lg font-bold tracking-tight">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-ink-500">{subtitle}</p> : null}
      </div>
      {href && linkLabel ? (
        <Link
          href={href}
          className="shrink-0 text-sm font-semibold text-ink-500 hover:text-ink-900"
        >
          {linkLabel} →
        </Link>
      ) : null}
    </div>
  );
}

function EnrollmentRow({ enrollment }: { enrollment: Enrollment }) {
  return (
    <div className="card flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
      <div className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-ink-900 text-brand-400">
        {enrollment.course.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={enrollment.course.coverUrl} alt="" className="size-full object-cover" />
        ) : (
          <LayersIcon className="size-6" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{enrollment.course.title}</p>
            <p className="mt-0.5 text-xs text-ink-500">
              {enrollment.course._count.modules} modules ·{' '}
              {formatMinutes(enrollment.course.durationMin)} · {relativeDate(enrollment.lastAccessAt)}
            </p>
          </div>
          <span className="shrink-0 text-xs font-bold text-ink-700">
            {enrollment.progressPct} %
          </span>
        </div>
        <ProgressBar value={enrollment.progressPct} className="mt-3" />
      </div>

      <Link href={`/learn/${enrollment.courseId}`} className="btn btn-dark shrink-0">
        Continuer
      </Link>
    </div>
  );
}

function StaffDashboard({
  firstName,
  organizationName,
  stats,
  inProgress,
  certificates,
  certificateByCourse,
  courses,
}: {
  firstName: string;
  organizationName: string;
  stats: OrgStats | null;
  inProgress: Enrollment[];
  certificates: Certificate[];
  certificateByCourse: Map<string, Certificate>;
  courses: CourseCardType[];
}) {
  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-ink-500">{organizationName}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Bonjour {firstName}
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            Voici l’état de votre académie aujourd’hui.
          </p>
        </div>
        <Link href="/courses/new" className="btn btn-primary self-start">
          <PlusIcon className="size-4" />
          Nouveau cours
        </Link>
      </div>

      {stats ? (
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Cours" value={stats.courses} hint={`${stats.publishedCourses} publiés`} />
          <StatCard label="Apprenants" value={stats.learners} hint="membres avec rôle apprenant" />
          <StatCard
            label="Inscriptions"
            value={stats.enrollments}
            hint="toutes sessions confondues"
          />
          <StatCard
            label="Complétion"
            value={`${stats.completionRate} %`}
            hint={`${stats.completedEnrollments} parcours terminés`}
          />
        </section>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-8">
          {inProgress.length > 0 ? (
            <section>
              <SectionHeader
                title="Vos formations en cours"
                subtitle={`${inProgress.length} parcours`}
              />
              <div className="grid gap-3">
                {inProgress.map((enrollment) => (
                  <EnrollmentRow key={enrollment.id} enrollment={enrollment} />
                ))}
              </div>
            </section>
          ) : null}

          <section>
            <SectionHeader
              title="Vos derniers cours"
              subtitle="Les cours les plus récemment mis à jour"
              href="/courses"
              linkLabel="Tout le catalogue"
            />
            {courses.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {courses.slice(0, 4).map((course) => (
                  <CourseCard key={course.id} course={course} />
                ))}
              </div>
            ) : (
              <EmptyState
                title="Le catalogue est vide."
                description="Créez votre premier cours, ajoutez un module et une leçon, puis publiez-le."
                actionHref="/courses/new"
                actionLabel="Créer un cours"
              />
            )}
          </section>
        </div>

        <aside className="space-y-5">
          <div className="card p-5">
            <h2 className="text-sm font-bold tracking-tight">Accès rapide</h2>
            <div className="mt-3 grid gap-2">
              <QuickLink href="/courses/new" icon={<PlusIcon className="size-4" />}>
                Créer un cours
              </QuickLink>
              <QuickLink href="/team" icon={<UsersIcon className="size-4" />}>
                Équipe et invitations
              </QuickLink>
              <QuickLink href="/courses" icon={<BookIcon className="size-4" />}>
                Parcourir le catalogue
              </QuickLink>
            </div>
          </div>

          {certificates.length > 0 ? (
            <div className="card p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold tracking-tight">Certificats émis</h2>
                <span className="text-xs text-ink-500">{certificates.length}</span>
              </div>
              <ul className="mt-3 space-y-3">
                {certificates.slice(0, 4).map((certificate) => (
                  <li key={certificate.id}>
                    <Link
                      href={`/certificates/${certificate.id}`}
                      className="group flex items-start gap-3 rounded-xl p-1 -m-1 hover:bg-black/[0.03]"
                    >
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-200 text-ink-800">
                        <AwardIcon className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-ink-900 group-hover:underline group-hover:decoration-brand-500 group-hover:decoration-2 group-hover:underline-offset-2">
                          {certificate.user.firstName} {certificate.user.lastName}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-ink-500">
                          {certificate.course.title}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {certificateByCourse.size === 0 ? (
            <div className="card bg-ink-950 p-5 text-white">
              <p className="text-xs font-bold uppercase tracking-widest text-brand-400">
                Prochaine étape
              </p>
              <p className="mt-2 text-sm leading-relaxed text-white/65">
                Publiez un cours et invitez vos apprenants depuis l’espace Équipe pour lancer
                votre première session.
              </p>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function QuickLink({
  href,
  icon,
  children,
}: {
  href: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-black/[0.04] hover:text-ink-900"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-200 text-ink-800">
        {icon}
      </span>
      {children}
      <ChevronRightIcon className="ml-auto size-4 text-ink-500" />
    </Link>
  );
}
