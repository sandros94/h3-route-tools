export async function checkTypedFetch() {
  const projects = await $fetch("/api/projects");
  const createdAt: string | undefined = projects[0]?.createdAt;

  // @ts-expect-error createdAt arrives as a string over the wire
  const asDate: Date | undefined = projects[0]?.createdAt;

  // @ts-expect-error no route answers /api/project
  await $fetch("/api/project");

  return { createdAt, asDate };
}
