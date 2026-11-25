import { HTTPError } from "nitro/h3";
import { getProject } from "tracker-store";
import type { Project } from "tracker-store";
import * as v from "valibot";

export const ProjectParams = v.object({ id: v.pipe(v.string(), v.minLength(1)) });
export const IssueStatus = v.picklist(["open", "in_progress", "closed"]);
export const IssuePriority = v.picklist(["low", "medium", "high", "urgent"]);

export function requireProject(id: string): Project {
  const project = getProject(id);
  if (!project) throw HTTPError.status(404, "Not Found", { message: "Project not found" });
  return project;
}
