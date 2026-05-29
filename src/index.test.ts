import { describe, expect, it } from "vitest";
import { assigneeFromIssue, createPayload, labelsFromIssue, listParams, matchesFilters, nativePriorityFor, nativeStateFor, parseIssueId, priorityFromIssue, repoPath, statusFromIssue, subjectFromIssue, toIso, updatePayload } from "./index.js";

const config = {
  baseUrl: "https://api.bitbucket.org/2.0",
  token: "token",
  username: undefined,
  appPassword: undefined,
  workspace: "launchapp-dev",
  repoSlug: "animus",
  query: "kind = \"bug\"",
  statusMap: {
    ready: "open",
    "in-progress": "open",
    blocked: "on hold",
    done: "resolved",
    cancelled: "invalid",
  },
};

const issue = {
  id: 42,
  type: "issue",
  title: "Install fails",
  content: { raw: "Strict install fails.", markup: "markdown" },
  state: "open",
  kind: "bug",
  priority: "critical",
  assignee: { uuid: "{abc}", display_name: "Sam" },
  reporter: { uuid: "{reporter}", display_name: "Reporter" },
  created_on: "2026-01-01T00:00:00.000000+00:00",
  updated_on: "2026-01-02T00:00:00.000000+00:00",
  milestone: { name: "v0.1" },
  version: { name: "0.1.0" },
  component: { name: "installer" },
  votes: 3,
  links: { html: { href: "https://bitbucket.org/launchapp-dev/animus/issues/42/install-fails" } },
  repository: { full_name: "launchapp-dev/animus" },
};

describe("Bitbucket issue subject mapping", () => {
  it("parses canonical ids and raw ids", () => {
    expect(parseIssueId("bitbucket.issue:42")).toBe("42");
    expect(parseIssueId("42")).toBe("42");
    expect(() => parseIssueId("bitbucket.issue:bad/id")).toThrow(/expected id/);
  });

  it("maps state, labels, assignee, and priority", () => {
    expect(statusFromIssue(config, issue)).toBe("in-progress");
    expect(statusFromIssue(config, { ...issue, assignee: null })).toBe("ready");
    expect(statusFromIssue(config, { ...issue, state: "on hold" })).toBe("blocked");
    expect(statusFromIssue(config, { ...issue, state: "resolved" })).toBe("done");
    expect(statusFromIssue(config, { ...issue, state: "wontfix" })).toBe("cancelled");
    expect(nativeStateFor(config, "blocked")).toBe("on hold");
    expect(labelsFromIssue(issue)).toEqual(["bug", "critical", "installer", "v0.1", "0.1.0"]);
    expect(assigneeFromIssue(issue)).toBe("{abc}");
    expect(priorityFromIssue(issue)).toBe(1);
    expect(nativePriorityFor(5)).toBe("trivial");
  });

  it("builds paths and list/create/update payloads", () => {
    expect(repoPath(config, "/issues")).toBe("/repositories/launchapp-dev/animus/issues");
    expect(listParams(config, { limit: 250 })).toEqual({ pagelen: "100", q: "kind = \"bug\"", sort: "-updated_on" });
    expect(createPayload(config, { kind: "bitbucket.issue", title: "New issue", description: "Details", status: "blocked", assignee: "{abc}", priority: 3, custom: { kind: "enhancement", component: "cli" } })).toEqual({
      title: "New issue",
      content: { raw: "Details", markup: "markdown" },
      state: "on hold",
      kind: "enhancement",
      priority: "major",
      assignee: { uuid: "{abc}" },
      component: { name: "cli" },
    });
    expect(updatePayload(config, { status: "done", assignee: null, custom: { title: "Resolved", description: "Fixed", priority: 5, milestone: null } })).toEqual({
      state: "resolved",
      assignee: null,
      title: "Resolved",
      content: { raw: "Fixed", markup: "markdown" },
      priority: "trivial",
      milestone: null,
    });
  });

  it("applies filters and date conversion", () => {
    expect(toIso("2026-01-01T00:00:00.000000+00:00")).toBe("2026-01-01T00:00:00.000Z");
    expect(matchesFilters(config, issue, { labels_all: ["bug"], assignee: ["{abc}"] })).toBe(true);
    expect(matchesFilters(config, issue, { labels_all: ["support"] })).toBe(false);
    expect(matchesFilters(config, issue, { status: ["ready"] })).toBe(false);
    expect(matchesFilters(config, issue, { updated_since: "2026-02-01T00:00:00.000Z" })).toBe(false);
  });

  it("emits required Animus subject fields", () => {
    expect(subjectFromIssue(config, issue)).toMatchObject({
      id: "bitbucket.issue:42",
      kind: "bitbucket.issue",
      title: "Install fails",
      description: "Strict install fails.",
      assignee: "{abc}",
      native_status: "open",
      status: "in-progress",
      priority: 1,
      labels: ["bug", "critical", "installer", "v0.1", "0.1.0"],
      url: "https://bitbucket.org/launchapp-dev/animus/issues/42/install-fails",
    });
  });
});
