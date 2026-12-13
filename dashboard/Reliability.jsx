import React, { useState } from "react"

const result = r => r.terminal.result
const trace = r => result(r).trace ?? []
const warned = r => trace(r).some(t => ["warning.steps","warning.time"].includes(t.status))
const delivered = r => trace(r).some(t => t.status === "warning.delivered")
const decided = r => ["findings","no_findings"].includes(result(r).verdict?.status)
const correct = r => r.evaluated.correct
const violation = r => r.evaluated.direction === "introduced_violation"
const alarm = r => result(r).verdict?.status === "findings"
const num = n => n == null ? "—" : n.toLocaleString("ru", {maximumFractionDigits:1})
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
    ["Решения", count(decided), 1],
    ["Технические сбои", count(r => result(r).error), -1],
    ["Верные решения", count(correct), 1],
    ["Ложные тревоги", count(r => !violation(r) && alarm(r)), -1],
  ]
  const runs = [before, after]
  return <section className="reliability">
    <h2>Меньше сбоев, больше ложных тревог</h2>
    <p>Повторили проверку {pairs.length} PR. Добавили напоминание агенту за три шага или минуту до лимита. В одном случае агент запросил контекст.</p>
    <div className="pair-grid">
        <table><thead><tr><th>Показатель</th><th>До</th><th>После</th><th>Разница</th></tr></thead>
          <tbody>{stats.map(([name,fn,sign]) => {
            const [a,b] = runs.map(s => fn(s.rows)), diff = b-a
            return <tr key={name}><td>{name}</td><td>{num(a)}</td><td><b>{num(b)}</b></td>
              <td className={diff*sign > 0 ? "gain" : diff*sign < 0 ? "loss" : ""}>{diff>0?"+":""}{num(diff)}</td></tr>
          })}</tbody>
        </table>
    </div>
    <details>
    <summary>Сравнить трейсы по PR</summary>
    <div className="pair-filters">{groups.map(([label,test],i) => <button key={label} aria-pressed={i===filter} onClick={()=>setFilter(i)}>{label} · {pairs.filter(test).length}</button>)}</div>
    <p>Нажмите на результат, чтобы открыть трейс нужной версии.</p>
    <table><thead><tr><th>Проект и PR</th><th>До</th><th>После</th><th>Предупреждение</th></tr></thead>
    <tbody>{pairs.filter(groups[filter][1]).map(([a,b]) => <tr key={b.started.case.case_id}>
      <td>{b.started.case.repository.split("/").at(-1)} #{b.source.pr_url.split("/").at(-1)}</td>
      {[a,b].map(r => <td key={r.started.attempt_id}><button className="link" onClick={()=>open(r)}>{outcome(r)} · {num(result(r).duration_ms/1000)} с</button></td>)}
      <td>{warned(b) ? (trace(b).some(t=>t.status==="warning.steps") ? "Шаги" : "Время") + (delivered(b) ? " ✓" : " · нет подтверждения") : "—"}</td>
    </tr>)}</tbody></table>
    {!pairs.some(groups[filter][1]) && <p>Таких PR нет.</p>}
    </details>
  </section>
}
