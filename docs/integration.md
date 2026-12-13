# GitHub Actions

Каждое ревью выполняется в отдельном Kubernetes Job. [Инструкция для своего кластера](self-host.md) включает готовый workflow и проверку подключения.

[`ci.yml`](../.github/workflows/ci.yml) проверяет TypeScript и запускает тесты в Docker. После push в `main` публикует образ `linux/amd64` в GHCR с тегом коммита и выводит digest в Summary.

[`review.yml`](../.github/workflows/review.yml) вызывается из workflow на событии `pull_request`. У вызывающей job нужны `permissions: id-token: write` и ссылка `uses: ilyascw/architecture-review-service/.github/workflows/review.yml@SHA` с тем же полным SHA, который разрешён в `REVIEW_GITHUB_WORKFLOW_REF`. Передайте Actions Secret `REVIEW_HOST` вызывающего репозитория через `secrets.REVIEW_HOST`. Значение содержит только имя хоста. OIDC audience совпадает с HTTPS origin этого хоста. Workflow передаёт исходные SHA PR, опрашивает API и прикладывает `review.json` и `trace.json` к запуску. Вердикт виден в Summary для решения ревьюера.

## API

- `POST /v1/reviews` принимает JSON с `repository`, `pull_number`, `base_sha` и `head_sha`. Ответ `202` содержит `run_id` и `status_url`. Повтор того же запроса в одной попытке workflow даёт тот же запуск.
- `GET /v1/reviews/{run_id}` возвращает `queued`, `running`, `failed` или `completed`. При завершении результат содержит исходные SHA, `verdict` и события инструментов. Вердикты: `findings`, `no_findings`, `needs_context`.
- `GET /healthz` проверяет, что HTTP-процесс запущен.

## Маршрут и охват

Worker проверяет зафиксированный diff и объясняет маршрут в `result.route`. Изменения транзакционных операций, модели, контрактов, миграций и деплоя идут на полное ревью. Неопределённые изменения тоже проверяются. Пустой diff, changelog, лицензия и документационные изображения идут на обычный маршрут `not_selected`. Для непустого PR метка `architecture-review` запрашивает полное ревью вручную. Всегда сверяйте вердикт с маршрутом: `not_selected` означает, что агент не запускался.

При полном ревью AACT 3.0.1 проверяет `architecture.dsl` и `docker-compose.yml` из head по правилам ACL и отсутствия циклов. `result.aact` перечисляет каждый источник, счётчики нарушений и статус охвата. Отсутствующий источник и внешние include отмечаются `not_covered`; ошибка разбора получает `error`. AACT получает данные из Git и использует правила сервиса. Конфигурацию и скрипты из PR сервис не исполняет. Отчёт AACT передаётся OpenCode как контекст, а архитектурный черновик по коду требует собственных проверяемых Git-цитат.

Трейс фиксирует наблюдаемые действия: инструмент, статус, относительный путь в снимке, параметры чтения, ограниченный запрос поиска и загрузку skill. В отчёте о находке есть правило, Git-цитаты и объяснение последствия. В артефакт входят только разрешённые поля инструментов и проверенный структурированный вердикт.

Рабочие методы требуют GitHub OIDC Bearer token. API сверяет issuer, audience, подпись, срок, ID и имя репозитория и проверенный reusable workflow, закреплённый по SHA. Для GitHub Actions нужно `permissions: id-token: write`. Запуски и результаты доступны через API, пока существует Job. По умолчанию контроллер очищает завершённые Job через сутки.
