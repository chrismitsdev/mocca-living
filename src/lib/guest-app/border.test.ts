import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  fetchBorderWaits,
  MAX_READING_AGE_MINUTES,
  parseBorderResponse,
  waitLevel
} from './border'
import {createMemoryStore} from './store/kv'

const NOW = Date.parse('2026-11-24T12:00:00Z')
const minutesAgo = (minutes: number) =>
  new Date(NOW - minutes * 60_000).toISOString()

function checkpoint(overrides: Record<string, unknown> = {}) {
  return {
    ppid: 'id_487',
    name: 'Kipi',
    wait_min: 25,
    wait_status: 'green',
    queue: 3,
    updated_at: minutesAgo(10),
    stale: false,
    source_url: 'https://nakordoni.eu/en/id/id_487',
    ...overrides
  }
}

const response = (...checkpoints: unknown[]) => ({
  ok: true,
  data: {checkpoints}
})

describe('parseBorderResponse', () => {
  it('returns our crossings in our order, with a reading when valid', () => {
    const result = parseBorderResponse(
      response(
        checkpoint({
          ppid: 'id_901',
          name: 'Kastanies',
          wait_min: 72.4,
          wait_status: 'yellow'
        }),
        checkpoint()
      ),
      'turkey',
      NOW
    )

    expect(result).toEqual([
      {
        id: 'kipi',
        reading: {
          minutes: 25,
          level: 'low',
          updatedAt: minutesAgo(10),
          detailsUrl: 'https://nakordoni.eu/en/id/id_487'
        }
      },
      {
        id: 'kastanies',
        reading: {
          minutes: 72,
          level: 'medium',
          updatedAt: minutesAgo(10),
          detailsUrl: 'https://nakordoni.eu/en/id/id_487'
        }
      }
    ])
  })

  it('ignores checkpoints that are not ours, such as the inactive Kipi entry', () => {
    const result = parseBorderResponse(
      response(checkpoint({ppid: 'id_549', wait_min: 20})),
      'turkey',
      NOW
    )
    expect(result.map((crossing) => crossing.reading)).toEqual([null, null])
  })

  it('shows no number for missing, stale, too old or malformed values', () => {
    const cases = [
      {wait_min: null},
      {wait_min: -5},
      {wait_min: '30'},
      {stale: true},
      {updated_at: 'not a date'},
      {updated_at: minutesAgo(MAX_READING_AGE_MINUTES + 1)}
    ]
    for (const overrides of cases) {
      const [kipi] = parseBorderResponse(
        response(checkpoint(overrides)),
        'turkey',
        NOW
      )
      expect(kipi.reading, JSON.stringify(overrides)).toBeNull()
    }
  })

  it('keeps a reading exactly at the age limit', () => {
    const [kipi] = parseBorderResponse(
      response(checkpoint({updated_at: minutesAgo(MAX_READING_AGE_MINUTES)})),
      'turkey',
      NOW
    )
    expect(kipi.reading?.minutes).toBe(25)
  })

  it('works out the level from the minutes, ignoring their status', () => {
    const level = (wait_min: number, wait_status: unknown) =>
      parseBorderResponse(
        response(checkpoint({wait_min, wait_status})),
        'turkey',
        NOW
      )[0].reading?.level
    // Seen live: 42 min was "green" at one crossing and null at another
    expect(level(42, null)).toBe('low')
    expect(level(42, 'green')).toBe('low')
    expect(level(84, 'green')).toBe('medium')
    expect(level(120, 'yellow')).toBe('high')
  })

  it('only links to nakordoni.eu', () => {
    const [kipi] = parseBorderResponse(
      response(checkpoint({source_url: 'https://example.com/x'})),
      'turkey',
      NOW
    )
    expect(kipi.reading?.detailsUrl).toBeNull()
  })

  it('returns no readings for an error or an unexpected shape', () => {
    for (const json of [
      {ok: false, error: {code: 'rate_limited'}},
      {ok: true},
      {ok: true, data: {checkpoints: 'x'}},
      null,
      'oops'
    ]) {
      expect(
        parseBorderResponse(json, 'bulgaria', NOW).map(
          (crossing) => crossing.id
        )
      ).toEqual(['nymfaia', 'kyprinos', 'ormenio'])
      expect(
        parseBorderResponse(json, 'bulgaria', NOW).every(
          (crossing) => crossing.reading === null
        )
      ).toBe(true)
    }
  })
})

describe('waitLevel', () => {
  it.each([
    [0, 'low'],
    [45, 'low'],
    [46, 'medium'],
    [90, 'medium'],
    [91, 'high'],
    [300, 'high']
  ])('%d minutes is %s', (minutes, level) => {
    expect(waitLevel(minutes)).toBe(level)
  })
})

describe('fetchBorderWaits', () => {
  const MINUTE = 60_000
  let calls = 0
  // A fake nakordoni whose snapshot is always 5 minutes old
  const api =
    (status = 200): typeof fetch =>
    async () => {
      calls++
      return new Response(
        JSON.stringify(
          response(
            checkpoint({
              updated_at: new Date(clock - 5 * MINUTE).toISOString()
            })
          )
        ),
        {status}
      )
    }
  const failing: typeof fetch = async () => {
    calls++
    throw new Error('network down')
  }
  let clock = NOW
  let store = createMemoryStore(() => clock)

  beforeEach(() => {
    calls = 0
    clock = NOW
    store = createMemoryStore(() => clock)
    vi.stubEnv('NAKORDONI_API_KEY', 'test-key')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  const waits = (fetcher: typeof fetch) =>
    fetchBorderWaits('turkey', {store, now: clock, fetcher})

  it('fetches once, then reuses the snapshot for 30 minutes', async () => {
    expect((await waits(api())).crossings[0].reading?.minutes).toBe(25)
    clock += 29 * MINUTE
    await waits(api())
    expect(calls).toBe(1)
  })

  it('fetches again before rendering once the snapshot is 30 minutes old', async () => {
    await waits(api())
    // The case that broke on 30 Nov: a visit long after the last one
    clock += 3 * 60 * MINUTE
    const result = await waits(api())
    expect(calls).toBe(2)
    expect(result.crossings[0].reading?.updatedAt).toBe(
      new Date(clock - 5 * MINUTE).toISOString()
    )
  })

  it('falls back to the last snapshot when nakordoni fails', async () => {
    await waits(api())
    clock += 40 * MINUTE
    const result = await waits(failing)
    expect(result.ok).toBe(true)
    expect(result.crossings[0].reading?.minutes).toBe(25)
  })

  it('still drops values past the 2-hour limit in the fallback', async () => {
    await waits(api())
    clock += 119 * MINUTE
    expect((await waits(api(503))).crossings[0].reading).toBeNull()
  })

  it('reports unavailable with no snapshot and a failing service', async () => {
    expect(await waits(api(500))).toMatchObject({ok: false})
    expect(await waits(failing)).toMatchObject({ok: false})
  })

  it('makes no request without a key', async () => {
    vi.stubEnv('NAKORDONI_API_KEY', '')
    expect(await waits(api())).toMatchObject({ok: false})
    expect(calls).toBe(0)
  })
})
