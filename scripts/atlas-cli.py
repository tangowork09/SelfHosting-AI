#!/usr/bin/env python3
"""atlas — a local terminal coding agent (like `claude`, but fully local).

Talks to your local Ollama coder model. Reads/writes files and runs shell
commands in the current directory via tool-calling. No data leaves the machine.

Usage:
    atlas                      # interactive REPL in the current directory
    atlas "add a test for foo" # one-shot task
    atlas -y "refactor x"      # auto-approve file writes & commands

Env: ATLAS_CLI_MODEL (default qwen2.5-coder:7b), OLLAMA_HOST (default 127.0.0.1:11434)
"""
import os
import sys
import json
import random
import subprocess
import urllib.request

HOST = os.environ.get("OLLAMA_HOST", "127.0.0.1:11434").replace("http://", "").rstrip("/")
MODEL = os.environ.get("ATLAS_CLI_MODEL", "qwen2.5-coder:7b")
AUTO = False
DEPTH = 0                 # sub-agent recursion guard
UNDO = []                 # checkpoint stack: [(path, prev_content_or_None)]
HOOKS = {}                # event -> shell command
MCP = []                  # list of {name, proc, tools:[...]}

C = {"r": "\033[31m", "g": "\033[32m", "y": "\033[33m", "o": "\033[38;5;208m",
     "d": "\033[2m", "b": "\033[1m", "x": "\033[0m", "c": "\033[36m"}

SYSTEM = (
    "You are Atlas, a local AI coding agent running in the user's terminal, in the "
    "directory: {cwd}. You help with coding tasks. Tools available: read_file, write_file, "
    "edit_file (exact substring replace — preferred for changes), delete_file, list_dir "
    "(recursive tree), glob (find files by pattern), grep (search contents), run_bash, "
    "web_fetch (read a URL's text), spawn_agent (delegate a focused sub-task). "
    "USE tools to inspect and change the project directly rather than describing. "
    "Always read or grep before editing. For changes to existing files use edit_file with a "
    "unique 'old' snippet, not write_file. Make minimal, correct edits. Keep replies short; "
    "finish with a one-line summary."
)

def _tool(name, desc, props, required=None):
    return {"type": "function", "function": {"name": name, "description": desc,
            "parameters": {"type": "object", "properties": props, "required": required or []}}}

TOOLS = [
    _tool("read_file", "Read a text file. Optionally a line range.",
          {"path": {"type": "string"}, "start": {"type": "integer"}, "end": {"type": "integer"}}, ["path"]),
    _tool("write_file", "Create or overwrite a file with content.",
          {"path": {"type": "string"}, "content": {"type": "string"}}, ["path", "content"]),
    _tool("edit_file", "Replace an exact substring in a file (the old text must appear exactly once). Shows a diff.",
          {"path": {"type": "string"}, "old": {"type": "string"}, "new": {"type": "string"}}, ["path", "old", "new"]),
    _tool("delete_file", "Delete a file.",
          {"path": {"type": "string"}}, ["path"]),
    _tool("list_dir", "List a directory (default current). Set recursive=true for a tree.",
          {"path": {"type": "string"}, "recursive": {"type": "boolean"}}),
    _tool("glob", "Find files matching a glob pattern, e.g. '**/*.py' or 'src/*.js'.",
          {"pattern": {"type": "string"}}, ["pattern"]),
    _tool("grep", "Search file contents for a regex. Returns file:line matches.",
          {"pattern": {"type": "string"}, "path": {"type": "string"}, "glob": {"type": "string"}}, ["pattern"]),
    _tool("run_bash", "Run a shell command in the current directory; returns output.",
          {"command": {"type": "string"}}, ["command"]),
    _tool("web_fetch", "Fetch a URL and return its readable text (HTML stripped). Use for docs/research.",
          {"url": {"type": "string"}}, ["url"]),
    _tool("spawn_agent", "Delegate a focused sub-task to a fresh sub-agent (own context, same tools) and get back its result. Use for self-contained chunks.",
          {"task": {"type": "string"}}, ["task"]),
]


def _post(path, payload):
    req = urllib.request.Request("http://%s%s" % (HOST, path),
                                 data=json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())


def _snapshot(path):
    """Checkpoint a file's current state before mutation (for /undo)."""
    try:
        prev = open(path).read() if os.path.exists(path) else None
    except Exception:
        prev = None
    UNDO.append((path, prev))


def _undo():
    if not UNDO:
        return "nothing to undo"
    path, prev = UNDO.pop()
    try:
        if prev is None:
            if os.path.exists(path):
                os.remove(path)
            return "undid: removed %s" % path
        with open(path, "w") as f:
            f.write(prev)
        return "undid: restored %s" % path
    except Exception as e:
        return "undo failed: %s" % e


def _load_hooks():
    """Hooks from .atlas/hooks.json (cwd) or ~/.atlas/hooks.json: {event: 'cmd'}.
    Events: pre_edit post_edit pre_write post_write pre_bash post_bash pre_delete."""
    for p in (os.path.join(os.getcwd(), ".atlas", "hooks.json"),
              os.path.expanduser("~/.atlas/hooks.json")):
        if os.path.exists(p):
            try:
                HOOKS.update(json.load(open(p)))
            except Exception:
                pass


def _run_hook(event, ctx=""):
    cmd = HOOKS.get(event)
    if not cmd:
        return
    try:
        env = dict(os.environ, ATLAS_HOOK_EVENT=event, ATLAS_HOOK_CTX=ctx)
        subprocess.run(cmd, shell=True, env=env, timeout=60)
    except Exception:
        pass


def _strip_html(html):
    import re
    html = re.sub(r"(?is)<(script|style|head)[^>]*>.*?</\1>", " ", html)
    text = re.sub(r"(?s)<[^>]+>", " ", html)
    import html as _h
    text = _h.unescape(text)
    return re.sub(r"\n\s*\n\s*\n+", "\n\n", re.sub(r"[ \t]+", " ", text)).strip()


def _web_fetch(url):
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Atlas CLI)"})
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read(2_000_000).decode("utf-8", "replace")
    return _strip_html(raw)[:16000]


# ── Minimal MCP stdio client (newline-delimited JSON-RPC) ──
def _mcp_tool_schemas():
    return [t["schema"] for srv in MCP for t in srv.get("tools", [])]


def _mcp_readline(proc, timeout):
    import select
    end = time.time() + max(0, timeout)
    while time.time() < end:
        r, _, _ = select.select([proc.stdout], [], [], 0.2)
        if r:
            return proc.stdout.readline()
    return b""


def _mcp_rpc(srv, method, params=None, timeout=15):
    proc = srv["proc"]
    srv["id"] += 1
    mid = srv["id"]
    msg = {"jsonrpc": "2.0", "id": mid, "method": method}
    if params is not None:
        msg["params"] = params
    proc.stdin.write((json.dumps(msg) + "\n").encode())
    proc.stdin.flush()
    end = time.time() + timeout
    while time.time() < end:
        line = _mcp_readline(proc, end - time.time())
        if not line:
            continue
        try:
            obj = json.loads(line.decode().strip())
        except Exception:
            continue
        if obj.get("id") == mid:
            return obj
    return None


def _mcp_notify(srv, method, params=None):
    msg = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        msg["params"] = params
    srv["proc"].stdin.write((json.dumps(msg) + "\n").encode())
    srv["proc"].stdin.flush()


def _mcp_init():
    cfg = os.path.expanduser("~/.atlas/mcp.json")
    if not os.path.exists(cfg):
        return
    try:
        servers = json.load(open(cfg)).get("servers", {})
    except Exception:
        return
    for nm, sc in servers.items():
        try:
            proc = subprocess.Popen([sc["command"]] + sc.get("args", []),
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL,
                                    env=dict(os.environ, **sc.get("env", {})))
            srv = {"name": nm, "proc": proc, "id": 0, "tools": []}
            init = _mcp_rpc(srv, "initialize", {"protocolVersion": "2024-11-05",
                            "capabilities": {}, "clientInfo": {"name": "atlas", "version": "1.0"}})
            if not init:
                proc.kill()
                continue
            _mcp_notify(srv, "notifications/initialized")
            tl = _mcp_rpc(srv, "tools/list", {})
            for t in (tl or {}).get("result", {}).get("tools", []):
                full = "mcp__%s__%s" % (nm, t["name"])
                srv["tools"].append({"name": t["name"], "schema": {"type": "function",
                    "function": {"name": full, "description": t.get("description", ""),
                                 "parameters": t.get("inputSchema", {"type": "object", "properties": {}})}}})
            MCP.append(srv)
            print("%s  mcp: %s (%d tools)%s" % (C["d"], nm, len(srv["tools"]), C["x"]))
        except Exception as e:
            print("%s  mcp %s failed: %s%s" % (C["d"], nm, e, C["x"]))


def _mcp_call(full, args):
    parts = full.split("__", 2)
    if len(parts) < 3:
        return "bad mcp tool name"
    srvname, tool = parts[1], parts[2]
    for srv in MCP:
        if srv["name"] == srvname:
            resp = _mcp_rpc(srv, "tools/call", {"name": tool, "arguments": args})
            if not resp:
                return "mcp: no response"
            res = resp.get("result", {})
            texts = [c.get("text", "") for c in res.get("content", []) if c.get("type") == "text"]
            return "\n".join(texts) or json.dumps(res)[:4000]
    return "mcp server not found"


def _confirm(what):
    if AUTO:
        return True
    try:
        ans = input("%s  allow %s? [y/N] %s" % (C["y"], what, C["x"])).strip().lower()
    except EOFError:
        return False
    return ans in ("y", "yes")


def _diff(old, new, path):
    import difflib
    out = []
    for ln in difflib.unified_diff(old.splitlines(), new.splitlines(),
                                   "a/" + path, "b/" + path, lineterm=""):
        col = C["g"] if ln.startswith("+") and not ln.startswith("+++") else \
              C["r"] if ln.startswith("-") and not ln.startswith("---") else C["d"]
        out.append("%s%s%s" % (col, ln, C["x"]))
    print("\n".join(out[:60]))


def run_tool(name, args):
    try:
        if name == "read_file":
            with open(args["path"], "r", errors="replace") as f:
                lines = f.readlines()
            s, e = args.get("start"), args.get("end")
            if s or e:
                lines = lines[(s or 1) - 1:(e or len(lines))]
            return "".join("%5d  %s" % (i + (s or 1), l) for i, l in enumerate(lines))[:20000]
        if name == "list_dir":
            p = args.get("path", ".")
            if args.get("recursive"):
                out = []
                for root, dirs, files in os.walk(p):
                    dirs[:] = [d for d in dirs if d not in (".git", "node_modules", "venv", "__pycache__", ".venv")]
                    depth = root[len(p):].count(os.sep)
                    if depth > 4:
                        continue
                    for f in sorted(files):
                        out.append(os.path.join(root, f))
                return "\n".join(out[:400]) or "(empty)"
            return "\n".join(sorted(os.listdir(p)))
        if name == "glob":
            import glob as _g
            return "\n".join(sorted(_g.glob(args["pattern"], recursive=True))[:400]) or "(no matches)"
        if name == "grep":
            import re as _re2
            rx = _re2.compile(args["pattern"])
            base = args.get("path", ".")
            pat = args.get("glob", "**/*")
            import glob as _g
            hits = []
            files = _g.glob(os.path.join(base, pat), recursive=True) if os.path.isdir(base) else [base]
            for fp in files:
                if not os.path.isfile(fp):
                    continue
                try:
                    with open(fp, "r", errors="ignore") as f:
                        for i, line in enumerate(f, 1):
                            if rx.search(line):
                                hits.append("%s:%d: %s" % (fp, i, line.strip()[:200]))
                                if len(hits) >= 200:
                                    break
                except Exception:
                    continue
                if len(hits) >= 200:
                    break
            return "\n".join(hits) or "(no matches)"
        if name == "write_file":
            path = args["path"]
            if not _confirm("write %s (%d bytes)" % (path, len(args.get("content", "")))):
                return "DENIED by user"
            _run_hook("pre_write", path)
            _snapshot(path)
            d = os.path.dirname(path)
            if d:
                os.makedirs(d, exist_ok=True)
            with open(path, "w") as f:
                f.write(args.get("content", ""))
            _run_hook("post_write", path)
            return "wrote %s" % path
        if name == "edit_file":
            path, old, new = args["path"], args.get("old", ""), args.get("new", "")
            with open(path, "r", errors="replace") as f:
                cur = f.read()
            cnt = cur.count(old)
            if cnt == 0:
                return "ERROR: 'old' text not found in %s" % path
            if cnt > 1:
                return "ERROR: 'old' text appears %d times — make it unique" % cnt
            updated = cur.replace(old, new, 1)
            _diff(cur, updated, path)
            if not _confirm("apply edit to %s" % path):
                return "DENIED by user"
            _run_hook("pre_edit", path)
            _snapshot(path)
            with open(path, "w") as f:
                f.write(updated)
            _run_hook("post_edit", path)
            return "edited %s" % path
        if name == "delete_file":
            path = args["path"]
            if not _confirm("DELETE %s" % path):
                return "DENIED by user"
            _run_hook("pre_delete", path)
            _snapshot(path)
            os.remove(path)
            return "deleted %s" % path
        if name == "web_fetch":
            return _web_fetch(args["url"])
        if name == "spawn_agent":
            global DEPTH
            if DEPTH >= 2:
                return "ERROR: max sub-agent depth reached"
            print("%s  ↳ sub-agent: %s%s" % (C["c"], args.get("task", "")[:80], C["x"]))
            DEPTH += 1
            try:
                sub = [{"role": "system", "content": SYSTEM.format(cwd=os.getcwd()) +
                        " You are a SUB-AGENT: complete ONLY the given task, then report the result concisely."},
                       {"role": "user", "content": args["task"]}]
                out = agent_turn(sub, quiet=True)
            finally:
                DEPTH -= 1
            return out or "(sub-agent finished with no text)"
        if name == "run_bash":
            cmd = args["command"]
            if not _confirm("run: %s" % cmd):
                return "DENIED by user"
            _run_hook("pre_bash", cmd)
            p = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=300)
            _run_hook("post_bash", cmd)
            return (p.stdout + p.stderr)[:20000] or "(no output, exit %d)" % p.returncode
        # MCP-provided tools: route to the owning server
        if name.startswith("mcp__"):
            return _mcp_call(name, args)
    except Exception as e:
        return "ERROR: %s" % e
    return "unknown tool"


def _parse_text_calls(content):
    """Fallback: some models emit tool calls as JSON text in `content`
    instead of structured tool_calls. Extract them."""
    import re
    calls = []
    if not content:
        return calls
    for mt in re.finditer(r"\{(?:[^{}]|\{[^{}]*\})*\}", content):
        try:
            obj = json.loads(mt.group(0))
        except Exception:
            continue
        if isinstance(obj, dict) and obj.get("name") and (("arguments" in obj) or ("parameters" in obj)):
            calls.append({"function": {"name": obj["name"],
                                       "arguments": obj.get("arguments") or obj.get("parameters") or {}}})
    return calls


def agent_turn(messages, quiet=False):
    """Run one user-turn to completion (model may call several tools).
    Returns the final assistant text."""
    final = ""
    for _ in range(25):
        try:
            resp = _post("/api/chat", {"model": MODEL, "messages": messages,
                                       "tools": TOOLS + _mcp_tool_schemas(), "stream": False})
        except urllib.error.URLError:
            if not quiet:
                print("%s✗ can't reach Ollama at %s — is it running? (ollama serve)%s" % (C["r"], HOST, C["x"]))
            return final
        msg = resp.get("message", {})
        messages.append(msg)
        calls = msg.get("tool_calls") or _parse_text_calls(msg.get("content"))
        if msg.get("content"):
            final = msg["content"].strip()
            if not calls and not quiet:
                print("%s%s%s" % (C["o"], final, C["x"]))
        if not calls:
            return final
        for tc in calls:
            fn = tc.get("function", {})
            name = fn.get("name", "")
            args = fn.get("arguments", {})
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except Exception:
                    args = {}
            disp = args.get("path") or args.get("command") or args.get("url") or args.get("pattern") or ""
            if not quiet:
                print("%s  ⚙ %s %s%s" % (C["d"], name, disp, C["x"]))
            result = run_tool(name, args)
            messages.append({"role": "tool", "content": str(result)})
    return final


ART = [
    " █████  ████████ ██       █████  ███████ ",
    "██   ██    ██    ██      ██   ██ ██       ",
    "███████    ██    ██      ███████ ███████ ",
    "██   ██    ██    ██      ██   ██      ██  ",
    "██   ██    ██    ███████ ██   ██ ███████ ",
]


SHADES = [214, 208, 209, 203, 202]   # warm orange → crimson gradient
TIPS = [
    'try: atlas "add a test for the parser"',
    "use /undo to revert the last file change",
    "-y auto-approves writes & commands",
    'ask me to "grep for TODO and fix them"',
    "I can spawn sub-agents for big tasks",
    "drop ~/.atlas/mcp.json to add MCP tools",
    "I read & edit files and run commands locally — nothing leaves your machine",
    "/model qwen2.5:14b switches the brain",
]


def _g(shade, s):
    return "\033[1m\033[38;5;%dm%s\033[0m" % (shade, s)


def print_banner():
    d, x = C["d"], C["x"]
    W = 60

    def fr(s, shade):
        return _g(shade, "│ " + s.ljust(W) + " │")

    print(_g(214, "╭" + "─" * (W + 2) + "╮"))
    print(fr("", 214))
    print(fr("    ✦ PROJECT ATLAS", 214))
    print(fr("", 214))
    for i, a in enumerate(ART):
        print(fr("    " + a, SHADES[i % len(SHADES)]))
    print(fr("", 202))
    print(fr("       ✿  the self-improving agent", 209))
    print(fr("       powered by Tango  ·  local & private  ·  v1.0", 209))
    print(fr("", 202))
    print(_g(202, "╰" + "─" * (W + 2) + "╯"))
    print()
    print("  %smodel%s   \033[31m%s%s" % (d, x, MODEL, x))
    print("  %scwd%s     %s" % (d, x, os.getcwd()))
    print("  %stip%s     %s%s%s" % (d, x, d, random.choice(TIPS), x))
    print()


def boxed_input():
    """Claude-style bordered input bar (falls back to a plain prompt off-TTY)."""
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        return input("atlas> ")
    W = 60
    sys.stdout.write(_g(208, "╭" + "─" * (W + 2) + "╮") + "\n")
    sys.stdout.write(_g(208, "│" + " " * (W + 2) + "│") + "\n")
    sys.stdout.write(_g(208, "╰" + "─" * (W + 2) + "╯"))
    sys.stdout.write("\033[1A\r")          # up to the middle line, column 0
    sys.stdout.flush()
    prompt = _g(208, "│") + " " + C["b"] + C["o"] + "› " + C["x"]
    try:
        line = input(prompt)
    finally:
        sys.stdout.write("\n")             # drop below the box
        sys.stdout.flush()
    return line


def main():
    global AUTO, MODEL
    args = sys.argv[1:]
    if args and args[0] in ("-y", "--auto"):
        AUTO = True
        args = args[1:]
    messages = [{"role": "system", "content": SYSTEM.format(cwd=os.getcwd())}]
    _load_hooks()
    print_banner()
    _mcp_init()

    if args:                       # one-shot
        messages.append({"role": "user", "content": " ".join(args)})
        agent_turn(messages)
        return

    print("%stype a task, or /help. -y auto-approves writes & commands.%s" % (C["d"], C["x"]))
    try:
        import readline  # noqa: F401  (enables history/editing)
    except Exception:
        pass
    while True:
        try:
            line = boxed_input().strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not line:
            continue
        if line in ("exit", "quit", ":q"):
            break
        if line.startswith("/"):
            cmd = line[1:].split(maxsplit=1)
            c0 = cmd[0]
            arg = cmd[1].strip() if len(cmd) > 1 else ""
            if c0 == "help":
                print("%s/help /model [name] /cwd [dir] /auto /undo /mcp /clear /tools /exit%s" % (C["d"], C["x"]))
            elif c0 == "undo":
                print("%s%s%s" % (C["d"], _undo(), C["x"]))
            elif c0 == "mcp":
                if MCP:
                    for srv in MCP:
                        print("%s%s: %s%s" % (C["d"], srv["name"], ", ".join(t["name"] for t in srv["tools"]), C["x"]))
                else:
                    print("%sno MCP servers (configure ~/.atlas/mcp.json)%s" % (C["d"], C["x"]))
            elif c0 == "model":
                if arg:
                    MODEL = arg
                print("%smodel: %s%s" % (C["d"], MODEL, C["x"]))
            elif c0 == "cwd":
                if arg:
                    os.chdir(os.path.expanduser(arg))
                print("%s%s%s" % (C["d"], os.getcwd(), C["x"]))
            elif c0 == "auto":
                AUTO = not AUTO
                print("%sauto-approve: %s%s" % (C["d"], AUTO, C["x"]))
            elif c0 == "clear":
                messages[:] = [messages[0]]
                print("%scontext cleared%s" % (C["d"], C["x"]))
            elif c0 == "tools":
                print("%s%s%s" % (C["d"], ", ".join(t["function"]["name"] for t in TOOLS), C["x"]))
            elif c0 in ("exit", "quit", "q"):
                break
            else:
                print("%sunknown command. /help%s" % (C["d"], C["x"]))
            continue
        messages.append({"role": "user", "content": line})
        agent_turn(messages)


if __name__ == "__main__":
    main()
