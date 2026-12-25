# Project maintenance review

Updated: 2026-12-21.

## What changed in this round

- **One look.** The Jarvis assistant, HUD layers, theme and suit switches,
  sounds, spoken voice and confetti are removed. The app is dark only, with an
  Iron Man palette set in the `@theme` block of `src/index.css` (indigo tokens
  are remapped to gold and red, neutral to gunmetal, plus `--color-arc`).
  Charts use one fixed palette in `src/lib/chartTheme.js`. `framer-motion` is
  no longer a dependency.
- **Home rebuilt** around tested figures in `src/lib/dashboardStats.js`: the
  month card (`MonthHero`), spending (`SpendingCard`), top categories,
  budgets and accounts.
- **Gemini features kept and reachable:** conversational entry (Home →
  Describe it, or a long sentence in Quick Add), receipt scanning (Home →
  Scan receipt; fills the sheet, suggests the card and category), payslip
  reading (every line in English; year totals, paid to the government, item
  table by month, why take-home changed, bonus slips kept apart;
  `src/lib/payslipBook.js`), Change Japanese to English (`src/lib/toEnglish.js`), bill reading on the House
  page (`src/lib/billRead.js`; the costs, why a bill changed and the next-bill
  estimate are worked out on the device in `src/lib/houseCosts.js`, with
  temperatures from Open-Meteo in `src/lib/weather.js`) and insight wording on Month review. `unavailableReason()` in
  `src/lib/ai.js` gives the one message shown when a feature cannot run.
- **Money fixes.** About 80 bugs were fixed across wallet, ledger, entry,
  settings, history, groups, commute, claims, payslips and reports. The main
  themes:
  - transfers are classified by `transferKind()` in `money.js`, so only yen
    sent to India counts as "sent home";
  - card balances include money moved off a card;
  - office costs paid back (separately or inside salary) are an account
    credit, not income;
  - deletes take their linked records with them in one commit;
  - recurring items post missed months without duplicates;
  - empty dates are refused instead of saved.
  - Most pages save through the outbox (`queueOps`), so saving works
    offline and never waits on the server.

- **Screenshot import** (`statementRead.js`, `statementPlan.js`,
  `balanceCheck.js`) for Japanese and Indian histories. The model is asked only
  for what is printed; asked for a plus or minus it derives one from the colour,
  which would override what red means for that bank.
- **The Gemini key moved** out of the bundle into the owner's settings
  (`aiKey.js`): new Google keys cannot be limited to a website.
- **Home reminders:** a monthly backup, and repeating payments found in the
  records.

## Validation

`npm run lint` is clean, 147 test files / 2,168 tests pass, and the production
build succeeds. Hosting was deployed on 2026-12-25. Tests use mocked data;
they do not prove live Firebase rules or every historical data shape.

## Known limits

- Screenshot reading was checked against the real Gemini API on 2026-12-20 with
  six made-up screenshots (MUFG with and without a balance, Pasmo, PayPay, an
  Indian bank, a UPI app). It has not been tried on real ones, whose layout may
  differ.
- Rupees paid as plain “UPI” move no balance, so a bank's balance check can only
  point that out.
- Passes without `expenseId` and claims paid before this round keep the old
  income overstatement until fixed by hand in Settings → Fix old records
  (`src/lib/repairOld.js`). It shows only while something is left to fix.
- Receipt photos (shrunk to 300 KB) are stored as base64 inside `officeReimbursements` and also
  travel through the outbox's localStorage copy. When that overflows, the biggest
  item is left out of the copy and the rest are kept.
- A move between two accounts now deletes its fee with it (`feeForMove`). Fees
  recorded before 2026-12-20, and fees on card top-ups and withdrawals, do not.
- Missed recurring months older than three are not posted.
- Existing shared groups have no join dates for current members.
- A rename touching more than 450 records is split into several commits.
- The Gemini key is in the owner's settings document, not in the site. The app
  cannot see whether billing is off on its Google project.
