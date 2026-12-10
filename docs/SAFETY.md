# Free-text chat, private messages, sign-in and safety (S2)

Status 2026-12-01: built complete and tested. **Off by default.** Nothing in this file is legal text. Whether chat or PMs
are switched on for real players is the owner's decision.

Code: `server/chat/` (module plugged into the presence hub), `server/admin/cli.js` (moderation tool),
`server/lists/blocked-words.txt` (word filter list). Tests: `server/chat/*.test.js` (`node --test server/`).

**Launch change (2026-12-01):** ambient (server-simulated) players speak written lines to everyone, guests included,
while free text and PMs stay off. What changed for safety and what is stored about those lines: §10.

## 1. What exists

| Area | What it does |
|---|---|
| Switches | `CHAT_ENABLED`, `PM_ENABLED` (env, default `0`) plus a runtime override set by the admin tool, applied by the running server within 2 s (no restart). Off = every chat/PM/sign-in message answers `{t:'err', code:'disabled'}` and `features` reports `false`. |
| Sign-in | Six-digit code mailed to a university address. Exact domain allow-list (default `unr.edu`, `nevada.unr.edu`). Code valid 10 min, 5 tries per code, 10 failed tries per address per hour, 30 per IP per hour, 60 s resend cooldown, 5 codes per address and 20 per IP per hour. Codes stored only as HMAC, compared in constant time. Session token: 32 random bytes, stored as SHA-256, valid 30 days, logout deletes it and signs out every live connection that used that token (other sessions of the account stay). A code request for a banned address answers `banned` and costs the IP one of its 20 hourly requests, like a real request. |
| Mail | `MAIL_MODE=dev` (default): the code is printed to the server log, nothing is sent. `MAIL_MODE=smtp`: own minimal SMTP client (STARTTLS required by default, AUTH PLAIN/LOGIN), configured only by env. Errors name the SMTP step (`AUTH LOGIN password -> 535`), never the line sent, so `SMTP_USER`/`SMTP_PASS` (or their base64) cannot reach a log. Bytes received after the STARTTLS `220` and before the handshake abort the session (no pre-TLS reply injection). No mail service was signed up for and no mail was sent. |
| Accounts | Random public id `pid` (12 chars) and a generated name ("Quiet Heron 42" style, same lists as guests; no free-text names). The e-mail address is **not stored**: only `HMAC-SHA256(secret, canonical address)`. |
| Who may type | Only signed-in accounts send free text, and only signed-in accounts receive it (guests see no free text at all). |
| Channels | `campus` (everyone signed in), `near` (signed-in players within `NEARBY_CHAT_RADIUS` = 40 m of the sender, plus the sender), private messages by `pid`. |
| Text hygiene | NFKC; control, format (zero-width, bidi override, tag), private-use and unassigned characters and variation selectors (U+FE00–FE0F, U+E0100–E01EF, Mongolian FVS) removed; at most 2 combining marks per letter; whitespace collapsed; `CHAT_MAX_LEN` = 200 code points **after** normalisation (longer is refused, not cut). Links (also one-letter names such as `x.com`, `t.me`), e-mail addresses, "name dot com", social handles (`snap: x`) become `[link removed]`; 7+ digit sequences become `[number removed]`. Word filter masks matches with `*`. Text is relayed and stored as plain text; HTML is not escaped or interpreted on the server, the client renders text nodes only. |
| Word filter | Patterns are built so that no two consecutive parts can match the same letter (`boobs` → `b+o{2,}b+s+`, one optional inflection `(?:s\|z\|ed\|ers?\|ings?)?`): matching time is linear, a 200-character line cleans in well under 5 ms. `server/lists/blocked-words.txt`: slurs, sexual content, encouragement of self-harm (general swearing is not listed: owner's call). Matching folds case, accents, Cyrillic/Greek look-alikes, full-width and mathematical letters, leetspeak (`0 1 3 4 5 7 @ $ !`), punctuation inside words (`f.a.g`), spaced letters (`k y s`), split words (`ni gger`), repeated letters. Phrases (`kill yourself`) supported. |
| Throttles | Per account: 5 lines burst, then 1 line per 2 s (chat and PM together). 10 refusals within a minute = automatic 10-minute mute. Same line (after folding case, spaces and look-alikes) again within 30 s = `duplicate`. Per connection: 10 S2 messages burst, 2/s (on top of the hub's own limits). |
| Block | Per account, stored. A blocked account's campus/near lines are not delivered to you, are left out of your history, and it cannot PM you. You cannot PM someone you blocked. |
| Self-mute | `mute_self {on:true}` hides campus and near lines from others for that account (own lines still echo; PMs follow the PM setting). |
| PM setting | `pm_pref {from:'everyone'|'nobody'}` (default `everyone`). Refusals for "nobody", "blocked by receiver", "unknown account" and "receiver banned" all return the same `pm_refused`, so a sender cannot learn that they were blocked. |
| Report | On a message (`msgId`), a player (`playerId`) or an account (`pid`), with a reason from a fixed list and an optional note. Messages and accounts need a signed-in reporter; guests may report a player (`playerId`). The ids must all name **one** account (else `invalid`); the stored target IP hash is always that account's (its live socket, else its last IP hash), so `ban-ip --report` cannot be pointed at a bystander. Stores the last 20 lines the reporter saw on this connection under this account (PMs only when they are with the reported account) plus up to 20 lines of the reported conversation (campus channel, or that PM pair). 10 reports per hour per IP and per account; every attempt counts, also `not_found`. |
| Log | Every chat and PM line (as relayed, with flags `link`, `phone`, `filter`) and every report in SQLite; purged after `CHAT_RETENTION_DAYS` (default 30) by an hourly job and by `cli.js purge`. |
| Banner | `{t:'sys', text:'Chat is logged; abuse gets you banned.'}` on sign-in, on reconnect with a token while chat is on, and when chat is switched on at runtime. |
| History | `history {ch:'campus'}`: last 50 campus lines; `history {ch:'pm'}`: last 50 PMs to/from you. Blocked and banned senders left out. |
| Moderation | `node server/admin/cli.js`: list reports, show context, resolve, read the log, mute (temp/permanent), ban by account, ban by IP (hash; IPv6 by /64), unban, chat/PM off/on for everyone at once, purge. Bans: refused in `onHello` (`banned`), checked on every S2 message, and live connections are kicked within 2 s of the CLI command. |

## 2. How to switch it on (test data only)

```bash
# start with both on (dev mail: codes appear in the server log)
CHAT_ENABLED=1 PM_ENABLED=1 npm run server
# or flip a running server (any shell on the same machine, same DATA_DIR):
node server/admin/cli.js chat on      # off | default
node server/admin/cli.js pm on
node server/admin/cli.js status
```
For headless browser tests that cannot read the log, `AUTH_DEV_ECHO=1` returns the code in the `auth` reply
(`code` field). It works only with `MAIL_MODE=dev`; never set it on a server that real people use.

**Control channel choice:** the admin tool writes to the `settings` table of the same SQLite file; the server polls it
every `CHAT_SETTINGS_POLL_MS` (2000). No admin HTTP route exists (`ADMIN_TOKEN` is not used by S2), so no remote
surface. The CLI must run on the server machine with the same `DATA_DIR` (and `CHAT_SECRET` if set).

## 3. Protocol

Final for C1 and UI. All frames are JSON text frames with field `t`. All S2 client messages are answered with
`{t:'err', code:'disabled'}` while the matching switch is off. `features {chat, pm}` (from `welcome` and the
`features` broadcast) decides what the client shows:

| needs | client messages |
|---|---|
| `chat` | `chat` |
| `chat` or `stream` | `mute_self`, `history {ch:'campus'}` (with `stream` only: ambient lines; §10) |
| `pm` | `pm`, `pm_pref`, `history {ch:'pm'}` |
| `chat` or `pm` | `auth_start`, `auth_code`, `auth_logout` |
| `chat`, `pm` or `stream` | `block`, `unblock`, `report` |

`features` is `{chat, pm, stream}` since the launch (§10).

### 3.1 Client to server

| t | fields | notes |
|---|---|---|
| `hello` (core) | `auth?`: session token string (≤ 128) | send the stored token on every connect; invalid tokens are ignored (guest) |
| `auth_start` | `email`: string ≤ 254 | one in flight per connection |
| `auth_code` | `email`: same string, `code`: `"123456"` (string, 6 digits) | |
| `auth_logout` | — | deletes the session; keep playing as guest |
| `auth_start`, `auth_code` (since mmo2) | also `terms`: the version in `shared/chat-terms.js`, `age`: `true` | required while chat or PMs are on, else `{t:'auth', state:'error', error:'terms'}` and no code is sent (§12) |
| `terms_accept` | `terms`, `age: true` | a signed-in account accepts the current terms (answer: `auth signed_in` with `account.terms`) |
| `account_delete` | `confirm: 'delete'` | deletes the signed-in account (§12); every tab gets `{t:'auth', state:'signed_out', reason:'deleted'}` |
| `chat` | `ch`: `'campus'` or `'near'`, `text`: string | |
| `pm` | `to`: `pid` (string, 12 chars) **or** `playerId`: integer (id of an online signed-in player), `text` | |
| `block` / `unblock` | `id`: `pid` **or** `playerId`: integer | |
| `mute_self` | `on`: boolean | |
| `pm_pref` | `from`: `'everyone'` or `'nobody'` | |
| `report` | `reason`: one of `harassment`, `hate`, `sexual`, `self_harm`, `spam`, `cheating`, `other`; at least one of `msgId` (integer, id of a `chat`/`pm` line), `playerId` (integer), `pid`; `note?`: string (cut to 300) | guests may report players |
| `history` | `ch`: `'campus'` or `'pm'` | |

### 3.2 Server to client

```js
// sign-in state
{t:'auth', state:'code_sent', resendS, ttlS}                    // resend cooldown and code lifetime in whole seconds (AUTH_RESEND_S,
                                                                // AUTH_CODE_TTL_S); + code:'123456' only with AUTH_DEV_ECHO=1 and dev mail
{t:'auth', state:'signed_in', token:'<43 chars>', account:{pid, name, pmPref:'everyone'|'nobody', selfMuted:false}}
                                                                // token only right after auth_code: store it (localStorage)
                                                                // and send it as hello.auth; on reconnect the reply has no token
{t:'auth', state:'signed_out'}                                   // after auth_logout, or hello.auth was invalid/expired (drop the token)
{t:'auth', state:'error', error, retryS?, attemptsLeft?}
//   error: 'invalid' (bad e-mail/fields) | 'domain' (not an allowed university domain) | 'cooldown' (retryS)
//          | 'rate' (too many codes, retryS) | 'locked' (too many wrong codes, retryS) | 'bad_code' (attemptsLeft)
//          | 'expired' (no live code: ask for a new one) | 'banned' | 'mail' (sending failed)

// chat lines (also the items of history)
{t:'chat', ch:'campus'|'near', id:123, from:{id:7|null, pid:'Ab3_xY9-kLmN', name:'Quiet Heron 42'}, text:'...', ts:1764579600000}
//   from.id = the sender's player id (null in history); text is plain text: render with textContent / fillText only
{t:'pm', id:124, from:{pid, name}, to:{pid, name}, text, ts}       // sent to the receiver's tabs and echoed to the sender's
{t:'history', ch:'campus'|'pm', items:[ ...chat or pm objects, oldest first ]}

// state of your account
{t:'blocked', ids:['pid', ...]}                                  // after sign-in and after every block/unblock
{t:'pref', pmPref:'everyone'|'nobody', selfMuted:bool}           // after pm_pref / mute_self (all your tabs)
{t:'sys', text:'Chat is logged; abuse gets you banned.'}          // show in the chat panel, styled as a system line
{t:'reported', id:17}                                            // report stored ("Thanks, a moderator will look at it")

// errors (ref = the client message type that caused it)
{t:'err', code, ref?, until?}
//   'disabled' | 'auth_required' | 'rate' | 'duplicate' | 'too_long' | 'empty' | 'invalid' | 'muted' (until: ms epoch, null = permanent)
//   | 'pm_refused' (receiver unavailable: never says why) | 'you_blocked' (you blocked the receiver) | 'not_found' (report target)
//   | 'limit' (block list full, 500) | 'server'
// a ban closes the socket (core: close code 4002, reason 'banned'); a banned client should not reconnect automatically
```

Client notes: show the chat panel only when `features.chat || features.pm`; show the PM tab only when
`features.pm`. Request `history` for campus when the panel opens and after sign-in. Hide everything again on a
`features` message that turns it off. `near` lines are also the bubbles over avatars (`from.id`). Names are generated,
never typed. Do not linkify anything.

## 4. Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `CHAT_ENABLED` | `0` | campus/nearby chat |
| `PM_ENABLED` | `0` | private messages |
| `DATA_DIR` | `server/data` | SQLite `chat.sqlite` and `secret.key` (git-ignored). A relative path is resolved against the repo root (server and admin CLI open the same file from any cwd). Directory made 0700, `chat.sqlite`/`-wal`/`-shm` 0600 |
| `CHAT_SECRET` | generated | ≥ 32 chars; HMAC key for e-mail/IP/code hashes. Unset: `DATA_DIR/secret.key` is created (mode 0600). Losing it orphans all accounts and IP bans |
| `AUTH_ALLOWED_DOMAINS` | `unr.edu,nevada.unr.edu` | exact domains, comma list, no wildcards |
| `AUTH_DOMAIN_ALIASES` | `nevada.unr.edu=unr.edu` | domains folded before hashing (same mailbox = one account, one ban) |
| `AUTH_CODE_TTL_S` | `600` | code lifetime |
| `AUTH_RESEND_S` | `60` | resend cooldown per address |
| `AUTH_MAX_SENDS_EMAIL_H` / `AUTH_MAX_SENDS_IP_H` | `5` / `20` | codes per hour |
| `AUTH_MAX_ATTEMPTS_CODE` | `5` | tries per code |
| `AUTH_MAX_FAILS_EMAIL_H` / `AUTH_MAX_FAILS_IP_H` | `10` / `30` | wrong codes per hour before lockout |
| `SESSION_DAYS` | `30` | session lifetime |
| `AUTH_DEV_ECHO` | `0` | dev only: put the code in the `auth` reply |
| `SIGNUP_COMPACT` | `0` | sign-up consent shown as a three-bullet summary with the full text one tap away; what is recorded as consent does not change (`features.signupCompact`, sent only while sign-in is available) |
| `MAIL_MODE` | `dev` | `dev` or `smtp` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_HELO`, `SMTP_REQUIRE_TLS`, `SMTP_TIMEOUT_MS`, `SMTP_TLS_INSECURE`, `MAIL_SUBJECT` | port 587, `SECURE=0`, `REQUIRE_TLS=1` | SMTP; `SECURE=1` = implicit TLS (465); `REQUIRE_TLS=0` only for a local test relay; `SMTP_TLS_INSECURE=1` skips certificate checks (tests only) |
| `CHAT_RETENTION_DAYS` | `30` | chat log and reports |
| `CHAT_RATE_BURST` / `CHAT_RATE_PER_S` | `5` / `0.5` | per-account line rate |
| `CHAT_DUP_WINDOW_S` | `30` | duplicate window |
| `CHAT_FLOOD_MUTE_AFTER` / `CHAT_FLOOD_MUTE_MIN` | `10` / `10` | automatic flood mute |
| `CHAT_REPORTS_PER_HOUR` | `10` | reports per account/IP |
| `CHAT_HISTORY` | `50` | history length |
| `CHAT_SETTINGS_POLL_MS` | `2000` | admin switch/ban poll |
| `CHAT_WORDLIST` | `server/lists/blocked-words.txt` | filter list |
| `AMBIENT` | `1` | ambient players (server/ambient; A1's simulation) |
| `AMBIENT_CHAT` | `1` | their chat lines (`features.stream`); also `cli.js stream on\|off\|default` at runtime |
| `AMBIENT_WEATHER` | `1` | the server's own Open-Meteo reading every 15 min (`0`: no reading, so no weather lines and no weather for clients) |
| `AMBIENT_SEED` | random | seeds the talk scheduler too (reproducible runs) |

## 5. What is stored, and why

| Table | Content | Kept |
|---|---|---|
| `accounts` | `pid`, HMAC of the canonical address, generated name, created/last seen, **hash of last IP** (for "ban the IP of this account"), PM setting, self-mute, accepted terms version and time (`terms_version`, `terms_ts`), `deleted` (set only on a deletion mark, §12) | until the account is deleted (§12: "Delete my account" or `cli.js delete-account`); a deletion mark while a mute or ban is active |
| `sessions` | SHA-256 of the token, `pid`, expiry | until expiry/logout |
| `codes` | HMAC of the code, expiry, attempts | until used/expired (+ hourly purge) |
| `counters` | rate counters keyed by address hash or IP hash | 2 days |
| `blocks` | owner `pid`, blocked `pid`, `ambient` (1 = the blocked pid is an ambient player) | until unblocked |
| `messages` | id, time, channel, sender `pid` and name, receiver `pid` (PM), relayed text, flags, `ambient` (1 = an ambient player's written line, flag `ambient`) | `CHAT_RETENTION_DAYS` |
| `reports` | reporter `pid`/IP hash, target `pid`/IP hash/name, message id, reason, note, context lines, `ambient` (1 = about an ambient player; no target IP) | `CHAT_RETENTION_DAYS` (also when unresolved) |
| `sanctions` | mute/ban/ipban, key (`pid` or IP hash), until, reason | lifted/expired ones purged after the retention period |
| `audit` | admin actions (who ran which command) | 365 days |

The e-mail address is needed by exactly one function, `mailer.sendCode()` (to deliver the code), and only in memory
for that call. The server log never prints a full address (dev mail prints `j***@unr.edu` and the code). IP addresses
are stored only as HMACs (IPv6 reduced to its /64 first). `+tags` are dropped from the local part before hashing, so
`netid+x@unr.edu` cannot create a second account.

## 6. Moderation tool

```
node server/admin/cli.js help
node server/admin/cli.js reports            # open reports
node server/admin/cli.js show 12            # context lines (the reported line marked >>)
node server/admin/cli.js mute <pid> 2h "spam"
node server/admin/cli.js ban <pid> perm "slurs"      # kicked within 2 s, sessions deleted, sign-in refused
node server/admin/cli.js ban-ip --report 12 7d       # or: ban-ip 203.0.113.9 7d, ban-ip --pid <pid> perm
node server/admin/cli.js unban <pid>; node server/admin/cli.js unban-ip --pid <pid>
node server/admin/cli.js chat off           # everyone, now
node server/admin/cli.js log --pid <pid> --limit 100   # --limit: whole number 1..1000 (else exit 2)
node server/admin/cli.js purge              # retention purge now (or: purge 7)
```
Text printed by the CLI has control characters replaced, so a chat line cannot inject terminal escape sequences.

## 7. Which university e-mail domains (sign-in allow-list)

Default: `unr.edu` and `nevada.unr.edu`, exact match, with `nevada.unr.edu` folded to `unr.edu` for the account key.
Research and sources: `docs/HOSTING.md` §7 (read 2026-12-01), confirmed independently by S2's own check the same day:

- `unr.edu`: primary address of all students and employees (`netid@unr.edu`, Microsoft 365).
  https://unr.teamdynamix.com/TDClient/2684/Portal/KB/ArticleDet?ID=117055 ("enter your NetID@unr.edu email address";
  "By default, all UNR employees will get the standard netid@unr.edu email address");
  https://www.unr.edu/administrative-manual/2000-2999-personnel/2005-university-email-requirement-for-employees
- `nevada.unr.edu`: students enrolled before Fall 2024 keep it as an alias of the same mailbox.
  https://library.unr.edu/help/troubleshooting/technology-updates ;
  https://unr.teamdynamix.com/TDClient/2684/Portal/KB/PrintArticle?ID=116978 ("active students who were enrolled prior
  to Fall 2024 who will have their @nevada.unr.edu")
- `med.unr.edu`, `asun.unr.edu` and other department domains exist as aliases (same KB 117055); not in the default list
  (add with `AUTH_ALLOWED_DOMAINS` if wanted). Alumni domains, `nevada.edu`, `unr.nevada.edu`: not confirmed, not allowed.
- Re-check before launch: the alias situation changed in 2024-2026.

## 8. Missing before a public launch (owner's list; nothing here is drafted as final text)

1. **Terms of use** (what is allowed, consequences, that the service may end) and a **privacy notice** (what §5 stores,
   retention, who can read the logs, how to ask for deletion). mmo2: DRAFTS in `docs/chat/TERMS-DRAFT.md` and
   `docs/chat/PRIVACY-DRAFT.md`, shown in the sign-in dialog before any code (§12). Can reads and approves them first.
2. **Age line**: the audience may include people under 18 (and COPPA applies under 13). mmo2: the line is "I am 18 or
   older." (a box the player ticks; the server needs it with the code request). UNR addresses alone do not prove age.
3. **Who moderates and when**: named people with server access, response time for reports, an off-hours rule (e.g. chat
   switched off automatically outside staffed hours, which the CLI `chat off` supports by cron), and an escalation path
   for threats or self-harm (a crisis-line text the owner approves; nothing auto-generated).
4. **Use of the university name**: whether UNR permits a site with its name hosting student chat at all.
5. **Real mail delivery**: an SMTP provider/sender domain (SPF/DKIM), its cost and its terms; the code mail text.
   mmo2: `docs/chat/MAIL-SETUP.md` (Brevo's SMTP relay, the environment lines, the DNS records, the mail text as a draft);
   SMTP retries a 4xx twice within 20 s and never retries a 5xx (`server/chat/mail.test.js`). No account exists yet.
6. **Account deletion / data export** command and process. Deletion is built (mmo2, §12; a ban or mute survives it). Data export is not built. Since wave 2 deletion also removes the account's hunt record (`hunt.sqlite`, §12).
7. **Word list review** by someone who knows current campus slang; general profanity policy (not filtered now);
   languages other than English (the list is English only).
8. **Backups and access control** for `chat.sqlite` and `secret.key` (who can read logs; see `docs/HOSTING.md`).
9. **Rate-limit tuning** with real traffic, and a decision on whether new accounts get a probation period
   (e.g. near-only for the first day).
10. **Image/HTML in the client**: keep rendering text nodes only (`textContent`/`fillText`); a review of the client chat
    panel (UI, C1) against that rule.

Integration notes (for the lead / S1): S2 sets `conn.account = {id, pid, displayName}` and `conn.name` in `onHello`;
core currently overwrites `conn.name` with a fresh guest name, so a signed-in player's avatar label differs from the
name in their chat lines until core uses `conn.account.displayName` (requested). An optional `hub.rename(conn, name)`
is called on sign-in mid-session if core provides it.

Known limits of the current build: `auth_start` answers `banned` for an address whose account is banned (reveals
that ban to whoever types that address; accepted so no code mail goes to banned accounts; each such answer costs the
asking IP one code request, so the 20/hour limit bounds the probing); the filter is a list, not a classifier (misses new slang, cannot judge context, masks
"chink in the armor"); phone numbers written as words are not caught; a person with many university addresses (alias
domains if added) can hold several accounts; anyone who can fail sign-in for an address 10 times can lock that address
for an hour (accepted trade-off against code guessing); dates written with 7+ digits (`2026-12-01`) are stripped as numbers.

## 9. Abuse cases tested

Run: `node --test 'server/chat/*.test.js'` (2026-12-01, Node 24.22.3): **44 tests, 44 pass, 0 fail, 3.4 s**.
Files: `security.test.js` (14, regression tests for the cross-family security review, table below), `chat.test.js` (21, fake hub from `testkit.js`), `e2e.test.js` (2, S1's real server over WebSockets on
127.0.0.1 with the admin CLI as a separate process), `mail.test.js` (5, fake SMTP server on 127.0.0.1, STARTTLS with a
throw-away self-signed certificate), `admin.test.js` (2). Note: `node --test server/` (directory form) runs
`server/index.js` instead of searching for tests on Node 24; use the glob `"server/**/*.test.js"`.

| Case | Expected | Result |
|---|---|---|
| Any S2 message while switches are off | `err disabled`, no code mailed | pass |
| Runtime switch on/off via settings table, banner on re-enable | features broadcast, banner | pass |
| HTML/script in chat and PM text | relayed and stored byte-for-byte as a string | pass |
| Guest sends chat | `auth_required`; guests receive no free text | pass |
| Flood | 5 accepted, then `rate`; 10 refusals in a minute → auto-mute 10 min | pass |
| Duplicates incl. case/space/look-alike variants | `duplicate` within 30 s | pass |
| Oversized text (201 chars, 5000 chars), zero-width padding, invisible-only, non-string | `too_long` / counted after normalisation / `empty` / `invalid` | pass |
| Bidi override, control characters, newlines | stripped / collapsed | pass |
| Filter bypass: full-width, Cyrillic look-alikes, leet, dotted, spaced, zero-width inside, math letters, repeats, phrases | masked with `*` | pass |
| Harmless words near list entries (cocktail, analysis, Scunthorpe, assassin, spices, cum laude, Bob's) | unchanged | pass |
| Links (scheme, www, `discord.gg`, `evil . com`, `evil dot com`, full-width), e-mail, handles, phone numbers (incl. full-width digits) | stripped | pass |
| Code guessing | 5 tries kill a code; 10 fails/hour lock the address (even with the right code); 30 fails/hour lock the IP; expiry after 10 min; resend cooldown | pass |
| Code request spraying from one IP | 21st request in an hour refused | pass |
| Domain tricks (`unr.edu.evil.com`, `evilunr.edu`, `med.unr.edu`, `+tag@`, `<script>@unr.edu`) | refused | pass |
| Address not stored; aliases/+tags/case = one account; token stored hashed | no address fragment in any table | pass |
| PM to someone who blocked you | `pm_refused` (same code as unknown/"nobody"), nothing delivered | pass |
| PM with receiver preference "nobody" | `pm_refused` | pass |
| Blocked user in campus chat and history | not delivered / filtered | pass |
| Banned IP (IPv4, IPv4-mapped IPv6, IPv6 /64) | hello refused `banned`; live connection kicked after the poll | pass |
| Banned account | token refused at hello, sign-in refused, live connection kicked on next message | pass |
| Admin mute | `muted` with `until` | pass |
| Report on message / player | stored with 20 seen lines + 20 conversation lines, target IP hash; invalid reports refused; 10/hour | pass |
| Malformed fields (objects, arrays, huge strings, `__proto__`) | `err`/`auth error`, never a throw or stack | pass |
| Retention purge | lines and reports older than 30 days deleted | pass |
| End to end over WebSockets (S1 core + S2) | sign-in with dev code, campus line with `<script>` arrives as text, PM, token reconnect, report visible in `cli reports`/`show`, `cli chat off` broadcast within 2 s and enforced, account ban closes both sockets (4002) and deletes sessions, IP ban closes live socket and refuses the next hello | pass |
| SMTP | plain server without STARTTLS refused before AUTH (no credentials in clear); STARTTLS upgrade then AUTH PLAIN/DATA; self-signed cert rejected by default; CRLF/`>` in recipient refused; dot-stuffing; unreachable server errors without secrets | pass |
| Terminal escapes in stored names/text/notes printed by the admin CLI | control characters replaced with `?` | pass |
| Admin CLI arguments (bad pid, bad duration, bad IP, unknown command) | exit code 2, nothing written; every action in `audit` | pass |

| mmo2: code request or code without the terms version or the age line, with an old version, with `age:'yes'` | `terms`, no code mailed | pass |
| mmo2: an account without the current terms writes (campus or PM) | `terms_required`, nothing delivered; `terms_accept` with a wrong version `invalid`, with the right one stores it | pass |
| mmo2: delete my account without `confirm`, as a guest | `invalid` / `auth_required` | pass |
| mmo2: delete my account; old token; same address again | rows gone (account, sessions, blocks both ways, lines and PMs sent or received, pid on filed reports); every tab `signed_out`; token dead; a new pid | pass |
| mmo2: delete while muted or banned | a mark stays; the mute holds on the same pid after signing in again; a banned address stays `banned` | pass |
| mmo2: `cli.js delete-account` without `--yes`, twice | exit 2 / `no such account`; the live connection is signed out on the next poll, other accounts untouched | pass |
| mmo2: report on a line and from the person menu (`playerId`) | stored, listed by `cli.js reports`, context shown by `show` | pass |
| mmo2: SMTP 4xx at any step then success; 5xx; three 4xx; a 535 at AUTH | one mail; no retry; gives up after 3; no password or its base64 in the error | pass |
| mmo2 review: the tool deletes A, then B deletes itself before the poll | A signed out at once (every session checked), the poll changes nothing | pass |
| mmo2 review: a muted account deleted, signed in again before the poll | old sessions dropped, the new one stays, the mute holds | pass |
| mmo2 review: a deleted account's campus line, then another viewer reports someone else | the deleted line is not in the report's context | pass |
| mmo2 review: a mark after its ban ends; a muted mark after the mute ends | retired by the purge (row and blocks of it) / at the next sign-in; a new account | pass |
| mmo2 review: PM by live id with `ref`; two players with one name; another tab's echo; a reused id | `ref` only to the sending socket; each thread binds to its own account; nothing sent to a reused id | pass |
| mmo2 review: early 4xx, then a silent server, 1800 ms cap | two attempts, ends inside the cap | pass |
| wave 2 (#176-2): a guest blocks someone, signs in, then signs out / is signed out with another tab / is deleted by the tool / deletes itself | `{t:'blocked', ids}` with the connection's guest blocks right after every `signed_out` (`wave2.test.js` "#176-2: own sign-out, ...") | pass |
| wave 2 (#176-3): a ban written by the tool just before sign-in takes the write lock, on a deletion mark | `banned`, the mark untouched, no session (`wave2.test.js` "#176-3: a ban written just before ...") | pass |
| wave 2 (#176-3): the tool tries to ban while a sign-in (normal or on a mark) holds the lock | the ban cannot land inside; it lands after and deletes the new session; the socket is kicked (`wave2.test.js` "#176-3: eligibility and the session are one write ...") | pass |
| wave 2 (#176-4): the tool deletes an account while its campus line, PM, `pm_pref`, `mute_self`, `terms_accept`, block or report is in flight; a PM's receiver deleted after the sender's checks; the sender's session revoked meanwhile | nothing stored under the deleted pid or on its mark, nothing delivered, no PM row against a deleted receiver (`pm_refused`), the socket becomes a guest (`wave2.test.js` "#176-4: ...", eight tests) | pass |
| wave 2: a server without `server/chat` gets `terms_accept` / `account_delete` | `err disabled`, not a protocol violation (`wave2.test.js` "without the chat module ...") | pass |
| wave 2: deleting an account (player or tool) with a hunt record | the holder, every row under it, the guest bags merged into it go; the standing no longer lists it; the tool prints counts per table, no contents (`server/hunt/forget.test.js` "I1/I5", "I4") | pass |
| wave 2: deleting an account excluded from the hunt; banned and excluded | a mark and a stripped hunt row stay; the same address returns as the same, still excluded pid; retired only after `hunt-include` and a purge (`forget.test.js` "I2 ...", three tests; `wave2.test.js` "deletion with a hold ...") | pass |
| wave 2: the chat half of a deletion committed, the hunt half never ran (crash, or an older tool) | forgotten at server start, on the hourly purge, or on the next poll for a deletion while the server runs; orphan rows removed; holders older than the chat file's accounts and unmerged guest bags kept (`forget.test.js` "I3 ...", "I3/I4 ...") | pass |

### 9.1 Security review fixes (2026-12-01)

A cross-family security review rejected the first version of this module. Each finding below has a regression test in
`server/chat/security.test.js`. Before the fix, each test failed against the old code (the ReDoS tests hung). After
the fix, they all pass. The reviewer's own scripts (`test4`–`test8`) pass on the fixed code.

| # | Finding | Fix | Test |
|---|---|---|---|
| 1 | CRITICAL ReDoS: the inflection suffix `(?:s\|z\|ed\|er\|ers\|ing)*` was ambiguous (`ers` = `er`+`s`); a filtered word plus k × `ers` plus one wrong letter took O(2^k) steps (an 81-character line froze the server 4.5 s) | one optional suffix `(?:s\|z\|ed\|ers?\|ings?)?`; runs of a letter collapsed (`o+o+` → `o{2,}`); no `s+s*` | > 500 adversarial 200-character lines, each < 5 ms (worst measured ≈ 1.4 ms); reviewer's live 81-character line: `/health` answered in 2 ms |
| 4 | HIGH: a report with A's `msgId` and unrelated B's `playerId` stored B's IP hash next to A's name, so `ban-ip --report` banned B | ids must name one account (`invalid` otherwise); IP hash only from that account | framing combinations refused, nothing stored; every accepted form stores A's IP hash |
| 5 | SMTP AUTH LOGIN put base64 user/password into the Error text (and the auth log) | fixed step labels for credential lines | 535 at user, password and AUTH PLAIN: error contains neither the secret nor its base64 |
| 6 | `auth_logout` left other sockets using the same token signed in | every live connection with that token is signed out | second tab gets `signed_out`, then `auth_required` |
| 7 | the per-connection line buffer survived logout/sign-in, so account 1's PMs went into account 2's reports; third-party PMs went into campus reports | buffer cleared on detach and on attaching another account; PMs only when with the reported account | context checked for both leaks |
| 8 | variation selectors (`evil.c︀om`, `7︀7︀5…`) and one-letter domains (`x.com`, `t.me`) bypassed link/phone stripping | selectors removed in normalisation; one-letter names allowed before a TLD | bypass strings stripped; `a.m`, `e.g.`, `U.S.`, `Mr. Smith` untouched |
| 9 | STARTTLS: bytes sent before the handshake stayed in the read buffer and were later read as TLS replies | non-empty buffer after `220` aborts; buffers reset before reading on TLS | injected `250` after `220 go` → error |
| 10 | an empty PM answered `pm_refused` for a blocker and `empty` otherwise (block oracle) | text checks (mute, rate, empty, too long, duplicate) run before any receiver check | the same code for open, blocking and "nobody" receivers |
| 11 | guests could report campus `msgId`s and probe ids; logout gave a fresh report quota | `msgId`/`pid` need an account; quota per IP and per account; `not_found` counts; `pid` must exist | guest refused; 10 `not_found` then `rate`; a new account on the same IP is still `rate` |
| 13 | `chat.sqlite` created 0644 | `DATA_DIR` 0700, database and `-wal`/`-shm` 0600 | modes checked under umask 022 |
| 15 | `cli.js --limit` accepted 0, negatives, NaN | whole number 1..1000, else exit 2 | `0 -5 abc 1001 1.5 1e3` → 2 |
| — | per-account rate/duplicate/flood maps never shrank | hourly job drops entries of accounts with no live connection | offline account's entries gone after purge |
| — | relative `DATA_DIR` resolved against the cwd in the CLI, the repo root in the server (two databases) | `store.js` resolves like `server/core/config.js` | `dataDir` checks |
| — | probes of a banned address were free | they count against the IP's code-request quota | 20 `banned`, then `rate` |


### 9.2 Final review follow-ups (2026-12-01, after the Grok review of 02f3d0f)
- Link stripping also catches ideographic full stops (`evil。com`), `.zip` / `.mov` / `.onion`, and look-alike letters in a
  spelled-out "dot" (matching runs on a copy with confusable letters folded to ASCII).
- `ws` upgraded to 8.23.1 (GHSA-96hv-2xvq-fx4p, GHSA-58qx-3vcg-4xpx; neither was reachable with this configuration).
- Presence logs no longer contain raw IP addresses (short per-process keyed hash).

## 10. Launch: ambient players and the chat that moves (A2, 2026-12-01)

Owner's call (`docs/LAUNCH.md`): the campus must not feel empty, and the chat keeps moving, while free text and
PMs stay **off** in public. Ambient players are simulated by the server (`server/ambient/sim`, A1). Their lines are
**written by people, not generated**: templates in `server/ambient/corpus/*.json` with slots filled from the live
world (`server/ambient/talk`). The About panel says that some people on campus are simulated; nothing marks which.

**What changed**

| Area | Before (M2) | Now |
|---|---|---|
| Who receives campus lines | signed-in accounts | ambient lines: everyone online, guests included; real accounts' free text: still only signed-in accounts (guests never receive a real person's free text) |
| Nearby | signed-in within 40 m | ambient Nearby lines: everyone within `NEARBY_CHAT_RADIUS` (40 m) of the ambient speaker, only when someone is there (otherwise not sent and not stored) |
| `features` | `{chat, pm}` | `{chat, pm, stream}`. `stream` = `AMBIENT_CHAT` (or the `stream_override` setting) and ambient players running |
| History | signed-in, `chat` on | `history {ch:'campus'}` also with only `stream` on, for guests too: the last 50 **ambient** campus lines; real lines only to accounts while `chat` is on |
| Block | accounts, stored | accounts: stored as before, `ambient` = 1 when the target is an ambient player. Guests (while `stream` is on): kept on that connection only, nothing stored; filters ambient lines and history for that connection. `block`/`unblock {playerId}` answers `{t:'blocked', ids}` for any player: an account's `pid`, an ambient player's `pid`, or for a guest player a random per-connection `pid` of the same form (never stored as an account, gone when it leaves), so the answer does not tell a guest from an ambient player (launch review, Neon H2) |
| Report | message/account: signed-in only | also a guest may report a line it was shown (`msgId` must be one of the last 20 lines delivered to that connection, live or in `history`, else `not_found`), or any player by `playerId`. A `pid` report still needs an account; a live guest's per-connection `pid` is found like an ambient player's (stored without a target pid, with that guest's IP hash). Reports about ambient players are stored with `ambient` = 1, no target IP |
| Session token while `chat` and `pm` are off | — | a valid token in `hello` is not attached: the visitor plays as a guest, nothing is sent about it and the account is not touched (no `last_seen`, no blocks or self-mute written). The token is kept and attached (`auth signed_in`) when `chat` or `pm` comes back on (Neon L3). A banned account's token is still refused at `hello` |
| PM to an ambient player | n/a | the same `pm_refused` a player with PM preference "nobody" gives (no account row exists), so a sender cannot tell. With `PM_ENABLED=0`: `disabled` for everyone |
| Sign-in | with `chat` or `pm` | unchanged: **not** opened by `stream` (no sign-in while free text and PMs are off) |
| Self-mute | hides others' lines | also hides ambient lines |

**Nothing differs for clients.** An ambient line is `{t:'chat', ch, id, from:{id, pid, name}, text, ts}` like a
real one: ids come from the same message table, `pid` is a random 12-character id in the account alphabet, the history
row has no extra field. The difference exists only on the server: `messages.ambient`, the log line
`{"ev":"chat","ambient":true,"ch":..,"id":..,"tpl":<template id>,"n":<recipients>}` (real lines log
`{"ev":"chat","ambient":false,"ch":..,"id":..}`, no text in either), `reports.ambient`, `blocks.ambient`, and
`cli.js log --ambient|--real`, `[ambient]` markers in `cli.js reports`, `show`, `log`.

**What is stored about ambient lines:** the rendered text, the time, the channel and the ambient player's `pid` and
name in `messages` (ambient = 1, flag `ambient`), deleted with the rest after `CHAT_RETENTION_DAYS`. Nothing about who
received a line is stored. The template id appears only in the server log. Guests' blocks are not stored. The server
fetches the Reno weather from `api.open-meteo.com` every 15 minutes (the only outside request it makes; no user data in it)
and relays the reading to clients (`welcome.weather`, `{t:'weather'}`), so browsers make no third-party request.

**Voice and truth rules (enforced by code, checked by `node server/ambient/talk/lint.mjs`):**
- Lists: `server/lists/ambient-voice.txt` (identity claims, politics, religion, dating, alcohol and drugs, profanity
  and insults, medical and crisis talk, grades and named courses, prices/rules/events/schedules), `server/lists/real-people.txt`
  (none allowed), the M2 word filter, plus patterns for course codes, prices, clock times, dates, links, non-English
  characters. Our own names (landmarks, banners, classes, campus place names that pass the place filter) are masked
  first, so "Morrill Hall" or "College of Liberal Arts" pass while "morrill" alone does not. A line that fails is never used.
- Slots are filled only from the world at that moment: `{here}`, `{dest}`, `{discovery}` from the speaker, `{place}`
  from `sim.places()` through a place filter (no businesses, bars, cantinas, churches, clinics, homes, Greek-letter or
  fraternity/sorority houses; never the names in `server/lists/chat-place-exclude.txt`: buildings named after
  politicians, memorials, artworks; spoken forms from `server/lists/chat-place-names.txt`, e.g. "John Mackay" is said
  "the Mackay statue"), `{weather}`/`{temp}` only with a reading that matches `when.weather` (no reading, no
  weather line), `{mount}` only while riding. Weather talk without `when.weather` is refused. A final guard drops any
  rendered line with a non-ASCII letter or a drinking-place/Greek-house word.
- Lines that answer an action (`when.reply`) are spoken only as an answer to a real player's emote or phrase within
  12 m; goodbyes (`when.leaving`) only by an ambient player that is about to leave (sim event `leaving`, 5–60 s ahead);
  group talk (`when.speaker.group`) only by a player in a group; level-up talk only by a speaker whose level is within
  `when.speaker.level` (minimum 2); a line saying what the speaker does comes with that emote. An ambient player that
  announced its departure starts and answers nothing else.
- Never a claim to be human and never an answer about what the speaker is (identity list; the corpus has no such lines).
- Repeats: the same rendered text never twice within 6 h, the same template not within 75 min. Pace: ~3–6 campus
  lines per minute by day, ~1–2 at night, never more than 2.5 min of campus silence.
- Reactions: a real player's wave/emote/phrase within 12 m is sometimes answered (emote, preset phrase or a
  `when.reply` line) after 1.5–6 s. Limits (launch review, Neon M3): once per visitor address per minute (the per-address
  cap key: an IPv4 address or an IPv6 /64, so many tabs count once), once per ambient player per 20 s, at most 12
  answers a minute campus-wide; a written answer at most once per address per 10 min and twice per 10 min campus-wide,
  so the `when.reply` lines (75 min template repeat) are never used up. With the stream off nothing is answered.
- Turning: a solo standing ambient player near a real player's emote turns toward them only sometimes (45%), after
  0.2–1.2 s, over 0.3–0.8 s, not exactly at them (±0.15 rad), and not again for 10–20 s (Neon L1).

**Moderation of ambient lines:** an ambient line that should not have been said is a corpus bug. `cli.js reports` marks
such reports `[ambient]`. `cli.js show` tells the moderator there is nothing to sanction, and the template id is in the
server log (`"tpl"`) at that message id. Fix or delete the template in `server/ambient/corpus/` and re-run the lint.
`cli.js stream off` stops all ambient lines within 2 s, with no restart: exchange turns, reactions and goodbyes already
queued are dropped with their emotes (Neon L4).

**Known limits:** while free text is off, every line in the chat panel comes from an ambient player, so an observant
visitor can infer that the speakers are simulated (the About panel says some people are). Block, unblock, report and
PM by `playerId` answer the same for a real guest and an ambient player (checked by `server/chat/launch.test.js`).
Entity ids are drawn at random (u16) and snapshot/join order is shuffled every tick, so neither separates them either
(`server/core/order.test.js`). The lists catch words, not meaning: the corpus is also read in full by a reviewer from
another model family (brief).

## 11. Hunt: sign-in without chat, the season and its standing (HS, 2026-12-01)

Code: `server/hunt/`, hooks in `server/core/hub.js` and `server/chat/index.js`, `server/admin/cli.js hunt-*`.
Contract: `docs/HUNT.md`; wire: `docs/PROTOCOL.md` "Hunt additions". The standing may one day carry something of value
for one real student, so every rule below is enforced on the server and tested against a lying client.

### 11.1 Sign-in without chat (`AUTH_ENABLED`)

`AUTH_ENABLED=1` (default `0`) allows `auth_start`, `auth_code` and `auth_logout` while chat and PMs stay off;
`features.auth` tells the client. Sign-in is the same six-digit code as §1 (same limits, same allow-list). Free text,
PMs, history and reports keep their own switches. With the default `AUTH_ENABLED=0` and chat and PMs off, `auth_*`
answer `disabled` (test: `hunt.test.js` "default env"). A session token sent in `hello` while sign-in is off is held,
not attached (as before), and attached when sign-in comes on.

### 11.2 What the server decides

fix/hunt-flags: with no season active, a failed rise, fall or air check below flags the pickup and withdraws nothing; inside-solid, underground, teleports and the speed budget refuse as before; a season keeps every foul (`docs/hunt/FLAGS.md`).

| rule | how |
|---|---|
| where things are | `server/hunt/spots.js` from a seed and `public/data`; never sent as a table. In a season the seed is private: 32 random bytes made at the season's first start, kept in `hunt.sqlite` (`seasons`), never logged (`hunt_ready` says only `seedFrom`), reused after a restart; `HUNT_SEED` overrides it; the documented `unr-hunt-1` is only for the free hunt without a season (test: `integrity.test.js` "private random seed"). Placement draws from HMAC-SHA256 keyed by the **whole** seed in counter mode, so recovering the layout from the finds a player sees means recovering the 256-bit seed (HF2, review N1: the 32-bit FNV + mulberry32 state was brute-forced from the five Quad pieces in 10.9 s; test: `spots.test.js` "seeds that share a 32-bit hash"). No find is placed in a client landmark solid (`server/hunt/landmark-solids.json`, generated from `src/landmarks`; before, one random seed in four put one there; test: "random 256-bit seeds"). The file must be there, well formed (`{v: 1, solids: [...]}`, every entry a polygon of ≥ 3 points or a cylinder, with `y0 ≤ y1`) and non-empty: otherwise the hunt does not open, `hunt_error {where:'assets', reason}` is logged (`solids_missing`, `solids_malformed`, `solids_empty`) and the rest of the server runs (HF3, review Codex 5: a damaged file silently changed the placement; tests: `review3.test.js` "landmark-solids") |
| one scoring connection | an account (or a guest bag) has one scoring connection: the one that attached most recently. Only it gets finds and may pick; other tabs read the bag and the standing, their picks answer `tab`. Taking the lease over on a live tab is a jump (below), so two tabs cannot score two places (test: "two tabs of one account") |
| what a client may see | only spots available to its holder within 40 m of the **accepted** position (after the movement clamp), under random per-connection tokens; only on the scoring connection; only once it is cleared by the travel rule (below), so a spawn or a teleport shows nothing at once; at most 8 guest connections per address (`HUNT_GUESTS_PER_IP`) get finds |
| travel rule | after a jump every token is withdrawn; finds and picks need ≥ 20 m **net** (straight line) from the jump point **and** ≥ 1.5 s. A zig-zag on the spot does not count (test: "zig-zag on the spot"). Jumps: a connection's first state, an accepted teleport, a lease handoff, and every failed path check (below). So a pick scores, and a find is sent at all, only when the accepted path since the connection's last jump anchor is one a body can take: every failure makes a new anchor, and the travel rule starts again from it. Tests: "zig-zag on the spot", `review4.test.js` |
| path validity (HF4, review R1) | `server/hunt/vertical.js` judges every accepted state, and the segment from the previous one, against the solid world the client collides with (`server/hunt/geometry.js`: the terrain; every landmark collider, `landmark-solids.json`, the stadium included; every generic building collider, the footprint from base − 2 m to the eave or half way up a pitched roof, as `src/engine/engine.js` adds them, minus the one the stadium drops; checked against the client by `review4.test.js` "building colliders"). The floor under a player is the highest top at or just below the feet (0.3 m), or the terrain: every landmark step, terrace and stand row is a floor with no per-landmark list, and a roof over a walkway is not. The checks, with the controller's own numbers (`src/player/controller.js`: jump 7.4 m/s, g 24 m/s², so 1.14 m; step 0.55 m): **INSIDE-SOLID** a state more than 0.3 m inside a footprint with the feet more than 0.5 m below its top and the body reaching its bottom, or a segment through a solid the body could pass neither over (top more than a jump plus a step, 1.99 m, above the higher end) nor under; **UNDERGROUND** feet more than 0.5 m below the terrain; **UNSUPPORTED-RISE** feet higher above the last state that stood on a floor (the support) than a jump onto a ledge allows (1.99 m), less and less once the jump must be coming down (gravity from the apex, after 0.6 s of network slack); climbing is explained only by the floor rising along the way (at most 0.7 × the distance + 0.6 m, over a floor profile with no rise higher than 1.99 m: the stand rows and stairs, not the stand's back wall); one state crossing more than 12 m over a floor more than 1.99 m below both its ends would have flown, the same; **FAST-FALL** lower than gravity brings a body from the support in the time since (0.5 s and 1 m of slack), wherever it is, under the surface included. A support is a state on a floor (within 0.7 m above it), never one inside a solid or underground (review R1: an underground state reset the support, so -4.5 m per 100 ms three times passed). An anchor's support is the spawn floor under it (the terrain, or a top within 0.6 m of it: where the client places a player), never the anchor's own height: a place reached by a foul (the top row after an elevator, a teleport landing on a roof) is not a support, every state up there fails again, until the player comes down. The air rule: more than 2 s **in all** more than 2.5 m above the floor since the last jump (the gap after an airborne state counted as air) withdraws the finds and the landing is a jump; reset only by 1 s continuously **on** a floor (within 0.7 m, review R4: 1.3 s at +2.2 m reset it). Before HF4 (HF2) these were thresholds against terrain and the stadium port only: a 0.7 m step into the stand's back wall, a +2.8 m/s elevator, an underground drop and a +2.3 m skim took 6/6 feathers with no flag (review R1). **HF5** (reviews N4-1, N4-5, N4-6, N4-7, Codex 6): the support is **earned, never granted**: every anchor (spawn, teleport landing, foul, lease handoff, sign-in) has its support and its reachable floor at the spawn floor under it, and the floor that explains a climb is followed sample by sample from the last supported floor, each sample standing at most on a top 1.99 m above the previous one's reachable floor, never on a top found at the target's height (before: spawning on the top row and one 16 m step along it promoted the support and took 6/6 feathers with no flag; the 0.3 m skin of the stand's back wall climbed it in one step); the support is the floor's height, not the feet's, and a state on a floor counts at the floor's height, so no sheer ledge over 1.99 m is climbable (before: +0.69 m hover plus FLOOR_TOL climbed 3.15 m); a state is on a floor within 0.5 m of it; in the air the feet may be at most 1.44 m above the support (1.99 m only when landing on a ledge), and more than 0.7 m above it for at most 1.2 s in all until it is back within 0.5 m (before: 32 s at +0.69/+2.49 m); a flight over a floor more than 1.99 m down is bounded by its horizontal distance too (the time at 18 m/s that distance needs, against the same arc, so network delays cannot stretch it: ~11.8 m level in the air, ~12.9 m to a landing at the same height, and a landing after the arc is spent at most 0.3 m above the support; before: five 10.3 m steps flew 51 m and landed 1.73 m higher); the jump arc runs from the **latest plausible takeoff** (when the state before stood on a floor, this state's time less the time a jump takes to reach this height: before, a pause before a jump dated it back and an honest jump failed at its apex, review N4-5 and Codex 6); a segment through a solid after a reporting gap (> 150 ms) is no foul when a path round it, one turn, fits in 18 m/s × the gap + 1 m (Codex 6: a run round a pillar sampled at its ends); the skin is 0.3 m or a quarter of a solid's thickness, so every solid has a core of at least half its thickness (≥ 0.16 m shipped; before, 94 landmark solids thinner than 0.6 m had no inside), touching solids count as one (a point in one footprint whose eight neighbours 0.3 m away are all in solids of that height band: the seams between stand rows are not corridors), and segments are sampled finer than the thinnest core near them; the spawn floor is exactly `Controller.place` (one query to the terrain + 0.6 m; before up to 0.44 m off); a failed check is a `foul` jump in the path log, never `AIRBORNE` (review N4-8). Tests: `review5.test.js` (N4-1 to N4-8 and Codex 6, each failing on 824b1f6; honest play with the controller: jumps onto a 1.6 m box, 6 s of bunny hops, a bike off a 4 m ledge, the stationary Quad jump reported sparsely, a pillar run dense and sparse, the measured limits). Tests: `review4.test.js` (R1 exactly, honest play crossing the Quad on foot, at a run with jumps, on a bike and a horse with every client collider, Lawlor's staircases and terrace, the Knowledge Center arcade steps; a wall between two states, underground, a fast fall, a hover), `vertical.test.js` (walk, run, bike, horse up the stand aisle, hopping down the rows, falling off the stand end: no foul), `review2.test.js` (the elevator, the -12.8 m drop, the skim, the 4 s hover). **HF6** (reviews N5-1, N5-6, Codex 7 B2): **no altitude is carried that the body has not held** (before: the arc was clamped at the support's level, so a body 0.6-1.95 m over the ground, never standing, kept a support 13 m higher as long as it liked: a glide down from the 48 m north-campus bank popped up the stadium's sheer 11.9 m north end and took 3/3 west feathers with no foul; a 500 m skim over a chasm at 1.95 m; a sheer 3.0 m wall; five "unreachable" roofs). A state more than 0.5 m above the floor under it is in the air wherever the support was, and the support moves only on a state on a floor. Its height is bounded by gravity from the last floor it stood on: the jump arc runs on below the support's level (A). The one other explanation is a landing the states did not see (B): within the earlier rule **and** within a jump (1.44 m in the air, 1.99 m landing on a ledge) of the highest floor under the path at or below the previous state's feet, or under gravity from a landing the states imply (the feet went down to the previous state and come up now: a body in the air only comes down, so it stood on the highest floor under the path at or below that low point in between). Time in the air on (B) is **unseen air time**: more than 1.2 s of it in all is a foul; it ends at a state on a floor, or at an implied landing whose low point was within 0.5 m of its floor (hopping down the stand rows, the samples catch the body 0.5-0.85 m over the row below, never on the row it bounced on). A floor at the target's height never explains it, so a pop up a wall from a glide fails. **Detours** after a reporting gap are searched over the corners of the solids near the segment (each pushed 0.5 m out), A* with each edge sampled when it is first taken, so a run round two corners of a building sampled at its ends is no foul (before: one turning point, Codex B2); waypoints and edges pass only over a floor the body can stand on (no detour out over empty space, N5-6). The search is bounded: 1 500 geometry samples per state, 3 000 per second per connection (6 000 at most), 30 000 per second for the whole server, a way round of at most 80 m; when a budget ends first the segment is **unsure**: no foul, recorded, the report flags `UNVERIFIED-DETOUR`. A segment longer than any one state can be (30 m: only a reconnect's first step from the holder's place) is a hop, not a path claim: its line is not searched (before: one 100 m blocked step cost 38.9 ms). Tests: `review6.test.js` N5-1 (1A on the guard and live, 1B, 1C/1D, honest play), Codex B2, N5-6. **HF7** (reviews N6-1, N6-2, N6-3, N6-4, Codex 8): a bounce (down, then up again, with its low point within 0.5 m of a floor or in time for a fall and a jump) is a landing: the unseen and hover times end, the arc starts again, the support comes down to that floor (before: a bounce down a slope kept the hilltop's support and a 42 m flight landed 1.5 m higher); a floor under the path explains the feet only within a jump bounded by the distance flown after it, and only if the body can come down on it from the previous state (a body going up at most 7.4 m/s less gravity since its takeoff); the detour search needs its full budget from the connection, the holder and the accounts' or guests' pool (guests also per address; only the scoring connection searches), else the straight line stands; it is unsure only when it left a real candidate untried; a waypoint not usable at 0.5 m is tried at the controller's clearance (0.36 m); a reconnect's first state records unsure detours and building metres. Tests: `review7.test.js` (each case fails on e18e801; §11.5 has the measured limits). **HF8** (reviews N7-1, N7-2, N7-3, Codex 9): every round had found a way round a threshold or a timer, so vertical motion now obeys **energy conservation from the last real support** (a state seen within 0.5 m of a floor): the feet are at most a jump above it (1.14 m, 1.44 m with slack, 1.99 m landing on a ledge, as before); the body is going up at most what a jump from it leaves at its height, `sqrt(7.4² − 2·24·(y − support))` (none past the apex), and below the support's level less 0.5 m only coming down, at least as fast as a fall from there; a drop never resets the jump's clock or adds upward speed, so a body below its support rises again only off a landing under its path (the highest floor there, or on the way to the previous state, that a jump explains the feet from), and that landing **lowers the support** to its floor, never raises it (5da8ca3: a drop off a hilltop dated the takeoff "now" and rule (D) added 1.44 m a state, up the stadium's 12.6 m north end, 3/3 west feathers; 28-37 m uphill flights onto 16 roofs and landmark tops); a landing no state saw resets **neither the hover time nor the unseen air time** (5da8ca3: bobs at +1.34..1.42 m reset them for 32.5 s), and the hover time counts, between two states, the least time a body can have spent more than 0.7 m up (all of the interval when it cannot have landed in it); the detour search keeps what its caps leave untried and tries it from what it reached (a sealed box or a full-width bridge wall with some other solid in the search box is a foul, not unsure), its tight waypoints sit at the controller's radius (0.34 m), every sample and grid entry is charged before it is looked at, and the report counts `INSIDE-SOLID` fouls whose search never ran (budget spent). Tests: `review8.test.js` (each attack fails on 5da8ca3; §11.5 has the measured limits) |
| reconnects | the server keeps the holder's trail (account, or guest bag by token), 30 min after its last write: up to 4 places where its **scoring** connection was, each with the movement code's remaining distance credit (horizontal and vertical) as of that state. Only the connection holding the lease writes its place (every accepted state, and when the lease passes to it); a secondary tab's walking or map teleport never does (HF3, review Codex 5: a secondary tab's teleport replaced the place and pulled the scoring tab there on its reconnect). A new connection's first state is matched against those places: within a place's legal reach (its credit + 18 m/s × the time since) it starts there with that reach minus the distance, **at most one burst (20.5 m)**, and the place's credit is taken (a second tab opened at once gets only what refilled since). So a socket boundary renews nothing: N reconnects inside one cooldown cover no more ground than one connection that stayed (before HF3 every new mover started with a fresh burst: 6 reconnects in 0.38 s covered 240 m). Beyond every reach it is a teleport for the holder (2 s cooldown on every connection); a second one inside the cooldown starts at the most recent place with its credit (the hub budgets the state from there and corrects the client). Every reconnect is a jump anchor (finds withdrawn, 20 m net again). HF4 (review R2): each place also keeps the path checks' state (support, air time, last state); a reconnect within reach resumes it, and its first state is judged as one step from that place, in 3D (a reconnect across the stadium field at top-row height, or into a wall, is the same foul as moving there); a reconnect hop is measured in 3D, one that starts more than 1.99 m higher or lower than the place is a hop whatever its length, and short reconnects add up (`RECONNECT-HOP` when they total more than 25 m between two pickups). The new mover takes the holder's teleport cooldown at hello, so a `tp` sent before its first state is refused (`rate`) inside it (review R2a: 5 teleports in 404 ms). A reconnect beyond every reach that starts within 8 m of The Quad's point is a reload (the client respawns there, `src/engine/engine.js`): the holder's teleport for the cooldown and the gaps, a note in the report, never `RECONNECT-HOP` (review R5). At capacity (50 000 holders) the oldest trail of a holder with no live connection and no running cooldown is dropped first. Tests: `review2.test.js` "a reconnect farther than legal travel", `review3.test.js` "N reconnects within one cooldown", "two tabs opened at once", "a map teleport in a secondary tab", `review4.test.js` R2a, R2b (15 held reconnects: no farther than one connection that stayed), R2c, R5. **HF5** (reviews N4-2, N4-3, N4-4, Codex 6): the trail keeps **one** place per holder (four made a warp network: 16 campus warps in 539 ms) and the holder's teleport cooldown is checked **first**: inside it a new connection starts at the place whatever it claims (an honest reconnect where the player was is not corrected; one inside the cooldown of a tab's map landing starts at that landing). Every way of joining the holder is the same judgement: a new connection's first state, a **lease handoff** (the remaining tab with a position closest in attach order takes it at its current position: a fresh anchor, the hop from the holder's place recorded and flagged, farther than legal reach a teleport for the holder) and a **sign-in on a live tab** (the account's cooldown, its place: inside the cooldown and beyond reach the tab is moved back with a `you`, a fresh anchor; before, a sign-in skipped the cooldown and the trail, `FLAGS: none` after 375 m). The lease goes to the newest tab **that has sent a state** (before, tabs opened before any state left the place unwritten). The holder's **path log** belongs to the holder and runs on across reconnects, handoffs and sign-ins until its next pickup, so the stored row has every leg's hops, fouls and distance; only the lease connection writes to it (a tab's walking before it took the lease is not the path). A first state within 8 m of The Quad's point, on the spawn floor there, is a reload whatever its distance: a note, never a hop; within legal reach its distance is on the path, beyond it it is the holder's teleport (before, a reload 35 m away after 3 s was a hop). Tests: `review5.test.js` N4-2 (and an honest top-row reconnect), N4-3, N4-4 (both), Codex 6 (3), (4). **HF6** (reviews N5-2, N5-3, N5-4, N5-5, Codex 7 B1, B3, low): a **lease handoff and a sign-in on a live tab use the join's judgement in full**, as a new connection's first state does: held beyond the place's reach inside the holder's cooldown, the tab is moved back to the place with a `you` and the place's balance (before, a handoff never moved anyone: tabs staged across campus and closed one after the other made 9 warps, 6 661 m, in 192 ms); otherwise within reach, its mover keeps the holder's credit at the place less the displacement, never more than it had (before, a zero-hop handoff gave the next tab a fresh 20.5 m burst: 566 m in 503 ms); the mover's clock and the trail's are set to the join's time together, so no time is counted twice (before, a sign-in wrote the tab's last-state time: 3 s idle gave 54 m of phantom reach inside the cooldown). Any `tp` a connection reserved before it joined is void. A join held back at the place is no teleport and no respawn (the path goes on from the place); the hop it tried is recorded. A respawn is one only when the **accepted** position is at The Quad (before, a reload held back at the place still counted as a far respawn and excused every gap flag), and only when the holder was somewhere before (a first-ever spawn at The Quad is a spawn). Another tab's teleport landing counts in the holder's path log (`teleports`; before only its cooldown did). A connection moved to a fresh guest bag (sign-out, or a sibling tab when its guest bag merges into an account) is that bag's only connection: it takes the lease at once and starts its travel from where it is (before, it never got the lease and saw no finds until a reload). Tests: `review6.test.js` N5-2 (2A, 2B), N5-3, N5-4 (a, b), N5-5, Codex 7 (low); `integrity.test.js` H2/F1 now waits for the cooldown before its handoff (inside it the handoff moves the tab back) |
| teleport reservations | a `tp` reserves a landing on one connection; a landing in any tab of a holder is the holder's teleport: every connection of the holder waits the 2 s cooldown and every reservation another tab made before it is void, and a new connection's reservation made before its first state is void inside the holder's cooldown. So two tabs with overlapping searches land once (HF3, review Codex 5; test: `review3.test.js` "teleport reservations are per holder"). HF6 (review N5-4): any reservation a connection made before it joins a holder (a new connection's first state, a handoff, a sign-in) is void; before, a guest's reservation made before any state survived its sign-in and landed inside the account's cooldown (test: `review6.test.js` N5-4 (b)) |
| whether a pickup happened | the token is visible to this connection, which holds the lease and is cleared; reach 2.5 m horizontal / 3 m vertical from the accepted position; not more than 2.5 m above the floor (path validity above: the terrain or any client collider top at the feet), answer `air`; ≤ 2 picks/s per holder; per-holder availability checked again inside the database transaction. Before HF2 the stands were one flat box at top-row height and the turf was not a surface (up to 4.6 m above the terrain: honest players on that part of the field were "in the air") | HF6 (review Codex 7 B4): the path since the previous pickup is reset only once the store has the pickup; a refused or failed write keeps it, and the next stored pickup covers it (test: `review6.test.js` Codex B4)
| replay / duplicate | the token is forgotten at the pickup and at every jump; a holder's other tabs hold none; the spot is taken for that holder until Reno midnight (common), Monday 00:00 Reno (rare), the next season (set pieces). In an active season an account gets a clean slate: anything it took before the season started is available again |
| speed | positions are the movement code's accepted ones (`server/core/movement.js`, 18 m/s budget); the hunt never reads the client's claim |
| what a holder has | `DATA_DIR/hunt.sqlite`; looks the holder has not unlocked are reset on every accepted look |
| points | only pickups by a signed-in account inside `SEASON_START`..`SEASON_END`; set and "everything" bonuses only when the scored pickups themselves complete them; guest pickups move into the bag at sign-in and never score |
| eligibility (who may hold a rank) | one predicate, `server/hunt/eligibility.js`: an account holder, not excluded (`cli hunt-exclude`), no active ban in `chat.sqlite` (a failed ban check counts as banned, and with no chat store at all nobody is ranked: eligibility cannot be checked). Finalist commands use the season definition STORED by the server; a shell whose `SEASON_*` contradict it, or an unknown season id, is refused, and `--all-top` lists ranked accounts only. `store.standing()` applies it to every row, and the public standing, `cli hunt-standing`, `hunt-report --all-top` and the rank in `hunt-report --pid` all come from `store.standing()`. `--pid` still prints any account's history, marked `INELIGIBLE: <why>` (test: "banned and excluded accounts") |
| the standing | season score rows of eligible account holders; ambient players have no holder and no rows at all (test: `season.test.js`). Rule `first`: only accounts that completed everything are ranked; the others follow unranked (`rank: null`) |
| a guest bag | keyed by SHA-256 of its 22-character token; merges into an account once (`UPDATE … WHERE merged_into IS NULL` in one transaction); the token is then retired and a replay gets a new empty bag. Items, unlocks, finds and the (unscored) pickup log move; only common spots stay taken, rare and set spots do not, so a guest's pickups never lock the account out of scoring them (test: "6/6 feathers") |

### 11.3 What is stored (`DATA_DIR/hunt.sqlite`, 0600, WAL, versioned migrations)

- holders: accounts (pid, generated name) and guest bags (token hash only), points, merge record, exclusion note;
- items, unlocks, set pieces per season, taken spots with times, the found list (kind, place name, time);
- the pickup log, for accounts and for guests (moved to the account at sign-in): time, spot, kind, accepted position,
  the path since the previous pickup (accepted distance, duration, counts of teleports, spawns, handoffs, air jumps,
  states and flagged events; max speed over sliding windows of at least 1 s; mean speed; leaps (a step too long for
  its elapsed time, see §11.4, rising more than 3 m, or a rise or fall the path checks call a jump) and sampling
  gaps; the longest step with its elapsed time, and the 12 longest leap or gap steps raw (metres, elapsed ms, mode); the
  highest unexplained rise in 1 s and the fastest drop; time in the air (the gap after an airborne state included) and
  the highest point above the surface over every accepted state, spawns and teleport landings included; metres inside building footprints and under the walkable surface; time faster
  than the reported mode allows; reconnect hops (count, longest, all reconnects summed, in 3D) and respawns at The Quad;
  path checks failed by kind (inside a solid, underground, unsupported rise, fast fall); time since the last jump; a polyline of at most 200
  points, the start and the pickup
  always kept, at most 2,000 points in memory per connection), a per-process connection tag, the IP HMAC (same key and
  form as the chat module's), a 16-hex hash of the session token;
- season scores (account holders only); the season rows (settings and the private placement seed).

Guest bags unused for 60 days are deleted with everything they hold (hourly job). Accounts' pickup logs have **no
automatic expiry yet**: they are kept for the finalist review; how long after a season ends is the owner's decision.
Logs (stdout) never carry positions: `hunt_pick {id, tier, signedIn, scored}`, `hunt_merge {into}`.

### 11.4 Finalist review

`node server/admin/cli.js hunt-report --pid <pid>` (or `--all-top N`; run it with the service's env files, see
`deploy/README.md`, or pass `--season ID` for a season the server stored; `--all-top` and `hunt-standing` refuse to run
without a season) prints every pickup with its path figures and flags: `SPEED` (faster than 17 m/s, the controller's
downhill top, over a sliding window of at least 1 s), `FAST-MEAN` (mean above 13.5 m/s between two pickups),
`OVER-MODE-SPEED` (5 s or more faster than the reported mode allows: walk 3.6, run 7.2, bike 17, horse 12 m/s, × 1.25),
`LEAP` (one accepted step physically implausible for the time it took: longer than the claimed mode's cap (top speed
× 1.25, at most 18 m/s) × its elapsed time + 2.7 m, and longer than that cap's credit, which holds at most 0.5 s of it
+ 2.7 m so packets bunched after a gap pass; 2.7 m = MAX_SPEED / STATE_HZ × 1.5, the most one state carries; or a
vertical jump. A long step the claimed mode covers in its elapsed time, from a congested client that skipped sends, is
printed as a `SAMPLING-GAP` note with the raw step and its time, never a flag: HF3, review Codex 5, a bike at 10 m/s
with a 400 ms gap was a LEAP; walking 7.9 m every 650 ms still is), `AIRBORNE` (1.6 s or more over 2.5 m above the surface, any state more than 4 m above it, or a landing or a
vertical move that counted as a jump; hopping down the whole stand at a run is 1.4 s and 3.1 m), `THROUGH-BUILDING`
(4 m or more of accepted travel inside building footprints, or under the walkable surface), `AFTER-TELEPORT` /
`AFTER-CONNECT` / `AFTER-HANDOFF` (within 30 s of a jump), `RECONNECT-HOP` (a reconnect that started more than 25 m from
where the account was, measured with the height, or more than 1.99 m higher or lower, or reconnects that together started
more than 25 m away; farther than legal travel it also counts as a teleport; a respawn at The Quad after a reload is a
note, not this flag), `INSIDE-SOLID` / `UNDERGROUND` / `UNSUPPORTED-RISE` / `FAST-FALL` (a path check failed since the
previous pickup: each one made the connection start over, so the pickup came after a new anchor; look at the path),
`UNVERIFIED-DETOUR` (HF6: a segment through a solid after a reporting gap whose way round the bounded search could not
settle; not a foul, look at the path), a note when another tab of the account landed teleports since the previous pickup,
`IMPOSSIBLE-GAP` (straight distance
from the account's previous pickup, on any connection, faster than 13.5 m/s, or more than 5 m in the same millisecond,
with no teleport on the path; a plain reconnect or a handoff does not excuse it), `TELEPORT-GAP` (the same with a
teleport on the path: a search, or a reconnect farther than legal travel; look at it; a respawn at The Quad excuses the
gap with a note instead), `PATH-SHORTER-THAN-GAP` (the
accepted path is shorter than the straight distance from the previous pickup; only a teleport or a respawn excuses it,
not a reconnect, a handoff or a landing: HF2, review N4), `IP-CHANGE`, and per account
`many-ip-hashes` (≥ 3), `long-session` (one connection collecting for more than 6 h), `night` (pickups 01:00–05:00
Reno), `regular-timing` (interval spread under 15 % over 20+ pickups within one play session; sessions split at gaps
over 10 min). An ineligible account's report starts with `INELIGIBLE: <why>` and has no rank. `--pickup <id>` prints one
stored polyline. Flags are prompts for a person, not verdicts. `hunt-exclude <pid> [reason]` takes an account out of
the standing (its log stays).

### 11.5 What this cannot catch, and what would make it harder

- **A scripted client walking at legal speed.** A bot that knows the campus (or reads `finds` as it walks) and moves at
  3.6–13.5 m/s on real paths produces the same accepted positions, paths and timing a person does. Everything a finder
  needs is legitimately sent to it within 40 m, so it can sweep the campus and visit every common find once a day.
  The report shows long sessions, night play and very regular intervals, but a careful script varies them. Harder: a
  daily cap on scored common finds (so long sessions stop paying), a weighting toward rare and set finds that need a
  climb or a detour, server-side checks that the accepted path stays on walkable ground (the sim's footpath graph and
  footprints) and that the y matches the terrain or a known structure, occasional finds that only appear after a short
  dwell, and human review of the top few with a short video call or an in-person check at the hand-over.
- **A second account behind another university address.** The standing is one row per account; sign-in proves only
  that someone can read a mailbox on an allowed domain. A person with two mailboxes (a legacy `@nevada.unr.edu` that is
  not the alias of their `@unr.edu`, a staff and a student address, a friend's address) can play two accounts and pass
  finds to neither but double their chances; two people can also share one account. The report shows the IP hashes of
  each account; it cannot link accounts behind different networks. Harder: Microsoft sign-in restricted to the UNR
  tenant and keyed by `(tid, oid)` (docs/SIGNIN-OPTIONS.md §B), eligibility checked by a person at the hand-over, a
  rule that the finalist's account must have been signed in for most of its scored pickups from one device.
- **What the current sign-in lets a cheat do.** With `MAIL_MODE=dev` (the test server) the code is printed to the
  server log, and with `AUTH_DEV_ECHO=1` it is returned to the client: anyone can sign in as **any** address on the
  allowed domains, create as many accounts as the per-IP limits allow (20 code requests per IP per hour) and take
  another person's account name and points. That is acceptable only on a test server with test seasons. With real mail
  (still on hold, docs/SIGNIN-OPTIONS.md §A), it allows one account per mailbox the person controls; `+tag` addresses
  fold into one account and `nevada.unr.edu` folds into `unr.edu`, but nothing ties a mailbox to one human or to
  student status (`@unr.edu` includes employees). A session token or a guest bag token copied from a browser works from
  anywhere until it expires (30 days) or is revoked by sign-out.
- **Movement is checked as a budget plus path validity, not as a route.** The movement code limits how far and how
  high an accepted position may move per second (18 m/s, 30 m/s up); it does not know walls, water or the reported
  mode. The hunt checks every accepted path against the client's solids (§11.2 path validity, HF4): a state or a
  segment inside a landmark or building solid, underground, a rise no jump explains or a fall faster than gravity makes
  the connection start over. What remains (after HF4):
  - the checks are not refusals: the movement code still accepts the position and the client goes on there; the
    connection just gets no finds until it has a valid path of 20 m and 1.5 s from its last foul. What a cheat may
    still use, measured on HF5 (`review5.test.js` "limits" and the N4-6 cases; numbers above the last floor the body
    stood on; unchanged by HF6, which adds the rules below): **in the air at most 1.44 m** (a jump is 1.14 m); **a ledge of at most 1.99 m** landed on from a
    floor (a jump plus a step is 1.69 m), never a higher sheer face; **more than 0.7 m up for at most 1.2 s** in all
    until back within 0.5 m (a hover at +0.75 m fails after 1.1-1.2 s, at +1.44 m after 1.0 s), while **bobbing
    between the floor (within 0.5 m) and +1.4 m** at any rate is not caught (it is what a player hopping does, and it
    reaches nothing a jump does not; HF8: only when a state is seen within 0.5 m of the floor, see below); **a flight over a gap** (a floor more than 1.99 m down) of at most ~11.8 m at the
    take-off height in the air and ~12.9 m to a landing at the same height (12.7 m measured in one state), longer only
    while coming down at about gravity at 18 m/s; **a wall in one state**: none at 100 ms, and after a reporting gap
    only where a way round it over a floor (HF6: round the corners of the solids near it) fits in 18 m/s × the gap +
    1 m (the body may have gone round); the skins (0.3 m into a footprint, or a quarter of a thin solid's thickness;
    0.5 m under a top or the terrain) and the network slacks (0.6 s on the arc, 0.5 s and 1 m on a fall) are the rest;
  - HF6 (review N5-1): **no altitude carried**. Measured (`review6.test.js`, c29d579 in brackets): the glide from the
    north-campus bank leaves gravity's arc 1.4 s in and fouls at 2.6 s (never), and its pop onto the top row is a foul
    (support at 47.15 m); a skim off an 8.2 m roof at 15 m/s, down at gravity, fouls at 27.5 m at 1.95 m and at 45.5 m
    at 1.4 m, then again every 1-1.5 s (500 m, no foul, the far roof a support); the sheer 3.0 m wall and the five
    unreachable roofs are fouls and no support (support earned on all). A glide at +0.6 m down a 10 % slope fouls at
    2.7 s (never); on flat ground at +0.6 / +1.0 / +1.4 m at 1.2 / 1.1 / 1.0 s (the same: the hover rule). What is
    left: a body may stay **0.5-1.44 m over the floor under its path for 1.2 s** in all without standing (unseen air
    time), and longer only by **bouncing** (down, then up again) within 0.5 m of a floor under its path, which is
    hopping and reaches nothing a jump from that floor does not (a jitter of a few centimetres over a slope can pass
    for a bounce: no altitude, it stays within a jump of the floor under it). The price for honest play, measured
    with the real controller on every client collider (120 routes: up and down the stand rows on foot, bike and horse,
    with and without jumps, off the stand end, the Quad in 8 directions, the 6 steepest open slopes): at the client's
    cadence (83-116 ms) the same fouls as c29d579 (none without dropped packets); with 200-600 ms between states,
    2-6 more fouls per 120 traces than c29d579's 12-51 (hopping down the stand rows with the landings unseen for
    more than 1.2 s);
  - HF7 (reviews N6-1, N6-4): **no flight from a bounce or a fall**. A bounce down a slope (down, then up again, with
    its low point within 0.5 m of a floor under it, or in time for a fall to that floor and a jump back up) is a
    landing: the unseen air time and the hover time end, the jump arc starts again there, and the support comes down
    to that floor (never up), so no height from a hilltop survives it (e18e801: the support stayed at 85 m while
    bouncing down to a 35 m cliff edge, then a 42 m flight landed 1.5 m higher with no foul). A floor under the path
    explains the feet only within a jump bounded by the distance flown after it (1.44 m at the same spot, ~0 after
    ~12.9 m), and only a floor the body can come down on from the previous state: under the parabola a body going up at
    most 7.4 m/s less gravity since its takeoff can fly over the step's distance, or within a new jump from a floor it
    can come down on earlier. The same bound applies to a body in the air the arc from a support far above would
    allow (a support carried 45 m above a hillside pad let a 16 m level flight land on w1328304866). Measured on
    `review7.test.js`: the 42 m chasm (24 roof heights and gaps 20-45 m), Neon's from-the-ground walks down the
    hillsides onto w1328303089, w1328304952, w1328304841 and two more roofs, and ten hillside-adjacent roofs with a
    support carried 45 m above: all fouls, none a support (e18e801: landed, a support on each). What is left: the
    level flight bound above (~12.9 m to a landing at the same height); a bob within 0.5 m of a floor at any rate.
    The price for honest play: none measured; the 13 controller routes of Neon's review (the Quad, both stadium
    aisles with bunny hops, a pause and a jump on the top row, Lawlor, the Knowledge Center), every 100 ms and with
    300 ms drops at three offsets (52 traces), and the 43 x 4 traces of `review6.test.js`, have no foul (e18e801: 3
    bunny-hop traces with drops fouled `UNSUPPORTED-RISE`, review N6-4);
  - HF8 (reviews N7-1, N7-2): **energy conservation from the last real support**. A body below its support is coming
    down; it rises only off a landing under its path, which lowers the support to that floor; a landing no state saw
    resets no hover or unseen air time. Measured (`review8.test.js`, 5da8ca3 in brackets): Neon's reconnect at the foot
    of the stadium's north end and ten 50 ms steps of +1.25 m up it fouls at the second step and earns no support (no
    foul, the top row a support); live, the same and the walk along the west top row score no feather (3/3); a drop off
    a 50 m hilltop onto a pad 15 m lower and a rocket up and over a 20-37 m chasm onto a roof up to 12.5 m above the pad,
    or a 12.5 m wall 2 m away, every 50, 55 and 70 ms: fouls, no landing (landed); the "(D) alone" flight (a jump, a
    13.5 m drop 450 ms later, 23.8 m onto a roof 0.5 m higher): fouls (landed); every campus roof and landmark top with
    a pad 2-42 m from it and 2.2-12.6 m below it with no floor a jump reaches it from (3 550 tops, 14 200 runs with a
    support 3.5 or 15 m above the pad): no landing (3 463 of them landed on); Neon's bob at +1.34..1.43 m (100/520 ms,
    600/320 ms, 100/500 ms, and +1.39 m and +1.2 m) is a foul 1.2-1.6 s after it starts (32.5 s, no foul; 1.2 s of
    counted time is the limit, and each 0.52-0.64 s bob counts the 0.42 s a body that landed in it must have spent up
    there); a body held at one height (+0.72..1.43 m, every 50-600 ms, no bob) is a foul within 3.0 s (1.25-1.5 s at
    up to 250 ms between states; 5da8ca3: 1.25-1.8 s): a landing fits in a long interval, so that interval counts only
    the least time up there, and the unseen air time (1.2 s) takes the rest. The "limits" test: level gap 12.7 m,
    1.44 m in the air, 0.75 m up for 1.25 s (HF7: 1.2 s), a sheer ledge 1.99 m. What is left: up to 1.44 m above the
    last support at any time and 1.2 s of counted time more than 0.7 m up between seen floor contacts (a body landing
    in an interval counts only what it must have spent up there, so an alias of a bunny hop sampled near its apex lasts
    1.2-1.6 s, one held low, +0.7..1 m, at 400-600 ms between states up to 3 s; it reaches nothing a jump does not); a landing on a floor higher than the support that no state saw does not
    raise it (a hop up onto a ledge more than ~0.5 m higher must be seen within 0.5 m of it, or later states there are
    `UNSUPPORTED-RISE`: one route starting on the structure behind the west top row with one sampling, 300 ms drops at
    offset 2, fouls this way, as it did on 5da8ca3). The price for honest play, with the real controller on every
    client collider (66 routes: Neon's 13 and two of continuous hops, the 51 of `review6.test.js` on foot, bike and
    horse, up and down the stand and from the Quad; each at 9 samplings: 83, 100, 116 and 200 ms, 300 ms drops at three
    offsets, 400 ms drops at two): at the test samplings (the 264 traces of `review6`/`review7`) no foul before or
    after; over the 594 traces of the wider matrix, 19 with a foul, 105 fouls (5da8ca3: 23, 178), all at 400 ms drops,
    200 ms between states or the route above. `review8.test.js` "HF8 honest" adds continuous bunny hops on the Quad and
    both aisles, hopping and biking down the rows from the top row, and a run off the stand's end, every 100 ms and with
    300 ms drops (32 traces, no foul);
  - HF6 (reviews N5-6, Codex B2): **the detour search is bounded**: at most 1 500 geometry samples per state, and a
    reconnect's first step longer than 30 m is not searched for solids (a hop, flagged as one; its height, fall and end
    points are still checked). HF7 (reviews N6-2, Codex 8) changed what happens at the bounds:
    - **budgets** (`server/hunt/index.js`): a search draws on its connection's bucket (3 000 samples a second, 6 000 at
      most), its **holder's** bucket (the same, across the holder's connections, so a reconnect renews nothing), and
      for a signed-in account the **accounts' pool** (24 000 a second), for a guest its **address's** bucket (3 000 a
      second) and the **guests' pool** (6 000 a second). Only the holder's scoring connection searches, and a guest only
      within its address's cap of 8; any other connection never does. Guest sockets therefore cannot touch what an
      account draws on (`review7.test.js` N6-2b: 30 guest sockets searching at once; e18e801: an honest account's legal
      turn round a pillar became `UNVERIFIED-DETOUR`). Many signed-in accounts searching together can still empty the
      accounts' pool: then their own and other accounts' blocked steps are fouls (not passes) until it refills, which
      costs honest players with gaps near walls their travel rule (griefing, never a score);
    - **a search starts only with its full 1 500 samples** in every bucket; with less, or for a connection that may not
      search, the straight line through the solid stands: a foul. A budget run low on purpose no longer makes a wall
      unsure (e18e801: no foul with any empty pool). The budget is looked at before any work (an empty one costs
      nothing: no solids looked up, no corners made), and the bookkeeping is charged to it as it goes (1/16 sample a
      grid entry looked at, 1/4 a corner made, the sort);
    - **unsure only when a real candidate was left untried**: a corner or an edge within the time's allowance but past
      the 80 m cap, corners past the 96-node cap, more than 300 solids near the segment, or the budget ending with
      edges untried. A sealed box or a full-width wall on a bridge is a foul after any wait (e18e801: unsure after
      4.4 s, no foul); a wall whose way round (84.8 m) is longer than the cap but within the time is unsure;
    - waypoints sit 0.5 m out from each corner, and at the controller's radius (0.34 m; HF7: 0.36 m) where that one is
      not usable: a walk round a wall along a narrow deck's edge is no foul (Codex 8 B1: the 0.5 m waypoint fell off
      the deck; Codex 9: a 2.718 m deck, 0.359 m beyond each wall face, failed at 0.36 m); a deck narrower than the body
      (0.3 m beyond the face) has no way round;
    - HF8 (review N7-3): **what the caps leave untried is settled, not flagged**: corners within the time's allowance
      but past the 80 m cap (only those with a floor and outside the solids) or past the 96-node cap, and edges past the
      cap from a corner the search reached, are tried at the end from every corner it reached; a clear one leaves the
      way round unsure, none is a foul. A sealed box, or a full-width wall on a bridge, with an unrelated solid 35 m
      away (or a box on the Quad among the campus's solids) is a foul after 4.4-12 s (5da8ca3: unsure after 4.4-5.2 s,
      no foul); the 84.8 m wall is still unsure when the time allows its way round. A dense field of corners round an
      enclosure can still end the budget first (unsure, flagged);
    - HF8 (Codex 9, low): **the budget is a ceiling on the work**: each edge sample is charged before it is taken (a
      blocked edge costs what it looked at, not its length), and the grid entries a search looks up stop at the budget;
      the most a search does beyond its 1 500 samples is one solid's corners and the sort. Measured (`review8.test.js`
      "detour work", 1 200 blocked steps round the campus's tall solids): at most 1 500 samples and 830 grid entries in
      one search. HF8 on `review7.test.js` "detour cost" (three runs): 4 119 searches, worst 1 500 samples and
      8.1-8.3 ms, mean 0.24 ms (0.64-0.65 µs a sample); 3 677 found a way round, 372 none (fouls), 70 unsure (HF7:
      3 351, 332, 436; unsure after a 1.2 s gap 2 of 1 371, after 3 s 34 of 1 381, after 6 s 34 of 1 367); all pools
      together ~1.9 % of one core at the mean cost and ~16-17 % at the worst search's (an empirical estimate, not a
      bound: the cost of a sample depends on the solids near it); 120 starved stadium steps 16-18 ms. A foul from a segment whose search never ran (no full budget) shows in `hunt-report` beside the
      `INSIDE-SOLID` count ("N of the segments through a solid ... had no way-round search: the server's detour budget
      was spent");
    - a reconnect's first state (the resume) records an unsure detour and its building metres in the holder's path log
      like an ordinary state (its distance stays the hop's): `UNVERIFIED-DETOUR` and `THROUGH-BUILDING` are no longer
      lost there (review N6-2a);
    - **measured** (`review7.test.js` "detour cost", this machine, blocked one-burst steps through every tall campus
      solid after 0.45, 1.2, 3 and 6 s): 4 119 searches, worst 1 500 samples and 8-16 ms over five runs on a shared host (5-11 µs a sample in the worst search, on the stadium's thin parapets); mean 0.32-0.36 ms (0.53-0.60 µs a sample); 3 351 found a way round, 332 none (fouls), 436 unsure (e18e801 on the same steps: 3 387, 332, 400). With no budget a blocked stadium step costs only its own checks
      (120 steps in 16-31 ms, 0.13-0.26 ms each, no search). So one connection's searches take at most ~16-32 ms of CPU a second, and all of
      the server's pools together (30 000 samples a second) at most ~16-32 % of one core at the worst search's cost per
      sample (~1.6-1.8 % at the mean). These CPU shares are empirical estimates (Codex 9): the cost of a sample depends
      on the solids near it. Unsure is mostly a long gap's: a way round past the 80 m cap that the time
      allows, or a dense corner (unsure after a 1.2 s gap 4 %, after 3 s and 6 s 14 %; a 0.45 s gap never searches an 18 m step, no way round fits); each is flagged for the reviewer, never a pass nobody sees;
- water, trees, fences and the footpath graph are not solids: walking across Manzanita Lake in legal 1.7 m steps is
    flagged by nothing; a tree trunk can be walked through. Harder: water and trees in the geometry;
  - a delayed network packet of a jump near its apex is dated from the latest plausible takeoff, so a pause before a
    jump no longer fails it; an honest jump can still fail when the packets around its apex arrive more than 0.6 s late
    against each other, or a player's landing on a ledge higher than 0.3 m above the support arrives more than ~1.3 s
    after takeoff with nothing in between (it costs the travel rule and shows the flag). An honest player who fails a
    check while up on the stand or a terrace, or who is put up there by a handoff, a sign-in or a teleport, has the
    support at the spawn floor and fails every state until they come down (the price of never granting a support);
    the controller on a slow device (50 ms frames) at bike speed can pass through a wall thinner than ~0.5 m, which is
    then an `INSIDE-SOLID` for an honest player;
  - moving up the stand along its rows faster than a person (the floor explains the climb at any horizontal speed
    the 18 m/s budget allows) is flagged only as `SPEED` / `OVER-MODE-SPEED`; a reconnect onto the top row from the
    turf 19 m away is such a climb, accepted and flagged `RECONNECT-HOP`;
  - the walkable tops more than 2.5 m above the terrain, client colliders on 2026-12-02 (a top is reachable when a chain
    of tops each at most a jump plus a step, 1.69 m, above the last leads to it from the terrain; HF4 script, numbers
    above the terrain under each collider): Mackay Stadium, every stand row from 2.5 m up (west and east, to 12.8 m and
    12.3 m), the concourses, the press-box stair and roof (25-26 m), the end-zone bowl rows (to 5.7 m), reachable;
    its scoreboard (22.7 m) not. Lawlor Events Center: both grand staircases (to 4.34 m at the west edge) and the
    entrance terrace (2.65 m), reachable on foot. Mathewson-IGT Knowledge Center: the arcade steps (2.74-3.64 m),
    reachable with one jump; the rotunda (23.8 m) not. Mackay Mines statue (5.07 m), Student Union sign wall (7.89 m),
    Church Fine Arts fly tower (22.1 m): not reachable. Morrill Hall, the Quad, Manzanita Lake, the Planetarium,
    Pennington, Wiegand and the ten historic halls have no collider top above 2.5 m. All of them are floors in the
    path checks (a player on any of them is on a floor, not in the air); an unreachable top can only be reached by a
    foul, and a foul is never a support;
  - `OVER-MODE-SPEED` trusts the reported mode: a client that claims bike mode (top 17 m/s × 1.25 = 21 m/s, above the
    18 m/s budget) never shows it; `SPEED` and `FAST-MEAN` still apply;
  - a 20.1 m boomerang (spawn on a find, one 20.1 m state out, wait 1.5 s, one state back, pick) passes the travel rule
    (the net maximum since the jump, not the current distance, counts); it is accepted and flagged (`AFTER-CONNECT`
    `LEAP`, and `RECONNECT-HOP` when the spawn is away from where the account was);
  - a reconnect within legal travel (for example 280-400 m after 31 s) is not refused: it costs the travel rule and is
    flagged `RECONNECT-HOP` and `PATH-SHORTER-THAN-GAP`; a lease handoff to a tab far from the holder's place after the
    cooldown is not refused either (the tab is where it is): it is a jump, flagged `RECONNECT-HOP`, and farther than
    legal reach a teleport for the holder (`TELEPORT-GAP`; it starts the cooldown). Inside the cooldown (HF6) such a
    tab is moved back to the holder's place, so closing staged tabs makes one warp at most, the holder's teleport;
  - the server's path checks cost ~2 µs per accepted state on open ground and ~22 µs on the stadium's rows (finer
    samples near its thin parapets; 824b1f6: ~1 and ~19 µs), measured with 300 guards on this machine; a state that
    needs a detour search after a gap costs at most 1 500 samples (above).
- **Mapping the season.** A spawn or a teleport shows nothing until the connection has moved 20 m net and 1.5 s have
  passed, an account has one scoring connection, and at most 8 guest connections per address get finds. A scripted
  scan still works, more slowly: one address with 8 guest sockets, each reconnecting at the next grid point, bursting
  20.5 m and waiting 1.5 s, mapped 212 of 213 finds over a 56 m grid (544 points) in 138 s on a local server
  (2026-12-01; before these rules: 214 in 7.7 s with 100 sockets); a continuous 8-socket lawnmower at 17.4 m/s mapped
  214 of 214 in 222 s (review N1, 41b6b65). More addresses go proportionally faster. Fresh guest sockets have no
  holder history, so the reconnect rule does not slow this scan; a guest reusing its bag token does hop under the 2 s
  cooldown. Until HF2 the seed itself fell in 10.9 s from the five Quad pieces (32-bit state, 2^32 search, all 214
  spots); placement is now keyed by the whole 256-bit seed, so the layout comes only from scanning it. The private
  per-season seed stops anyone from knowing the layout before the season starts; once it runs, a scan maps that
  season in minutes. Nothing in a scan reaches a finalist's report: it runs on guest sockets.
- **Guest bags merged into an account** add to its bag points, items and cosmetic unlocks (colourways, saddle cloths,
  trim). That is accepted: none of it touches the season standing (guest pickups never score), and the looks are
  cosmetic.
- **Smaller leaks, known and accepted.** `fx` goes only to players within 40 m of the spot (the same distance at which
  the find itself is sent), real and ambient pickups alike. The picker's position in it is within reach of the spot.

## 12. Chat open: terms, account deletion, whisper from the person menu (mmo2, 2026-12-04)

Everything below is built and **off** by default until the operator sets
`CHAT_ENABLED=1 PM_ENABLED=1` with published terms and a configured mail sender.

**Terms before the code.** The sign-in dialog opens on a consent step: the terms of use and the privacy notice (the
drafts in `docs/chat/`, loaded as a separate chunk only when the dialog opens), the age line "I am 18 or older." and
"I accept the terms of use and the privacy notice above." Both boxes must be ticked, and the texts must have loaded,
before the e-mail field appears. While chat or PMs are on, the server refuses `auth_start` and `auth_code` without the
current version and `age: true` (`terms`), so no code is mailed to a client that skipped the step. The accepted version
and time are stored with the account. Writing (campus, nearby, PM) needs the current version: an account made before
the terms, or before a new version, gets `terms_required` and the dialog shows the texts again ("New chat rules"); the
answer is `terms_accept`. The version lives in `shared/chat-terms.js`; the drafts' `Version:` lines are checked against
it (`server/chat/open.test.js`). Changing a text means changing the version. With `AUTH_ENABLED` alone (hunt sign-in,
chat and PMs off) the server does not require the terms; the in-game dialog still shows them.

**Deleting an account** (`account_delete {confirm:'delete'}` from the chat's ⋯ menu, "Delete my account", asked twice;
or `node server/admin/cli.js delete-account <pid> --yes`). One transaction in `store.deleteAccount`:

| Removed | Kept |
| --- | --- |
| the account row (name, address hash, last IP hash, settings, terms) | reports **about** the account (they hold copies of the reported lines) until the retention purge (`CHAT_RETENTION_DAYS`) |
| its sessions: every live connection is checked against its own session token whenever the moderation sequence moves (the player's own request: at once; the tool's: within one poll), and one whose session is gone becomes a guest with its per-account caches cleared | its sanctions (mute, ban, IP ban) |
| blocks it made; blocks others made of it (while a mute or ban is active they stay with the mark, and go when the mark is retired) | while a mute or ban is active: a **deletion mark** (the row with its address hash, pid, creation time and last IP hash, for `ban-ip --pid`; name "Deleted account", `deleted` set, last seen cleared). Signing in again with the same address finds it: a ban still answers `banned`; while a mute lasts the same pid comes back with a fresh name and the mute holds. When the sanction has ended the mark is **retired** (row and the blocks others made of it deleted) at the next hourly purge or at the next sign-in, which then makes a new account |
| every chat line and private message it sent or received; and in the running server, a deleted line never enters a later report's context (report context lines are checked against the stored rows) | the `audit` row of the deletion (pid only), 365 days |
| its pid (and IP hash) on reports it filed | the context lines stored inside reports it filed (and reports others filed) are copies: they may contain its own lines with its pid and name until the retention purge |
| its hunt record (`hunt.sqlite`): the account's holder (name, points), every row under it (items, set pieces and sets, unlocks, taken spots, finds, pickups with their IP hash, session and path, season scores) and the retired guest bags merged into it with theirs; the public standing no longer lists it | while the account is excluded from the hunt (`hunt-exclude`): a **deletion mark** in chat (as for a mute; `held` set) and a stripped hunt row (pid, kind, created, the exclusion; no name, 0 points, nothing under it). Signing in again with the same address revives the same pid, still excluded. `hunt-include` releases the mark; the next purge retires it and the stripped row |
| its report quota counter | ambient lines (they are not the account's) |

A ban therefore survives deletion. An IP ban is keyed by the IP hash and never touched by deletion.

**Two files, one order (wave 2).** `chat.sqlite` and `hunt.sqlite` cannot commit together. The chat deletion commits
first (it is the authority: it decides whether a mark stays, asking the hunt whether the account is excluded through a
callback; the chat store never opens the hunt's file), then the hunt record is forgotten (`forgetAccount`, one
transaction). The player's own deletion does both in the running server; `cli.js delete-account` does both itself and
prints counts per table. A **reconciliation** makes it true after a crash between the two, or after a deletion by a tool
that did only the chat half: at server start, on the hourly purge, when the server's poll sees new `account_delete`
audit rows, and in `cli.js purge`, every hunt account holder that a deletion in the chat file's audit names, and every
stripped row, whose pid has no live chat account (no row, or a mark not held for an exclusion) is forgotten, then every
row whose holder no longer exists. Nothing is forgotten by absence alone (review of #171): a holder whose pid the chat
file simply does not know keeps its record, so a `chat.sqlite` that was replaced, or restored from an older copy, never
wipes hunt records (after such a restore the accounts made since cannot sign in under their old pid; their hunt records
stay until someone removes them by hand). It runs only when a chat store is present; guest bags not merged into
a deleted account are never touched. Live state: the account's tabs continue as guests with fresh guest bags (the
sign-out path), its in-memory holder, path log and detour bucket are dropped, and a pickup under the old holder id is
refused (`pickup` writes nothing for a holder that no longer exists). One window remains for a deletion by the admin
tool while the server runs: until the next poll (2 s) the server may still accept a pickup for that account; if the
tool kept a stripped row (excluded account), rows written in that window are removed by the reconciliation on that
poll.

**Writes of a signed-in connection (wave 2, issue #176).** Sign-in decides the account (new, revived, retired, or
`banned` with the mark untouched) and issues the session in one write transaction. Every write for a signed-in
connection (campus or nearby line, PM and its delivery, `pm_pref`, `mute_self`, `terms_accept`, blocks, a report it
files and its quota counter) happens in one write transaction only while the account is live and the connection's own
session token exists; a PM also only while its receiver is live and still takes it. Otherwise nothing is stored or sent
and the connection is checked again at once (bans first), becoming a guest. The player's own `account_delete` is such
a write too: it runs only for a live account with the asking connection's session, checked inside the deletion's
transaction (a connection whose account the tool already deleted changes nothing and leaves no second audit row).
After every return to guest state the server sends `{t:'blocked', ids}` with the guest blocks the connection still
holds, right after `signed_out`.

**Sign-out (wave 2, review of #171).** `auth_logout` from a signed-in connection is never refused: not by the
connection's rate bucket, and not while chat, PMs and sign-in are switched off at run time (the page shows a guest at
once and does not ask twice, so a refusal would leave the account attached to the socket). A guest's `auth_logout`
draws on the bucket like any message. On the client (`src/net/link.js`) the account leaves the page at once; until the
server's `signed_out` arrives every chat frame (`chat`, `pm`, `history`, `blocked`, `sys`, `pref`, a late `signed_in`)
is dropped, because frames arrive in order and those were sent to the account. Without an answer within 4 s, or if the
sign-out is answered with an error, the client replaces the socket; a hello without a session is a guest. The server's own gate in front of the chat module (`server/core/hub.js`) lets a signed-in connection's `auth_logout` through as well: it is never answered "disabled" or "rate" there (second review, Neon); the client treats a refusal named in `ref` or in `m` the same way.

**Deleted, then signed in again within the poll's two seconds (wave 2, second review of #171; #267).** A sign-in by code first acts on any deletion the poll has not seen (`dropDeleted` when the moderation sequence moved): the deleted account's connections go back to guests and the hunt forgets its record before a mark can be revived. The sequence snapshot is recorded once the sweep completes, so one moderation change costs one sweep regardless of how many code frames arrive before the poll; if the sweep's ban check closed the asking connection, sign-in stops without consuming the code or creating a session. The hunt checks a cached account holder against its row before using it (gone or stripped: the live side is dropped and the row is made anew), stripping a live excluded holder replaces its row with a new id, a guest bag is merged only into an account row that exists (a refused merge leaves the unmerged bag live for its tabs), and `cli.js delete-account` snapshots the pre-deletion hunt holder under chat's write lock and forgets only up to that holder id (`maxId`)—doing nothing on the hunt when no pre-deletion hunt record existed or only an already-stripped excluded mark remained—so it clears pre-deletion finds (and any unexcluded stripped row) without reading chat status after commit or wiping a holder replaced and revived by the running server. The automatic flood mute and the row sent back after `terms_accept` are written and read inside the account's own transaction.

**Whisper from the person menu.** With `PM_ENABLED=1` the MMO person menu's Whisper opens the chat's Messages thread
with that player (public build, no social menu): messages go by live `playerId` (the server resolves the account on
that socket now, or answers `pm_refused` for anyone else, as before) with a request id `ref` that the server echoes to the
sending socket only; that echo names the account and the thread continues by pid (merged into an existing thread with
that account). Nothing is sent while the thread's player id now belongs to someone with another name. A cached account
id is never used for this (it can be stale after that player signed out or in again).

**Sign-out and deletion on the client.** Every sign-out (also after a deletion) clears what the account was shown (real
people's lines, selections, ids learnt from lines) and asks for guest history again.

**Mail.** SMTP retries keep the whole send under 20 s, counting the time an attempt took before deciding on another; the
sign-in dialog waits 25 s for an answer. Blocks stay on the server for signed-in accounts as in §1.

**Blocked speech (#150).** Every chat line, phone-strip line and Messages row carries the account pid of its record
(`data-pid`); the MMO shell hides it when that pid or the name on it is blocked, so a renamed, pid-blocked person stays
hidden after leaving and in restored history, and a blocked person's Messages row is hidden (it was only marked before).

**Mail setup.** `docs/chat/MAIL-SETUP.md`. At start (and when chat comes on) the server logs `warn_mail_dev` while
`MAIL_MODE=dev` (codes only in the log) and `warn_auth_dev_echo` while `AUTH_DEV_ECHO=1` (ported from PR #9).

**Off means off.** With chat and PMs off a visitor sees what live shows today: no "Sign in to write", no Account section
in the chat menu, no consent chunk loaded, no new request (`src/ui/social/chat-open.test.js`).
