import {useEffect, useState} from 'react'

/**
 * Bot traps for @chrismitsdev/contact-mail: an off-screen field only bots
 * fill in, and the time the form appeared (sends within seconds are bots)
 */
function FormHoneypot() {
  const [startedAt, setStartedAt] = useState('')

  useEffect(() => {
    setStartedAt(String(Date.now()))
  }, [])

  return (
    <>
      <div
        inert
        aria-hidden='true'
        style={{
          position: 'absolute',
          left: '-9999px',
          width: '1px',
          height: '1px',
          overflow: 'hidden'
        }}
      >
        <label htmlFor='website'>Website</label>
        <input
          id='website'
          name='website'
          type='text'
          tabIndex={-1}
          autoComplete='off'
          data-1p-ignore
          data-lpignore='true'
        />
      </div>
      <input
        type='hidden'
        name='startedAt'
        value={startedAt}
      />
    </>
  )
}

export {FormHoneypot}
