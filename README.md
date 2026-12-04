# Architecture Review Service

Сервис принимает PR на ревью через HTTP API. Один запуск выполняется в отдельном Kubernetes Job. Сервис возвращает черновик с проверяемыми цитатами. Решение о merge и исключениях остаётся за владельцами процесса.

GitHub Actions проверяет код и собирает образ в GHCR. Защищённый deploy-job GitLab обновляет сервис в k3s. Для сквозного smoke используется отдельный draft PR [UnitKeeperBot](https://github.com/ilyascw/UnitKeeperBot/pull/38).

## Демо на UnitKeeper

В PR #38 агент обнаружил нарушение атомарности перевода и привязал предупреждение к изменённой строке. В конце ролика показан отдельный регрессионный прогон PostgreSQL до и после исправления.

[Смотреть демо · MP4, 37 секунд](https://raw.githubusercontent.com/ilyascw/architecture-review-service/main/assets/demo/architecture-review.mp4) · [Результат ревью в GitHub Actions](https://github.com/ilyascw/UnitKeeperBot/actions/runs/47422600383)

## Допущение о масштабе

Целевой сценарий — крупная система с множеством микросервисов, за которые отвечают разные команды. Каждая команда хорошо знает свои сервисы, а полную картину зависимостей и архитектурных правил держат в голове немногие. Поэтому при ревью отдельного PR легко пропустить отклонение, которое затрагивает другие команды, например изменение межсервисного контракта или нарушение границ владения данными. Проверка в CI помогает замечать такие отклонения до merge и отдавать архитектору спорные случаи.

## GitHub Actions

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
  bun run review:local /path/to/repo owner/repo BASE_SHA HEAD_SHA
```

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
- OpenCode запускается отдельно от процесса API. Worker готовит временные деревья `base/` и `head/` из обычных Git-blob, без symlink и Git-метаданных, и передаёт diff. Агент использует встроенные `glob`, `grep`, `read` и `skill`. По умолчанию запрещены внешние каталоги, shell и изменение файлов. MCP принимает вердикт и сверяет цитаты непосредственно с Git. Политика проверяется по base, изменение по head.
- TLS и ограничение запросов настраиваются на ingress. Сетевой доступ worker ограничьте GitHub, OpenCode и PostgreSQL. Для внешней базы используйте PostgreSQL TLS с проверкой имени хоста (`sslmode=verify-full`). Прогон передаёт фрагменты публичных исходников провайдеру модели.
- Deployment задаёт `REVIEW_JOB_NAMESPACE` и `REVIEW_MODEL` (`opencode-go/deepseek-v4.1-flash`). API передаёт выбранную модель в каждый Job. Для DeepSeek ключ должен быть выпущен в workspace с подпиской Go и регионом Global.
- Настройки API через ConfigMap: `REVIEW_WORKER_IMAGE`, `REVIEW_MODEL_SECRET`, `REVIEW_OIDC_AUDIENCE`, `REVIEW_GITHUB_REPOSITORY`, `REVIEW_GITHUB_REPOSITORY_ID`, `REVIEW_GITHUB_WORKFLOW_REF`. Secret с ключом `OPENCODE_API_KEY` доступен worker.

## Настройка агента

- [opencode.json](src/adapters/review/.opencode/opencode.json) задаёт агентный профиль, лимит шагов, разрешения и локальный stdio MCP для `submit_result`.
- [reviewer.md](src/adapters/review/.opencode/reviewer.md) задаёт системный промпт. [Skill `architecture-evidence`](src/adapters/review/.opencode/skills/architecture-evidence/SKILL.md) описывает процедуру ревью.
- Worker копирует профиль в отдельный каталог конфигурации OpenCode на каждый запуск. Модель, разрешённый провайдер и пути для stdio MCP подставляются стандартным механизмом OpenCode. Worker ждёт событие завершения сессии в пределах 180 секунд.
- MCP принимает цитаты политики из документации, декларативных моделей и контрактов, а также из `aact.config.ts`. Код реализации служит доказательством поведения. Если явного правила нет, агент запрашивает недостающий контекст.
