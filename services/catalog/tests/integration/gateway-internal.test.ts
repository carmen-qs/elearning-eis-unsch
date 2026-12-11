import { fileURLToPath } from 'node:url';
import { GenericContainer, Network, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Spec 015: el gateway real (nginx) no expone los perfiles internos. En particular el temario de cursos
// no publicados (`?include=unpublished`) solo existe entre servicios: desde fuera responde 404 con o
// sin sesión. Se prueban las dos plantillas (dev y apps).

const NGINX = fileURLToPath(new URL('../../../../infra/nginx/', import.meta.url));
const PATHS = [
  '/api/catalog/internal/courses/00000000-0000-4000-8000-000000000000/outline?include=unpublished',
  '/api/catalog/internal/videos/abc/lesson',
  '/api/auth/internal/users',
  '/api/ai-assistant/internal/ingest',
];

async function startGateway(template: 'dev' | 'apps'): Promise<StartedTestContainer> {
  const c = new GenericContainer('nginx:1.27-alpine')
    .withCopyFilesToContainer([
      { source: `${NGINX}${template}.conf`, target: '/etc/nginx/conf.d/default.conf' },
      { source: `${NGINX}proxy_params.conf`, target: '/etc/nginx/proxy_params.conf' },
      { source: `${NGINX}proxy_params_api.conf`, target: '/etc/nginx/proxy_params_api.conf' },
      { source: `${NGINX}nginx.conf`, target: '/etc/nginx/nginx.conf' },
    ])
    .withExtraHosts([{ host: 'host.docker.internal', ipAddress: 'host-gateway' }])
    .withExposedPorts(80)
    .withWaitStrategy(Wait.forListeningPorts());
  // apps.conf usa el DNS de Docker (127.0.0.11), que solo existe en redes definidas por el usuario
  return template === 'apps' ? c.withNetwork(await new Network().start()).start() : c.start();
}

describe.each(['dev', 'apps'] as const)('gateway %s', (template) => {
  let gw: StartedTestContainer;
  beforeAll(async () => {
    gw = await startGateway(template);
  }, 120_000);
  afterAll(async () => {
    await gw?.stop();
  });

  it('los perfiles internos responden 404, con o sin sesión ni token interno', async () => {
    const base = `http://${gw.getHost()}:${gw.getMappedPort(80)}`;
    for (const path of PATHS) {
      for (const headers of [
        {},
        { Authorization: 'Bearer cualquier-token' },
        { 'X-Internal-Token': 'adivinado' },
      ]) {
        const r = await fetch(base + path, { headers });
        expect(r.status, `${path} ${JSON.stringify(headers)}`).toBe(404);
      }
    }
  });
});
