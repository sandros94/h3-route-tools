export async function checkPreciseMethods() {
  const issue = await $fetch("/api/projects/web/issues/1", { query: { expand: "comments" } });
  const author: string | undefined = issue.comments[0]?.author;

  const patched = await $fetch("/api/projects/web/issues/1", {
    method: "PATCH",
    body: { status: "closed" },
  });
  const status: "open" | "in_progress" | "closed" = patched.status;

  // @ts-expect-error the PATCH response carries no comments
  const comments: unknown[] = patched.comments;

  await $fetch("/api/projects/web/issues/1", {
    method: "PATCH",
    // @ts-expect-error "done" is not a status
    body: { status: "done" },
  });

  // @ts-expect-error "owner" is not an expansion
  await $fetch("/api/projects/web/issues/1", { query: { expand: "owner" } });

  // @ts-expect-error the issue endpoint answers no DELETE
  await $fetch("/api/projects/web/issues/1", { method: "DELETE" });

  const { data } = await useFetch("/api/projects/web/issues/1", {
    method: "PATCH",
    body: { title: "Renamed" },
  });
  const title: string | undefined = data.value?.title;

  return { author, status, comments, title };
}

export async function checkPreciseInputs() {
  const hits = await $fetch("/api/search", { query: { q: "web", limit: 5 } });
  const name: string | undefined = hits[0]?.name;

  // @ts-expect-error q is required
  await $fetch("/api/search", { query: { limit: 5 } });

  const form = new FormData();
  form.set("file", new File(["x"], "x.txt"));
  const attached = await $fetch("/api/projects/web/attachments", { method: "POST", body: form });
  const size: number = attached.size;

  await $fetch("/api/projects/web/attachments", {
    method: "POST",
    // @ts-expect-error the attachment body is form data
    body: { file: "x.txt" },
  });

  return { name, size };
}
