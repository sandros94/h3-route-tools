import { defineHandler, html, raw } from "nitro/h3";

import { useUserSession } from "../utils/session.ts";

const STYLE = /* css */ `
  body { font: 15px/1.5 system-ui, sans-serif; max-width: 60rem; margin: 2rem auto; padding: 0 1rem; }
  table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
  th, td { text-align: left; padding: 0.3rem 0.5rem; border-bottom: 1px solid #ddd; }
  form { display: flex; gap: 0.5rem; flex-wrap: wrap; margin: 1rem 0; }
  output { color: #b00; display: block; }
`;

/**
 * Posts each form, reloading the page on success: a `form[data-api]` as JSON to its `data-api`
 * endpoint, any other one urlencoded to its `action`, as the browser posts it without JavaScript.
 * `call` sends a plain object as JSON, shows the message of an error answer and resolves to
 * `undefined`.
 */
const FORMS_SCRIPT = /* javascript */ `
  const output = document.querySelector("output");
  async function call(method, url, body) {
    const json = body !== undefined && !(body instanceof URLSearchParams);
    const res = await fetch(url, {
      method,
      headers: json ? { "content-type": "application/json" } : {},
      body: json ? JSON.stringify(body) : body,
    });
    if (res.ok) return res;
    const error = await res.json();
    output.textContent = error.data?.issues?.[0]?.message ?? error.message;
  }
  for (const form of document.querySelectorAll("form")) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const posted = form.dataset.api
        ? [form.dataset.api, Object.fromEntries([...new FormData(form)].filter(([, value]) => value !== ""))]
        : [form.action, new URLSearchParams(new FormData(form))];
      if (await call("POST", ...posted)) location.reload();
    });
  }
`;

/** Lists the links, and streams the click report into its table as the lines arrive. */
const LINKS_SCRIPT = /* javascript */ `
  const links = document.querySelector("#links tbody");
  const report = document.querySelector("#report tbody");
  /** A table row of cells, each a string (set as text) or an element. */
  function row(cells) {
    const tr = document.createElement("tr");
    for (const cell of cells) tr.insertCell().append(cell);
    return tr;
  }
  function button(textContent, onclick) {
    return Object.assign(document.createElement("button"), { textContent, onclick });
  }
  async function showReport(slug) {
    report.replaceChildren();
    const res = await call("GET", "/api/clicks" + (slug ? "?slug=" + encodeURIComponent(slug) : ""));
    if (!res) return;
    let buffer = "";
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split("\\n");
      buffer = lines.pop();
      for (const line of lines) {
        const click = JSON.parse(line);
        report.append(row([click.slug, click.at, click.referrer ?? "", click.userAgent ?? ""]));
      }
    }
  }
  document.querySelector("#report-all").onclick = () => showReport();
  document.querySelector("#logout").onclick = async () => {
    if (await call("POST", "/api/auth/logout")) location.reload();
  };
  const res = await call("GET", "/api/links");
  for (const link of res ? await res.json() : []) {
    const short = Object.assign(document.createElement("a"), {
      href: "/" + link.slug,
      textContent: "/" + link.slug,
    });
    links.append(row([
      short,
      link.target,
      String(link.clicks),
      button("Report", () => showReport(link.slug)),
      button("Retarget", async () => {
        const target = prompt("New target of /" + link.slug, link.target);
        if (!target) return;
        if (await call("PATCH", "/api/links/" + link.slug, { target })) location.reload();
      }),
      button("Delete", async () => {
        if (!confirm("Delete /" + link.slug + " and its clicks?")) return;
        if (await call("DELETE", "/api/links/" + link.slug)) location.reload();
      }),
    ]));
  }
`;

/** The head of the page, the same signed in or out. */
const HEAD = raw(/* html */ `
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Links admin</title>
  <style>${STYLE}</style>
`);

/** The admin page: the forms to sign up or in, or the links of the signed-in user. */
export default defineHandler(async (event) => {
  const { user } = (await useUserSession(event)).data;

  if (!user) {
    return html`<!doctype html>
      <html lang="en">
        <head>
          ${HEAD}
        </head>
        <body>
          <h1>Links</h1>
          <h2>Sign in</h2>
          <form data-api="/api/auth/login">
            <input name="username" placeholder="username" required />
            <input name="password" type="password" placeholder="password" required />
            <button>Sign in</button>
          </form>
          <h2>Create an account</h2>
          <form data-api="/api/auth/signup">
            <input name="username" placeholder="username" required />
            <input name="password" type="password" placeholder="8 characters or more" required />
            <button>Sign up</button>
          </form>
          <output></output>
          <script type="module">
            ${raw(FORMS_SCRIPT)};
          </script>
        </body>
      </html>`;
  }

  return html`<!doctype html>
    <html lang="en">
      <head>
        ${HEAD}
      </head>
      <body>
        <h1>Links</h1>
        <p>Signed in as <strong>${user.username}</strong> <button id="logout">Sign out</button></p>
        <h2>Shorten a URL</h2>
        <form method="post" action="/api/links">
          <input name="target" type="url" placeholder="https://example.com/long/path" required />
          <input name="slug" placeholder="custom slug (optional)" />
          <button>Shorten</button>
        </form>
        <output></output>
        <table id="links">
          <thead>
            <tr>
              <th>Short link</th>
              <th>Target</th>
              <th>Clicks</th>
              <th colspan="3"></th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
        <h2>Click report <button id="report-all">All links</button></h2>
        <table id="report">
          <thead>
            <tr>
              <th>Link</th>
              <th>At</th>
              <th>Referrer</th>
              <th>User agent</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
        <script type="module">
          ${raw(FORMS_SCRIPT + LINKS_SCRIPT)};
        </script>
      </body>
    </html>`;
});
