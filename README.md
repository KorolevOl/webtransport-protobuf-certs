# webtransport-protobuf-certs/ — dev TLS-сертификаты (CA + leaf) для WebTransport

Dev-only самоподписанный CA + серверные сертификаты для **WebTransport**
(HTTPS / TLS 1.3 поверх QUIC). Нужны браузеру (secure context `https://…:9443`)
и H3/QUIC-edge (серверная сторона — решение (a), [webtransport-protobuf-nodejs-server/AGENTS.md](../webtransport-protobuf-nodejs-server/AGENTS.md)).

> **ВНИМАНИЕ**: всё здесь — **DEV-ONLY**. Не использовать в проде, не под реальные
> домены, наружу не выставлять. `ca.key`/`leaf.key` — приватные секреты.

---

## ⭐ Главное — 3 жёстких требования браузера (Chromium / Яндекс) к WebTransport

Опровердено **живым E2E** (2026-08-28, реальный браузер → 9/9 GREEN). Обычный
HTTPS/TLS-доверия (CA в Windows-store) браузеру **недостаточно** для WebTransport-
handshake — QUIC/H3-стек Chromium проверяет **иначе**. Без всех трёх handshake
падает с `net::ERR_QUIC_PROTOCOL_ERROR.QUIC_TLS_CERTIFICATE_UNKNOWN`
(маскируется как голый `WebTransportError: Opening handshake failed`).

Go-клиент (`webtransport-go`) этих ограничений **НЕ имеет** — и потому проходит там,
где браузер падает. Это не дефект webtransport-protobuf-go-edge/Node, а требование браузера.

| # | Требование (браузер) | Как удовлетворяем |
|---|---|---|
| 1 | **`serverCertificateHashes` (pinning)** — Chrome WebTransport **НЕ читает CA из Windows trust store** (даже импортированный в `Cert:\CurrentUser\Root` — не работает) | передаём SHA-256 leaf-серта в опциях `new WebTransport(url, { serverCertificateHashes: […] })` |
| 2 | **Pinned-сертификат: ECDSA (P-256) + срок <~14 дней** — API pinning отклоняет длинноживущие (10-летний лист не проходит) | отдельный **короткий лист** `leaf-short/` (5 дней, P-256), подписан тем же CA |
| 3 | **IPv4-литерал, не `localhost`** — `localhost` резвится в `::1` (IPv6) первым, QUIC-SYN бьёт в закрытый IPv6-порт (edge слушает на IPv4) | диалить `https://127.0.0.1:9443/…`, а не `https://localhost:9443/…` |

### Pin-хэш (SHA-256 от DER сертификата)

```bash
openssl x509 -in leaf-short/leaf.pem -outform DER | sha256sum
# → e5ccd324bfe0c1072d4475bd43504195d37aad9595ddd33262ce574f3d18a150   (текущий leaf-short)
```

Как он используется на клиенте (рабочая референс-реализация — `webtransport-protobuf-go-edge/wt-e2e.html`,
`webtransport-protobuf-go-edge/wt-pinning-test.html` в корне workspace):

```js
const pin = new Uint8Array([ // 32 байта = hex-хэш выше
  0xe5,0xcc,0xd3,0x24,0xbf,0xe0,0xc1,0x07, 0x2d,0x44,0x75,0xbd,0x43,0x50,0x41,0x95,
  0xd3,0x7a,0xad,0x95,0x95,0xdd,0xd3,0x32, 0x62,0xce,0x57,0x4f,0x3d,0x18,0xa1,0x50,
]);
const wt = new WebTransport("https://127.0.0.1:9443/awp", {
  serverCertificateHashes: [{ algorithm: "sha-256", value: pin }],
  protocols: ["awp-v1"],
});
await wt.ready; // → protocol = "awp-v1"
```

> **Запомнить на будущее:** для браузера нужен **короткий ECDSA лист + pin-хэш + IPv4**.
> Go-клиенту достаточно CA-доверия (см. ниже) — поэтому `leaf/` (10 лет) там проходит,
> а для браузера берём `leaf-short/`.

---

## Артефакты

```
ca/
├── ca.key    # приватный ключ dev-CA (ECDSA P-256)            [СЕКРЕТ]
└── ca.pem    # self-signed CA (CA:TRUE, keyCertSign, 10 лет)

leaf/                 # «обычный» лист — для Go-клиента + HTTPS-secure-context
├── leaf.key           # приватный ключ сервера (ECDSA P-256)    [СЕКРЕТ]
└── leaf.pem           # SAN DNS:localhost + IP:127.0.0.1, EKU serverAuth, CA:FALSE, 10 лет
                        # ПРОХОДИТ в Go-клиенте (CA-доверие); НЕ в браузерном WebTransport (слишком длинный срок)

leaf-short/          # «короткий» лист — ТОЛЬКО для браузерного WebTransport (pinning)
├── leaf.key           # ECDSA P-256                                [СЕКРЕТ]
└── leaf.pem           # SAN DNS:localhost + IP:127.0.0.1, CA:FALSE, 5 ДНЕЙ (~<14d)
                        # SHA-256(leaf.pem DER) = e5ccd324…18a150 → serverCertificateHashes
```

Происхождение: CA — `CN=oleg-dev-CA`; оба листа — `CN=localhost`, подписаны тем же CA.
Разница — только в сроке действия и назначении (см. таблицу выше).

> Почему два листа: pinning API браузера требует короткий срок. `leaf-short/` — тот
> единственный, с которым `webtransport-protobuf-go-edge/wt-e2e.html` прошёл 9/9 в реальном Яндексе. Когда
> `leaf-short/` истечёт (5 дней) — перегенерировать новый (см. «Переиздание») и
> пересчитать pin-хэш.

---

## Генерация

```bash
cd certs
node make-certs.mjs          # создать (если ca/ и leaf/ отсутствуют)
node make-certs.mjs --force  # ПЕРЕСОЗДАТЬ (сменит пару → CA переимпортировать в браузер)
```

Скрипт:
- находит `openssl` (Git for Windows / mingw64) и **сам обеспечивает hermetic
  `openssl.cnf`** (обход битой глобальной `OPENSSL_CONF` на хосте — см. комментарий
  в `make-certs.mjs`; конфиг генерируется в корень репо, gitignore-нут — источник
  истины: код скрипта);
- печатает, что делает; при повторном запуске — предупреждение (y/N в TTY,
  `--force` — без вопросов);
- удаляет промежуточные артефакты (CSR, `.srl`).

> `make-certs.mjs` выпускает **CA + `leaf/`** (10 лет). **Короткий `leaf-short/`**
> выпускается отдельно (короткий срок — требование браузера, см. выше); команда —
> в секции «Переиздание / короткий лист».

### Короткий лист для браузера (браузерный WebTransport)

```bash
cd certs
# 5-дневный ECDSA P-256 лист, подписанный тем же CA, SAN localhost + 127.0.0.1
openssl ecparam -name prime256v1 -genkey -noout -out leaf-short/leaf.key
openssl req -new -key leaf-short/leaf.key -subj "/CN=localhost" -out leaf-short/csr.pem
# leaf-short-openssl.cnf: subjectAltName = DNS:localhost, IP:127.0.0.1; EKU serverAuth; CA:FALSE
OPENSSL_CONF=openssl.cnf openssl x509 -req -in leaf-short/csr.pem \
  -CA ca/ca.pem -CAkey ca/ca.key -CAcreateserial -days 5 -sha256 \
  -extfile leaf-short-openssl.cnf -out leaf-short/leaf.pem
rm leaf-short/csr.pem ca/ca.srl
# pin-хэш:
openssl x509 -in leaf-short/leaf.pem -outform DER | sha256sum
openssl verify -CAfile ca/ca.pem leaf-short/leaf.pem   # → OK
```

---

## Импортировать CA в хранилище Windows (один раз)

Нужно для **Go-клиента/HTTPS-secure-context** (и вообще для «обычного» TLS). Для
**браузерного WebTransport** CA в Windows-store **не помогает** — там работает
только pinning (см. ⭐-секцию выше).

**Пользовательский store (без admin)** — достаточно для браузера текущего пользователя:

```powershell
certutil -addstore -user "Trusted Root Certification Authorities" ca/ca.pem
```

**Или GUI:** `trustcfg.msc` → «Доверенные корневые центры сертификации»
→ «Действия» → Импорт → подобрать `webtransport-protobuf-certs/ca/ca.pem`.

Проверить: `certutil -store -user "TrustedRootCA" oleg-dev-CA`.

---

## Проверка (локально, без браузера)

```bash
# сертификат и цепочка
openssl x509 -in leaf/leaf.pem -noout -ext subjectAltName,extendedKeyUsage,basicConstraints
openssl verify -CAfile ca/ca.pem leaf/leaf.pem    # → leaf/leaf.pem: OK

# короткий лист (для браузера)
openssl x509 -in leaf-short/leaf.pem -noout -dates -ext subjectAltName
openssl verify -CAfile ca/ca.pem leaf-short/leaf.pem   # → OK

# живой TLS-handshake: поднять тест-сервер на 9443 и обойти из node (CA как trust anchor)
```

> **curl-особенность**: curl на Windows идёт через Schannel и требует CRL/OCSP —
> self-signed CA без CRL выдаёт «the revocation status is unknown». Это **ограничение
> клиента curl**, не дефект сертификата. Node/Go проверяют без CRL.

---

## Переиздание

**CA + обычный лист** — `node make-certs.mjs --force` (новая пара; CA переимпортировать).

**Короткий лист для браузера** — перегенерировать `leaf-short/` (когда истекут 5 дней),
пересчитать `SHA-256(leaf-short/leaf.pem DER)` и обновить его в `serverCertificateHashes`
к клиента (`webtransport-protobuf-go-edge/wt-e2e.html`, `webtransport-protobuf-go-edge/wt-pinning-test.html`). Edge поднимается с:
`AWP_EDGE_CERT=webtransport-protobuf-certs/leaf-short/leaf.pem AWP_EDGE_KEY=webtransport-protobuf-certs/leaf-short/leaf.key`.
