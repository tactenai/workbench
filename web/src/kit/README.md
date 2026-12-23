# Web kit

What every t10 web app shares: the API client, sign-in and sign-out, translations, browser
storage, the UI primitives and the stylesheet. An app holds a checked copy under `web/src/kit/`, made by
the workspace's `scripts/sync-modkit.sh`, and `make check` fails if one drifts. Change it
here. It holds no app's strings: each app passes its own catalog to `I18nProvider`.

`spacing.ts` is how `t()` fills a template's `{name}` places. In Chinese it puts a space between a Chinese
character and a value's Latin letter or digit next to it ("由 sample-member 负责"), and none for a Chinese
value, next to Chinese punctuation, or where the template has a space already, so no catalog string needs
spaces written around a name. Its test is `testdata/web/spacing.test.ts`, in `make test-web`.

`frame.tsx` is the frame every app draws: `Frame` (a hideable rail, a drawer on a phone),
`Rail` and `AccountMenu` (workspaces, Account, the app's own settings, one Sign out, in that
order in every app; Account comes from the auth service's homes and tells the account page
where to come back to). The rail's top is the frame's own: the logo (`ui.tsx`'s `Logo`, from
this kit's `logo.png`), linking to the app's home, then the app's name, which opens the app
switcher, a menu of the same places in every app. Below it come the app's own top actions,
sections and list. Moving between apps changes the name and the page, and nothing else in
the frame. The platform console is a place: the last entry in a platform admin's switcher
(`CONSOLE_APP`). Pages drawn on the server, such as the console and the account page, draw
the same frame from the Go package `frame` in this repo. The places are data, from manifests
or the auth service's homes, so no app names another in its code. Its strings, such as
"Switch app", "Another app has updates", "{name} home", "Account" and "Sign out", go in each app's catalog.
An app's sections are data too: a `NavSection` list from its `GET /v1/me/nav`, put in order
by `groupSections`.

`command.tsx` is search and notifications in the same frame: `Palette` (⌘K, from
`useSearchShortcut` or `SearchButton`) shows what each app says it can reach, and `Bell`
lists unread notifications, each a link to where it happened, in whichever app sent it.

`ask.tsx` is the assistant in the same frame: `AskPanel`, inline in a page or as a panel
beside any page. It reaches the assistant only through the app's own `AskTransport`, so an
app that checks consent or removes identifiers before a turn leaves it keeps doing so.

`preferences.ts` keeps language and theme with the person, not the browser. A person chooses both on the account
page, and nowhere else: no app draws a switch for either. `useSavedPreferences`, called once in a signed-in app,
applies what the auth service holds (through the app's `GET /api/preferences`) when the page opens and when the person
comes back to it. The answer also lists the languages the deployment offers (auth-server's `AUTH_LANGUAGES`); someone
who hasn't chosen sees the browser's language if it's offered, else the first. Browser storage stays only as the cache
for the first paint, and `useI18n()` has no way to change the language.

`session.ts`'s `watchSession` asks whether the sign-in still stands on the next click or key
(at most every 5 seconds), when the page comes back into view, and every 30 seconds in use,
so a tab signed out from another app leaves on its next use. The Go side of sign-in is
`websession` in this repo, which every app's server uses with its own cookie and table.

`Frame` takes the app's `title` and `bell`: on a phone they make a one-line bar across the
top with the menu button, so every app says which it is.

One vocabulary: what a person asks is "the assistant" (助手), and "Ask the assistant" (问助手)
opens it everywhere; "agent" (智能体) is only where agents are set up or chosen. System text
says 您. The workspace's `scripts/check-words.py`, in `make check`, refuses 你, a retired name
for the assistant, and any shared word an app translates differently.

`ontology.ts` and `ontology-ui.tsx` read and draw any module's ontology (the workspace's `contracts/ontology`) through
Workbench's proxy or the app's own `/api`. A refusal is an `ApiError` that also carries what would fit: `errors` with
`allowed` values or the `expected` format, the current `revision`, the `needs` of an action's declared state, and
`allowed` names for an unknown one. Given the object it acts on, `ActionForm` offers an enum parameter only the values
the object's entry lists as `open`, labelled from the type's `value_info` (`paramChoices`). A
transition parameter (`transition`) offers the object's open transitions by their own labels (`transitionsOf`), and a
descriptor whose tenant configuration broke a rule says `tenant.partial`.
