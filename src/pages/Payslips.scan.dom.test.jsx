// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import ToastContainer from '../components/layout/ToastContainer'
import Payslips from './Payslips'

// A scanned page is typed in unless you choose Gemini, and Gemini gets nothing
// until you have seen exactly what it would get and tapped Send.

const { queueOps, extractPayslip, readPayslipPdf, compressImage, settings, toEnglish } = vi.hoisted(() => ({
  toEnglish: vi.fn(),
  queueOps: vi.fn(),
  extractPayslip: vi.fn(),
  readPayslipPdf: vi.fn(),
  compressImage: vi.fn(),
  settings: {},
}))
vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: () => ({ data: [], loading: false, add: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings, loading: false, save: vi.fn() }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../lib/ai', async (importOriginal) => ({
  ...(await importOriginal()),
  aiEnabled: () => true,
  isAvailable: () => true,
  hasApiKey: () => true,
}))
vi.mock('../lib/payslipExtract', async (importOriginal) => ({ ...(await importOriginal()), extractPayslip }))
vi.mock('../lib/payslipParse', async (importOriginal) => ({ ...(await importOriginal()), readPayslipPdf }))
vi.mock('../lib/imageCompress', () => ({ compressImage }))
vi.mock('../lib/toEnglish', async (importOriginal) => ({ ...(await importOriginal()), toEnglish }))

// Made-up slip, as the reader would return it.
const aiResult = {
  slip: {
    kind: 'salary',
    period: '2026-11',
    payments: [{ ja: '基本給', en: 'Base pay', amount: 200000 }],
    deductions: [{ ja: '所得税', en: 'Income tax', amount: 4000 }],
    attendance: [],
    totals: { gross: 200000, deductions: 4000, net: 196000 },
  },
  problems: [],
  confidence: 0.9,
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(settings).forEach((k) => delete settings[k])
  Object.assign(settings, { ...SETTINGS, salaryDate: 25 })
  readPayslipPdf.mockResolvedValue({ ok: false, scanned: true })
  extractPayslip.mockResolvedValue(aiResult)
  compressImage.mockResolvedValue('data:image/jpeg;base64,QUJDREVGRw==')
})

const upload = (file) => {
  const { container } = renderPage(
    <>
      <Payslips />
      <ToastContainer />
    </>
  )
  fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } })
}
const pdf = () => new File(['%PDF-1.4 made up'], 'slip-scan.pdf', { type: 'application/pdf' })
const photo = () => new File(['made up'], 'slip.jpg', { type: 'image/jpeg' })

describe('line names the app does not know', () => {
  // A made-up allowance name, read from a text PDF on the device.
  const local = {
    ok: true,
    kind: 'salary',
    period: '2026-11',
    payments: [{ ja: '基本給', amount: 200000 }, { ja: '星空手当', amount: 5000 }],
    deductions: [],
    attendance: [],
    totals: { gross: 205000, deductions: 0, net: 205000 },
    problems: [],
  }

  it('stay in Japanese, and go to Gemini only after you see them and tap Send', async () => {
    readPayslipPdf.mockResolvedValue(local)
    toEnglish.mockResolvedValue(new Map([['星空手当', 'Starry sky allowance']]))
    upload(pdf())
    fireEvent.click(await screen.findByRole('button', { name: /ask gemini for english names/i }))
    expect(toEnglish).not.toHaveBeenCalled()
    const shown = screen.getByText(/Translate each Japanese text below/)
    expect(shown).toHaveTextContent('["星空手当"]')
    expect(shown).not.toHaveTextContent('5000')
    expect(shown).not.toHaveTextContent('200000')

    fireEvent.click(screen.getByRole('button', { name: /send to gemini/i }))
    await waitFor(() => expect(toEnglish).toHaveBeenCalledWith(['星空手当']))
    expect(await screen.findByDisplayValue('Starry sky allowance')).toBeInTheDocument()
  })
})

describe('a scanned payslip', () => {
  it('asks first, with typing as the main choice, and sends nothing', async () => {
    upload(pdf())
    expect(await screen.findByText(/this pdf is a scan/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^type it in$/i })).toBeInTheDocument()
    expect(extractPayslip).not.toHaveBeenCalled()
  })

  it('opens the typing form without ever calling Gemini', async () => {
    upload(pdf())
    fireEvent.click(await screen.findByRole('button', { name: /^type it in$/i }))
    expect(await screen.findByLabelText(/Take-home \(net\)/)).toBeInTheDocument()
    expect(extractPayslip).not.toHaveBeenCalled()
  })

  it('shows the exact PDF and instructions, and sends only after Send', async () => {
    upload(pdf())
    fireEvent.click(await screen.findByRole('button', { name: /let gemini read it/i }))
    expect(await screen.findByText(/exactly what goes to gemini/i)).toBeInTheDocument()
    expect(screen.getByText(/the whole pdf, exactly as picked: slip-scan\.pdf/i)).toBeInTheDocument()
    expect(screen.getByText(/You are reading a Japanese payslip/)).toBeInTheDocument()
    expect(extractPayslip).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /send to gemini/i }))
    await waitFor(() => expect(extractPayslip).toHaveBeenCalledTimes(1))
    expect(extractPayslip.mock.calls[0][0]).toMatch(/^data:application\/pdf;base64,/)
  })

  it('shows the very picture that would be sent for a photo', async () => {
    upload(photo())
    expect(await screen.findByText(/a photo has no text/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /let gemini read it/i }))
    const img = await screen.findByAltText(/the picture that would be sent/i)
    expect(img).toHaveAttribute('src', 'data:image/jpeg;base64,QUJDREVGRw==')
    expect(extractPayslip).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /send to gemini/i }))
    await waitFor(() => expect(extractPayslip).toHaveBeenCalledWith('data:image/jpeg;base64,QUJDREVGRw==', expect.anything()))
  })

  it('asks again for the next file: the choice is never remembered', async () => {
    upload(pdf())
    fireEvent.click(await screen.findByRole('button', { name: /let gemini read it/i }))
    fireEvent.click(await screen.findByRole('button', { name: /send to gemini/i }))
    await waitFor(() => expect(extractPayslip).toHaveBeenCalledTimes(1))
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [pdf()] } })
    expect(await screen.findByText(/this pdf is a scan/i)).toBeInTheDocument()
    expect(extractPayslip).toHaveBeenCalledTimes(1)
  })
})
