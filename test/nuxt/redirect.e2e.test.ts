import { $fetch, createPage, fetch, setup } from "@nuxt/test-utils/e2e";
import { describe, expect, it } from "vitest";

import { FIXTURE_DIR, toParagraphs } from "./harness.ts";

const ME = '{"session":null,"network":true}';

describe("a declared 302 through Nuxt's $fetch and useFetch", async () => {
  await setup({ rootDir: FIXTURE_DIR, browser: true });

  it("answers the redirect on the wire", async () => {
    const html = await fetch("/api/go?kind=html", { redirect: "manual" });

    expect([html.status, html.headers.get("location")]).toEqual([302, "/api/me"]);

    const bare = await fetch("/api/go?kind=bare", { redirect: "manual" });

    expect([bare.status, await bare.text()]).toEqual([302, ""]);
  });

  it("resolves the redirect itself during SSR, whatever the redirect option", async () => {
    const page = toDecodedParagraphs(
      await $fetch<string>("/go", { headers: { accept: "text/html" } }),
    );

    expect(page).toMatchObject({
      "ssr-html": "html-note",
      "ssr-bare": "undefined",
      "ssr-hop": "html-note",
      "ssr-raw-status": "302:default:false:html-note",
      "ssr-manual": "302:default:false:html-note",
      "ssr-fail": "html-note",
      "ssr-stay": 'string:200:false:{"stayed":true}',
      "ssr-error": "html-note",
      "ssr-usefetch-html": "html-note|undefined",
      "ssr-usefetch-bare": "undefined|undefined",
    });
  });

  it("follows it in the browser, refetching an SSR result of undefined on hydration", async () => {
    const page = await createPage("/go");

    await page.waitForFunction(() => document.querySelector("#client-error"));

    expect(toDecodedParagraphs(await page.content())).toMatchObject({
      "ssr-html": "html-note",
      "ssr-usefetch-html": "html-note|undefined",
      "ssr-usefetch-bare": `${ME}|undefined`,
      "client-usefetch-html": `${ME}|undefined`,
      "client-html": ME,
      "client-bare": ME,
      "client-hop": ME,
      "client-raw-status": `200:basic:true:${ME}`,
      "client-manual": "0:opaqueredirect:false:undefined",
      "client-fail": 'thrown:FetchError:404:true:{"error":true,"status":404,"statusText":',
      "client-stay": 'string:200:false:{"stayed":true}',
      "client-error": "thrown:FetchError:undefined:undefined:undefined",
    });

    await page.close();
  });
});

/** The paragraphs of a page, as `toParagraphs` reads them, their `&quot;` decoded. */
function toDecodedParagraphs(html: string): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(toParagraphs(html)).map(([id, text]) => [id, text?.replaceAll("&quot;", '"')]),
  );
}
