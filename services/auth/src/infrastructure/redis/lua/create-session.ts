/**
 * Crea la sesión de forma atómica y expulsa las más antiguas hasta dejar `max` (FR-009, FR-010).
 * Al ejecutarse como un único script en Redis, inicios de sesión simultáneos de la misma cuenta
 * se serializan: nunca hay más de `max` sesiones activas.
 *
 * KEYS[1]=auth:sessions:{uid} (ZSET)  KEYS[2]=auth:session:{uid}:sid (HASH nuevo)
 * ARGV: 1=sid 2=ttl(s) 3=max 4=prefijo de sesión 5=prefijo de marca de expulsión
 *       6=ttl de la marca(s) 7..=campo/valor del hash
 * Devuelve [sid, device, createdAt, ...] por cada sesión expulsada.
 *
 * El puntaje del ZSET usa el reloj de Redis (microsegundos): así el orden "más antigua" es
 * coherente aunque las instancias de la aplicación tengan relojes distintos.
 */
export const CREATE_SESSION = `
for _, m in ipairs(redis.call('ZRANGE', KEYS[1], 0, -1)) do
  if redis.call('EXISTS', ARGV[4] .. m) == 0 then redis.call('ZREM', KEYS[1], m) end
end
local t = redis.call('TIME')
local score = tonumber(t[1]) * 1000000 + tonumber(t[2])
redis.call('ZADD', KEYS[1], score, ARGV[1])
redis.call('EXPIRE', KEYS[1], 2592000)
redis.call('HSET', KEYS[2], unpack(ARGV, 7))
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[2]))
local evicted = {}
local max = tonumber(ARGV[3])
while redis.call('ZCARD', KEYS[1]) > max do
  local popped = redis.call('ZPOPMIN', KEYS[1])
  local sid = popped[1]
  local key = ARGV[4] .. sid
  local h = redis.call('HMGET', key, 'device', 'createdAt')
  redis.call('DEL', key)
  redis.call('SET', ARGV[5] .. sid, '1', 'EX', tonumber(ARGV[6]))
  evicted[#evicted + 1] = sid
  evicted[#evicted + 1] = h[1] or ''
  evicted[#evicted + 1] = h[2] or ''
end
return evicted
`;

/**
 * Rota el refresh token. Devuelve 'ok', 'grace', 'reused' o 'missing'.
 * KEYS[1]=hash de sesión  KEYS[2]=ZSET del usuario
 * ARGV: 1=hash actual 2=hash nuevo 3=ahora(ms) 4=ttl deslizante(s) 5=tope absoluto(s) 6=sid
 * 7=ventana de gracia(s)
 */
export const ROTATE_REFRESH = `
local cur = redis.call('HGET', KEYS[1], 'refreshHash')
if not cur then return 'missing' end
if cur == ARGV[1] then
  local created = tonumber(redis.call('HGET', KEYS[1], 'createdAt'))
  local remaining = math.floor((created + tonumber(ARGV[5]) * 1000 - tonumber(ARGV[3])) / 1000)
  if remaining <= 0 then
    redis.call('DEL', KEYS[1])
    redis.call('ZREM', KEYS[2], ARGV[6])
    return 'missing'
  end
  redis.call('HSET', KEYS[1], 'prevRefreshHash', cur, 'refreshHash', ARGV[2], 'rotatedAt', ARGV[3])
  redis.call('EXPIRE', KEYS[1], math.min(tonumber(ARGV[4]), remaining))
  return 'ok'
end
if redis.call('HGET', KEYS[1], 'prevRefreshHash') == ARGV[1] then
  local rotatedAt = tonumber(redis.call('HGET', KEYS[1], 'rotatedAt')) or 0
  if tonumber(ARGV[3]) - rotatedAt <= tonumber(ARGV[7]) * 1000 then return 'grace' end
  return 'reused'
end
return 'missing'
`;
