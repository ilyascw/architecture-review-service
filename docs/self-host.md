# Как развернуть ArchReview и подключить свой репозиторий

В этом примере GitHub Actions отправляет в ваш кластер номер PR и два SHA. API проверяет GitHub OIDC и создаёт Job. Worker читает код с GitHub, обращается к OpenCode и пишет результат в PostgreSQL. В Actions возвращаются вердикт и трейс.

**Границы v0.1.0.** Один экземпляр API доверяет одному публичному репозиторию на GitHub.com. [Worker](../src/adapters/github-pull-request.ts) и [Git](../src/adapters/review/git-source.ts) читают исходники без авторизации. Приватные репозитории пока не поддерживаются. Фрагменты кода, diff и описание PR уходят провайдеру модели. До подключения согласуйте передачу данных и расходы на вызовы модели.

## 1. Подготовьте окружение

Понадобятся кластер Kubernetes с узлами Linux/amd64, ingress-контроллер, домен с TLS, PostgreSQL, ключ OpenCode Go (Global) и право менять Actions в целевом репозитории. На рабочей машине нужны Bash, Git, gh, kubectl, curl и клиент PostgreSQL. Выполняйте блоки в одной сессии Bash из корня сервиса. Команды рассчитаны на новую установку в выделенных namespace.

```bash
git clone --branch v0.1.0 https://github.com/ilyascw/architecture-review-service.git
cd architecture-review-service
kubectl config current-context
gh auth status
```

Проверьте контекст кластера. Установщику нужны права на создание namespace, RBAC, ResourceQuota, Deployment, Service, Ingress, ConfigMap и Secret. Замените первые две переменные. Укажите точный регистр имени владельца и проекта.

```bash
REPO=your-org/your-repo
HOST=review.example.org
REPO_ID=$(gh api "repos/$REPO" --jq .id)
WORKFLOW=ilyascw/architecture-review-service/.github/workflows/review.yml@fafa4c831bbfb975c4d1e9a7cadc82ff4cd11d54
IMAGE=ghcr.io/ilyascw/architecture-review-service@sha256:efd8ef51015ee9668f235f0cd218fd26158cffac9246a47d920288a23ef56f19
echo "$REPO $REPO_ID $HOST"
```

Убедитесь, что ID числовой. Образ и reusable workflow закреплены за [проверенной сборкой](https://github.com/ilyascw/architecture-review-service/actions/runs/49143924889). Ссылка на образ по тегу и workflow с `@main` не пройдут проверку API.

## 2. Создайте базу и роли

Настройте подключение клиента PostgreSQL к своему серверу под администратором через `PGHOST`, `PGPORT`, `PGUSER` и защищённый файл паролей. Для внешнего сервера используйте `PGSSLMODE=verify-full` и доверенный корневой сертификат. Убедитесь, что сервер доступен из обоих namespace.

```bash
createuser --login --pwprompt archreview_api
createuser --login --pwprompt archreview_worker
createdb archreview
psql -X -d archreview -v ON_ERROR_STOP=1 -f deploy/postgres.sql
psql -X -d archreview -c '\dp archreview.review_results'
```

Используйте разные пароли. [Схема](../deploy/postgres.sql) даёт API право SELECT, воркеру — INSERT в три столбца. Владельца базы оставьте для администрирования. Подготовьте две строки подключения вида `postgresql://archreview_api:PASSWORD@db.example.org:5432/archreview?sslmode=verify-full` и аналогичную для `archreview_worker`. Кодируйте спецсимволы пароля в формате URL. Сертификат сервера должен быть доверенным внутри контейнеров.

## 3. Разделите доступы

| Где | Объект | Ключ и значение |
|---|---|---|
| Kubernetes · archreview-system | Secret archreview-db | `REVIEW_DATABASE_URL` для archreview_api |
| Kubernetes · archreview-jobs | Secret archreview-db | `REVIEW_DATABASE_URL` для archreview_worker |
| Kubernetes · archreview-jobs | Secret archreview-model | `OPENCODE_API_KEY` для вызова модели |
| Kubernetes · archreview-system | Secret archreview-tls | `tls.crt` и `tls.key` для ingress |
| GitHub Actions целевого проекта | Repository secret | `REVIEW_HOST` — только DNS-имя API |

Сначала создайте namespace из начала [манифеста](../deploy/k3s.yaml). Оба применяют Pod Security Restricted. Вставляйте значения по запросу в интерактивном Bash с отключённой трассировкой. Функция передаёт значение через stdin без завершающего перевода строки.

```bash
awk '/^---$/ && ++n == 2 {exit} {print}' deploy/k3s.yaml | kubectl apply -f -
set +x
create_review_secret() {
  local value
  read -r -s -p "$1 / $2 / $3: " value || return 1
  printf '\n'
  test -n "$value" || return 1
  printf '%s' "$value" | kubectl -n "$1" create secret generic "$2" --from-file="$3=/dev/stdin"
}
create_review_secret archreview-system archreview-db REVIEW_DATABASE_URL
create_review_secret archreview-jobs archreview-db REVIEW_DATABASE_URL
create_review_secret archreview-jobs archreview-model OPENCODE_API_KEY
```

Не передавайте DSN, kubeconfig или ключ модели в целевой репозиторий. Workflow `deploy-secret.yml` в исходном проекте рассчитан на namespace `archreview` и для этой установки не подходит. Ограничьте чтение Secret и создание Pod/Job в обоих namespace, включите шифрование Secret в хранилище кластера. Право создавать Job позволяет подключать к нему секреты своего namespace. Не размещайте там посторонние ключи. [Практики Kubernetes](https://kubernetes.io/docs/concepts/security/secrets-good-practices/).

## 4. Запустите API

```bash
kubectl -n archreview-system create configmap archreview-api \
  --from-literal=REVIEW_WORKER_IMAGE="$IMAGE" \
  --from-literal=REVIEW_MODEL_SECRET=archreview-model \
  --from-literal=REVIEW_OIDC_AUDIENCE="https://$HOST" \
  --from-literal=REVIEW_GITHUB_REPOSITORY="$REPO" \
  --from-literal=REVIEW_GITHUB_REPOSITORY_ID="$REPO_ID" \
  --from-literal=REVIEW_GITHUB_WORKFLOW_REF="$WORKFLOW"

sed "s|registry.example/archreview:configure-before-deploy|$IMAGE|" deploy/k3s.yaml | kubectl apply -f -
kubectl -n archreview-system rollout status deployment/archreview-api --timeout=180s
```

Deployment задаёт `REVIEW_JOB_NAMESPACE=archreview-jobs` и `REVIEW_MODEL=opencode-go/deepseek-v4.1-flash`. API создаёт и читает Job в archreview-jobs. Worker работает без токена Kubernetes. Для каждого запуска API сам задаёт `REVIEW_REQUEST` и `REVIEW_RUN_ID`.

## 5. Подключите HTTPS

Направьте DNS-запись хоста на ingress. Пример использует класс `traefik`. Проверьте его через `kubectl get ingressclass` и при необходимости замените в [примере](../examples/ingress.yaml). Подставьте пути к цепочке сертификатов и закрытому ключу для вашего домена.

```bash
kubectl -n archreview-system create secret tls archreview-tls \
  --cert=/path/to/fullchain.pem --key=/path/to/privkey.pem
sed "s/review.example.org/$HOST/g" examples/ingress.yaml | kubectl apply -f -
curl -fsS "https://$HOST/healthz"
curl -sS -o /dev/null -w '%{http_code}\n' "https://$HOST/v1/reviews/review-$(printf '%048d' 0)"
```

Ожидайте 200 от healthz и 401 без токена на защищённом маршруте. Healthz подтверждает только запуск HTTP-процесса. Настройте перенаправление HTTP на HTTPS и ограничение частоты запросов на ingress. Не логируйте заголовок Authorization и тела запросов.

Манифест не создаёт NetworkPolicy. Разрешите ingress-контроллеру доступ к API на 8080, обоим процессам DNS и PostgreSQL, API — Kubernetes API и `token.actions.githubusercontent.com`, worker — GitHub.com, api.github.com и endpoint провайдера OpenCode по HTTPS. Узлам нужен доступ к GHCR для загрузки образа. Проверьте правила своей сети до запуска первого PR.

## 6. Подключите проект

Добавьте единственный секрет в **целевой** репозиторий. Хост указывается без схемы, порта, пути и завершающего слеша. В ConfigMap audience содержит `https://` и тот же хост.

```bash
printf '%s' "$HOST" | gh secret set REVIEW_HOST --repo "$REPO"
gh secret list --repo "$REPO"
```

Скопируйте [готовый workflow](../examples/architecture-review.yml) в `.github/workflows/architecture-review.yml` целевого проекта и внесите его в базовую ветку через обычное ревью. В Settings → Actions разрешите вызов указанного reusable workflow и `actions/upload-artifact`. Сверьте полный SHA в `uses` с `REVIEW_GITHUB_WORKFLOW_REF`. При обновлении меняйте их согласованно.

Job запрашивает только `id-token: write`. Авторизация API привязана к имени и ID репозитория, событию и версии вызываемого workflow. Защитите изменения в `.github/workflows/` ревью владельцев. Пример пропускает черновики, PR из форков и запуски от Dependabot. Не переносите проверку на `pull_request_target` ради доступа к секретам. [Секреты GitHub Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).

## 7. Проверьте полный путь

Откройте обычный PR из ветки того же репозитория с небольшим изменением кода. Для принудительного полного ревью непустого diff добавьте метку `architecture-review` до следующего push. Полное ревью расходует токены. [Свои правила](agent.md#настройка-агента) добавьте в базовую ветку заранее.

```bash
kubectl -n archreview-jobs get jobs,pods
gh run list --repo "$REPO" --workflow architecture-review.yml --limit 3
```

В Actions → Architecture review → Summary сверьте оба SHA. В артефакте `architecture-review` откройте `review.json` и `trace.json`. Сначала проверьте `route.status`. При `not_selected` агент не запускался. `findings` означает замечания, `needs_context` — вопрос ревьюеру. Все три вердикта, включая `no_findings`, завершают workflow успешно. Зелёная проверка сама по себе не означает, что PR безопасно сливать.

| Симптом | Что проверить |
|---|---|
| 401 / 403 | Точное совпадение audience, регистра имени, ID, пути и SHA workflow. При 403 от ingress проверьте его правила |
| 503 | Доступ API к ключам GitHub OIDC, Kubernetes API и базе |
| Job в Pending | Квота, свободные ресурсы, доступ к образу и наличие Secret в archreview-jobs. Смотрите события через `kubectl -n archreview-jobs describe job ИМЯ` |
| Job failed | Доступ к GitHub без авторизации, лимиты GitHub, актуальность SHA, размер diff до 256 КиБ, доступ к модели и запись в БД |
| Нет артефакта | Проверьте статус Job и шаг загрузки. Лимит агента 360 с, Job 540 с, workflow 12 минут |

## Обслуживание

После смены DSN API или ConfigMap перезапустите `kubectl -n archreview-system rollout restart deployment/archreview-api`. Новые Job подхватят обновлённые секреты воркера. Перед отзывом старых ключей дождитесь завершения активных Job. При откате восстановите согласованные digest API и worker, ConfigMap и SHA в вызывающем проекте.

Job удаляется через сутки, артефакты Actions хранятся 14 дней. В PostgreSQL результат остаётся до явного удаления. Задайте срок хранения и очистку по `created_at` отдельной ролью. Учитывайте, что артефакты публичного проекта содержат цитаты кода и правил. Перед публикацией логов удаляйте токены, DSN и данные проекта.
