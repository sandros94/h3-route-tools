import { getRouterParam, setCookie } from "h3";
import { defineEndpoint, getEndpointInput } from "h3-route-tools";
import { createComment, createIssue, listComments, listIssues, updateIssue } from "tracker-store";
import type { Comment } from "tracker-store";
import { z } from "zod";

import {
  IssueParams,
  IssuePriority,
  IssueSchema,
  IssueStatus,
  Problem,
  ProjectParams,
  requireIssue,
  requireProject,
} from "./shared.ts";

export const issues = defineEndpoint({
  validate: { params: ProjectParams },
  openapi: { tags: ["issues"] },
  get: {
    validate: {
      query: z.object({ status: IssueStatus.optional(), label: z.string().optional() }),
      response: z.array(IssueSchema),
    },
    handler: (event) => {
      const { params, query } = event.context.validated;
      return listIssues(requireProject(params.projectId).id, {
        status: query.status,
        labelId: query.label,
      });
    },
  },
  post: {
    validate: {
      body: z.object({
        title: z.string().min(1),
        body: z.string().optional(),
        priority: IssuePriority.optional(),
        labelIds: z.array(z.string()).optional(),
        assignee: z.string().nullable().optional(),
      }),
      response: { 201: IssueSchema, 404: Problem },
    },
    openapi: (generated) => ({ ...generated, operationId: "createIssue" }),
    handler: async (event) => {
      const input = await event.req.json();
      event.res.status = 201;
      return createIssue(requireProject(event.context.validated.params.projectId).id, input);
    },
  },
});

export const issue = defineEndpoint({
  validate: { params: IssueParams },
  get: {
    validate: { response: IssueSchema },
    handler: (event) => requireIssue(event.context.validated.params),
  },
  patch: {
    validate: {
      body: {
        "application/json": z.object({
          title: z.string().min(1).optional(),
          body: z.string().optional(),
          status: IssueStatus.optional(),
          priority: IssuePriority.optional(),
          assignee: z.string().nullable().optional(),
        }),
        "application/merge-patch+json": z.object({ status: IssueStatus }),
      },
      response: IssueSchema,
    },
    handler: async (event) => {
      const { params, req } = getEndpointInput(event);
      return updateIssue(requireIssue(params), await req.json());
    },
  },
});

export const listIssueComments = defineEndpoint({
  validate: { params: IssueParams },
  handler: (event): Comment[] => listComments(requireIssue(event.context.validated.params).id),
});

export const comments = defineEndpoint({
  get: listIssueComments,
  post: {
    validate: { body: z.object({ author: z.string(), body: z.string().min(1) }) },
    handler: async (event) => {
      setCookie(event, "last-author", (await event.req.json()).author);
      const number = Number(getRouterParam(event, "number"));
      const projectId = getRouterParam(event, "projectId") ?? "";
      event.res.status = 201;
      return createComment(requireIssue({ projectId, number }).id, await event.req.json());
    },
  },
});

export const issueRoutes = {
  "/projects/:projectId/issues": issues,
  "/projects/:projectId/issues/:number": issue,
  "/projects/:projectId/issues/:number/comments": comments,
};
