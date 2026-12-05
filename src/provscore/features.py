"""Signal computation for one PR. Inputs are the normalised PR record built by provscore.github.
Column prefixes: tx_ (description text), as_ (author association), pt_ (commits in the .patch file),
gq_ (account age, commit timing, timeline), gr_ (branch and edit signals), ap_ (author activity; not computed here)."""
import datetime as dt
import email.utils
import math
import re
import statistics as st

import numpy as np

from .rules import fp, rules

_T, _P, _G, _B, _RV = fp("text"), fp("patch"), fp("gql"), fp("branch"), fp("review")
AIWORDS = "|".join(map(re.escape, _T["ai_words"]))
EMOJI = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF\u2B50\u2705\u274C]")
AGENT = re.compile(r"^(" + "|".join(map(re.escape, _B["agent_prefixes"])) + r")[-/_]", re.I)
ASSOC = ["FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "CONTRIBUTOR", "MEMBER", "OWNER", "COLLABORATOR", "NONE"]


def ts(s):
    if not s:
        return None
    try:
        return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def _sents(t):
    return [x for x in re.split(r"(?<=[.!?])\s+|\n+", t) if len(x.split()) >= 3]


def text_features(title, body):
    t = (title or "") + "\n" + (body or "")
    b = body or ""
    L = max(len(t), 1)
    words = re.findall(r"[A-Za-z']+", t)
    W = max(len(words), 1)
    lines = [x for x in b.splitlines() if x.strip()]
    NL = max(len(lines), 1)
    prose = re.sub(r"```.*?```", "", b, flags=re.S)
    prose = re.sub(r"`[^`]*`", "", prose)
    sl = [len(s.split()) for s in _sents(prose)]
    return dict(
        len_chars=math.log1p(len(b)), n_lines=math.log1p(len(lines)), empty_body=float(len(b.strip()) == 0),
        title_len=len((title or "").split()), title_conv=float(bool(re.match(r"^\w+(\([^)]*\))?!?:", title or ""))),
        title_cap=float(bool(re.match(r"^[A-Z]", title or ""))), title_period=float((title or "").rstrip().endswith(".")),
        aiword_rate=1000 * len(re.findall(r"\b(?:" + AIWORDS + r")\b", t, re.I)) / W,
        emdash_rate=1000 * t.count("\u2014") / W, endash_rate=1000 * t.count("\u2013") / W, arrow_rate=1000 * t.count("\u2192") / W,
        curly_quote=1000 * len(re.findall("[\u201c\u201d\u2018\u2019]", t)) / W,
        emoji_rate=1000 * len(EMOJI.findall(t)) / W, emoji_heading=float(bool(re.search(r"(?m)^#+\s*" + EMOJI.pattern, b))),
        h2_summary=float(bool(re.search(r"(?im)^#+\s*summary\s*$", b))),
        h2_testplan=float(bool(re.search(r"(?im)^#+\s*(test plan|testing|test)\s*$", b))),
        h_rootcause=float(bool(re.search(r"(?im)^#+\s*(root cause|problem|changes?|why|what|motivation|context)\s*$", b))),
        n_headings=len(re.findall(r"(?m)^#{1,6}\s", b)),
        bullet_frac=sum(bool(re.match(r"\s*([-*+]|\d+\.)\s", x)) for x in lines) / NL,
        bold_lead=sum(bool(re.match(r"\s*([-*+]\s*)?\*\*[^*]+\*\*\s*[:\u2014-]", x)) for x in lines) / NL,
        bold_rate=1000 * len(re.findall(r"\*\*[^*]+\*\*", b)) / W, code_inline=1000 * len(re.findall(r"`[^`\n]+`", b)) / W,
        code_blocks=len(re.findall(r"```", b)) / 2, checkbox=len(re.findall(r"\[[ xX]\]", b)), links=len(re.findall(r"https?://", b)),
        issue_refs=len(re.findall(r"#\d+", b)),
        file_paths=len(re.findall(r"`?[\w./-]+\.(py|ts|tsx|js|go|rs|java|php|cpp|c|h|md|json|yml|yaml)`?", b)),
        sent_mean=st.mean(sl) if sl else 0, sent_sd=st.pstdev(sl) if len(sl) > 1 else 0,
        burst=(st.pstdev(sl) / st.mean(sl)) if len(sl) > 1 and st.mean(sl) > 0 else 0,
        first_person=1000 * len(re.findall(r"\b(I|I'm|I've|my|me)\b", t)) / W,
        we_rate=1000 * len(re.findall(r"\b(we|our|us)\b", t, re.I)) / W,
        lowercase_start=sum(bool(re.match(r"[a-z]", s)) for s in _sents(prose)) / max(len(_sents(prose)), 1),
        typo_proxy=1000 * len(re.findall(r"\b(i|dont|doesnt|cant|wont|isnt|thx|pls|plz)\b", t)) / W,
        colon_lines=sum(x.rstrip().endswith(":") for x in lines) / NL,
        not_x_but_y=len(re.findall(r"\b(not|isn't|doesn't)\b[^.]{0,40}\bbut\b", t, re.I)),
        exclaim=t.count("!") / W * 1000, question=t.count("?") / W * 1000, nonascii=sum(ord(c) > 127 for c in t) / L * 1000,
    )


def parse_patch(txt):
    """Content-free per-commit stats from a PR .patch file (no names or e-mails are kept)."""
    commits = []
    cur = None
    for line in txt.split("\n"):
        if line.startswith("From ") and re.match(r"From [0-9a-f]{40} ", line):
            cur = dict(date=None, tz=None, subj_len=0, subj="", body_lines=0, files=0, add=0, dele=0, inbody=False)
            commits.append(cur)
            continue
        if cur is None:
            continue
        if line.startswith("Date: ") and cur["date"] is None:
            try:
                d = email.utils.parsedate_to_datetime(line[6:].strip())
                off = d.utcoffset()
                if off is not None:   # a date without a usable zone (for example '-0000') is skipped, never half-set
                    cur["date"] = d.timestamp()
                    cur["tz"] = off.total_seconds() / 3600
            except Exception:
                pass
            continue
        if line.startswith("Subject: ") and not cur["subj"]:
            s = re.sub(r"^\[PATCH[^\]]*\]\s*", "", line[9:])
            cur["subj"] = s[:120]
            cur["subj_len"] = len(s)
            cur["inbody"] = True
            continue
        if cur["inbody"]:
            if line.startswith("---") and not line.startswith("--- a/"):
                cur["inbody"] = False
                continue
            if line.strip() and not line.startswith(" "):
                cur["body_lines"] += 1
            continue
        if line.startswith("diff --git"):
            cur["files"] += 1
            continue
        if line.startswith("+") and not line.startswith("+++"):
            cur["add"] += 1
        elif line.startswith("-") and not line.startswith("---"):
            cur["dele"] += 1
    for c in commits:
        c.pop("inbody", None)
        c.pop("subj", None)
    return commits


def patch_features(commits, created):
    f = {}
    if commits is None:
        return f
    cs = [c for c in commits if c.get("date")]
    f["pt_n"] = len(commits)
    f["pt_add"] = sum(c["add"] for c in commits)
    f["pt_files"] = sum(c["files"] for c in commits)
    if not cs:
        return f
    d = sorted(c["date"] for c in cs)
    g = np.diff(d) if len(d) > 1 else np.array([])
    f["pt_tz0"] = float(np.mean([c["tz"] == 0 for c in cs]))
    f["pt_tz"] = float(np.median([c["tz"] for c in cs]))
    loc = [((c["date"] / 3600 + c["tz"]) % 24) for c in cs]
    f["pt_local_hour"] = float(np.median(loc))
    f["pt_night"] = float(np.mean([h < _P["night_local_hour_lt"] for h in loc]))
    f["pt_span_min"] = (d[-1] - d[0]) / 60
    if len(g):
        f["pt_gap_med_s"] = float(np.median(g))
        f["pt_gap_min_s"] = float(g.min())
        f["pt_gap_lt60"] = float(np.mean(g < _P["gap_fast_s"]))
        f["pt_gap_lt300"] = float(np.mean(g < _P["gap_medium_s"]))
    f["pt_hour_spread"] = float(len({int(h) for h in loc}))
    if created:
        f["pt_first_to_open_min"] = (created - d[0]) / 60
        f["pt_last_to_open_min"] = (created - d[-1]) / 60
        f["pt_after_open"] = float(np.mean([x > created + _P["after_open_grace_s"] for x in d]))
    f["pt_lines_per_min"] = f["pt_add"] / max(1.0, f["pt_span_min"] + 1)
    f["pt_files_per_commit"] = f["pt_files"] / max(1, f["pt_n"])
    f["pt_add_per_commit"] = f["pt_add"] / max(1, f["pt_n"])
    f["pt_subj_len"] = float(np.mean([c["subj_len"] for c in commits]))
    f["pt_body_lines"] = float(np.mean([c["body_lines"] for c in commits]))
    return f


def activity_features(pr):
    """Process signals (gq_*): account age, commit timing, timeline events, reply speed."""
    f = {}
    cr = ts(pr["created_at"])
    if pr.get("account_created"):
        f["gq_account_age_days"] = (cr - ts(pr["account_created"])) / 86400
    cm = [(ts(a), ts(b)) for a, b in pr.get("commit_dates") or [] if a and b]
    if cm:
        gap = np.array([b - a for a, b in cm])
        f["gq_auth_commit_gap_med_s"] = float(np.median(gap))
        f["gq_frac_rewritten"] = float(np.mean(gap > _G["rewritten_gap_s"]))
        au = sorted(a for a, _ in cm)
        f["gq_first_commit_to_open_min"] = (cr - au[0]) / 60
        f["gq_commit_span_min"] = (au[-1] - au[0]) / 60
        f["gq_commits_after_open"] = int(sum(a > cr + _G["after_open_grace_s"] for a in au))
        f["gq_n_commits"] = pr.get("n_commits")
    ev = sorted([e for e in pr.get("events") or [] if e[1]], key=lambda e: e[1])
    f["gq_force_push"] = sum(e[0] == "HeadRefForcePushedEvent" for e in ev)
    f["gq_ready_for_review"] = int(any(e[0] == "ReadyForReviewEvent" for e in ev))
    f["gq_draft_flips"] = sum(e[0] in ("ReadyForReviewEvent", "ConvertToDraftEvent") for e in ev)
    f["gq_bot_reviewed"] = int(any(e[3] == 1 and e[2] == 0 for e in ev))
    f["gq_n_author_msgs"] = sum(e[2] == 1 for e in ev)
    f["gq_n_other_msgs"] = sum(e[2] == 0 and e[3] == 0 and e[0] in ("IssueComment", "PullRequestReview", "RC") for e in ev)
    lat = []
    for i, e in enumerate(ev):
        if e[2] == 0 and e[3] == 0 and e[0] in ("IssueComment", "PullRequestReview", "RC"):
            nx = [ts(x[1]) for x in ev[i + 1:] if x[2] == 1]
            if nx:
                lat.append(nx[0] - ts(e[1]))
    if lat:
        f["gq_reply_med_s"] = float(np.median(lat))
        f["gq_reply_lt120"] = float(np.mean(np.array(lat) < _RV["fast_reply_s"]))
    return f


def branch_shape(b):
    if not b:
        return {}
    m = AGENT.match(b)
    return dict(br_agent=(m.group(1).lower() if m else None), br_slash=int("/" in b), br_len=len(b),
                br_digits=int(bool(re.search(r"\d{3,}", b))),
                br_default=int(b in ("main", "master", "patch-1", "patch-2", "develop")),
                br_hexy=int(bool(re.search(r"[0-9a-f]{6,}$", b))))


def branch_features(pr):
    r = branch_shape(pr.get("head_ref"))
    f = {"gr_body_edits": pr.get("n_body_edits"), "gr_cross": int(bool(pr.get("cross"))), "gr_br_slash": r.get("br_slash"),
         "gr_br_len": r.get("br_len"), "gr_br_digits": r.get("br_digits"), "gr_br_default": r.get("br_default"),
         "gr_br_hexy": r.get("br_hexy")}
    c, h = pr.get("created_at"), pr.get("head_repo_created")
    f["gr_fresh_fork"] = (((ts(c) - ts(h)) / 86400 < _B["fresh_fork_days"]) * 1.0) if (pr.get("cross") and h and c) else None
    return f, r.get("br_agent")


def all_features(pr, title_clean, body_clean):
    """Returns (features dict keyed by model column name, agent branch prefix or None)."""
    f = {"tx_" + k: v for k, v in text_features(title_clean, body_clean).items()}
    for a in ASSOC:
        f["as_" + a] = int((pr.get("assoc") or "") == a)
    f.update(patch_features(pr.get("patch_commits"), ts(pr["created_at"])))
    f.update(activity_features(pr))
    g, agent = branch_features(pr)
    f.update(g)
    if pr.get("author_id") is not None:
        f["ap_actor_id"] = pr["author_id"]
    return {k: v for k, v in f.items() if v is not None}, agent


def unavailable_columns(pr):
    """Columns the model knows but this fetch could not measure (scored as 0 points, and listed)."""
    out = {c for c in rules()["live_unavailable"]}
    if pr.get("n_body_edits") is None:
        out.add("gr_body_edits")
    if pr.get("patch_commits") is None:
        out |= {c for c in rules()["patch_columns"]}
    return out
