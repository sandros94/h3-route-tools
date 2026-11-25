import { defineHandler } from "h3";
import { defineEndpoint, defineEndpoints, getEndpointDefinition } from "h3-route-tools";
import type { EndpointDefinition, OperationDefinition } from "h3-route-tools";
import { z } from "zod";

import { comments, issue, issues, listIssueComments } from "./src/issues.ts";
import { projects } from "./src/projects.ts";
import { IssueParams, IssueSchema, ProjectParams, requireIssue } from "./src/shared.ts";

export function checkEndpoints() {
  defineEndpoint({
    validate: { params: IssueParams },
    get: {
      validate: { response: IssueSchema },
      // @ts-expect-error "blocked" is not an issue status
      handler: (event) => ({ ...requireIssue(event.context.validated.params), status: "blocked" }),
    },
  });

  defineEndpoint({
    validate: { params: IssueParams },
    // @ts-expect-error the embedded endpoint validates its own params
    get: listIssueComments,
  });

  defineEndpoint({
    // @ts-expect-error `projects` answers GET only
    post: projects,
  });

  defineEndpoint({
    method: "POST",
    // @ts-expect-error qeury
    validate: { params: ProjectParams, qeury: z.object({}) },
    handler: () => null,
  });
}

export function checkRoutes() {
  defineEndpoints({
    // @ts-expect-error 'number' is missing from the params schema of `issues`
    "/projects/:projectId/issues/:number/links": issues,
  });

  defineEndpoints({
    // @ts-expect-error 'projectId' is not a param of '/issues/:number'
    "/issues/:number": issue,
  });
}

export function checkDefinitions() {
  const single = getEndpointDefinition(projects);
  const singleForm: "single" = single.form;
  const singleMethod: readonly "GET"[] = single.method;
  const list: OperationDefinition = single.operations.GET;
  // @ts-expect-error `projects` answers GET only, so it has no "*" operation
  void single.operations["*"];

  const multi = getEndpointDefinition(issues);
  const multiForm: "multi" = multi.form;
  const multiMethod: readonly ("GET" | "POST")[] = multi.method;
  const create: OperationDefinition = multi.operations.POST;
  // @ts-expect-error `issues` answers GET and POST only
  void multi.operations.DELETE;

  const embedded: EndpointDefinition | undefined =
    getEndpointDefinition(comments).operations.GET.embedded;
  const methodLess: undefined = getEndpointDefinition(listIssueComments).method;

  const plain = getEndpointDefinition(defineHandler(() => "ok"));
  // @ts-expect-error a plain h3 handler carries no definition
  void plain.form;

  return { singleForm, singleMethod, list, multiForm, multiMethod, create, embedded, methodLess };
}
