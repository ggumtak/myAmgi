// Alpha-normalize short module bindings only. Keep original bytes between
// identifiers, including whitespace, comments, regexps and template text.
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
    function declare(name) {
        if (!name || !ts.isIdentifier(name) || name.text.length > 2) return;
        const sym = checker.getSymbolAtLocation(name);
        if (sym && sym.declarations?.length === 1) bindings.set(sym, bindings.size);
    }
    for (const stmt of file.statements) {
        if (stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
        if (ts.isVariableStatement(stmt)) {
            for (const decl of stmt.declarationList.declarations) declare(decl.name);
        } else if (ts.isFunctionDeclaration(stmt)) {
            declare(stmt.name);
        } else if (ts.isImportDeclaration(stmt)) {
            const list = stmt.importClause?.namedBindings;
            if (list && ts.isNamedImports(list)) {
                for (const spec of list.elements) if (spec.propertyName) declare(spec.name);
            }
        }
    }
    const parts = [];
    let end = 0;
    function visit(node) {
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
            } else if (!(ts.isImportSpecifier(p) && p.propertyName === node)
                    && !(ts.isPropertyAccessExpression(p) && p.name === node)) {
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
