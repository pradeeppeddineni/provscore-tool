"""Text preparation, the same steps used to train the model:
  1. strip_decl  removes AI-related template sections, every checkbox line and 'AI tool: ...' style fields
  2. clean_text  removes tool traces, disclosure lines, tool names, trailers and appended bot summaries
so text signals measure writing style, never the label itself.
Also: declaration()  reads the author's own AI answer (yes / no / conflict / none) and traces() finds tool footers.
These two are shown as separate 'explicit evidence'; they never change the score."""
import re

from .rules import rules

_R = rules()
_C = _R["clean"]
AIHEAD = re.compile(_C["aihead"])
FIELD = re.compile(_C["field"])
TRACE_ANY = "|".join(_C["trace_patterns"]) + "|" + _C["footer"]
TOOLS = _C["tools"]
DISC_YES = _C["disc_yes"]


def strip_comments(b):
    return re.sub(_C["html_comment"], "", b or "", flags=re.S)


def strip_decl(body):
    out = []
    skip = False
    for line in (body or "").splitlines():
        s = line.strip()
        if re.match(r"^(#{1,6})\s", s) or re.match(r"^\*\*[^*]+\*\*\s*$", s):
            skip = bool(AIHEAD.match(s))
        if skip:
            continue
        if re.match(r"^\s*(?:[-*+]\s*)?\[[ xX]\]", s):
            continue
        if FIELD.match(s):
            continue
        out.append(line)
    return "\n".join(out)


def clean_text(title, body):
    """Removes tool traces, disclosure lines, tool names, trailers and appended bot summaries."""
    b = body or ""
    b = re.split(
        r"(?im)^\s*(?:#+\s*)?(?:summary by coderabbit|<!-- this is an auto-generated comment|## summary by sourcery|"
        r"> \[!important\]\s*\n> looks good to me|<!-- ellipsis)",
        b,
    )[0]
    b = strip_comments(b)
    b = re.sub(r"<details>.*?</details>", "", b, flags=re.S | re.I) if re.search(r"original prompt|copilot", b, re.I) else b
    keep = []
    for line in b.splitlines():
        s = line.strip()
        if re.search(TRACE_ANY, s, re.I) or re.search(DISC_YES, s, re.I) or re.search(TOOLS, s, re.I):
            continue
        if re.match(r"^(co-authored-by|signed-off-by|assisted-by|generated-by):", s, re.I):
            continue
        if s.startswith("\U0001F916"):
            continue
        keep.append(line)
    body = re.sub(r"\n{3,}", "\n\n", "\n".join(keep)).strip()
    t = title or ""
    if re.search(TOOLS, t, re.I):
        t = re.sub(TOOLS, "", t, flags=re.I)
    return t.strip(), body


def prepare(title, body):
    return clean_text(title, strip_decl(body))


# ---------- explicit evidence (shown separately, never scored) ----------
_D = _R["declaration"]
_X = r"^\s*(?:[-*+]\s*)?\[[xX]\]\s*"


def declaration(body):
    """The author's own answer in the PR template: 'yes', 'no', 'conflict' or None (the same rules used to label the training data)."""
    yes = no = 0
    ids = []
    for line in (body or "").splitlines():
        s = line.strip()
        m = re.match(_X, s)
        if m:
            t = re.sub(r"\*\*", "", s[m.end():]).strip().lower()
            for k, p in _D["yes_box"]:
                if re.search(p, t):
                    yes += 1
                    ids.append(k)
                    break
            for k, p in _D["no_box"]:
                if re.search(p, t):
                    no += 1
                    ids.append(k)
                    break
            continue
        f = re.match(_D["field"], s, re.I)
        if f:
            v = re.sub(r"[*_`<>]", "", f.group(4)).strip().lower()
            if not v or v.startswith(("<!--", "[", "(", "e.g", "describe", "if ", "please", "list", "which", "yes/no", "none / ", "none/")) or len(v) > 200:
                continue
            if re.match(_D["noval"], v):
                no += 1
                ids.append("f_none")
            elif re.search(_D["tools"], v):
                yes += 1
                ids.append("f_tool")
    if yes and not no:
        return "yes"
    if no and not yes:
        rest = re.sub(r"<!--.*?-->", "", body or "", flags=re.S)
        rest = "\n".join(x for x in rest.splitlines() if not re.match(r"\s*([-*+]\s*)?\[[ xX]\]", x.strip()))
        if re.search(_D["use"], rest):
            return "conflict"
        if "n_descr" in ids:
            return None
        return "no"
    if yes and no:
        return "conflict"
    return None


def _unquote(b):
    b = re.sub(r"(?s)<!--.*?-->", "", b or "")
    return "\n".join(x for x in b.splitlines() if not x.lstrip().startswith(">"))


def traces(body, commit_messages=()):
    """Tool-inserted traces (for example a 'Generated with Claude Code' footer or an agent Co-authored-by line)."""
    found = []
    m = re.search(_R["trace_body_regex"], _unquote(body))
    if m:
        found.append(m.group(0)[:60])
    for msg in commit_messages:
        for p in _C["trace_patterns"]:
            mm = re.search(p, msg or "", re.I | re.M)
            if mm:
                found.append(mm.group(0)[:60])
                break
    seen = set()
    return [x for x in found if not (x.lower() in seen or seen.add(x.lower()))][:5]
