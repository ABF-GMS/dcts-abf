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

function csv(value) {
  return `"${String(value).replaceAll('"', '""')}"`
}

const en = flatten(english)
const pa = flatten(punjabi)
const rows = [
  ["Translation key", "English", "Punjabi", "Reviewer status", "Reviewer comments"],
  ...Object.keys(en).sort().map((key) => [key, en[key], pa[key] ?? "", "Pending", ""]),
]

const output = rows.map((row) => row.map(csv).join(",")).join("\r\n") + "\r\n"
const target = path.join(root, "messages/translation-review.csv")
fs.writeFileSync(target, output, "utf8")
console.log(`Wrote ${rows.length - 1} translations to ${target}`)
