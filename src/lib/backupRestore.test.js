import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyBackup,
  backupDue,
  buildBackup,
  parseBackup,
  serializeRecord,
  deserializeRecord,
  keepLaterMarkers,
  restoreWarning,
  BACKUP_APP,
} from './backup'
import { fetchCollectionOnce, fetchSettingsOnce, restoreRecords, saveSettings } from './firestore'

vi.mock('./firestore', () => ({
  fetchCollectionOnce: vi.fn(), fetchSettingsOnce: vi.fn(),
  restoreRecords: vi.fn(), saveSettings: vi.fn(),
}))
const backup = (collections = {}, extra = {}) => ({ app: BACKUP_APP, version: 1, collections, ...extra })

beforeEach(() => {
  vi.resetAllMocks()
  restoreRecords.mockImplementation(async (_uid, _name, records) => records.length)
})

describe('making a backup', () => {
  it('leaves the Gemini key out of the file, and a restore leaves it alone', async () => {
    fetchCollectionOnce.mockResolvedValue([])
    fetchSettingsOnce.mockResolvedValue({ salaryDate: 25, geminiKey: 'a-made-up-key' })
    const file = await buildBackup('owner')
    expect(file.settings).toEqual({ salaryDate: 25 })
    await applyBackup('owner', file)
    expect(saveSettings.mock.calls[0][1]).not.toHaveProperty('geminiKey')
  })

  it('is asked for a month after the last one', () => {
    const now = new Date(2026, 11, 20)
    const ago = (days) => new Date(now.getTime() - days * 86400000).toISOString()
    expect(backupDue(ago(29), 500, now)).toBeNull()
    expect(backupDue(ago(30), 500, now)).toEqual({ never: false, days: 30 })
    expect(backupDue(undefined, 500, now)).toEqual({ never: true, days: null })
    expect(backupDue(undefined, 3, now)).toBeNull()
  })

  it('does not forget a later backup when an older one is restored', () => {
    const older = '2026-10-01T00:00:00.000Z'
    const newer = '2026-12-01T00:00:00.000Z'
    expect(keepLaterMarkers({ lastBackupAt: older }, { lastBackupAt: newer }).lastBackupAt).toBe(newer)
  })
})

describe('backup validation before restoring money', () => {
  it.each([undefined, 0, 2, '1'])('rejects unsupported version %s', (version) => {
    expect(() => parseBackup(JSON.stringify(backup({}, { version })))).toThrow('Unsupported backup version')
  })
  it.each([[], 'expenses', 123])('rejects malformed collection containers', (collections) => {
    expect(() => parseBackup(JSON.stringify(backup(collections)))).toThrow('Not a MyVaravuSelavu backup file')
  })
  it.each([
    { expenses: {} }, { unknown: [] }, { expenses: [null] },
    { expenses: [{ amount: 10 }] }, { expenses: [{ id: 'a/b' }] },
    { expenses: [{ id: 'x' }, { id: 'x' }] },
    { expenses: [{ id: 'x', date: { __type: 'timestamp', value: 'invalid' } }] },
  ])('rejects damaged collections', (collections) => {
    expect(() => parseBackup(JSON.stringify(backup(collections)))).toThrow()
  })
  it('rejects malformed settings and export dates', () => {
    expect(() => parseBackup(JSON.stringify(backup({}, { settings: [] })))).toThrow('settings')
    expect(() => parseBackup(JSON.stringify(backup({}, { exportedAt: 123 })))).toThrow('export date')
  })
  it('validates the last collection before writing the first one', async () => {
    await expect(applyBackup('owner', backup({ expenses: [{ id: 'valid', amount: 280 }], trips: [{ id: '' }] }))).rejects.toThrow('Invalid record ID')
    expect(restoreRecords).not.toHaveBeenCalled()
    expect(saveSettings).not.toHaveBeenCalled()
  })
  it('accepts older v1 exports with only some collections', async () => {
    const file = backup({ expenses: [{ id: 'expense', amount: 280 }] })
    await expect(applyBackup('owner', file)).resolves.toBe(1)
    expect(restoreRecords).toHaveBeenCalledWith('owner', 'expenses', file.collections.expenses)
    expect(saveSettings).not.toHaveBeenCalled()
  })
  it('preserves nested timestamps and arrays through JSON', () => {
    const date = new Date('2026-10-12T03:00:00.000Z')
    const record = { id: 'group', members: [{ joinedAt: { toDate: () => date } }], meta: { dates: [date], other: null } }
    const wire = JSON.parse(JSON.stringify(serializeRecord(record)))
    expect(deserializeRecord(wire)).toEqual({ id: 'group', members: [{ joinedAt: date }], meta: { dates: [date], other: null } })
  })
  it('leaves already revived Dates intact', () => {
    const date = new Date('2026-10-12T03:00:00.000Z')
    expect(deserializeRecord({ id: 'expense', date }).date).toBe(date)
  })
  it('restores original IDs and settings without inventing records', async () => {
    const file = backup({ income: [{ id: 'salary', amount: 300000 }] }, { settings: { salaryAmount: 300000 } })
    await expect(applyBackup('owner', file)).resolves.toBe(1)
    expect(restoreRecords).toHaveBeenCalledWith('owner', 'income', file.collections.income)
    expect(saveSettings).toHaveBeenCalledWith('owner', file.settings)
  })
  // An older backup rolled "salary logged" back a month: the salary card came
  // back and a second tap booked the salary twice.
  it('never moves a month marker backwards', async () => {
    fetchSettingsOnce.mockResolvedValue({ salaryLoggedMonth: '2026-09', lastReviewedMonth: '2026-08' })
    const file = backup({}, { settings: { salaryAmount: 300000, salaryLoggedMonth: '2026-07', lastReviewedMonth: '2026-09' } })
    await applyBackup('owner', file)
    expect(saveSettings).toHaveBeenCalledWith('owner', {
      salaryAmount: 300000,
      salaryLoggedMonth: '2026-09', // the account's, which is later
      lastReviewedMonth: '2026-09', // the backup's, which is later
    })
  })
  it('leaves the markers alone when the current settings cannot be read', async () => {
    fetchSettingsOnce.mockRejectedValue(new Error('offline'))
    await applyBackup('owner', backup({}, { settings: { salaryAmount: 1, salaryLoggedMonth: '2026-01' } }))
    expect(saveSettings).toHaveBeenCalledWith('owner', { salaryAmount: 1 })
  })
  it('does not roll a recurring item back into re-posting a month', async () => {
    fetchCollectionOnce.mockResolvedValue([{ id: 'rent', lastGeneratedMonth: '2026-09' }])
    await applyBackup('owner', backup({ recurring: [{ id: 'rent', amount: 60000, lastGeneratedMonth: '2026-06' }] }))
    expect(restoreRecords).toHaveBeenCalledWith('owner', 'recurring', [{ id: 'rent', amount: 60000, lastGeneratedMonth: '2026-09' }])
  })
  it('keeps a marker the account has never set', () => {
    expect(keepLaterMarkers({ salaryLoggedMonth: '2026-07' }, {})).toEqual({ salaryLoggedMonth: '2026-07' })
  })
  it('says plainly that deleted records come back', () => {
    const text = restoreWarning(backup({ expenses: [{ id: 'e' }] }, { exportedAt: '2026-08-01T00:00:00.000Z' }))
    expect(text).toMatch(/deleted after 2026-08-01 will come back/)
    expect(text).toMatch(/expenses: 1/)
  })
  it('reports partial failure and stops before subsequent collections/settings', async () => {
    restoreRecords.mockRejectedValueOnce(new Error('offline'))
    await expect(applyBackup('owner', backup({ expenses: [{ id: 'e' }], income: [{ id: 'i' }] }, { settings: {} })))
      .rejects.toThrow('Restore stopped at expenses. Some records may already be restored')
    expect(restoreRecords).toHaveBeenCalledTimes(1)
    expect(saveSettings).not.toHaveBeenCalled()
  })
})
