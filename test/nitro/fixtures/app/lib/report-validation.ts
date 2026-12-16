import { isEvent } from "h3";
import { getValidationFailure } from "h3-route-tools";
import { definePlugin } from "nitro";

export default definePlugin((app) => {
  app.hooks.hook("error", (error, { event }) => {
    if (!event) return;

    const failure = getValidationFailure(event, error);
    if (failure && isEvent(event)) event.res.errHeaders.set("x-validation-source", failure.source);
  });
});
