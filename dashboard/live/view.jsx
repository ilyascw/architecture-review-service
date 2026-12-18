import React, { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { GitPullRequest, ArrowUpRight, Search, FileText, ScanLine, CircleCheck, CircleAlert,
  GitBranch, BookOpen, Activity, Radio, Timer, LoaderCircle, CodeXml } from "lucide-react"

const root = document.getElementById("root")
const pr = root.dataset.pr
const repo = "ilyascw/UnitKeeperBot"
const github = "https://github.com/" + repo
const clock = ms => [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, "0")).join(":")
const duration = ms => ms < 1000 ? ms + " мс" : (ms / 1000).toFixed(1) + " с"
const verdict = { started: "Проверка запущена", findings: "Обнаружены нарушения", needs_context: "Нужны уточнения",
  no_findings: "В проверенном коде нарушений не найдено", not_selected: "Полное ревью не запускалось", error: "Проверка не завершена" }
const route = { significant: "Значимое изменение", uncertain: "Нужен разбор", manual: "Ручной отбор", not_selected: "Проверка пропущена" }
const warning = { "warning.time": "Близок лимит времени", "warning.steps": "Близок лимит шагов",
  "warning.delivered": "Агент получил напоминание" }
const aact = { passed: "Проверка пройдена", violations: "Найдены нарушения", not_covered: "Вне охвата", error: "Ошибка проверки" }
function describe(e) {
  const name = e.path?.split("/").at(-1)
  switch (e.tool) {
    case "run": return [e.status === "started" ? GitPullRequest : CircleCheck, verdict[e.status], repo + " #" + pr]
    case "route": return [GitBranch, "Отбор изменений", route[e.status]]
    case "policy": return [BookOpen, "Правила ревью", "Компания: " + e.corporate_count + " · Проект: " + e.project_count]
    case "sdk": return [Timer, warning[e.status], "Шаг " + e.step]
    case "grep": return [Search, "Поиск в коде", e.query]
    case "glob": return [Search, "Поиск файлов", e.query]
    case "result_read_base": return [BookOpen, "Чтение базовой версии", name]
    case "read": return [FileText, "Чтение кода", name === "." ? "Корень проекта" : name]
    case "result_submit_result": return [ScanLine, "Проверка вердикта", e.status === "error" ? "Отклонён" : "Схема и цитаты"]
    default: return [CodeXml, "Проверка зависимостей", e.tool.slice(5)]
  }
}

function timeline(events) {
  const rows = new Map()
  for (const e of events) {
    if (e.tool === "sdk" && e.status.startsWith("step.")) continue
    const id = e.call_id ? "call-" + e.call_id : "event-" + e.seq
    const start = rows.get(id)?.start ?? e.elapsed_ms
    rows.set(id, { ...e, id, start })
  }
  return [...rows.values()]
}

function Source({ event, path, line, base, title, preview = false }) {
  const [lines, setLines] = useState([])
  const [error,setError] = useState(false)
  const sha = base ? event.base_sha : event.head_sha
  const file = path.split("/").map(encodeURIComponent).join("/")
  const corporate = path === "@corporate/SKILL.md"
  const url = sha + "/" + file
  useEffect(() => {
    if (!preview) return
    const controller = new AbortController()
    setLines([])
    setError(false)
    fetch(corporate ? "/corporate" : "https://raw.githubusercontent.com/" + repo + "/" + url, {
      signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
    }).then(async response => {
      if (!response.ok) throw Error()
      const text = await response.text()
      if (!controller.signal.aborted) setLines(text.split("\n"))
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [url, preview, corporate])
  const start = Math.max(0, (line ?? 1) - (corporate ? 1 : 3))
  return <div className="source">
    <strong>{title}</strong>
    {corporate ? <code>{path}:{line}</code> :
      <a href={github + "/blob/" + url + (line ? "#L" + line : "")} target="_blank" rel="noreferrer">
        {path}{line && ":" + line} <ArrowUpRight size={15}/></a>}
    {error && <p>{corporate ? "Не удалось подтвердить версию корпоративных правил." : "Не удалось загрузить файл из GitHub."}</p>}
    {lines.length > 0 && <pre>{lines.slice(start, start + (corporate ? 1 : event.tool === "run" ? 4 : 10)).map((s, i) =>
      <div key={i} className={line === start + i + 1 ? "marked" : ""}><i>{start+i+1}</i>{s}</div>)}</pre>}
  </div>
}

function Details({ event: e }) {
  const [, title] = describe(e)
  const base = e.tool === "result_read_base"
  return <aside>
    <div className="live-meta">{e.step ? "Шаг " + e.step + " · " : ""}{e.tool}　/　{e.status}</div>
    <div className="track-title"><h2>{title}</h2>
      {e.tool === "run" && <a href={github + "/pull/" + pr + "/checks"} target="_blank" rel="noreferrer">GitHub <ArrowUpRight size={16}/></a>}
    </div>
    {e.reason && <p>{e.reason === "The diff changes a transaction operation." ? "Изменилась операция управления транзакцией." : e.reason}</p>}
    {e.tool === "route" && <strong>{route[e.status]}</strong>}
    {e.tool.startsWith("aact:") && <p>{e.tool.slice(5)} · {aact[e.status]} · Диагностик: {e.diagnostics}</p>}
    {e.tool === "policy" && <p>Корпоративных правил: {e.corporate_count}. Из базовой версии проекта: {e.project_count}.</p>}
    {e.query && <><strong>Запрос</strong><pre className="query">{e.query}</pre></>}
    {e.path && (e.tool === "read" || base) && e.path !== "." ?
      <Source event={e} title={base ? "Базовая версия" : "Версия из PR"} path={e.path} line={e.offset}
        base={base} preview={/\.(py|ts|js|md|yml|yaml|dsl|toml)$/i.test(e.path)}/> :
      e.path && <p>{e.path === "." ? "Корень проекта" : e.path}</p>}
    {e.limit && <p>Лимит чтения: {e.limit} строк</p>}
    {e.tool === "result_submit_result" && <p>Валидатор сверяет схему ответа и цитаты с закреплёнными версиями файлов.</p>}
    {e.error_code && <code>{e.error_code}</code>}
    {e.findings?.map((f,i) => <div key={i}>
      <strong className="rule">{f.rule}</strong>
      <Source event={e} {...f.policy} title="Правило" base preview/>
      <Source event={e} {...f.change} title="Изменение" preview/>
    </div>)}
  </aside>
}

function App() {
  const [events, setEvents] = useState([])
  const [error, setError] = useState("")
  const [selected, select] = useState(null)
  const [now, tick] = useState(0)
  const list = useRef()
  const last = events.at(-1)
  const finished = last?.tool === "run" && last.status !== "started"
  const step = events.findLast(e => e.step)?.step
  const rows = timeline(events)
  const active = selected === null ? rows.at(-1) : rows.find(e => e.id === selected)
  useEffect(() => {
    const source = new EventSource("/events")
    source.onmessage = ({ data }) => {
      const e = JSON.parse(data)
      setEvents(previous => [...previous, {...e, received: performance.now()}])
      if (e.tool === "run" && e.status !== "started") source.close()
    }
    source.addEventListener("interrupted", e => { source.close(); setError(JSON.parse(e.data)) })
    source.onerror = () => { source.close(); setError("Связь прервана. Обновите страницу для подключения.") }
    return () => source.close()
  }, [])
  useEffect(() => {
    if (!last || finished || error) return
    const timer = setInterval(() => tick(performance.now()), 500)
    return () => clearInterval(timer)
  }, [last, finished, error])
  useEffect(() => {
    if (selected === null && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [last, selected])
  const elapsed = last ? last.elapsed_ms + (finished || error ? 0 : Math.max(0, now - last.received)) : 0
  const state = error ? "Поток остановлен" : finished ? verdict[last.status] : last ? "Идёт ревью" : "Ожидание запуска"
  return <>
    <nav><div><b><GitPullRequest/>ArchReview</b><span>Трассировка ревью</span>
      <a href={github + "/pull/" + pr} target="_blank" rel="noreferrer">Открыть PR ↗</a></div></nav>
    <main className="live">
      <header><div><h1>UnitKeeperBot <em>#{pr}</em></h1>
        {last && <code>{last.base_sha.slice(0,7)} → {last.head_sha.slice(0,7)}</code>}</div>
        <div className={"summary " + (error || ["error","findings"].includes(last?.status) ? "problem" : "")}>
          <div><Radio size={18}/>{state}</div>
          {step && <span>Шаг {step} из 24</span>}<time>{clock(elapsed)}</time>
        </div></header>
      {error && <p role="alert">{error}</p>}
      {!last && !error && <div className="waiting"><Activity size={40}/><h2>Ожидание worker для PR #{pr}</h2><p>Здесь появятся действия агента после старта проверки в Kubernetes.</p></div>}
      {last && <div className="workspace">
        <section>
          <div className="track"><h2>Ход проверки</h2>
            {selected !== null && <button onClick={() => select(null)}>{finished ? "К итогу" : "Следить за ревью"} ↓</button>}</div>
          <div ref={list} className="actions">{rows.map(e => {
            const [Icon,title,subtitle] = describe(e)
            const bad = ["error","findings","violations"].includes(e.status)
            const Mark = bad ? CircleAlert : e.status === "running" ? LoaderCircle : Icon
            return <button key={e.id} aria-pressed={e.id === active.id} className={bad ? "problem" : ""}
              onClick={() => select(e.id)}>
              <time>{clock(e.start)}</time><Mark size={19}/>
              <div><b>{title}</b><span>{subtitle}</span></div>
              <small>{e.duration_ms != null ? duration(e.duration_ms) : e.step ? "Шаг " + e.step : ""}</small>
            </button>
          })}</div>
        </section>
        <Details key={active.id} event={active}/>
      </div>}
    </main>
  </>
}
createRoot(root).render(<App/>)
