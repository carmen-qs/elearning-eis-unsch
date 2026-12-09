import Link from 'next/link';
import { buttonClass } from '@/components/ui';

export const metadata = { title: 'Página no encontrada' };

export default function NotFound() {
  return (
    <div>
      <h1 className="text-3xl font-bold">No encontramos lo que buscabas</h1>
      <p className="mt-2">La página o el curso no existe, o ya no está disponible.</p>
      <Link href="/cursos" className={`${buttonClass} mt-4 no-underline !text-on-primary`}>
        Ver los cursos
      </Link>
    </div>
  );
}
