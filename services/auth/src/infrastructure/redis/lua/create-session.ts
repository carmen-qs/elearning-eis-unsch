/**
 * Crea la sesión de forma atómica: la agrega al ZSET del usuario y escribe su HASH con TTL.
 * KEYS[1]=auth:sessions:{uid}  KEYS[2]=auth:session:{uid}:sid
 * ARGV[1]=sid ARGV[2]=createdAt(ms) ARGV[3]=ttl(s) ARGV[4..]=campo/valor del hash
 * (US3 amplía este script para expulsar las sesiones más antiguas hasta el máximo.)
 */
export const CREATE_SESSION = `
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[1])
redis.call('EXPIRE', KEYS[1], 2592000)
redis.call('HSET', KEYS[2], unpack(ARGV, 4))
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[3]))
return {}
`;

/**
 * Rota el refresh token. Devuelve 'ok', 'reused' o 'missing'.
 * KEYS[1]=hash de sesión  KEYS[2]=ZSET del usuario
 * ARGV: 1=hash actual 2=hash nuevo 3=ahora(ms) 4=ttl deslizante(s) 5=tope absoluto(s) 6=sid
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
  redis.call('HSET', KEYS[1], 'prevRefreshHash', cur, 'refreshHash', ARGV[2])
  redis.call('EXPIRE', KEYS[1], math.min(tonumber(ARGV[4]), remaining))
  return 'ok'
end
if redis.call('HGET', KEYS[1], 'prevRefreshHash') == ARGV[1] then return 'reused' end
return 'missing'
`;
