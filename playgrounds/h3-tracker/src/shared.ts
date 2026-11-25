import { HTTPError } from "h3";
import { getIssue, getProject } from "tracker-store";
import type { Issue, Project } from "tracker-store";
import { z } from "zod";

export const ProjectParams = z.object({ projectId: z.string().min(1) });
export const IssueParams = ProjectParams.extend({ number: z.coerce.number().int().positive() });

export const IssueStatus = z.enum(["open", "in_progress", "closed"]);
export const IssuePriority = z.enum(["low", "medium", "high", "urgent"]);

export const IssueSchema = z
  .object({
    id: z.number(),
    projectId: z.string(),
    number: z.number(),
    title: z.string(),
    body: z.string(),
    status: IssueStatus,
    priority: IssuePriority,
    labelIds: z.array(z.string()),
    assignee: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .meta({ openapiRef: "Issue" });

export const Problem = z.object({ message: z.string() }).meta({ openapiRef: "Problem" });

export function requireProject(projectId: string): Project {
  const project = getProject(projectId);
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  return project;
}

export function requireIssue(params: { projectId: string; number: number }): Issue {
  const issue = getIssue(requireProject(params.projectId).id, params.number);
  if (!issue) throw HTTPError.status(404, "Not Found", { message: "Issue not found" });
  return issue;
}
