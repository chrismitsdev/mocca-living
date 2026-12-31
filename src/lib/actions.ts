'use server'

import {
  botSignal,
  clientIp,
  isSpamLike,
  isValidPhone,
  normalizePhone
} from '@chrismitsdev/contact-mail'
import {headers} from 'next/headers'
import type {Locale} from 'next-intl'
import {getTranslations} from 'next-intl/server'
import {
  type BaseIssue,
  check,
  email,
  flatten,
  type InferOutput,
  literal,
  maxLength,
  minLength,
  nonEmpty,
  object,
  pipe,
  safeParse,
  setSpecificMessage,
  string,
  transform,
  trim
} from 'valibot'
import {ContactFormClient} from '@/src/components/email/contact-form-client'
import {ContactFormInternal} from '@/src/components/email/contact-form-internal'
import {contactMailer} from '@/src/lib/contact-mailer'

setSpecificMessage(string, 'Πρέπει να είναι γράμματα & αριθμοί', 'el')
setSpecificMessage(string, 'Must contain only letters & numbers', 'en')
setSpecificMessage(string, 'Yalnızca harf ve rakam içermelidir', 'tr')
setSpecificMessage(string, 'Трябва да съдържа само букви и цифри', 'bg')

setSpecificMessage(nonEmpty, 'Υποχρεωτικό πεδίο', 'el')
setSpecificMessage(nonEmpty, 'Mandatory field', 'en')
setSpecificMessage(nonEmpty, 'Zorunlu alan', 'tr')
setSpecificMessage(nonEmpty, 'Задължително поле', 'bg')

const messages = {
  minLength: {
    el: 'Tουλάχιστον 2 χαρακτήρες',
    en: 'At least 2 characters',
    tr: 'En az 2 karakter',
    bg: 'Поне 2 символа'
  },
  maxLength: {
    el: 'Μέγιστο 25 χαρακτήρες',
    en: 'Maximum 25 characters',
    tr: 'Maksimum 25 karakter',
    bg: 'Максимум 25 символа'
  },
  isEmailFormat: {
    el: 'Μη έγκυρη μορφή email',
    en: 'Invalid email format',
    tr: 'Geçersiz e-posta formatı',
    bg: 'Невалиден формат на имейл'
  },
  checkSpam: {
    el: 'Βρέθηκε ανεπιθύμητο μήνυμα, δοκιμάστε να αναδιατυπώσετε.',
    en: 'Spam-like message detected, please try rephrasing.',
    tr: 'İstenmeyen bir mesaj tespit edildi, lütfen yeniden ifade etmeyi deneyin.',
    bg: 'Открито е съобщение, подобно на спам, моля опитайте да го преформулирате.'
  },
  phone: {
    el: 'Μη έγκυρος αριθμός. Για εξωτερικό, βάλτε κωδικό χώρας (π.χ. +359)',
    en: 'Invalid number. Outside Greece, add the country code (e.g. +44)',
    tr: 'Geçersiz numara. Ülke kodunu ekleyin (örn. +90)',
    bg: 'Невалиден номер. Добавете кода на държавата (напр. +359)'
  }
}

function printIssueMessage(key: keyof typeof messages) {
  return (issue: BaseIssue<string>) => {
    const lang = issue.lang as Locale | undefined
    return lang && lang in messages[key]
      ? messages[key][lang]
      : messages[key].en
  }
}

const ContactFormSchema = object({
  fullname: pipe(
    string(),
    trim(),
    nonEmpty(),
    minLength(2, printIssueMessage('minLength')),
    maxLength(25, printIssueMessage('maxLength'))
  ),
  email: pipe(
    string(),
    trim(),
    nonEmpty(),
    email(printIssueMessage('isEmailFormat'))
  ),
  phone: pipe(
    string(),
    trim(),
    nonEmpty(),
    transform(normalizePhone),
    // Greek numbers, or any number with its country code
    check(isValidPhone, printIssueMessage('phone'))
  ),
  message: pipe(
    string(),
    trim(),
    nonEmpty(),
    check((input) => !isSpamLike(input), printIssueMessage('checkSpam'))
  ),
  consent: literal('on')
})

type ContactFormData = InferOutput<typeof ContactFormSchema>
type ContactFormErrors = Partial<Record<keyof ContactFormData, string>>
export type ContactFormActionState = {
  data: ContactFormData
  errors: ContactFormErrors
} & (
  | {ok: null}
  | {ok: true}
  | {ok: false; type: 'validation' | 'api' | 'rateLimited' | 'tooFast'}
)

export async function contactFormAction(
  locale: Locale,
  _prevState: ContactFormActionState,
  formData: FormData
): Promise<ContactFormActionState> {
  const data = {
    consent: formData.get('consent'),
    ...Object.fromEntries(formData)
  } as ContactFormData

  // Hidden field filled in: only bots do that. Pretend success.
  const signal = botSignal(formData)
  if (signal === 'honeypot') {
    return {data: {} as ContactFormData, errors: {}, ok: true}
  }

  // Valibot
  const result = safeParse(ContactFormSchema, data, {lang: locale})
  if (!result.success) {
    const issues = flatten<typeof ContactFormSchema>(result.issues)

    return {
      data,
      errors: {
        fullname: issues.nested?.fullname?.[0],
        email: issues.nested?.email?.[0],
        phone: issues.nested?.phone?.[0],
        message: issues.nested?.message?.[0],
        consent: issues.nested?.consent?.[0]
      },
      ok: false,
      type: 'validation'
    }
  }

  // Sent within seconds of the form appearing: usually a bot, but autofill
  // can be that quick, so ask to send again rather than drop it
  if (signal === 'too-fast') {
    return {
      data: result.output,
      errors: {},
      ok: false,
      type: 'tooFast'
    }
  }

  // Resend: the enquiry to the owner and a confirmation to the visitor.
  // Rate-limited per IP (3 per 10 minutes, 10 per day); the confirmation has
  // its own, stricter limits and is skipped past them
  const t = await getTranslations({
    locale,
    namespace: 'Components.contact-form-client'
  })
  const sent = await contactMailer.send({
    ip: clientIp(await headers()),
    replyTo: result.output.email,
    fields: result.output,
    content: {react: ContactFormInternal(result.output)},
    confirmation: {
      subject: t('subject'),
      react: ContactFormClient({locale, formData: result.output})
    }
  })
  if (!sent.ok) {
    return {
      data: result.output,
      errors: {},
      ok: false,
      type: sent.reason === 'rate-limited' ? 'rateLimited' : 'api'
    }
  }

  return {
    data: {} as ContactFormData,
    errors: {},
    ok: true
  }
}
