// One-off: moves the guest app's existing keys in `shared-redis` under the
// `mocca:` prefix that src/lib/guest-app/store/upstash.ts now adds. Run it
// right after the prefixed code is deployed. Delete this script once done.
//
//   node --env-file=.env.local scripts/migrate-redis-prefix.ts          (dry run)
//   node --env-file=.env.local scripts/migrate-redis-prefix.ts --apply
//
// Needs GUEST_APP_REDIS_KV_REST_API_URL and _TOKEN. Safe to re-run: already
// prefixed keys don't match `guest:*` / `admin:*`. Prints key kinds and
// counts only, never key names (they contain reservation numbers)

import {Redis} from '@upstash/redis'

const PREFIX = 'mocca:'
const PATTERNS = ['guest:*', 'admin:*']

const url = process.env.GUEST_APP_REDIS_KV_REST_API_URL
const token = process.env.GUEST_APP_REDIS_KV_REST_API_TOKEN
const apply = process.argv.includes('--apply')

if (!url || !token) {
  console.error(
    'Set GUEST_APP_REDIS_KV_REST_API_URL and GUEST_APP_REDIS_KV_REST_API_TOKEN'
  )
  process.exit(1)
}

const redis = new Redis({url, token, automaticDeserialization: false})

/** `guest:reservation:123` → `guest:reservation`; single-key kinds stay */
const kindOf = (key: string) => {
  const parts = key.split(':')
  return parts.length > 2 ? parts.slice(0, -1).join(':') : key
}

async function keysMatching(pattern: string): Promise<string[]> {
  const keys: string[] = []
  let cursor = '0'
  do {
    const [next, batch] = await redis.scan(cursor, {
      match: pattern,
      count: 1000
    })
    keys.push(...batch)
    cursor = String(next)
  } while (cursor !== '0')
  return keys
}

const keys = [
  ...new Set((await Promise.all(PATTERNS.map(keysMatching))).flat())
]

const kinds = new Map<string, number>()
for (const key of keys) {
  kinds.set(kindOf(key), (kinds.get(kindOf(key)) ?? 0) + 1)
}
console.log(`${keys.length} unprefixed keys`)
for (const [kind, count] of [...kinds].sort()) {
  console.log(`  ${kind.padEnd(40)} ${count}`)
}

if (!apply) {
  console.log('\nDry run, nothing changed. Re-run with --apply to rename.')
  process.exit(0)
}

const result = {renamed: 0, merged: 0, keptNewer: 0, expired: 0, failed: 0}

for (const key of keys) {
  const target = `${PREFIX}${key}`
  try {
    if ((await redis.renamenx(key, target)) === 1) {
      result.renamed++
      continue
    }
    // The prefixed code already wrote `target` since the deploy
    if ((await redis.type(key)) === 'zset') {
      // Reservation index: keep every member, latest deletion time wins
      await redis.zunionstore(target, 2, [target, key], {aggregate: 'max'})
      await redis.del(key)
      result.merged++
    } else {
      await redis.del(key)
      result.keptNewer++
    }
  } catch (error) {
    // The key expired between the scan and the rename
    if (String(error).includes('no such key')) {
      result.expired++
    } else {
      result.failed++
      console.error(`Failed on a ${kindOf(key)} key:`, error)
    }
  }
}

console.log('\nApplied:', result)
if (result.failed > 0) process.exitCode = 1
