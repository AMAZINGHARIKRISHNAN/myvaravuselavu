import {
  Banknote, Briefcase, Bus, Calculator, FileSpreadsheet, ChartPie, ClipboardCheck, History,
  Building2, House, ImagePlus, Landmark, LineChart, NotebookPen, Plane, ReceiptText, ScanLine, Send,
  Settings, ShoppingBag, Users, UsersRound, Wallet,
} from 'lucide-react'

// One destination per job. Section links preserve every existing URL and
// keep the individual financial workflows independent.
export const SECTIONS = [
  { label: 'Wallet', items: [
    { to: '/balances', label: 'Accounts', Icon: Wallet },
    { to: '/cash', label: 'Cash', Icon: Banknote },
    { to: '/import', label: 'Import', Icon: ImagePlus },
    { to: '/bank-import', label: 'Bank file', Icon: FileSpreadsheet },
  ] },
  { label: 'Reports', items: [
    { to: '/charts', label: 'Spending & savings', Icon: ChartPie },
    { to: '/profit', label: 'Gains & losses', Icon: LineChart },
  ] },
  { label: 'Work', items: [
    { to: '/commute', label: 'Commute', Icon: Bus },
    { to: '/reimbursements', label: 'Claims', Icon: Briefcase },
    { to: '/payslips', label: 'Payslips', Icon: ReceiptText },
  ] },
  { label: 'People', items: [
    { to: '/friends', label: 'Friends', Icon: Users },
    { to: '/groups', label: 'Groups', Icon: UsersRound },
  ] },
  { label: 'Month end', items: [
    { to: '/review', label: 'Summary', Icon: ClipboardCheck },
    { to: '/reconcile', label: 'Reconcile', Icon: ScanLine },
    { to: '/audit', label: 'Close month', Icon: Calculator },
  ] },
]

const WORK_WITHOUT_COMMUTE = { to: '/reimbursements', hint: 'Claims and payslips' }

export const sectionFor = (path) => SECTIONS.find((section) => section.items.some((item) => item.to === path))

// A shell destination stays highlighted while visiting its sibling pages.
// With commute off, the menu's Work entry leads to Claims instead.
export const destinationActive = (to, path) => to === path || (
  (sectionFor(to)?.items[0].to === to || to === WORK_WITHOUT_COMMUTE.to) && sectionFor(path) === sectionFor(to)
)

export const TABS = [
  { to: '/', label: 'Home', Icon: House, end: true },
  { to: '/history', label: 'History', Icon: History },
  { to: '/charts', label: 'Reports', Icon: ChartPie },
  { to: '/balances', label: 'Wallet', Icon: Wallet },
]

export const GROUPS = [
  { title: 'Money', items: [
    { to: '/transfers', label: 'Transfers', hint: 'Send money to India', Icon: Send },
    { to: '/house', label: 'House', hint: 'Rent and bills, with usage and weather', Icon: Building2 },
    { to: '/commute', label: 'Work', hint: 'Commute, claims and payslips', Icon: Briefcase },
    { to: '/friends', label: 'People', hint: 'Friends and shared household splits', Icon: Users },
    { to: '/review', label: 'Month end', hint: 'Review, reconcile and close the month', Icon: ClipboardCheck },
    { to: '/tax', label: 'Tax', hint: 'Family support, documents and deadlines', Icon: Landmark },
  ] },
  { title: 'Tools', items: [
    { to: '/shopping', label: 'Shopping', hint: 'Orders, returns and refunds', Icon: ShoppingBag },
    { to: '/trips', label: 'Trips', hint: 'What a journey cost', Icon: Plane },
    { to: '/notes', label: 'Notes', hint: 'Lists and reminders', Icon: NotebookPen },
    { to: '/settings', label: 'Settings', hint: 'Accounts, budgets, AI and backup', Icon: Settings },
  ] },
]

// What Settings can take out of the menu. Settings itself always stays, or
// there would be no way back.
export const HIDEABLE = GROUPS.flatMap((group) => group.items).filter((item) => item.to !== '/settings')

// `commute`: whether commute mode is on. Off, the Commute page leaves the menu
// and Work opens on Claims.
export const visibleGroups = (hidden = [], commute = true) =>
  GROUPS.map((group) => ({
    ...group,
    items: group.items
      .filter((item) => item.to === '/settings' || !hidden.includes(item.to))
      .map((item) => (item.to === '/commute' && !commute ? { ...item, ...WORK_WITHOUT_COMMUTE } : item)),
  })).filter((group) => group.items.length > 0)

export const REACHABLE = [...new Set([
  ...TABS.map((item) => item.to),
  ...GROUPS.flatMap((group) => group.items.map((item) => item.to)),
  ...SECTIONS.flatMap((section) => section.items.map((item) => item.to)),
])]
