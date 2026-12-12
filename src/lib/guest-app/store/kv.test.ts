import {describe, expect, it} from 'vitest'
import {createMemoryStore, withPrefix} from './kv'

describe('withPrefix', () => {
  it('reads and writes values under the prefixed key', async () => {
    const inner = createMemoryStore()
    const store = withPrefix(inner, 'mocca-living:')

    await store.set('guest:reservation:1', {name: 'Jane'})
    expect(inner.keys()).toEqual(['mocca-living:guest:reservation:1'])
    expect(await store.get('guest:reservation:1')).toEqual({name: 'Jane'})
    expect(await inner.get('guest:reservation:1')).toBeNull()

    expect(await store.take('guest:reservation:1')).toEqual({name: 'Jane'})
    expect(inner.keys()).toEqual([])
  })

  it('prefixes counters and deletes', async () => {
    const inner = createMemoryStore()
    const store = withPrefix(inner, 'mocca-living:')

    expect(await store.incr('guest:rateLimit:ip:abc', 60)).toBe(1)
    expect(await store.incr('guest:rateLimit:ip:abc', 60)).toBe(2)
    expect(await inner.get('mocca-living:guest:rateLimit:ip:abc')).toBe(2)

    await store.del('guest:rateLimit:ip:abc')
    expect(inner.keys()).toEqual([])
  })

  it('prefixes sorted-set keys but not their members', async () => {
    const inner = createMemoryStore()
    const store = withPrefix(inner, 'mocca-living:')

    await store.zadd('guest:reservationIndex', 10, '0012345')
    await store.zadd('guest:reservationIndex', 20, '0067890')
    expect(
      await inner.zrangeByScore('mocca-living:guest:reservationIndex', 0, 30)
    ).toEqual(['0012345', '0067890'])
    expect(await inner.zrangeByScore('guest:reservationIndex', 0, 30)).toEqual(
      []
    )

    await store.zrem('guest:reservationIndex', '0012345')
    await store.zremRangeByScore('guest:reservationIndex', 15, 25)
    expect(await store.zrangeByScore('guest:reservationIndex', 0, 30)).toEqual(
      []
    )
  })
})
