// Checksum browser E2E on the throwaway stack in docker-compose.e2e.yml (made-up data only).
//   PLAYWRIGHT=~/.claude/render-harness/node_modules/playwright \
//   node Test/e2e/checksum-e2e.mjs <variant> <shots-dir> [--seed] [--browser chromium|firefox|webkit] [--large FILE]
// <variant> labels the run (none | harbor25 | shadcn | battlelobby) and must match the stack's theme mount.
// --seed creates users, projects, tasks and attachments on a fresh stack (refuses a used stack: exit 3);
// later runs reuse it through state.json in <shots-dir>. --large FILE hashes that local file (≥ 1 GB) and a Cancel run.
// Exit 0 = every flow passed with no page errors and no console errors from Checksum's assets.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const KB = process.env.KB_URL || 'http://localhost:8098';
const CONTAINER = 'kb-e2e-checksum';
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const [variant = 'none', shots = '/tmp/checksum-e2e'] = args.filter((a, i) => !a.startsWith('--') && !['--browser', '--large'].includes(args[i - 1]));
const browserName = flag('--browser') || 'chromium';
const largeFile = flag('--large');
const PASSWORD = 'e2e-pass-1234';
const label = `${variant}/${browserName}`;
mkdirSync(shots, { recursive: true });
const statePath = join(shots, 'state.json');
const failures = [];
const consoleErrors = [];

function check(ok, what) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${label}] ${what}`);
  if (!ok) failures.push(what);
}

const ALGOS = { md5: 'md5', sha1: 'sha1', sha256: 'sha256', sha384: 'sha384', sha512: 'sha512' };
function digests(buf) {
  const out = {};
  for (const [k, a] of Object.entries(ALGOS)) out[k] = createHash(a).update(buf).digest('hex');
  out.crc32 = (crc32(buf) >>> 0).toString(16).padStart(8, '0');
  return out;
}

let rpcId = 0;
async function rpc(method, params = {}) {
  const res = await fetch(`${KB}/jsonrpc.php`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from('admin:admin').toString('base64') },
    body: JSON.stringify({ jsonrpc: '2.0', method, id: ++rpcId, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

function sh(...cmd) {
  const r = spawnSync('docker', ['exec', CONTAINER, ...cmd], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout;
}

function sql(query, params = []) {
  const php = `$in = json_decode(stream_get_contents(STDIN), true);
$p = new PDO('sqlite:/var/www/app/data/db.sqlite'); $p->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$s = $p->prepare($in['sql']); $s->execute($in['params']); echo json_encode($s->columnCount() ? $s->fetchAll(PDO::FETCH_ASSOC) : []);`;
  const r = spawnSync('docker', ['exec', '-i', CONTAINER, 'php', '-r', php], { input: JSON.stringify({ sql: query, params }), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`sql failed: ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout || '[]');
}

async function seed() {
  const users = await rpc('getAllUsers');
  if (users.length !== 1) {
    console.error(`stack is not fresh (${users.length} users); recreate it with down -v`);
    process.exit(3);
  }
  const member = await rpc('createUser', { username: 'dana', password: PASSWORD, name: 'Dana Ruiz' });
  const project = await rpc('createProject', { name: 'Release 1.0' });
  const other = await rpc('createProject', { name: 'Payroll (private)' });
  await rpc('addProjectUser', { project_id: project, user_id: member, role: 'project-member' });
  const task = await rpc('createTask', { project_id: project, title: 'Publish the installer', owner_id: member });
  const otherTask = await rpc('createTask', { project_id: other, title: 'Quarter close' });
  const zip = randomBytes(3 * 1024 * 1024 + 17);
  const broken = randomBytes(200_000);
  const notes = Buffer.from('Release notes\n'.repeat(500));
  const b64 = (b) => b.toString('base64');
  const taskFile = await rpc('createTaskFile', { project_id: project, task_id: task, filename: 'installer-1.0.0.zip', blob: b64(zip) });
  const brokenFile = await rpc('createTaskFile', { project_id: project, task_id: task, filename: 'truncated.bin', blob: b64(broken) });
  const projectFile = await rpc('createProjectFile', { project_id: project, filename: 'release-notes.txt', blob: b64(notes) });
  const otherFile = await rpc('createTaskFile', { project_id: other, task_id: otherTask, filename: 'salaries.csv', blob: b64(Buffer.from('a,b\n1,2\n')) });
  // Truncate one stored object by 10 bytes; core still serves it as a 200.
  const path = sql('SELECT path FROM task_has_files WHERE id = ?', [brokenFile])[0].path;
  sh('truncate', '-s', String(broken.length - 10), `/var/www/app/data/files/${path}`);
  sql("UPDATE users SET theme = 'auto' WHERE id = ?", [member]);
  const state = {
    project, other, task, otherTask, member, taskFile, brokenFile, projectFile, otherFile,
    zip: digests(zip), notes: digests(notes), brokenSize: broken.length,
  };
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  return state;
}

const state = args.includes('--seed') ? await seed() : JSON.parse(readFileSync(statePath, 'utf8'));
const page_ = (params = {}) => `${KB}/?` + new URLSearchParams({ controller: 'ChecksumController', action: 'show', plugin: 'Checksum', ...params });
const browser = await pw[browserName].launch();

async function session(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
  const page = await context.newPage();
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && /checksum/i.test(m.location()?.url || m.text())) consoleErrors.push(`console: ${m.text()}`);
  });
  await page.goto(`${KB}/login`);
  await page.fill('input[name=username]', 'dana');
  await page.fill('input[name=password]', PASSWORD);
  await Promise.all([page.waitForLoadState(), page.click('form button[type=submit]')]);
  return { context, page };
}

async function shot(page, name) {
  const png = join(shots, `${variant}-${browserName}-${name}.png`);
  await page.screenshot({ path: png, fullPage: true });
  spawnSync('convert', [png, '-strip', '-quality', '80', png.replace(/\.png$/, '.webp')]);
  spawnSync('rm', ['-f', png]);
}

const readDigests = (page) => page.evaluate(() => Object.fromEntries(
  [...document.querySelectorAll('[data-digests] tr[data-algorithm]')].map((tr) => [tr.dataset.algorithm, tr.querySelector('output').textContent.trim()])));

async function waitDigests(page, expected, what, timeout = 30000) {
  try {
    await page.waitForFunction((sha) => document.querySelector('#checksum-digest-sha256')?.textContent.trim() === sha, expected.sha256, { timeout });
    const got = await readDigests(page);
    check(Object.keys(expected).every((k) => got[k] === expected[k]), `${what}: all six digests match`);
  } catch {
    check(false, `${what}: digests appeared (got ${JSON.stringify(await readDigests(page))})`);
  }
}

const { context, page } = await session();

// Request log: everything Checksum's page asks for after load.
const requests = [];
page.on('request', (r) => requests.push(`${r.method()} ${r.url()}`));

// 1. Text → six digests.
await page.goto(page_());
requests.length = 0;
const text = 'héllo wörld ✓';
await page.fill('#checksum-text', text);
await waitDigests(page, digests(Buffer.from(text)), 'text');
await shot(page, 'desktop-hash');

// 2. Verify: match and differ.
await page.click('[data-tab="verify"]');
await page.fill('#checksum-expected', `sha256:${digests(Buffer.from(text)).sha256}`);
await page.press('#checksum-expected', 'Enter');
await page.waitForTimeout(300);
const match = (await page.textContent('[data-verdict-title]'))?.trim();
const trust = (await page.textContent('[data-verdict-body]'))?.trim() || '';
check(match === 'Checksum matches — SHA-256', `verify match title (${match})`);
check(trust.includes('source you trust'), 'verify trust sentence');
await shot(page, 'desktop-verify-match');
await page.fill('#checksum-expected', 'a'.repeat(64));
await page.waitForTimeout(300);
check(((await page.textContent('[data-verdict-title]')) || '').includes('Checksum differs'), 'verify differs');

// 3. Codecs: decode to text, markup stays text, not-text → hex, swap.
await page.click('[data-tab="codec"]');
await page.click('[data-direction="decode"]');
await page.fill('#checksum-codec-input', 'PGI+eDwvYj4=');
await page.waitForTimeout(300);
check((await page.textContent('#checksum-codec-output')) === '<b>x</b>', 'base64 decodes <b>x</b> as text');
check(await page.locator('#checksum-codec-output b').count() === 0, 'decoded markup is not rendered');
await page.click('[data-swap]');
await page.waitForTimeout(300);
check((await page.inputValue('#checksum-codec-input')) === '<b>x</b>' && (await page.textContent('#checksum-codec-output')) === 'PGI+eDwvYj4=', 'swap re-encodes');
await page.click('[data-direction="decode"]');
await page.fill('#checksum-codec-input', '//4A');
await page.waitForTimeout(300);
const notText = `${await page.textContent('#checksum-codec-output')} ${await page.textContent('[data-codec-status]')}`;
check(/fffe00/.test(notText) && /Not text/.test(notText), `non-UTF-8 decode shows hex (${notText.trim()})`);
check(await page.isDisabled('[data-swap]'), 'swap disabled for non-text output');
await shot(page, 'desktop-codec');

// 4. Copy (headless clipboard may be refused: either "Copied" or the select-and-hint fallback is acceptable).
await page.click('[data-tab="hash"]');
await page.click('tr[data-algorithm="sha256"] [data-checksum-copy]');
await page.waitForTimeout(200);
const copyStatus = (await page.textContent('[data-copy-status]')) || '';
check(/Copied|Ctrl\+C/.test(copyStatus), `copy feedback (${copyStatus.trim()})`);

const own = requests.filter((r) => !/\.(css|js|png|svg|woff2?|ico)(\?|$)/.test(r));
check(own.length === 0, `no requests from typing, verify, codecs, swap, copy (${own.join(' | ')})`);

// 5. Local file.
const local = randomBytes(3 * 1024 * 1024 + 5);
await page.click('[data-source="file"]');
await page.setInputFiles('#checksum-file', { name: 'local.bin', mimeType: 'application/octet-stream', buffer: local });
await waitDigests(page, digests(local), 'local file');

// 6. Task attachment via the dropdown link on the task view.
await page.goto(`${KB}/?controller=TaskViewController&action=show&task_id=${state.task}&project_id=${state.project}`);
const href = await page.locator(`a[href*="ChecksumController"][href*="file=${state.taskFile}"]`).first().getAttribute('href').catch(() => null);
check(Boolean(href) && /file_task=/.test(href), `task attachment dropdown link (${href})`);
requests.length = 0;
await page.goto(href ? new URL(href, KB).toString() : page_({ file_task: state.task, file: state.taskFile }));
await waitDigests(page, state.zip, 'task attachment');
const fetched = requests.filter((r) => !/\.(css|js|png|svg|woff2?|ico)(\?|$)/.test(r) && !r.includes('ChecksumController') && !/\/plugins\/(?!Checksum\/)/.test(r));
check(fetched.length === 1 && fetched[0].startsWith('GET ') && /FileViewerController|\/file\/\d+\/download\//.test(fetched[0]), `only the attachment GET (${fetched.join(' | ')})`);
await shot(page, 'desktop-attachment');

// 7. Project attachment.
await page.goto(`${KB}/?controller=ProjectOverviewController&action=show&project_id=${state.project}`);
const phref = await page.locator(`a[href*="ChecksumController"][href*="file_project="]`).first().getAttribute('href').catch(() => null);
check(Boolean(phref), `project attachment dropdown link (${phref})`);
await page.goto(phref ? new URL(phref, KB).toString() : page_({ file_project: state.project, file: state.projectFile }));
await waitDigests(page, state.notes, 'project attachment');

// 8. Another project's file through the real router: core's "Page not found" (Kanboard answers it with HTTP 200),
//    the same as an unknown id, and nothing about the file rendered.
const notFound = async (params) => { const r = await page.goto(page_(params)); const html = await page.content();
  return { status: r.status(), notFound: html.includes('Page not found'), leaks: html.includes('salaries.csv') || html.includes('data-source-url="/') }; };
const unknown = await notFound({ file_task: state.task, file: 99999 });
for (const [what, params] of [['outsider file', { file_task: state.otherTask, file: state.otherFile }],
  ['mismatched task/file', { file_task: state.task, file: state.otherFile }]]) {
  const got = await notFound(params);
  check(got.notFound && !got.leaks && got.status === unknown.status, `${what} → same answer as an unknown id (${got.status}, not found: ${got.notFound})`);
}

// 9. Truncated stored object → "ended early", no digests.
await page.goto(page_({ file_task: state.task, file: state.brokenFile }));
await page.waitForFunction(() => !document.querySelector('[data-hash-status]')?.hidden, null, { timeout: 15000 }).catch(() => {});
const short = (await page.textContent('[data-hash-status]')) || '';
check(/ended early/.test(short) && (await readDigests(page)).sha256 === '', `truncated attachment (${short.trim()})`);
await shot(page, 'desktop-truncated');

// 10. Signed out mid-page → redirect message.
await page.goto(page_({ file_task: state.task, file: state.taskFile }));
await waitDigests(page, state.zip, 'attachment before sign-out');
await context.clearCookies();
await page.click('[data-source="text"]');
await page.click('[data-source="attachment"]');
await page.waitForFunction(() => !document.querySelector('[data-hash-status]')?.hidden, null, { timeout: 15000 }).catch(() => {});
const signedOut = (await page.textContent('[data-hash-status]')) || '';
check(/signed out/i.test(signedOut), `signed out mid-page (${signedOut.trim()})`);
await context.close();

// 11. Scripts disabled: the page loads and makes no Checksum requests.
{
  const { context: c2, page: p2 } = await session({ javaScriptEnabled: false });
  const reqs = [];
  p2.on('request', (r) => reqs.push(r.url()));
  const r2 = await p2.goto(page_());
  check(r2.status() === 200 && reqs.filter((u) => /FileViewerController/.test(u)).length === 0, 'scripts disabled: page loads, no attachment fetch');
  await c2.close();
}

// 12. Matrix: desktop/phone × light/dark.
for (const [name, opts] of [
  ['desktop-light', { viewport: { width: 1280, height: 800 }, colorScheme: 'light' }],
  ['desktop-dark', { viewport: { width: 1280, height: 800 }, colorScheme: 'dark' }],
  ['phone-light', { viewport: { width: 375, height: 812 }, colorScheme: 'light', isMobile: browserName !== 'firefox', hasTouch: true }],
  ['phone-dark', { viewport: { width: 375, height: 812 }, colorScheme: 'dark', isMobile: browserName !== 'firefox', hasTouch: true }],
]) {
  const { context: c, page: p } = await session(opts);
  await p.goto(page_({ file_task: state.task, file: state.taskFile }));
  await waitDigests(p, state.zip, `matrix ${name}`);
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(!overflow, `matrix ${name}: no horizontal overflow`);
  await shot(p, `matrix-${name}`);
  await c.close();
}

// 13. Large local file (Chromium): completed run vs coreutils, time and peak renderer RSS; then a Cancel run.
if (largeFile) {
  const { context: c, page: p } = await session();
  await p.goto(page_());
  await p.click('[data-source="file"]');
  const expected = {};
  for (const [k, tool] of Object.entries({ md5: 'md5sum', sha1: 'sha1sum', sha256: 'sha256sum', sha384: 'sha384sum', sha512: 'sha512sum' })) {
    expected[k] = spawnSync(tool, [largeFile], { encoding: 'utf8' }).stdout.split(' ')[0];
  }
  expected.crc32 = spawnSync('php', ['-r', `echo hash_file('crc32b', '${largeFile}');`], { encoding: 'utf8' }).stdout.trim();
  let peak = 0;
  const sampler = setInterval(() => {
    const ps = spawnSync('bash', ['-c', "ps -eo rss,args | grep -E 'chrom.*(--type=renderer|--type=utility)' | grep -v grep | awk '{s+=$1} END {print s}'"], { encoding: 'utf8' });
    peak = Math.max(peak, Number(ps.stdout.trim()) || 0);
  }, 500);
  const t0 = Date.now();
  await p.setInputFiles('#checksum-file', largeFile);
  await waitDigests(p, expected, 'large file', 15 * 60 * 1000);
  clearInterval(sampler);
  const seconds = (Date.now() - t0) / 1000;
  console.log(`large file: ${seconds.toFixed(1)} s, peak renderer+worker RSS ${(peak / 1024).toFixed(0)} MiB`);
  writeFileSync(join(shots, 'large-file.json'), JSON.stringify({ seconds, peakRssMiB: Math.round(peak / 1024), expected }, null, 2));
  await p.reload();
  await p.click('[data-source="file"]');
  await p.setInputFiles('#checksum-file', largeFile);
  await p.waitForTimeout(1500);
  await p.click('[data-cancel]');
  await p.waitForTimeout(300);
  const cancelled = (await p.textContent('[data-hash-status]')) || '';
  check(/Cancelled/.test(cancelled) && (await readDigests(p)).sha256 === '', `large file cancel (${cancelled.trim()})`);
  await c.close();
}

await browser.close();
for (const e of consoleErrors) check(false, e);
console.log(failures.length ? `\n${failures.length} failure(s)` : '\nall passed');
process.exit(failures.length ? 1 : 0);
