# MyVaravuSelavu

A personal finance PWA for tracking life in Japan and money sent to India.
Built with React, Vite, Tailwind CSS and Firebase. Yen and rupee records are
calculated separately; remittances connect the two currencies explicitly.

The app has one dark look in suit red, gold and arc-reactor blue. There are no
theme switches, sounds or voices.

## Navigation

The main tabs are Home, History, Reports and Wallet. More contains Work,
People, Month end, Transfers and optional tools.

| Section | Pages |
| --- | --- |
| Wallet | Accounts and cash counting |
| Reports | Spending/savings charts and gains/losses |
| Work | Commute mode (trips/passes), reimbursement claims and payslips |
| People | Individual friends and shared household groups |
| Month end | Summary, bank reconciliation and closing the month |
| Tools | Shopping orders/refunds, trips, notes and settings |

Existing page URLs are preserved. Section tabs connect related workflows without
merging their records or changing their calculations.

History opens on the current month and rolls forward when a new month starts.
Use **Reset** to return to this month and clear History filters, or choose
another month / **All** to review older records. The day picker
supports backdated entries and switches History to that entry's month. The
commute calendar also rolls forward and has a **This month** shortcut. Monthly
reset changes the view only: it does not delete records or zero account balances.

Home is ordered by what is checked daily:

1. The month in one card: net saved, how much of income was kept, where income
   went (spent / sent home / kept), changes against last month and
   safe-to-spend today.
2. Quick Add, **Describe it with AI**, one-tap repeats of recent expenses and
   anything needing attention (payday, recurring items, month review).
3. Spending: today, daily average, a bar per day, pace for the month, the
   biggest expense and the most visited shop.
4. Where it went (top categories), budgets and accounts.
5. **Reports & sharing**, collapsed: last month's report, friend deals and
   image exports.

Use the arrows to view an earlier month and **This month** to come back.

## Entry and financial records

- Quick Add parses shorthand locally, such as `coffee 450`.
- Manual entry supports expenses, split purchases, account movements, prepaid
  top-ups, withdrawals and bonuses. Dictation, conversational entry and receipt
  capture provide additional input paths with confirmation before saving.
- **Scan receipt** on Home: take a photo and the expense sheet opens filled in
  (total, shop, category, date) on the card step. The card printed on the
  receipt, or the one you used last time at that shop, is highlighted; tap it,
  check the summary and save. The total is the paid amount, never the cash
  handed over or the change. Receipt items come back in English.
- **Payslips** (More → Payslips): upload a salary or bonus slip. A payroll
  PDF is read on the phone; a photo, a scan or a re-saved PDF is read by
  Gemini. Every item is shown in English. The page shows the year (earned,
  take-home, paid to the government as tax and as insurance, bonus) with a
  bar per month, a table of every item month by month (tap an item for its
  history, or download it for Excel), and for each month why take-home
  changed. A bonus slip is saved as its own record and never replaces the
  month's salary.
- **History** opens on **All**: payments, income, moves between your own
  accounts (a PayPay top-up from MUFG) and the rest, in one list. After an
  import, **See in History** opens it at that month.
- **One account in History**: chips under the month (MUFG, PayPay, Cash, a
  card) show only what moved that account in the month, with the start
  balance, money in, money out and end balance, by the same rules as the
  Wallet balance (`src/lib/accountView.js`). **Not linked** lists money that
  names no account (no card, only “UPI”, income or a transfer with no
  account), the usual reason an account does not tally; the pencil fixes it.
- **House** (More → House): only what the home costs, rent and bills, never
  food. Rent comes from the payslip (company housing) or a Bills expense named
  rent. Upload an electricity, gas, water or internet bill (photo or PDF): the
  amount, period, usage and due date are read and saved as a Bills payment in
  History on the day you paid it (the due date is offered; Save waits until
  a day is picked), or joined to the payment already there: one of the same
  amount, or a monthly payment of the same kind logged with a guessed amount,
  which takes the real amount. **Your bills** lists every saved bill with the
  day it shows in History; the pencil opens it to fix the paid day, amount or
  dates (the History payment moves with it), or to delete it (with Undo).
  Costs are counted in the month they were paid, as History and Reports count
  them. Each bill shows the cost per day, the
  usage, the price per unit, the change since the last bill split into usage,
  price and days, and the same time last year. Pick your city and the real
  temperature (Open-Meteo, free, no key; only the city is sent) explains the
  change and estimates the next bill. Also: bills to pay, and the share of
  take-home pay the house takes.
- **Change Japanese to English** (Settings): shop names, notes and payslip
  items already saved in Japanese are turned into English. Only those words
  are sent to Gemini, and nothing changes until you tap Save (with Undo).
- Track income, Japan-to-India transfers, recurring transactions and budgets.
- Commute is a mode, off until it is switched on (Commute page or Settings) with
  a route, the cost of one day, a From date and an optional To date. While on it
  works like a recurring payment: each chosen weekday, Japanese public holidays
  excepted, is added when the app is next opened, or Home asks first if you
  prefer. A day that was handled once is never added again, so a deleted day
  stays deleted. Accounts with the old auto-log setting count as switched off.
  While off, Commute leaves the menu and past days are kept.
- Wallet → Import reads screenshots or a statement PDF of MUFG, Pasmo, PayPay,
  Indian bank and UPI app histories into one list to check, yen and rupees
  apart. Each account's history (Wallet → Accounts, tap the account) has
  **Upload screenshot or PDF**: pick the pictures there once and Import reads
  them straight away for that account. After **Add**, a **Saved** card says
  what went to each account (and the bank side of a top-up) with **See in
  History**. A picture with no list on it, or no amounts that can be read, is
  named by its number. A line
  whose direction nothing on the picture shows is never ticked: it waits under
  **Not sure: check these**. PayPay prints money in green and money out in
  black, and that is used when the picture teaches nothing else. `src/lib/statementRead.js` copies out what is printed;
  `src/lib/statementPlan.js` decides locally which way the money went (running
  balance, sign, kind, then colour), leaves out lines the app already has, and
  saves a move between your own accounts once. A UPI payment shown by both the
  UPI app and the bank is saved once too. Pictures are not kept.
- PayPay: a top-up from the bank is saved as your own money moving (bank down,
  PayPay up), once. Money back (返金, a cancelled payment, a bike share such as
  Hello Cycling holding one amount and charging another) is taken off the
  payment it gives back, so only what it really cost is saved; for a payment
  already in the app, ticking the money-back line changes it (with Undo).
  PayPay Points are store money, never yen: points earned, and the part of a
  payment points paid (read from the payment's details, or typed), go to
  PayPay Points on Shopping, and only the yen part counts as spending. When a
  picture shows the points balance, Import compares it too. PayPay in English
  ("160 yen", "500 pt") reads the same as in Japanese. A payment printed
  crossed out or marked Payment Canceled (a bike share's hold) never went
  through: it is shown under Left out and not saved. A payment and the top-up
  PayPay made for it in the same minute stay two lines. A row half hidden at
  the top of a picture, read with another amount than the same minute and name
  on the next picture, waits under **Not sure** instead of being added. A payment of the same
  amount as a House bill, near its dates (gas paid to the landlord, say), is
  that bill: the bill is marked paid from PayPay on that day instead of a
  second payment being added, and if it was added as well, the extra copy is
  removed (with Undo).
- When a history shows a balance, Import compares it with the app's balance on
  the newest day shown (`src/lib/balanceCheck.js`), names the one record that
  explains a difference if there is one, and can set the balance from the picture.
- Home offers to make a payment monthly once the same shop, amount and method
  has come round three months running (`src/lib/monthlyFinder.js`). It never adds
  one without a yes, and a no is remembered in settings (`notMonthly`).
- Linked records use atomic batches where implemented: for example a commute
  trip and its expense, or a group expense and its personal mirror.
- Cash counts, account reconciliation and backup/restore help explain balances.
- Settings → Menu hides pages you do not use. Settings → Fix old records appears
  only while an old pass or paid claim still overstates income.

## AI and privacy

The local shorthand parser works without an AI key. Paste a Gemini key in
Settings → AI, or on the Import page, to use the Gemini features:

| Feature | Where | Default |
| --- | --- | --- |
| Conversational entry | Home → **Describe it with AI**, or a long sentence in Quick Add | On |
| Receipt scanning | Home → **Scan receipt**, or Add expense → camera | Asks once before the first photo (the photo is sent) |
| Screenshot import | Home or Wallet → **Import** | Off until you agree on the page (the pictures are sent) |
| Payslip reading | Payslips → **Upload a payslip** (a photo, or a PDF the phone cannot read itself) | On |
| Bill reading | House → **Upload a bill** | Asks once before the first bill (the bill is sent; only amount, dates and usage are kept) |
| Insight wording | Month review | On |

The model never calculates money. Totals come from the local modules; Gemini
reads text or images, or rewords figures already calculated. Conversational
entry may only use the app's own categories and account names, asks about
anything missing, and saves nothing until confirmed. Requests are capped at 15
a minute and 1,500 a day to stay on the free tier. Two models stand in for each
other: when one is busy, slow or out of quota, `ask()` tries the other at once.

Receipt, payslip and screenshot reading send their images to Google. Other AI features send
their feature-specific input; insight narration uses a restricted context of
calculated figures. Financial calculations remain in the deterministic local
modules. Review the feature descriptions in Settings before use.

The Gemini key is kept in the owner's settings document, which only that login
can read, and is never part of a published build or a backup file
(`src/lib/aiKey.js`). `VITE_GEMINI_API_KEY` in `.env` is read by `npm run dev`
only. Keep billing off on the key's Google project. The other `VITE_*` values are
Firebase's public web configuration and are embedded in the browser build.

## Development

```sh
npm ci
npm run dev
npm run lint
npm test
npm run build
npm run verify
```

`verify` runs lint, tests and a production build. Tests use placeholder Firebase
configuration and mocks; they do not require a live Firebase account. On a
memory-constrained machine, use `npm test -- --maxWorkers=2`.

Copy `.env.example` to `.env` and supply your Firebase web configuration. Enable
email/password authentication and create the intended account in Firebase.
There is no public signup screen. Firestore rules allow an authenticated user
to access their own `users/{uid}/...` subtree and deny other paths; deployment
and account administration remain separate responsibilities.

```sh
firebase deploy --only firestore:rules,firestore:indexes,hosting
```

`npm run deploy` verifies the app and deploys **hosting only**. Deploy rule/index
changes explicitly. CI runs lint, tests and the production build on pull requests
and pushes to main.

## Structure

```text
src/
  components/
    commute/       Calendar, trip forms, passes, recharge and the commute mode switch
    entry/         Capture UI, entry state/save hook and draft confirmation
    dashboard/     Monthly summary and attention widgets
    layout/        Authentication gates, shell and section navigation
    ui/            Reusable sheets, buttons and other controls
  hooks/           Data subscriptions and commute write operations
  lib/             Currency, ledger, parsing, reporting and backup logic
  pages/           Route-level screens
  context/         Authentication and toast providers
```

`useCollection` shares one subscription per user/collection and filters dates
locally. It currently loads whole collections. This is an intentional small-data
tradeoff, not server-side pagination. The PWA caches the application shell;
that alone does not guarantee every data operation works offline.

## Backups

Settings → Backup exports the account's collections and settings to JSON. Home
asks for a new one 30 days after the last (`lastBackupAt` in settings).
Restoring validates the version, collection shapes, record IDs and timestamp
tags before writing. Nested timestamps are preserved in new exports. Older v1
exports may omit collections introduced later.

The confirmation lists collection counts and whether settings are included.
Matching IDs are overwritten; records absent from the backup remain. Download
a current backup before reverting to an older one. Large restores span multiple
commits: an interrupted restore can be partial. Retry the same file to reuse the
same IDs rather than creating duplicates.

The device PIN is a local app lock, not encryption of financial records.

## License

Personal project; not currently licensed for reuse.
