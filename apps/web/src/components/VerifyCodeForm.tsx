'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { normalizeCertificateCode } from '@/lib/certificate-code';
import { Button, Field } from './ui';

export function VerifyCodeForm() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();

  function submit(e: FormEvent) {
    e.preventDefault();
    const normalized = normalizeCertificateCode(code);
    if (!normalized)
      return setError('El código no tiene el formato correcto. Ejemplo: EIS-ABCD-EFGH-JKLM');
    setError(undefined);
    router.push(`/verificar/${normalized}`);
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="max-w-md space-y-4"
      aria-label="Verificar un certificado"
    >
      <Field
        id="code"
        name="code"
        label="Código del certificado"
        hint="Está debajo del código QR del certificado."
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="EIS-ABCD-EFGH-JKLM"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={error}
      />
      <Button type="submit">Verificar</Button>
    </form>
  );
}
