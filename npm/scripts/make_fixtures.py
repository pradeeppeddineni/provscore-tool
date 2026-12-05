"""Writes the cross-language golden fixtures for the npm port from the Python package (the reference).
Run from the repo root:  python npm/scripts/make_fixtures.py
Everything here is synthetic except tests/golden_rows.json (fixed numeric feature rows, no identities)."""
import email.utils, json, math, os, random, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "src"))
import yaml
from provscore import textclean, features, github
from provscore.features import text_features, parse_patch, patch_features, activity_features, branch_shape, all_features, ts
from provscore.scorer import Scorer
from provscore.rules import DATA, rules
from provscore.aggregate import rogan_gladen
from provscore.display import format_value

OUT = os.path.join(HERE, "..", "test", "fixtures")
os.makedirs(OUT, exist_ok=True)


def clean(o):
    if isinstance(o, float) and (math.isnan(o) or math.isinf(o)):
        return None
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if hasattr(o, "item"):
        return clean(o.item())
    return o


def dump(name, obj):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(clean(obj), f, ensure_ascii=False, indent=0, sort_keys=False)
    print("wrote", name)


# ---------------- data files (YAML -> what Python sees) ----------------
dump("data_python.json", {n: yaml.safe_load(open(os.path.join(DATA, n + ".yaml"), encoding="utf-8")) for n in ("rules", "live", "heldout_eval")})

# ---------------- text cases ----------------
T = []
def add(title, body, commits=()):
    T.append((title, body, list(commits)))

add("feat(core)!: add retry", "## Summary\nThis PR adds a robust retry loop.\n\n## Test plan\n- [x] unit tests\n- [ ] docs\n")
add("Fix crash", "## Summary\r\nFixes #123 by checking `None` first.\r\n\r\n## Testing\r\nRan `pytest -k foo` locally.\r\n")
add("fix: lone CR", "## Summary\rline after lone CR\r## Why\rbecause")
add("Unicode", "Ce correctif améliore la sécurité — vraiment. Ça marche très bien aujourd'hui.\nКириллица тоже работает хорошо здесь.\n中文的句子在这里。没有空格。")
add("Emoji heading", "## 🚀 Summary\n- ✅ done\n- ❌ not done\n🤖 Generated with [Claude Code](https://claude.ai/code)\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n")
add("Bold leads", "- **Root cause:** the cache was stale.\n- **Fix** — invalidate it.\n- **Impact**- none\n\n### Changes\n1. Updated `src/cache.py`\n2. Updated docs/README.md\n")
add("AI template", "### AI Disclosure\n- [x] I used AI tools\nAI tool: Copilot\n\n### Description\nWe ensure that the pipeline is seamless and comprehensive. Additionally, it's crucial.\n")
add("no decl", "AI assistance: none\n\nPlain change by hand. i dont think this needs tests, pls review thx!\n")
add("tool field yes", "**AI tools used**: Claude Code and Cursor\n\nRefactor of the parser. It is not slow but fast.\n")
add("conflict", "- [x] I have not used any AI\n\nClaude helped draft the docs.\n")
add("descr only", "- [x] used to write this pull request description\n\nSmall fix.\n")
add("yes box", "- [x] **AI-assisted** (please describe)\nSome text.")
add("light", "- [X] **Light** — AI provided autocomplete\n")
add("none dash", "- [x] **None**: no material AI used\n")
add("coderabbit", "Real description here, short.\n\n## Summary by CodeRabbit\n\n* New Features\n  * Added a thing.\n")
add("details copilot", "Intro text.\n<details>\n<summary>Original prompt</summary>\nDo the thing with copilot\n</details>\nAfter details. <!-- hidden comment\nspanning --> visible again.\n")
add("Use Copilot to fix", "Body mentions nothing.\n")
add("trailers", "Real text here.\nSigned-off-by: A B <a@b.c>\nAssisted-by: Gemini\nco-authored-by: someone\n")
add("nbsp", "Word\u00a0word\u00a0word with nbsp. Another\u2003sentence here now.\u2028Line sep one two three.\u2029Para sep one two three.\x1cfile sep a b c\x85next line a b c")
add("digits", "See #\u0661\u0662 and #12 and issue #7. Arabic \u0661\u0662\u0663 digits and \uff11\uff12\uff13 fullwidth.")
add("case fold", "Long \u017fentence with \u212aelvin and ENSURE plus \u0130stanbul. We are here. OUR code. Us too.")
add("I me my", "I think my change helps me. I'm sure I've done it. i think so. Im not sure. I-beam.")
add("not but", "This is not a bug in the parser, but a feature. It isn't slow but fast. Doesn't matter, but ok.")
add("code blocks", "Text before.\n```python\nprint('hi') # not counted. Really not.\n```\nAfter `inline code` and `more`. Final sentence is here.\n```\nunterminated")
add("empty", "")
add("whitespace only", "   \n\t\n  ")
add("headings", "# H1\n## Summary\n### What\n#### Context \n##### Motivation\n###### Changes\n####### seven\n#no space\n")
add("paths", "Touched `src/a.py`, lib/b.ts, c.tsx, d.go, e.rs, F.java, g.php, h.cpp, i.c, j.h, k.md, l.json, m.yml, n.yaml and o.txt.")
add("arrows quotes", "A \u2192 B \u2192 C. \u201cQuoted\u201d and \u2018single\u2019. En\u2013dash and em\u2014dash! Really? Yes!")
add("trailing newline $", "## Summary\n")
add("checkbox variants", "- [ ] a\n* [x] b\n+ [X] c\n[x] d\n1. [ ] e\n- [  ] f\n")
add("aihead bold", "**AI usage**\nThis paragraph is skipped.\n**Details**\nThis is kept. It has words here.\n")
add("field colon", "Model: gpt-4\nHarness used: none\nTool(s): vim\nClient : X\nNormal line: kept\n")
add("traces commits", "Normal body text with several words.", ["Fix thing\n\nCo-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>", "Generated with Claude Code", "plain message"])
add("quoted trace", "> Generated with Claude Code\nnot quoted text here\n<!-- Generated with [Claude Code] -->\n", ["cursoragent@cursor.com did this"])
add("title tools", "Add Claude and ChatGPT support via openai gpt-4o", "Body.")
add("supplementary", "\U0001F600 grin \U0001F9E0 brain \U0001FAE0 melting. \U00010348 gothic letter word. \U0001D400 math bold A here.")
add("tabs & mixed", "\tIndented line with tab.\n  - nested bullet\n\t* tab bullet\n10. numbered\n")
add("long sentences", " ".join(["Sentence number %d has exactly six words." % i for i in range(30)]))
add("rfc850", "This one is plain prose. It has a few sentences! Does it? Yes it does.")
add("decl field variants", "AI usage: N/A\nAI tools: e.g. Copilot\nWas AI used? Yes\nGenerative AI: no, not at all\n")
add("decl field tools", "AI Disclosure: I used Kiro and Zed for drafts\n")
add("decl noval", "AI assistance: None.\n")
add("decl long", "AI assistance: " + "x" * 210 + "\n")
add("disc yes", "This PR was written primarily with Claude.\nAnother line written by hand.\nI used an LLM to help.\n")
add("ǅ titlecase", "ǅemal ǈ words. Ǆ upper. Kept text here now.")
add("combining", "Cafe\u0301 is cafe\u0301 here. Na\u0308ive words test the boundary well.")
add("mixed endings", "line1\r\nline2\nline3\rline4\x0bline5\x0cline6\x1dline7\x1eline8")

# random fuzz texts built from a grammar of tricky pieces (deterministic)
pieces = ["## Summary", "- [x] ", "**Bold**:", "AI tool: Claude", "\u2014", "\u2013", "\u2192", "\U0001F680", "`code`", "```", "\r\n", "\n", "\r",
          "\u00a0", "\u2028", "I ", "we ", "robust ", "ensure ", "Copilot", "co-authored-by: claude", "#12 ", "https://x.y ", "src/a.py ",
          "\u00e9t\u00e9 ", "\u4e2d\u6587", "not ", " but ", ".", "!", "?", ":", "<!-- c -->", "<details>", "</details>", "Generated with Claude Code",
          "\u017f", "\u212a", "\u0661\u0662", "   ", "\t", "> quote", "### What", "1. ", "* ", "word ", "Word. ", "dont ", "thx "]
rng = random.Random(2026)
for i in range(150):
    n = rng.randint(1, 60)
    body = "".join(rng.choice(pieces) for _ in range(n))
    title = "".join(rng.choice(pieces[15:]) for _ in range(rng.randint(0, 6)))
    add(title, body, ["".join(rng.choice(pieces) for _ in range(rng.randint(0, 8)))])

text_cases = []
for title, body, commits in T:
    sd = textclean.strip_decl(body)
    ct = textclean.clean_text(title, sd)
    text_cases.append(dict(title=title, body=body, commits=commits, strip_decl=sd, clean=list(ct),
                           features=text_features(*ct), raw_features=text_features(title, body),
                           declaration=textclean.declaration(body), traces=textclean.traces(body, commits)))
dump("text_cases.json", text_cases)

# ---------------- regex-level cases (every rules regex against tricky strings) ----------------
R = rules()
pats = []
def walk(x, p=""):
    if isinstance(x, str):
        pats.append((p, x))
    elif isinstance(x, dict):
        for k, v in x.items():
            walk(v, p + "." + str(k))
    elif isinstance(x, list):
        for i, v in enumerate(x):
            walk(v, p + f"[{i}]")
for k in ("clean", "trace_body_regex"):
    walk(R[k], k)
for k in ("field", "noval", "tools", "use"):
    walk(R["declaration"][k], "declaration." + k)
for k, p in R["declaration"]["yes_box"] + R["declaration"]["no_box"]:
    pats.append(("box." + k, p))
import re
strings = [t[1] for t in T[:60]] + [t[0] for t in T[:60]] + [l for t in T[:60] for l in (t[1] or "").splitlines()][:400]
regex_cases = []
for name, p in pats:
    for flags, fname in ((0, ""), (re.I, "i"), (re.I | re.M, "im"), (re.S, "s")):
        hits = []
        for s in strings:
            m = re.search(p, s, flags)
            hits.append(None if m is None else [len(s[:m.start()].encode("utf-16-le")) // 2, len(s[:m.end()].encode("utf-16-le")) // 2])
        regex_cases.append(dict(name=name, pattern=p, flags=fname, hits=hits))
dump("regex_cases.json", dict(strings=strings, cases=regex_cases))

# ---------------- patch / dates ----------------
dates = ["Tue, 3 Mar 2026 10:00:00 +0100", "Wed, 31 Dec 2025 23:59:59 -0800", "Mon, 1 Jan 2026 00:00:00 +0000", "1 Jan 2026 00:00:00 +0530",
         "Fri, 13 Feb 2026 13:13:13 -0000", "Sun, 29 Feb 2026 10:00:00 +0000", "Sat, 28 Feb 2026 10:00 +0200", "Thu, 5 Mar 26 10:00:00 GMT",
         "Thu, 5 Mar 2026 10:00:00 EST", "garbage", "Thu, 5 Mar 2026 25:00:00 +0000", "Thu,5 Mar 2026 10:00:00 +0100",
         "5 March 2026 10:00:00 +1400", "Mar 5 2026 10:00:00 +0100", "Thu, 5 Mar 2026 10.20.30 +0100", "Thu, 5 Mar 2026 10:00:00 +9999",
         "Thu, 05-Mar-2026 10:00:00 +0100", "Thu, 5 Mar 2026 10:00:00+0100", "Thu, 5 Mar 1969 10:00:00 +0100", "Thu, 5 Mar 2026 10:00:00 UT"]
def py_date(s):
    try:
        d = email.utils.parsedate_to_datetime(s)
        off = d.utcoffset()
        if off is None:
            return None
        return [d.timestamp(), off.total_seconds() / 3600]
    except Exception:
        return None
date_cases = [dict(s=s, out=py_date(s)) for s in dates]
iso = ["2026-03-01T10:00:00Z", "2026-03-01T10:00:00+05:30", "2026-03-01T10:00:00.123Z", "2026-03-01 10:00:00-08:00", "2026-02-29T10:00:00Z", "", None]
def py_ts(s):
    return ts(s)
dump("dates.json", dict(email=date_cases, iso=[dict(s=s, out=py_ts(s)) for s in iso if s is None or "+" in s or "-08" in s or s.endswith("Z") or s == ""]))

def mkpatch(rng, n):
    out = []
    for i in range(n):
        h = "%040x" % rng.getrandbits(160)
        d = rng.choice(dates[:9] + dates[11:15] + dates[16:])
        out.append(f"From {h} Mon Sep 17 00:00:00 2001\nFrom: Someone <x@y.z>\nDate: {d}\nSubject: [PATCH {i+1}/{n}] " +
                   rng.choice(["Fix the thing", "feat: add \u00e9l\u00e9ment \U0001F680", "x" * rng.randint(1, 200), ""]) +
                   "\n\n" + "\n".join(rng.choice(["Body line", " indented", "", "Co-authored-by: Claude"]) for _ in range(rng.randint(0, 4))) +
                   "\n---\n file | 2 +-\n\ndiff --git a/f b/f\n--- a/f\n+++ b/f\n" +
                   "\n".join(rng.choice(["+added", "-removed", " ctx", "+++not", "---not"]) for _ in range(rng.randint(0, 30))) + "\n")
    return "".join(out) + "-- \n2.40.0\n"
rng = random.Random(7)
patch_cases = []
for i in range(40):
    txt = mkpatch(rng, rng.randint(0, 6))
    pc = parse_patch(txt)
    cr = rng.choice([None, ts("2026-03-05T12:00:00Z"), ts("2025-12-31T00:00:00Z")])
    patch_cases.append(dict(text=txt, commits=pc, created=cr, features=patch_features(pc, cr)))
patch_cases.append(dict(text="", commits=parse_patch(""), created=None, features=patch_features(None, None)))
dump("patch_cases.json", patch_cases)

# ---------------- REST normalisation + full scoring on synthetic PRs ----------------
def iso_at(t):
    import datetime as dt
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
rng = random.Random(11)
users = [dict(login="Alice", id=101, type="User"), dict(login="bob", id=102, type="User"), dict(login="ci-bot[bot]", id=103, type="Bot"),
         dict(login="carol", id=104, type="User")]
rest_cases, pr_cases = [], []
for i in range(40):
    author = rng.choice(users[:3] + [users[0]])
    base_t = 1767225600 + rng.randint(0, 300) * 86400
    nc = rng.randint(0, 8)
    commits = []
    for j in range(nc):
        a = base_t - rng.randint(0, 7 * 86400)
        commits.append(dict(commit=dict(author=dict(date=iso_at(a)), committer=dict(date=iso_at(a + rng.choice([0, 30, 7200, 86400]))),
                                        message=rng.choice(["fix", "Co-authored-by: Claude <noreply@anthropic.com>", "update docs", ""]))))
    tl = []
    for j in range(rng.randint(0, 12)):
        ev = rng.choice(["commented", "reviewed", "head_ref_force_pushed", "ready_for_review", "convert_to_draft", "labeled", "committed"])
        who = rng.choice(users + [None])
        t = iso_at(base_t + rng.randint(0, 5 * 86400))
        e = dict(event=ev)
        if ev == "reviewed":
            e.update(user=who, submitted_at=t)
        elif ev == "commented":
            e.update(user=who, created_at=t, body=rng.choice(["lgtm", "<!-- provscore-comment --> score", "thanks"]))
        else:
            e.update(actor=who, created_at=t)
        tl.append(e)
    comments = [dict(user=rng.choice(users), created_at=iso_at(base_t + rng.randint(0, 5 * 86400))) for _ in range(rng.randint(0, 4))] \
        if github.needs_review_comments(tl) else []
    T0 = T[rng.randrange(len(T))]
    cross = rng.random() < 0.5
    p = dict(title=T0[0], body=T0[1] if rng.random() < 0.9 else None, created_at=iso_at(base_t), author_association=rng.choice(features.ASSOC + [None]),
             user=author, commits=nc, merged_at=rng.choice([None, iso_at(base_t + 99999)]), state=rng.choice(["open", "closed"]),
             html_url=f"https://github.com/o/r/pull/{i}",
             head=dict(ref=rng.choice(["main", "codex/fix-123", "feature/abc123def", "patch-1", "Claude_x", "copilot/sub-pr-12", "fix\u00e9-999", None]),
                       repo=(None if rng.random() < 0.1 else dict(full_name=("Fork/R" if cross else "o/r"), created_at=iso_at(base_t - rng.randint(0, 40) * 86400)))),
             base=dict(repo=dict(full_name="O/R")))
    acc = iso_at(base_t - rng.randint(1, 4000) * 86400) if author["type"] == "User" else None
    rec = github.normalize_rest(p, commits, tl, comments, acc)
    rest_cases.append(dict(p=p, commits=commits, tl=tl, comments=comments, acc=acc, out=rec))
    rec = dict(rec)
    rec.pop("_author_login", None)
    rec["repo"], rec["number"], rec["fetch_mode"] = "o/r", i, "rest"
    pc = patch_cases[i % len(patch_cases)]["commits"] if rng.random() < 0.8 else None
    rec["patch_commits"] = pc
    if rng.random() < 0.3:
        rec["n_body_edits"] = rng.randint(0, 5)
    t_, b_ = textclean.prepare(rec.get("title"), rec.get("body"))
    f, agent = all_features(rec, t_, b_)
    res = {m: Scorer(m).score_pr(rec) for m in ("live",)}
    pr_cases.append(dict(pr=rec, features=f, agent=agent, activity=activity_features(rec), result=res))
for c in rest_cases:
    c["out"].pop("_author_login", None)
dump("rest_cases.json", rest_cases)
dump("pr_cases.json", pr_cases)

# ---------------- fixed feature rows ----------------
gold = json.load(open(os.path.join(ROOT, "tests", "golden_rows.json"), encoding="utf-8"))
dump("golden_rows.json", gold)

# ---------------- small numeric helpers ----------------
import statistics as st, numpy as np
nums = dict(
    round=[[x, n, round(x, n)] for x, n in [(0.125, 2), (0.375, 2), (2.675, 2), (1.5, 0), (2.5, 0), (-0.5, 0), (-1.25, 1), (91.88, 1), (65.73499999, 1),
                                          (1e-9, 3), (123.456, 1), (0.05, 1), (0.15, 1), (0.25, 1), (0.35, 1), (-2.675, 2)]],
    pstdev=[[xs, st.pstdev(xs)] for xs in ([1, 2], [1, 5, 9], [3, 3, 3], [1, 2, 3, 4, 5, 6, 7], [10, 0, 7, 22, 3], [6, 6, 6, 7], [100, 1, 1, 1, 50])],
    log1p=[[n, math.log1p(n)] for n in (0, 1, 2, 175, 184, 22550, 47751, 65535)],
    interp=[[x, float(np.interp(x, [0, 1, 1, 2], [0.0, 0.3, 0.5, 0.9]))] for x in (-1, 0, 0.5, 1, 1.5, 2, 3)],
    rogan=[[q, t, f, rogan_gladen(q, t, f)] for q, t, f in [(0.1, 0.25, 0.004), (0.001, 0.25, 0.004), (0.9, 0.25, 0.004), (0.1, 0.1, 0.2)]],
)
dump("numbers.json", nums)

# ---------------- plain-text values with units (src/provscore/display.py) ----------------
units = sorted({v["unit"] for v in rules()["signal_names"].values()})
vals = [0, 0.5, 1, 1.5, 2, 7, 12.75, 59.5, 89.5, 90, 1180, 5399, 5400, 70172, 172799, 172800, 1e6 + 0.5, -5, -0.4, 0.345, 0.7142857,
        8.7, math.log1p(1), math.log1p(6003), math.log1p(47751), 14.5, 23.99, -4.0, 5.5, 29.9, 30.4, 59.99, 729, 730, 812, 4380, None, float("nan")]
dump("display_cases.json", [[u, v, format_value(u, v)] for u in units for v in vals])
