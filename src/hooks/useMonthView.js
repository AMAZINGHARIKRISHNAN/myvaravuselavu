import { useCallback, useMemo, useState } from 'react'
import { useToday } from './useToday'
import { monthRange } from '../lib/dateRanges'

// null follows the real current month; an explicit month stays available for
// reviewing/backdating. Resetting changes only the view, never ledger records.
export function useMonthView() {
  const today = useToday()
  const [selected, setSelected] = useState(null)
  const range = useMemo(() => selected === 'all' ? undefined :
    monthRange(0, selected ? new Date(`${selected}-01T12:00:00`) : today), [selected, today])
  const selectMonth = useCallback((value) => {
    if (value === 'all' || /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) setSelected(value)
  }, [])
  return {
    today, range,
    monthKey: range?.key || '',
    label: range?.label || 'All dates',
    selectMonth,
    resetMonth: () => setSelected(null),
  }
}
