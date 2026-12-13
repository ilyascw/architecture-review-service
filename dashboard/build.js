import { join } from "node:path"
const dir = import.meta.dir
const data = JSON.parse(await Bun.stdin.text())
if (!Array.isArray(data) || !data.length) throw Error("Missing series")
const build = await Bun.build({
  entrypoints: [join(dir, "app.jsx")],
  target: "browser",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
})
if (!build.success) throw new AggregateError(build.logs)
const css = await Bun.file(join(dir, "style.css")).text()
const js = await build.outputs[0].text()
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ArchReview · Качество ревью</title><style>${css}</style><body><div id="root"></div><script type="application/json" id="data">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script><script>${js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`
await Bun.write(process.argv[2] ?? join(dir, "dist/index.html"), html)
