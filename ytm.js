#!/usr/bin/env node
'use strict';

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROW = 'ytmusic-playlist-shelf-renderer ytmusic-responsive-list-item-renderer';
const LIKE = 'ytmusic-like-button-renderer button[aria-label="Me gusta"], ytmusic-like-button-renderer button[aria-label="Like"]';
const LOGIN_URL = 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F';
const WATCH = 'https://music.youtube.com/watch?v=';

const HELP = `ytm - likes de YouTube Music por CLI

Uso:
  ytm <comando> [lista] [opciones]

  <lista> puede ser la URL de una playlist, su ID (PL...), LM (tu lista
  "Me gusta") o un fichero de IDs/URLs, una por linea.

Comandos:
  login    Abre Chrome para iniciar sesion con la cuenta que quieras.
  whoami   Muestra la cuenta con sesion activa en el perfil.
  status   Solo lectura: que tiene like y que falta. (alias: verify)
  like     Da like a lo que falta. Pase rapido por defecto y, si alguna
           pieza se le resiste a YouTube, la repite desde su pagina.
  relike   Repone el like de TODAS (renueva su fecha; sirve para reordenar).
  unlike   Quita likes.

Opciones:
  --page            Fuerza cancion a cancion (lento, maxima persistencia)
  --row             Fuerza solo el pase rapido (sin repaso posterior)
  --order=playlist  Con relike: procesa del final al principio para que
                    "Me gusta" quede en el mismo orden que la playlist
  --match=<regex>   Filtra por titulo o artista
  --from=N          Empieza en la pieza N (piezas unicas: las repetidas
                    cuentan una sola vez)
  --limit=N         Procesa como maximo N piezas
  --dry-run         No pulsa nada, solo informa
  --profile=<dir>   Perfil de navegador por cuenta (def: .profile)
  --pause-min=N --pause-max=N   Pausa aleatoria entre acciones en ms
                    (def 700-1600)
  --report=<base>   Reporte de salida: <base>.json y <base>.csv
                    (def: ytm-report para like/relike/unlike,
                    ytm-status para status)
  --headless        Sin ventana (recomendado para status)
  --help            Muestra esta ayuda

Ejemplos:
  ytm login --profile=~/.ytm/micuenta
  ytm whoami
  ytm status LM
  ytm status "https://music.youtube.com/playlist?list=PLxxx" --limit=20
  ytm like PLxxx
  ytm like PLxxx --match="Daft Punk" --dry-run
  ytm unlike PLxxx
  ytm relike PLxxx --order=playlist
`;

function parseArgs(argv) {
  const out = { _: [] };
  for (const a of argv) {
    if (!a.startsWith('--')) {
      out._.push(a);
      continue;
    }
    const body = a.slice(2);
    const eq = body.indexOf('=');
    if (eq === -1) out[body] = true;
    else out[body.slice(0, eq)] = body.slice(eq + 1);
  }
  return out;
}

const num = (v, d) => (v === undefined || v === true ? d : Number(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a));

function profileOf(args) {
  const p = args.profile ? String(args.profile) : path.join(__dirname, '.profile');
  return path.isAbsolute(p) ? p : path.resolve(p);
}

function resolveSource(src) {
  if (!src || src === true) return null;
  const s = String(src);
  if (['LM', 'lm', 'likes', 'me-gusta'].includes(s)) return { type: 'playlist', id: 'LM' };
  if (fs.existsSync(s) && fs.statSync(s).isFile()) return { type: 'file', file: s };
  const m = s.match(/[?&]list=([\w-]+)/);
  if (m) return { type: 'playlist', id: m[1] };
  if (/^[\w-]{10,}$/.test(s)) return { type: 'playlist', id: s };
  return null;
}

const urlOf = (source) => `https://music.youtube.com/playlist?list=${source.id}`;

function readIds(file) {
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => (l.match(/[?&]v=([\w-]{11})/) || [])[1] || (/^[\w-]{11}$/.test(l) ? l : null))
    .filter(Boolean);
}

function ctxOptions(headless) {
  const opts = {
    headless,
    viewport: null,
    locale: 'es-ES',
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
    ignoreDefaultArgs: ['--enable-automation'],
  };
  if (headless) {
    opts.userAgent =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  }
  return opts;
}

async function launch(profile, headless) {
  fs.mkdirSync(profile, { recursive: true });
  const opts = ctxOptions(headless);
  try {
    return await chromium.launchPersistentContext(profile, { ...opts, channel: 'chrome' });
  } catch (e) {
    if (!/channel|chrome/i.test(e.message)) throw e;
    return await chromium.launchPersistentContext(profile, opts);
  }
}

async function withPage(args, fn, headless) {
  const profile = profileOf(args);
  const context = await launch(profile, headless || !!args.headless);
  const page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(15000);
  try {
    return await fn(context, page, profile);
  } finally {
    await context.close().catch(() => {});
  }
}

async function isLoggedIn(context) {
  const cookies = await context.cookies();
  return cookies.some(
    (c) => ['SID', '__Secure-1PSID', '__Secure-3PSID'].includes(c.name) && /google\.com$/.test(c.domain)
  );
}

async function requireSession(context, profile) {
  if (await isLoggedIn(context)) return true;
  console.error(`ERROR: no hay sesion guardada en ${profile}`);
  console.error(`Inicia sesion con: ytm login --profile=${profile}`);
  return false;
}

async function acceptConsent(page) {
  if (!page.url().includes('consent.youtube.com')) return;
  const accept = page.getByRole('button', { name: /aceptar todo|accept all/i });
  if (await accept.count()) {
    await accept.first().click();
    await page.waitForURL(/music\.youtube\.com/, { timeout: 20000 }).catch(() => {});
  }
}

function rowByVid(page, vid) {
  return page.locator(ROW).filter({ has: page.locator(`a[href*="v=${vid}"]`) }).first();
}

async function collectPlaylist(page, { stopAt = 0, onVisible = null } = {}) {
  await page.waitForSelector(ROW, { timeout: 30000 });
  await page.waitForTimeout(1500);

  const snapshot = () =>
    page.evaluate((sel) => {
      return [...document.querySelectorAll(sel)].map((el) => {
        const a = el.querySelector('a[href*="watch?v="]');
        const b = el.querySelector(
          'ytmusic-like-button-renderer button[aria-label="Me gusta"], ytmusic-like-button-renderer button[aria-label="Like"]'
        );
        return {
          vid: ((a?.getAttribute('href') || '').match(/[?&]v=([\w-]{11})/) || [])[1] || '',
          title: el.querySelector('yt-formatted-string.title')?.textContent?.trim() || '',
          artist: el.querySelector('.secondary-flex-columns yt-formatted-string')?.textContent?.trim() || '',
          hasButton: !!b,
          pressed: b ? b.getAttribute('aria-pressed') : null,
        };
      });
    }, ROW);

  const box = await page.locator(ROW).first().boundingBox().catch(() => null);
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + 80);

  const seen = new Map();
  let prev = 0;
  let stable = 0;
  for (let i = 0; i < 700 && stable < 40; i++) {
    const rows = await snapshot();
    for (const r of rows) if (r.vid && !seen.has(r.vid)) seen.set(r.vid, r);
    if (onVisible && (await onVisible(rows)) === 'stop') break;
    if (stopAt && seen.size >= stopAt) break;
    if (seen.size === prev) stable++;
    else stable = 0;
    prev = seen.size;
    await page.mouse.wheel(0, 1000);
    await page.waitForTimeout(280);
  }
  return [...seen.values()];
}

async function waitRowPressed(page, vid, want) {
  await page.waitForFunction(
    ({ sel, vid, want }) => {
      const row = [...document.querySelectorAll(sel)].find((el) =>
        (el.querySelector('a[href*="watch?v="]')?.getAttribute('href') || '').includes(`v=${vid}`)
      );
      const b = row?.querySelector(
        'ytmusic-like-button-renderer button[aria-label="Me gusta"], ytmusic-like-button-renderer button[aria-label="Like"]'
      );
      return b?.getAttribute('aria-pressed') === want;
    },
    { sel: ROW, vid, want },
    { timeout: 9000 }
  );
}

async function actOnRow(page, r, action) {
  const row = rowByVid(page, r.vid);
  const btn = row.locator(LIKE).first();
  if (!(await btn.count())) return 'no-button';
  const pressed = await btn.getAttribute('aria-pressed');

  if (action === 'unlike') {
    if (pressed !== 'true') return 'skipped';
    await btn.click();
    await waitRowPressed(page, r.vid, 'false');
    return 'unliked';
  }
  if (pressed === 'true') {
    await btn.click();
    await waitRowPressed(page, r.vid, 'false');
    await sleep(rnd(250, 700));
  }
  await btn.click();
  await waitRowPressed(page, r.vid, 'true');
  return pressed === 'true' ? 'refreshed' : 'liked';
}

async function actOnPage(page, vid, action) {
  await page.goto(WATCH + vid, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(rnd(1600, 2400));
  const btn = page.locator(LIKE).first();
  if (!(await btn.count())) return 'no-button';
  const pressed = await btn.getAttribute('aria-pressed');

  const wait = async (want) =>
    page.waitForFunction(
      ({ want }) => {
        const b = document.querySelector(
          'ytmusic-like-button-renderer button[aria-label="Me gusta"], ytmusic-like-button-renderer button[aria-label="Like"]'
        );
        return b?.getAttribute('aria-pressed') === want;
      },
      { want },
      { timeout: 9000 }
    );

  if (action === 'unlike') {
    if (pressed !== 'true') return 'skipped';
    await btn.click({ force: true });
    await wait('false');
    return 'unliked';
  }
  if (pressed === 'true') {
    await btn.click({ force: true });
    await wait('false');
    await sleep(rnd(250, 700));
  }
  await btn.click({ force: true });
  await wait('true');
  return pressed === 'true' ? 'refreshed' : 'liked';
}

function targetOf(action, r) {
  const liked = r.pressed === 'true';
  if (action === 'unlike') return liked;
  if (action === 'relike') return true;
  return !liked;
}

function pick(r) {
  return { vid: r.vid, title: r.title, artist: r.artist };
}

function matcher(args) {
  if (!args.match || args.match === true) return () => true;
  const re = new RegExp(String(args.match), 'i');
  return (r) => re.test(`${r.title} ${r.artist}`);
}

function tally(items) {
  const t = {};
  for (const it of items) t[it.status] = (t[it.status] || 0) + 1;
  return t;
}

function writeReport(base, data) {
  fs.writeFileSync(`${base}.json`, JSON.stringify(data, null, 2));
  const esc = (s) => String(s ?? '').replace(/"/g, "'");
  const csv = ['status,videoId,title,artist']
    .concat((data.items || []).map((i) => `${i.status},"${i.vid || ''}","${esc(i.title)}","${esc(i.artist)}"`))
    .join('\n');
  fs.writeFileSync(`${base}.csv`, csv);
}

function cfgOf(args, action, source) {
  return {
    action,
    source,
    from: Math.max(1, num(args.from, 1)),
    limit: num(args.limit, 0),
    dryRun: !!args['dry-run'],
    pauseMin: num(args['pause-min'], 700),
    pauseMax: num(args['pause-max'], 1600),
    matches: matcher(args),
    reportBase: path.resolve(String(args.report || (action === 'status' ? 'ytm-status' : 'ytm-report'))),
  };
}

function requireSource(args, positional) {
  const source = resolveSource(positional !== undefined ? positional : args.source);
  if (!source) {
    const got = positional !== undefined ? positional : args.source;
    console.error(
      got && got !== true
        ? `ERROR: lista no reconocida: ${got}. Usa URL de playlist, ID, LM o un fichero existente. Ver ytm help.`
        : 'ERROR: falta la lista (URL de playlist, ID, LM o fichero de IDs). Ver ytm help.'
    );
    process.exitCode = 1;
    return null;
  }
  return source;
}

function inRange(cfg, idx) {
  return idx >= cfg.from - 1 && (!cfg.limit || idx < cfg.from - 1 + cfg.limit);
}

async function cmdLogin(args) {
  const profile = profileOf(args);
  const context = await launch(profile, false);
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded' });

  console.log(`Perfil: ${profile}`);
  console.log('Inicia sesion en la ventana de Chrome (email, contrasena, 2FA).');
  console.log('Esperando a detectar la sesion...');

  const started = Date.now();
  while (Date.now() - started < 15 * 60 * 1000) {
    try {
      if (!context.pages().length) break;
      if (await isLoggedIn(context).catch(() => false)) {
        await page.waitForTimeout(3000);
        await context.storageState({ path: path.join(profile, 'storage-state.json') }).catch(() => {});
        console.log('OK: sesion guardada. Ya puedes cerrar la ventana o seguir usandola.');
        break;
      }
      await page.waitForTimeout(2000);
    } catch (_) {
      break;
    }
  }

  if (!(await isLoggedIn(context).catch(() => false))) console.log('No se detecto sesion (timeout o ventana cerrada).');
  await context.close().catch(() => {});
}

async function cmdWhoami(args) {
  const profile = profileOf(args);
  await withPage(args, async (context, page) => {
    await page.goto('https://music.youtube.com', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    const bodyText = await page.evaluate(() => document.body.innerText || '');
    const active = !/Iniciar sesión/i.test(bodyText);

    let account = '';
    if (active) {
      try {
        const avatar = page
          .locator('ytmusic-nav-bar button[aria-label="Abrir menú de avatar"], ytmusic-nav-bar button[aria-label*="avatar" i]')
          .first();
        if (await avatar.count()) {
          await avatar.click();
          await page.waitForTimeout(2500);
          account = await page.evaluate(() => {
            const lines = (document.body.innerText || '').split('\n').map((l) => l.trim());
            return (
              lines.find((l) => /^[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ' ]{3,40}$/.test(l) && l.split(' ').filter(Boolean).length >= 2) ||
              ''
            );
          });
          await page.keyboard.press('Escape').catch(() => {});
        }
      } catch (_) {}
    }

    console.log(`Perfil: ${profile}`);
    console.log(`Sesion: ${active ? 'activa' : 'no activa (ejecuta ytm login)'}`);
    if (account) console.log(`Cuenta: ${account}`);
  });
}

async function cmdStatus(args, positional) {
  const source = requireSource(args, positional);
  if (!source) return;
  const cfg = cfgOf(args, 'status', source);

  if (source.type === 'file') {
    const ids = readIds(source.file);
    console.log(`Fichero: ${source.file} | ${ids.length} IDs (usa ytm like <fichero> para actuar sobre ellos)`);
    return;
  }

  let items = [];
  await withPage(args, async (context, page, profile) => {
    if (!(await requireSession(context, profile))) return;
    await page.goto(urlOf(source), { waitUntil: 'domcontentloaded' });
    await acceptConsent(page);
    items = await collectPlaylist(page, { stopAt: cfg.limit ? cfg.from + cfg.limit : 0 });
  });

  const slice = items.map((r, i) => ({ r, i })).filter(({ r, i }) => inRange(cfg, i) && cfg.matches(r));
  const liked = slice.filter(({ r }) => r.pressed === 'true');
  const missing = slice.filter(({ r }) => r.pressed === 'false');
  const noButton = slice.filter(({ r }) => !r.hasButton);

  console.log(`Lista: ${positional} | piezas unicas: ${items.length} | revisadas: ${slice.length}`);
  console.log(`Con like: ${liked.length}`);
  console.log(`Sin like: ${missing.length}`);
  console.log(`Sin boton (no disponibles): ${noButton.length}`);
  missing.forEach(({ r }) => console.log(`  SIN LIKE  ${r.title} - ${r.artist} [${r.vid}]`));
  noButton.forEach(({ r }) => console.log(`  SIN BOTON ${r.title} - ${r.artist} [${r.vid}]`));

  writeReport(cfg.reportBase, {
    command: 'status',
    source: String(positional),
    items: slice.map(({ r }) => ({ ...pick(r), status: !r.hasButton ? 'no-button' : r.pressed === 'true' ? 'liked' : 'unliked' })),
  });
  console.log(`Reporte: ${cfg.reportBase}.json / .csv`);
}

async function pagePass(context, page, profile, cfg, items, report) {
  if (!(await requireSession(context, profile))) return;
  let n = cfg.from - 1;
  for (const r of items) {
    n++;
    if (!cfg.matches(r)) {
      report.items.push({ ...pick(r), status: 'skipped' });
      continue;
    }
    if (cfg.dryRun) {
      console.log(`[${n}] ${cfg.action.toUpperCase().padEnd(7)} ${r.title || r.vid}`);
      report.items.push({ ...pick(r), status: `would-${cfg.action}` });
      continue;
    }
    let status;
    try {
      status = await actOnPage(page, r.vid, cfg.action);
    } catch (e) {
      status = `failed: ${e.message.split('\n')[0]}`;
    }
    console.log(`[${n}] ${status.toUpperCase().padEnd(9)} ${r.title || r.vid}`);
    report.items.push({ ...pick(r), status });
    await sleep(rnd(cfg.pauseMin, cfg.pauseMax));
  }
}

async function cmdLike(args, positional, action) {
  const source = requireSource(args, positional);
  if (!source) return;
  const cfg = cfgOf(args, action, source);
  const via = source.type === 'file' || args.order === 'playlist' ? 'page' : args.page ? 'page' : args.row ? 'row' : 'auto';

  const report = { command: action, source: String(positional), via, startedAt: new Date().toISOString(), dryRun: cfg.dryRun, items: [] };

  if (via === 'page' || source.type === 'file') {
    let items = [];
    if (source.type === 'file') {
      items = readIds(source.file).map((vid, i) => ({ vid, title: '', artist: '', pressed: null, i }));
      const slice = items.filter((r, i) => inRange(cfg, i));
      console.log(`${slice.length} piezas del fichero | modo: pagina${cfg.dryRun ? ' | DRY-RUN' : ''}\n`);
      await withPage(args, (context, page, profile) => pagePass(context, page, profile, cfg, slice, report));
    } else {
      let collected = [];
      await withPage(args, async (context, page, profile) => {
        if (!(await requireSession(context, profile))) return;
        await page.goto(urlOf(source), { waitUntil: 'domcontentloaded' });
        await acceptConsent(page);
        collected = await collectPlaylist(page, { stopAt: cfg.limit ? cfg.from + cfg.limit : 0 });
      });
      let slice = collected.map((r, i) => ({ r, i })).filter(({ r, i }) => inRange(cfg, i) && cfg.matches(r));
      if (action === 'relike' && args.order === 'playlist') slice.reverse();
      const targets = slice.filter(({ r }) => targetOf(action, r)).map(({ r }) => r);
      console.log(`${collected.length} piezas unicas | objetivo: ${action} | modo: pagina${cfg.dryRun ? ' | DRY-RUN' : ''}\n`);
      await withPage(args, (context, page, profile) => pagePass(context, page, profile, cfg, targets, report));
    }
  } else {
    await withPage(args, async (context, page, profile) => {
      if (!(await requireSession(context, profile))) return;
      await page.goto(urlOf(source), { waitUntil: 'domcontentloaded' });
      await acceptConsent(page);
      console.log(`Objetivo: ${action} | modo: rapido${via === 'auto' ? ' + repaso' : ''}${cfg.dryRun ? ' | DRY-RUN' : ''}\n`);

      let order = 0;
      const done = new Set();
      let skipped = 0;
      await collectPlaylist(page, {
        stopAt: cfg.limit ? cfg.from + cfg.limit : 0,
        onVisible: async (rows) => {
          for (const r of rows) {
            if (!r.vid || done.has(r.vid)) continue;
            done.add(r.vid);
            order++;
            if (order < cfg.from) continue;
            if (cfg.limit && order >= cfg.from + cfg.limit) return 'stop';
            if (!cfg.matches(r) || !targetOf(action, r)) {
              skipped++;
              report.items.push({ ...pick(r), status: 'skipped' });
              continue;
            }
            if (cfg.dryRun) {
              console.log(`[${order}] ${action.toUpperCase().padEnd(7)} ${r.title} - ${r.artist}`);
              report.items.push({ ...pick(r), status: `would-${action}` });
              continue;
            }
            let status;
            try {
              status = await actOnRow(page, r, action);
            } catch (e) {
              status = `failed: ${e.message.split('\n')[0]}`;
            }
            console.log(`[${order}] ${status.toUpperCase().padEnd(9)} ${r.title} - ${r.artist}`);
            report.items.push({ ...pick(r), status });
            await sleep(rnd(cfg.pauseMin, cfg.pauseMax));
          }
        },
      });
      if (skipped) console.log(`\n(${skipped} ya estaban en el estado pedido)`);

      if (via === 'auto' && !cfg.dryRun) {
        await page.goto(urlOf(source), { waitUntil: 'domcontentloaded' });
        await acceptConsent(page);
        const fresh = await collectPlaylist(page, { stopAt: cfg.limit ? cfg.from + cfg.limit : 0 });
        const leftovers = fresh
          .map((r, i) => ({ r, i }))
          .filter(({ r, i }) => r.hasButton && r.vid && inRange(cfg, i) && cfg.matches(r) && targetOf(action, r))
          .map(({ r }) => r);
        if (leftovers.length) {
          console.log(`\nRepaso por pagina: ${leftovers.length} piezas que YouTube revirtio o no tienen boton en la fila\n`);
          await pagePass(context, page, profile, cfg, leftovers, report);
        }
      }
    });
  }

  report.finishedAt = new Date().toISOString();
  report.summary = tally(report.items);
  writeReport(cfg.reportBase, report);
  console.log('\n=== RESUMEN ===');
  for (const [k, v] of Object.entries(report.summary)) console.log(`  ${k}: ${v}`);
  console.log(`Reporte: ${cfg.reportBase}.json / .csv`);
}

if (require.main === module) {
  (async () => {
    const args = parseArgs(process.argv.slice(2));
    const cmd = String(args._[0] || 'help').toLowerCase();
    const positional = args._[1];
    try {
      if (cmd === 'help' || args.help) console.log(HELP);
      else if (cmd === 'login') await cmdLogin(args);
      else if (cmd === 'whoami') await cmdWhoami(args);
      else if (cmd === 'status' || cmd === 'verify') await cmdStatus(args, positional);
      else if (cmd === 'like') await cmdLike(args, positional, 'like');
      else if (cmd === 'relike') await cmdLike(args, positional, 'relike');
      else if (cmd === 'unlike') await cmdLike(args, positional, 'unlike');
      else {
        console.error(`Comando desconocido: ${cmd}\n`);
        console.log(HELP);
        process.exitCode = 1;
      }
    } catch (e) {
      console.error('FATAL:', e.message.split('\n')[0]);
      process.exitCode = 1;
    }
    process.exit(process.exitCode || 0);
  })();
}

module.exports = { parseArgs, resolveSource, readIds, targetOf, matcher };
