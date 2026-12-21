// Compare local declarations and references by symbol, including nested scopes.
// Preserve public names and all other bytes, including regexps and template text.
const ts = require("typescript");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");

function parse(text) {
    const path = "chunk.mjs";
    const opts = { allowJs: true, noLib: true, noResolve: true, target: ts.ScriptTarget.Latest };
    const file = ts.createSourceFile(path, text, opts.target, true);
    const host = ts.createCompilerHost(opts);
    host.getSourceFile = name => name === path ? file : undefined;
    const program = ts.createProgram([path], opts, host);
    if (program.getSyntacticDiagnostics().length) throw Error("malformed JS module");
    return {file, checker: program.getTypeChecker()};
}

function canonical(text, role, build) {
    const {file, checker} = parse(text);
    const bindings = new Map();
    const inferred = new Set();
    const staticNames = new Set();
    function hasStaticCode(node) {
        return node.members.some(m => ts.isClassStaticBlockDeclaration(m)
            || ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Static);
    }
    function recordInitializer(name, expr) {
        if (!anonymous(expr)) return;
        const sym = checker.getSymbolAtLocation(name);
        inferred.add(sym);
        const value = ts.skipParentheses(expr);
        // Static blocks and fields run while evaluating the class, even if
        // the assignment result is discarded and the binding is never read.
        if (ts.isClassExpression(value) && hasStaticCode(value)) {
            staticNames.add(sym);
        }
    }
    let hasEval = false;
    function declare(name) {
        if (!name || !ts.isIdentifier(name)) return;
        const sym = checker.getSymbolAtLocation(name);
        if (sym && sym.declarations?.length === 1) bindings.set(sym, bindings.size);
    }
    function collect(node) {
        // A direct eval can resolve names embedded in strings.
        if (ts.isIdentifier(node) && node.text === "eval") hasEval = true;
        if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) {
            recordInitializer(node.name, node.initializer);
        } else if ((ts.isClassDeclaration(node) || ts.isClassExpression(node)) && node.name
                && hasStaticCode(node)) {
            staticNames.add(checker.getSymbolAtLocation(node.name));
        } else if (ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind)
                && ts.isIdentifier(node.left) && anonymous(node.right)) {
            recordInitializer(node.left, node.right);
        }
        // Direct exports and destructuring keys can expose the spelling.
        if (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)
                || ts.isClassDeclaration(node) || ts.isParameter(node)
                || ts.isFunctionExpression(node) || ts.isClassExpression(node)
                || ts.isImportSpecifier(node) || ts.isImportClause(node)
                || ts.isNamespaceImport(node) || ts.isBindingElement(node)) {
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
        if (staticNames.has(sym)) return true;
        if (decl.name === node || (ts.isCallExpression(p) && p.expression === node)) return false;
        if (ts.isExportSpecifier(p) && ts.isFunctionDeclaration(decl) && role?.calls) {
            // Public keys stay literal. Only the implementation's private
            // spelling can vary when every consumer calls it directly.
            if (p.name.text === role.css) {
                if (!role.calls.has(role.css) && decl.parameters.length === 1
                        && !decl.body.statements.length) return false;
            } else if (role.calls.get(p.name.text) === true) return false;
        }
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
        if (ts.isVariableDeclaration(decl) && ts.isCallExpression(p) && role?.router && routerCleanup(decl, p)) return false;
        return !temporaryConstructor(sym, node);
    }

    // Recognize the generated cleanup block, not arbitrary callbacks pushed
    // onto arrays. The array registers each callback in the same Set it clears.
    function routerCleanup(decl, call) {
        const block = decl.parent.parent.parent;
        if (!ts.isBlock(block) || block.statements.length !== 2
                || !ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "push") return false;
        const cleanup = /^\{let ([\w$]+)=function\(\)\{([\w$]+)\.forEach\(([\w$]+)=>\{([\w$]+)\.delete\(\3\)\}\)\};\2\.push\(\1\),\2\.forEach\(([\w$]+)=>\{\4\.add\(\5\)\}\)\}$/;
        return cleanup.test(block.getText(file)) && !/\bname\b/.test(ts.findAncestor(decl, ts.isFunctionLike)?.getText(file) ?? text);
    }

    function temporaryConstructor(sym, node) {
        const comma = n => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.CommaToken;
        const assign = n => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken;
        const p = node.parent;
        if (!comma(p) || p.right !== node || !ts.isParenthesizedExpression(p.parent)
                || !ts.isNewExpression(p.parent.parent) || p.parent.parent.expression !== p.parent) return false;
        let init = p.left;
        let maps = 0;
        while (comma(init)) {
            const rhs = init.right;
            if (!assign(rhs) || !ts.isIdentifier(rhs.left) || !ts.isNewExpression(rhs.right)
                    || rhs.right.expression.getText(file) !== "WeakMap") return false;
            maps++;
            init = init.left;
        }
        if (!assign(init) || !ts.isIdentifier(init.left) || checker.getSymbolAtLocation(init.left) !== sym
                || !ts.isClassExpression(init.right) || init.right.heritageClauses) return false;
        const members = init.right.members;
        if (!members.length) return !maps && ts.isExpressionStatement(p.parent.parent.parent);
        // Kit's compiled page stores use a constructor and getter/setter
        // pair per private WeakMap. Other constructors can leak their name.
        return role?.css && maps && members.length === 1 + maps * 2 && ts.isConstructorDeclaration(members[0])
            && members.slice(1).every(m => ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m))
            && !/\bname\b/.test(text);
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
        if (ts.isExportSpecifier(node)) {
            if (node.parent.parent.moduleSpecifier) return;
            const sym = checker.getExportSpecifierLocalTargetSymbol(node);
            if (bindings.has(sym)) {
                // Keep the public key even when the minifier can elide "as".
                const local = node.propertyName ?? node.name;
                const gap = text.slice(local.end, node.name.getStart(file));
                parts.push(text.slice(end, node.getStart(file)), bindings.get(sym),
                    nameSensitive(sym, local) ? local.getText(file) : null,
                    gap === " as " ? "" : gap, node.name.getText(file));
                end = node.end;
            }
            return;
        }
        if (ts.isPropertyAccessExpression(node) && node.expression.getText(file) === "globalThis"
                && node.name.text === build?.namespace && !checker.getSymbolAtLocation(node.expression)?.declarations?.length) {
            parts.push(text.slice(end, node.name.getStart(file)), ["namespace"]);
            end = node.end;
            return;
        }
        if (ts.isStringLiteral(node) && node.text === build?.version && ts.isVariableDeclaration(node.parent)
                && node.parent.initializer === node && role?.css) {
            parts.push(text.slice(end, node.getStart(file)), ["version"]);
            end = node.end;
            return;
        }
        if (ts.isIdentifier(node)) {
            const p = node.parent;
            if ((ts.isPropertyAccessExpression(p) && p.name === node)
                    || (ts.isPropertyAssignment(p) && p.name === node)
                    || (ts.isBindingElement(p) && p.propertyName === node)) return;
            const shorthand = ts.isShorthandPropertyAssignment(p) && p.name === node;
            const sym = shorthand ? checker.getShorthandAssignmentValueSymbol(p) : checker.getSymbolAtLocation(node);
            if (!bindings.has(sym)) return;
            // A minifier may write {x} for {x:x} in an object or a binding
            // pattern. Encode the literal key and the resolved symbol separately.
            // __proto__:value sets the prototype and differs from shorthand.
            let key;
            if (shorthand) key = node;
            if (ts.isBindingElement(p) && ts.isObjectBindingPattern(p.parent)
                    && !p.dotDotDotToken && p.name === node) key = p.propertyName ?? node;
            if (ts.isPropertyAssignment(p) && p.initializer === node && p.name.text !== "__proto__") key = p.name;
            if (key && ts.isIdentifier(key)) {
                const gap = text.slice(key.end, node.getStart(file));
                parts.push(text.slice(end, key.end), ["key", gap === ":" ? "" : gap],
                    bindings.get(sym), nameSensitive(sym, node) ? node.getText(file) : null);
            } else {
                parts.push(text.slice(end, nameSensitive(sym, node) ? node.end : node.getStart(file)), bindings.get(sym));
            }
            end = node.end;
        }
        ts.forEachChild(node, visit);
    }
    visit(file);
    parts.push(text.slice(end));
    return JSON.stringify(parts);
}

// Record direct-call-only imports of the Kit helpers. Unknown consumers,
// namespace imports, dynamic imports and re-exports disable this relaxation.
function kitCalls(name, sources) {
    const calls = new Map();
    for (const source of sources) {
        if (!source.includes(name)) continue;
        const {file, checker} = parse(source);
        const locals = new Map();
        let remaining = source.split(name).length - 1;
        const first = file.statements[0];
        if (first?.getText(file).startsWith("const __vite__mapDeps=")) {
            // A preload URL does not bind any module exports.
            const preload = node => {
                if (ts.isArrayLiteralExpression(node) && node.elements.every(ts.isStringLiteral)) {
                    remaining -= node.elements.filter(e => e.text.endsWith("/" + name)).length;
                } else {
                    ts.forEachChild(node, preload);
                }
            };
            preload(first);
        }
        for (const stmt of file.statements) {
            if (!ts.isImportDeclaration(stmt) || !stmt.moduleSpecifier.text.endsWith("/" + name)) continue;
            const bindings = stmt.importClause?.namedBindings;
            if (!bindings || !ts.isNamedImports(bindings)) return null;
            for (const spec of bindings.elements) {
                const key = (spec.propertyName ?? spec.name).text;
                const sym = checker.getSymbolAtLocation(spec.name);
                if (!sym) return null;
                locals.set(sym, key);
                if (!calls.has(key)) calls.set(key, true);
            }
            remaining--;
        }
        if (remaining) return null;
        function check(node) {
            if (ts.isIdentifier(node) && !ts.isImportSpecifier(node.parent)) {
                const p = node.parent;
                const sym = ts.isShorthandPropertyAssignment(p) ? checker.getShorthandAssignmentValueSymbol(p)
                    : ts.isExportSpecifier(p) ? checker.getExportSpecifierLocalTargetSymbol(p)
                    : checker.getSymbolAtLocation(node);
                if (locals.has(sym) && !(ts.isCallExpression(p) && p.expression === node)) {
                    calls.set(locals.get(sym), false);
                }
            }
            ts.forEachChild(node, check);
        }
        if (locals.size) {
            if (/\beval\b/.test(source)) return null;
            check(file);
        }
    }
    return calls;
}

// Resolve the generated modules through the actual start entry. No source
// hash, chunk ordinal or local minifier spelling is required.
function runtimeRoles(build, modules) {
    const roles = new Map();
    if (!build?.start || !build.script.includes("kit.start(app, element)") || build.script.includes("load_css")) return roles;
    const entry = ts.createSourceFile("start.mjs", build.start, ts.ScriptTarget.Latest, true);
    const [router, stores, exports] = entry.statements;
    if (entry.statements.length !== 3 || !ts.isImportDeclaration(router) || !ts.isImportDeclaration(stores)
            || !ts.isExportDeclaration(exports) || !exports.exportClause || !ts.isNamedExports(exports.exportClause)) return roles;
    for (const [statement, key] of [[router, "start"], [stores, "load_css"]]) {
        const names = statement.importClause?.namedBindings;
        if (!names || !ts.isNamedImports(names) || names.elements.length !== 1) continue;
        const [spec] = names.elements;
        if (!exports.exportClause.elements.some(s => s.name.text === key && s.propertyName?.text === spec.name.text)) continue;
        const name = statement.moduleSpecifier.text.split("/").pop();
        const css = (spec.propertyName ?? spec.name).text;
        const sources = [...Object.values(modules), ...(build.consumers ?? [])];
        roles.set(name, key === "start" ? {router: true} : {
            css, calls: kitCalls(name, sources),
        });
    }
    return roles;
}

const {modules, build} = JSON.parse(readFileSync(0, "utf8"));
const roles = runtimeRoles(build, modules);
for (const [name, text] of Object.entries(modules)) {
    const role = roles.get(name.split("/").pop());
    modules[name] = createHash("sha256").update(canonical(text, role, build)).digest("hex");
}
process.stdout.write(JSON.stringify(modules));
