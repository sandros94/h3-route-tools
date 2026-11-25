import { z } from "zod";

export default defineEndpoint({
  method: "POST",
  validate: {
    params: z.object({ id: z.string().min(1) }),
    body: { "multipart/form-data": z.object({ file: z.file(), note: z.string().optional() }) },
  },
  handler: async (event) => {
    const form = await event.req.formData();
    const file = form.get("file") as File;
    event.res.status = 201;
    return { projectId: event.context.validated.params.id, name: file.name, size: file.size };
  },
});
