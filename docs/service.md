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

## Развёртывание в Kubernetes

[Инструкция по установке](self-host.md) охватывает PostgreSQL, роли, секреты, сеть, GitHub OIDC и диагностику.

## Границы проверки

OpenCode запускается отдельно от процесса API. Worker распаковывает только `head` в корень рабочего каталога из обычных Git-blob, без symlink и Git-метаданных. Diff от merge-base передаётся в запросе. Инструмент `result_read_base` читает отдельные файлы из `base_sha` через Git, включая удалённые в PR. Путь относительно корня, `offset` с единицы, `limit` до 200 строк. Лимит чтения base и размер diff до 256 КиБ каждый. Рабочее дерево до 320 МиБ, Git отдаёт содержимое порциями по 16 МиБ либо один крупный файл. Для поиска в head и чтения base исключены файлы окружения, ключи, инструкции агентов и файлы с распознаваемыми маркерами ключей. Правила проекта отдельно читает сервер из base. Сам diff содержит изменённые строки и соседний контекст, включая изменения конфигурации. Проверка сигнатур не заменяет проверку данных перед передачей провайдеру. Агент использует встроенные `glob`, `grep` и `read`. Методику получает в системном промпте. По умолчанию запрещены внешние каталоги, shell и изменение файлов. MCP принимает вердикт и сверяет цитаты непосредственно с Git. Политика проверяется по base, изменение по head.
