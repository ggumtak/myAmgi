"""Compare backend assets, retaining paths, contents and the Svelte import graph."""
import base64
import hashlib
import json
import re
from zipfile import ZipFile


def digest(data):
    return hashlib.sha256(data).hexdigest()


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
    namespace = re.search(rb"__sveltekit_\w+", index)[0]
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

    manifest = {name: digest(data) for name, data in files.items()
                if name not in pending and not name.endswith(".mjs")}
    for name in pending:
        data = re.sub(rb"[\w-]+(?:\.[\w-]+)?\.mjs\b", reference, files[name])
        data = data.replace(namespace, b"__sveltekit_ID").replace(version, b"VERSION")
        if name.endswith(".mjs"):
            directory, filename = name.rsplit("/", 1)
            name = directory + "/" + ids[filename.encode()].decode()
        manifest[name] = digest(data)
    if len(manifest) != len(files):
        raise ValueError(f"unreachable Svelte modules: {names.keys() - ids.keys()}")
    return manifest
