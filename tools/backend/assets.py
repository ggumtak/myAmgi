"""Compare backend assets, retaining paths, contents and the Svelte import graph."""
import base64
import hashlib
import json
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def module_hashes(modules):
    # Parse as data only. The JS helper returns digests, never executes assets.
    proc = subprocess.run(["node", Path(__file__).with_name("bindings.cjs")],
                          input=json.dumps(modules).encode(), stdout=subprocess.PIPE, check=True)
    return json.loads(proc.stdout)


def assets(aar):
    with ZipFile(aar) as archive:
        files = {name.removeprefix("assets/backend/"): archive.read(name)
                 for name in archive.namelist()
                 if name.startswith("assets/backend/") and not name.endswith("/")}
    # Upstream emits this list from a Rust HashSet.
    files["ts_funcs.txt"] = b"\n".join(sorted(files["ts_funcs.txt"].splitlines()))
    kit = "sveltekit/"
    index = files[kit + "index.html"]
    version = json.loads(files[kit + "app/version.json"])["version"].encode()
    namespace = re.search(rb"\b__sveltekit_\w+\b", index)[0]
    script, = re.findall(rb"<script>(.*?)</script>", index, re.S)
    csp = base64.b64encode(hashlib.sha256(script).digest())
    if not version.isdigit() or b"sha256-" + csp not in index:
        raise ValueError("invalid SvelteKit version or script integrity")
    files[kit + "index.html"] = index.replace(csp, b"CSP")

    # Fingerprints include the build timestamp. Assign stable identifiers in
    # first-reference order, following imports from index.html (also cycles).
    names = {name.split("/")[-1].encode(): name for name in files if name.endswith(".mjs")}
    pending = [kit + "index.html", kit + "app/version.json"]
    ids = {}

    def reference(match):
        token = match[0]
        if token not in ids:
            pending.append(names[token])
            stem = token.rsplit(b".", 2)[0] + b"." if token.count(b".") == 2 else b""
            ids[token] = stem + f"module{len(ids)}.mjs".encode()
        return ids[token]

    # Include every reference (even embedded JS and globalThis properties).
    # Don't erase a broken link to a different build in just one asset.
    for name, data in files.items():
        if name.startswith(kit):
            files[name] = re.sub(rb"\b" + namespace + rb"\b", b"__sveltekit_ID", data)
    modules = {}
    manifest = {name: digest(data) for name, data in files.items()
                if name not in pending and not name.endswith(".mjs")}
    for name in pending:
        data = re.sub(rb"[\w-]+(?:\.[\w-]+)?\.mjs\b", reference, files[name])
        data = data.replace(version, b"VERSION")
        if name.endswith(".mjs"):
            directory, filename = name.rsplit("/", 1)
            name = directory + "/" + ids[filename.encode()].decode()
            modules[name] = data.decode("utf-8")
        else:
            manifest[name] = digest(data)
    manifest.update(module_hashes(modules))
    if len(manifest) != len(files):
        raise ValueError(f"unreachable Svelte modules: {names.keys() - ids.keys()}")
    return manifest
