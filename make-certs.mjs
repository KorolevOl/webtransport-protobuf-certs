#!/usr/bin/env node
// make-certs.mjs — dev TLS: self-signed CA + leaf (подписан CA) для WebTransport.
//
// Выдаёт:
//   ca/ca.key   — ECDSA P-256 ключ dev-CA (САКРЕТ; локально, не публичный remote)
//   ca/ca.pem   — self-signed CA (CA:TRUE, keyCertSign)
//   leaf/leaf.key  — ECDSA P-256 ключ сервера (САКРЕТ)
//   leaf/leaf.pem  — leaf (CA:FALSE, SAN DNS:localhost + IP:127.0.0.1, EKU serverAuth)
//
// Параметры (зафиксированы в certs/AGENTS.md §«Параметры сертификатов»):
//   CA   — self-signed, CA:TRUE, ECDSA P-256, 10 лет, CN=oleg-dev-CA
//   leaf — CA:FALSE, ECDSA P-256, SAN DNS:localhost + IP:127.0.0.1,
//          EKU serverAuth, 10 лет, CN=localhost
//
// Правила (certs/AGENTS.md):
//   - DEV-ONLY (не для прода, не наружу);
//   - идемпотентность + логирование; при повторном запуске — предупреждение;
//   - openssl = из Git for Windows (git-bash, /usr/bin/openssl), не системный;
//   - mTLS НЕ по умолчанию.
//
// Использование:
//   node make-certs.mjs            # создать (если ca/ и leaf/ отсутствуют)
//   node make-certs.mjs --force    # пересоздать (сменит пару; браузер — переимпортировать CA)
//
// Идиомпотентность: если ca/ и leaf/ уже есть — отказ без --force (TTY: y/N).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // = certs/
const CA_DIR = path.join(HERE, 'ca');
const LEAF_DIR = path.join(HERE, 'leaf');
const DAYS = 3650; // 10 лет (dev-удобство)
const CA_CN = 'oleg-dev-CA';
const LEAF_CN = 'localhost';
const SAN = 'DNS:localhost, IP:127.0.0.1';

const FORCE = process.argv.includes('--force');

const log = (...a) => console.log('[make-certs]', ...a);
function die(msg, code = 1) {
  console.error('[make-certs] ERROR:', msg);
  process.exit(code);
}

// --- Найти openssl (Git for Windows), проверить версию. ----------------
// Кандидаты: PATH, затем типовые пути Git for Windows (Win) + системный (POSIX).
function findOpenSSL() {
  const cands = [
    'openssl',
    '/usr/bin/openssl',
    '/mingw64/bin/openssl',
    'C:/Program Files/Git/usr/bin/openssl',
    'C:/Program Files (x86)/Git/usr/bin/openssl',
  ];
  for (const c of cands) {
    try {
      const v = execFileSync(c, ['version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      log(`openssl → ${c} (${v})`);
      return c;
    } catch {
      /* try next */
    }
  }
  die('openssl не найден. Нужен Git for Windows (/usr/bin/openssl) или openssl в PATH.');
}

// Hermetic openssl-конфиг: глобальная OPENSSL_CONF на хосте может указывать на
// openssl.cfg ДРУГОЙ сборки (напр. C:\Program Files\OpenSSL-Win64), чья v3_ca-секция
// содержит опции (keyid:nonss,issuer:nonss), которые текущий бинар не парсит →
// «Error checking x509 extension section v3_ca». Обход: свой минимальный конфиг.
function ensureOpenSSLConf() {
  const conf = path.join(HERE, 'openssl.cnf');
  const content =
    '# AWP minimal openssl config (hermetic; не зависит от глобальной OPENSSL_CONF)\n' +
    '[ awp_ca ]\n' +
    'basicConstraints = critical, CA:TRUE\n' +
    'keyUsage = critical, keyCertSign, cRLSign\n' +
    'subjectKeyIdentifier = hash\n' +
    '\n' +
    '[ awp_leaf ]\n' +
    'basicConstraints = critical, CA:FALSE\n' +
    'keyUsage = critical, digitalSignature, keyEncipherment\n' +
    'extendedKeyUsage = serverAuth\n' +
    'subjectAltName = ' + SAN + '\n' +
    'authorityKeyIdentifier = keyid, issuer\n' +
    'subjectKeyIdentifier = hash\n' +
    '\n';
  fs.writeFileSync(conf, content, 'utf8');
  process.env['OPENSSL_CONF'] = conf.replace(/\//g, path.sep); // нативный путь для Windows-бинара
  log(`hermetic openssl.conf → ${conf}`);
  return conf;
}

const openssl = findOpenSSL();
const CONF = ensureOpenSSLConf();
function run(args, opts = {}) {
  // execFileSync — без shell (нет инъекции), args-массивом.
  execFileSync(openssl, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts });
}

// --- Idempotency guard. ------------------------------------------------
const caKey = path.join(CA_DIR, 'ca.key');
const caPem = path.join(CA_DIR, 'ca.pem');
const leafKey = path.join(LEAF_DIR, 'leaf.key');
const leafPem = path.join(LEAF_DIR, 'leaf.pem');
const existing = [caKey, caPem, leafKey, leafPem].filter((p) => fs.existsSync(p));

if (existing.length > 0) {
  log(`Обнаружены существующие артефакты: ${existing.map((p) => path.relative(HERE, p)).join(', ')}`);
  if (FORCE) {
    log('--force — пересоздаю пару. ВНИМАНИЕ: браузер потребуется переимпортировать CA.');
  } else if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ok = await new Promise((resolve) =>
      rl.question('Пересоздать? Это сменит сертификаты (нужен повторный импорт CA). [y/N] ', (a) => {
        rl.close();
        resolve(/^y(es)?$/i.test(a.trim()));
      }),
    );
    if (!ok) die('Отменено (используйте --force для пересоздания).', 3);
  } else {
    die('Артефакты уже существуют. Для пересоздания запустите с --force (interactive prompt недоступен).', 3);
  }
}

// --- Генерация. ---------------------------------------------------------
log('Создаю каталоги ca/ и leaf/ …');
fs.mkdirSync(CA_DIR, { recursive: true });
fs.mkdirSync(LEAF_DIR, { recursive: true });

// CA: ключ + self-signed (-extensions → секция awp_ca в hermetic-конфиге).
log('CA: ключ ECDSA P-256 → ca/ca.key');
run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', caKey]);
log('CA: self-signed сертификат → ca/ca.pem (CA:TRUE, keyCertSign, 10 лет, CN=' + CA_CN + ')');
run([
  'req', '-x509', '-new', '-key', caKey,
  '-sha256', '-days', String(DAYS),
  '-subj', `/CN=${CA_CN}`,
  '-config', CONF, '-extensions', 'awp_ca',
  '-out', caPem,
]);

// leaf: ключ + CSR + подпись CA (секция awp_leaf: SAN + EKU + keyUsage + CA:FALSE).
log('leaf: ключ ECDSA P-256 → leaf/leaf.key');
run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', leafKey]);

const csr = path.join(LEAF_DIR, 'leaf.csr');
log('leaf: CSR');
run(['req', '-new', '-key', leafKey, '-subj', `/CN=${LEAF_CN}`, '-out', csr]);

log('leaf: подпись CA + SAN DNS:localhost,IP:127.0.0.1 + EKU serverAuth + CA:FALSE → leaf/leaf.pem');
run([
  'x509', '-req',
  '-in', csr,
  '-CA', caPem, '-CAkey', caKey, '-CAcreateserial',
  '-days', String(DAYS), '-sha256',
  '-extfile', CONF, '-extensions', 'awp_leaf',
  '-out', leafPem,
]);

// Чистка промежуточных артефактов (CSR + .srl).
for (const tmp of [csr, path.join(CA_DIR, 'ca.srl')]) {
  try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
}

// --- Верификация + чеклист. -------------------------------------------
log('Готово. Сертификаты:');
log('  ca/ca.key   ' + (fs.existsSync(caKey) ? '✓' : '✗'));
log('  ca/ca.pem   ' + (fs.existsSync(caPem) ? '✓' : '✗'));
log('  leaf/leaf.key ' + (fs.existsSync(leafKey) ? '✓' : '✗'));
log('  leaf/leaf.pem ' + (fs.existsSync(leafPem) ? '✓' : '✗'));
log('');
log('Чеклист:');
log('  1) Проверить SAN:    node -e "require(\'child_process\').execFileSync(\'openssl\',[\'x509\',\'-in\',\'leaf/leaf.pem\',\'-noout\',\'-ext\',\'subjectAltName\'],{stdio:\'inherit\'})"');
log('  2) Проверить цепь:   openssl verify -CAfile ca/ca.pem leaf/leaf.pem');
log('  3) Импортировать CA в Windows (см. README.md):');
log('       certutil -addstore -user "TrustedRootCA" ca/ca.pem   (user, без admin)');
log('       ИЛИ: trustcfg.msc → Доверенные корневые центры → Импорт');
log('  4) Проверка в браузере: Яндекс Browser → https://localhost:9443 → secure context (челка).');
log('');
log('NOTE: все артефакты DEV-ONLY. ca.key/leaf.key — приватные; не выставлять наружу,');
log('      не коммитить в публичный remote. Репо — private (dev).');
