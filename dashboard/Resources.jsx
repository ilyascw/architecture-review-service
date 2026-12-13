import React, { useState } from "react"
import { timing, usage } from "./usage"

const num = (value, digits = 0) => value.toLocaleString("ru", { maximumFractionDigits: digits })
const percent = (n, total) => total ? num(100 * n / total, 1) + "%" : "—"
function duration(ms) {
  if (ms < 1000) return num(ms, 1) + " мс"
  if (ms < 60000) return num(ms / 1000, 2) + " с"
  const seconds = Math.round(ms / 1000)
  return (seconds >= 3600 ? Math.floor(seconds / 3600) + " ч " : "") +
    Math.floor(seconds / 60) % 60 + " мин " + seconds % 60 + " с"
}
const palette = {
  cacheRead: "#067d69", input: "#8dcdb9", cacheWrite: "#b76b29",
  reasoning: "#7154b5", output: "#bca9ee",
  model: "#316898", tool: "#cc6826", rest: "#b2c3cf",
}
const parts = [
  ["model", "Шаги LLM · оценка"],
  ["tool", "Инструменты"],
  ["rest", "Остальное время"],
]

function Ring({ title, items, total, counts, caption }) {
  let offset = 0
  return <section className="token-group">
    <div className="flex"><h2>{title}</h2><b>{num(total)}</b></div>
    <div className="ring-row">
      <div className="ring" aria-hidden="true">
        <svg viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="44" stroke="#e6ece9" />
          {items.map(([key]) => {
            if (!counts[key]) return null
            const width = 100 * counts[key] / total
            const start = offset
            offset += width
            return <circle key={key} cx="50" cy="50" r="44" stroke={palette[key]} pathLength="100"
              strokeDasharray={width + " 100"} strokeDashoffset={-start}/>
          })}
        </svg>
        <div><strong>{percent(counts[items[0][0]], total)}</strong><small>{caption}</small></div>
      </div>
      <div className="token-values">{items.filter(([k]) => k !== "cacheWrite" || counts[k] > 0).map(([k, label]) =>
        <div key={k}><i style={{background:palette[k]}}/>{label}<b>{num(counts[k])}</b></div>
      )}</div>
    </div>
  </section>
}

function TimePlot({ rows, open }) {
  const [active, setActive] = useState(null)
  const entries = rows.map(row => ({ row, span: timing(row.terminal?.result ?? {}) }))
  const max = Math.max(1, ...entries.map(e => e.span?.total ?? 0))
  return <>
    <div className="timeplot" aria-label="Время по порядку запуска">
      {[0, .5, 1].map(p => <div key={p} className="line" style={{bottom: p*100+"%"}}>
        <span>{max < 1000 ? num(max*p,1) + " мс" : num(max*p/1000,1) + " с"}</span>
      </div>)}
      {entries.map(({row,span}) => {
        const name = row.started.case.case_id + (span
          ? " · " + duration(span.total) + " · Шаги LLM ≈ " + duration(span.model) + " · Инструменты " + duration(span.tool)
          : " · Нет данных")
        return <button key={row.started.attempt_id} aria-label={name} onClick={() => open(row)}
          onPointerEnter={() => setActive(name)} onPointerLeave={() => setActive(null)}
          onFocus={() => setActive(name)} onBlur={() => setActive(null)}>
          {span && parts.map(([k]) => span[k] > 0 && <i key={k} style={{height:span[k]/max*100+"%",background:palette[k]}}/>)}
        </button>
      })}
    </div>
    <div className="plot-info">{active ?? "По порядку запуска. Нажмите на столбец, чтобы открыть трейс."}</div>
  </>
}

export function Resources({ rows, open, compact = false, wallMs }) {
  const results = rows.map(r => r.terminal?.result ?? {})
  const { time, counts, input, output, recorded, timed, skipped, partial } = usage(results)
  const streams = results.some(r => r.trace?.some(t => t.status === "step.streamed"))
  const missing = rows.length - recorded - skipped
  return <section className={"resources" + (compact ? " mini" : "")}>
    <div className="resource-title">
      <h2>Токены {recorded > 0 && <b>{num(input + output)}</b>}</h2>
      {!compact && <span>Модель · <strong>{rows[0].started.config.model}</strong> · Данные по {recorded} из {rows.length} проверок</span>}
    </div>
    {recorded > 0 && <div className="rings">
      <Ring title="Вход" total={input} counts={counts} caption="из кеша"
        items={[["cacheRead","Из кеша"],["input","Без кеша"],["cacheWrite","Запись в кеш"]]} />
      <Ring title="Выход" total={output} counts={counts} caption="на анализ"
        items={[["reasoning","Рассуждения"],["output","Ответ модели"]]} />
    </div>}
    {compact && !recorded ? <p>{skipped ? "Модель не запускалась." : "Расход токенов не записан."}</p>
      : <div className="coverage">
        {skipped > 0 && <span>Без запуска модели · {skipped}</span>}
        {missing > 0 && <span>Расход неизвестен · {missing}</span>}
        {partial > 0 && <span>Возможен неполный учёт при таймауте · {partial}</span>}
      </div>}
    {!!timed && <>
      <div className="resource-title">
        <h2>{compact ? "Время ревью" : "Сумма по PR"} <b>{duration(time.total)}</b></h2>
        {!compact && <span>{wallMs != null && <>Весь прогон · {duration(wallMs)}{"  /  "}</>}В среднем · {duration(time.total/timed)}</span>}
      </div>
      <div className="time-strip" aria-hidden="true">
        {parts.map(([k]) => <i key={k} style={{flex:time[k],background:palette[k]}}/>)}
      </div>
      <div className="time-key">
        {parts.map(([k,label]) => <div key={k}>
          <i style={{background:palette[k]}}/>{label}<b>{duration(time[k])}</b>
          <span>{percent(time[k],time.total)}</span>
        </div>)}
      </div>
      {!compact && <TimePlot rows={rows} open={open}/>}
      <p className="resource-note">{streams ? "Время LLM — от начала запроса до конца потока SDK, включая ожидание ответа." : "Время LLM оцениваем по завершённым шагам SDK."} Пересечение с инструментами ({duration(time.overlap)}) учтено только во времени инструментов.
        Параллельные вызовы внутри ревью учтены один раз. Ожидание между шагами, подготовка и незавершённые интервалы входят в остаток.</p>
    </>}
  </section>
}

export function ToolChart({ stats, select, label }) {
  const groups = Object.entries(stats.tools).sort(([,a],[,b]) => b.denominator - a.denominator)
  return <section className="tool-chart">
    <div className="flex"><h2>Вызовы инструментов</h2><span>Ошибки / все</span></div>
    {groups.map(([k,v]) => {
      const failed = v.denominator - v.numerator
      return <button key={k} disabled={!failed} onClick={() => select(k)}>
        <span>{label(k)}</span>
        <div><i style={{width:100*failed/v.denominator+"%"}}/></div>
        <b>{failed} / {v.denominator}</b>
      </button>
    })}
    <p className="plot-info">{groups.length
      ? "Полоса показывает долю ошибок. Выберите инструмент, чтобы найти их в журнале."
      : "Нет завершённых вызовов инструментов."}</p>
  </section>
}
