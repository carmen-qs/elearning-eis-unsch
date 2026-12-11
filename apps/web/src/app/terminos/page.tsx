import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, ProviderData } from '@/components/LegalPage';
import { LEGAL } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Términos y condiciones',
  description: 'Condiciones de uso y de compra de los cursos de la plataforma EIS-UNSCH.',
};

/** Spec 018 (US1). */
export default function Page() {
  return (
    <LegalPage title="Términos y condiciones">
      <p>
        Estos términos regulan el uso de la plataforma de cursos {LEGAL.marca} y la compra de sus
        cursos. Al crear una cuenta o comprar un curso, aceptas estos términos y la{' '}
        <Link href="/privacidad">Política de privacidad</Link>.
      </p>

      <h2>1. Quién ofrece el servicio</h2>
      <ProviderData />

      <h2>2. Cuenta</h2>
      <ul>
        <li>Para comprar o inscribirte necesitas una cuenta con un correo que verifiques.</li>
        <li>
          Eres responsable de mantener tu contraseña en reserva. Si sospechas un acceso indebido,
          cambia tu contraseña y cierra las sesiones abiertas desde «Mi cuenta».
        </li>
        <li>
          Puedes pedir la baja de tu cuenta escribiendo a {LEGAL.correo}. Los datos que la ley
          obliga a conservar (por ejemplo, los comprobantes de pago) se mantienen el plazo exigido.
        </li>
      </ul>

      <h2>3. Cursos, precios y pago</h2>
      <ul>
        <li>
          Cada curso muestra su precio en soles (S/), con los impuestos aplicables incluidos, antes
          de pagar. El precio que pagas es el que ves al confirmar la compra.
        </li>
        <li>
          El pago se procesa con Culqi, una pasarela autorizada. Los datos de tu tarjeta o de Yape
          los recibe directamente la pasarela: la plataforma no los ve ni los guarda.
        </li>
        <li>
          La compra se confirma cuando la pasarela aprueba el pago. Te enviamos una confirmación por
          correo y el curso aparece en «Mis cursos».
        </li>
        <li>
          Los cursos marcados como «Próximamente» se muestran como anuncio y todavía no se venden.
        </li>
      </ul>

      <h2>4. Acceso a los cursos</h2>
      <ul>
        <li>Un curso de pago queda disponible en tu cuenta sin fecha de vencimiento.</li>
        <li>
          Un curso gratuito por tiempo limitado se puede tomar solo dentro de su ventana de acceso,
          que se indica en la página del curso.
        </li>
        <li>
          Si un curso se retira del catálogo, quienes ya lo compraron conservan el acceso a sus
          clases, su avance y sus certificados.
        </li>
        <li>
          El acceso es personal: no compartas tu cuenta ni descargues o redistribuyas los videos.
        </li>
      </ul>

      <h2>5. Certificados</h2>
      <p>
        Al completar el avance mínimo que indica cada curso, recibes un certificado con un código
        verificable públicamente en <Link href="/verificar">Verificar un certificado</Link>. El
        certificado acredita la participación en el curso y no constituye un grado ni un título
        académico.
      </p>

      <h2>6. Asistente de inteligencia artificial</h2>
      <p>
        El asistente responde preguntas a partir del contenido de cada clase. Puede equivocarse: sus
        respuestas son una ayuda de estudio y no reemplazan al docente ni al material del curso.
      </p>

      <h2>7. Propiedad intelectual</h2>
      <p>
        Los videos, textos y materiales de los cursos pertenecen a sus autores o a{' '}
        {LEGAL.razonSocial}. Comprar un curso te da una licencia personal, no exclusiva e
        intransferible para verlo dentro de la plataforma.
      </p>

      <h2>8. Devoluciones, reclamos y quejas</h2>
      <ul>
        <li>
          Si un curso no corresponde a lo ofrecido o no puedes acceder a lo que pagaste, escríbenos
          a {LEGAL.correo} o registra tu reclamo en el{' '}
          <Link href="/libro-de-reclamaciones">Libro de Reclamaciones</Link>. Cada solicitud de
          devolución se evalúa conforme al Código de Protección y Defensa del Consumidor (Ley N.°
          29571).
        </li>
        <li>
          Respondemos los reclamos y las quejas en un plazo no mayor a 15 días hábiles. Presentar un
          reclamo no te impide acudir a otras vías ni al INDECOPI.
        </li>
      </ul>

      <h2>9. Cambios a estos términos</h2>
      <p>
        Podemos actualizar estos términos. La versión vigente y su fecha siempre están en esta
        página; los cambios no afectan las compras ya realizadas.
      </p>

      <h2>10. Ley aplicable</h2>
      <p>
        Estos términos se rigen por las leyes de la República del Perú. Cualquier controversia se
        resuelve ante las autoridades competentes del Perú, sin perjuicio de tus derechos como
        consumidor.
      </p>
    </LegalPage>
  );
}
