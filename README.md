# Circle

*Built by [Matt Kelly](https://mattshawnkelly.com/workshop/) with an AI agent, one of the tools I make for my own family. More at [mattshawnkelly.com/workshop](https://mattshawnkelly.com/workshop/).*

A private address book for families. It tracks who's related to whom, whose
birthday is coming up, which kids are on which team, and what you know about
each person. It runs on your own computer, and your data stays in plain files
in one folder.

> **Privacy:** your data never leaves your computer. There are no accounts,
> no cloud services and no tracking. Everything you enter lives in `data/`,
> which is git-ignored so it can't be committed by accident.

- **People**: search by any word (name, town, phone digits, team, notes). Each
  person's page shows their household: parents, siblings, kids, partner,
  teammates and friends, plus grandparents, cousins, and nieces/nephews worked
  out from the links you've entered.
- **Birthdays**: the next 90 days. **Gaps**: what's missing. **Complete**: a
  score for each person and a "next up" list.
- **Import**: a phone contacts file (.vcf), a spreadsheet (template provided),
  a pasted team roster, or quick-add one person with their family.
- **Export**: Excel, CSV and vCard (for re-importing into your phone). **Print**:
  a directory, or a directory plus a card for each person.
- **Tags and photos**: tag anyone (`neighbors`, `book-club`) and filter by tag;
  upload a contact photo (kept forever, replaced photos are archived, never deleted).
- Works on a phone (portrait and landscape, with a ☰ Menu on small screens),
  can be added to your home screen, and has a dark mode.

Nothing to install except Node.js. No npm packages.

## Why this exists

I wanted one place that answers the questions a busy parent actually asks:
*whose birthday is coming up, who are my kid's teammates' parents, how is this
person related to that one, what was her husband's name again?* Phone contacts
can't answer those. So I built this, mostly in the early mornings before work,
pair-programming with AI assistants, to serve my own family.

It's a small, personal project, not a product. It's opinionated toward how
our household works, and there are surely rough edges. I'm sharing it as a
portfolio piece and in case it's useful to someone else.

### What's in it, technically

- **Node.js, zero dependencies.** One `server.mjs`, a few modules in `lib/`, and a
  plain-JS front end (no framework, no build step).
- **Files are the database.** Each person is `data/people/<slug>/person.json`.
  Relationships are stored once, in one canonical direction, and inverted in
  memory (`lib/graph-core.mjs`), so "A is parent of B" can never disagree with
  "B is child of A". Grandparents, cousins and in-laws are derived, not stored.
- **Imports are staged, never auto-merged.** Contacts files, spreadsheets and
  pasted team rosters go into a review queue; you approve each match.
- **Privacy by default.** Binds to `127.0.0.1`, refuses to listen on the network
  without a password, scrypt password hashing, same-origin JSON-only writes, and
  a `privacy-check` script that fails CI if real-looking phones or emails are
  ever committed.

## Screenshots

All screenshots use the built-in demo data. The Sample family is invented.

| A person and their household | On a phone |
|---|---|
| ![Person view](docs/people.png) | <img src="docs/mobile.png" alt="Phone view" width="280"> |

| Birthdays | Gaps — what's missing |
|---|---|
| ![Birthdays](docs/birthdays.png) | ![Gaps](docs/gaps.png) |

### Try it with demo data

```
npm run demo     # starts on a throwaway data folder with the invented Sample family loaded
npm run smoke    # boots, loads the demo, and checks the main endpoints, photo upload, tags and export
```

Your real `data/` folder isn't touched by either. In a normal install you can
also use **Settings → Load demo data** and remove it again with one click.

## Quick start

### Windows

1. Install **Node.js LTS** from <https://nodejs.org> and accept the defaults.
2. Unzip this folder somewhere, e.g. `Documents\circle`.
3. Double-click **`start.bat`**. A browser opens at <http://127.0.0.1:8430>.
   Keep the black window open while you use it; close it to stop.

### Mac (or Linux)

1. Install **Node.js LTS** from <https://nodejs.org>.
2. Open Terminal in this folder and run `node server.mjs`.
3. Open <http://127.0.0.1:8430>. Press Ctrl+C in Terminal to stop.

### Docker

```
docker build -t circle .
docker run -d --name circle -p 127.0.0.1:8430:8430 -v people-data:/data circle
```

### First run

You enter your name, a household name, your **focus people** (usually your
kids — their friends, teammates and friends' parents get priority throughout
the app), an optional password, and whether to **stay signed in for 30 days**
or **sign out when the app restarts**. If you set a password you're shown a
**recovery code** once — print it or write it down (see *If you get locked out*).

Other ways to start it:

```
node server.mjs --port 9000                      # another port
set PG_DATA=D:\PeopleData && node server.mjs     # Windows: keep data elsewhere
PG_DATA=~/people-data node server.mjs            # Mac/Linux: keep data elsewhere

All settings (`PORT`, `HOST`, `PG_DATA`) are environment variables; see `.env.example`.
```

### Your app's name and icon

The name in the title bar, browser tab and home-screen icon comes from
**Settings → App name** (default "Circle"). To change the icon, replace
these files in `public/` with your own PNGs of the same size:
`icon-192.png` (192×192), `icon-512.png` (512×512) and
`apple-touch-icon.png` (180×180, used by iPhone). On a phone, open the app and
choose **Add to Home Screen**.

## Where your data lives

Everything is stored under `data/`, or under the `PG_DATA` folder if you set one:

```
data/
  settings.json             your name, focus people, leagues, app name, password + recovery-code hashes
  sessions.json             signed-in devices (only with "stay signed in"; hashed tokens)
  people/<name>/person.json one file per person: the source of truth
  imports/                  uploaded files waiting for review, plus your skip decisions
```

**To back up, copy the `data` folder.** To move to a new PC, copy the app
folder and the `data` folder together. The app ships with an empty `data`
folder; it has no people in it until you add them.

## Getting people in

**Import → 1 · Contacts file (.vcf)**
- *iPhone*: open Contacts → Lists → long-press **All Contacts** → **Export**,
  save to Files, then upload the file.
- *iCloud.com*: open Contacts → select all → ⚙ → **Export vCard**.
- *Google*: go to contacts.google.com → **Export** → vCard.

Nothing is saved until you approve it. On the review screen:
- Each card is checked against the people you already have. A matching **email**
  counts as the same person. So does a matching **phone number with the same
  surname** (shared home lines don't count on their own). Those merge when you
  approve.
- If only the **name** matches, nothing is merged automatically. The card says
  *"Possible match: Sam Rivera — same person?"* with **Merge** and **New
  person** buttons, and you choose. (Approve all skips over these and leaves
  them for you.)
- When a card is merged, blank fields are filled and new phone numbers and
  emails are added. When the card disagrees with what you have (e.g. a
  different birthday), both values are kept as a **conflict** for you to
  settle. Nothing is overwritten.
- Untick any detail you don't want to import. You can also add a link to
  someone ("friend of …").
- Cards are shown 25 at a time. **Approve all** applies to the current batch.
  **Skip** is remembered, so if you upload the same file next month, skipped
  cards won't come back.
- If you approve two cards for the same person in one batch, they're merged
  into one record.

**2 · Spreadsheet**: download the template (.xlsx or .csv). It has the same
columns as Export. Fill it in and upload it, and it goes through the same
review screen. An export from this app can be re-imported the same way.

**3 · Team roster**: paste one player per line (`Sam Rivera 12`,
`#12 Sam Rivera`, `Rivera, Sam`). Choose the sport, season, league, team and
grade/age group, and which focus person plays on the team:
- If you pick a focus person, every approved player is linked as their
  **teammate**. (Teammate, not friend: a roster only proves they were on the
  same team.)
- If you pick **nobody**, players get the program tag only, with no links.
  Use this for other teams in the same league.

Tags look like `⚽SOC-G6-F26·BLUE`, meaning soccer, 6th grade, Fall 2026, team
Blue. People who share the part before `·` were in the same program and grade;
people who share the whole tag played on the same team. Add your leagues in
Settings (`Northside Youth Soccer = NYS`) to get short codes.

**4 · Quick add** (the **+ Person** button): enter a name, then use
**+ parent / sibling / child / spouse / friend** to add family and friends in
the same form. A name that already exists is linked to that person; a new name
creates a placeholder record you can fill in later.

**Demo data**: Settings → *Load demo data* adds 7 obviously fictional people
(the Sample and Example families). *Remove demo data* deletes them all.

## Security

- By default the app only listens on **127.0.0.1**, so only this computer can
  open it.
- **Password** (optional, set at first run or in Settings): stored as a salted
  **scrypt** hash using Node's built-in crypto. Logging in sets an
  `HttpOnly; SameSite=Strict` cookie, also marked `Secure` behind HTTPS.
- **Staying signed in**: choose at first run or in Settings.
  *Stay signed in for 30 days* keeps your login across app restarts (only a
  hash of each login token is saved, in `data/sessions.json`).
  *Sign out when the app restarts* keeps logins in memory only. Changing the
  password signs everyone out.
- The app **won't start** listening on all network interfaces (`0.0.0.0`)
  unless a password is set.
- Changes are only accepted as JSON from the same site, which blocks other
  websites from sending changes to it (cross-site request forgery). Pages are
  sent with `no-store` caching and `noindex` headers, and can't be embedded in
  other sites.
- To use it from your phone on home Wi-Fi: set a password first, then set
  `"host"` in `data/settings.json` to this PC's local address (e.g.
  `192.168.1.20`), restart, and open `http://192.168.1.20:8430` on the phone.

## If you get locked out

You can't be locked out for good. There are three ways back in:

1. **Recovery code.** When you set a password, the app shows a recovery code
   like `ABCD-EFGH-JKLM-NPQR` once. Print it or write it down. On the login
   screen, click **Forgot password? Use recovery code**, type the code and a
   new password. You're signed in, and you get a **new** code (the old one
   stops working). You can also make a new code any time in Settings.
2. **Reset on the computer itself.** On the computer that runs the app,
   double-click **`reset-password.bat`** (Windows) or run
   `node reset-password.mjs` (Mac/Linux, in this folder). Type a new password,
   or just press Enter to turn the password off. It also signs everyone out,
   clears any lockout, and prints a new recovery code. Your people aren't
   touched. This only works on that computer, which is the point: someone on
   the internet can't do it.
3. **Wait 15 minutes.** After 5 wrong passwords, logins pause for 15 minutes,
   then work again. This pause is never permanent, and restarting the app
   also clears it.

## Sharing it

- **As a zip**: run `npm run package`. It runs the privacy check, then builds
  `circle-<version>.zip` in your temp folder (`/tmp` on Mac/Linux) with
  an empty `data/` folder. Your own data is never included.
- **On GitHub**: `data/`, `.vcf`, `.xlsx`, `.csv`, `.zip` and `.env` files are
  git-ignored. `npm run privacy-check` fails if any personal data, real-looking
  email address or phone number is in the files to be published (fictional
  `example.com` addresses and `555-01xx` numbers are fine). GitHub Actions runs
  it plus a syntax check on every push. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Requirements

Node.js 20 or newer. No npm packages: the Excel reader and writer, the vCard
parser, the zip packager and the password hashing all use Node's built-in modules.

## License

[MIT](LICENSE)

Built by Matt Kelly, with a lot of help from AI.
