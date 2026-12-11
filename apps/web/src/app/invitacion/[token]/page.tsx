import type { Metadata } from 'next';
import { InvitationAccept } from '@/components/InvitationAccept';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Invitación para enseñar',
  robots: { index: false },
  referrer: 'no-referrer',
};

/** Spec 017 (US2): enlace de un solo uso del correo de invitación. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className="mx-auto max-w-md">
      <PageTitle>Invitación para enseñar</PageTitle>
      <div className="mt-6">
        <InvitationAccept token={token} />
      </div>
    </div>
  );
}
