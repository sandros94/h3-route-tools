export interface Project {
  id: string;
  key: string;
  name: string;
  description: string;
  createdAt: Date;
}

export interface Label {
  id: string;
  projectId: string;
  name: string;
  color: string;
}

export type IssueStatus = "open" | "in_progress" | "closed";

export type IssuePriority = "low" | "medium" | "high" | "urgent";

export interface Issue {
  id: number;
  projectId: string;
  number: number;
  title: string;
  body: string;
  status: IssueStatus;
  priority: IssuePriority;
  labelIds: string[];
  assignee: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Comment {
  id: number;
  issueId: number;
  author: string;
  body: string;
  createdAt: Date;
}

export interface IssueFilter {
  status?: IssueStatus;
  labelId?: string;
}

export interface NewIssue {
  title: string;
  body?: string;
  priority?: IssuePriority;
  labelIds?: string[];
  assignee?: string | null;
}

export type IssuePatch = Partial<
  Pick<Issue, "title" | "body" | "status" | "priority" | "assignee">
>;

export interface NewComment {
  author: string;
  body: string;
}

const projects: Project[] = [
  {
    id: "web",
    key: "WEB",
    name: "Web storefront",
    description: "Customer-facing shop built with Nuxt.",
    createdAt: new Date("2026-03-02T09:00:00Z"),
  },
  {
    id: "api",
    key: "API",
    name: "Public API",
    description: "REST API consumed by partners and the mobile apps.",
    createdAt: new Date("2026-04-15T14:30:00Z"),
  },
];

const labels: Label[] = [
  { id: "bug", projectId: "web", name: "bug", color: "#d73a4a" },
  { id: "a11y", projectId: "web", name: "accessibility", color: "#0e8a16" },
  { id: "perf", projectId: "api", name: "performance", color: "#fbca04" },
  { id: "breaking", projectId: "api", name: "breaking change", color: "#b60205" },
];

const issues: Issue[] = [
  {
    id: 1,
    projectId: "web",
    number: 1,
    title: "Checkout button unreachable by keyboard",
    body: "Tabbing through the cart skips the checkout button entirely.",
    status: "open",
    priority: "high",
    labelIds: ["bug", "a11y"],
    assignee: "giulia",
    createdAt: new Date("2026-10-01T08:12:00Z"),
    updatedAt: new Date("2026-10-03T16:40:00Z"),
  },
  {
    id: 2,
    projectId: "web",
    number: 2,
    title: "Product images load at full resolution on mobile",
    body: "Serve responsive sizes instead of the 4000px originals.",
    status: "in_progress",
    priority: "medium",
    labelIds: [],
    assignee: null,
    createdAt: new Date("2026-10-05T11:00:00Z"),
    updatedAt: new Date("2026-10-05T11:00:00Z"),
  },
  {
    id: 3,
    projectId: "api",
    number: 1,
    title: "Paginate GET /orders",
    body: "Large accounts time out when listing every order at once.",
    status: "open",
    priority: "urgent",
    labelIds: ["perf", "breaking"],
    assignee: "marco",
    createdAt: new Date("2026-09-20T10:30:00Z"),
    updatedAt: new Date("2026-10-02T09:15:00Z"),
  },
];

const comments: Comment[] = [
  {
    id: 1,
    issueId: 1,
    author: "marco",
    body: "Reproduced on Firefox and Safari.",
    createdAt: new Date("2026-10-02T07:50:00Z"),
  },
  {
    id: 2,
    issueId: 3,
    author: "giulia",
    body: "Cursor-based pagination would avoid skipping rows on inserts.",
    createdAt: new Date("2026-09-21T13:05:00Z"),
  },
];

export function listProjects(): Project[] {
  return projects;
}

export function getProject(projectId: string): Project | undefined {
  return projects.find((project) => project.id === projectId);
}

export function listLabels(projectId: string): Label[] {
  return labels.filter((label) => label.projectId === projectId);
}

export function listIssues(projectId: string, filter: IssueFilter = {}): Issue[] {
  return issues.filter(
    (issue) =>
      issue.projectId === projectId &&
      (filter.status === undefined || issue.status === filter.status) &&
      (filter.labelId === undefined || issue.labelIds.includes(filter.labelId)),
  );
}

export function getIssue(projectId: string, number: number): Issue | undefined {
  return issues.find((issue) => issue.projectId === projectId && issue.number === number);
}

export function createIssue(projectId: string, input: NewIssue): Issue {
  const now = new Date();
  const issue: Issue = {
    id: Math.max(0, ...issues.map((i) => i.id)) + 1,
    projectId,
    number: listIssues(projectId).length + 1,
    title: input.title,
    body: input.body ?? "",
    status: "open",
    priority: input.priority ?? "medium",
    labelIds: input.labelIds ?? [],
    assignee: input.assignee ?? null,
    createdAt: now,
    updatedAt: now,
  };
  issues.push(issue);
  return issue;
}

export function updateIssue(issue: Issue, patch: IssuePatch): Issue {
  Object.assign(issue, patch, { updatedAt: new Date() });
  return issue;
}

export function listComments(issueId: number): Comment[] {
  return comments.filter((comment) => comment.issueId === issueId);
}

export function createComment(issueId: number, input: NewComment): Comment {
  const comment: Comment = {
    id: Math.max(0, ...comments.map((c) => c.id)) + 1,
    issueId,
    author: input.author,
    body: input.body,
    createdAt: new Date(),
  };
  comments.push(comment);
  return comment;
}
