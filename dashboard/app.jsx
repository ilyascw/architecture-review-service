import { Reliability } from "./Reliability"
import React, { useState, useRef, useEffect } from "react"
import { Resources, ToolChart } from "./Resources"
import { createRoot } from "react-dom/client"
import {
  GitPullRequest,
  ArrowUpRight,
  X,
  ChevronRight,
  Activity,
  ChartNoAxesColumn,
  Cpu,
  Timer,
  ListFilter,
  BookOpen,
  CircleQuestionMark,
  ArrowDownToLine,
} from "lucide-react"

const series = JSON.parse(document.getElementById("data").textContent)
const paired = series.length === 2 && series.every(s => s.stats.series.partition === "test" && s.rows.every(r => r.source && r.evaluated))
const num = (v, d = 1) => (v == null ? "—" : v.toLocaleString("ru", { maximumFractionDigits: d }))
const rate = (r) => (r.denominator ? num(r.percent) + "%" : "—")
const ratio = (r) => r.numerator + " / " + r.denominator
const sec = (ms) => (ms == null ? "—" : num(ms / 1000) + " с")
const time = (s, date = false) =>
  new Date(s).toLocaleString("ru", {
    timeZone: "Europe/Moscow",
    ...(date ? { day: "numeric", month: "short", year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
const verdict = {
  findings: "Есть замечания",
  no_findings: "Чисто",
  needs_context: "Нужен контекст",
  skipped: "Пропуск",
  failed: "Нет ответа",
}
const names = {
  unitkeeper: "UnitKeeper",
  "pingtower-infra": "PingTower",
  "microservices-demo": "Online Boutique",
  "opentelemetry-demo": "OpenTelemetry",
  planx: "PlanX",
}
const code = {
  duplicate_class: "Дубль класса",
  mixed_mechanical: "Несовместимые категории",
  missing_class: "Пропущен класс",
  unknown_rule: "Неизвестное правило",
  selection: "Выбор правил",
  citation: "Цитата не прошла проверку",
  verdict: "Вердикт",
  invalid_input: "Формат ввода",
  timeout: "Таймаут",
  permission_denied: "Доступ запрещён",
  unclassified: "Причина не указана",
  verdict_missing: "Нет вердикта",
  invalid_source_revision_or_diff: "Ревизия или diff отклонены",
  agent_deadline_exceeded: "Истёк лимит агента",
}
const key = (r) => r.started.attempt_id
const result = (r) => r.terminal?.result ?? {}
const id = (r) => r.started.case.case_id
const tools = (r) =>
  (result(r).trace ?? []).filter(
    (t) => !["route", "sdk", "validation"].includes(t.tool) && !t.tool.startsWith("aact:"),
  )
const errors = (r) => tools(r).filter((t) => t.status === "error")
const validations = (r) => (result(r).trace ?? []).filter((t) => t.tool === "validation")
const problem = (r) => !r.evaluated?.correct
const counts = (items) =>
  Object.entries(
    items.reduce((m, x) => {
      m[x] = (m[x] ?? 0) + 1
      return m
    }, {}),
  ).sort((a, b) => b[1] - a[1])
const label = t => ({
  result_submit_result: "Отправка вердикта",
  result_read_base: "Чтение исходной версии",
  read: "Чтение файла",
  grep: "Поиск по тексту",
  glob: "Поиск файлов",
  skill: "Загрузка правил",
}[t] ?? t)
const status = (r) =>
  result(r).error
    ? "Сбой"
    : !r.terminal
      ? "Без завершения"
      : !r.evaluated
        ? "Без оценки"
        : r.evaluated.correct
          ? "Верно"
          : "Расхождение"
const title = (s) =>
  [...new Set(s.rows.map((r) => r.started.case.repository))].map((repo) => names[repo] ?? repo).join(" + ")
const cohort = (s) => {
  if (s.stats.series.partition === "test") return "Test · направление"
  const name = s.stats.series.series
  if (name.startsWith("pilot")) return "Пилот"
  if (name.startsWith("control-")) return "Контроль · знакомые кейсы"
  if (name.startsWith("real-")) return "Реальные PR"
  if (name.startsWith("retry-control")) return "Продолжение контроля"
  if (name.startsWith("retry-")) return "Перепроверка"
  return title(s)
}
const repeated = (r) => tools(r).filter((t) => t.tool === "result_submit_result").length > 1
const hasGrades = (s) => s.rows.some((r) => r.started.attempt === 1 && r.evaluated)
const sameInput = (a, b) =>
  id(a) === id(b) &&
  a.started.case.input_sha256 === b.started.case.input_sha256 &&
  a.started.case.gold_sha256 === b.started.case.gold_sha256

function Comparison({ s }) {
  const earlier = series
    .filter((other) => other !== s && !other.stats.series.series.startsWith("pilot"))
    .flatMap((other) => other.rows)
    .filter((r) => r.started.attempt === 1 && r.evaluated && r.evaluated.at < s.rows[0].started.at)
    .sort((a, b) => b.started.at.localeCompare(a.started.at))
  const pairs = s.rows
    .filter((r) => r.started.attempt === 1 && r.evaluated)
    .map((r) => [earlier.find((p) => sameInput(p, r)), r])
    .filter(([p]) => p)
  if (!pairs.length || s.stats.series.scoring === "direction") return null
  const count = (i, predicate) => pairs.filter((pair) => predicate(pair[i])).length
  const exact = (r) => r.evaluated.correct
  return (
    <p>
      Те же входы · {pairs.length} · Точные совпадения {count(0, exact)} → {count(1, exact)}
      {" · "}Ревью с повторной отправкой {count(0, repeated)} → {count(1, repeated)}
      {" · "}Ранее{" "}
      {Array.from(new Set(pairs.map(([p]) => p.started.config.service_sha.slice(0, 7)))).join(", ")}
    </p>
  )
}

function History({ choose }) {
  const failed = series.reduce((n, s) => n + s.stats.failures.numerator, 0)
  return (
    <details>
      <summary>
        Все серии · {series.length} · <span className={failed ? "bad" : ""}>Технические сбои · {failed}</span>
      </summary>
      <p>Выберите строку для разбора. Состав кейсов различается, пилоты частично повторяют основные серии.</p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Серия</th>
              <th>Старт, МСК</th>
              <th>Точное совпадение</th>
              <th>Вердикт</th>
              <th>Медиана ревью</th>
              <th>Повтор отправки¹</th>
              <th>Сбои / завершено</th>
            </tr>
          </thead>
          <tbody>
            {series.map((s, i) => {
              const m = s.stats
              return (
                <tr key={m.series.series} onClick={() => choose(i)}>
                  <td>
                    <button className="link">{m.series.series}</button>
                  </td>
                  <td>{time(s.rows[0].started.at, true)}</td>
                  <td>{m.series.scoring !== "direction" && hasGrades(s) ? ratio(m.first_correct) : "—"}</td>
                  <td>{hasGrades(s) ? ratio(m.verdict_agreement) : "—"}</td>
                  <td>{m.median_seconds.total == null ? "—" : num(m.median_seconds.total) + " с"}</td>
                  <td>
                    {s.rows.filter(repeated).length} / {s.rows.length}
                  </td>
                  <td>
                    <b className={m.failures.numerator ? "bad" : ""}>
                      {ratio(m.failures)} · {rate(m.failures)}
                    </b>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p>
        ¹ Попытки с несколькими отправками вердикта / все попытки. Повтор внутри ревью не создаёт новый
        запуск.
      </p>
    </details>
  )
}
function download(rows) {
  const data =
    rows
      .flatMap((r) => [r.started, r.terminal, r.evaluated].filter(Boolean))
      .map((x) => JSON.stringify(x))
      .join("\n") + "\n"
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([data], { type: "application/x-ndjson" }))
  a.download = rows[0].started.config.series + ".jsonl"
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function Modal({ close, children, compact }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={compact ? "compact" : ""}
      aria-labelledby={compact ? "failure-title" : undefined}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="sheet">
        <button autoFocus className="close" onClick={close} aria-label="Закрыть">
          <X />
        </button>
        {children}
      </div>
    </dialog>
  )
}

function Latency({ rows, open }) {
  const [active, setActive] = useState(null)
  const limit = rows[0].started.config.timeout_s - 60
  const max = Math.max(limit, ...rows.map(r => (result(r).duration_ms ?? 0) / 1000))
  const ticks = [0, limit / 3, 2 * limit / 3, limit]
  return (
    <section className="chart">
      <div className="flex">
        <h2>Время проверки PR</h2>
        <span>Лимит агента {limit} с</span>
      </div>
      <div className="plot">
        {ticks.map(t => (
          <div key={t} className="line" style={{bottom: 100 * t / max + "%"}}>
            <span>{num(t, 0)} с</span>
          </div>
        ))}
        {rows.map((r, i) => {
          const ms = result(r).duration_ms
          const name = [id(r), sec(ms), status(r)].join(" · ")
          return (
            <button key={key(r)} aria-label={name} onClick={() => open(r)}
              onPointerEnter={() => setActive(name)} onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(name)} onBlur={() => setActive(null)}>
              <i className={outcome(r)} style={{height: (ms ?? 0) / 10 / max + "%"}} />
              {(i === 0 || i === rows.length - 1 || (i + 1) % 10 === 0 && rows.length - i > 4) &&
                <small>{i + 1}</small>}
            </button>
          )
        })}
      </div>
      <div className="plot-info">{active ?? "Порядок запуска. Выберите столбец, чтобы открыть ревью."}</div>
    </section>
  )
}

const outcome = r => result(r).error ? "failed" : r.evaluated?.correct ? "match" : "other"

function Projects({ rows, select }) {
  const groups = Object.entries(Object.groupBy(rows, r => r.started.case.repository))
    .map(([repo, items]) => ({
      repo, total: items.length,
      correct: items.filter(r => r.evaluated?.correct).length,
      failed: items.filter(r => result(r).error).length,
      positive: items.filter(r => r.started.case.has_violation).length,
    })).sort((a, b) => b.failed - a.failed || b.total - a.total)
  return (
    <section id="projects">
      <p>В последнем столбце — число PR с новым нарушением по эталону. Выберите проект, чтобы открыть его проверки.</p>
      <div className="scroll">
        <table>
          <thead><tr><th>Проект</th><th>PR</th><th>Верно</th><th>Расхождения</th><th>Сбои</th><th>С нарушением</th></tr></thead>
          <tbody>{groups.map(g => (
            <tr key={g.repo} onClick={() => select("repo:" + g.repo)}>
              <td><button className="link" title={g.repo}>{g.repo}</button></td>
              <td>{g.total}</td><td>{g.correct}</td><td>{g.total - g.correct - g.failed}</td>
              <td className={g.failed ? "bad" : ""}>{g.failed}</td><td>{g.positive}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  )
}

function failureInfo(s, error) {
  const { limits } = s
  const seconds = s.stats.series.timeout_s - 60
  switch (error) {
    case "verdict_missing":
      return [
        limits ? "Нет вердикта после " + limits.steps + " шагов" : "Нет вердикта",
        "Агент закончил работу, но не отправил ответ или не исправил его после отказа валидатора.",
      ]
    case "agent_deadline_exceeded":
      return ["Лимит времени · " + seconds + " с", "Сервис остановил агента по таймеру. У агента ещё могли оставаться шаги."]
    case "invalid_source_revision_or_diff":
      return limits
        ? ["Diff больше " + limits.diffKiB + " КиБ", "Объём изменений превысил лимит. Сервис отклонил PR до запуска модели. Размеры проверили отдельно по Git."]
        : ["Версия кода или diff отклонены", "Сервис не смог принять исходный код или изменения для проверки."]
    default:
      return [code[error] ?? error, "Этап и код ошибки указаны в журнале ревью."]
  }
}

function FailureHelp({ s }) {
  const failed = s.rows.filter(r => result(r).error)
  const affected = s.rows.filter(r => errors(r).length)
  return (
    <>
      <h2 id="failure-title">Что считается техническим сбоем?</h2>
      <p>Проверка завершилась без результата. Если агент дал ответ и ошибся, это расхождение с эталоном.</p>
      {counts(failed.map(r => result(r).error)).map(([k, v]) => {
        const [name, description] = failureInfo(s, k)
        return <div key={k} className="explanation">
          <b>{name}</b><strong>{v}</strong><p>{description}</p>
        </div>
      })}
      <p className="note">Один вызов может закончиться ошибкой, а ревью продолжится.
        Всего ошибок инструментов — {affected.flatMap(errors).length}.
        В {affected.filter(r => result(r).verdict).length} из {affected.length} затронутых ревью агент всё же дал ответ.</p>
    </>
  )
}

function ToolErrors({ rows, select }) {
  const err = rows.filter((r) => errors(r).length)
  const calls = rows.flatMap(errors)
  const detailed = counts(
    rows.flatMap((r) =>
      tools(r).some((t) => t.elapsed_ms != null)
        ? errors(r)
            .filter((t) => t.tool === "result_submit_result")
            .map((t) => t.error_code)
        : [
            ...validations(r).map((t) => t.status),
            ...Array(
              Math.max(
                0,
                errors(r).filter((t) => t.tool === "result_submit_result").length - validations(r).length,
              ),
            ).fill("unclassified"),
          ],
    ),
  )
  const groups = counts(calls.map(t => t.tool))
  const retryCount = rows.filter(repeated).length
  return (
    <section className="tools">
      <h2>Ошибки вызовов инструментов</h2>
      <p>Всего ошибок — <b>{calls.length}</b>. Они затронули <b>{err.length}</b> ревью.
        В <b>{err.filter(r => result(r).verdict).length}</b> из них агент всё же дал ответ.</p>
      <div className="scroll">
        <table>
          <thead><tr><th>Инструмент</th><th>Ошибки</th><th>Ревью</th><th>С ответом</th></tr></thead>
          <tbody>{[...groups, ["tools", calls.length]].map(([k, v]) => {
            const items = k === "tools" ? err : err.filter(r => errors(r).some(t => t.tool === k))
            return <tr key={k} onClick={() => select(k)}>
              <td><button className="link">{k === "tools" ? "Все инструменты" : label(k)}</button></td>
              <td>{v}</td><td>{items.length}</td><td>{items.filter(r => result(r).verdict).length}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <p>Выберите строку, чтобы открыть ревью в журнале. Одно ревью может попасть в несколько строк.</p>
      {detailed.length > 0 && <div className="rejections">
        <h2>Почему сервис отклонил вердикт</h2>
        {detailed.map(([k, v]) => <div key={k}>{code[k] ?? k}<b>{v}</b></div>)}
        <button className="link" onClick={() => select("repeated")}>
          Повторная отправка в том же ревью · {retryCount} из {rows.length} <ArrowUpRight size={15} />
        </button>
      </div>}
    </section>
  )
}

function SlicePicker({ source, slice, change }) {
  const groups = {repository:"Проект", direction:"Тип изменения по эталону", outcome:"Итог", failure:"Причина сбоя"}
  const labels = {fixed:"Исправление", preserved:"Правило сохранено", introduced_violation:"Новое нарушение",
    match:"Верно", other:"Расхождение", failed:"Сбой"}
  return source.slices.length > 0 && <div className="slices">
    {slice && <button className="link" onClick={() => change("")}>Сбросить <X size={14}/></button>}
    <label>
      <ListFilter size={16}/>
      <select value={slice} aria-label="Срез данных" onChange={e => change(e.target.value)}>
        <option value="">Все проверки · {source.rows.length}</option>
        {Object.entries(groups).map(([field,title]) => {
          const items = source.slices.filter(item => item.dimension === field)
          return items.length > 0 && <optgroup key={field} label={title}>
            {items.map(({ value, indices }) => <option key={value} value={field + ":" + value}>
              {field === "failure" ? failureInfo(source,value)[0] : labels[value] ?? value} · {indices.length}
            </option>)}
          </optgroup>
        })}
      </select>
    </label>
  </div>
}

function Engineering({ s }) {
  const { rows, stats: m } = s
  const steps = rows.flatMap(r => result(r).trace ?? []).filter(t => t.tool === "sdk" && t.status === "step.ended")
  const totals = Object.values(m.tools)
  const calls = totals.reduce((sum, t) => sum + t.denominator, 0)
  const failed = totals.reduce((sum, t) => sum + t.denominator - t.numerator, 0)
  return <div className="kpis">
    <div><span>Шаги модели</span><strong>{num(steps.length)}</strong><small>Завершено по данным SDK</small></div>
    <div><span>Ошибки вызовов</span><strong>{calls ? num(100*failed/calls)+"%" : "—"}</strong><small>{failed} / {num(calls)} вызовов</small></div>
    <div><span>Вызовов на ревью</span><strong>{num(m.calls_per_review,2)}</strong><small>В среднем по полным ревью с ответом</small></div>
    <div><span>Повтор отправки</span><strong>{rows.filter(repeated).length}</strong><small>Из {rows.length} проверок</small></div>
  </div>
}

function Summary({ s, open, filter, select, view, changeView, role, wallMs }) {
  const { stats: m, rows } = s
  const direction = m.series.scoring === "direction"
  const detection = direction ? m.positive_alerts : m.detection
  const decided = rows.filter(r => ["findings", "no_findings"].includes(result(r).verdict?.status))
  const failed = rows.filter(r => result(r).error)
  const corporateOnly = rows.every((r) => r.started.case.project_skill === null)
  return (
    <>
      {role === "product" && <>
      <div className="kpis">
        <div>
          <span>{direction ? "Верные ответы" : "Точное совпадение"}</span>
          <strong>{hasGrades(s) ? rate(m.first_correct) : "—"}</strong>
          <small>{hasGrades(s) ? ratio(m.first_correct) + " с первой попытки" : "Нет оценок"}</small>
        </div>
        <div>
          <span>{direction ? "Сигнал о нарушении" : "Обнаружены нарушения"}</span>
          <strong>{hasGrades(s) ? rate(detection) : "—"}</strong>
          <small>{!hasGrades(s) ? "Нет оценок" : detection.denominator ? ratio(detection) + (direction ? " PR с нарушением" : " · цель 100%") : "В срезе нет PR с нарушением"}</small>
        </div>
        <div>
          <span>Ложные тревоги</span>
          <strong>{rate(m.false_alarm)}</strong>
          <small>{m.false_alarm.denominator ? ratio(m.false_alarm) + " ответов на PR без нарушений" : "Нет ответов на PR без нарушений"}</small>
        </div>
        <div>
          <span>Медиана времени</span>
          <strong>{m.median_seconds.total == null ? "—" : num(m.median_seconds.total) + " с"}</strong>
          <small>{m.median_seconds.total == null ? "Нет полных ревью с ответом" : "По ревью с ответом агента"}</small>
        </div>
      </div>
      <section className="agreement">
        {direction ? (
          <p>Ответ получен по <b>{decided.length} из {rows.length} PR ({num(100 * decided.length / rows.length)}%)</b>. {decided.length ? <>Совпадений с эталоном по наличию нарушения — {decided.filter(r => r.evaluated?.correct).length}. Причину проверяет архитектор.</> : "У архитектора нет подсказки агента для этих PR."}</p>
        ) : <><b>Совпал вердикт · {hasGrades(s) ? ratio(m.verdict_agreement) : "—"}</b>
        <span>Сигнал на кейсах с нарушением · {hasGrades(s) ? ratio(m.positive_alerts) : "—"}</span></>}
        <Comparison s={s} />
        {corporateOnly && !direction && (
          <p>
            Только корпоративные правила. Для нарушений эталон требует проектные ID, которых нет у агента. Совпадение вердикта
            «есть нарушение / чисто» не гарантирует, что найдено именно ожидаемое нарушение. Проверьте
            обоснование в трейсе.
          </p>
        )}
      </section>
      </>}
      {role === "engineering" && <Engineering s={s}/>}
      {role === "usage" ? <Resources rows={rows} open={open} wallMs={wallMs}/> :
      <div className="panels">
        <div className="durations">
          {role === "engineering" ? <ToolChart stats={m} select={select} label={label}/> : <>
          <Latency key={m.series.series} rows={rows} open={open} />
          <div className="legend">
            {[["match", "Верно"], ["other", direction ? "Расхождение" : "Прочие"], ["failed", "Сбой"]].map(([k, name]) => (
              <button key={k} onClick={() => select(k)}>
                <i className={k} />{name} <b>{rows.filter(r => outcome(r) === k).length}</b>
              </button>
            ))}
          </div>
          </>}
        </div>
        <section className="failures">
          <div className="flex">
            <h2>Технические сбои
              <button aria-label="Что считается техническим сбоем?" aria-haspopup="dialog" onClick={() => open("failures")}>
                <CircleQuestionMark size={18} />
              </button>
            </h2>
            <span>Цель 0%</span>
          </div>
          <button className="failure-total" onClick={() => select("failed")}>
            <b>{rate(m.failures)}</b> <span>{m.failures.numerator} из {m.failures.denominator} проверок</span><ChevronRight size={17}/>
          </button>
          {counts(failed.map(r => result(r).error)).map(([k, v]) => (
            <button className="reason" key={k} onClick={() => select("failure:" + k)}>
              {failureInfo(s, k)[0]}<b>{v}</b><ChevronRight size={15}/>
              <i style={{width: 100 * v / failed.length + "%"}}/>
            </button>
          ))}
          {!failed.length && <p>В этом срезе сбоев нет.</p>}
        </section>
      </div>}
      <div className="views" role="group" aria-label="Разделы дашборда">
        <button aria-pressed={view === "journal"} onClick={() => changeView("journal")}>Журнал</button>
        {direction && <button aria-pressed={view === "projects"} onClick={() => changeView("projects")}>Проекты</button>}
        <button aria-pressed={view === "tools"} onClick={() => changeView("tools")}>Инструменты</button>
        <button aria-pressed={view === "details"} onClick={() => changeView("details")}>Сводка</button>
      </div>
      {view === "projects" && <Projects rows={rows} select={select} />}
      {view === "tools" && <ToolErrors rows={rows} select={select} />}
      {view === "journal" && <Journal {...{ s, filter, select, open }} />}
      {view === "details" && <section className="usage">
        <h2>Отбор, нагрузка и стоимость</h2>
        <div className="details">
          <p>
            Полное ревью <b>{ratio(m.full_review)}</b> · Пропуск при отборе <b>{ratio(m.missed_at_route)}</b>{" "}
            (цель 0) · Запросы контекста <b>{ratio(m.needs_context)}</b> · PR без нового нарушения и без ответа{" "}
            <b>{m.clean_without_decision}</b>
          </p>
          <p>
            Повторы в серии {m.retries} · Без завершения {m.unfinished} · Без оценки {m.pending_evaluation} · Вызовов инструментов
            на успешное полное ревью {num(m.calls_per_review)}
          </p>
          <p>
            Успешные вызовы ·{" "}
            {Object.entries(m.tools)
              .map(([k, v]) => label(k) + " " + ratio(v))
              .join(" · ")}
          </p>
          <p>
            Оценка SDK за {direction ? "совпадение направления" : "верное решение"}{" "}
            {m.sdk_usd_per_solved == null ? "недоступна" : num(m.sdk_usd_per_solved, 5) + " USD"} · покрытие{" "}
            {ratio(m.cost_coverage)}. Фактическое списание по подписке неизвестно.
          </p>
        </div>
      </section>}
    </>
  )
}
function Journal({ s, filter, select, open }) {
  const { rows } = s
  const options = {
    all: "Все попытки",
    ...Object.fromEntries(rows.filter(r => r.evaluated?.direction).map(r =>
      ["repo:" + r.started.case.repository, r.started.case.repository])),
    review: "Сбой или расхождение",
    match: "Верно",
    other: "Расхождение или нет оценки",
    repeated: "Повтор отправки",
    failed: "Технический сбой",
    ...Object.fromEntries(rows.filter((r) => result(r).error).map((r) => {
      const k = result(r).error
      return ["failure:" + k, failureInfo(s, k)[0]]
    })),
    tools: "Ошибки инструментов",
    ...Object.fromEntries(rows.flatMap(errors).map((t) => [t.tool, label(t.tool)])),
  }
  const shown = rows.filter(
    (r) =>
      filter === "all" || filter === outcome(r) || filter === "repo:" + r.started.case.repository ||
      filter === "failure:" + result(r).error ||
      (filter === "repeated"
        ? repeated(r)
        : filter === "review"
          ? problem(r)
          : errors(r).some((t) => filter === "tools" || t.tool === filter)),
  )
  return (
    <section id="journal">
      <div className="flex">
        <h2>
          Ревью <span>{shown.length} из {rows.length}</span>
        </h2>
        {filter !== "all" && <button className="link reset" onClick={() => select("all")}>Сбросить фильтр <X size={14} /></button>}
        <label>
          <ListFilter size={16} />
          <select aria-label="Фильтр попыток" value={filter} onChange={(e) => select(e.target.value)}>
            {Object.entries(options).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {["PR", "Старт, МСК", "Эталон", "Ответ агента", "Оценка", "Время", "Ошибки вызовов", ""].map(
                (k) => (
                  <th key={k}>{k}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={key(r)} onClick={() => open(r)}>
                <td>
                  <button className="link" title={id(r)}>
                    {r.source ? r.started.case.repository.split("/").at(-1) + " #" + r.source.pr_url.split("/").at(-1) : id(r)}
                    {r.started.attempt > 1 ? " #" + r.started.attempt : ""}
                  </button>
                </td>
                <td>{time(r.started.at)}</td>
                <td>{r.started.case.has_violation ? "Нарушение" : "Чисто"}</td>
                <td>{verdict[result(r).verdict?.status ?? result(r).outcome] ?? "—"}</td>
                <td>
                  <b className={"tag " + outcome(r)}>{status(r)}</b>
                  {result(r).error && <small>{failureInfo(s, result(r).error)[0]}</small>}
                </td>
                <td>{sec(result(r).duration_ms)}</td>
                <td className={errors(r).length ? "bad" : ""}>{r.terminal ? errors(r).length : "—"}</td>
                <td>
                  <ChevronRight size={16} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!shown.length && (
        <p>
          В этой группе нет попыток.{" "}
          <button className="link" onClick={() => select("all")}>
            Показать все
          </button>
        </p>
      )}
    </section>
  )
}

function timeline(r) {
  const x = result(r),
    spans = []
  let step = 0,
    began = null
  for (const t of x.trace ?? []) {
    if (t.tool !== "sdk") continue
    if (t.status === "step.started") began = t.elapsed_ms
    if (t.status === "step.ended" && began != null) {
      spans.push({
        tool: "Шаг модели " + ++step,
        elapsed_ms: began,
        duration_ms: t.elapsed_ms - began,
        status: "completed",
      })
      began = null
    }
    if (t.status.startsWith("warning.")) spans.push({ ...t, tool: {
      "warning.time":"Осталась минута", "warning.steps":"Осталось три шага", "warning.delivered":"Сообщение доставлено",
    }[t.status] })
    if (t.status.startsWith("retry_"))
      spans.push({ ...t, tool: "Повтор SDK", error_code: t.status, status: "error" })
  }
  if (began != null) spans.push({ tool: "Шаг модели " + ++step, elapsed_ms: began, status: "Прерван" })
  return [...spans, ...tools(r)].sort((a, b) => (a.elapsed_ms ?? Infinity) - (b.elapsed_ms ?? Infinity))
}

function FailureTrace({ s, r }) {
  const x = result(r)
  const [name, explanation] = failureInfo(s, x.error)
  const submissions = tools(r).filter(t => t.tool === "result_submit_result")
  const steps = x.trace?.filter(t => t.status === "step.ended").length
  return <div className="alert">
    <b>{name}</b>
    <p>{x.error === "verdict_missing" && steps
      ? submissions.length
        ? "Сервис отклонил ответ. До конца проверки агент не отправил исправленный вердикт."
        : "Агент ни разу не отправил ответ на проверку."
      : explanation}</p>
    {x.trace?.length > 0 && <div>Завершено шагов модели {steps} · Отправок вердикта {submissions.length}</div>}
    <code>{x.stage} · {x.error}</code>
  </div>
}

function Trace({ s, r, open }) {
  const x = result(r),
    events = timeline(r)
  const [only, setOnly] = useState(false)
  const [selected, setSelected] = useState(null)
  const visible = only ? events.filter((t) => t.status === "error") : events
  const peers = series.flatMap((s) => s.rows).filter((other) => key(other) !== key(r) && sameInput(other, r))
  const max = x.stages_ms?.agent
  const selectedTool = visible[selected]
  const next =
    selectedTool?.status === "error" &&
    events.slice(events.indexOf(selectedTool) + 1).find((t) => t.tool === selectedTool.tool)
  const accepted = events.find((t) => t.tool === "result_submit_result" && t.status === "completed")
  return (
    <>
      <header>
        <div className="eyebrow">ТРЕЙС РЕВЬЮ · {time(r.started.at, true)} МСК</div>
        <h1>
          {id(r)} <span className={"tag " + (problem(r) ? "warn" : "")}>{status(r)}</span>
        </h1>
        <code>
          {key(r)} · {r.started.config.service_sha.slice(0, 7)}
        </code>
      </header>
      {r.source && (
        <p>
          <a href={r.source.pr_url} target="_blank" rel="noreferrer">
            {r.started.case.repository} #{r.source.pr_url.split("/").at(-1)}
          </a>{" · "}
          <a href={`https://github.com/${r.started.case.repository}/compare/${r.started.case.base_sha}...${r.started.case.head_sha}`}
             target="_blank" rel="noreferrer">
            {r.source.snapshot_kind === "single_parent_commit" ? "Проверенный исторический коммит" : "Проверенные изменения PR"}
          </a>
        </p>
      )}
      {x.error && <FailureTrace s={s} r={r} />}
      <div className="stages">
        {Object.entries(x.stages_ms ?? {}).map(([k, v]) => (
          <div key={k}>
            <span>{{ route: "Отбор", aact: "AACT", policy: "Правила", agent: "Агент" }[k]}</span>
            <b>{v < 1000 ? num(v, 0) + " мс" : sec(v)}</b>
          </div>
        ))}
      </div>
      <Resources rows={[r]} compact/>
      {peers.length > 0 && (
        <details className="peers">
          <summary>Тот же вход в других запусках · {peers.length}</summary>
          {peers.map((peer) => (
            <button key={key(peer)} onClick={() => open(peer)}>
              <span>{peer.started.config.series}</span>
              <b>
                {status(peer)}
                {repeated(peer) ? " · повтор отправки" : ""}
              </b>
              {sec(result(peer).duration_ms)}
              <ArrowUpRight size={15} />
            </button>
          ))}
        </details>
      )}
      <div className="facts">
        <b>{verdict[x.verdict?.status ?? x.outcome] ?? "Нет результата"}</b> · {x.route?.status} · AACT{" "}
        {x.coverage?.aact === "not_covered" ? "не покрывает изменение" : (x.coverage?.aact ?? "—")}
        <p>
          {x.selection?.classes.join(", ")} {x.selection && "  →  "}
          {x.selection?.rules.join(" · ")}
        </p>
        {x.verdict?.question}
        {x.verdict?.findings.map((f, i) => (
          <details key={i}>
            <summary>
              {f.rule} · {f.change.path}:{f.change.line}
            </summary>
            <div className="details">
              {["policy", "change"].filter((k) => f[k]?.quote).map((k) => (
                <p key={k}>
                  {k === "policy" ? "Правило" : "Изменение"} · {f[k].path}:{f[k].line}
                  <br />
                  <code>{f[k].quote}</code>
                </p>
              ))}
              {f.consequence}
            </div>
          </details>
        ))}
        <details>
          <summary>Эталон и версии</summary>
          <div className="details">
            <p>
              Эталон ·{" "}
              {!r.evaluated
                ? "Без оценки"
                : r.evaluated.direction ? r.evaluated.direction
                : r.evaluated.expected.length
                  ? r.evaluated.expected.map((t) => t.rule_id + " " + t.path + ":" + t.line).join(", ")
                  : "Чисто"}
            </p>
            <p>
              {r.started.config.model} · {r.started.config.service_sha.slice(0, 7)} ·{" "}
              {r.started.case.base_sha.slice(0, 8)} → {r.started.case.head_sha.slice(0, 8)}
            </p>
            <p>
              Корпоративные правила {x.versions?.corporate?.slice(0, 8) ?? "—"} · Проектные{" "}
              {x.versions?.project?.slice(0, 8) ?? "—"}
            </p>
            {x.aact?.map((a) => (
              <p key={a.source}>
                {a.source} · {a.status}
              </p>
            ))}
          </div>
        </details>
      </div>
      <div className="flex">
        <h2>Шаги агента</h2>
        <button
          className={"toggle " + (only ? "on" : "")}
          onClick={() => {
            setOnly(!only)
            setSelected(null)
          }}
        >
          {only ? "Все шаги" : "Только ошибки"}
        </button>
      </div>
      <p>
        От старта агента · {sec(max)} · {tools(r).length} вызовов · Ошибок вызовов — {errors(r).length}
      </p>
      {accepted && errors(r).some((t) => t.tool === accepted.tool) && (
        <p className="recovered">
          Вердикт принят после исправления
          {accepted.elapsed_ms != null ? " · " + sec(accepted.elapsed_ms + accepted.duration_ms) : ""}
        </p>
      )}
      {validations(r).length > 0 && (
        <p className="bad">
          Валидация ·{" "}
          {validations(r)
            .map((v) => code[v.status] ?? v.status)
            .join(" / ")}
        </p>
      )}
      {tools(r).some((t) => t.elapsed_ms == null) && (
        <p>
          Для ранних запусков вызовы без времени перечислены после шагов модели. Порядок кодов валидации не
          устанавливает связь с конкретным вызовом.
        </p>
      )}
      {visible.length === 0 && <p>Нет записей для отображения</p>}
      {visible.map((t, i) => (
        <div className="event" key={i}>
          <button
            className={(t.status === "error" ? "error " : "") + (t.tool.startsWith("Шаг") ? "model" : "")}
            onClick={() => setSelected(selected === i ? null : i)}
            aria-expanded={selected === i}
          >
            <span>
              {t.status === "error" ? "× " : ""}
              {label(t.tool)}
            </span>
            <div>
              {t.elapsed_ms != null && max > 0 && (
                <i
                  style={{
                    left: (100 * t.elapsed_ms) / max + "%",
                    width: (100 * (t.duration_ms ?? 0)) / max + "%",
                  }}
                />
              )}
            </div>
            <span>
              {t.duration_ms == null
                ? "—"
                : t.duration_ms < 1000
                  ? num(t.duration_ms, 0) + " мс"
                  : sec(t.duration_ms)}
            </span>
            <ChevronRight size={15} />
          </button>
          {selected === i && (
            <div className="eventinfo">
              <b>
                {{ error: "Ошибка", completed: "Завершено", running: "Выполняется" }[t.status] ?? t.status}{" "}
                {t.status === "error" && !t.error_code && "· Причина вызова не записана"}{" "}
                {t.error_code && "· " + (code[t.error_code] ?? t.error_code)}
              </b>
              {t.elapsed_ms != null && " · Старт +" + num(t.elapsed_ms, 0) + " мс"}
              <br />
              <code>{[t.path, t.query, t.skill].filter(Boolean).join(" · ")}</code>
              {next && (
                <p>
                  Следующий вызов этого инструмента · {next.status === "completed" ? "успешно" : "ошибка"}{" "}
                  {next.elapsed_ms != null && "на " + sec(next.elapsed_ms)}
                </p>
              )}
            </div>
          )}
        </div>
      ))}
    </>
  )
}
function App() {
  const [idx, setIdx] = useState(paired && location.hash !== "#before" ? 1 : 0),
    [view, setView] = useState(() => {
      const name = location.hash.slice(1)
      if (name === "projects" && series[0].stats.series.scoring === "direction") return name
      return ["tools", "details"].includes(name) ? name : "journal"
    }),
    [role, setRole] = useState(paired && ["","#compare"].includes(location.hash) ? "compare" : ["#usage","#engineering"].includes(location.hash) ? location.hash.slice(1) : "product"),
    [slice, setSlice] = useState(""),
    [filter, setFilter] = useState("all"),
    [modal, setModal] = useState(null)
  const source = series[idx]
  const cut = source.slices.find(c => c.dimension + ":" + c.value === slice)
  const s = cut ? { stats: cut.stats, rows: cut.indices.map(i => source.rows[i]), limits:source.limits } : source
  const { stats:m, rows } = source
  const end = rows
    .flatMap((r) => [r.started.at, r.terminal?.at, r.evaluated?.at])
    .filter(Boolean)
    .sort()
    .at(-1)
  useEffect(() => {
    const syncTab = () => {
      const tab = location.hash.slice(1)
      if (["usage", "engineering", "product"].includes(tab) || (paired && tab === "compare")) setRole(tab)
    }
    window.addEventListener("hashchange", syncTab)
    if (role !== "compare" && location.hash === "#" + view) {
      document.querySelector(".views").scrollIntoView()
    }
    return () => window.removeEventListener("hashchange", syncTab)
  }, [])
  function changeView(name) {
    setView(name)
    history.replaceState(null, "", "#" + name)
  }
  function select(k) {
    setFilter(k)
    changeView("journal")
    requestAnimationFrame(() => document.querySelector(".views").scrollIntoView())
  }
  function changeRole(name) {
    setRole(name)
    history.replaceState(null, "", "#" + name)
  }
  function changeSlice(name) {
    setSlice(name)
    setFilter("all")
  }
  function choose(i) {
    setSlice("")
    setView("journal")
    changeRole(role)
    setIdx(i)
    setFilter("all")
  }
  return (
    <>
      <nav>
        <div>
          <b>
            <GitPullRequest size={22} /> ArchReview
          </b>
          <span>Мониторинг</span>
          {rows.every(r => r.source) && <a href="./index.html">Отчёт</a>}
          <button onClick={() => setModal("guide")}>
            <BookOpen size={16} /> Методика
          </button>
          <button onClick={() => download(rows)}>
            <ArrowDownToLine size={16} /> JSONL
          </button>
        </div>
      </nav>
      <main>
        <div className="head">
          <div>
            <h1>Архитектурное ревью</h1>
            {rows.every(r => r.source) &&
              <p><b>{m.cases} реальных PR</b> из {new Set(rows.map(r => r.started.case.repository)).size} проектов с открытым кодом на GitHub</p>}
          </div>
          {role !== "compare" && series.length > 1 && <label>
            <Activity size={17} />
            <select value={idx} aria-label="Серия" onChange={(e) => choose(+e.target.value)}>
              {series.map((item, i) => (
                <option key={i} value={i}>
                  {paired ? (i ? "После · " : "До · ") + item.stats.series.service_sha.slice(0,7) : cohort(item) + " · " + item.stats.series.series + " (" + item.rows.length + ")"}
                </option>
              ))}
            </select>
          </label>}
        </div>
        {!rows.every(r => r.source) && <p>
          {m.series.scoring === "direction" ? "Репозиториев · " + new Set(rows.map(r => r.started.case.repository)).size : title(s)} ·{" "}
          {s.rows.every((r) => r.started.case.project_skill === null)
            ? "Исходные PR"
            : "Синтетические изменения"}{" "}
          · {m.provisional ? "Предварительная разметка" : "Разметка проверена"}
        </p>}
        {!paired && series.length > 1 && <History key={idx} choose={choose} />}
        <div className="toolbar">
          <div className="roles" role="group" aria-label="Показатели">
            {paired && <button aria-pressed={role === "compare"} onClick={() => changeRole("compare")}><Activity size={16}/>До и после</button>}
            <button aria-pressed={role === "product"} onClick={() => changeRole("product")}><ChartNoAxesColumn size={16}/>Продукт</button>
            <button aria-pressed={role === "engineering"} onClick={() => changeRole("engineering")}><Cpu size={16}/>Инженер</button>
            <button aria-pressed={role === "usage"} onClick={() => changeRole("usage")}><Timer size={16}/>Токены и время</button>
          </div>
          {role !== "compare" && <SlicePicker source={source} slice={slice} change={changeSlice}/>}
        </div>
        {role === "compare" ? <Reliability before={series[0]} after={series[1]} open={setModal}/> : <Summary key={idx + ":" + slice} wallMs={cut ? null : Date.parse(end) - Date.parse(rows[0].started.at)}
          {...{ s, open: setModal, filter, select, view, changeView, role }} />}
      </main>
      {modal && (
        <Modal compact={modal === "failures"} close={() => setModal(null)}>
          {modal === "failures" ? <FailureHelp s={s} /> : modal === "guide" ? (
            <article>
              <h1>Как читать отчёт</h1>
              {m.series.scoring === "direction" ? <>
                <p>Каждый PR проверяется один раз в каждой серии. Лимит агента — {m.series.timeout_s - 60} секунд, контейнера — {m.series.timeout_s} секунд. В эталоне introduced_violation означает новое нарушение,
                fixed — исправление, preserved — сохранение правила. Для двух последних ожидаем no_findings.</p>
                <h2>Качество</h2>
                <p>Доля совпадений считается по всем запущенным PR. Сигнал — любое замечание на PR с новым нарушением.
                Совпадение причины требует отдельной проверки. Ложные тревоги считаем среди PR без нового нарушения,
                получивших однозначный ответ. Сбои остаются в знаменателе основной метрики.</p>
                <p>Если всегда отвечать «чисто», совпадений было бы {rows.filter(r => !r.started.case.has_violation).length} из {rows.length}.
                Тогда все новые нарушения остались бы без замечаний. Пока архитектору стоит проверять каждый PR.</p>
              </> : <>
              <p>
                Снимок запусков OpenCode Go. Контроль повторяет знакомые синтетические изменения PingTower и
                UnitKeeper. В зачёт первого запуска идут и ревью, где пришлось исправить отправку вердикта.
                Выберите серию вверху. В каждом файле одна версия агента. Пилотные запуски отделены. Разметка
                предварительная. uk-001 и uk-004 использованы при настройке инструкций.
              </p>
              <h2>Качество</h2>
              <p>
                Берём первые попытки внутри серии для всех запущенных кейсов. Верное решение требует точного совпадения всех
                правил, файлов и строк без дополнительных находок либо подтверждённого чистого ответа. Сбой и
                пропуск не засчитываются. Обнаружение требует хотя бы одного совпадения среди положительных
                кейсов. Ложные тревоги считаем только среди чистых кейсов с однозначным решением. Прочерк
                означает отсутствие данных. Сигнал — любой вердикт с находками на кейсе с нарушением.
                Совпадение вердикта учитывает только наличие или отсутствие нарушений на первом запуске.
                Запрос контекста, пропуск и сбой не дают совпадения.
              </p>
              </>}
              <h2>Срезы и ресурсы</h2>
              <p>Выбор среза меняет графики, показатели и журнал. Фильтр внутри журнала меняет только его строки.
                JSONL всегда содержит текущую серию целиком. Доли по исходам нужны для диагностики.
                Для оценки качества выберите все проверки либо отдельный проект или тип изменения.</p>
              <p>Вход складывается из чтения из кеша, записи в кеш и остальных входных токенов.
                Выход включает ответ модели и рассуждения. Учитываем только записанные токены.
                Сумма времени ревью включает одновременно выполнявшиеся проверки. В первой серии время LLM оценено по шагам. Во второй записаны начало запроса и конец потока SDK. Для сравнения версий используйте полное время ревью.</p>
              <h2>Время и ошибки</h2>
              <p>
                Медиана по успешным полным ревью, без подготовки репозитория. График показывает все попытки.
                Сбои считаем среди завершённых попыток. Повтор вызова инструмента внутри одного ревью не
                создаёт ещё одну попытку.
              </p>
              <h2>Пример разбора</h2>
              {m.series.scoring === "direction" ? <p>
                Нажмите на причину сбоя в блоке «Технические сбои». Выберите попытку в журнале.
                Сравните время, последний шаг модели и отправки результата с лимитами агента.
              </p> : <p>
                В пилоте e7d506d откройте uk-004. Через 180 с агент прерван без вердикта. Сравните вызовы
                поиска с тем же кейсом в следующем пилоте. В серии PingTower сервис не проверяет PlantUML
                через AACT. Сравнение разных проектов не измеряет эффект версии.
              </p>}
              <p>
                Кнопка JSONL выгружает журнал. Свяжите события по <code>attempt_id</code>.
                В отчёте приведены формулы и пример проверки.
              </p>
            </article>
          ) : (
            <Trace
              s={series.find(item => item.rows.includes(modal))}
              key={key(modal)}
              r={modal}
              open={(r) => {
                setModal(r)
                document.querySelector("dialog").scrollTop = 0
              }}
            />
          )}
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById("root")).render(<App />)
