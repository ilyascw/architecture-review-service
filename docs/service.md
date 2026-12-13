# Структура сервиса

- [`src/application`](../src/application) управляет запуском и статусом ревью, проверяет SHA и сохраняет вердикт через порты. В тестах порты можно заменить обычными функциями.
- [`src/adapters`](../src/adapters) связывает сценарии с Hono, GitHub, Kubernetes, PostgreSQL и OpenCode.
- [`api.ts`](../src/api.ts) и [`worker.ts`](../src/worker.ts) собирают зависимости для своих процессов.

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
