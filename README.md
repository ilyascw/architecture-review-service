# Architecture Review Service

Агент проверяет, сохраняет ли pull request архитектурные договорённости проекта. Например, граница транзакции может сдвинуться на одну строку, хотя вызывающий код по-прежнему рассчитывает, что всю операцию можно откатить. Если агент находит такое расхождение, автор PR видит предупреждение у изменённой строки. Решение о слиянии принимает ревьюер.

Такое ревью рассчитано на проекты, где за сервисы отвечают разные команды. Автор PR получает ссылку на договорённость о транзакциях, владении данными или межсервисном контракте прямо при обсуждении изменения.

## Что увидел автор PR в UnitKeeper

В [PR #38](https://github.com/ilyascw/UnitKeeperBot/pull/38/files) в методе репозитория заменили `flush()` на `commit()`. Агент проследил, что происходит дальше. Сервис перевода сначала меняет балансы, затем записывает списание и зачисление в журнал. По правилам проекта эти записи и оба баланса должны меняться в одной транзакции. После раннего `commit()` ошибка записи в журнал оставит новые балансы в базе.

В [запуске GitHub Actions](https://github.com/ilyascw/UnitKeeperBot/actions/runs/47422600383) итог ревью вынесен в Summary, а предупреждение указывает на `groups.py:233`. В конце демо отдельный регрессионный тест воспроизводит сбой на PostgreSQL. При пустом журнале балансы после отката остались 7 и 3. После исправления тот же тест показал исходные 10 и 0.

[Смотреть демо · 44 секунды](https://raw.githubusercontent.com/ilyascw/architecture-review-service/main/assets/demo/architecture-review.mp4)

## Как агент приходит к замечанию

1. Worker фиксирует две версии кода по SHA и выбирает маршрут по diff. Изменение транзакционной операции запускает полное ревью.
2. Агент ищет действующее правило в базовой версии, затем читает изменённый код и его вызовы в версии из PR. В замечании он цитирует правило и строку изменения, описывает условие сбоя и его последствие. Если вывод зависит от недостающего правила, агент возвращает `needs_context` с конкретным вопросом.
3. При отправке результата валидатор открывает указанный файл в соответствующем Git-коммите. Если файла или строки нет либо строка не содержит процитированный фрагмент, валидатор отклоняет результат. Так можно проверить обе ссылки. Связь между правилом и последствием оценивает ревьюер.

Автор может передать замечание агенту, который исправляет PR. В примере с переводом у него уже есть место раннего коммита и условие для проверки исправления: при сбое записи в журнал оба баланса должны вернуться к исходным значениям.

## GitHub Actions

Каждое ревью выполняется в отдельном Kubernetes Job. Сервис развёрнут в k3s через защищённый deploy-job GitLab.

[`ci.yml`](.github/workflows/ci.yml) проверяет TypeScript и запускает тесты в Docker. После push в `main` публикует образ `linux/amd64` в GHCR с тегом коммита и выводит digest в Summary.

[`review.yml`](.github/workflows/review.yml) вызывается из workflow на событии `pull_request`. У вызывающей job нужны `permissions: id-token: write` и ссылка `uses: ilyascw/architecture-review-service/.github/workflows/review.yml@SHA` с тем же полным SHA, который разрешён в `REVIEW_GITHUB_WORKFLOW_REF`. Передайте Actions Secret `REVIEW_HOST` вызывающего репозитория через `secrets.REVIEW_HOST`. Значение содержит только имя хоста. OIDC audience совпадает с HTTPS origin этого хоста. Workflow передаёт исходные SHA PR, опрашивает API и прикладывает `review.json` и `trace.json` к запуску. Вердикт виден в Summary для решения ревьюера.

## API

- `POST /v1/reviews` принимает JSON с `repository`, `pull_number`, `base_sha` и `head_sha`. Ответ `202` содержит `run_id` и `status_url`. Повтор того же запроса в одной попытке workflow даёт тот же запуск.
- `GET /v1/reviews/{run_id}` возвращает `queued`, `running`, `failed` или `completed`. При завершении результат содержит исходные SHA, `verdict` и события инструментов. Вердикты: `findings`, `no_findings`, `needs_context`.
- `GET /healthz` проверяет, что HTTP-процесс запущен.

## Маршрут и охват

Worker проверяет зафиксированный diff и объясняет маршрут в `result.route`. Изменения транзакционных операций, модели, контрактов, миграций и деплоя идут на полное ревью. Неопределённые изменения тоже проверяются. Пустой diff, changelog, лицензия и документационные изображения идут на обычный маршрут `not_selected`. Для непустого PR метка `architecture-review` запрашивает полное ревью вручную. Всегда сверяйте вердикт с маршрутом: `not_selected` означает, что агент не запускался.

При полном ревью AACT 3.0.1 проверяет `architecture.dsl` и `docker-compose.yml` из head по правилам ACL и отсутствия циклов. `result.aact` перечисляет каждый источник, счётчики нарушений и статус охвата. Отсутствующий источник и внешние include отмечаются `not_covered`; ошибка разбора получает `error`. AACT получает данные из Git и использует правила сервиса. Конфигурацию и скрипты из PR сервис не исполняет. Отчёт AACT передаётся OpenCode как контекст, а архитектурный черновик по коду требует собственных проверяемых Git-цитат.

Трейс фиксирует наблюдаемые действия: инструмент, статус, относительный путь в снимке, параметры чтения, ограниченный запрос поиска и загрузку skill. В отчёте о находке есть правило, Git-цитаты и объяснение последствия. В артефакт входят только разрешённые поля инструментов и проверенный структурированный вердикт.

Рабочие методы требуют GitHub OIDC Bearer token. API сверяет issuer, audience, подпись, срок, ID и имя репозитория и проверенный reusable workflow, закреплённый по SHA. Для GitHub Actions нужно `permissions: id-token: write`. Запуски и результаты доступны через API, пока существует Job. По умолчанию контроллер очищает завершённые Job через сутки.

## Структура сервиса

- [`src/application`](src/application) управляет запуском и статусом ревью, проверяет SHA и сохраняет вердикт через порты. В тестах порты можно заменить обычными функциями.
- [`src/adapters`](src/adapters) связывает сценарии с Hono, GitHub, Kubernetes, PostgreSQL и OpenCode.
- [`api.ts`](src/api.ts) и [`worker.ts`](src/worker.ts) собирают зависимости для своих процессов.

## Запуск локально

Сервис написан на TypeScript. [Hono](https://hono.dev/docs/getting-started/bun) принимает HTTP-запросы, Zod проверяет входы, [Bun.SQL](https://bun.com/docs/runtime/sql) отправляет параметризованные запросы в PostgreSQL. Worker запускает [OpenCode SDK](https://opencode.ai/docs/build/sdk/) внутри своего процесса.

```bash
bun install --frozen-lockfile
bun run check
bun test
docker build --target test -t archreview:test .
docker run --rm --read-only --tmpfs /tmp:rw,nosuid,nodev --cap-drop=ALL \
  --security-opt no-new-privileges archreview:test
docker build -t archreview:local .
```

Для проверки агента на локальном Git-репозитории достаточно Bun 1.4.5, Git, ripgrep и действующего ключа OpenCode. Экспортируйте `OPENCODE_API_KEY` из своего окружения.

```bash
REVIEW_MODEL=opencode-go/deepseek-v4.1-flash \
  bun run review:local /path/to/repo < request.json
```

В request.json передайте base_sha и head_sha (полные SHA), labels (массив строк) и description (заголовок и описание). CLI выводит один JSON версии 2. Поле outcome различает skipped, reviewed и failed. Для совместимости GitHub по-прежнему получает no_findings при route.status=not_selected. Один процесс обслуживает одно ревью из-за окружения SDK.

Полный сервис запускается через `bun run api` в API-поде и `bun run worker` в Job. Для него нужны Kubernetes API, PostgreSQL, GitHub и OpenCode.

## PostgreSQL

Создайте отдельную базу и две login-роли с разными паролями. Владелец базы применяет схему один раз при подготовке окружения.

```bash
createuser --login --pwprompt archreview_api
createuser --login --pwprompt archreview_worker
createdb archreview
psql --dbname=archreview --set=ON_ERROR_STOP=1 --file=deploy/postgres.sql
```

API читает результаты под `archreview_api`. Worker вставляет результат под `archreview_worker`. Повторная запись одного `run_id` сохраняет исходный вердикт. Максимальный размер JSON — 256 КиБ. Через API результат доступен до удаления Job. Для физического удаления строк настройте периодический `DELETE` по `created_at` отдельной ролью, согласно сроку хранения в окружении.

## Границы и настройки k3s

В `deploy/k3s.yaml` лежат namespace, RBAC, квота, Deployment и ClusterIP Service. Перед применением замените image на digest опубликованного образа. Создайте ConfigMap `archreview-api` и Secret `archreview-db` с ключом `REVIEW_DATABASE_URL` для роли чтения в `archreview-system`. В `archreview-jobs` создайте одноимённый Secret с DSN роли записи и Secret модели. Для внешнего CI добавьте TLS ingress.

- API работает под отдельным ServiceAccount с правами `create/get` только на Jobs в выделенном worker namespace. Для worker namespace включить Pod Security Admission в режиме Restricted и ResourceQuota на число Jobs и ресурсы. Job работает без токена Kubernetes, с read-only root, сброшенными capabilities, лимитами и `emptyDir` для временных файлов.
- OpenCode запускается отдельно от процесса API. Worker распаковывает только `head` в корень рабочего каталога из обычных Git-blob, без symlink и Git-метаданных. Diff от merge-base передаётся в запросе. Инструмент `result_read_base` читает отдельные файлы из `base_sha` через Git, включая удалённые в PR. Путь относительно корня, `offset` с единицы, `limit` до 200 строк. Лимит чтения base и размер diff до 256 КиБ каждый. Рабочее дерево до 320 МиБ, Git отдаёт содержимое порциями по 16 МиБ либо один крупный файл. Для поиска в head и чтения base исключены файлы окружения, ключи, инструкции агентов и файлы с распознаваемыми маркерами ключей. Правила проекта отдельно читает сервер из base. Сам diff содержит изменённые строки и соседний контекст, включая изменения конфигурации. Проверка сигнатур не заменяет проверку данных перед передачей провайдеру. Агент использует встроенные `glob`, `grep`, `read` и `skill`. По умолчанию запрещены внешние каталоги, shell и изменение файлов. MCP принимает вердикт и сверяет цитаты непосредственно с Git. Политика проверяется по base, изменение по head.
- TLS и ограничение запросов настраиваются на ingress. Сетевой доступ worker ограничьте GitHub, OpenCode и PostgreSQL. Для внешней базы используйте PostgreSQL TLS с проверкой имени хоста (`sslmode=verify-full`). Прогон передаёт фрагменты публичных исходников провайдеру модели.
- Deployment задаёт `REVIEW_JOB_NAMESPACE` и `REVIEW_MODEL` (`opencode-go/deepseek-v4.1-flash`). API передаёт выбранную модель в каждый Job. Для DeepSeek ключ должен быть выпущен в workspace с подпиской Go и регионом Global.
- Настройки API через ConfigMap: `REVIEW_WORKER_IMAGE`, `REVIEW_MODEL_SECRET`, `REVIEW_OIDC_AUDIENCE`, `REVIEW_GITHUB_REPOSITORY`, `REVIEW_GITHUB_REPOSITORY_ID`, `REVIEW_GITHUB_WORKFLOW_REF`. Secret с ключом `OPENCODE_API_KEY` доступен worker.

## Настройка агента

[Корпоративные правила](src/adapters/review/corporate/SKILL.md) поставляются с сервисом. Проект может добавить в base файл `.agents/skills/architecture/SKILL.md`. Каждый пункт имеет вид `- TEAM-TX [transaction] Только Unit of Work завершает транзакцию. См. docs/adr/007.md.` Допустимые классы перечислены в [схеме](src/application/policy.ts), префикс CORP- зарезервирован. Сервис читает только строки правил как данные. В трассировке остаются хеши файлов и выбранные ID. Проверка MCP требует все правила выбранных классов. Смысловой конфликт и область исключения проверяет модель. Корпоративные цитаты сверяются по виртуальному пути @corporate/SKILL.md.

- [opencode.json](src/adapters/review/.opencode/opencode.json) задаёт агентный профиль, лимит шагов, разрешения и локальный stdio MCP для `read_base` и `submit_result`.
- [reviewer.md](src/adapters/review/.opencode/reviewer.md) задаёт системный промпт. [Skill `architecture-evidence`](src/adapters/review/.opencode/skills/architecture-evidence/SKILL.md) описывает процедуру ревью.
- Worker копирует профиль в отдельный каталог конфигурации OpenCode на каждый запуск. Модель, разрешённый провайдер и пути для stdio MCP подставляются стандартным механизмом OpenCode. Worker ждёт событие завершения сессии в пределах 360 секунд. Job получает 540 секунд с учётом подготовки исходников. Workflow опрашивает API до 60 раз с интервалом 10 секунд, общий лимит 12 минут.
- MCP принимает цитаты политики из документации, декларативных моделей и контрактов, а также из `aact.config.ts`. Код реализации служит доказательством поведения. Если явного правила нет, агент запрашивает недостающий контекст.
