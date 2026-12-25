import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, FileText } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { useCollection } from '../../hooks/useCollection'
import { queueOps } from '../../lib/firestore'
import { certificateRecord, openCertificate } from '../../lib/tax/taxModel'
import { sessionKey } from '../../lib/tax/taxSession'
import { certificateCheck } from '../../lib/tax/yearFigures'
import BottomSheet from '../ui/BottomSheet'
import Skeleton from '../ui/Skeleton'
import DocSlot from './DocSlot'
import { yen } from './labels'

const MONTH = (period) => new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'short' })

// The year's payslips as the tax sees them, and the tax certificate beside
// them. Uploading and fixing a payslip happens on the Payslips page.
export default function PayslipsTab({ year, data }) {
  const certificates = useCollection('taxCertificates')
  const [certificate, setCertificate] = useState(null)
  const [editing, setEditing] = useState(false)
  const record = certificates.data.find((c) => c.id === String(year)) || null

  useEffect(() => {
    let live = true
    if (!record) {
      setCertificate(null)
      return
    }
    openCertificate(record, sessionKey())
      .then((c) => live && setCertificate(c))
      .catch(() => live && setCertificate(null))
    return () => {
      live = false
    }
  }, [record])

  if (data.loading || certificates.loading) return <Skeleton className="h-48 w-full" />
  const { figures, files } = data
  const check = certificateCheck(figures, certificate)
  const problems = [
    ...figures.mismatched.map((p) => `${p}: pay minus deductions is not the net pay. Open the payslip and check the lines.`),
    ...figures.misread.map((p) => `${p}: the lines do not add up to the slip's own total. A note on the slip may have been read as a line: open the payslip and remove it. The slip's total is used here.`),
    ...(figures.slips > 0 && figures.missingMonths.length ? [`No payslip for ${figures.missingMonths.map(MONTH).join(', ')}.`] : []),
  ]

  return (
    <div className="space-y-4">
      <section aria-label={`Payslips ${year}`} className="card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
            {year}: {figures.months} of 12 months{figures.bonuses ? ` + ${figures.bonuses} bonus${figures.bonuses === 1 ? '' : 'es'}` : ''}
          </h2>
          <Link to="/payslips" className="btn-primary flex min-h-10 items-center gap-1.5 px-3 text-xs">
            <FileText size={14} /> Add or fix a payslip
          </Link>
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Payslips are read on the Payslips page: PDFs and scanned photos, with a screen to check every number before it is saved. The figures below are used by Overview and the Calculator.
        </p>

        {figures.slips === 0 ? (
          <p className="text-xs text-gray-600 dark:text-gray-300">No payslips for {year} yet. Add the first one to see your tax.</p>
        ) : (
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full min-w-[34rem] text-right text-xs tabular-nums">
              <thead>
                <tr className="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  <th scope="col" className="py-1.5 text-left font-medium">Month</th>
                  <th scope="col" className="font-medium">Pay</th>
                  <th scope="col" className="font-medium">Insurance</th>
                  <th scope="col" className="font-medium">Income tax</th>
                  <th scope="col" className="font-medium">Resident tax</th>
                  <th scope="col" className="font-medium">Rent</th>
                  <th scope="col" className="font-medium">Net pay</th>
                </tr>
              </thead>
              <tbody>
                {figures.rows.map((r) => (
                  <tr key={`${r.period}-${r.kind}`} className="border-t border-gray-200 text-gray-900 dark:border-white/10 dark:text-gray-100">
                    <th scope="row" className="py-1.5 text-left font-medium">
                      {MONTH(r.period)}
                      {r.kind === 'bonus' ? ' bonus' : ''}
                      {!r.adds && <AlertTriangle size={12} className="ml-1 inline text-amber-500" aria-label="Does not add up" />}
                    </th>
                    <td>{yen(r.gross)}</td>
                    <td>{yen(r.social)}</td>
                    <td>{r.incomeTax < 0 ? `− ${yen(-r.incomeTax)}` : yen(r.incomeTax)}</td>
                    <td>{yen(r.residentTax)}</td>
                    <td>{yen(r.housing)}</td>
                    <td className="font-semibold">{yen(r.net)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-300 font-semibold text-gray-900 dark:border-white/20 dark:text-white">
                  <th scope="row" className="py-2 text-left">Year</th>
                  <td>{yen(figures.gross)}</td>
                  <td>{yen(figures.social)}</td>
                  <td>{yen(figures.incomeTax)}</td>
                  <td>{yen(figures.residentTax)}</td>
                  <td>{yen(figures.housing)}</td>
                  <td>{yen(figures.net)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {problems.length > 0 ? (
          <ul className="space-y-1">
            {problems.map((p) => (
              <li key={p} className="flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {p}
              </li>
            ))}
          </ul>
        ) : (
          figures.slips > 0 && (
            <p className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 size={13} /> Every payslip adds up, and all 12 months are in.
            </p>
          )
        )}
        {figures.taxable !== figures.gross && figures.slips > 0 && (
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            Pay that is taxed: {yen(figures.taxable)}. The rest ({yen(figures.gross - figures.taxable)}) is not taxed, such as commuting money.
          </p>
        )}
      </section>

      <section aria-label="Tax certificate" className="card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
            Tax certificate {year} <span className="text-[11px] font-normal text-gray-500 dark:text-gray-400">源泉徴収票</span>
          </h2>
          <button type="button" onClick={() => setEditing(true)} className="btn-ghost min-h-10 px-3 text-xs">
            {certificate ? 'Change figures' : 'Enter figures'}
          </button>
        </div>
        {!certificate && (
          <p className="text-xs text-gray-600 dark:text-gray-300">
            Your company gives this in December or January. Type its figures here to check them against your payslips. They are saved encrypted.
          </p>
        )}
        {certificate && check.length === 0 && <p className="text-xs text-gray-600 dark:text-gray-300">No figures to compare yet.</p>}
        {check.map((line) => (
          <div key={line.key} className={`rounded-xl px-3 py-2 text-xs ${line.ok ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'bg-amber-500/10 text-amber-900 dark:text-amber-200'}`}>
            <p className="flex items-center gap-1.5 font-medium">
              {line.ok ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />} {line.label}
            </p>
            <p className="tabular-nums">
              Certificate {yen(line.certificate)} · payslips {yen(line.slips)}
              {line.ok ? ' · same' : ` · differs by ${yen(Math.abs(line.difference))}`}
            </p>
          </div>
        ))}
        {certificate && check.some((l) => !l.ok) && (
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            A difference can be a missing payslip, a bonus, or the year-end adjustment. If the payslips are complete, ask your company.
          </p>
        )}
        {record && (
          <DocSlot label="Certificate file" value={record.fileId || ''} link={{ certificate: year }} kind="certificate" year={year} header={files.find((f) => f.id === record.fileId) || null} />
        )}
      </section>

      {editing && <CertificateSheet year={year} certificate={certificate} exists={Boolean(record)} onClose={() => setEditing(false)} />}
    </div>
  )
}

const FIELDS = [
  ['gross', 'Pay', '支払金額'],
  ['salaryIncome', 'Income after the salary deduction', '給与所得控除後の金額'],
  ['deductionsTotal', 'Total of deductions', '所得控除の額の合計額'],
  ['incomeTax', 'Income tax withheld', '源泉徴収税額'],
  ['socialInsurance', 'Social insurance', '社会保険料等の金額'],
]

function CertificateSheet({ year, certificate, exists, onClose }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [form, setForm] = useState(() => Object.fromEntries(FIELDS.map(([k]) => [k, certificate?.[k] ?? ''])))
  const [busy, setBusy] = useState(false)

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const figures = Object.fromEntries(FIELDS.map(([k]) => [k, form[k] === '' ? null : Number(form[k])]))
      const made = await certificateRecord(year, figures, sessionKey())
      // An update keeps the attached file; the first save creates the record.
      queueOps(user.uid, [exists ? { op: 'update', name: 'taxCertificates', id: String(year), data: { figures: made.figures } } : { op: 'set', name: 'taxCertificates', id: String(year), data: made }], { label: 'Tax certificate' })
      toast('✓ Certificate figures saved, encrypted')
      onClose()
    } catch {
      toast('Could not save. Unlock the vault and try again.')
      setBusy(false)
    }
  }

  return (
    <BottomSheet as="form" title={`Tax certificate ${year}`} onClose={onClose} onSubmit={save}>
      <div className="space-y-3">
        <p className="text-[11px] text-gray-500 dark:text-gray-400">Copy the figures from the paper. Leave a box empty if you cannot find it. Do not type your My Number.</p>
        {FIELDS.map(([key, label, ja]) => (
          <label key={key} className="block text-xs text-gray-600 dark:text-gray-300">
            {label} <span className="text-[10px] text-gray-500 dark:text-gray-400">{ja}</span>
            <input
              inputMode="numeric"
              value={form[key] === '' ? '' : Number(form[key]).toLocaleString('en-US')}
              onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value.replace(/[^\d]/g, '') }))}
              className="input mt-1 tabular-nums"
              placeholder="0"
            />
          </label>
        ))}
        <button type="submit" disabled={busy} className="btn-primary min-h-11 w-full disabled:opacity-50">
          Save
        </button>
      </div>
    </BottomSheet>
  )
}
