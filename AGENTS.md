# AGENTS.md — webtransport-protobuf-certs/ (репо #4: TLS-сертификаты + генерация)

> Правила конкретного подрепо **`webtransport-protobuf-certs/`**. Общие workspace-правила — в корневом
> [../AGENTS.md](../AGENTS.md). Приоритет: этот файл + корневой.

## Назначение

Self-signed **dev-сертификат** + **dev-CA** для WebTransport (HTTPS / TLS 1.3).
Необходим для браузера (secure context) и для H3/QUIC-edge (серверная сторона, решение
(a) — см. [webtransport-protobuf-nodejs-server/AGENTS.md](../webtransport-protobuf-nodejs-server/AGENTS.md)).

**ВНИМАНИЕ**: всё в этом репо — **dev-only**. Не использовать в проде, не под реальные
домены, наружу не выставлять.

## Раскладка

```
webtransport-protobuf-certs/
├── .git/
├── AGENTS.md            # этот файл
├── README.md            # назначение; как импортировать CA в хранилище Windows; как проверить
├── make-certs.mjs       # код генерации (Node 24; гоняет `openssl` CLI из git-bash)
├── ca/                  # локальный dev-CA (self-signed)
│   ├── ca.key           # приватный ключ CA
│   └── ca.pem           # публичный сертификат CA
└── leaf/                # серверный сертификат (подписан dev-CA)
    ├── leaf.key         # приватный ключ сервера
    └── leaf.pem         # публичный сертификат — SAN: DNS:localhost, IP:127.0.0.1
```

## Параметры сертификатов

### CA (root)
- Type: self-signed, `CA:TRUE`
- Key: **ECDSA P-256** (или RSA 4096 — на выбор, зафиксировать)
- Validity: **10 лет** (dev-удобство)
- CN: `oleg-dev-CA` (или аналогичное)

### Leaf (server)
- Type: **certificate authority: FALSE** (leaf)
- Key: **ECDSA P-256**
- **SAN (Subject Access Name) — ОБЯЗАТЕЛЬНО**:
  - `DNS:localhost`
  - `IP:127.0.0.1`
- EKU (Extended Key Usage): `serverAuth`
- Validity: **10 лет** (совпадает с CA)
- CN: `localhost`

> Без SAN `DNS:localhost` браузер **не примет** сертификат на
> `https://localhost:9443`. Без `IP:127.0.0.1` — не примет по `https://127.0.0.1:9443`.

## Команды

```bash
cd certs
# Генерация (идемпотентно):
node make-certs.mjs

# Если уже есть ca/ и leaf/ — скрипт ПРЕДУПРЕДИТ и спросит о пересоздании (не молчаливо).
# Повторный запуск — только с осознанного решения (сменит сертификаты — браузер придётся
# пересоздать CA-доверие).

node make-certs.mjs --force   # пересоздать пару (CA переимпортировать)
```

> Скрипт сам обеспечивает hermetic `openssl.cnf` (обход битой глобальной
> `OPENSSL_CONF` на хосте — чужая `v3_ca`-секция ломает `req -x509`). Конфиг
> генерируется в корень репо при каждом запуске и **не коммитится**
> (в `.gitignore`) — источник — код `make-certs.mjs`.

## Правила

- Все сертификаты — **DEV-ONLY** self-signed. Не для прода, не под реальные домены,
  наружу не выставлять.
- **Идемпотентность + логгирование**: `make-certs.mjs` печатает, что делает
  (создаёт / пересоздаёт); при повторном запуске — предупреждение.
- `openssl` — из **Git for Windows** (git-bash, `/usr/bin/openssl`); системный
  Windows-OpenSSL НЕ предполагать.
- **ALPN `h3`** — объявляется **H3/QUIC-edge** (`webtransport-protobuf-nodejs-server/`), НЕ сертификатом.
  Сертификат не несёт ALPN. Фиксируется в `webtransport-protobuf-proto/PROTOCOL.md`.
- **mTLS** для WebTransport **НЕ требуется**; клиентские сертификаты — опциональный
  флаг (`--with-client`) на будущее, по умолчанию **НЕ выпускаются**.
- `ca.key` / `leaf.key` — **секреты**, хранятся локально. Не коммитить в публичный remote.
  Репо — приватное (dev).
- `ca.pem` — публичный; в браузер нужно импортировать (процедура — в `README.md`).

## Импортировать CA в хранилище Windows (кратко)

1. `webtransport-protobuf-certs/ca/ca.pem` → конвертировать в `.crt` (или использовать как есть, Windows
   понимает PEM).
2. `certutil -addstore root <имя-ca.crt>` (admin) **ИЛИ** `trustcfg.msc` →
   «Доверенные корневые центры сертификации» → Import.
3. Проверка: Яндекс Browser → `https://localhost:9443` — должен быть **secure context**
   (челка, без «Not Secure»). Если нет — CA не импортирован или SAN не совпадает.

**Полная процедура** — в `webtransport-protobuf-certs/README.md` (сгенерировать при первом запуске).

## Команды — продолжение (в `make-certs.mjs`)

`make-certs.mjs` должен:
1. Проверить, что `ca/` и `leaf/` уже существуют — если да, **предупредить** и спросить
   переписать.
2. Сгенерировать **CA**:
   - `openssl ecparam -name prime256v1 -genkey -noout -out ca/ca.key`
   - `openssl req -x509 -new -key ca/ca.key -sha256 -days 3650 \
       -subj "/CN=oleg-dev-CA" \
       -addext "basicConstraints=critical,CA:TRUE" \
       -addext "keyUsage=critical,keyCertSign,cRLSign" \
       -out ca/ca.pem`
3. Сгенерировать **leaf**:
   - `openssl ecparam -name prime256v1 -genkey -noout -out leaf/leaf.key`
   - `openssl req -new -key leaf/leaf.key -subj "/CN=localhost" -out leaf/csr.pem`
   - Записать в `T:\leaf-ext.cnf` (или в локальный scratch):
     ```
     subjectAltName   = DNS:localhost, IP:127.0.0.1
     extendedKeyUsage = serverAuth
     keyUsage         = digitalSignature, keyEncipherment
     basicConstraints = CA:FALSE
     ```
   - `openssl x509 -req -in leaf/csr.pem -CA ca/ca.pem -CAkey ca/ca.key \
       -CAcreateserial -days 3650 -sha256 \
       -extfile <путь-к-cnf> \
       -out leaf/leaf.pem`
   - Удалить `leaf/csr.pem` и `<путь-к-cnf>` (временные артефакты).
4. Вывести чеклист: сертификаты на месте, SAN правильный, импортировать CA в браузер.

> Точные флаги `openssl` — сверять с `openssl req --help` и `openssl x509 --help`.
> Корневой [../AGENTS.md](../AGENTS.md) §4 — ссылки на каноны (WebTransport spec).

## Guardrails (свои)

- ❌ **Не использовать dev-сертификаты в проде** или под реальные домены.
- ❌ **Не выставлять** наружу (не публиковать, не share).
- ❌ Не генерировать без SAN `DNS:localhost, IP:127.0.0.1`.
- ❌ Не использовать системный Windows-OpenSSL — только git-bash `/usr/bin/openssl`.
- ❌ Не поднимать **mTLS** по умолчанию — только явный флаг.
- ⚠️ Повторный запуск `make-certs.mjs` **пересоздаёт** пару — предупреждение обязательно.

## Definition of Done (по `webtransport-protobuf-certs/`)

- [x] `make-certs.mjs` на месте; идемпотентен; логгирует; предупреждает о пересоздании.
- [x] `ca/ca.key`, `ca/ca.pem`, `leaf/leaf.key`, `leaf/leaf.pem` сгенерированы.
- [x] `leaf/leaf.pem` имеет SAN `DNS:localhost, IP:127.0.0.1`; EKU `serverAuth`; CA:FALSE.
- [x] `ca/ca.pem` имеет CA:TRUE; keyCertSign.
- [x] `README.md` с процедурой импорта CA в хранилище Windows и проверкой.
- [x] Проверка (живой TLS-handshake, 2026-08-26): `TLSv1.3`, `TLS_AES_256_GCM_SHA384`,
      HTTP 200 по `localhost` и `127.0.0.1` (SAN), refusal без CA. CA import в браузер — на
      усмотрение пользователя (команда в README).
- [x] `git status` — ключи в репо, но оно private (dev); remote не публиковать.
- [x] Первый коммит сделан (README + `make-certs.mjs` + CA/leaf).
