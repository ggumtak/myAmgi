// Compare local declarations and references by symbol, including nested scopes.
// Preserve public names and all other bytes, including regexps and template text.
const ts = require("typescript");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");

function canonical(text) {
    const path = "chunk.mjs";
    const opts = { allowJs: true, noLib: true, noResolve: true, target: ts.ScriptTarget.Latest };
    const file = ts.createSourceFile(path, text, opts.target, true);
    const host = ts.createCompilerHost(opts);
    host.getSourceFile = name => name === path ? file : undefined;
    const program = ts.createProgram([path], opts, host);
    if (program.getSyntacticDiagnostics().length) throw Error("malformed JS module");
    const checker = program.getTypeChecker();
    const bindings = new Map();
    let hasEval = false;
    function declare(name) {
        if (!name || !ts.isIdentifier(name)) return;
        const sym = checker.getSymbolAtLocation(name);
        if (sym && sym.declarations?.length === 1) bindings.set(sym, bindings.size);
    }
    function collect(node) {
        // A direct eval can resolve names embedded in strings.
        if (ts.isIdentifier(node) && node.text === "eval") hasEval = true;
        // Direct exports and destructuring keys can expose the spelling.
        if (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)
                || ts.isClassDeclaration(node) || ts.isParameter(node)
                || ts.isFunctionExpression(node) || ts.isClassExpression(node)
                || ts.isImportSpecifier(node) || ts.isImportClause(node)
                || ts.isNamespaceImport(node)) {
            if (!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export)) declare(node.name);
        }
        ts.forEachChild(node, collect);
    }
    collect(file);
    if (hasEval) return JSON.stringify([text]);
    const parts = [];
    let end = 0;
    function visit(node) {
        if (ts.isImportSpecifier(node)) {
            // {H} and {H as z} both import H. Retain that key and record
            // the local binding, eliding only the minifier's alias syntax.
            const sym = checker.getSymbolAtLocation(node.name);
            if (bindings.has(sym)) {
                const key = node.propertyName ?? node.name;
                const gap = text.slice(key.end, node.name.getStart(file));
                parts.push(text.slice(end, key.end) + (gap === " as " ? "" : gap), bindings.get(sym));
                end = node.end;
            }
            return;
        }
        if (ts.isIdentifier(node)) {
            const p = node.parent;
            let sym, retainName = false;
            if (ts.isExportSpecifier(p)) {
                // A shorthand export is both a reference and a public name.
                if ((p.propertyName ?? p.name) === node && !p.parent.parent.moduleSpecifier) {
                    sym = checker.getExportSpecifierLocalTargetSymbol(p);
                    retainName = !p.propertyName;
                }
            } else if (ts.isShorthandPropertyAssignment(p) && p.name === node) {
                sym = checker.getShorthandAssignmentValueSymbol(p);
                retainName = true;
            } else if (!(ts.isPropertyAccessExpression(p) && p.name === node)) {
                sym = checker.getSymbolAtLocation(node);
            }
            if (bindings.has(sym)) {
                parts.push(text.slice(end, retainName ? node.end : node.getStart(file)), bindings.get(sym));
                end = node.end;
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(file);
    parts.push(text.slice(end));
    return JSON.stringify(parts);
}

const modules = JSON.parse(readFileSync(0, "utf8"));
for (const [name, text] of Object.entries(modules)) {
    modules[name] = createHash("sha256").update(canonical(text)).digest("hex");
}
process.stdout.write(JSON.stringify(modules));
