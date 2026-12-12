# mocca-living

Repo of the Mocca Living website.

You can take a look at the website [here](https://moccaliving.com).

**Core project tools:**

- [Next.js](https://nextjs.org/) as the meta-framework of choice
- [Tailwind CSS](https://tailwindcss.com/) for all styling purposes
- [next-intl](https://next-intl-docs.vercel.app/) as the i18n solution
- [Radix UI](https://www.radix-ui.com/primitives) accessible primitives
- [Motion](https://motion.dev/) a popular animation library for the web
- [Leaflet](https://leafletjs.com/) JS library for mobile-friendly maps
- [React Leaflet](https://react-leaflet.js.org/) components for Leaflet maps
- [Tabler Icons](https://tabler.io/icons) a rich React icons library
- [Valibot](https://valibot.dev/) schema & data validation library
- [Resend](https://resend.com/home) API for sending transactional emails
- [ReAudio](https://sina-byn.github.io/re-audio/) Headless React audio player library

## Contact form

The contact form needs these environment variables (in `.env.local` for development, in Vercel for production):

| Variable             | Example                           | Notes                                  |
| -------------------- | --------------------------------- | -------------------------------------- |
| `RESEND_API_KEY`     | `re_…`                            | Resend API key                         |
| `CONTACT_EMAIL_FROM` | `Mocca Living <info@example.com>` | Must be on a domain verified in Resend |
| `CONTACT_EMAIL_TO`   | `owner@example.com`               | Recipient(s), comma-separated          |
| `CONTACT_EMAIL_CC`   | `dev@example.com`                 | Optional, comma-separated              |

The visitor also gets a confirmation email in their language. Sending, bot checks, the content filter and rate limiting (3 per IP per 10 minutes, 10 per day; confirmations 3 per IP and 2 per recipient per day) come from [`@chrismitsdev/contact-mail`](https://github.com/chrismitsdev/contact-mail). Rate limiting uses `GUEST_APP_REDIS_KV_REST_API_URL` and `_TOKEN`, the same shared Upstash database connection as the guest app (Production and Preview only); without them, locally, it's off. Replies to the enquiry go straight to the visitor (the email's reply-to is their address). The subject is tagged `(Preview)` on Vercel preview deployments and `(Dev mode)` locally.
