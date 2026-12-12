import {describe, expect, it} from 'vitest'
import {name} from '@/package.json'
import {KEY_PREFIX} from './upstash'

describe('KEY_PREFIX', () => {
  it('is the package name, so keys in shared-redis show which site wrote them', () => {
    expect(KEY_PREFIX).toBe(`${name}:`)
  })
})
