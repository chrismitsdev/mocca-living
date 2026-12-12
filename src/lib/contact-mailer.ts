import {createContactMailer} from '@chrismitsdev/contact-mail'
import {createUpstashCounterStore} from '@chrismitsdev/contact-mail/upstash'
import {Resend} from 'resend'

/** Redis key prefix in shared-redis: package.json's name plus ':' (tested) */
export const CONTACT_KEY_PREFIX = 'mocca-living:'

export const contactMailer = createContactMailer({
  keyPrefix: CONTACT_KEY_PREFIX,
  subject: 'Φόρμα επικοινωνίας - Mocca Living',
  resend: new Resend(process.env.RESEND_API_KEY),
  // shared-redis is connected to this project once, as GUEST_APP_REDIS_*
  // (the guest app uses it too); keys can't collide: contact:… vs guest:…
  store: createUpstashCounterStore({
    url: process.env.GUEST_APP_REDIS_KV_REST_API_URL,
    token: process.env.GUEST_APP_REDIS_KV_REST_API_TOKEN
  }),
  hashSecret: process.env.GUEST_APP_REDIS_KV_REST_API_TOKEN
})
