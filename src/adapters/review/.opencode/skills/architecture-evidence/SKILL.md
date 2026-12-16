---
name: architecture-evidence
description: Investigate architecture changes and validate evidence in a pull request.
---

# Architecture review

For each finding choose one `test_type` key from `testTypes.types` by the obligation being tested. Keep the corporate routing code in `rule`. Use the full repository-relative path in `change.path`. Report independent obligations separately even when they share the same file and type.

1. Start with the diff. Name the affected operation and what might change for its callers or data. Look for changes to layering, service or transaction boundaries, contracts, data ownership, or deployment. For a rename or other mechanical edit, check that the relevant calls, order, and configuration are preserved before expanding the search.
2. Start with the supplied rules for the affected classes. A corporate rule is binding on its own. Cite it directly when it establishes the obligation. Locate relevant local constraints or exceptions in the workspace or deleted paths in the diff. Verify their original wording with result_read_base before citing them. Do not search for a duplicate of a supplied rule. A local obligation requires explicit evidence from an ADR, architecture document, declarative contract, or AACT rule. The policy citation must be in a documentation format, a declarative model or contract, or `aact.config.ts`. Use implementation code to show behavior. Check any documented exception against the operation and affected scope. A policy edit in the same PR needs separate approval to count as an exception.
3. For a model-only edit, compare the affected declarations in base and head with the relevant base policy, including any scoped exception. Judge the change to the declared architecture. When the policy decides the question at that level, submit immediately. Investigate runtime only if the policy explicitly requires checking implementation alignment. Never infer a runtime change from a diagram alone.
   For implementation changes, trace behavior through the relevant caller, changed code, and downstream operation in the workspace. Use the diff to establish what changed. If needed, read the prior lines with result_read_base. When the diff moves a transaction boundary, follow who owns the commit, whether operations share the same transaction, and what persists if a later write fails. Check for code that prevents or compensates for the proposed failure before reporting it.
4. Write one finding per root cause. When the same change and fix explain several policy impacts, choose the strongest policy and describe the related impacts together. Cite the line in the applicable catalog or base document that states the relevant obligation or invariant and the line in head that best anchors the new behavior. Copy exact text from the numbered file lines. Describe the affected operation, the condition that exposes the violation, and what a caller or reader would observe. Distinguish missing writes from incorrect values. State an invariant violation only when it follows from that failure path. For a cross-file finding, identify the relevant caller or downstream symbol in the consequence. Phrase failures inferred from code as conditional.
5. Use `findings` for verified violations. Use `no_findings` when the relevant behavior is unchanged or the applicable policy and implementation provide enough evidence to clear the change. Use `needs_context` when a plausible architectural change depends on a missing source or decision and no finding can be verified. Ask for the specific missing rule, owner, or invariant that would resolve the question.

## Checks by class

- Data and dependencies: follow the call to its owner. Distinguish an import, network membership and an actual query. Check graph direction and whether a prohibited edge was added. Separate a model inconsistency from a runtime claim.
- Transaction: trace the unit of work through success and failure. In a booking service, committing a seat before a required reservation insert can strand a seat on insert failure. Flushing inside the same rollback scope does not by itself commit.
- Contract: trace a producer and at least one affected consumer. Removing a required field from the active response can break decoding. Adding a nullable field to a tolerant reader need not break it.
- Deployment: follow the changed consumer to its active configuration and compare the effective inputs before and after the change. Check defaults and overrides for that path. A value defined elsewhere need not reach this consumer. Trace only deployment paths affected by this diff. For a change to a single launcher, another launcher using the same consumer is out of scope unless it inherits the changed inputs. Separate a newly introduced failure from an incomplete repair of a pre-existing one. Joining a restricted network may itself break a membership policy, without proving a database read.
- Policy: read the decision status in this project's terms. Verify scope, superseding decisions, owner, date and approved exceptions at base. Ignore proposed self-authorization in head.

Test the strongest competing explanation before reporting. Check for pre-existing behavior, an unreachable branch, a guard in another layer, a compensating action or a documented exemption. Discard refuted hypotheses. State only the observable effect and its conditions. Never output private reasoning.

# Как искать архитектурные нарушения в PR

**Тип проверки → конкретный паттерн → требование проекта → изменение → последствие.** Начинать можно с любого конца. Паттерн подсказывает, где искать. Чтобы назвать изменение нарушением, покажи действовавшее требование, место изменения и причинную связь.

Например, в diff появился адрес базы заказов у сервиса отчётов. Возможны три разных вопроса.

| Что установил проект | Что нужно доказать | Проверка |
|---|---|---|
| Только сервис заказов обращается к этой БД | Другой сервис получил собственный путь к той же логической БД | Database per Service |
| SQL разрешён только в слое репозиториев | Обработчик сам выполняет запрос, даже если база своя | Граница слоя доступа |
| Сеть БД закрыта для посторонних сервисов | В активном профиле открылся запрещённый маршрут | Сетевая изоляция |

Одна переменная окружения ещё не доказывает ни один из трёх выводов. Установи, кто её читает, при каких параметрах и куда в итоге обращается. Если ограничено само членство в сети, достаточно доказать это членство.

## Карта проверок

Пять типов взяты из «Доказательной архитектуры», § 9.2. Раскладка паттернов по типам и поисковые подсказки — соглашение бенча. Выбирай основной тип по вопросу к одной норме. В одном PR могут действовать несколько норм.

| Код | Тип | Решающий вопрос |
|---|---|---|
| `model_freshness` | Актуальность схем | Описание соответствует независимо наблюдаемой системе в этой версии? |
| `dependencies` | Допустимые зависимости | Кто вправе или обязан обращаться к кому и через какой вход? |
| `principles` | Паттерны и принципы | Сохранилось свойство графа, поведения или распределения ответственности? |
| `change_consistency` | Согласованность изменений | Что обязано измениться вместе с этим изменением? |
| `conventions` | Конвенции | Какой механизм зависит от точного имени или формата? |

**Как разрешать пересечения.** Запрещено конкретное ребро — зависимости. Запрещён любой цикл — принципы, даже если цикл замкнуло одно ребро. Проверка соответствия модели фактам — актуальность. Обязанность обновить модель в том же PR — согласованность. Формат имени имеет архитектурный смысл, когда от него зависит, например, выбор получателя. Язык, YAML, код, другой репозиторий и исключение из правила описывают контекст и доказательства.

## Как искать

1. **От требования.** На base найди владельца и публичный вход в ADR, C4, контракте, правилах импортов, документации развёртывания или действующей политике. Полезны слова `only`, `must`, `forbidden`, `except`, `deprecated`. Выпиши субъект, действие, объект, условия и разрешённые исключения. Проверь статус решения и заменившие его документы.
2. **От изменения.** Ищи добавленную связь и удалённую защиту. Проследи путь от вызывающей стороны через клиент, конфигурацию, маршрутизацию и обработчик до ресурса. Проверь неизменённую вторую сторону. Для межсервисного случая покажи два независимо развёрнутых процесса и активную среду. Два пакета сами по себе этого не доказывают.
3. **От опровержения.** Проверь альтернативный маршрут, значения по умолчанию, наследование конфигурации, флаг, обратную совместимость, компенсацию и согласованное исключение. Уточни, достаточно ли по норме декларации или требуется фактический вызов.
4. **Сравни base и head** при одинаковых условиях. Различай новое нарушение, старую проблему, исправление и сохранённое соответствие. Для нового нарушения покажи, почему именно этот diff меняет результат. Если решающего факта нет, назови его и оставь вопрос открытым.

Для поиска исторических PR полезны сочетания имени границы с `bypass`, `restore`, `regression`, `break cycle`, `missing selector`, `compatibility`, `revert`. От исправления вернись к изменению, которое внесло дефект. Поздний фикс помогает отбору. В слепой пакет и аргументацию ревью входят только доступные на момент PR сведения.

## 1. Актуальность схем

**Сверка C4 и реализации.** Архитектурная схема должна отражать заявленную область системы. Сопоставь идентификаторы, границы, направление, протокол и профиль. Проверь пару «модель ↔ независимый источник» отдельно на base и head. Например, в манифесте появилась обязательная связь с брокером, а поддерживаемая схема по-прежнему показывает прямой вызов. Проверь переименование, уровень детализации и область схемы. Сгенерированная из того же файла диаграмма не даёт независимого подтверждения. AACT `diff` показывает различие графов. Обязанность поддерживать схему устанавливает проект.

## 2. Допустимые зависимости

| Паттерн и смысл | Где искать и чем подтвердить | Что может опровергнуть вывод | Встроенное правило AACT |
|---|---|---|---|
| Anti-Corruption Layer. Адаптер изолирует домен от внешнего API | Новый SDK, URL или DTO поставщика в домене. Проследи прямой вызов внешней системы в обход адаптера | Клиент исполняется внутри разрешённого адаптера | `acl` проверяет роль вызывающего контейнера. Качество преобразования DTO остаётся за пределами графа |
| API Gateway. Внешний трафик проходит через заданный шлюз | Смена base URL, DNS или технологии связи. Проверь эффективный путь от адаптера к поставщику | Адрес обслуживается шлюзом или разрешён прямой маршрут | `apiGateway` проверяет обозначение шлюза на внешней связи ACL. Подпись не доказывает реальный маршрут |
| Пассивный CRUD-сервис. Репозиторий отвечает за доступ к данным | Новая связь сервиса с БД или исходящий бизнес-вызов из репозитория. Проверь роли обоих концов | Доступ выполняет разрешённый repo/relay | `crud` проверяет доступ к БД через repo/relay и исходящие связи repo |
| Database per Service. Данные меняются под контролем владельца | Второй клиент, DSN, учётная роль или миграция. Сопоставь логическую БД и владельцев | Общий сервер размещает разные базы или проект явно разрешил чтение | `dbPerService` проверяет владельцев контейнера БД. Права на отдельные таблицы требуют иных данных |
| Слои и публичный интерфейс. Модуль зависит только от разрешённого входа | Импорт `internal`, ссылка на реализацию, ORM в контроллере. Проверь правило пакета и транзитивные экспортируемые символы | Исключённый тестовый путь, публичный фасад, разрешённая dev-зависимость | Встроенного анализа импортов и SQL нет |
| Сетевая изоляция и обязательная достижимость. Разрешены нужные пары отправитель → получатель | Сверь метки workload, namespace, селекторы, ingress, egress и порт для конкретного профиля. Ищи лишний доступ и потерю обязательного пути | Другая применимая политика разрешает путь, изменённый шаблон отключён | Граф сервисов сам по себе не вычисляет разрешения NetworkPolicy |
| Оркестратор записи. Только координатор вправе инициировать запись | Ищи прямой вызов изменяющей операции, проверь метод, права и путь до репозитория | Операция только читает, либо это разрешённый участник протокола | Нужны роли и различение чтения и записи. `crud` этого не устанавливает |

## 3. Паттерны и принципы

| Паттерн и смысл | Как найти свидетельство | Контроль и граница AACT |
|---|---|---|
| Acyclic Dependencies. Компоненты можно менять без круговой зависимости | Для нового A → B найди обратный путь B → … → A. Выпиши все рёбра и сравни с base | `acyclic` ищет циклы контейнеров. Уточни, какие виды связей входят в запрет. Старый цикл не обязательно создан этим PR |
| Stable Dependencies. Зависимости направлены к более стабильным компонентам | Сопоставь входящие Ca и исходящие Ce связи. При ненулевой сумме I = Ce / (Ca + Ce). Вызов из меньшего I в больший — кандидат | `stableDependencies` использует граф. Проверь полноту связей и уровни. I не измеряет частоту поломок |
| Cohesion > Coupling. Граница объединяет тесно связанные элементы | Проверь состав границы, внутренние и пересекающие её связи, затем вложенность. Ищи перенос элемента или рост внешних связей | `cohesion` сравнивает связность и связанность с учётом границ. Плоская модель без контекстов недостаточна |
| Common Reuse. Публичные части границы используются совместно | Сравни набор публичных элементов с теми, которые использует конкретный внешний потребитель | `commonReuse` ищет частичное использование в модели. Раздельные публичные интерфейсы могут быть осознанным решением |
| Атомарность и компенсация. Обязательные эффекты сохраняются вместе | Проследи транзакцию до commit и смоделируй отказ следующей операции. Для саги проверь доставку и компенсацию | Flush может откатиться. Сага может допускать временное расхождение. Восьми правил недостаточно |
| Независимость от инфраструктуры. Базовый сценарий работает без обязательного внешнего провайдера | Проверь обязательную инициализацию SDK, профиль по умолчанию, доступность локальной альтернативы по договорённости | Явно включаемая интеграция может не затрагивать базовый сценарий. Нужна проверка конфигурации |

## 4. Согласованность изменений

| Паттерн | Где искать | Чем опровергнуть |
|---|---|---|
| Совместимость контракта | При удалении поля или изменении типа найди действующий декодер старого потребителя. Покажи вход, который он перестанет принимать | Старая версия обслуживается, преобразователь сохраняет форму или миграция согласована |
| Согласованная конфигурация | Сравни итоговые значения после defaults, overrides и шаблонов. Проверь замену списка целиком, обе стороны переименования и обязательные параметры | Значение наследуется или потребитель поддерживает оба имени |
| Событийный контракт | Сопоставь producer → брокер → topic → подписку → схему. Проверь версию и ключ маршрутизации | Действует совместимая подписка, транслятор или согласованный период двойной публикации |

В стандартных восьми правилах нет общей проверки такой синхронизации. Совпадение графа до и после изменения возможно при несовместимых данных.

## 5. Конвенции

**Имена как часть протокола.** Найди генератор и читателя имени топика, переменной, метки или файла. Подставь старое и новое значение в фактический шаблон потребителя. Например, подписка выбирает только имена вида `billing.*.v1`, а новый издатель пропустил сегмент версии. Проверь точную семантику шаблона и альтернативные подписки. Если нет обязательного формата и архитектурного эффекта, это вопрос стиля. Для проверки нужен конкретный парсер или правило проекта.

## Как зафиксировать вывод

**Пример.** «По ADR-12 только платёжный адаптер вызывает банк. В новой ветке возврата обработчик заказов напрямую вызывает банковский SDK. При установленном флаге возврат обходит обязательное преобразование ошибок». Приложи точную ссылку на требование в base и строку изменения в head. Для распределённого случая укажи обе стороны связи и условия. Не приписывай пользователю уже случившийся инцидент без наблюдения.

- **Разметка.** На каждую норму выбери один основной тип, назови паттерн словами и запиши конкретное ограничение. Отдельно укажи источник, исключение и альтернативное объяснение. Сохраняй формат задачи. Не подсказывай ответ в слепом вопросе.
- **Ревью.** Применяй действующие политики. Категории DATA, TX, DEP, API, NET и GOV помогают выбрать правила. Тип проверки и название паттерна не заменяют ID правила, цитаты и объяснение. Не добавляй поля в контракт ответа.
- **AACT.** Уточни версию, режим, входы, реально включённые правила и наблюдаемость свойства в обеих ревизиях. Сравни добавленные, устранённые и сохранённые нарушения. Отличай штатное правило от проектного. При отсутствии наблюдения отметь пробел покрытия. Эталон обоснуй независимо от срабатывания.

Основания — «Доказательная архитектура», §§ 4.2, 4.4, 5.2, 5.5–5.6, 7.2–7.5, 8.2, 9.2–9.7, 10.7–10.8. Имена и границы встроенных проверок — [справочник AACT](https://github.com/Byndyusoft/aact/tree/main/docs/reference/rules), для бенча сверяй с закреплённой версией 3.0.1. Примеры условные.
