import { defineHandler } from "nitro/h3";
import { listProjects } from "tracker-store";

export default defineHandler(() => listProjects());
