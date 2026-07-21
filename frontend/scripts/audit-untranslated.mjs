import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = process.cwd();
const roots = ["app", "components"];
const ignored = new Set(["components/ui"]);
const translatableAttributes = new Set([
  "alt",
  "aria-label",
  "placeholder",
  "title",
]);
const translatableProperties = new Set([
  "label",
  "title",
  "description",
  "placeholder",
  "emptyText",
]);
const findings = [];

function filesUnder(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    const relative = path.relative(root, full).replaceAll("\\", "/");
    if (entry.isDirectory()) {
      if (
        [...ignored].some(
          (prefix) => relative === prefix || relative.startsWith(`${prefix}/`),
        )
      )
        return [];
      return filesUnder(full);
    }
    return /\.(tsx|jsx)$/.test(entry.name) ? [full] : [];
  });
}

function meaningful(value) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text || !/[A-Za-z]/.test(text)) return null;
  if (/^(?:&[a-z]+;)+$/i.test(text)) return null;
  const technical = text.replace(/[\s*#:.()/-]+/g, "");
  if (
    /^(GET|POST|PUT|PATCH|DELETE|DCTS|UFID|GSTIN|CIN|SKU|API|ID|URL|CSV|JSON|MFR|C&F|H|H1|X|EN)$/.test(
      technical,
    )
  )
    return null;
  if (/^docker compose\b/i.test(text)) return null;
  if (/^[A-Z0-9]{10,}$/.test(technical)) return null;
  return text;
}

function add(source, node, kind, value) {
  const text = meaningful(value);
  if (!text) return;
  const position = source.getLineAndCharacterOfPosition(node.getStart(source));
  findings.push({
    file: path.relative(root, source.fileName).replaceAll("\\", "/"),
    line: position.line + 1,
    kind,
    text,
  });
}

function inspect(file) {
  const content = fs.readFileSync(file, "utf8");
  const source = ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  function inspectRenderedExpression(node, kind) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      add(source, node, kind, node.text);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const text = [
        node.head.text,
        ...node.templateSpans.map((span) => span.literal.text),
      ].join(" ");
      add(source, node, kind, text);
      return;
    }
    if (ts.isConditionalExpression(node)) {
      inspectRenderedExpression(node.whenTrue, kind);
      inspectRenderedExpression(node.whenFalse, kind);
      return;
    }
    if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.QuestionQuestionToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.PlusToken,
      ].includes(node.operatorToken.kind)
    ) {
      inspectRenderedExpression(node.left, kind);
      inspectRenderedExpression(node.right, kind);
      return;
    }
    if (ts.isParenthesizedExpression(node))
      inspectRenderedExpression(node.expression, kind);
  }

  function visit(node) {
    if (ts.isJsxText(node)) add(source, node, "jsx", node.getText(source));

    if (
      ts.isJsxAttribute(node) &&
      translatableAttributes.has(node.name.getText(source))
    ) {
      if (node.initializer && ts.isStringLiteral(node.initializer)) {
        add(
          source,
          node,
          `attribute:${node.name.getText(source)}`,
          node.initializer.text,
        );
      }
      if (
        node.initializer &&
        ts.isJsxExpression(node.initializer) &&
        node.initializer.expression
      ) {
        inspectRenderedExpression(
          node.initializer.expression,
          `attribute:${node.name.getText(source)}`,
        );
      }
    }

    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      !ts.isJsxAttribute(node.parent)
    ) {
      inspectRenderedExpression(node.expression, "jsx-expression");
    }

    if (
      ts.isPropertyAssignment(node) &&
      translatableProperties.has(node.name.getText(source))
    ) {
      inspectRenderedExpression(
        node.initializer,
        `property:${node.name.getText(source)}`,
      );
    }

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const receiver = node.expression.expression.getText(source);
      const method = node.expression.name.getText(source);
      if (
        (receiver === "toast" || receiver === "window") &&
        ["success", "error", "warning", "confirm", "alert"].includes(method)
      ) {
        const first = node.arguments[0];
        if (
          first &&
          (ts.isStringLiteral(first) ||
            ts.isNoSubstitutionTemplateLiteral(first))
        ) {
          add(source, first, `call:${receiver}.${method}`, first.text);
        }
      }
    }

    ts.forEachChild(node, visit);
  }
  visit(source);
}

for (const directory of roots) {
  for (const file of filesUnder(path.join(root, directory))) inspect(file);
}

findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
for (const item of findings) {
  console.log(`${item.file}:${item.line}\t${item.kind}\t${item.text}`);
}
console.error(
  `Found ${findings.length} likely hard-coded user-facing strings.`,
);
process.exitCode = findings.length ? 1 : 0;
