import React, { useState, useRef, useEffect } from "react"
import { createRoot } from "react-dom/client"
import {
  Layers,
  ArrowUpRight,
  X,
  ChevronRight,
  Timer,
  CircleCheck,
  CircleAlert,
  ScanSearch,
  Activity,
  ListFilter,
  Clock3,
  BookOpen,
  ArrowDownToLine,
} from "lucide-react"

const series = JSON.parse(document.getElementById("data").textContent)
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
  findings: "Нарушение",
  no_findings: "Чисто",
  needs_context: "Нужен контекст",
  skipped: "Пропуск",
  failed: "Сбой",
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
  mixed_mechanical: "Смешение классов",
  missing_class: "Пропущен класс",
  unknown_rule: "Неизвестное правило",
  selection: "Выбор правил",
  citation: "Цитата",
  verdict: "Вердикт",
  invalid_input: "Формат ввода",
  timeout: "Таймаут",
  unclassified: "Без кода",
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
const label = (t) => (t === "result_submit_result" ? "Отправка вердикта" : t)
const status = (r) =>
  result(r).error
    ? "Сбой"
    : !r.terminal
      ? "Без завершения"
      : !r.evaluated
        ? "Без оценки"
        : r.evaluated.correct
          ? r.evaluated.direction ? "Совпало направление" : "Верно"
          : "Проверить"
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

function Modal({ close, children }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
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
  const limit = rows[0].started.config.timeout_s - 60
  const numbered = rows.some(r => id(r).length > 10)
  const max = Math.max(limit, ...rows.map((r) => (result(r).duration_ms ?? 0) / 1000))
  const longest = Math.max(...rows.map((r) => result(r).duration_ms ?? 0))
  return (
    <section className="chart">
      <div className="flex">
        <h2>Время ревью</h2>
        <span>секунды</span>
      </div>
      <div className="plot-scroll">
        <div className="plot" style={{ minWidth: rows.length * 30 }}>
          {[0, 1, 2, 3].map((n) => (
            <div className="line" key={n} style={{ bottom: (n * 100) / 3 + "%" }}>
              <span>{num((max * n) / 3, 0)}</span>
            </div>
          ))}
          {rows.map((r, i) => {
            const ms = result(r).duration_ms
            return (
              <button key={key(r)} aria-label={id(r) + " · " + sec(ms)} title={id(r) + " · " + sec(ms)} onClick={() => open(r)}>
                <i
                  className={result(r).error ? "red" : ms === longest ? "peak" : ""}
                  style={{ height: (ms ?? 0) / 10 / max + "%" }}
                >
                  <b>{ms == null ? "—" : num(ms / 1000, 0)}</b>
                </i>
                <small>{numbered ? "№ " + (i + 1) : id(r)}</small>
              </button>
            )
          })}
        </div>
      </div>
      <div className="note">
        <Timer size={16} />
        Лимит агента {limit} с, контейнера {rows[0].started.config.timeout_s} с · Оранжевый — сбой. {numbered && "Номер по порядку запуска."} Нажмите для разбора.
      </div>
    </section>
  )
}

function Summary({ s, open, filter, select }) {
  const { stats: m, rows } = s
  const direction = m.series.scoring === "direction"
  const detection = direction ? m.positive_alerts : m.detection
  const decided = rows.filter(r => ["findings", "no_findings"].includes(result(r).verdict?.status))
  const clean = rows.filter(r => !r.started.case.has_violation).length
  const issues = rows.filter(problem)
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
  const failed = rows.filter((r) => result(r).error)
  const corporateOnly = rows.every((r) => r.started.case.project_skill === null)
  return (
    <>
      <div className="kpis">
        {[
          [
            CircleCheck,
            direction ? "Совпало направление" : "Точное совпадение",
            hasGrades(s) ? rate(m.first_correct) : "—",
            hasGrades(s) ? ratio(m.first_correct) + " · первый запуск" : "Нет оценок",
          ],
          [
            ScanSearch,
            direction ? "Сигнал на нарушениях" : "Совпало нарушение",
            hasGrades(s) ? rate(detection) : "—",
            hasGrades(s) ? ratio(detection) + " · цель 100%" : "Нет оценок",
          ],
          [CircleAlert, "Ложные тревоги", rate(m.false_alarm), ratio(m.false_alarm) + " чистых с решением"],
          [
            Clock3,
            "Медиана ревью",
            m.median_seconds.total == null ? "—" : num(m.median_seconds.total) + " с",
            "Успешные полные ревью",
          ],
        ].map(([Icon, k, v, d]) => (
          <section key={k}>
            <div>
              <Icon size={17} />
              {k}
            </div>
            <strong>{v}</strong>
            <span>{d}</span>
          </section>
        ))}
      </div>
      <section className="agreement">
        {direction ? (
          <>
            <b>Есть решение · {decided.length} из {rows.length}</b>
            <span>Совпало среди решений · {decided.filter(r => r.evaluated?.correct).length} из {decided.length}</span>
            <span>Если всегда отвечать «чисто» · {clean} из {rows.length} совпадений</span>
          </>
        ) : <><b>Совпал вердикт · {hasGrades(s) ? ratio(m.verdict_agreement) : "—"}</b>
        <span>Сигнал на кейсах с нарушением · {hasGrades(s) ? ratio(m.positive_alerts) : "—"}</span></>}
        <Comparison s={s} />
        {direction && (
          <p>Запущено {m.cases} из {m.series.partition_size}. Оценивается только наличие новых нарушений.
            Причину нужно сверить отдельно. Для fixed и preserved ожидается no_findings.
            Рекомендуем ручную проверку всех PR. Расхождения с эталоном видны только при тестировании.</p>
        )}
        {corporateOnly && !direction && (
          <p>
            Только корпоративные правила. Для нарушений эталон требует проектные ID, которых нет у агента. Совпадение вердикта
            «есть нарушение / чисто» не гарантирует, что найдено именно ожидаемое нарушение. Проверьте
            обоснование в трейсе.
          </p>
        )}
      </section>
      <div className="panels">
        <Latency rows={rows} open={open} />
        <section className="issues">
          <h2>Где нужен разбор</h2>
          <button onClick={() => select("review")}>
            <span>Сбой или расхождение с эталоном</span>
            <b>
              {issues.length} из {rows.length}
            </b>
            <ChevronRight />
          </button>
          <button onClick={() => select("failed")}>
            <span>Технические сбои · цель 0</span>
            <b>
              {ratio(m.failures)} · {rate(m.failures)}
            </b>
            <ChevronRight />
          </button>
          {counts(failed.map((r) => result(r).error)).map(([k, v]) => (
            <button className="bad" key={k} onClick={() => select("failure:" + k)}>
              <span>{code[k] ?? k}</span><b>{v}</b><ChevronRight />
            </button>
          ))}
          <button onClick={() => select("repeated")}>
            <span>Повтор отправки внутри ревью</span>
            <b>
              {rows.filter(repeated).length} из {rows.length}
            </b>
            <ChevronRight />
          </button>
          <button onClick={() => select("tools")}>
            <span>Ошибки инструментов</span>
            <b>
              {calls.length} в {err.length} ревью
            </b>
            <ChevronRight />
          </button>
          <div className="breakdown">
            {counts(calls.map((t) => t.tool)).map(([k, v]) => (
              <button key={k} onClick={() => select(k)}>
                <span>{label(k)}</span>
                <div>
                  <i style={{ width: (100 * v) / calls.length + "%" }} />
                </div>
                <b>{v}</b>
              </button>
            ))}
            {!calls.length && <span>Ошибок вызовов не зарегистрировано</span>}
          </div>
          {detailed.length > 0 && (
            <p>Отказы отправки · {detailed.map(([k, v]) => (code[k] ?? k) + " " + v).join(" · ")}</p>
          )}
        </section>
      </div>
      <Journal {...{ rows, filter, select, open }} />
      <details>
        <summary>Отбор, нагрузка и инструменты</summary>
        <div className="details">
          <p>
            Полное ревью <b>{ratio(m.full_review)}</b> · Пропуск при отборе <b>{ratio(m.missed_at_route)}</b>{" "}
            (цель 0) · Запросы контекста <b>{ratio(m.needs_context)}</b> · Чистые без решения{" "}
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
            Токены по доступным записям ·{" "}
            {["input", "output", "reasoning", "cacheRead"]
              .map((k) => k + " " + num(rows.reduce((n, r) => n + (result(r).usage?.tokens?.[k] ?? 0), 0)))
              .join(" · ")}{" "}
            · покрытие {rows.filter((r) => result(r).usage?.tokens).length}/{rows.length}
          </p>
          <p>
            Оценка SDK за {direction ? "совпадение направления" : "верное решение"}{" "}
            {m.sdk_usd_per_solved == null ? "недоступна" : num(m.sdk_usd_per_solved, 5) + " USD"} · покрытие{" "}
            {ratio(m.cost_coverage)}. Фактическое списание по подписке неизвестно.
          </p>
        </div>
      </details>
    </>
  )
}
function Journal({ rows, filter, select, open }) {
  const options = {
    all: "Все попытки",
    review: "Без подтверждения верности",
    repeated: "Повтор отправки",
    failed: "Технический сбой",
    ...Object.fromEntries(rows.filter((r) => result(r).error).map((r) => {
      const k = result(r).error
      return ["failure:" + k, code[k] ?? k]
    })),
    tools: "Ошибки инструментов",
    ...Object.fromEntries(rows.flatMap(errors).map((t) => [t.tool, label(t.tool)])),
  }
  const shown = rows.filter(
    (r) =>
      filter === "all" ||
      filter === "failure:" + result(r).error ||
      (filter === "repeated"
        ? repeated(r)
        : filter === "review"
          ? problem(r)
          : filter === "failed"
            ? result(r).error
            : errors(r).some((t) => filter === "tools" || t.tool === filter)),
  )
  return (
    <section id="journal">
      <div className="flex">
        <h2>
          Журнал ревью <span>{shown.length}</span>
        </h2>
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
              {["Кейс", "Старт, МСК", "Эталон", "Вердикт", "Оценка", "Время", "Ошибки вызовов", ""].map(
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
                  <button className="link">
                    {id(r)}
                    {r.started.attempt > 1 ? " #" + r.started.attempt : ""}
                  </button>
                </td>
                <td>{time(r.started.at)}</td>
                <td>{r.started.case.has_violation ? "Нарушение" : "Чисто"}</td>
                <td>{verdict[result(r).verdict?.status ?? result(r).outcome] ?? "—"}</td>
                <td>
                  <b className={"tag " + (problem(r) ? "warn" : "")}>{status(r)}</b>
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
    if (t.status.startsWith("retry_"))
      spans.push({ ...t, tool: "Повтор SDK", error_code: t.status, status: "error" })
  }
  if (began != null) spans.push({ tool: "Шаг модели " + ++step, elapsed_ms: began, status: "Прерван" })
  return [...spans, ...tools(r)].sort((a, b) => (a.elapsed_ms ?? Infinity) - (b.elapsed_ms ?? Infinity))
}

function Trace({ r, open }) {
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
      {x.error && (
        <p className="alert">
          {x.stage} · {code[x.error] ?? x.error} · {x.error}
          {x.trace?.length > 0 && <> · Завершено шагов модели {x.trace.filter(t => t.status === "step.ended").length}
            {" · "}Отправок вердикта {tools(r).filter(t => t.tool === "result_submit_result").length}</>}
        </p>
      )}
      <div className="stages">
        {Object.entries(x.stages_ms ?? {}).map(([k, v]) => (
          <div key={k}>
            <span>{{ route: "Отбор", aact: "AACT", policy: "Правила", agent: "Агент" }[k]}</span>
            <b>{v < 1000 ? num(v, 0) + " мс" : sec(v)}</b>
          </div>
        ))}
      </div>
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
          <summary>Эталон, версии и расход токенов</summary>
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
            <p>
              {x.usage?.tokens
                ? Object.entries(x.usage.tokens)
                    .map(([k, v]) => k + " " + num(v))
                    .join(" · ")
                : "Нет данных о токенах"}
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
  const [idx, setIdx] = useState(0),
    [filter, setFilter] = useState("all"),
    [modal, setModal] = useState(null)
  const s = series[idx],
    m = s.stats,
    rows = s.rows
  const end = rows
    .flatMap((r) => [r.started.at, r.terminal?.at, r.evaluated?.at])
    .filter(Boolean)
    .sort()
    .at(-1)
  function select(k) {
    setFilter(k)
    document.getElementById("journal").scrollIntoView({ block: "nearest" })
  }
  function choose(i) {
    setIdx(i)
    setFilter("all")
  }
  return (
    <>
      <nav>
        <div>
          <b>
            <Layers size={23} /> ArchReview
          </b>
          <span>Мониторинг</span>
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
            <h1>Качество ревью</h1>
            <span>
              {time(rows[0].started.at, true)} —{" "}
              {time(end, end.slice(0, 10) !== rows[0].started.at.slice(0, 10))} МСК · Кейсы {m.cases} ·
              Попытки {m.attempts}
            </span>
          </div>
          <label>
            <Activity size={17} />
            <select value={idx} aria-label="Серия" onChange={(e) => choose(+e.target.value)}>
              {series.map((item, i) => (
                <option key={i} value={i}>
                  {cohort(item)} · {item.stats.series.series} ({item.rows.length})
                </option>
              ))}
            </select>
          </label>
        </div>
        {rows.every(r => r.source) ? (
          <p>
            <b>Все кейсы — реальные PR из {new Set(rows.map(r => r.started.case.repository)).size} open-source репозиториев GitHub.</b>{" "}
            Ссылки на PR и проверенные изменения есть в каждой записи журнала. Разметка предварительная.
          </p>
        ) : <p>
          {m.series.scoring === "direction" ? "Репозиториев · " + new Set(rows.map(r => r.started.case.repository)).size : title(s)} ·{" "}
          {s.rows.every((r) => r.started.case.project_skill === null)
            ? "Исходные PR"
            : "Синтетические изменения"}{" "}
          · {m.provisional ? "Предварительная разметка" : "Разметка проверена"}
        </p>}
        {series.length > 1 && <History key={idx} choose={choose} />}
        <Summary {...{ s, open: setModal, filter, select }} />
        <footer>
          {m.series.model} · {m.series.series} ·{" "}
          {m.provisional ? "Предварительная разметка" : "Разметка проверена"} · Последнее событие{" "}
          {time(end, true)} МСК
        </footer>
      </main>
      {modal && (
        <Modal close={() => setModal(null)}>
          {modal === "guide" ? (
            <article>
              <h1>Как читать отчёт</h1>
              {m.series.scoring === "direction" ? <>
                <p>Каждый PR проверяется один раз. В эталоне introduced_violation означает новое нарушение,
                fixed — исправление, preserved — сохранение правила. Для двух последних ожидаем no_findings.</p>
                <h2>Качество</h2>
                <p>Доля совпадений считается по всем запущенным PR. Сигнал — любое замечание на PR с новым нарушением.
                Совпадение причины требует отдельной проверки. Ложные тревоги считаем среди PR без нового нарушения,
                получивших однозначный ответ. Сбои остаются в знаменателе основной метрики.</p>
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
              <h2>Время и ошибки</h2>
              <p>
                Медиана по успешным полным ревью, без подготовки репозитория. График показывает все попытки.
                Сбои считаем среди завершённых попыток. Повтор вызова инструмента внутри одного ревью не
                создаёт ещё одну попытку.
              </p>
              <h2>Пример разбора</h2>
              {m.series.scoring === "direction" ? <p>
                Нажмите на причину сбоя в блоке «Где нужен разбор». Выберите попытку в журнале.
                Сравните время, последний шаг модели и отправки результата с лимитами агента.
              </p> : <p>
                В пилоте e7d506d откройте uk-004. Через 180 с агент прерван без вердикта. Сравните вызовы
                поиска с тем же кейсом в следующем пилоте. В серии PingTower сервис не проверяет PlantUML
                через AACT. Сравнение разных проектов не измеряет эффект версии.
              </p>}
              <p>
                Кнопка JSONL выгружает события выбранной серии. В archbench доступны повторные расчёты через{" "}
                <code>archbench product --report --journal файл.jsonl</code>.
              </p>
            </article>
          ) : (
            <Trace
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
