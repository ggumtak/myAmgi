import base64
import copy
import hashlib
import json
import os
import re
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import compare
from assets import assets, digest, module_hashes
from descriptors import check, FileDescriptorSet, Field, NAME, NUMBER, JSON_NAME
from study import set_study_day, snapshot, validate


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    @patch("study.time.localtime", time.gmtime)
    def test_rollover_matches_creation_day(self):
        # The UTC morning CI run used yesterday at 21:00 as its day boundary.
        # Falling back to 04:00 instead makes this collection 31 days old.
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE col(crt);
            INSERT INTO col VALUES(0);
            CREATE TABLE config(key TEXT PRIMARY KEY, usn, mtime_secs, val);
        """)
        for hour in (9, 18):  # missing key, then an existing key
            epoch = 20000 * 86400 + hour * 3600 + 39 * 60
            set_study_day(db, epoch)
            crt, = db.execute("SELECT crt FROM col").fetchone()
            val, = db.execute("SELECT val FROM config WHERE key='rollover'").fetchone()
            self.assertEqual(val, str((hour + 12) % 24).encode())
            self.assertEqual(epoch - crt, 30 * 86400 + 12 * 3600 + 39 * 60)

    def test_java_logs_survive_failure_and_keep_seed_separate(self):
        with patch.object(compare, "REPORT", self.root):
            compare.run_java("central-seed", [sys.executable, "-c", "print('seed')"])
            failure = "import sys; print('native loader'); sys.exit('daysElapsed=31')"
            with self.assertRaisesRegex(RuntimeError, "central-study.stderr.log:\ndaysElapsed=31"):
                compare.run_java("central-study", [sys.executable, "-c", failure])
            self.assertEqual((self.root / "central-seed.stdout.log").read_text(), "seed\n")
            self.assertEqual((self.root / "central-study.stdout.log").read_text(), "native loader\n")
            self.assertEqual((self.root / "central-study.stderr.log").read_text(), "daysElapsed=31\n")

    def test_jni_markers_require_exact_success(self):
        marker = self.root / "result.txt"
        for expected in ("transition OK mode=1", "session OK 4294967303"):
            for wrong in (None, "", "transition OK mode=0\n", "session OK 7\n", expected + "\nfailed\n"):
                marker.unlink(missing_ok=True)
                if wrong is not None:
                    marker.write_bytes(wrong.encode())
                with self.assertRaisesRegex(ValueError, "result.txt"):
                    compare.check_marker(marker, expected)
            marker.write_bytes((expected + "\n").encode())
            with patch("builtins.print") as log:
                compare.check_marker(marker, expected)
                log.assert_called_once_with(expected)

    def test_json_differences_are_not_ignored(self):
        document = {"trace": [{"id": 101, "kind": "NEW", "states": "0a", "counts": [1, 0, 0]}],
                    "config": [{"key": "rollover", "val": 4}], "cards": [{"due": 2}],
                    "revlog": [{"id": 1500, "time": 710}], "presets": [{"config": "aa"}]}
        with patch.object(compare, "REPORT", self.root):
            compare.save("central-study.json", document)
            compare.save("stock-study.json", document)
            self.assertEqual(compare.differences("study.json"), "")
            for section, rows in document.items():
                for key in rows[0]:
                    changed = copy.deepcopy(document)
                    changed[section][0][key] = None
                    compare.save("stock-study.json", changed)
                    self.assertIn(f'"{key}"', compare.differences("study.json"))

    def test_relative_times(self):
        path = self.root / "synthetic.sqlite"
        db = sqlite3.connect(path)
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE cards(id, mod, data);
            CREATE TABLE config(key, mtime_secs, val);
            CREATE TABLE deck_config(id, config);
            CREATE TABLE decks(id, mtime_secs, common, kind);
            CREATE TABLE revlog(id, time);
            INSERT INTO cards VALUES(1, 101, '{"lrt": 97}');
            INSERT INTO revlog VALUES(95000, 700),(96500, 701);
        """)
        original = snapshot(path, 100)
        db.executescript("""
            UPDATE cards SET mod=201, data='{"lrt": 197}';
            UPDATE revlog SET id=id+100000;
        """)
        self.assertEqual(snapshot(path, 200), original)
        self.assertEqual(original["revlog"], [{"id": 0, "time": 700}, {"id": 1500, "time": 701}])
        db.executescript("UPDATE revlog SET id=id+1 WHERE time=701;")
        self.assertNotEqual(snapshot(path, 200), original)

    def test_empty_study_cannot_pass(self):
        with self.assertRaises(ValueError):
            validate({"trace": [], "revlog": []}, 0)

    def test_jni_exports_and_architecture(self):
        symbols = ["Java_net_ankiweb_rsdroid_NativeMethods_" + method
                   for method in ("closeBackend", "openBackend", "runMethodRaw")]
        elf = "Machine: AArch64\n" + "\n".join("GLOBAL DEFAULT 12 " + s for s in symbols)
        with patch("compare.subprocess.check_output", return_value=elf + "\nGLOBAL UND Java_import"):
            self.assertEqual(compare.exports(Path("arm64.so")), symbols)
            with self.assertRaises(ValueError):
                compare.exports(Path(compare.LINUX))
        pe = "file format pei-x86-64\n" + "\n".join(symbols[:-1])
        with patch("compare.subprocess.check_output", return_value=pe):
            with self.assertRaises(ValueError):
                compare.exports(Path(compare.WINDOWS))

    def bundle(self, version, funcs, code, *, path=None, extra=None):
        write_only = path is not None
        path = path or self.root / "android.aar"
        name = f"start.{digest(version.encode())[:8]}.mjs"
        script = f'__sveltekit_{version} = import("{name}")'
        csp = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
        with ZipFile(path, "w") as z:
            def put(key, data):
                z.writestr("assets/backend/" + key, data)
            put("ts_funcs.txt", funcs)
            put("sveltekit/index.html", f"sha256-{csp}<script>{script}</script>")
            put("sveltekit/app/version.json", json.dumps({"version": version}))
            put("sveltekit/app/immutable/entry/" + name, code)
            for key, data in (extra or {}).items():
                put(key, data)
        if not write_only:
            return assets(path)

    def test_only_build_noise_is_normalized(self):
        a = self.bundle("1234567890000", "a\nb\n", "hello")
        self.assertEqual(a, self.bundle("1234567890001", "b\na\n", "hello"))
        self.assertNotEqual(a, self.bundle("1234567890001", "b\na\n", "changed"))
        self.assertNotEqual(a, self.bundle("1234567890001", "a\n", "hello"))

    def test_sveltekit_references_must_point_to_index_build(self):
        a = self.bundle("1200", "a", "globalThis.__sveltekit_1200.base")
        self.assertEqual(a, self.bundle("1300", "a", "globalThis.__sveltekit_1300.base"))
        self.assertNotEqual(a, self.bundle("1300", "a", "globalThis.__sveltekit_1400.base"))

    def test_static_assets_keep_every_byte_and_path(self):
        def manifest(version, path, data):
            return self.bundle(version, "a", "hello", extra={path: data})
        css = "sveltekit/app/immutable/assets/page.css"
        a = manifest("1200", css, "__sveltekit_1200")
        self.assertNotEqual(a, manifest("1300", css, "__sveltekit_1300"))
        self.assertNotEqual(a, manifest("1200", css, "__sveltekit_1200\n"))
        self.assertNotEqual(a, manifest("1200", css + ".bak", "__sveltekit_1200"))
        for path in ("js/reviewer.js", "sveltekit/static.mjs"):
            self.assertNotEqual(manifest("1200", path, "var N=1"), manifest("1200", path, "var x=1"))
        with self.assertRaisesRegex(ValueError, "unreachable"):
            manifest("1200", "sveltekit/app/immutable/chunks/unused01.mjs", "var x=1")
        with self.assertRaisesRegex(ValueError, "missing Svelte module"):
            self.bundle("1200", "a", 'import "./missing1.mjs"')

    def test_minified_import_aliases_nested_locals_and_rest(self):
        a = 'import{H}from"./m";function f(...z){const K=z.map(B=>H(B));return K}'
        b = 'import{H as z}from"./m";function f(...W){const F=W.map(K=>z(K));return F}'
        h = module_hashes({
            "central": a, "stock": b,
            "wrong_import": b.replace("H as", "X as"),
            "capture": b.replace("K=>z(K)", "z=>z(z)"),
            "wrong_arg": b.replace("z(K)", "z(W)"),
            "literal": b.replace("z(K)", 'z("K")'),
            "operator": b.replace("return F", "return !F"),
            "direct": "export const x=1", "changed": "export const y=1",
            "eval": 'let x=1;eval("x")', "unbound": 'let y=1;eval("x")',
        })
        self.assertEqual(h.pop("stock"), h["central"])
        self.assertEqual(len(h), len(set(h.values())))

    def test_observable_function_and_class_names_are_not_normalized(self):
        cases = [
            "function a(){};globalThis.result=a.name",
            "function a(){};globalThis.result=a['name']",
            "function a(){};const f=a;globalThis.result=f.name",
            "function a(){};export{a as publicFn}",
            "const a=()=>0;globalThis.result=a?.name",
            "const a=function(){};const {name}=a",
            "let a;a=()=>0;globalThis.result=a.name",
            "let a;a=class{};globalThis.result=a.name",
            "let a;globalThis.result=(a=class{}).name",
            "let a;a=class{static{globalThis.result=this.name}}",
            "const a=class{static x=globalThis.result=this.name}",
            "class a{static{globalThis.result=this.name}}",
            "let a;globalThis.result=(a=()=>0)['name']",
            "const a=()=>0;globalThis.result=Reflect.get(a,'name')",
            "const a=()=>0,q=[];q.push(a);globalThis.result=q[0].name",
            "let q=[];function f(){const a=()=>0;q.push(a)}f();globalThis.result=q[0].name",
            "class a{};globalThis.result=new a().constructor.name",
            "let x;function f(){let a=class{constructor(){x=this}};new(0,a)()}f();globalThis.result=x.constructor.name",
            "const f=function a(){return a.name};f()",
        ]
        modules = {}
        for i, source in enumerate(cases):
            modules[f"left{i}"] = source
            modules[f"right{i}"] = re.sub(r"\ba\b", "b", source)
        modules.update(left="function a(){return 1}a()", right="function b(){return 1}b()")
        modules.update(temp="let x;new(x=class{},x)", renamed="let y;new(y=class{},y)")
        hashes = module_hashes(modules)
        self.assertEqual(hashes["temp"], hashes["renamed"])
        for i, source in enumerate(cases):
            self.assertNotEqual(hashes[f"left{i}"], hashes[f"right{i}"], source)
        self.assertEqual(hashes["left"], hashes["right"])

    def test_only_verified_chunk_renames_warn(self):
        def build(side, filename, code, static=b"original"):
            path = self.root / side / compare.AAR
            path.parent.mkdir(exist_ok=True)
            self.bundle("1200", "a", f'import "../chunks/{filename}"', path=path,
                        extra={"sveltekit/app/immutable/chunks/" + filename: code,
                               "js/reviewer.js": static})

        def run():
            try:
                return compare.compare()
            finally:
                (self.root / "work/seed").rmdir()

        with (patch.object(compare, "REPORT", self.root), patch.object(compare, "ROOT", self.root),
              patch.object(compare, "java"), patch.object(compare, "shared_seeds"),
              patch.object(compare, "surface", return_value={}),
              patch.object(compare, "natives", return_value={}),
              patch.object(compare, "study", return_value=[]), patch("builtins.print") as log):
            for side in ("central", "stock"):
                (self.root / f"{side}-api.txt").touch()
                compare.save(f"{side}-study.json", [])
            build("central", "vcVFeGWw.mjs", "let a=1;use(a)")
            build("stock", "DlqeJ8pM.mjs", "let b=1;use(b)")
            warning, = run()["warnings"]
            self.assertRegex(warning, "WARNING.*module1.mjs.*vcVFeGWw.*DlqeJ8pM")
            log.assert_called_with("::warning::" + warning)
            self.assertEqual((self.root / "comparison.diff").read_bytes(), b"")
            build("stock", "DlqeJ8pM.mjs", "let b=2;use(b)")
            with self.assertRaisesRegex(ValueError, "module1.mjs"):
                run()
            build("stock", "DlqeJ8pM.mjs", "let b=1;use(b)", static=b"changed")
            with self.assertRaisesRegex(ValueError, "reviewer.js"):
                run()
            build("central", "vcVFeGWw.mjs", "function a(){};globalThis.result=a.name")
            build("stock", "DlqeJ8pM.mjs", "function b(){};globalThis.result=b.name")
            with self.assertRaisesRegex(ValueError, "module1.mjs"):
                run()

            escaped = "let q=[];function f(){const a=()=>0;q.push(a)}f();globalThis.result=q[0].name"
            build("central", "vcVFeGWw.mjs", escaped)
            build("stock", "DlqeJ8pM.mjs", re.sub(r"\ba\b", "b", escaped))
            with self.assertRaisesRegex(ValueError, "module1.mjs"):
                run()

    def test_other_empty_exports_remain_name_sensitive_at_reviewed_path(self):
        key = "sveltekit/app/immutable/chunks/module3.mjs"
        def hashed(name):
            return module_hashes({key: f"function {name}(t){{}}export{{{name} as y}}"})
        self.assertNotEqual(hashed("Ne"), hashed("xe"))

    def test_generated_runtime_uses_graph_and_scope_instead_of_chunk_hashes(self):
        start = ('import{s as r}from"../chunks/module8.mjs";'
                 'import{y as t}from"../chunks/module9.mjs";export{t as load_css,r as start};')

        def hashed(name, version, extra="", **changes):
            build = dict(start=start, namespace="__sveltekit_" + version, version=version,
                         script="kit.start(app, element)")
            build.update(changes)
            source = (f'const v="{version}",x=globalThis.__sveltekit_{version}.base;'
                      f'function {name}(p){{}}export{{{name} as y}};{extra}')
            return module_hashes({"module9.mjs": source}, build)

        baseline = hashed("Ne", "1200")
        self.assertEqual(baseline, hashed("zz", "1300"))
        self.assertNotEqual(baseline, hashed("zz", "1300", namespace="__sveltekit_1400"))
        for reader in ['import{y as f}from"./module9.mjs";use(f.name)',
                       'import*as a from"./module9.mjs";use(a.y.name)']:
            self.assertNotEqual(hashed("Ne", "1200", consumers=[reader]),
                                hashed("zz", "1200", consumers=[reader]))
        def helper(label, use):
            return hashed("zz", "1200", f"function {label}(){{return 3}}export{{{label} as f}}",
                          consumers=['import{f as z}from"./module9.mjs";' + use])

        self.assertEqual(helper("u", "z()"), helper("v", "z()"))
        for use in ["z.name", "use(z)", "use({z})", "export{z}", "function g(z){z()}use(z.name)"]:
            self.assertNotEqual(helper("u", use), helper("v", use), use)
        self.assertNotEqual(hashed("Ne", "1200", "use(Ne.name)"),
                            hashed("zz", "1200", "use(zz.name)"))
        self.assertNotEqual(hashed("Ne", "1200", 'use("globalThis.__sveltekit_1200")'),
                            hashed("zz", "1300", 'use("globalThis.__sveltekit_1300")'))

    def test_binding_elements_and_shorthand_exports(self):
        values = module_hashes({
            "original": "const {x:a}=obj,[b]=xs;use(a,b);export{b}",
            "alias": "const {x:c}=obj,[d]=xs;use(c,d);export{d as b}",
            "short": "const {x}=obj,[d]=xs;use(x,d);export{d as b}",
            "key": "const {z:c}=obj,[d]=xs;use(c,d);export{d as b}",
            "capture": "const {x:c}=obj,[d]=xs;use(d,d);export{d as b}",
            "public": "const {x:c}=obj,[d]=xs;use(c,d);export{d}",
        })
        self.assertEqual(values.pop("short"), values["original"])
        self.assertEqual(values.pop("alias"), values["original"])
        self.assertEqual(len(values), len(set(values.values())))

    def test_object_keys_and_public_bindings(self):
        values = module_hashes({
            "short": "let x=1;use({x})", "long": "let a=1;use({x:a})",
            "other": "let a=1;use({a})",
            "proto": "let __proto__=a;use({__proto__})",
            "prototype": "let x=a;use({__proto__:x})",
            "function": "let x=()=>1;use({x})",
            "other_function": "let a=()=>1;use({x:a})",
            "public": "export const {x:a}=obj",
            "other_public": "export const {x:b}=obj",
        })
        self.assertEqual(values.pop("short"), values["long"])
        self.assertEqual(len(values), len(set(values.values())))

    def test_js_bindings_are_scope_aware(self):
        original = ('import{o as I}from"./m";var N=t=>I(t),x=2;'
                    'function f(N){return N.key}N("N");export{x as y}')
        renamed = original.replace("I", "Q").replace("var N", "var A").replace('N("', 'A("')
        h = module_hashes({
            "original": original, "renamed": renamed,
            "literal": original.replace('"N"', '"A"'),
            "property": original.replace(".key", ".other"),
            "import": original.replace("o as", "p as"),
            "export": original.replace("as y", "as z"),
            "reference": original.replace('N("', 'x("'),
            "shadow": original.replace("f(N)", "f(t)"),
            "shorthand": "const x=1,y=2;run({x})",
            "swapped": "const y=1,x=2;run({x})",
        })
        self.assertEqual(h.pop("renamed"), h["original"])
        self.assertEqual(len(h), len(set(h.values())))

    def test_v1_session_accessors_and_legacy_method(self):
        owner = "anki/scheduler/GetQueuedCardsRequest"
        legacy = "method anki/backend/GeneratedBackend.getQueuedCards(IZ)Lanki/scheduler/QueuedCards; 1"
        lines = compare.expected_v1_api([
            legacy,
            f"method {owner}$Builder.setFetchLimit(I)L{owner}$Builder; 1",
            f"method {owner}OrBuilder.getFetchLimit()I 1025",
            "method anki/scheduler/CardAnswerKt$Dsl.getCardId()J 17",
        ])
        self.assertIn(legacy, lines)
        self.assertIn(legacy.replace("(IZ)", "(IZIJ)"), lines)
        self.assertIn(f"method {owner}$Builder.setMyamgiSessionV1(J)L{owner}$Builder; 1", lines)
        self.assertIn(f"method {owner}OrBuilder.getMyamgiSessionV1()J 1025", lines)
        self.assertIn("method anki/scheduler/CardAnswerKt$Dsl.getMyamgiSessionV1()J 17", lines)
        self.assertNotIn(f"method {owner}OrBuilder.getMyamgiSessionV1()I 1025", lines)

    def test_descriptor_collisions_and_delta(self):
        def pristine():
            ds = FileDescriptorSet()
            file = ds.file.add(package="anki.scheduler")
            file.message_type.add(name="CardAnswer")
            msg = file.message_type.add(name="GetQueuedCardsRequest")
            msg.field.add(name="fetch_limit", number=1)
            return ds, msg

        for mutate in (lambda m: m.field.add(name=NAME, number=5),
                       lambda m: m.field.add(name="other", number=NUMBER),
                       lambda m: m.reserved_name.append(NAME),
                       lambda m: m.reserved_range.add(start=999, end=1002),
                       lambda m: m.extension_range.add(start=1001, end=1002),
                       lambda m: m.field.add(name="other", json_name=JSON_NAME)):
            ds, msg = pristine()
            mutate(msg)
            with self.assertRaises(ValueError):
                check(ds)
        ds, msg = pristine()
        msg.reserved_range.add(start=1000, end=1001)
        check(ds)
        after, msg = pristine()
        msg.field.add(name=NAME, json_name=JSON_NAME, number=NUMBER,
                      label=Field.LABEL_OPTIONAL, type=Field.TYPE_UINT32)
        with self.assertRaises(ValueError):
            check(pristine()[0], after)  # missing session fields
        for index in (0, 1):
            ds, _ = pristine()
            ds.file[0].message_type[index].reserved_range.add(start=1002, end=1003)
            with self.assertRaises(ValueError):
                check(ds)
            after.file[0].message_type[index].field.add(
                name="myamgi_session_v1", json_name="myamgiSessionV1", number=1002,
                label=Field.LABEL_OPTIONAL, type=Field.TYPE_UINT64)
        check(pristine()[0], after)
        msg.field[0].number = 3
        with self.assertRaises(ValueError):
            check(pristine()[0], after)

    def test_v1_matrix_rejects_wrong_mix_or_mutated_preset(self):
        stock = [{"trace": [m], "presets": [m], "revlog": [1]} for m in range(3)]
        today = [dict(stock[1], presets=[m]) for m in range(3)]
        with (patch.object(compare, "REPORT", self.root),
              patch.object(compare, "ROOT", self.root),
              patch.object(compare, "java"), patch.object(compare, "shared_seeds"),
              patch.object(compare, "surface", return_value={}),
              patch.object(compare, "assets", return_value={}),
              patch.object(compare, "natives", return_value={}),
              patch.object(compare, "v1_surfaces", return_value=""),
              patch.object(compare, "validate")):
            def run(variant, zero, on):
                def study(side, seed, label, *args):
                    runs = dict(stock=stock, v1=variant, zero=zero, today=on)[label]
                    compare.save(f"{label}-study.json", runs)
                    return runs
                with patch.object(compare, "study", side_effect=study), patch("builtins.print"):
                    try:
                        compare.compare("v1")
                    finally:
                        (self.root / "work/seed").rmdir()
            with self.assertRaisesRegex(ValueError, "v1-session.txt"):
                run(stock, stock, today)
            (self.root / "v1-session.txt").write_bytes(b"session OK 4294967303\n")
            run(stock, stock, today)
            for case in [(today, stock, today), (stock, today, today), (stock, stock, stock),
                         (stock, stock, [stock[1]] * 3)]:
                with self.assertRaisesRegex(ValueError, "differences found"):
                    run(*case)

    def test_published_inputs_and_assets(self):
        cache = Path(os.environ.get("GRADLE_USER_HOME", Path.home() / ".gradle"))
        cache /= "caches/modules-2/files-2.1/io.github.david-allison"
        for file, expected in compare.PINS["artifacts"].items():
            name, ext = file.split(".")
            path = compare.ROOT / "central" / file
            if not path.is_file():
                version = compare.PINS["version"]
                path = next((cache / name / version).glob(f"*/{name}-{version}.{ext}"), None)
                if path is None:
                    self.skipTest("run compare.py --prepare or populate the Gradle cache")
            self.assertEqual(digest(path.read_bytes()), expected)
            if file == compare.AAR:
                manifest = assets(path)
                self.assertEqual(len(manifest), 173)
                self.assertIn("js/reviewer.js", manifest)
                self.assertIn("sveltekit/index.html", manifest)
                with ZipFile(path) as src, ZipFile(self.root / file, "w") as dst:
                    for key in src.namelist():
                        if key.startswith("assets/") and key != "assets/backend/js/reviewer.js":
                            dst.writestr(key, src.read(key))
                self.assertEqual(manifest.keys() - assets(self.root / file).keys(), {"js/reviewer.js"})


if __name__ == "__main__":
    unittest.main()
