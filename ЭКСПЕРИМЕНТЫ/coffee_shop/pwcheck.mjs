// Smoke-тест кофейни в headless Edge через CDP (без внешних зависимостей).
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve('.');
const SHOTS = path.join(ROOT, 'shots');
mkdirSync(SHOTS, { recursive: true });
const profile = path.join(ROOT, '.edge-profile');
try { rmSync(profile, { recursive: true, force: true }); } catch {}

const url = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const port = 9333;
const proc = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1400,900',
  '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });

async function getJson(p) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}${p}`); return await r.json(); }
    catch { await sleep(250); }
  }
  throw new Error('CDP not reachable');
}

async function main() {
  const list = await getJson('/json/list');
  const target = list.find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const logs = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === 'Runtime.consoleAPICalled') {
      logs.push(msg.params.type + ': ' + msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '));
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      logs.push('EXCEPTION: ' + (d.exception?.description || d.text));
    } else if (msg.method === 'Log.entryAdded') {
      logs.push('LOG(' + msg.params.entry.level + '): ' + msg.params.entry.text);
    }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text + ' ' + (r.result.exceptionDetails.exception?.description || ''));
    return r.result?.result?.value;
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(SHOTS, name), Buffer.from(r.result.data, 'base64'));
  };

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await sleep(1200);
  await shot('01-start.png');

  const report = {};
  report.hasDOP = await evaluate('!!window.DOP');
  report.hasMOKKO = await evaluate('!!window.MOKKO');
  report.phase = await evaluate('MOKKO.G.phase');
  report.buttons = await evaluate('document.querySelectorAll(".station").length');

  // Начать игру
  await evaluate('document.getElementById("btn-start").click()');
  await sleep(1500);
  report.phaseAfterStart = await evaluate('MOKKO.G.phase');
  report.customerCount = await evaluate('MOKKO.G.customers.length');
  await shot('02-day-start.png');

  // Играем: зерно → помол → экстракция (программно)
  await evaluate('MOKKO.loadBean()');
  await sleep(200);
  await evaluate('MOKKO.startGrind()');
  await sleep(400);
  await evaluate('document.getElementById("actions").querySelector(".act").click()');
  await sleep(1200);
  report.cupAfterGrind = await evaluate('JSON.stringify(MOKKO.G.cup && {g: MOKKO.G.cup.ground})');
  await shot('03-grind.png');

  await evaluate('MOKKO.setStation("extract"); MOKKO.startExtract();');
  await sleep(300);
  await shot('04-extract.png');
  await evaluate('(()=>{const b=document.getElementById("flow-btn"); b.onpointerdown({button:0,preventDefault(){}});})()');
  await sleep(1500);
  await evaluate('(()=>{const b=document.getElementById("flow-btn"); b.onpointerup({preventDefault(){}});})()');
  await sleep(600);
  report.cupAfterExtract = await evaluate('JSON.stringify(MOKKO.G.cup && {c: MOKKO.G.cup.coffee})');

  await evaluate('MOKKO.setStation("milk"); MOKKO.startMilk();');
  await sleep(500);
  await shot('05-milk.png');
  await evaluate('(()=>{const b=document.getElementById("hold-bar"); b.onpointerdown({button:0,preventDefault(){}});})()');
  await sleep(500);
  await evaluate('(()=>{const b=document.getElementById("hold-bar"); b.onpointerup({preventDefault(){}});})()');
  await sleep(900);
  report.cupAfterMilk = await evaluate('JSON.stringify(MOKKO.G.cup && {m: MOKKO.G.cup.milk, f: MOKKO.G.cup.foam})');
  await shot('06-after-milk.png');

  await evaluate('MOKKO.setStation("pour"); MOKKO.pourSimple();');
  await sleep(500);
  report.cupAfterPour = await evaluate('JSON.stringify(MOKKO.G.cup)');
  await shot('07-poured.png');

  await evaluate('MOKKO.serveOrder()');
  await sleep(600);
  report.afterServe = await evaluate('JSON.stringify({money: MOKKO.state.money, served: MOKKO.G.shiftStats.served, mood: MOKKO.G.customers.length})');
  await shot('08-served.png');

  // Быстрый досрочный конец дня
  await evaluate('MOKKO.G.shiftT = 100');
  await sleep(800);
  report.phaseAfterEnd = await evaluate('MOKKO.G.phase');
  await shot('09-dayend.png');
  report.endText = await evaluate('document.getElementById("goal-result").innerText');

  // Статистика
  await evaluate('document.getElementById("btn-open-stats") && document.getElementById("btn-open-stats").click()');
  await sleep(500);
  await shot('10-stats.png');

  // Следующий день
  await evaluate('document.getElementById("btn-next-day").click()');
  await sleep(1200);
  report.phase2 = await evaluate('MOKKO.G.phase');
  report.day2 = await evaluate('MOKKO.state.day');
  await shot('11-day2.png');

  // Лате-арт мастерская
  await evaluate('MOKKO.loadBean(); MOKKO.setStation("extract"); MOKKO.state.upgrades.machine=3; MOKKO.debugServe(); MOKKO.setStation("pour");');
  await sleep(300);
  await evaluate('document.querySelector("#actions .act:nth-child(2)").click()');
  await sleep(500);
  report.mixerShown = await evaluate('document.getElementById("screen-mixer").classList.contains("show")');
  await shot('12-mixer.png');
  await evaluate('document.getElementById("btn-mix-done").click()');
  await sleep(400);

  // Мобильный вид
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 860, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  await shot('13-mobile.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });

  // Скорость: пользовательское взаимодействие через реальный клик
  report.logs = logs;
  console.log(JSON.stringify(report, null, 2));
  ws.close();
}

main().catch((e) => { console.error('FAIL', e); }).finally(async () => {
  try { proc.kill(); } catch {}
  await sleep(300);
  process.exit(0);
});
