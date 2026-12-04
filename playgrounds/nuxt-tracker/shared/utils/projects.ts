import { z } from "zod";

/** A project key: an uppercase letter, then one to nine uppercase letters or digits. */
export const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;

/** The route params of the routes under `/api/projects/:key`. */
export const ProjectParams = z.object({ key: z.string().regex(PROJECT_KEY) });
