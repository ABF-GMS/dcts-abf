import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const english = JSON.parse(fs.readFileSync(path.join(root, "messages/en.json"), "utf8"))
const punjabi = JSON.parse(fs.readFileSync(path.join(root, "messages/pa.json"), "utf8"))

function flatten(value, prefix = "") {
  return Object.entries(value).reduce((result, [key, child]) => {
    const fullKey = prefix ? `${prefix}.${key}` : key
    if (child && typeof child === "object" && !Array.isArray(child)) {
      Object.assign(result, flatten(child, fullKey))
    } else {
      result[fullKey] = String(child)
    }
    return result
  }, {})
}

function placeholders(message) {
  return [...message.matchAll(/\{([a-zA-Z][\w]*)/g)].map((match) => match[1]).sort()
}

const en = flatten(english)
const pa = flatten(punjabi)
const errors = []

for (const key of Object.keys(en)) {
  if (!(key in pa)) errors.push(`Missing Punjabi key: ${key}`)
}
for (const key of Object.keys(pa)) {
  if (!(key in en)) errors.push(`Missing English key: ${key}`)
}
for (const key of Object.keys(en)) {
  if (!(key in pa)) continue
  const enArgs = placeholders(en[key]).join(",")
  const paArgs = placeholders(pa[key]).join(",")
  if (enArgs !== paArgs) errors.push(`Placeholder mismatch at ${key}: [${enArgs}] vs [${paArgs}]`)
  if (!pa[key].trim()) errors.push(`Blank Punjabi translation: ${key}`)
}

if (errors.length) {
  console.error(errors.join("\n"))
  process.exit(1)
}

console.log(`Translation dictionaries match: ${Object.keys(en).length} messages checked.`)
