import React, { useState } from "react"
import { usage } from "./usage"

const result = r => r.terminal.result
const trace = r => result(r).trace ?? []
const warned = r => trace(r).some(t => ["warning.steps","warning.time"].includes(t.status))
const delivered = r => trace(r).some(t => t.status === "warning.delivered")
const submitted = r => trace(r).some(t => t.tool === "result_submit_result")
const decided = r => ["findings","no_findings"].includes(result(r).verdict?.status)
const correct = r => r.evaluated.correct
const violation = r => r.evaluated.direction === "introduced_violation"
const alarm = r => result(r).verdict?.status === "findings"
const num = n => n == null ? "—" : n.toLocaleString("ru", {maximumFractionDigits:1})
function median(values) {
  const a = values.sort((x,y) => x-y), m = Math.floor(a.length/2)
  return !a.length ? null : a.length%2 ? a[m] : (a[m-1]+a[m])/2
}
const outcome = r => ({
  verdict_missing:"Шаги", agent_deadline_exceeded:"Таймаут", invalid_source_revision_or_diff:"Размер diff",
  needs_context:"Нужен контекст", findings:violation(r) ? "Есть сигнал" : "Ложная тревога",
  no_findings:violation(r) ? "Пропуск" : "Чисто",
})[result(r).error ?? result(r).verdict?.status] ?? "Без решения"

export function Reliability({ before, after, open }) {
  const [filter, setFilter] = useState(0)
  const pairs = after.rows.map(b => [before.rows.find(a => a.started.case.case_id === b.started.case.case_id), b])
  const groups = [
    ["Все PR", () => true],
    ["Появилось решение", ([a,b]) => !decided(a) && decided(b)],
    ["Потеряли решение", ([a,b]) => decided(a) && !decided(b)],
    ["Было верно, стало хуже", ([a,b]) => correct(a) && !correct(b)],
    ["С предупреждением", ([,b]) => warned(b)],
    ["Сбой в обеих версиях", ([a,b]) => result(a).error && result(b).error],
  ]
  const count = predicate => rows => rows.filter(predicate).length
  const stats = [
    ["Однозначное решение",count(decided),1],
    ["Технический сбой",count(r => result(r).error),-1],
    ["Исчерпаны шаги",count(r => result(r).error === "verdict_missing"),-1],
    ["Истекло время",count(r => result(r).error === "agent_deadline_exceeded"),-1],
    ["Запрошен контекст",count(r => result(r).verdict?.status === "needs_context"),0],
    ["Без попытки отправки¹",count(r => result(r).stage === "agent" && !submitted(r)),-1],
    ["Отказы валидатора",rows => rows.flatMap(trace).filter(t => t.tool === "validation").length,-1],
    ["Совпадение с эталоном",count(correct),1],
    ["Сигнал на нарушении",count(r => violation(r) && alarm(r)),1],
    ["Ложная тревога",count(r => !violation(r) && alarm(r)),-1],
    ["Ошибочно признан чистым",count(r => violation(r) && result(r).verdict?.status === "no_findings"),-1],
    ["Время ревью, медиана, с",rows => median(rows.map(r => result(r).duration_ms/1000)),0],
  ]
  const comparable = pairs.filter(pair => pair.every(r => result(r).usage?.tokens && !result(r).error))
  const seen = after.rows.filter(delivered)
  const runs = [before,after]
  return <section className="reliability">
    <h2>Что изменилось на тех же {pairs.length} PR</h2>
    <p>Вторая версия просит завершить поиск, когда остаётся три шага или минута. Лимиты прежние — 24 шага и 360 секунд. По одной попытке на версию.</p>
    <div className="pair-grid">
      <div>
        <table><thead><tr><th>Показатель</th><th>До</th><th>После</th><th>Разница</th></tr></thead>
          <tbody>{stats.map(([name,fn,sign]) => {
            const [a,b] = runs.map(s => fn(s.rows)), diff = b-a
            return <tr key={name}><td>{name}</td><td>{num(a)}</td><td><b>{num(b)}</b></td>
              <td className={diff*sign > 0 ? "gain" : diff*sign < 0 ? "loss" : ""}>{diff>0?"+":""}{num(diff)}</td></tr>
          })}</tbody>
        </table>
        <p>¹ Среди сбоев агента. Отказы по размеру diff исключены из этой строки.</p>
      </div>
      <div>
        <h3>После предупреждения</h3>
        {[[ "Отправлено",after.rows.filter(warned).length],["Доставлено",seen.length],
          ["Есть решение",seen.filter(decided).length],["Совпало с эталоном",seen.filter(correct).length]].map(([label,n]) =>
          <div className="funnel" key={label}><span>{label}</span><i style={{width:100*n/Math.max(1,after.rows.filter(warned).length)+"%"}}/><b>{n}</b></div>)}
        <p>Доставку подтверждает SDK. Результаты отдельных PR могут меняться и без правки. Это повторная проверка стабильности на знакомой выборке.</p>
        <h3>Расход токенов</h3>
        <table><thead><tr><th>Медианы · {comparable.length} пар</th><th>До</th><th>После</th></tr></thead>
        <tbody>{[["Вход без кеша","input"],["Чтение кеша","cacheRead"],["Запись в кеш","cacheWrite"],["Ответ","output"],["Рассуждения","reasoning"]].map(([label,key]) =>
          <tr key={key}><td>{label}</td>{[0,1].map(i => <td key={i}>{num(median(comparable.map(pair => result(pair[i]).usage.tokens[key])))}</td>)}</tr>)}</tbody></table>
        <p>Медианы по парам без сбоев с данными в обеих версиях. Всего записано, включая сбои, {runs.map(s => {
          const u=usage(s.rows.map(result))
          return num(u.input+u.output)+" ("+u.recorded+" PR)"
        }).join(" → ")}. При таймаутах данные могут быть неполными.</p>
      </div>
    </div>
    <h2>Сравнить трейсы</h2>
    <div className="pair-filters">{groups.map(([label,test],i) => <button key={label} aria-pressed={i===filter} onClick={()=>setFilter(i)}>{label} · {pairs.filter(test).length}</button>)}</div>
    <p>Нажмите на результат, чтобы открыть трейс нужной версии.</p>
    <table><thead><tr><th>Проект и PR</th><th>До</th><th>После</th><th>Предупреждение</th></tr></thead>
    <tbody>{pairs.filter(groups[filter][1]).map(([a,b]) => <tr key={b.started.case.case_id}>
      <td>{b.started.case.repository.split("/").at(-1)} #{b.source.pr_url.split("/").at(-1)}</td>
      {[a,b].map(r => <td key={r.started.attempt_id}><button className="link" onClick={()=>open(r)}>{outcome(r)} · {num(result(r).duration_ms/1000)} с</button></td>)}
      <td>{warned(b) ? (trace(b).some(t=>t.status==="warning.steps") ? "Шаги" : "Время") + (delivered(b) ? " ✓" : " · нет подтверждения") : "—"}</td>
    </tr>)}</tbody></table>
    {!pairs.some(groups[filter][1]) && <p>Таких PR нет.</p>}
  </section>
}
