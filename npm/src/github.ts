/**
 * Fetches one PR and normalises it into the record the feature code expects (port of provscore/github.py).
 *  - token given: one GraphQL query plus the PR's .patch via the API
 *  - no token: the REST API without authentication (about 60 requests per hour per IP; one PR costs up to 5, usually 4 or 5)
 *    plus the public .patch file, which does not count against that limit.
 * Logins are compared in memory only and are never returned, stored or printed.
 */
import { Event, PRRecord, parsePatch } from "./features.js";
import { match } from "./pyre.js";
import { strip } from "./py.js";

export const API = "https://api.github.com";
export const UA = "provscore (+https://github.com/pradeeppeddineni/provscore-tool)";
export const OWN_MARKER = "<!-- provscore-comment -->";
const TL_TYPES: Record<string, string> = {
  commented: "IssueComment", reviewed: "PullRequestReview", head_ref_force_pushed: "HeadRefForcePushedEvent",
  ready_for_review: "ReadyForReviewEvent", convert_to_draft: "ConvertToDraftEvent",
};

export class GitHubError extends Error {}
export class NotFound extends GitHubError {}
export class RateLimited extends GitHubError {
  constructor(public resetEpoch: number | null, public authenticated: boolean) {
    const wait = resetEpoch ? Math.max(0, Math.trunc(resetEpoch - Date.now() / 1000)) : null;
    const mins = wait !== null ? `about ${Math.max(1, Math.floor(wait / 60))} minute(s)` : "a while";
    const who = authenticated ? "this token" : "unauthenticated requests from this address (about 60 per hour)";
    super(`GitHub's API rate limit for ${who} is used up. It resets in ${mins}.`);
  }
}

/** Accepts https://github.com/OWNER/REPO/pull/123 (any suffix) or OWNER/REPO#123. */
export function parsePrUrl(url: string): [string, string, number] {
  const s = strip(url || "");
  const m = match("^(?:https?://)?(?:www\\.)?github\\.com/([\\w.-]+)/([\\w.-]+)/pulls?/(\\d+)", s, "i") ||
    match("^([\\w.-]+)/([\\w.-]+)#(\\d+)$", s);
  if (!m) throw new Error("Please give a GitHub pull request link like https://github.com/owner/repo/pull/123");
  return [m[1], m[2], parseInt(m[3], 10)];
}

type J = any;

export function needsReviewComments(tl: J[]): boolean {
  return tl.some((e) => e?.event === "reviewed");
}

/** REST responses -> the same record the GraphQL path builds (pure function). */
export function normalizeRest(p: J, commits: J[], tl: J[], comments: J[], accountCreated: string | null): PRRecord {
  const u = p.user || {};
  const al = (u.login || "").toLowerCase();
  const head = p.head || {};
  const hrepo = head.repo;
  const cross = hrepo == null ||
    (hrepo.full_name ?? "").toLowerCase() !== (((p.base || {}).repo || {}).full_name ?? "").toLowerCase();
  let ev: Event[] = [];
  for (const e of tl) {
    const t = TL_TYPES[e.event];
    if (!t) continue;
    if (t === "IssueComment" && (e.body || "").includes(OWN_MARKER)) continue;
    if (t === "IssueComment" || t === "PullRequestReview") {
      const w0 = e.user || e.actor;
      const who = w0 && Object.keys(w0).length ? w0 : null;
      const when = t === "PullRequestReview" ? e.submitted_at : e.created_at;
      ev.push([t, when, who ? ((who.login || "").toLowerCase() === al ? 1 : 0) : -1, who ? (who.type === "Bot" ? 1 : 0) : 0]);
    } else ev.push([t, e.created_at, -1, 0]);
  }
  ev = ev.slice(0, 100);
  for (const c of comments) {
    const cu = c.user || {};
    ev.push(["RC", c.created_at, (cu.login || "").toLowerCase() === al ? 1 : 0, cu.type === "Bot" ? 1 : 0]);
  }
  return {
    title: p.title, body: p.body || "", created_at: p.created_at, assoc: p.author_association,
    author_type: u.type, author_id: u.id, account_created: accountCreated,
    head_ref: head.ref, cross, head_repo_created: (hrepo || {}).created_at,
    n_body_edits: null, // needs GraphQL (userContentEdits); not used by the live model
    n_commits: p.commits,
    commit_dates: commits.map((c) => [((c.commit || {}).author || {}).date, ((c.commit || {}).committer || {}).date]),
    commit_messages: commits.map((c) => (c.commit || {}).message || ""),
    events: ev, state: p.merged_at ? "MERGED" : (p.state || "").toUpperCase(), url: p.html_url,
  };
}

const Q = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){
 title body createdAt authorAssociation headRefName isCrossRepository state merged url
 author{__typename login ... on User{createdAt databaseId} ... on Bot{databaseId}}
 headRepository{createdAt} userContentEdits(first:1){totalCount}
 commits(first:100){totalCount nodes{commit{authoredDate committedDate message}}}
 reviewThreads(first:30){totalCount nodes{comments(first:10){nodes{createdAt author{__typename login}}}}}
 timelineItems(first:100,itemTypes:[PULL_REQUEST_REVIEW,ISSUE_COMMENT,HEAD_REF_FORCE_PUSHED_EVENT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT]){nodes{__typename
  ... on IssueComment{createdAt body author{__typename login}} ... on PullRequestReview{submittedAt author{__typename login}}
  ... on HeadRefForcePushedEvent{createdAt} ... on ReadyForReviewEvent{createdAt} ... on ConvertToDraftEvent{createdAt}}}}}}`;

/** GraphQL response -> record (pure function). */
export function normalizeGraphql(x: J): PRRecord {
  const a = x.author || {};
  const al = (a.login || "").toLowerCase();
  const ev: Event[] = [];
  for (const node of x.timelineItems.nodes) {
    if ((node.body || "").includes(OWN_MARKER)) continue;
    const ca = node.author;
    const hasCa = ca && Object.keys(ca).length > 0;
    ev.push([node.__typename, node.createdAt || node.submittedAt,
      hasCa ? ((ca.login || "").toLowerCase() === al ? 1 : 0) : -1, hasCa ? (ca.__typename === "Bot" ? 1 : 0) : 0]);
  }
  for (const t of (x.reviewThreads || {}).nodes || []) {
    for (const c of t.comments.nodes) {
      const ca = c.author || {};
      ev.push(["RC", c.createdAt, (ca.login || "").toLowerCase() === al ? 1 : 0, ca.__typename === "Bot" ? 1 : 0]);
    }
  }
  const hr = x.headRepository || {};
  return {
    title: x.title, body: x.body || "", created_at: x.createdAt, assoc: x.authorAssociation,
    author_type: a.__typename, author_id: a.databaseId, account_created: a.createdAt,
    head_ref: x.headRefName, cross: !!x.isCrossRepository, head_repo_created: hr.createdAt,
    n_body_edits: (x.userContentEdits || {}).totalCount, n_commits: x.commits.totalCount,
    commit_dates: x.commits.nodes.map((c: J) => [c.commit.authoredDate, c.commit.committedDate]),
    commit_messages: x.commits.nodes.map((c: J) => c.commit.message || ""),
    events: ev, state: x.state, url: x.url,
  };
}

export class Client {
  token: string | null;
  timeoutMs: number;
  calls = 0;
  remaining: number | null = null;
  constructor(token?: string | null, timeoutMs = 30000) {
    this.token = token || null;
    this.timeoutMs = timeoutMs;
  }
  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { "User-Agent": UA, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...extra };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }
  private async check(r: Response): Promise<Response> {
    this.calls += 1;
    const rem = r.headers.get("x-ratelimit-remaining");
    if (rem !== null) this.remaining = parseInt(rem, 10);
    if (r.status === 403 || r.status === 429) {
      const text = await r.clone().text().catch(() => "");
      if (rem === "0" || text.toLowerCase().includes("rate limit")) {
        let reset: number | null = r.headers.get("x-ratelimit-reset") ? parseFloat(r.headers.get("x-ratelimit-reset")!) : null;
        const ra = r.headers.get("retry-after");
        if (ra) reset = Date.now() / 1000 + parseInt(ra, 10);
        throw new RateLimited(reset, !!this.token);
      }
    }
    if (r.status === 404) throw new NotFound("Pull request not found. It may be private, deleted, or the link may be wrong.");
    if (r.status >= 400) throw new GitHubError(`GitHub returned HTTP ${r.status}.`);
    return r;
  }
  /** One retry on a network error (not on HTTP errors); then a plain-English GitHubError. */
  private async send(url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fetch(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
      } catch (e) {
        if (attempt) throw new GitHubError(`Could not reach GitHub (${(e as Error).name}). Please try again.`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
  async get(path: string, params: Record<string, string | number> = {}): Promise<J> {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const r = await this.send(API + path + (qs ? "?" + qs : ""), { headers: this.headers() });
    return (await this.check(r)).json();
  }
  async graphql(query: string, variables: Record<string, unknown>): Promise<J> {
    const r = await this.send(API + "/graphql", {
      method: "POST", headers: this.headers({ "Content-Type": "application/json" }), body: JSON.stringify({ query, variables }),
    });
    const d = await (await this.check(r)).json();
    if (d.errors && d.errors.length && !d.data) {
      const msg: string = d.errors[0].message || "";
      if (msg.toLowerCase().includes("rate limit")) throw new RateLimited(null, true);
      if (d.errors[0].type === "NOT_FOUND") throw new NotFound("Pull request not found.");
      throw new GitHubError("GraphQL error: " + msg.slice(0, 200));
    }
    return d.data;
  }
  /** The PR's .patch file, or null (files over 8 MB are skipped). */
  async patch(owner: string, repo: string, n: number, maxBytes = 8_000_000): Promise<string | null> {
    try {
      let r: Response;
      if (this.token) {
        r = await fetch(`${API}/repos/${owner}/${repo}/pulls/${n}`, {
          headers: this.headers({ Accept: "application/vnd.github.patch" }), signal: AbortSignal.timeout(60000),
        });
        this.calls += 1;
      } else {
        r = await fetch(`https://patch-diff.githubusercontent.com/raw/${owner}/${repo}/pull/${n}.patch`, {
          headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60000),
        });
      }
      if (r.status !== 200 || !r.body) return null;
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        chunks.push(chunk);
        size += chunk.length;
        if (size > maxBytes) return null;
      }
      const buf = new Uint8Array(size);
      let o = 0;
      for (const c of chunks) { buf.set(c, o); o += c.length; }
      return new TextDecoder("utf-8", { fatal: false }).decode(buf);
    } catch {
      return null;
    }
  }
  async fetch(owner: string, repo: string, n: number, withPatch = true): Promise<PRRecord> {
    const pr = this.token ? await this.fetchGraphql(owner, repo, n) : await this.fetchRest(owner, repo, n);
    pr.repo = `${owner}/${repo}`;
    pr.number = n;
    pr.fetch_mode = this.token ? "graphql" : "rest";
    if (withPatch) {
      const txt = await this.patch(owner, repo, n);
      pr.patch_commits = txt !== null ? parsePatch(txt) : null;
    }
    return pr;
  }
  async fetchGraphql(owner: string, repo: string, n: number): Promise<PRRecord> {
    const d = await this.graphql(Q, { o: owner, r: repo, n });
    const x = (d.repository || {}).pullRequest;
    if (!x) throw new NotFound("Pull request not found.");
    return normalizeGraphql(x);
  }
  async fetchRest(owner: string, repo: string, n: number): Promise<PRRecord> {
    const base = `/repos/${owner}/${repo}`;
    const p = await this.get(`${base}/pulls/${n}`);
    const commits = await this.get(`${base}/pulls/${n}/commits`, { per_page: 100 });
    const tl = await this.get(`${base}/issues/${n}/timeline`, { per_page: 100 });
    const comments = needsReviewComments(tl) ? await this.get(`${base}/pulls/${n}/comments`, { per_page: 100 }) : [];
    const u = p.user || {};
    const acc = u.type === "User" && u.login ? (await this.get(`/users/${u.login}`)).created_at : null;
    return normalizeRest(p, commits, tl, comments, acc);
  }
}
