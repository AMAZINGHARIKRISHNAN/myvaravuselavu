// One place that decides what a chart looks like.
//
// CSS can't reach inside Recharts: series colours, gradient stops and ring
// geometry are props, not styles. Components ask for the theme here and get
// back every value they need. Nothing here reads the DOM, so it stays testable.
//
// The app has one look (suit red, gold trim, arc-reactor blue on a dark
// gunmetal canvas), so this is a fixed palette rather than a lookup.

// A category always gets the same colour, whatever else is on screen: 'Food'
// must not change hue because you filtered out 'Rent'. Hashing the name is what
// guarantees that — index-based palettes drift the moment the data changes.
//
// The app's own categories are set by hand, because hashing nine names into
// eight colours gave two of them the same one.
export function colorForKey(key, palette) {
  const name = String(key ?? '')
  if (palette === CATEGORIES && Object.hasOwn(NAMED, name)) return NAMED[name]
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return palette[hash % palette.length]
}

// A gradient id must be stable per colour so <defs> and fill="url(#id)" agree,
// and safe as an XML id — hex hashes are neither on their own.
export const gradientId = (color, suffix = '') =>
  `g${String(color).replace('#', '').toLowerCase()}${suffix}`

// Eight hues that stay apart from each other on the dark canvas. The last one
// is a quiet slate: donutSlices gives it to the rolled-up "Other" slice.
const CATEGORIES = Object.freeze([
  '#e23a43', // suit red
  '#f6bd3a', // gold
  '#7fe7ff', // arc blue
  '#ff8a3d', // repulsor orange
  '#34d399', // green
  '#c084fc', // violet
  '#5aa6ff', // steel blue
  '#9aa3b5', // slate
])

const NAMED = Object.freeze({
  Food: '#f6bd3a',
  Transport: '#7fe7ff',
  Shopping: '#e23a43',
  Bills: '#5aa6ff',
  Snacks: '#ff8a3d',
  Coffee: '#c98d5b',
  Health: '#34d399',
  Fun: '#c084fc',
  Gifts: '#f9a8d4',
  Other: '#9aa3b5',
  // Not built in, but common enough to be added by hand.
  Groceries: '#b5d94c',
  Entertainment: '#c084fc',
  Travel: '#7c8cff',
  Rent: '#2dd4bf',
})

const THEME = Object.freeze({
  series: Object.freeze({ income: '#34d399', expenses: '#e23a43', transfers: '#7fe7ff', profit: '#f6bd3a' }),
  categories: CATEGORIES,
  gradients: true,
  ringWidth: 30,
  glow: true,
  grid: '#2b2f38',
  tick: '#9aa3b5',
  legend: '#d4d4d4',
  // The ring's unfilled remainder: low contrast on purpose, so the eye lands
  // on the coloured arc.
  track: 'rgba(255,255,255,0.06)',
  accent: CATEGORIES[0],
  tooltip: Object.freeze({
    backgroundColor: '#14161b',
    border: '1px solid rgba(246,189,58,0.25)',
    borderRadius: 12,
    color: '#f3f4f6',
    boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
  }),
})

// A payslip split four ways: take-home, tax, insurance, other deductions.
export const PAY_COLORS = Object.freeze({ net: '#34d399', tax: '#e23a43', social: '#f6bd3a', other: '#9aa3b5' })

// Arguments are accepted and ignored so older callers keep working.
export function chartTheme() {
  return THEME
}

// Slices for a donut, largest first, with everything past `max` folded into a
// single "Other" — a 14-slice ring is a colour wheel, not a chart.
export function donutSlices(data = [], { max = 6, palette = [] } = {}) {
  const rows = [...data].filter((d) => (d.value || 0) > 0).sort((a, b) => b.value - a.value)
  const head = rows.slice(0, max)
  const tail = rows.slice(max)
  const slices = head.map((d) => ({ ...d, color: colorForKey(d.name, palette) }))
  if (tail.length > 0) {
    slices.push({
      name: 'Other',
      value: tail.reduce((s, d) => s + (d.value || 0), 0),
      color: palette[palette.length - 1],
      rolled: tail.length,
    })
  }
  const total = slices.reduce((s, d) => s + (d.value || 0), 0)
  return {
    slices: slices.map((s) => ({ ...s, pct: total ? s.value / total : 0 })),
    total,
  }
}

// The House page: one colour per kind of cost, the same on every chart.
export const HOUSE_COLORS = Object.freeze({
  rent: '#9aa3b5',
  electricity: '#f6bd3a',
  gas: '#ff8a3d',
  water: '#5aa6ff',
  internet: '#c084fc',
})
