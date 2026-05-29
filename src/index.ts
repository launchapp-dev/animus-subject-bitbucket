import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectCreateRequest, type SubjectListParams, type SubjectPatch, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-bitbucket";
const VERSION = "0.1.0";
const SUBJECT_KIND = "bitbucket.issue";

interface Config {
  baseUrl: string;
  token?: string;
  username?: string;
  appPassword?: string;
  workspace: string;
  repoSlug: string;
  query?: string;
  statusMap: Record<SubjectStatus, string>;
}

interface BitbucketRef {
  type?: string;
  name?: string;
  uuid?: string;
  display_name?: string;
}

interface BitbucketIssue {
  id: number;
  type?: string;
  title?: string;
  content?: { raw?: string; markup?: string; html?: string };
  state?: string;
  kind?: string;
  priority?: string;
  assignee?: BitbucketRef | null;
  reporter?: BitbucketRef | null;
  created_on?: string;
  updated_on?: string;
  edited_on?: string;
  milestone?: BitbucketRef | null;
  version?: BitbucketRef | null;
  component?: BitbucketRef | null;
  votes?: number;
  links?: { html?: { href?: string }; self?: { href?: string }; comments?: { href?: string } };
  repository?: { full_name?: string; name?: string };
}

interface ListResponse {
  values?: BitbucketIssue[];
  next?: string;
  page?: number;
  pagelen?: number;
  size?: number;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function readConfig(): Config {
  const workspace = optionalEnv("BITBUCKET_WORKSPACE");
  const repoSlug = optionalEnv("BITBUCKET_REPO_SLUG") ?? optionalEnv("BITBUCKET_REPOSITORY");
  const token = optionalEnv("BITBUCKET_ACCESS_TOKEN") ?? optionalEnv("BITBUCKET_TOKEN");
  const username = optionalEnv("BITBUCKET_USERNAME");
  const appPassword = optionalEnv("BITBUCKET_APP_PASSWORD");
  if (!workspace) throw new Error("BITBUCKET_WORKSPACE is required");
  if (!repoSlug) throw new Error("BITBUCKET_REPO_SLUG or BITBUCKET_REPOSITORY is required");
  if (!token && !(username && appPassword)) throw new Error("BITBUCKET_ACCESS_TOKEN or BITBUCKET_USERNAME plus BITBUCKET_APP_PASSWORD is required");
  return {
    baseUrl: (optionalEnv("BITBUCKET_BASE_URL") ?? "https://api.bitbucket.org/2.0").replace(/\/+$/, ""),
    token,
    username,
    appPassword,
    workspace,
    repoSlug,
    query: optionalEnv("BITBUCKET_QUERY"),
    statusMap: {
      ready: optionalEnv("BITBUCKET_READY_STATE") ?? "open",
      "in-progress": optionalEnv("BITBUCKET_IN_PROGRESS_STATE") ?? "open",
      blocked: optionalEnv("BITBUCKET_BLOCKED_STATE") ?? "on hold",
      done: optionalEnv("BITBUCKET_DONE_STATE") ?? "resolved",
      cancelled: optionalEnv("BITBUCKET_CANCELLED_STATE") ?? "invalid",
    },
  };
}

function issueId(id: number | string): string {
  return `${SUBJECT_KIND}:${id}`;
}

function parseIssueId(id: string): string {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  if (/^\d+$/.test(raw)) return raw;
  throw new Error(`expected id '${SUBJECT_KIND}:<issue-id>', got '${id}'`);
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function assigneeFromIssue(issue: BitbucketIssue): string | undefined {
  return issue.assignee?.uuid ?? issue.assignee?.display_name ?? undefined;
}

function labelsFromIssue(issue: BitbucketIssue): string[] {
  const labels = new Set<string>();
  for (const value of [issue.kind, issue.priority, issue.component?.name, issue.milestone?.name, issue.version?.name]) if (value) labels.add(value);
  return [...labels];
}

function statusFromIssue(config: Config, issue: BitbucketIssue): SubjectStatus {
  const state = issue.state?.toLowerCase();
  if (state === config.statusMap.cancelled.toLowerCase() || state === "duplicate" || state === "wontfix" || state === "invalid") return "cancelled";
  if (state === config.statusMap.done.toLowerCase() || state === "resolved" || state === "closed") return "done";
  if (state === config.statusMap.blocked.toLowerCase() || state === "on hold") return "blocked";
  return assigneeFromIssue(issue) ? "in-progress" : "ready";
}

function nativeStateFor(config: Config, status: SubjectStatus | undefined): string | undefined {
  return status ? config.statusMap[status] : undefined;
}

function priorityFromIssue(issue: BitbucketIssue): number | undefined {
  const priority = (issue.priority ?? "").toLowerCase();
  if (priority === "blocker" || priority === "critical") return 1;
  if (priority === "major") return 2;
  if (priority === "minor") return 4;
  if (priority === "trivial") return 5;
  return undefined;
}

function nativePriorityFor(priority: number | undefined): string | undefined {
  if (priority === undefined) return undefined;
  if (priority <= 1) return "critical";
  if (priority <= 3) return "major";
  if (priority === 4) return "minor";
  return "trivial";
}

function subjectFromIssue(config: Config, issue: BitbucketIssue): Subject {
  const created = toIso(issue.created_on) ?? toIso(issue.updated_on) ?? new Date().toISOString();
  const updated = toIso(issue.updated_on) ?? toIso(issue.edited_on) ?? created;
  return {
    id: issueId(issue.id),
    kind: SUBJECT_KIND,
    title: issue.title ?? String(issue.id),
    description: issue.content?.raw,
    status: statusFromIssue(config, issue),
    created_at: created,
    updated_at: updated,
    labels: labelsFromIssue(issue),
    assignee: assigneeFromIssue(issue),
    url: issue.links?.html?.href,
    native_status: issue.state,
    priority: priorityFromIssue(issue),
    custom: {
      bitbucket_id: issue.id,
      workspace: config.workspace,
      repo_slug: config.repoSlug,
      state: issue.state,
      kind: issue.kind,
      priority: issue.priority,
      assignee: issue.assignee,
      reporter: issue.reporter,
      milestone: issue.milestone,
      version: issue.version,
      component: issue.component,
      votes: issue.votes,
      repository: issue.repository,
    },
  };
}

function matchesFilters(config: Config, issue: BitbucketIssue, params: SubjectListParams): boolean {
  const subject = subjectFromIssue(config, issue);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function repoPath(config: Config, suffix = ""): string {
  return `/repositories/${encodeURIComponent(config.workspace)}/${encodeURIComponent(config.repoSlug)}${suffix}`;
}

function listParams(config: Config, params: SubjectListParams): Record<string, string | undefined> {
  return {
    pagelen: String(Math.max(1, Math.min(params.limit ?? 100, 100))),
    q: config.query,
    sort: "-updated_on",
  };
}

function refByName(name: unknown): { name: string } | undefined {
  return typeof name === "string" && name.length > 0 ? { name } : undefined;
}

function assigneePayload(value: string | null | undefined): { uuid: string } | null | undefined {
  if (value === undefined) return undefined;
  return value === null ? null : { uuid: value };
}

function createPayload(config: Config, params: SubjectCreateRequest): Record<string, unknown> {
  const custom = params.custom ?? {};
  const body: Record<string, unknown> = {
    title: params.title,
    content: params.description ? { raw: params.description, markup: "markdown" } : undefined,
    state: nativeStateFor(config, params.status) ?? config.statusMap.ready,
    kind: typeof custom.kind === "string" ? custom.kind : "task",
    priority: typeof custom.priority === "string" ? custom.priority : nativePriorityFor(params.priority),
    assignee: assigneePayload(params.assignee),
    component: refByName(custom.component),
    milestone: refByName(custom.milestone),
    version: refByName(custom.version),
  };
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
}

function updatePayload(config: Config, patch: SubjectPatch): Record<string, unknown> {
  const custom = patch.custom ?? {};
  const body: Record<string, unknown> = {};
  const state = nativeStateFor(config, patch.status);
  if (state) body.state = state;
  if (patch.assignee !== undefined) body.assignee = assigneePayload(patch.assignee);
  if (typeof custom.title === "string") body.title = custom.title;
  if (typeof custom.description === "string") body.content = { raw: custom.description, markup: "markdown" };
  if (typeof custom.kind === "string") body.kind = custom.kind;
  if (typeof custom.priority === "string") body.priority = custom.priority;
  if (typeof custom.priority === "number") body.priority = nativePriorityFor(custom.priority);
  if (typeof custom.component === "string" || custom.component === null) body.component = custom.component === null ? null : refByName(custom.component);
  if (typeof custom.milestone === "string" || custom.milestone === null) body.milestone = custom.milestone === null ? null : refByName(custom.milestone);
  if (typeof custom.version === "string" || custom.version === null) body.version = custom.version === null ? null : refByName(custom.version);
  return body;
}

class BitbucketClient {
  constructor(private readonly config: Config) {}

  async request<T>(path: string, init: RequestInit = {}, params: Record<string, string | undefined> = {}): Promise<T> {
    const url = path.startsWith("http://") || path.startsWith("https://") ? new URL(path) : new URL(`${this.config.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
    const headers = new Headers(init.headers);
    if (this.config.token) headers.set("Authorization", `Bearer ${this.config.token}`);
    else if (this.config.username && this.config.appPassword) headers.set("Authorization", `Basic ${Buffer.from(`${this.config.username}:${this.config.appPassword}`).toString("base64")}`);
    headers.set("Accept", "application/json");
    if (init.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await fetch(url, { ...init, headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`Bitbucket API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  async list(params: SubjectListParams): Promise<ListResponse> {
    if (params.cursor?.startsWith("http")) return this.request<ListResponse>(params.cursor);
    return this.request<ListResponse>(repoPath(this.config, "/issues"), {}, listParams(this.config, params));
  }

  async get(id: string): Promise<BitbucketIssue> {
    return this.request<BitbucketIssue>(repoPath(this.config, `/issues/${encodeURIComponent(id)}`));
  }

  async create(params: SubjectCreateRequest): Promise<BitbucketIssue> {
    return this.request<BitbucketIssue>(repoPath(this.config, "/issues"), {
      method: "POST",
      body: JSON.stringify(createPayload(this.config, params)),
    });
  }

  async update(id: string, patch: SubjectPatch): Promise<BitbucketIssue> {
    const body = updatePayload(this.config, patch);
    if (Object.keys(body).length > 0) {
      await this.request<BitbucketIssue>(repoPath(this.config, `/issues/${encodeURIComponent(id)}`), {
        method: "PUT",
        body: JSON.stringify(body),
      });
    }
    if (patch.comment) await this.comment(id, patch.comment);
    return this.get(id);
  }

  async comment(id: string, body: string): Promise<void> {
    await this.request(repoPath(this.config, `/issues/${encodeURIComponent(id)}/comments`), {
      method: "POST",
      body: JSON.stringify({ content: { raw: body, markup: "markdown" } }),
    });
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: BitbucketClient; config: Config } | null = null;
  const runtime = (): { client: BitbucketClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new BitbucketClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const result = await client.list(params);
      const issues = (result.values ?? []).filter((issue) => matchesFilters(config, issue, params));
      return {
        subjects: issues.map((issue) => subjectFromIssue(config, issue)),
        next_cursor: result.next ?? null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromIssue(config, await client.get(parseIssueId(params.id)));
    },
    async create(params) {
      const { client, config } = runtime();
      return subjectFromIssue(config, await client.create(params));
    },
    async update(params) {
      const { client, config } = runtime();
      return subjectFromIssue(config, await client.update(parseIssueId(params.id), params.patch));
    },
    async status(params) {
      const { client, config } = runtime();
      return subjectFromIssue(config, await client.update(parseIssueId(params.id), { status: params.status }));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: true,
        supports_pagination: true,
        native_status_values: ["submitted", "new", "open", "on hold", "resolved", "duplicate", "invalid", "wontfix", "closed"],
        status_dispatch_hints: [
          { native_status: "open", status: "ready" },
          { native_status: "on hold", status: "blocked" },
          { native_status: "resolved", status: "done" },
          { native_status: "invalid", status: "cancelled" },
        ],
        custom_fields: ["bitbucket_id", "workspace", "repo_slug", "state", "kind", "priority", "assignee", "reporter", "milestone", "version", "component", "votes", "repository"],
      };
    },
    async health() {
      try {
        const { client, config } = runtime();
        await client.request(repoPath(config));
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { BitbucketClient, assigneeFromIssue, createPayload, labelsFromIssue, listParams, matchesFilters, nativePriorityFor, nativeStateFor, parseIssueId, priorityFromIssue, repoPath, statusFromIssue, subjectFromIssue, toIso, updatePayload };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Bitbucket Cloud issues subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "BITBUCKET_WORKSPACE", description: "Bitbucket workspace id or slug.", required: true },
    { name: "BITBUCKET_REPO_SLUG", description: "Bitbucket repository slug. BITBUCKET_REPOSITORY is accepted as an alias.", required: true },
    { name: "BITBUCKET_ACCESS_TOKEN", description: "Bitbucket OAuth/app access token. BITBUCKET_TOKEN is accepted as an alias. Basic auth with BITBUCKET_USERNAME plus BITBUCKET_APP_PASSWORD is also supported.", required: false, sensitive: true },
    { name: "BITBUCKET_USERNAME", description: "Bitbucket username for Basic auth when no access token is provided.", required: false },
    { name: "BITBUCKET_APP_PASSWORD", description: "Bitbucket app password for Basic auth when no access token is provided.", required: false, sensitive: true },
    { name: "BITBUCKET_BASE_URL", description: "Bitbucket API base URL. Defaults to https://api.bitbucket.org/2.0.", required: false },
    { name: "BITBUCKET_QUERY", description: "Optional Bitbucket issue q filter applied to list calls.", required: false },
    { name: "BITBUCKET_READY_STATE", description: "Native issue state for Animus ready. Defaults to open.", required: false },
    { name: "BITBUCKET_IN_PROGRESS_STATE", description: "Native issue state for Animus in-progress. Defaults to open.", required: false },
    { name: "BITBUCKET_BLOCKED_STATE", description: "Native issue state for Animus blocked. Defaults to on hold.", required: false },
    { name: "BITBUCKET_DONE_STATE", description: "Native issue state for Animus done. Defaults to resolved.", required: false },
    { name: "BITBUCKET_CANCELLED_STATE", description: "Native issue state for Animus cancelled. Defaults to invalid.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
