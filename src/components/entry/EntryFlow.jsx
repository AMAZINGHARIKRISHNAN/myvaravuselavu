import { ArrowLeftRight } from 'lucide-react'
import Keypad from './Keypad'
import CategoryGrid from './CategoryGrid'
import PaymentMethodGrid from './PaymentMethodGrid'
import BottomSheet from '../ui/BottomSheet'
import { formatByCountry, formatJPY } from '../../lib/format'
import { topAmounts } from '../../lib/quickAmounts'
import { normalizeStore } from '../../lib/stores'
import { isRouteCategory, swapRoute } from '../../lib/route'
import { fundingSources } from '../../lib/money'
import { CATEGORIES, CATEGORY_ICONS } from '../../lib/constants'
import ReceiptCapture from './ReceiptCapture'
import { useEntryFlow } from './useEntryFlow'
import { STEPS, STEP_LABELS, MOVE_REASONS } from './entryFlowConfig'

export default function EntryFlow({ initial, initialDate, receipt, onMoveMoney, onClose, onSaved }) {
  const {
    groups,
    groupOptions,
    stepIndex,
    setStepIndex,
    amount,
    setAmount,
    category,
    paymentMethod,
    setPaymentMethod,
    country,
    setCountry,
    note,
    setNote,
    receiptLines,
    store,
    setStore,
    storeSuggestions,
    fromPlace,
    setFromPlace,
    toPlace,
    setToPlace,
    placeSuggestions,
    dateStr,
    setDateStr,
    saving,
    error,
    topUpCard,
    isTopUp,
    topUpMeta,
    isCompanyCard,
    selfFundedCards,
    moveDirection,
    isMove,
    isCredit,
    isWithdraw,
    isSplit,
    isBonus,
    isExpense,
    splitRows,
    setSplitRows,
    whoFor,
    setWhoFor,
    forFriend,
    setGroupId,
    selectedGroup,
    splitMode,
    setSplitMode,
    friends,
    amountNum,
    splitCalcs,
    splitTotal,
    splitLeft,
    setSplitField,
    friendCalcs,
    sharesTotal,
    duesTotal,
    myPart,
    setFriendField,
    addFriendRow,
    removeFriendRow,
    step,
    accounts,
    goNext,
    goBack,
    applyReceipt,
    handleSelectPayment,
    handleSelectSpecial,
    handleSelectMove,
    handleSelectTopUp,
    handleSelectCategory,
    handleSave
  } = useEntryFlow({ initial, initialDate, receipt, onClose, onSaved })

  return (
    <BottomSheet onClose={onClose}>
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={goBack}
          className="flex items-center gap-1 text-sm font-medium text-gray-500 transition-transform active:scale-90 dark:text-gray-400"
        >
          {stepIndex === 0 ? 'Cancel' : '← Back'}
        </button>

        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
          {step === 'payment' && isTopUp
            ? 'Paid from'
            : step === 'payment' && isMove
              ? 'Which account'
              : step === 'payment' && isWithdraw
                ? 'From account'
                : step === 'payment' && isBonus
                  ? 'Landed in'
                : step === 'category' && isSplit
                  ? 'Split'
                  : STEP_LABELS[step]}
          <span className="text-gray-300 dark:text-neutral-600"> · {stepIndex + 1}/{STEPS.length}</span>
        </span>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex tap-target h-8 w-8 items-center justify-center rounded-full border border-gray-300/60 bg-gray-100 text-gray-500 transition-transform active:scale-90 dark:border-transparent dark:bg-neutral-800 dark:text-gray-400"
        >
          ✕
        </button>
      </div>

      <div className="flex gap-1.5">
        {STEPS.map((s, i) => (
          <span
            key={s}
            className={`h-1 flex-1 rounded-full transition-colors duration-200 ${
              i <= stepIndex
                ? 'bg-indigo-500'
                : 'bg-gray-200 dark:bg-neutral-700'
            }`}
          />
        ))}
      </div>

      {/* The currency is not settled until the payment step, but the last
          entry's country is a good guess — so a run of rupee expenses shows ₹
          and an un-dimmed decimal point from the very first keystroke. */}
      {step === 'amount' && (
        <>
          <Keypad
            value={amount}
            onChange={setAmount}
            onNext={goNext}
            quickAmounts={topAmounts(3, country || 'JP')}
            country={country || 'JP'}
          />
          {/* Offered beside the keypad, never instead of it. A receipt fills
              the fields in and then stops — the card is still chosen by hand,
              because the card is what decides the currency, and Save is still
              the only thing that writes. */}
          {!initial && <ReceiptCapture onDraft={applyReceipt} />}
        </>
      )}

      {step === 'category' && (
        <>
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">Category</h2>
          <CategoryGrid value={category} onSelect={handleSelectCategory} />

          {/* Not spending — loading a prepaid card. Picking one here turns the
              rest of the flow into a top-up: money leaves the account you pick
              next and lands on the card's balance. */}
          {/* Only cards you actually fund yourself. Company cards (Edenred)
              are loaded by the employer, so there's nothing to top up here. */}
          {!initial?.id && selfFundedCards.length > 0 && (
            <div className="w-full max-w-xs mx-auto space-y-2">
              <p className="text-center text-[11px] text-gray-400 dark:text-gray-500">
                or load a card (not an expense)
              </p>
              <div className={`grid gap-2.5 ${selfFundedCards.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {selfFundedCards.map((card) => (
                  <button
                    key={card.name}
                    type="button"
                    onClick={() => handleSelectTopUp(card)}
                    className={`flex items-center justify-center gap-1.5 rounded-2xl border py-3 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                      topUpCard === card.name
                        ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500'
                        : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                    }`}
                  >
                    <span className="text-lg">{card.emoji}</span> Top up {card.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Neither spending nor salary: money that just landed in (or left)
              an account — interest, a fee, a UPI credit. Only the balance of
              the account picked next moves. */}
          {!initial?.id && accounts.length > 0 && (
            <div className="w-full max-w-xs mx-auto space-y-2">
              <p className="text-center text-[11px] text-gray-400 dark:text-gray-500">
                or money in / out of an account
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { key: 'credit', label: '➕ Credited', active: 'border-emerald-600 bg-emerald-600 dark:border-emerald-500 dark:bg-emerald-500' },
                  { key: 'debit', label: '➖ Debited', active: 'border-red-500 bg-red-500' },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => handleSelectMove(opt.key)}
                    className={`rounded-2xl border py-3 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                      moveDirection === opt.key
                        ? `${opt.active} text-white`
                        : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Cash out of the bank, and a lump sum broken into its parts. */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleSelectSpecial('withdraw')}
                  className={`rounded-2xl border py-3 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                    isWithdraw
                      ? 'border-amber-500 bg-amber-500 text-white'
                      : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                  }`}
                >
                  🏧 Withdrew cash
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSpecial('split')}
                  className={`rounded-2xl border py-3 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                    isSplit
                      ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                      : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                  }`}
                >
                  🧾 Split it up
                </button>
              </div>

              {/* Money on top of everything else. Books income like salary AND
                  counts as profit, because none of it replaces a cost. */}
              <button
                type="button"
                onClick={() => handleSelectSpecial('bonus')}
                className={`w-full rounded-2xl border py-3 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                  isBonus
                    ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500'
                    : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                }`}
              >
                🎉 Bonus received
              </button>

              {/* Your own money changing place. It belongs beside "Withdrew
                  cash" and the card top-ups because it is the same idea —
                  and it is the only one of them that can go in any direction. */}
              {onMoveMoney && (
              <button
                type="button"
                onClick={() => {
                  if (navigator.vibrate) navigator.vibrate(8)
                  // The amount was typed on step 1 — carry it across rather
                  // than making it be typed a second time.
                  onMoveMoney({ amount: amountNum, dateStr })
                }}
                className="w-full rounded-2xl border border-gray-300/60 bg-gray-100 py-3 text-sm font-medium text-gray-800 transition-transform duration-75 active:scale-90 touch-manipulation dark:border-transparent dark:bg-neutral-800 dark:text-gray-100"
              >
                ↔ Move money between my accounts
              </button>
              )}
            </div>
          )}
        </>
      )}

      {step === 'payment' && isBonus && (
        <>
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Where did it land?
          </h2>
          <div className="w-full max-w-xs mx-auto space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              {[...accounts.map((a) => ({ key: a.id, label: a.label, country: a.country || 'JP' })),
                { key: 'cash', label: 'Cash', country: 'JP' }].map((a) => (
                <button
                  key={a.key}
                  type="button"
                  onClick={() => {
                    if (navigator.vibrate) navigator.vibrate(8)
                    setPaymentMethod(a.label)
                    setCountry(a.country)
                    goNext()
                  }}
                  className={`rounded-2xl border py-3 px-2 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                    paymentMethod === a.label
                      ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500'
                      : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                  }`}
                >
                  {a.label === 'Cash' ? '💵' : a.country === 'IN' ? '🇮🇳' : '🇯🇵'} {a.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-500">
              Enter what actually reached you, after tax — that's the number the account moved by.
            </p>
          </div>
        </>
      )}

      {step === 'payment' && isWithdraw && (
        <>
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Out of which account?
          </h2>
          <div className="w-full max-w-xs mx-auto space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              {accounts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    if (navigator.vibrate) navigator.vibrate(8)
                    setPaymentMethod(a.label)
                    setCountry(a.country || 'JP')
                    goNext()
                  }}
                  className={`rounded-2xl border py-3 px-2 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                    paymentMethod === a.label
                      ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                      : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                  }`}
                >
                  {a.country === 'IN' ? '🇮🇳' : '🇯🇵'} {a.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-500">
              The account goes down and your cash on hand goes up by the same — never spending,
              just money changing form.
            </p>
          </div>
        </>
      )}

      {step === 'payment' && isMove && (
        <>
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            {isCredit ? 'Credited to which account?' : 'Debited from which account?'}
          </h2>
          <div className="w-full max-w-xs mx-auto space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              {accounts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    if (navigator.vibrate) navigator.vibrate(8)
                    setPaymentMethod(a.label)
                    setCountry(a.country || 'JP')
                    goNext()
                  }}
                  className={`rounded-2xl border py-3 px-2 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                    paymentMethod === a.label
                      ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                      : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                  }`}
                >
                  {a.country === 'IN' ? '🇮🇳' : '🇯🇵'} {a.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-500">
              Indian accounts count in ₹, Japanese ones in ¥. For notes in your pocket use the Cash
              page instead — it's counted, not tracked here.
            </p>
          </div>
        </>
      )}

      {step === 'payment' && isTopUp && (
        <>
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Paid from
          </h2>
          <div className="w-full max-w-xs mx-auto space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              {fundingSources(accounts, 'JP').map((label) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    if (navigator.vibrate) navigator.vibrate(8)
                    setPaymentMethod(label)
                    goNext()
                  }}
                  className={`rounded-2xl border py-3 px-2 text-sm font-medium transition-transform duration-75 active:scale-90 touch-manipulation ${
                    paymentMethod === label
                      ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                      : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-500">
              That account's balance goes down by {formatJPY(amountNum)} and {topUpCard} goes up by
              the same. Cash isn't balance-tracked, so picking it only credits the card.
            </p>
          </div>
        </>
      )}

      {step === 'payment' && (isExpense || isSplit) && (
        <>
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Payment method
          </h2>
          <PaymentMethodGrid
            accounts={accounts}
            value={paymentMethod}
            country={country}
            onSelect={handleSelectPayment}
          />
        </>
      )}

      {step === 'confirm' && isTopUp && (
        <div className="space-y-4 w-full max-w-xs mx-auto">
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Confirm top-up
          </h2>
          <div className="max-w-full break-all text-center text-3xl font-bold tabular-nums text-gray-900 dark:text-gray-100 sm:text-4xl">
            {formatJPY(amountNum)}
          </div>

          {/* The whole point, spelled out: where it leaves, where it lands. */}
          <div className="rounded-xl border border-gray-200 bg-gray-100/80 p-3 text-sm dark:border-transparent dark:bg-neutral-800/50">
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-500 dark:text-gray-400">
                {isCompanyCard ? 'Loaded by' : 'Out of'}
              </span>
              <span className="font-semibold text-red-500 dark:text-red-400">
                {isCompanyCard ? 'Company' : paymentMethod || 'Select'}
                {!isCompanyCard && paymentMethod && paymentMethod !== 'Cash'
                  ? ` −${formatJPY(amountNum)}`
                  : ''}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-gray-500 dark:text-gray-400">Onto</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                {topUpMeta?.emoji} {topUpCard} +{formatJPY(amountNum)}
              </span>
            </div>
          </div>

          {!isCompanyCard && (
            <button
              type="button"
              onClick={() => setStepIndex(STEPS.indexOf('payment'))}
              className="w-full rounded-xl border border-gray-300/60 bg-gray-100 px-3 py-2 text-left text-sm dark:border-transparent dark:bg-neutral-800"
            >
              <span className="block text-xs text-gray-500 dark:text-gray-400">Paid from</span>
              <span className="dark:text-gray-100">{paymentMethod || 'Select'}</span>
            </button>
          )}

          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Date
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="input"
            />
          </label>

          <input
            type="text"
            placeholder="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="input"
          />

          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            {isCompanyCard
              ? `${topUpCard} is loaded by your company — nothing is taken from your own money.`
              : `This isn't spending. It becomes an expense later, when you actually pay with ${topUpCard} — so it never double-counts.`}
          </p>

          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="button"
            disabled={saving || amountNum <= 0 || (!isCompanyCard && !paymentMethod) || !dateStr}
            onClick={handleSave}
            className="btn-primary w-full py-3 text-sm"
          >
            {saving ? 'Saving…' : `Load ${formatJPY(amountNum)} onto ${topUpCard}`}
          </button>
        </div>
      )}

      {step === 'confirm' && isWithdraw && (
        <div className="space-y-4 w-full max-w-xs mx-auto">
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Confirm withdrawal
          </h2>
          <div className="max-w-full break-all text-center text-3xl font-bold tabular-nums text-gray-900 dark:text-gray-100 sm:text-4xl">
            {formatByCountry(amountNum, country || 'JP')}
          </div>

          <div className="rounded-xl border border-gray-200 bg-gray-100/80 p-3 text-sm dark:border-transparent dark:bg-neutral-800/50">
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-500 dark:text-gray-400">Out of</span>
              <span className="font-semibold text-red-500 dark:text-red-400">
                {paymentMethod || 'Select'} −{formatByCountry(amountNum, country || 'JP')}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-gray-500 dark:text-gray-400">Into</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                💵 Cash +{formatByCountry(amountNum, country || 'JP')}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setStepIndex(STEPS.indexOf('payment'))}
            className="w-full rounded-xl border border-gray-300/60 bg-gray-100 px-3 py-2 text-left text-sm dark:border-transparent dark:bg-neutral-800"
          >
            <span className="block text-xs text-gray-500 dark:text-gray-400">From account</span>
            <span className="dark:text-gray-100">{paymentMethod || 'Select'}</span>
          </button>

          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Date
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="input"
            />
          </label>

          <input
            type="text"
            placeholder="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="input"
          />

          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            Count it on the Cash page whenever you want the notes and coins to match exactly. To
            log what you then spend it on, start a new entry and pick 🧾 Split it up.
          </p>

          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="button"
            disabled={saving || amountNum <= 0 || !paymentMethod || !dateStr}
            onClick={handleSave}
            className="btn-primary w-full py-3 text-sm"
          >
            {saving ? 'Saving…' : `Log withdrawal · ${formatByCountry(amountNum, country || 'JP')}`}
          </button>
        </div>
      )}

      {step === 'confirm' && isSplit && (
        <div className="space-y-4 w-full max-w-xs mx-auto">
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            What did it go on?
          </h2>
          <div className="max-w-full break-all text-center text-3xl font-bold tabular-nums text-gray-900 dark:text-gray-100 sm:text-4xl">
            {formatByCountry(amountNum, country || 'JP')}
          </div>

          {/* Running tally: what's accounted for, what's still in your pocket. */}
          <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-gray-100/80 px-3 py-2 text-xs dark:border-transparent dark:bg-neutral-800/50">
            <span className="text-gray-500 dark:text-gray-400">
              {formatByCountry(splitTotal, country || 'JP')} logged
            </span>
            <span
              className={`font-semibold ${
                splitLeft < -0.01
                  ? 'text-red-500 dark:text-red-400'
                  : splitLeft > 0.01
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {splitLeft < -0.01
                ? `${formatByCountry(Math.abs(splitLeft), country || 'JP')} over`
                : splitLeft > 0.01
                  ? `${formatByCountry(splitLeft, country || 'JP')} left`
                  : 'All accounted for ✓'}
            </span>
          </div>

          <div className="space-y-2">
            {splitCalcs.map((r, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <input
                  type="text"
                  placeholder={`What ${i + 1}? e.g. lunch`}
                  value={r.what}
                  onChange={(e) => setSplitField(i, 'what', e.target.value)}
                  className="input min-w-0 flex-1"
                />
                <select
                  value={r.category}
                  onChange={(e) => setSplitField(i, 'category', e.target.value)}
                  className="input w-24 shrink-0"
                  aria-label={`Category for line ${i + 1}`}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_ICONS[c]} {c}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  inputMode="decimal"
                  placeholder="0"
                  value={r.amount}
                  onChange={(e) => setSplitField(i, 'amount', e.target.value)}
                  className="input w-20 shrink-0"
                />
                {splitRows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSplitRows((rows) => rows.filter((_, idx) => idx !== i))}
                    aria-label={`Remove line ${i + 1}`}
                    className="mt-1.5 flex h-7 w-6 shrink-0 items-center justify-center rounded-full text-gray-400 hover:text-red-500 active:scale-90 dark:text-gray-500"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                setSplitRows((rows) => [...rows, { what: '', category: 'Food', amount: '' }])
              }
              className="rounded-lg border border-dashed border-gray-300 py-2 text-xs font-medium text-gray-500 hover:border-indigo-400 hover:text-indigo-600 active:scale-[0.98] dark:border-neutral-700 dark:text-gray-400 dark:hover:text-indigo-400"
            >
              ＋ Add line
            </button>
            {/* Drops whatever is unaccounted for into the last line. */}
            <button
              type="button"
              disabled={splitLeft <= 0.01}
              onClick={() =>
                setSplitRows((rows) =>
                  rows.map((r, idx) =>
                    idx === rows.length - 1
                      ? { ...r, amount: String((parseFloat(r.amount) || 0) + splitLeft) }
                      : r
                  )
                )
              }
              className="rounded-lg border border-dashed border-gray-300 py-2 text-xs font-medium text-gray-500 disabled:opacity-40 hover:border-indigo-400 hover:text-indigo-600 active:scale-[0.98] dark:border-neutral-700 dark:text-gray-400 dark:hover:text-indigo-400"
            >
              Use the rest
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 text-sm">
            <button
              type="button"
              onClick={() => setStepIndex(STEPS.indexOf('payment'))}
              className="rounded-xl border border-gray-300/60 bg-gray-100 px-3 py-2 text-left dark:border-transparent dark:bg-neutral-800"
            >
              <span className="block text-xs text-gray-500 dark:text-gray-400">Paid with</span>
              <span className="dark:text-gray-100">{paymentMethod || 'Select'}</span>
            </button>
            <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
              Date
              <input
                type="date"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="input"
              />
            </label>
          </div>

          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            Each line is saved as its own expense, so categories and charts stay accurate. Anything
            left over is simply still in your hand — it isn't logged as spending.
          </p>

          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="button"
            disabled={saving || splitTotal <= 0 || !paymentMethod || !dateStr}
            onClick={handleSave}
            className="btn-primary w-full py-3 text-sm"
          >
            {saving
              ? 'Saving…'
              : `Log ${splitCalcs.filter((r) => r.value > 0).length} spend${
                  splitCalcs.filter((r) => r.value > 0).length === 1 ? '' : 's'
                }`}
          </button>
        </div>
      )}

      {step === 'confirm' && isBonus && (
        <div className="space-y-4 w-full max-w-xs mx-auto">
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Confirm bonus
          </h2>
          <div className="max-w-full break-all text-center text-3xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-4xl">
            +{formatByCountry(amountNum, country || 'JP')}
          </div>

          <button
            type="button"
            onClick={() => setStepIndex(STEPS.indexOf('payment'))}
            className="w-full rounded-xl border border-gray-300/60 bg-gray-100 px-3 py-2 text-left text-sm dark:border-transparent dark:bg-neutral-800"
          >
            <span className="block text-xs text-gray-500 dark:text-gray-400">Landed in</span>
            <span className="dark:text-gray-100">{paymentMethod || 'Select'}</span>
          </button>

          <div className="space-y-1.5">
            <input
              type="text"
              placeholder="What for? e.g. Summer bonus"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="input"
            />
            <div className="flex flex-wrap gap-1.5">
              {['Summer bonus', 'Winter bonus', 'Performance', 'Incentive', 'Allowance'].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setNote(note === r ? '' : r)}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all active:scale-95 touch-manipulation ${
                    note === r
                      ? 'bg-emerald-600 text-white dark:bg-emerald-500'
                      : 'border border-gray-300/60 bg-white text-gray-600 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Date
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="input"
            />
          </label>

          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            Books {formatByCountry(amountNum, country || 'JP')} of income into{' '}
            {paymentMethod || 'that account'} and counts the whole thing as profit — a bonus doesn't
            replace anything you spent. Log it here only; adding it as income too would count it
            twice.
          </p>

          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="button"
            disabled={saving || amountNum <= 0 || !paymentMethod || !dateStr}
            onClick={handleSave}
            className="btn-primary w-full py-3 text-sm"
          >
            {saving ? 'Saving…' : `Log ${formatByCountry(amountNum, country || 'JP')} bonus`}
          </button>
        </div>
      )}

      {step === 'confirm' && isMove && (
        <div className="space-y-4 w-full max-w-xs mx-auto">
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Confirm {isCredit ? 'credit' : 'debit'}
          </h2>
          <div
            className={`max-w-full break-all text-center text-3xl font-bold tabular-nums sm:text-4xl ${
              isCredit ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'
            }`}
          >
            {isCredit ? '+' : '−'}
            {formatByCountry(amountNum, country || 'JP')}
          </div>

          <button
            type="button"
            onClick={() => setStepIndex(STEPS.indexOf('payment'))}
            className="w-full rounded-xl border border-gray-300/60 bg-gray-100 px-3 py-2 text-left text-sm dark:border-transparent dark:bg-neutral-800"
          >
            <span className="block text-xs text-gray-500 dark:text-gray-400">
              {isCredit ? 'Credited to' : 'Debited from'}
            </span>
            <span className="dark:text-gray-100">{paymentMethod || 'Select'}</span>
          </button>

          {/* Why it moved — one tap for the usual reasons, or type your own. */}
          <div className="space-y-1.5">
            <input
              type="text"
              placeholder="Why? e.g. bank interest"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="input"
            />
            <div className="flex flex-wrap gap-1.5">
              {MOVE_REASONS[moveDirection].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setNote(note === r ? '' : r)}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all active:scale-95 touch-manipulation ${
                    note === r
                      ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                      : 'border border-gray-300/60 bg-white text-gray-600 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Date
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="input"
            />
          </label>

          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            Only {paymentMethod || 'that account'}'s balance moves — this is never counted as
            spending or income, so your month totals stay honest.
          </p>

          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="button"
            disabled={saving || amountNum <= 0 || !paymentMethod || !dateStr}
            onClick={handleSave}
            className="btn-primary w-full py-3 text-sm"
          >
            {saving
              ? 'Saving…'
              : `${isCredit ? 'Credit' : 'Debit'} ${formatByCountry(amountNum, country || 'JP')}`}
          </button>
        </div>
      )}

      {step === 'confirm' && isExpense && (
        <div className="space-y-4 w-full max-w-xs mx-auto">
          <h2 className="text-center text-sm font-medium text-gray-500 dark:text-gray-400">Confirm</h2>
          <div className="max-w-full break-all text-center text-3xl font-bold tabular-nums text-gray-900 dark:text-gray-100 sm:text-4xl">
            {formatByCountry(parseFloat(amount) || 0, country)}
          </div>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <button
              type="button"
              onClick={() => setStepIndex(1)}
              className="rounded-xl border border-gray-300/60 bg-gray-100 px-3 py-2 text-left dark:border-transparent dark:bg-neutral-800"
            >
              <span className="block text-xs text-gray-500 dark:text-gray-400">Category</span>
              <span className="dark:text-gray-100">{category || 'Select'}</span>
            </button>
            <button
              type="button"
              onClick={() => setStepIndex(2)}
              className="rounded-xl border border-gray-300/60 bg-gray-100 px-3 py-2 text-left dark:border-transparent dark:bg-neutral-800"
            >
              <span className="block text-xs text-gray-500 dark:text-gray-400">Payment</span>
              <span className="dark:text-gray-100">{paymentMethod || 'Select'}</span>
            </button>
          </div>
          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Date
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="input"
            />
          </label>
          {/* What the photograph listed. Shown so the total can be checked
              against the items before saving — the items are usually the
              pre-tax subtotal, so they are NOT expected to add up to it, and
              seeing both is how a misread total gets caught. */}
          {receiptLines.length > 0 && (
            <div className="rounded-xl bg-gray-100/80 p-2.5 dark:bg-neutral-800/50">
              <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                Read from the receipt
              </p>
              {receiptLines.map((line, i) => (
                <p key={i} className="flex justify-between gap-2 text-[11px] text-gray-600 dark:text-gray-300">
                  <span className="min-w-0 truncate">{line.name}</span>
                  <span className="shrink-0 tabular-nums">{line.amount.toLocaleString()}</span>
                </p>
              ))}
            </div>
          )}
          {/* A journey is two places, not a shop. Transport swaps the store
              field for a route; every other category is untouched. */}
          {isRouteCategory(category) && (
            <div className="space-y-1.5">
              <div className="flex items-end gap-1.5">
                <label className="min-w-0 flex-1 text-[11px] text-gray-500 dark:text-gray-400">
                  From
                  <input
                    type="text"
                    list="place-suggestions"
                    placeholder="Aeon Nogata"
                    value={fromPlace}
                    onChange={(e) => setFromPlace(e.target.value)}
                    className="input mt-0.5"
                    autoComplete="off"
                  />
                </label>
                {/* The return leg is most of a commute log — one tap, not a
                    retype of both ends in the other order. */}
                <button
                  type="button"
                  aria-label="Swap from and to"
                  onClick={() => {
                    const swapped = swapRoute({ fromPlace, toPlace })
                    setFromPlace(swapped.fromPlace)
                    setToPlace(swapped.toPlace)
                  }}
                  className="mb-1 flex tap-target h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-300/60 text-gray-500 transition-transform active:scale-90 touch-manipulation dark:border-transparent dark:bg-neutral-800 dark:text-gray-300"
                >
                  <ArrowLeftRight size={15} aria-hidden="true" />
                </button>
                <label className="min-w-0 flex-1 text-[11px] text-gray-500 dark:text-gray-400">
                  To
                  <input
                    type="text"
                    list="place-suggestions"
                    placeholder="Nogata Station"
                    value={toPlace}
                    onChange={(e) => setToPlace(e.target.value)}
                    className="input mt-0.5"
                    autoComplete="off"
                  />
                </label>
              </div>
              <datalist id="place-suggestions">
                {placeSuggestions.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
              {placeSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {placeSuggestions.slice(0, 4).map((p) => (
                    <button
                      key={p}
                      type="button"
                      // Fills whichever end is still empty; From first.
                      onClick={() => (fromPlace ? setToPlace(p) : setFromPlace(p))}
                      className="max-w-full truncate rounded-full border border-gray-300/60 bg-white px-3 py-1 text-[11px] font-medium text-gray-600 transition-all active:scale-95 touch-manipulation dark:border-transparent dark:bg-neutral-800 dark:text-gray-300"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className={`space-y-1.5 ${isRouteCategory(category) ? 'hidden' : ''}`}>
            <input
              type="text"
              list="store-suggestions"
              placeholder="🏪 Store / shop (optional)"
              value={store}
              onChange={(e) => setStore(e.target.value)}
              className="input"
              autoComplete="off"
              enterKeyHint="done"
            />
            <datalist id="store-suggestions">
              {storeSuggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            {/* One-tap chips for your usual shops; tapping the active one clears it. */}
            {storeSuggestions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {storeSuggestions.slice(0, 4).map((s) => {
                  const active = normalizeStore(store).toLowerCase() === s.toLowerCase()
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setStore(active ? '' : s)}
                      className={`max-w-full truncate rounded-full px-3 py-1 text-[11px] font-medium transition-all active:scale-95 touch-manipulation ${
                        active
                          ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                          : 'border border-gray-300/60 bg-white text-gray-600 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
                      }`}
                    >
                      {s}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <input
            type="text"
            placeholder="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="input"
          />

          {!initial?.id && (
            <div className="rounded-xl border border-gray-200 bg-gray-100/80 p-3 space-y-2.5 dark:border-transparent dark:bg-neutral-800/50">
              {/* Who is this expense for? Mine = normal spend; Split = part of it
                  is a friend's; For friend = the whole thing is on their behalf. */}
              <p className="text-xs font-medium text-gray-600 dark:text-gray-300">Who's this for?</p>
              <div className={`grid gap-2 ${groups.length > 0 ? 'grid-cols-4' : 'grid-cols-3'}`}>
                {[
                  { key: 'mine', label: '💰 Mine' },
                  { key: 'split', label: '➗ Split' },
                  { key: 'friend', label: '🤝 Friend' },
                  // Only offered once at least one shared group exists
                  ...(groups.length > 0 ? [{ key: 'group', label: '🏠 Group' }] : []),
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setWhoFor(opt.key)}
                    className={`rounded-xl border py-2 text-xs font-medium transition-transform active:scale-95 touch-manipulation ${
                      whoFor === opt.key
                        ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                        : 'border-gray-300/60 bg-white text-gray-600 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {whoFor === 'group' && (
                <div className="space-y-2">
                  {/* Only groups that settle in this expense's currency — a
                      yen dinner must never become a rupee debt. */}
                  {groupOptions.length === 0 && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400">
                      None of your groups is in {(country || 'JP') === 'IN' ? 'rupees' : 'yen'}, so this
                      can't go into one.
                    </p>
                  )}
                  {groupOptions.length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      {groupOptions.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setGroupId(g.id)}
                          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${
                            selectedGroup?.id === g.id
                              ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                              : 'border border-gray-300/60 bg-white text-gray-600 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
                          }`}
                        >
                          🏠 {g.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {selectedGroup && (
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">
                      Goes to <span className="font-semibold">🏠 {selectedGroup.name}</span> — splits
                      equally between {(selectedGroup.members || []).join(' & ')}. Your share is{' '}
                      {formatByCountry(
                        amountNum / Math.max(1, selectedGroup.members?.length || 1),
                        country || 'JP'
                      )}
                      ; the rest becomes pending from the others in the group.
                    </p>
                  )}
                </div>
              )}

              {forFriend && (
                <>
                  {/* How to divide the money among the people involved */}
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { key: 'equal', label: '⚖️ Equal' },
                      { key: 'percent', label: '％ Percent' },
                      { key: 'custom', label: '✏️ Custom' },
                    ].map((m) => (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => setSplitMode(m.key)}
                        className={`rounded-lg border py-1.5 text-[11px] font-medium transition-transform active:scale-95 touch-manipulation ${
                          splitMode === m.key
                            ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                            : 'border-gray-300/60 bg-white text-gray-600 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {/* One row per friend: name + the input the chosen math needs.
                      Equal mode needs no input — the share is computed live. */}
                  {friendCalcs.map((f, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <input
                        type="text"
                        placeholder={`Friend ${i + 1}`}
                        value={f.name}
                        onChange={(e) => setFriendField(i, 'name', e.target.value)}
                        className="input min-w-0 flex-1"
                      />
                      {splitMode === 'percent' && (
                        <input
                          type="number"
                          step="any"
                          placeholder="%"
                          value={f.pct}
                          onChange={(e) => setFriendField(i, 'pct', e.target.value)}
                          className="input w-20"
                        />
                      )}
                      {splitMode === 'custom' && (
                        <>
                          <input
                            type="number"
                            step="any"
                            placeholder="Part"
                            value={f.part}
                            onChange={(e) => setFriendField(i, 'part', e.target.value)}
                            className="input w-20"
                            title="Their part of the cost (what they got)"
                          />
                          <input
                            type="number"
                            step="any"
                            placeholder="Pays"
                            value={f.pays}
                            onChange={(e) => setFriendField(i, 'pays', e.target.value)}
                            className="input w-20"
                            title="What they'll give you back (blank = part)"
                          />
                        </>
                      )}
                      {splitMode === 'equal' && (
                        <span className="input w-24 text-center text-gray-500 dark:text-gray-400 pointer-events-none">
                          {f.share > 0 ? formatByCountry(f.share, country || 'JP') : '—'}
                        </span>
                      )}
                      {/* Can't remove the last remaining row */}
                      {friends.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeFriendRow(i)}
                          aria-label={`Remove friend ${i + 1}`}
                          className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-gray-400 hover:text-red-500 active:scale-90 dark:text-gray-500"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={addFriendRow}
                    className="w-full rounded-lg border border-dashed border-gray-300 py-1.5 text-xs font-medium text-gray-500 hover:border-indigo-400 hover:text-indigo-600 active:scale-[0.98] dark:border-neutral-700 dark:text-gray-400 dark:hover:text-indigo-400"
                  >
                    ＋ Add another friend
                  </button>

                  {/* Column hint for custom mode's two number boxes */}
                  {splitMode === 'custom' && (
                    <p className="text-[10px] text-gray-400 dark:text-gray-500">
                      Part = their share of the cost (what they got) · Pays = what they'll give you
                      back (blank = same as part).
                    </p>
                  )}

                  {/* Live breakdown so there's no math surprise on save */}
                  {sharesTotal > 0 && (
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">
                      {whoFor === 'split' && (
                        <>
                          Your part:{' '}
                          <span className="font-semibold text-gray-700 dark:text-gray-200">
                            {formatByCountry(Math.max(0, myPart), country || 'JP')}
                          </span>{' '}
                          ·{' '}
                        </>
                      )}
                      Friends give you back{' '}
                      <span className="font-semibold text-amber-600 dark:text-amber-400">
                        {formatByCountry(duesTotal, country || 'JP')}
                      </span>
                      {duesTotal !== sharesTotal && (
                        <span
                          className={
                            duesTotal > sharesTotal
                              ? ' text-emerald-600 dark:text-emerald-400'
                              : ' text-red-500 dark:text-red-400'
                          }
                        >
                          {' '}
                          ({duesTotal > sharesTotal ? '+' : '−'}
                          {formatByCountry(Math.abs(duesTotal - sharesTotal), country || 'JP')}{' '}
                          {duesTotal > sharesTotal ? 'profit' : 'loss'} when settled)
                        </span>
                      )}{' '}
                      — each person tracked separately in the Friends tab.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="button"
            disabled={saving || !category || !paymentMethod || !parseFloat(amount) || !dateStr}
            onClick={handleSave}
            className="btn-primary w-full py-3 text-sm"
          >
            {saving ? 'Saving…' : 'Save expense'}
          </button>
        </div>
      )}
    </BottomSheet>
  )
}
