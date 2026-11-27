// Genera un par RSA de DESARROLLO e imprime variables para pegar en .env.
// No escribe nada en disco: nunca versionar claves.
import { generateKeyPairSync, randomUUID } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const oneLine = (pem) => '"' + pem.trim().replace(/\n/g, '\\n') + '"';

console.log(`JWT_KEY_ID=${randomUUID().slice(0, 8)}`);
console.log(`JWT_PRIVATE_KEY=${oneLine(privateKey)}`);
console.log(`JWT_PUBLIC_KEY=${oneLine(publicKey)}`);
