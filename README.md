# tiny-auth-ui

The login card for [tiny-auth-ws](https://github.com/speech-coder/tiny-auth-ws): passwordless sign-in by a code (or link) sent by email, with the consent step when the service has texts to accept. Svelte 5, MIT licensed.

**Status:** the card, its state machine and the service client exist and are unit-tested in a simulated browser (happy-dom). It has **not** been run in a real browser, against a real `tiny-auth-ws`, or inside the xkl SPA yet, and is not wired into anything.

```svelte
<script>
  import { LoginFlow } from 'tiny-auth-ui';
</script>

<LoginFlow brand="mxklab" onsignedin={({ newUser }) => location.assign(newUser ? '/settings' : '/')} />
```

## Three layers, so a host can take what it needs

| | What | Fetches? |
|---|---|---|
| `LoginCard` | The view. Props say what to show (`step`, `email`, `busy`, `error`, `texts`, `labels`); callbacks say what the person did (`onemail`, `oncode`, `onresend`, `onback`, `onaccept`, `ondecline`) | no |
| `createFlow(client)` | The sign-in as a state machine (email, code, consent, done) with no markup | through the client |
| `createAuthClient({ baseUrl, credentials, fetch })` | The calls to `/auth/*`, each answer a plain value (`ok`, `invalid`, `rate_limited` with seconds, `network`...), never a surprise exception | yes |
| `LoginFlow` | The three wired together | yes |

`baseUrl` is `''` (this origin) by default, the right value behind the proxy where `/auth/*` is on the page's own origin; the cookies then travel without any CORS.

## What the card does

- Email field with `autocomplete="email"`; the code field is `autocomplete="one-time-code"` with a numeric keyboard, and keeps only the digits of what is typed or pasted (`123 456` or `123-456` is the code), at most six.
- Focus moves to the field (or the heading) of each new screen. Errors go to one `role="alert"` region that is always in the page, so a screen reader announces them.
- Consent: every text from the service with its own unticked checkbox, shown as text (never markup) in a region a keyboard can scroll; it will not continue until every one is ticked, and reports the id and version of each. Declining ends the sign-in.
- The code screen says "if this address may sign in, a code is on its way", because the service answers alike whether or not the address is allowed.
- A sign-in link lands on the login page: `?consent=1` shows the waiting texts (their ticket is in a cookie the page cannot read), `?link=invalid` and `?link=other_device` explain themselves.
- All words are in `labels` and can be replaced (a host's language); any you leave are ours, in English.

## Not done

Styling beyond CSS variables (`--text`, `--surface`, `--accent`, `--danger` are read, with defaults); a custom-element build for hosts without Svelte (Marimo, Streamlit); a countdown for the resend; a real-browser test.

## Develop

```
bun install
bunx vitest run
npx svelte-check --tsconfig ./tsconfig.json
```

The tests were each broken on purpose (25 changes to the client, the flow and the card) and every one failed a test.
