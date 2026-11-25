export async function checkTypedFetch() {
  const projects = await $fetch("/api/projects");
  const createdAt: string | undefined = projects[0]?.createdAt;

  // @ts-expect-error createdAt arrives as a string over the wire
  const asDate: Date | undefined = projects[0]?.createdAt;

  // @ts-expect-error no route answers /api/project
  await $fetch("/api/project");

  return { createdAt, asDate };
}

export async function checkCreateIssue() {
  const created = await $fetch("/api/projects/web/issues", {
    method: "POST",
    body: { title: "Checkout fails", priority: "high", labelIds: ["bug"], assignee: null },
  });
  const title: string = created.title;
  const createdAt: string = created.createdAt;

  // @ts-expect-error createdAt arrives as a string over the wire
  const asDate: Date = created.createdAt;

  // @ts-expect-error the issue number is a number
  const number: string = created.number;

  await $fetch("/api/projects/web/issues", {
    method: "POST",
    // @ts-expect-error "critical" is not a priority
    body: { title: "Checkout fails", priority: "critical" },
  });

  await $fetch("/api/projects/web/issues", {
    method: "POST",
    // @ts-expect-error the title is required
    body: { priority: "high" },
  });

  const { data } = await useFetch("/api/projects/web/issues", {
    method: "POST",
    body: { title: "Checkout fails" },
  });
  const fetchedTitle: string | undefined = data.value?.title;

  await useFetch("/api/projects/web/issues", {
    method: "POST",
    // @ts-expect-error the title is a string
    body: { title: 42 },
  });

  return { title, createdAt, asDate, number, fetchedTitle };
}
