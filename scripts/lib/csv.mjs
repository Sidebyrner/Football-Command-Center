// Quote-aware CSV parsing shared by the scripts. The nflverse stats file has
// list columns (fg_made_list = "23,45,51") whose embedded commas would shred a
// naive split(','). Same rules as the parser in preprocess-nflverse.mjs.

export function parseCSVLine(line) {
  const fields = []
  let cur = ''
  let inQuote = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') inQuote = !inQuote
    else if (ch === ',' && !inQuote) { fields.push(cur); cur = '' }
    else cur += ch
  }
  fields.push(cur)
  return fields
}

/** Rows as objects keyed by header. Rows with the wrong field count are skipped. */
export function parseCSV(text) {
  const lines = text.split('\n').filter((l) => l.length > 0)
  if (!lines.length) return []
  const headers = parseCSVLine(lines[0].replace(/\r$/, ''))
  const out = []
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCSVLine(lines[i].replace(/\r$/, ''))
    if (vals.length !== headers.length) continue
    const row = {}
    for (let j = 0; j < headers.length; j++) row[headers[j]] = vals[j]
    out.push(row)
  }
  return out
}
