"""Find previewable workspace files in one completed agent reply, without a shell."""
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote

sys.path.insert(0, str(Path(__file__).resolve().parent))
from private_names import private_absolute_path
from runtime.reply import latest_reply, native_reply, hc_path
from reply_stat import existing

# Consume entire links (including web links), so the label or a URL suffix
# cannot become a different local file. Allow one level of nested parentheses.
_LINK = re.compile(
    r'!?\[[^\]\n]{0,512}\]\(\s*(?P<link>(?:[^()\n]|\([^()\n]*\))+)\)'
    r'|(?P<web>(?i:(?<![a-z0-9+.-])(?!file:)[a-z][a-z0-9+.-]*://)[^\s<>，。！？；、]+)'
    r'|`(?P<code>[^`\n]+)`'
    r'|(?P<quoted>"[^"\n]+"|\'[^\'\n]+\'|“[^”\n]+”)'
)
_TOKEN = re.compile(r'[^\s,;<>|\[\]{}()，。！？；、：（）【】“”`"\']+')
_SUFFIX = re.compile(r'(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$')
# Binary formats supported by preview.js, plus text and source files.
_RENDER = set("png jpg jpeg gif webp heic heif avif icns ico bmp tif tiff svg pdf doc docx "
              "ppt pptx xls xlsx pages key numbers csv tsv".split())
_TEXT = set("md markdown mdx txt html htm css scss less xml json jsonl yaml yml toml ini "
            "log tex rst sql js jsx ts tsx mjs cjs vue svelte py r rmd qmd rb rs sh zsh "
            "bash go java kt c h cc cpp hpp cs swift m mm php lua dart scala pl jl".split())
_SUPPORTED = _TEXT | _RENDER


def plain(line, remote):
    """Only probe ambiguous unquoted spaces against the local filesystem."""
    for match in _TOKEN.finditer(line):
        token = match.group().strip("*")
        yield token.rstrip(".!?")
        if remote or re.search(r'\.[A-Za-z0-9]{1,12}(?:[:#].*)?$', token):
            continue
        if ("/" in token and "://" not in token) or token.startswith("file://"):
            # Try the shortest complete filename first. Only expand up to a
            # punctuation boundary, never join words across separate links.
            tail = line[match.start():match.start() + 1024].lstrip("*")
            tail = re.split(r'[,;<>|，。！？；、：【】“”]|\s+(?=(?:/|\./|~/|file://))', tail, maxsplit=1)[0]
            for end in re.finditer(r'\.[A-Za-z0-9]{1,12}(?=[\s):#]|$)', tail):
                if end.end() > len(token):
                    yield tail[:end.end()]


def candidates(text, remote=False):
    fenced = False
    for line in text[-65536:].splitlines():
        if line.lstrip().startswith(("```", "~~~")):
            fenced = not fenced
            continue
        if fenced or len(line) > 4096:
            continue
        start = 0
        for m in _LINK.finditer(line):
            yield from plain(line[start:m.start()], remote)
            if m["link"]:
                target = re.sub(r'\s+"[^"]*"$', '', m["link"].strip())
                yield target.strip("<>")
            elif not m["web"]:
                yield m["code"] or m["quoted"][1:-1]
            start = m.end()
        yield from plain(line[start:], remote)


def resolve(root, raw, *, remote=False, info=None):
    raw = _SUFFIX.sub("", raw.strip())
    if raw.startswith("file://localhost/"):
        raw = raw[len("file://localhost"):]
    elif raw.startswith("file:///"):
        raw = raw[len("file://"):]
    elif raw.startswith("sandbox:/"):
        raw = raw[len("sandbox:"):]
    elif re.match(r'^[\w+.-]+:', raw):
        return None
    raw = unquote(raw).replace("\\ ", " ")
    if len(raw) > 2048 or raw.startswith("//") or re.search(r'[\x00-\x1f\x7f]', raw):
        return None
    if remote and raw.startswith("~/"):
        return None  # The local home is unrelated to the remote account.
    path = Path.home() / raw[2:] if raw.startswith("~/") else Path(raw)
    if ".." in path.parts or path.suffix[1:].lower() not in _SUPPORTED:
        return None
    if info:
        # "dir" follows the agent's cache subfolder, not the directory that
        # the user happens to be browsing in the preview.
        cache = Path(info["local"]) / "cache"
        if cache in path.parents:
            path = root / path.relative_to(cache)
        elif not path.is_absolute() and path.parts[:1] == ("cache",) and info["local"] == info["cwd"]:
            path = root / path.relative_to("cache")
        else:
            path = Path(info["dir"]) / path
    else:
        path = root / path
    if root not in path.parents or private_absolute_path(path) or path.name.lower() == "env.json":
        return None
    return path


def selected_paths(root, text, remote=False, info=None):
    paths = {}
    anchors = [str(root) + "/"]
    if info:
        anchors.append(str(Path(info["local"]) / "cache") + "/")
    for raw in candidates(text, remote):
        if "." not in raw:
            continue
        # "请查看/项目/报告.pdf" has no delimiter. Strip prose only at an
        # actual workspace boundary, never at an arbitrary slash.
        for prefix in anchors:
            pos = raw.find(prefix)
            if pos > 0 and re.fullmatch(r'[\u3400-\u9fff]+', raw[:pos]):
                raw = raw[pos:]
                break
        path = resolve(root, raw, remote=remote, info=info)
        if path:
            paths[path] = None
            if len(paths) >= 128:
                break
    return list(paths)


def reply_files(root, text, machine=None):
    root = Path(root)
    if not root.is_absolute() or root == Path("/"):
        return []
    paths = selected_paths(root, text, remote=bool(machine))
    if not paths:
        return []
    from transfer import HC_LIMIT
    checks = [(str(p), 1024 * 1024 if p.suffix[1:].lower() in _TEXT else
               HC_LIMIT if machine else 100 * 1024 * 1024) for p in paths]
    if machine:
        # Send only filtered paths and size limits, not the terminal text.
        program = Path(__file__).with_name("reply_stat.py").read_text(encoding="utf-8")
        result = subprocess.run(
            [hc_path(), "exec", "--on", machine, "--timeout", "15", "-i", "--",
             "python3", "-I", "-B", "-c", program],
            input=json.dumps([str(root), checks]).encode(), capture_output=True, timeout=20, check=True)
        indices = json.loads(result.stdout)
    else:
        indices = existing(root, checks)
    return [str(paths[i]) for i in indices if type(i) is int and 0 <= i < len(paths)][:8]


def mirror_files(cwd, text, identifier, binding):
    import ferret_bridge
    import mirror
    from concurrent.futures import ThreadPoolExecutor
    if not identifier or not binding or not text:
        return []
    info = dict(mirror._detect_binding(cwd, identifier, binding), cwd=cwd)
    root = Path(info["root"])
    if not root.is_absolute() or root == Path("/"):
        return []
    paths = selected_paths(root, text, remote=True, info=info)
    # One read-only list per directory, even on a read-only mirror. No file
    # bodies are requested until a tab is activated.
    folders = list(dict.fromkeys(p.parent for p in paths))[:8]
    if not folders:
        return []

    def listed(folder):
        try:
            result = mirror.request("list", cwd, str(folder), identifier, binding)
        except (mirror.PreviewError, ferret_bridge.BridgeError) as exc:
            if getattr(exc, "code", None) == "binding":
                raise
            return None
        return {folder / item[1:] for item in result["entries"] if item.startswith("f")}

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(listed, folders))
    files = set().union(*(items for items in results if items is not None))
    if not files and None in results:
        raise OSError("镜像文件列表暂时不可用")
    return [str(p) for p in paths if p in files][:8]


def lookup(address, created, cwd, channel):
    if channel.get("on"):
        machine = channel["on"]
        text = native_reply(address, created, cwd, machine)
        return reply_files(cwd, text, machine)
    text = latest_reply(address, created, cwd)
    if channel:
        return mirror_files(cwd, text, channel["id"], channel["binding"])
    return reply_files(cwd, text)


if __name__ == "__main__":
    address, created, cwd = sys.argv[1:4]
    channel = json.loads(sys.argv[4]) if len(sys.argv) > 4 else {}
    print(json.dumps(lookup(address, int(created), cwd, channel)))
