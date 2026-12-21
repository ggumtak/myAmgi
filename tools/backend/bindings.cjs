// Compare local declarations and references by symbol, including nested scopes.
// Preserve public names and all other bytes, including regexps and template text.
const ts = require("typescript");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");

function canonical(text, reviewed = false) {
    const path = "chunk.mjs";
    const opts = { allowJs: true, noLib: true, noResolve: true, target: ts.ScriptTarget.Latest };
    const file = ts.createSourceFile(path, text, opts.target, true);
    const host = ts.createCompilerHost(opts);
    host.getSourceFile = name => name === path ? file : undefined;
    const program = ts.createProgram([path], opts, host);
    if (program.getSyntacticDiagnostics().length) throw Error("malformed JS module");
    const checker = program.getTypeChecker();
    const bindings = new Map();
    const inferred = new Set();
    let hasEval = false;
    function declare(name) {
        if (!name || !ts.isIdentifier(name)) return;
        const sym = checker.getSymbolAtLocation(name);
        if (sym && sym.declarations?.length === 1) bindings.set(sym, bindings.size);
    }
    function collect(node) {
        // A direct eval can resolve names embedded in strings.
        if (ts.isIdentifier(node) && node.text === "eval") hasEval = true;
        if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && anonymous(node.initializer)) {
            inferred.add(checker.getSymbolAtLocation(node.name));
        } else if (ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind)
                && ts.isIdentifier(node.left) && anonymous(node.right)) {
            inferred.add(checker.getSymbolAtLocation(node.left));
        }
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
    // Reading an explicit function/class as a value can expose its name
    // through aliases, exports, computed properties or reflection. Ordinary
    // direct calls don't observe that spelling. Anonymous functions can also
    // acquire a name from a variable, parameter default or assignment.
    function nameSensitive(sym, node) {
        const decl = sym.declarations[0];
        const p = node.parent;
        if (decl.name === node || (ts.isCallExpression(p) && p.expression === node)) return false;
        if (reviewed && ts.isExportSpecifier(p) && p.name.text === "y"
                && ts.isFunctionDeclaration(decl) && !decl.body.statements.length) return false;
        if (ts.isFunctionDeclaration(decl) || ts.isFunctionExpression(decl)
                || ts.isClassDeclaration(decl) || ts.isClassExpression(decl)) return true;
        if (!inferred.has(sym)) return false;
        if (ts.isBinaryExpression(p) && p.left === node && ts.isAssignmentOperator(p.operatorToken.kind)) {
            // The assignment itself can expose the inferred name without a later read.
            const parent = p.parent;
            const discarded = ts.isExpressionStatement(parent) || (ts.isBinaryExpression(parent)
                && parent.operatorToken.kind === ts.SyntaxKind.CommaToken && parent.left === p);
            return anonymous(p.right) && !discarded;
        }
        // Constructors can leak this outside the declaring scope. Outside
        // reviewed chunks allow only the inline empty class in new(x=class{},x).
        const tempConstructor = ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.CommaToken
            && p.right === node && ts.isParenthesizedExpression(p.parent)
            && ts.isNewExpression(p.parent.parent) && p.parent.parent.expression === p.parent
            && (reviewed || (ts.isExpressionStatement(p.parent.parent.parent)
                && ts.isBinaryExpression(p.left) && p.left.operatorToken.kind === ts.SyntaxKind.EqualsToken
                && ts.isIdentifier(p.left.left) && checker.getSymbolAtLocation(p.left.left) === sym
                && ts.isClassExpression(p.left.right) && !p.left.right.heritageClauses && !p.left.right.members.length));
        const queued = reviewed && ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression)
            && p.expression.name.text === "push";
        if (!tempConstructor && !queued) return true;
        const scope = ts.findAncestor(decl, ts.isFunctionLike) ?? file;
        return /\bname\b/.test(scope.getText(file));
    }
    function anonymous(expr) {
        if (!expr) return false;
        expr = ts.skipParentheses(expr);
        return ts.isArrowFunction(expr) ||
            ((ts.isFunctionExpression(expr) || ts.isClassExpression(expr)) && !expr.name);
    }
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
                retainName ||= nameSensitive(sym, node);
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

// Anki 26.09.4 builds SvelteKit BEFORE applying v1. Its per-build namespace
// changes minifier letter frequencies even across pristine builds. Pin the
// complete canonical chunks for the router cleanup callback and the empty
// y(t) re-exported as load_css (unused by the entry script). Any other code
// falls back to the normal name-sensitive comparison, even at these paths.
const reviewedChunks = new Map([
    ["sveltekit/app/immutable/chunks/module1.mjs", "18f04ee4b580e1b9e58f0fd2bd05a44bfc912ce0f49cf2b07905e445e2a9b659"],
    ["sveltekit/app/immutable/chunks/module3.mjs", "524074230d1893a8f3f4e968c0165b16955e881c3953b059c1e9dce88adbea66"],
]);
const hash = data => createHash("sha256").update(data).digest("hex");
const modules = JSON.parse(readFileSync(0, "utf8"));
for (const [name, text] of Object.entries(modules)) {
    const pin = reviewedChunks.get(name);
    modules[name] = pin && hash(canonical(text, true)) === pin ? pin : hash(canonical(text));
}
process.stdout.write(JSON.stringify(modules));
