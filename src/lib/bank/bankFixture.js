// Made-up bank rows for tests, in MUFG's layout. No real shop history, names
// or amounts: every row here is invented.
//   rows: [date, type, description, money out, money in]
// Balances are worked out here so the file always adds up.
export const HEADER = '日付,摘要,摘要内容,支払い金額,預かり金額,差引残高,メモ,未資金化区分,入払区分'

const money = (n) => (n ? `"${Number(n).toLocaleString('en-US')}"` : '')

export function bankCsv(rows, { start = 0, header = true } = {}) {
  let balance = start
  const lines = rows.map(([date, type, desc, out = 0, inn = 0]) => {
    balance += inn - out
    return [date, type, desc, money(out), money(inn), `"${balance.toLocaleString('en-US')}"`, '', '', inn ? '入金' : '支払い'].join(',')
  })
  return [...(header ? [HEADER] : []), ...lines].join('\r\n') + '\r\n'
}

// A small month with one of everything.
export const SAMPLE = [
  ['2026/7/1', '新規', '', 0, 0],
  ['2026/7/1', 'カ－ド', '', 0, 150000],
  ['2026/7/3', 'デビット１', '１１１１１１　ﾎｼｿﾞﾗﾏｰﾄ', 1200, 0],
  ['2026/7/3', 'デビット１', '１１１１１２　ﾎｼｿﾞﾗﾏｰﾄ', 1200, 0],
  ['2026/7/5', 'カ－ド', '', 20000, 0],
  ['2026/7/6', '口座振替', 'ペイペイ', 5000, 0],
  ['2026/7/8', '振込８', 'ワイズ・ペイメンツ', 60000, 0],
  ['2026/7/10', 'デビット１', '２２２２２２　ﾓﾊﾞｲﾙﾊﾟｽﾓ', 3000, 0],
  ['2026/7/12', 'デビット１', '３３３３３３　ﾂｷﾉｼｮﾃﾝ', 4800, 0],
  ['2026/7/15', 'デビット３', '３３３３３３　ﾂｷﾉｼｮﾃﾝ', 0, 800],
  ['2026/7/20', '口座振替３', 'ﾆｼﾞｶﾞｽ', 3900, 0],
  ['2026/7/25', '給料', 'ｶ)ｻﾝﾌﾟﾙｼｮｳｼﾞ', 0, 250000],
  ['2026/7/27', '振込ＩＢ１', 'ﾔﾏﾀﾞ ﾀﾛｳ', 2500, 0],
  ['2026/7/28', '為替手数料', '', 330, 0],
  ['2026/7/29', 'Ｄ現金還元', '', 0, 12],
  ['2026/7/30', '利息', '', 0, 3],
  ['2026/7/31', 'ナゾ９', 'ﾅﾆｶ', 100, 0],
]
