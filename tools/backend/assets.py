"""Compare backend assets, retaining paths, contents and the Svelte import graph."""
import base64
import hashlib
import json
from pathlib import Path
import re
import subprocess
from typing import NamedTuple
from zipfile import ZipFile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def module_hashes(modules, build=None):
    # Parse as data only. The JS helper returns digests, never executes assets.
    proc = subprocess.run(["node", Path(__file__).with_name("bindings.cjs")],
                          input=json.dumps(dict(modules=modules, build=build)).encode(),
                          stdout=subprocess.PIPE, check=True)
    return json.loads(proc.stdout)


IMMUTABLE = "sveltekit/app/immutable/"
GENERATED = re.compile(re.escape(IMMUTABLE) + r"(?:chunks/|entry/(?:start|app)\.|nodes/\d+\.)[\w-]{8}\.mjs", re.ASCII)


class Chunk(NamedTuple):
    filename: str
    source: str
    canonical: str


def assets(aar, *, chunks=None):
    with ZipFile(aar) as archive:
        files = {}
        for item in archive.infolist():
            if item.is_dir() or not item.filename.startswith("assets/backend/"):
                continue
            name = item.filename.removeprefix("assets/backend/")
            if name in files:
                raise ValueError(f"duplicate backend asset: {name}")
            files[name] = archive.read(item)
    # Upstream emits this list from a Rust HashSet.
    files["ts_funcs.txt"] = b"".join(sorted(files["ts_funcs.txt"].splitlines(keepends=True)))
    kit = "sveltekit/"
    index = files[kit + "index.html"]
    version_file = kit + "app/version.json"
    version = json.loads(files[version_file])["version"].encode()
    script, = re.findall(rb"<script>(.*?)</script>", index, re.S)
    namespace, = re.findall(rb"\b(__sveltekit_\w+)\s*=", script)
    csp = base64.b64encode(hashlib.sha256(script).digest())
    if not version.isdigit() or b"sha256-" + csp not in index:
        raise ValueError("invalid SvelteKit version or script integrity")
    files[kit + "index.html"] = index.replace(csp, b"CSP", 1).replace(
        script, script.replace(namespace, b"__sveltekit_ID", 1), 1)
    quoted_version = b'"' + version + b'"'
    files[version_file] = files[version_file].replace(quoted_version, b'"VERSION"', 1)

    # Fingerprints include the build timestamp. Assign stable identifiers in
    # first-reference order, following imports from index.html (also cycles).
    names = {name.split("/")[-1].encode(): name for name in files if GENERATED.fullmatch(name)}
    pending = [kit + "index.html"]
    ids = {}

    def reference(match):
        token = match[0]
        if token not in names:
            raise ValueError(f"missing Svelte module: {token!r}")
        if token not in ids:
            pending.append(names[token])
            stem = token.rsplit(b".", 2)[0] + b"." if token.count(b".") == 2 else b""
            ids[token] = stem + f"module{len(ids)}.mjs".encode()
        return ids[token]

    # Static assets (including JS outside the generated graph) stay byte-exact.
    build = dict(namespace=namespace.decode(), version=version.decode(), script=script.decode(), consumers=[])
    modules = {}
    filenames = {}
    manifest = {name: digest(data) for name, data in files.items()
                if name not in pending and not GENERATED.fullmatch(name)}
    for name in pending:
        data = re.sub(rb"[\w-]+(?:\.[\w-]+)?\.mjs\b", reference, files[name])
        if name.endswith(".mjs"):
            if not name.startswith(IMMUTABLE + "chunks/"):
                data = re.sub(rb"\bglobalThis\." + namespace + rb"\b", b"globalThis.__sveltekit_ID", data)
                data = data.replace(quoted_version, b'"VERSION"')
            if name.startswith(IMMUTABLE + "entry/start."):
                build["start"] = data.decode()
            elif not name.startswith(IMMUTABLE + "chunks/"):
                build["consumers"].append(data.decode())
            directory, filename = name.rsplit("/", 1)
            name = directory + "/" + ids[filename.encode()].decode()
        if name.startswith(IMMUTABLE + "chunks/"):
            filenames[name] = filename
            modules[name] = data.decode("utf-8")
        else:
            manifest[name] = digest(data)
    if modules:
        manifest.update(module_hashes(modules, build))
        if chunks is not None:
            for name, source in modules.items():
                # Keep build noise out of the identifier-only warning. The
                # fatal comparison above uses the parsed tokens, not this text.
                source = source.encode().replace(b"globalThis." + namespace, b"globalThis.__sveltekit_ID")
                chunks[name] = Chunk(filenames[name], digest(source.replace(quoted_version, b'"VERSION"')), manifest[name])
    if len(manifest) != len(files):
        raise ValueError(f"unreachable Svelte modules: {names.keys() - ids.keys()}")
    return manifest
