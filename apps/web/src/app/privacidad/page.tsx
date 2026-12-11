import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, ProviderData } from '@/components/LegalPage';
import { LEGAL } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Política de privacidad',
  description:
    'Cómo la plataforma EIS-UNSCH trata tus datos personales conforme a la Ley N.° 29733.',
};

/** Spec 018 (US1): Ley N.° 29733, Ley de Protección de Datos Personales, y su reglamento. */
export default function Page() {
  return (
    <LegalPage title="Política de privacidad">
      <p>
        Esta política explica qué datos personales tratamos, para qué y cómo puedes ejercer tus
        derechos, conforme a la Ley N.° 29733, Ley de Protección de Datos Personales, y su
        reglamento.
      </p>

      <h2>1. Responsable del tratamiento</h2>
      <ProviderData />
      <p>
        Tus datos se guardan en el banco de datos de usuarios de la plataforma, inscrito ante la
        Autoridad Nacional de Protección de Datos Personales con el código {LEGAL.bancoDeDatos}.
      </p>

      <h2>2. Qué datos tratamos y para qué</h2>
      <ul>
        <li>
          <strong>Cuenta</strong>: nombre, correo y contraseña (guardada cifrada de forma
          irreversible), para identificarte y darte acceso.
        </li>
        <li>
          <strong>Compras e inscripciones</strong>: el curso, el monto, la fecha y el resultado del
          pago, para darte acceso y cumplir obligaciones tributarias. Los datos de tu tarjeta los
          recibe solo la pasarela de pago.
        </li>
        <li>
          <strong>Avance y certificados</strong>: las clases vistas y tu nombre en el certificado,
          para medir tu avance y emitir certificados verificables.
        </li>
        <li>
          <strong>Preguntas al asistente y reseñas</strong>: el texto que escribes, para responderte
          y, en el caso de las reseñas, publicarlas con tu nombre.
        </li>
        <li>
          <strong>Postulaciones para enseñar</strong>: tu experiencia y el curso que propones, para
          que la Dirección de Escuela las evalúe.
        </li>
        <li>
          <strong>Libro de Reclamaciones</strong>: los datos de la hoja, para atender tu reclamo o
          queja como exige la ley.
        </li>
        <li>
          <strong>Seguridad</strong>: la dirección IP y los inicios de sesión, para proteger tu
          cuenta y prevenir fraudes.
        </li>
      </ul>
      <p>
        Tratamos estos datos porque son necesarios para darte el servicio que contrataste, para
        cumplir obligaciones legales o con tu consentimiento. No vendemos tus datos ni los usamos
        para publicidad de terceros.
      </p>

      <h2>3. Con quién los compartimos</h2>
      <p>Solo con proveedores que nos ayudan a prestar el servicio, bajo obligación de reserva:</p>
      <ul>
        <li>la pasarela de pago Culqi, para procesar tus pagos;</li>
        <li>
          Amazon Web Services, que aloja la plataforma, los videos y los correos. Sus servidores
          pueden estar fuera del Perú, por lo que hay un flujo transfronterizo de datos con las
          garantías que exige la ley;
        </li>
        <li>
          proveedores de inteligencia artificial que generan las respuestas del asistente a partir
          de tu pregunta y del contenido de la clase.
        </li>
      </ul>
      <p>También los entregamos a las autoridades cuando una norma o una orden lo exige.</p>

      <h2>4. Cuánto tiempo los guardamos</h2>
      <ul>
        <li>Los datos de tu cuenta, mientras esté activa.</li>
        <li>Los de pagos, el plazo que exigen las normas tributarias y contables.</li>
        <li>Las hojas del Libro de Reclamaciones, al menos el plazo que exige su normativa.</li>
        <li>Los registros de seguridad, solo el tiempo necesario para proteger las cuentas.</li>
      </ul>

      <h2>5. Seguridad</h2>
      <p>
        Usamos conexiones cifradas, contraseñas cifradas, accesos restringidos por rol y registros
        de auditoría. Ningún sistema es infalible: si detectamos un incidente que afecte tus datos,
        te avisaremos.
      </p>

      <h2>6. Tus derechos</h2>
      <p>
        Puedes ejercer tus derechos de información, acceso, rectificación, cancelación y oposición
        (derechos ARCO), y revocar tu consentimiento, escribiendo a {LEGAL.correo} con tu nombre,
        una copia de tu documento de identidad y lo que solicitas. Te responderemos en los plazos
        que establece la ley.
      </p>
      <p>
        Si no estás conforme con la respuesta, puedes presentar una reclamación ante la Autoridad
        Nacional de Protección de Datos Personales del Ministerio de Justicia y Derechos Humanos.
      </p>

      <h2>7. Menores de edad</h2>
      <p>
        Si eres menor de 14 años, necesitas el consentimiento de tu madre, padre o tutor para crear
        una cuenta.
      </p>

      <h2>8. Cookies y almacenamiento del navegador</h2>
      <p>
        Usamos una cookie necesaria para mantener tu sesión iniciada y guardamos en tu navegador tu
        preferencia de tema claro u oscuro. No usamos cookies de publicidad ni de analítica de
        terceros.
      </p>

      <h2>9. Cambios a esta política</h2>
      <p>
        La versión vigente y su fecha siempre están en esta página. Si un cambio afecta el uso de
        tus datos, te lo informaremos. Lee también los{' '}
        <Link href="/terminos">Términos y condiciones</Link>.
      </p>
    </LegalPage>
  );
}
