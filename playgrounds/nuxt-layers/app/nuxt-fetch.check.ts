export async function checkRegisteredRecord() {
  const reviews = await $fetch("/api/catalog/mug/reviews");
  const rating: number | undefined = reviews[0]?.rating;

  const review = await $fetch("/api/catalog/tee/reviews", {
    method: "POST",
    body: { rating: 4, text: "Soft" },
  });
  const text: string = review.text;

  await $fetch("/api/catalog/tee/reviews", {
    method: "POST",
    // @ts-expect-error a rating is a number
    body: { rating: "4", text: "Soft" },
  });

  // @ts-expect-error the reviews endpoint answers no DELETE
  await $fetch("/api/catalog/tee/reviews", { method: "DELETE" });

  const { data } = await useFetch("/api/catalog/mug/reviews");
  const first: string | undefined = data.value?.[0]?.text;

  return { rating, text, first };
}
