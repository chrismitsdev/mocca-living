import {guestAppEnv} from './env'
import type {KeyValueStore} from './store/kv'
import {createUpstashStore} from './store/upstash'

// Estimated waiting times at the land borders near the properties, from the
// nakordoni.eu developer API (free Explorer plan). Their terms: call it from
// the server only, cache at most 24 h, show each value's time, label values
// as estimates (not official) and credit "Data by nakordoni.eu"

export type BorderDirection = 'turkey' | 'bulgaria'

/** Our crossings; names in Pages.guest-app.border.crossings */
export type CrossingId =
  | 'kipi'
  | 'kastanies'
  | 'nymfaia'
  | 'kyprinos'
  | 'ormenio'

/** Crossings shown per direction, leaving Greece by car, nearest first */
export const BORDER_CROSSINGS: Record<
  BorderDirection,
  {id: CrossingId; ppid: string}[]
> = {
  turkey: [
    {id: 'kipi', ppid: 'id_487'},
    {id: 'kastanies', ppid: 'id_901'}
  ],
  bulgaria: [
    {id: 'nymfaia', ppid: 'id_818'},
    {id: 'kyprinos', ppid: 'id_820'},
    {id: 'ormenio', ppid: 'id_824'}
  ]
}

// Nakordoni country ids (origin Greece)
const GREECE = 19
const COUNTRY_ID: Record<BorderDirection, number> = {turkey: 14, bulgaria: 12}
// Car crossings
const CROSSING_TYPE_CAR = 4
// Fetched at most every 30 minutes: the free plan allows 200 border calls a
// day, and two directions every 30 minutes use 96
export const BORDER_REVALIDATE_SECONDS = 30 * 60
// Our own cache in Upstash, not Next's fetch cache: Next's revalidate is
// stale-while-revalidate, so on a page visited rarely the first visitor
// after a quiet spell got a snapshot hours old (seen 30 Nov 2026: every
// crossing "no recent estimate" while fresh values were available)
const SNAPSHOT_KEY = (direction: BorderDirection) =>
  `guest:borderSnapshot:${direction}`
// Our own freshness limit, on top of their "stale" flag (240 minutes)
export const MAX_READING_AGE_MINUTES = 120

export type WaitLevel = 'low' | 'medium' | 'high'

export type CrossingWait = {
  id: CrossingId
  /** Null when there is no recent, usable estimate */
  reading: {
    minutes: number
    level: WaitLevel
    /** ISO time of the observation, not of our request */
    updatedAt: string
    detailsUrl: string | null
  } | null
}

export type BorderWaits =
  | {ok: true; crossings: CrossingWait[]}
  | {ok: false; crossings: CrossingWait[]}

// Our own thresholds, the same scale as the Turkish driver-report sites
// (e.g. trakyasinirkapilari.com): their wait_status is null at some
// crossings, so it can't be relied on
export const LOW_WAIT_MAX_MINUTES = 45
export const MEDIUM_WAIT_MAX_MINUTES = 90

/** How long a wait is, from its minutes */
export function waitLevel(minutes: number): WaitLevel {
  if (minutes <= LOW_WAIT_MAX_MINUTES) return 'low'
  if (minutes <= MEDIUM_WAIT_MAX_MINUTES) return 'medium'
  return 'high'
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

function noReadings(direction: BorderDirection): CrossingWait[] {
  return BORDER_CROSSINGS[direction].map(({id}) => ({id, reading: null}))
}

/**
 * Pick our crossings out of a border response. Anything missing, stale,
 * malformed or too old becomes "no reading" rather than a number
 */
export function parseBorderResponse(
  json: unknown,
  direction: BorderDirection,
  now: number
): CrossingWait[] {
  const checkpoints =
    isRecord(json) &&
    json.ok === true &&
    isRecord(json.data) &&
    Array.isArray(json.data.checkpoints)
      ? json.data.checkpoints.filter(isRecord)
      : []

  return BORDER_CROSSINGS[direction].map(({id, ppid}) => {
    const checkpoint = checkpoints.find((entry) => entry.ppid === ppid)
    if (!checkpoint) return {id, reading: null}

    const minutes = checkpoint.wait_min
    const updatedAt = checkpoint.updated_at
    const updatedMs =
      typeof updatedAt === 'string' ? Date.parse(updatedAt) : Number.NaN
    const ageMinutes = (now - updatedMs) / 60_000

    if (
      typeof minutes !== 'number' ||
      !Number.isFinite(minutes) ||
      minutes < 0 ||
      checkpoint.stale === true ||
      typeof updatedAt !== 'string' ||
      Number.isNaN(updatedMs) ||
      ageMinutes > MAX_READING_AGE_MINUTES
    ) {
      return {id, reading: null}
    }

    const sourceUrl = checkpoint.source_url
    return {
      id,
      reading: {
        minutes: Math.round(minutes),
        level: waitLevel(Math.round(minutes)),
        updatedAt,
        detailsUrl:
          typeof sourceUrl === 'string' &&
          sourceUrl.startsWith('https://nakordoni.eu/')
            ? sourceUrl
            : null
      }
    }
  })
}

type Snapshot = {fetchedAt: number; body: unknown}

type FetchBorderWaitsOptions = {
  store?: KeyValueStore
  now?: number
  fetcher?: typeof fetch
}

/**
 * Current waits for one direction; never throws. A snapshot fetched less
 * than 30 minutes ago is reused; an older one is fetched again before the
 * page renders. If nakordoni fails, the last snapshot is used (its old
 * values still fall to the 2-hour limit)
 */
export async function fetchBorderWaits(
  direction: BorderDirection,
  {
    store = createUpstashStore(),
    now = Date.now(),
    fetcher = fetch
  }: FetchBorderWaitsOptions = {}
): Promise<BorderWaits> {
  const cached = await store
    .get<Snapshot>(SNAPSHOT_KEY(direction))
    .catch((cause) => {
      console.error('guest-app border: snapshot read failed', cause)
      return null
    })
  const fromSnapshot = (snapshot: Snapshot): BorderWaits => ({
    ok: true,
    crossings: parseBorderResponse(snapshot.body, direction, now)
  })

  if (cached && now - cached.fetchedAt < BORDER_REVALIDATE_SECONDS * 1000) {
    return fromSnapshot(cached)
  }

  const fallback = (): BorderWaits =>
    cached
      ? fromSnapshot(cached)
      : {ok: false, crossings: noReadings(direction)}

  const key = guestAppEnv.nakordoniApiKey()
  if (!key) return fallback()

  try {
    const response = await fetcher(
      `https://nakordoni.eu/api/v4/data/border/${GREECE}/${COUNTRY_ID[direction]}/${CROSSING_TYPE_CAR}?lang=en`,
      {headers: {Authorization: `Bearer ${key}`}, cache: 'no-store'}
    )
    if (!response.ok) {
      console.error('guest-app border: nakordoni responded', response.status)
      return fallback()
    }
    const snapshot: Snapshot = {fetchedAt: now, body: await response.json()}
    // Kept as long as its values can still be shown
    await store
      .set(SNAPSHOT_KEY(direction), snapshot, {
        expireAt: Math.ceil(now / 1000) + MAX_READING_AGE_MINUTES * 60
      })
      .catch((cause) => {
        console.error('guest-app border: snapshot write failed', cause)
      })
    return fromSnapshot(snapshot)
  } catch (cause) {
    console.error('guest-app border: nakordoni request failed', cause)
    return fallback()
  }
}
