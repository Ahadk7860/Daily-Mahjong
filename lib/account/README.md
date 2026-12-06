# lib/account

Browser modules for sign-in, profiles, stats and tournament entry on Supabase. Plain ES modules
with no build step and no host-specific features, so they run the same on Vercel, Cloudflare
Pages or `python3 -m http.server`.

## Wiring it in

With no settings at all, the modules use the live project (`PRODUCTION_CONFIG` in `config.js`:
Supabase URL, publishable key and Turnstile site key, all public by design). A page only needs
the meta tags below to point somewhere else, such as a local `supabase start` stack, which then
gets no production defaults.

```html
<meta name="mahjong8:supabase-url" content="https://<ref>.supabase.co">
<meta name="mahjong8:supabase-anon-key" content="<anon or publishable key>">
<meta name="mahjong8:turnstile-site-key" content="<site key>">   <!-- omit locally -->
<div id="turnstile"></div>  <!-- Turnstile shows a checkbox here only if it must -->
<script type="module">
  import { initAccount } from '/lib/account/index.js';
  const account = await initAccount({ turnstileContainer: '#turnstile' });
  const state = await account.auth.ready();      // creates a guest on first visit
  if (state.conflict) showMergePrompt(state.conflict);   // Google already has an account
  if (state.merged) toast('Guest progress added to your account');
  account.auth.onChange(renderAccountMenu);
</script>
```

`globalThis.MAHJONG8_CONFIG = { supabaseUrl, supabaseAnonKey, turnstileSiteKey }` works instead
of meta tags. supabase-js loads from a pinned jsDelivr URL; once there is a bundler, pass
`initAccount({ createClient })` from the npm package.

## Modules

| File | What it gives you |
| --- | --- |
| `auth.js` | `ready()`, `signInWithGoogle()`, `sendEmailLink(email)`, `continueWithExistingAccount({provider}|{email})`, `signOut()`, `getAccessToken()` for the WebSocket `hello`, `mfa.*` for staff two-factor, `state()`, `onChange(fn)` |
| `profiles.js` | `getMyProfile()`, `getPublicProfiles(ids)`, `updateProfile({displayName, avatar})`, `updatePrivate({venmoHandle, zelleContact, birthDate, country, state})`, `saveSettings(patch)`, `importLocalSettings(local)` |
| `stats.js` | `getMyStats()` (win rate, self-draw rate, average faan, streaks...), `getRecentHands({limit, before})`, `getHandForReplay(id)` |
| `tournaments.js` | `listUpcoming()`, `getField(id)`, `getResults(id)`, `register(id)`, `withdraw(id)`, `checkIn(id)`, `myEntries()`, `myLedger()`, `markPrizeReceived(ledgerId)` |
| `email-link.js` | asks Supabase for email links without a PKCE challenge, so a link works in any browser or device; `client.js` `takeAuthRedirect()` reads the tokens (or the error) the link brings back and `auth.ready()` signs in with them |
| `turnstile.js` | `createTokenSource({siteKey, container})` → `getToken()`; used by auth for guest creation, sign-up and email links |
| `turnstile-server.js` | `verifyTurnstileToken(token, {secret, remoteIp, expectedAction})` for the game server (e.g. room creation) |
| `errors.js` | `AccountError` with a stable `code`: `name_taken`, `name_not_allowed`, `venmo_taken`, `birth_date_locked`, `guest_not_allowed`, `mfa_required`, `not_open`, `captcha_failed`, ... |

## Sign-in flows

* **Guest:** `ready()` calls `signInAnonymously` (with a Turnstile token when configured).
* **Google:** a guest is linked (`linkIdentity`), keeping the same user id and all progress.
* **Email link:** a guest gets the email attached (`updateUser`); the link confirms it.
  Signed-out visitors get a normal magic link.
* **Already has an account:** `sendEmailLink` returns `{status: 'conflict'}`, or `ready()` returns
  `{conflict: 'google'}` after the redirect. Ask the player, then call
  `continueWithExistingAccount(...)`; `ready()` merges the guest's hands and stats after sign-in.
* Guests cannot enter tournaments; the database refuses with `guest_not_allowed`.

## Tests

```sh
node --test tests/account/*.test.mjs
```
