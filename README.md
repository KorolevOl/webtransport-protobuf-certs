# certs/ — dev TLS-сертификаты (CA + leaf)

Dev-only самоподписанный CA + серверный сертификат для **WebTransport**
(HTTPS / TLS 1.3). Нужен браузеру (secure context `https://localhost:9443`)
и H3/QUIC-edge (серверная сторона, решение (a) — [server/AGENTS.md](../server/AGENTS.md)).

> **ВНИМАНИЕ**: всё здесь — **DEV-ONLY**. Не использовать в проде, не под реальные
> домены, наружу не выставлять. `ca.key`/`leaf.key` — приватные секреты.

## Артефакты

```
ca/
├── ca.key    # приватный ключ dev-CA (ECDSA P-256)          [СЕКРЕТ]
└── ca.pem    # self-signed CA (CA:TRUE, keyCertSign, 10 лет)

leaf/
├── leaf.key  # приватный ключ сервера (ECDSA P-256)         [СЕКРЕТ]
└── leaf.pem  # server cert: SAN DNS:localhost + IP:127.0.0.1,
              # EKU serverAuth, CA:FALSE, 10 лет
```

Происхождение: CA — `CN=oleg-dev-CA`; leaf — `CN=localhost`, подписан CA.

## Генерация

```bash
cd certs
node make-certs.mjs          # создать (если ca/ и leaf/ отсутствуют)
node make-certs.mjs --force  # ПЕРЕСОЗДАТЬ (сменит пару → CA переимпортировать в браузер)
```

Скрипт:
- находит `openssl` (Git for Windows / mingw64) и **сам обеспечивает hermetic
  `openssl.cnf`** (обход битой глобальной `OPENSSL_CONF` на хосте — см.
  комментарий в `make-certs.mjs`; конфиг генерируется в корень репо,
  gitignore-нут — источник-истина: код скрипта);
- печатает, что делает; при повторном запуске — предупреждение (y/N в TTY,
  `--force` — без вопросов);
- удаляет промежуточные артефакты (CSR, `.srl`).

## Импортировать CA в хранилище Windows (один раз)

**Пользовательский store (без admin)** — достаточно для браузера текущего пользователя:

```powershell
certutil -addstore -user "Trusted Root Certification Authorities" ca/ca.pem
```

**Или GUI:** `trustcfg.msc` → «Доверенные корневые центры сертификации»
→ «Действия» → Импорт → подобрать `certs/ca/ca.pem`.

Проверить: `certutil -store -user "TrustedRootCA" oleg-dev-CA`.

## Проверка (локально, без браузера)

```bash
# сертификат и цепочка
openssl x509 -in leaf/leaf.pem -noout -ext subjectAltName,extendedKeyUsage,basicConstraints
openssl verify -CAfile ca/ca.pem leaf/leaf.pem    # → leaf/leaf.pem: OK

# живой TLS-handshake: поднять тестовый сервер на 9443 и обойти из node/curl
```

Живой сценарий (выполненный): server c `leaf.` → клиент с trusted `ca.pem`:
`status 200, TLSv1.3, cipher TLS_AES_256_GCM_SHA384`, hostname `localhost`
и `127.0.0.1` (SAN) — оба разрешаются; без CA — отказ.

> **curl-особенность**: curl на Windows идёт через Schannel и требует CRL/
> OCSP-проверку ревокации — self-signed CA без CRL выдаёт
> «the revocation status is unknown». Это **ограничение клиента curl**,
> не проблемы сертификата. Node (реальный транспорт) проверяет без CRL.

## Браузер

1. CA импортирован (выше).
2. Яндекс Browser → `https://localhost:9443` → **secure context** (челка,
   без «Not Secure»).
3. WebTransport доступен только в secure context — теперь он есть.

> **ALPN `h3`** объявляет **H3/QUIC-edge** (`server/`, не этот сервер).
> Сертификат не несёт ALPN — это протокол приложения, не TLS.

## Переиздание

`node make-certs.mjs --force` — новая пара. Старый CA перестаёт быть доверенным
для нового leaf → CA переимпортировать.
