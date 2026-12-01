import Link from 'next/link';
import type { Metadata } from 'next';
import { apiSafe } from '@/lib/api';
import { JoinForm } from './join-form';

interface PublicOrganization {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  locale: string;
  courseCount: number;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const organization = await apiSafe<PublicOrganization>(
    `/organizations/public/${encodeURIComponent(slug)}`,
  );
  return {
    title: organization ? `Rejoindre ${organization.name}` : 'Inscription',
  };
}

export default async function JoinPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const organization = await apiSafe<PublicOrganization>(
    `/organizations/public/${encodeURIComponent(slug)}`,
  );

  if (!organization) {
    return (
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Lien d’inscription invalide</h1>
        <p className="mt-2 text-sm text-ink-500">
          Cette organisation n’existe pas ou n’accepte plus d’inscription. Demandez un lien à jour
          à votre équipe de formation.
        </p>
        <Link
          href="/login"
          className="mt-6 inline-flex font-semibold text-ink-900 underline decoration-brand-500 decoration-2 underline-offset-2"
        >
          Aller à la connexion
        </Link>
      </div>
    );
  }

  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-700">
        Inscription apprenant
      </p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">Rejoindre {organization.name}</h1>
      <p className="mt-1 text-sm text-ink-500">
        Créez votre compte pour accéder au catalogue
        {organization.courseCount > 0
          ? ` et aux ${organization.courseCount} cours publié${organization.courseCount > 1 ? 's' : ''}`
          : ''}
        , suivre votre progression et passer les évaluations.
      </p>

      <JoinForm organizationSlug={organization.slug} />

      <p className="mt-6 text-sm text-ink-500">
        Vous avez déjà un compte ?{' '}
        <Link
          href="/login"
          className="font-semibold text-ink-900 underline decoration-brand-500 decoration-2 underline-offset-2"
        >
          Se connecter
        </Link>
      </p>
    </div>
  );
}
