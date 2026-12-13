# Architecture Review Service

[![v0.1.0 prerelease](https://img.shields.io/badge/v0.1.0-prerelease-a45a18)](https://github.com/ilyascw/architecture-review-service/releases/tag/v0.1.0) [![Build reviewer](https://github.com/ilyascw/architecture-review-service/actions/workflows/ci.yml/badge.svg)](https://github.com/ilyascw/architecture-review-service/actions/workflows/ci.yml) [![GitHub Pages](https://img.shields.io/badge/Pages-63_PR-105747)](https://ilyascw.github.io/architecture-review-service/)

**Агент проверяет pull request на соответствие корпоративным правилам до того, как код уйдёт на согласование.**

В большой компании за годы накапливаются требования к коду и инфраструктуре. Часть лежит в общих политиках, часть — в решениях отдельных команд. Стоит пропустить одно правило и узнать о нём на согласовании, как приходится переделывать код и снова ждать ревью.

Мы хотим сократить этот цикл в AI SDLC. Как только разработчик открывает PR, GitHub Actions запускает проверку по правилам компании и проекта. Замечание с указанием строки, нарушенного правила и сценария сбоя можно сразу вернуть агенту, который написал код. Решение о слиянии остаётся за человеком.

[Демо за 44 секунды](https://raw.githubusercontent.com/ilyascw/architecture-review-service/main/assets/demo/architecture-review.mp4) · [Запустить локально](docs/service.md#запуск-локально) · [Развернуть у себя](docs/self-host.md) · [Дашборд](https://ilyascw.github.io/architecture-review-service/dashboard.html)

## Как подключить свой репозиторий

В v0.1.0 один экземпляр сервиса проверяет один публичный репозиторий GitHub.com. Для пилота нужны Kubernetes с узлами Linux/amd64, HTTPS, PostgreSQL и ключ OpenCode Go. Фрагменты кода уходят провайдеру модели.

1. [Разверните API и worker](docs/self-host.md). В инструкции есть схема базы, права, настройка TLS и таблица секретов.
2. Добавьте в Actions своего проекта секрет `REVIEW_HOST` и [workflow](examples/architecture-review.yml). Ключ модели и пароли базы остаются в кластере.
3. Откройте PR из ветки проекта. В Actions → Summary появится вердикт. [Проверка установки и разбор сбоев](docs/self-host.md#7-проверьте-полный-путь).

## Как перевод остался без записи в журнале

В [UnitKeeper #38](https://github.com/ilyascw/UnitKeeperBot/pull/38/files) разработчик заменил `flush()` на `commit()`. В [GitHub Actions](https://github.com/ilyascw/UnitKeeperBot/actions/runs/47422600383) агент отметил `groups.py:233` и проследил вызов до сервиса переводов. Тот сначала меняет оба баланса и только потом записывает списание и зачисление в журнал. Если запись падает, откат уже не вернёт деньги на исходный счёт.

[![Разбор PR #38. Ранний commit в groups.py на строке 233 оставляет новые балансы при пустом журнале](assets/review.svg)](https://github.com/ilyascw/UnitKeeperBot/actions/runs/47422600383)

В конце демо мы воспроизвели сбой на PostgreSQL. После отката на счетах осталось **7 и 3**, журнал пуст. После исправления тот же тест показал исходные **10 и 0**.

## Какие правила можно проверять

Начали с архитектуры. [Общие правила](src/adapters/review/corporate/SKILL.md) поставляются с сервисом. Команда добавляет свои в [файл проекта](docs/agent.md#настройка-агента). Агент читает их из базовой версии, поэтому автор PR не может разрешить себе нарушение, поправив правило в том же PR.

В будущем такую проверку можно распространить на любые требования, если понятно, где искать подтверждение в коде или конфигурации. Например, для безопасности можно проверять, кто получил доступ к данным, для наблюдаемости — как дежурный узнает о сбое, для надёжности — что произойдёт при повторной доставке сообщения.

## Как часто агент доводит ревью до конца

Дважды проверили одни и те же 63 PR из 11 открытых проектов. Во втором прогоне стали напоминать агенту о приближении лимита шагов или времени. Он вынес **54 решения вместо 37**. Технических сбоев стало 8 вместо 26, ещё в одном случае агент запросил контекст.

Ложных тревог тоже стало больше — 11 вместо 3. Поэтому используем замечания как подсказки ревьюеру. [Отчёт](https://ilyascw.github.io/architecture-review-service/) · [Сравнить прогоны по каждому PR](https://ilyascw.github.io/architecture-review-service/dashboard.html#compare)

## Документация

- [Как агент выбирает правила и проверяет цитаты](docs/agent.md)
- [GitHub Actions, API и охват проверки](docs/integration.md)
- [Устройство сервиса, локальный запуск, PostgreSQL и k3s](docs/service.md)
