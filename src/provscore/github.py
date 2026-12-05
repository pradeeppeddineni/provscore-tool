"""Fetches one public PR and normalises it into the record the feature code expects.

Two ways to fetch, same output:
  * token given (for example GITHUB_TOKEN inside a GitHub Action): one GraphQL query plus the PR's .patch file.
  * no token (the public demo): the REST API without authentication (GitHub allows about 60 requests per hour per IP;
    one PR costs up to 5 requests, usually 4 or 5) plus the public .patch file, which does not count against that limit.
Contributor logins are used only in memory, to tell the author's own comments from other people's. They are never
returned, stored or printed."""
import re
import time

API = "https://api.github.com"
UA = "provscore (+https://github.com/pradeeppeddineni/provscore-tool)"
OWN_MARKER = "<!-- provscore-comment -->"
TL_TYPES = {"commented": "IssueComment", "reviewed": "PullRequestReview", "head_ref_force_pushed": "HeadRefForcePushedEvent",
            "ready_for_review": "ReadyForReviewEvent", "convert_to_draft": "ConvertToDraftEvent"}


class GitHubError(Exception):
    pass


class NotFound(GitHubError):
    pass


class RateLimited(GitHubError):
    def __init__(self, reset_epoch, authenticated):
        self.reset_epoch = reset_epoch
        self.authenticated = authenticated
        wait = max(0, int(reset_epoch - time.time())) if reset_epoch else None
        mins = f"about {max(1, wait // 60)} minute(s)" if wait is not None else "a while"
        who = "this token" if authenticated else "unauthenticated requests from this address (about 60 per hour)"
        super().__init__(f"GitHub's API rate limit for {who} is used up. It resets in {mins}.")


def parse_pr_url(url):
    """Accepts https://github.com/OWNER/REPO/pull/123 (any suffix) or OWNER/REPO#123."""
    s = (url or "").strip()
    m = re.match(r"^(?:https?://)?(?:www\.)?github\.com/([\w.-]+)/([\w.-]+)/pulls?/(\d+)", s, re.I) or re.match(r"^([\w.-]+)/([\w.-]+)#(\d+)$", s)
    if not m:
        raise ValueError("Please give a GitHub pull request link like https://github.com/owner/repo/pull/123")
    return m.group(1), m.group(2), int(m.group(3))


class Client:
    def __init__(self, token=None, timeout=30, session=None):
        self.token = token or None
        self.timeout = timeout
        import requests
        self.s = session or requests.Session()
        self.s.headers.update({"User-Agent": UA, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"})
        if self.token:
            self.s.headers["Authorization"] = f"Bearer {self.token}"
        self.calls = 0
        self.remaining = None

    # ---- HTTP ----
    def _check(self, r):
        self.calls += 1
        rem = r.headers.get("x-ratelimit-remaining")
        if rem is not None:
            self.remaining = int(rem)
        if r.status_code in (403, 429) and (r.headers.get("x-ratelimit-remaining") == "0" or "rate limit" in r.text.lower()):
            reset = r.headers.get("x-ratelimit-reset")
            if r.headers.get("retry-after"):
                reset = time.time() + int(r.headers["retry-after"])
            raise RateLimited(float(reset) if reset else None, bool(self.token))
        if r.status_code == 404:
            raise NotFound("Pull request not found. It may be private, deleted, or the link may be wrong.")
        if r.status_code >= 400:
            raise GitHubError(f"GitHub returned HTTP {r.status_code}.")
        return r

    def _send(self, method, url, **kw):
        """One retry on a network error (not on HTTP errors); then a plain-English GitHubError."""
        import requests
        for attempt in (0, 1):
            try:
                return self.s.request(method, url, timeout=self.timeout, **kw)
            except requests.RequestException as e:
                if attempt:
                    raise GitHubError(f"Could not reach GitHub ({type(e).__name__}). Please try again.") from None
                time.sleep(1.0)

    def get(self, path, **params):
        return self._check(self._send("GET", API + path, params=params)).json()

    def graphql(self, query, variables):
        r = self._check(self._send("POST", API + "/graphql", json={"query": query, "variables": variables}))
        d = r.json()
        if d.get("errors") and not d.get("data"):
            msg = d["errors"][0].get("message", "")
            if "rate limit" in msg.lower():
                raise RateLimited(None, True)
            if d["errors"][0].get("type") == "NOT_FOUND":
                raise NotFound("Pull request not found.")
            raise GitHubError("GraphQL error: " + msg[:200])
        return d["data"]

    def patch(self, owner, repo, n, max_bytes=8_000_000):
        """The PR's .patch file. Public repos: patch-diff.githubusercontent.com (no API quota). With a token: the API
        (also works for private repos inside an Action)."""
        import requests
        try:
            if self.token:
                r = self.s.get(f"{API}/repos/{owner}/{repo}/pulls/{n}", headers={"Accept": "application/vnd.github.patch"},
                               timeout=60, stream=True)
                self.calls += 1
            else:
                r = requests.get(f"https://patch-diff.githubusercontent.com/raw/{owner}/{repo}/pull/{n}.patch",
                                 headers={"User-Agent": UA}, timeout=60, stream=True)
            if r.status_code != 200:
                return None
            buf = b""
            for chunk in r.iter_content(65536):
                buf += chunk
                if len(buf) > max_bytes:
                    return None   # very large PRs (over 8 MB) are skipped
            return buf.decode("utf-8", "replace")
        except requests.RequestException:
            return None

    # ---- fetch ----
    def fetch(self, owner, repo, n, with_patch=True):
        pr = self._fetch_graphql(owner, repo, n) if self.token else self._fetch_rest(owner, repo, n)
        pr["repo"] = f"{owner}/{repo}"
        pr["number"] = n
        pr["fetch_mode"] = "graphql" if self.token else "rest"
        if with_patch:
            from .features import parse_patch
            txt = self.patch(owner, repo, n)
            pr["patch_commits"] = parse_patch(txt) if txt is not None else None
        return pr

    Q = """query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){
 title body createdAt authorAssociation headRefName isCrossRepository state merged url
 author{__typename login ... on User{createdAt databaseId} ... on Bot{databaseId}}
 headRepository{createdAt} userContentEdits(first:1){totalCount}
 commits(first:100){totalCount nodes{commit{authoredDate committedDate message}}}
 reviewThreads(first:30){totalCount nodes{comments(first:10){nodes{createdAt author{__typename login}}}}}
 timelineItems(first:100,itemTypes:[PULL_REQUEST_REVIEW,ISSUE_COMMENT,HEAD_REF_FORCE_PUSHED_EVENT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT]){nodes{__typename
  ... on IssueComment{createdAt body author{__typename login}} ... on PullRequestReview{submittedAt author{__typename login}}
  ... on HeadRefForcePushedEvent{createdAt} ... on ReadyForReviewEvent{createdAt} ... on ConvertToDraftEvent{createdAt}}}}}}"""

    def _fetch_graphql(self, owner, repo, n):
        d = self.graphql(self.Q, {"o": owner, "r": repo, "n": n})
        x = (d.get("repository") or {}).get("pullRequest")
        if not x:
            raise NotFound("Pull request not found.")
        a = x.get("author") or {}
        al = (a.get("login") or "").lower()
        ev = []
        for node in x["timelineItems"]["nodes"]:
            if OWN_MARKER in (node.get("body") or ""):
                continue   # never count provscore's own comment
            ca = node.get("author") or {}
            ev.append((node["__typename"], node.get("createdAt") or node.get("submittedAt"),
                       int((ca.get("login") or "").lower() == al) if ca else -1, int(ca.get("__typename") == "Bot") if ca else 0))
        for t in (x.get("reviewThreads") or {}).get("nodes", []):
            for c in t["comments"]["nodes"]:
                ca = c.get("author") or {}
                ev.append(("RC", c["createdAt"], int((ca.get("login") or "").lower() == al), int(ca.get("__typename") == "Bot")))
        hr = x.get("headRepository") or {}
        return dict(title=x.get("title"), body=x.get("body") or "", created_at=x["createdAt"], assoc=x.get("authorAssociation"),
                    author_type=a.get("__typename"), author_id=a.get("databaseId"), account_created=a.get("createdAt"),
                    _author_login=al, head_ref=x.get("headRefName"), cross=bool(x.get("isCrossRepository")),
                    head_repo_created=hr.get("createdAt"), n_body_edits=(x.get("userContentEdits") or {}).get("totalCount"),
                    n_commits=x["commits"]["totalCount"],
                    commit_dates=[(c["commit"]["authoredDate"], c["commit"]["committedDate"]) for c in x["commits"]["nodes"]],
                    commit_messages=[c["commit"].get("message") or "" for c in x["commits"]["nodes"]],
                    events=ev, state=x.get("state"), url=x.get("url"))

    def _fetch_rest(self, owner, repo, n):
        base = f"/repos/{owner}/{repo}"
        p = self.get(f"{base}/pulls/{n}")
        commits = self.get(f"{base}/pulls/{n}/commits", per_page=100)
        tl = self.get(f"{base}/issues/{n}/timeline", per_page=100)
        comments = self.get(f"{base}/pulls/{n}/comments", per_page=100) if needs_review_comments(tl) else []
        u = p.get("user") or {}
        acc = self.get(f"/users/{u['login']}").get("created_at") if (u.get("type") == "User" and u.get("login")) else None
        return normalize_rest(p, commits, tl, comments, acc)


def needs_review_comments(tl):
    return any(e.get("event") == "reviewed" for e in tl)


def normalize_rest(p, commits, tl, comments, account_created):
    """REST responses -> the same record the GraphQL path builds (pure function; also used by the browser demo)."""
    u = p.get("user") or {}
    al = (u.get("login") or "").lower()
    head = p.get("head") or {}
    hrepo = head.get("repo")
    cross = (hrepo is None) or (hrepo.get("full_name", "").lower() != ((p.get("base") or {}).get("repo") or {}).get("full_name", "").lower())
    ev = []
    for e in tl:
        t = TL_TYPES.get(e.get("event"))
        if not t:
            continue
        if t == "IssueComment" and OWN_MARKER in (e.get("body") or ""):
            continue   # never count provscore's own comment
        if t in ("IssueComment", "PullRequestReview"):
            who = e.get("user") or e.get("actor")
            when = e.get("submitted_at") if t == "PullRequestReview" else e.get("created_at")
            ev.append((t, when, int((who.get("login") or "").lower() == al) if who else -1, int(who.get("type") == "Bot") if who else 0))
        else:
            ev.append((t, e.get("created_at"), -1, 0))
    ev = ev[:100]
    for c in comments:
        cu = c.get("user") or {}
        ev.append(("RC", c.get("created_at"), int((cu.get("login") or "").lower() == al), int(cu.get("type") == "Bot")))
    return dict(title=p.get("title"), body=p.get("body") or "", created_at=p["created_at"], assoc=p.get("author_association"),
                author_type=u.get("type"), author_id=u.get("id"), account_created=account_created, _author_login=al,
                head_ref=head.get("ref"), cross=cross, head_repo_created=(hrepo or {}).get("created_at"),
                n_body_edits=None,   # needs GraphQL (userContentEdits); not used by the shipped model
                n_commits=p.get("commits"),
                commit_dates=[(((c.get("commit") or {}).get("author") or {}).get("date"),
                               ((c.get("commit") or {}).get("committer") or {}).get("date")) for c in commits],
                commit_messages=[(c.get("commit") or {}).get("message") or "" for c in commits],
                events=ev, state=("MERGED" if p.get("merged_at") else (p.get("state") or "").upper()), url=p.get("html_url"))
