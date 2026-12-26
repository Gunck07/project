// 端到端交互测试：用本机 Edge/Chrome 的无头模式打开 index.html，真实点按钮、填表单、发对话
// 依赖：Node 22+（内置 WebSocket / fetch）+ 本机已安装 Edge 或 Chrome；零 npm 依赖
// 运行：node test-ui.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

const HTML_PATH = path.join(__dirname, 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

/* ---------- 用 vm 跑一遍纯函数引擎，拿“期望值”做对照 ---------- */
function loadEngine(){
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  const sb = { console, setTimeout, clearTimeout, Math, Date, JSON, Object, Array, String, Number, Boolean, isNaN, isFinite, parseFloat, parseInt, Promise, URLSearchParams, TextDecoder, RegExp, Error, encodeURIComponent, decodeURIComponent };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(m[1], sb, { filename: 'index.html#script' });
  return sb;
}

function findBrowser(){
  const cands = [
    process.env.BROWSER_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ].filter(Boolean);
  for(const p of cands){ try{ if(fs.existsSync(p)) return p; }catch(e){} }
  return null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
function check(cond, msg){
  if(cond){ pass++; }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg); }
}
function has(text, sub, msg){
  check(String(text).indexOf(sub) > -1, msg || ('应包含：' + sub));
}
function section(title){ console.log('\n=== ' + title + ' ==='); }

(async () => {
  const browser = findBrowser();
  if(!browser){
    console.log('没有找到 Edge/Chrome，跳过 UI 测试（可用环境变量 BROWSER_PATH 指定浏览器路径）。');
    process.exit(0);
  }
  const engine = loadEngine();
  const CY = engine.__CY;
  const port = 9300 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-ui-'));
  const url = 'file:///' + HTML_PATH.replace(/\\/g, '/');
  const proc = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--force-prefers-reduced-motion', '--hide-scrollbars', '--window-size=1440,950',
    '--user-data-dir=' + profile, '--remote-debugging-port=' + port, url
  ], { stdio: 'ignore' });

  let ws = null, procExited = false;
  proc.on('exit', () => { procExited = true; });

  async function cleanup(){
    try { if(ws) ws.close(); } catch(e){}
    try { if(!procExited) proc.kill(); } catch(e){}
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch(e){}
  }

  try {
    /* ---------- 连接 CDP ---------- */
    let target = null;
    for(let i = 0; i < 48 && !target; i++){
      await sleep(250);
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = list.find(t => t.type === 'page' && /index\.html/.test(t.url));
      } catch(e){}
    }
    if(!target) throw new Error('无法连接到无头浏览器的调试端口');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });

    let seq = 0; const pending = new Map();
    ws.addEventListener('message', ev => {
      let m; try { m = JSON.parse(ev.data); } catch(e){ return; }
      if(m.id && pending.has(m.id)){
        const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
        if(m.error) reject(new Error(m.error.message)); else resolve(m.result);
      }
    });
    function send(method, params){
      return new Promise((resolve, reject) => {
        const id = ++seq; pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params: params || {} }));
      });
    }
    async function ev(expr){
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if(r.exceptionDetails){
        const d = r.exceptionDetails;
        throw new Error('页面脚本异常：' + ((d.exception && d.exception.description) || d.text || '未知') + '\n  表达式：' + expr.slice(0, 120));
      }
      return r.result ? r.result.value : undefined;
    }
    async function waitFor(expr, label, timeout){
      const t0 = Date.now(); const limit = timeout || 5000;
      while(Date.now() - t0 < limit){
        let v = false;
        try { v = await ev(expr); } catch(e){ v = false; }
        if(v) return true;
        await sleep(60);
      }
      throw new Error('等待超时：' + (label || expr));
    }
    function setVal(id, value){
      return ev(`(()=>{const e=document.getElementById(${JSON.stringify(id)}); e.value=${JSON.stringify(String(value))}; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return e.value;})()`);
    }
    const hash = h => ev(`location.hash=${JSON.stringify(h)}`);
    const textOf = sel => ev(`(document.querySelector(${JSON.stringify(sel)})||{textContent:''}).textContent`);

    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 950, deviceScaleFactor: 1, mobile: false });
    await waitFor('document.readyState==="complete" && document.querySelectorAll("#catGrid .opt").length===8', '页面初始化');

    /* ---------- 1. 首页与 30 秒快算 ---------- */
    section('首页 · 快算');
    check(await ev('document.getElementById("view-home").classList.contains("active")'), '首屏显示首页');
    check((await ev('document.querySelectorAll("#catGrid .opt").length')) === 8, '向导里渲染了 8 个业态卡片');
    await setVal('qRent', 8000); await setVal('qLabor', 9000); await setVal('qUtility', 2500); await setVal('qMargin', 55); await setVal('qPrice', 22);
    await waitFor('document.getElementById("qOut").textContent.includes("1,182")', '快算输出保本日营业额');
    const qOut = await textOf('#qOut');
    has(qOut, '¥1,182', '快算保本日营业额 = ¥1,182');
    has(qOut, '54', '快算保本日单量 = 54 单');
    check(/54\s*单/.test(qOut), '快算把单量标成「单」');
    check((await ev('document.getElementById("homeMine").hidden === true')) === true, '新用户首页不显示空的「我的评估记录」');
    check((await ev('document.querySelectorAll(".hero-note span").length')) === 3, '首屏主按钮下有 3 条信任说明');

    /* ---------- 2. 四步向导 → 生成报告 ---------- */
    section('选址体检向导');
    await hash('#/checkup');
    await waitFor('document.getElementById("view-checkup").classList.contains("active")', '进入选址体检');
    await ev('document.querySelector("#catGrid .opt[data-cat=coffee]").click()');
    check((await ev('document.querySelector("#catGrid .opt[data-cat=coffee]").classList.contains("on")')) === true, '点击后咖啡烘焙被选中');
    check((await ev('S.category')) === 'coffee', '状态里的业态 = coffee');
    await ev('document.querySelector("#cityRow .chip[data-city=tier2]").click()');
    check((await ev('S.city')) === 'tier2', '城市等级切到二线');
    await ev('document.getElementById("btnNext").click()');
    await waitFor('document.querySelector("#wizard .step-pane[data-pane=\\"2\\"]").classList.contains("on")', '进入第 2 步');
    check((await ev('document.querySelectorAll("#wizard .fsep").length')) === 6, '向导第 2/3 步共 6 个字段分组标题');

    // 第 2 步：咖啡 + 写字楼 + 临街一层
    await ev('document.querySelector("#distGrid .opt[data-dist=office]").click()');
    check((await ev('S.district')) === 'office', '商圈切到写字楼/园区');
    await setVal('fPosition', 'street');
    const posOk = await ev('S.position==="street" || document.getElementById("fPosition").value==="street"');
    check(posOk, '铺位位置选临街一层');
    await setVal('fName', 'E2E 测试铺');
    await setVal('fArea', 22); await setVal('fWidth', 3.6); await setVal('fRent', 6800); await setVal('fProperty', 300);
    await setVal('fTransfer', 50000); await setVal('fCompetitors', 4); await setVal('fWeekday', 2600); await setVal('fWeekend', 4200);
    await ev('document.getElementById("btnNext").click()');
    await waitFor('document.querySelector("#wizard .step-pane[data-pane=\\"3\\"]").classList.contains("on")', '进入第 3 步');

    // 第 3 步：钱的账
    await setVal('fPrice', 18); await setVal('fMargin', 60); await setVal('fLabor', 6800); await setVal('fUtility', 2600);
    await setVal('fOther', 500); await setVal('fFitout', 120000); await setVal('fCushion', 60000);
    await waitFor('document.getElementById("moneyPreview").textContent.includes("17,000")', '第 3 步金额预览出现 17,000');
    const mp = await textOf('#moneyPreview');
    has(mp, '17,000', '第 3 步实时预览月固定成本 17,000');
    check((await ev('!!document.querySelector("#moneyPreview.money-bar .mp-main b")')) === true, '金额预览是「保本日营业额」主指标条');
    has(await textOf('#moneyPreview .mp-main'), '保本日营业额', '金额条主指标标注为保本日营业额');
    await ev('document.getElementById("btnNext").click()');
    await waitFor('document.querySelector("#wizard .step-pane[data-pane=\\"4\\"]").classList.contains("on")', '进入第 4 步');

    // 第 4 步：核实清单（全勾，再取消「拆迁核实」和「亲自数客流」）
    const checkedN = await ev(`(()=>{
      document.querySelectorAll('#checklist input[data-check]').forEach(cb => { if(!cb.checked) cb.click(); });
      ['demolish','flow'].forEach(id => { const cb = document.querySelector('#checklist input[data-check="'+ id +'"]'); if(cb && cb.checked) cb.click(); });
      return document.querySelectorAll('#checklist input[data-check]:checked').length;
    })()`);
    check(checkedN === 11, '第 4 步：13 项里保留 11 项已核实（实际 ' + checkedN + '）');
    check((await ev('S.checks.demolish===undefined && S.checks.flow===undefined && !!S.checks.deed')) === true, '状态与勾选同步');
    const rp = await textOf('#riskPreview');
    has(rp, '11 / 13', '风险预览显示已核实 11 / 13');
    has(rp, '1', '风险预览提示还有 1 条致命项没核实');
    check((await ev('document.getElementById("riskPreview").classList.contains("hot")')) === false, '只有 1 条致命项未核实时不标红 hot');

    // 期望值：用引擎按同一口径重算
    const checksSelected = CY.CHECKLIST.map(c => c.id).filter(id => id !== 'demolish' && id !== 'flow');
    const expected = engine.computeAssessment({
      category: 'coffee', city: 'tier2', district: 'office', position: 'street', name: 'E2E 测试铺',
      area: 22, width: 3.6, rent: 6800, property: 300, transfer: 50000, competitors: 4, weekdayFlow: 2600, weekendFlow: 4200,
      price: 18, margin: 60, labor: 6800, utility: 2600, other: 500, fitout: 120000, cushion: 60000,
      includeOwner: false, ownerSalary: 0, checks: checksSelected
    }, true);
    console.log(`  期望：${expected.scores.total} 分 · ${expected.gradeKey} · 月净利 ${Math.round(expected.estMonthProfit)} · 月固定 ${expected.monthlyFixed}`);

    await ev('document.getElementById("btnNext").click()');
    await waitFor('document.getElementById("wizard").hidden===true && document.getElementById("report").hidden===false', '生成报告');
    const ringScore = await textOf('#report .ring-center b');
    check(String(expected.scores.total) === String(ringScore).trim(), `报告分数与引擎一致（期望 ${expected.scores.total}，实际 ${String(ringScore).trim()}）`);
    const repText = await textOf('#report');
    has(repText, 'E2E 测试铺', '报告标题带铺子名');
    has(repText, CY.GRADES[expected.gradeKey].label, '报告展示等级标签 ' + CY.GRADES[expected.gradeKey].label);
    has(repText, expected.monthlyFixed.toLocaleString('en-US'), '报告算出月固定成本 ' + expected.monthlyFixed.toLocaleString('en-US'));
    has(repText, '拆迁', '未核实项「拆迁」出现在报告里');
    check((await ev('S.lastReport && S.lastReport.scores.total')) === expected.scores.total, 'S.lastReport 保存了本次评分');
    check((await ev('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true, '桌面端报告页无横向溢出');
    check((await ev('document.querySelectorAll("#report .kpis .kpi").length')) === 3, '结论区有 3 张核心指标卡');
    const kpiTxt = await textOf('#report .kpis');
    has(kpiTxt, '预估月净利', '核心指标卡含预估月净利');
    has(kpiTxt, '保本日营业额', '核心指标卡含保本日营业额');
    has(kpiTxt, '回本周期', '核心指标卡含回本周期');
    check((await ev('document.querySelectorAll("#report .rep-toc button").length')) === 8, '报告目录有 8 个跳转入口');
    check((await ev('document.querySelectorAll("#report .report-top .btn").length')) === 3, '报告顶栏只保留 3 个动作');
    const rOrder = await ev(`[...document.querySelectorAll('#report .rblock')].map(e => e.id).join(',')`);
    check(rOrder.indexOf('rp-actions') > -1 && rOrder.indexOf('rp-actions') < rOrder.indexOf('rp-dims'), '报告顺序：行动清单排在分项得分之前（' + rOrder + '）');
    await ev('document.querySelectorAll("#report .rep-toc button")[2].click()');
    await waitFor('window.scrollY > 100', '点击报告目录跳到行动清单');
    check((await ev('typeof jumpTo === "function"')) === true, '页内跳转走 jumpTo，不占用 hash 路由');
    await ev('window.scrollTo(0, 0)');

    /* ---------- 3. 保存 → 对比 ---------- */
    section('保存与铺子对比');
    await ev('document.getElementById("btnSaveReport").click()');
    await waitFor('JSON.parse(localStorage.getItem("cy_yongge_shops_v1")||"[]").length===1', '报告写入 localStorage');
    check((await ev('document.getElementById("saveReportLabel").textContent')) === '已保存 · 更新报告', '保存后按钮文案变为「已保存 · 更新报告」');
    check((await ev('document.getElementById("navBadge").textContent')) === '1', '侧栏对比角标变为 1');

    // 修改已保存报告 → 重新生成 → 按钮应提示「更新这份记录」，保存后仍是同一条记录
    await ev('[...document.querySelectorAll("#report .report-top .btn")].find(b => b.textContent.includes("返回修改数据")).click()');
    await waitFor('document.getElementById("wizard").hidden===false && document.querySelector("#wizard .step-pane[data-pane=\\"2\\"]").classList.contains("on")', '从报告返回向导修改');
    await setVal('fWidth', 4.2);
    await ev('document.getElementById("btnNext").click()');
    await waitFor('document.querySelector("#wizard .step-pane[data-pane=\\"3\\"]").classList.contains("on")', '修改后回到第 3 步');
    await ev('document.getElementById("btnNext").click()');
    await waitFor('document.querySelector("#wizard .step-pane[data-pane=\\"4\\"]").classList.contains("on")', '修改后回到第 4 步');
    await ev('document.getElementById("btnNext").click()');
    await waitFor('document.getElementById("wizard").hidden===true && document.getElementById("report").hidden===false', '修改后重新生成报告');
    has(await textOf('#report'), '门头 4.2 米', '报告已反映修改后的门头宽度 4.2 米');
    check((await ev('document.getElementById("saveReportLabel").textContent')) === '更新这份记录', '修改已保存报告后按钮提示「更新这份记录」');
    check(String(expected.scores.total) === String(await textOf('#report .ring-center b')).trim(), '修改非计分字段后分数保持不变');
    await ev('document.getElementById("btnSaveReport").click()');
    await waitFor('JSON.parse(localStorage.getItem("cy_yongge_shops_v1")||"[]").length===1 && document.getElementById("saveReportLabel").textContent==="已保存 · 更新报告"', '更新保存后仍是同一条记录');
    check((await ev('JSON.parse(localStorage.getItem("cy_yongge_shops_v1")||"[]")[0].input.width')) === 4.2, '保存的记录更新了门头宽度');

    // 复制摘要按钮：点击后给出复制结果提示
    await ev('document.getElementById("btnCopySummary").click()');
    await waitFor('document.getElementById("toast").textContent.includes("复制")', '点击复制摘要后给出提示');
    has(await ev('document.getElementById("toast").textContent'), '复制', '复制摘要提示文案');
    await hash('#/compare');
    await waitFor('document.getElementById("view-compare").classList.contains("active") && document.getElementById("compareBody").textContent.includes("E2E 测试铺")', '对比页出现刚保存的铺子');
    const cmpHtml = await textOf('#compareBody');
    has(cmpHtml, '开铺指数', '对比表含开铺指数行');
    has(cmpHtml, String(expected.scores.total), '对比表显示与报告一致的分数');
    has(cmpHtml, 'E2E 测试铺', '对比卡片列出铺子名');
    check((await ev('document.querySelectorAll("#compareBody .cmp-table thead th").length')) === 2, '单店对比表只有 1 个指标列 + 1 个铺子列（实际 ' + (await ev('document.querySelectorAll("#compareBody .cmp-table thead th").length')) + '）');
    check((await ev('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true, '桌面端对比页无横向溢出');
    await ev('document.getElementById("btnDemoShops").click()');
    await waitFor('JSON.parse(localStorage.getItem("cy_yongge_shops_v1")||"[]").length===3', '载入示例铺子');
    check((await ev('document.querySelectorAll("#compareBody .cmp-table thead th").length')) === 4, '3 家铺子时对比表有 4 列');
    check((await ev('document.getElementById("navBadge").textContent')) === '3', '角标更新为 3');
    await hash('#/home');
    await waitFor('document.getElementById("view-home").classList.contains("active")', '保存后回到首页');
    check((await ev('document.getElementById("homeMine").hidden')) === false, '有记录后首页显示「我的评估记录」');
    check((await ev('document.getElementById("statCount").textContent')) === '3', '首页记录区显示已评估 3 个铺子');

    /* ---------- 4. 问勇哥 ---------- */
    section('算账问答对话');
    await hash('#/chat');
    await waitFor('document.getElementById("view-chat").classList.contains("active")', '进入算账问答');
    await setVal('chatInput', '一天卖1500，房租8000一个月，毛利55%，人工9000，水电2000，能赚钱吗？');
    await ev('document.getElementById("chatSend").click()');
    await waitFor('document.getElementById("chatLog").textContent.includes("月固定成本")', '算账回复出现');
    const log1 = await textOf('#chatLog');
    has(log1, '月固定成本', '对话回复给出月固定成本');
    has(log1, '¥19,000', '对话回复月固定成本 ¥19,000');
    has(log1, '¥5,750', '对话回复月净利 +¥5,750');
    check((await ev('document.getElementById("chatInput").value')) === '', '发送后输入框清空');

    const before = await ev('document.querySelectorAll("#chatLog .msg").length');
    await setVal('chatInput', '<img src=x onerror="window.__xss=1"> 开奶茶店');
    await ev('document.getElementById("chatSend").click()');
    await waitFor(`document.querySelectorAll("#chatLog .msg").length >= ${before + 2} && !document.getElementById("typingBubble")`, 'XSS 用例回复完成');
    check((await ev('window.__xss === undefined')) === true, '对话不会执行用户输入的脚本');
    check((await ev('document.getElementById("chatLog").querySelector("img") === null')) === true, '对话不会插入用户输入的 <img>');
    check((await ev('document.getElementById("chatLog").textContent.includes("<img src=x")')) === true, '用户输入按纯文本回显');
    has(await textOf('#chatLog'), '奶茶饮品', '「开奶茶店」被识别并给出业态介绍');
    check((await ev('document.getElementById("btnClearChat") && document.getElementById("btnClearChat").closest(".chat-head") !== null')) === true, '「清空对话」按钮位于聊天卡片头部');
    has(await textOf('.chat-head'), '开铺参谋', '对话头部显示产品名');
    has(await textOf('#chatLog .msg .bubble'), '开铺参谋', '欢迎语使用产品名');

    // 对话内「带这组配置去体检」按钮 → 跳转体检并预填
    await setVal('chatInput', '学校门口开奶茶店怎么样？');
    await ev('document.getElementById("chatSend").click()');
    await waitFor('[...document.querySelectorAll("#chatLog .link-btn")].some(b => b.getAttribute("onclick").indexOf("school") > -1)', '矩阵回复带出体检入口按钮');
    await ev('[...document.querySelectorAll("#chatLog .link-btn")].pop().click()');
    await waitFor('document.getElementById("view-checkup").classList.contains("active") && document.getElementById("wizard").hidden===false', '从对话跳到体检');
    check((await ev('S.category==="milktea" && S.district==="school"')) === true, '对话里的入口预填了 奶茶 + 学校周边');
    check((await ev('document.querySelector("#wizard .step-pane[data-pane=\\"2\\"]").classList.contains("on")')) === true, '从对话跳到体检后落在第 2 步');
    await hash('#/chat');
    await waitFor('document.getElementById("view-chat").classList.contains("active")', '回到算账问答');
    await ev('document.getElementById("btnClearChat").click()');
    await waitFor('document.querySelectorAll("#chatLog .msg").length <= 2', '清空对话后只剩欢迎语');

    /* ---------- 5. 开店指南 ---------- */
    section('开店指南');
    await hash('#/guide');
    await waitFor('document.getElementById("view-guide").classList.contains("active")', '进入开店指南');
    check((await ev('document.querySelectorAll("#matrixTable tr").length')) >= 9, '适配表渲染 8 业态 × 7 商圈');
    check((await ev('document.querySelectorAll("#matrixTable tbody tr").length')) === 8, '适配表 8 行业态');
    check((await ev('document.querySelectorAll("#matrixTable tbody tr:first-child > *").length')) >= 8, '适配表每行 1 个业态名 + 7 个商圈格');
    check((await ev('document.querySelectorAll("#guideRules .rule").length')) === 10, '10 条选址铁律');
    check((await ev('document.querySelectorAll("#guideDict details").length')) === 14, '14 个避坑词典词条');
    check((await ev('document.querySelectorAll("#guideQuotes .quote").length')) === 8, '语录区 8 条');
    check((await ev('document.querySelectorAll(".guide-nav button").length')) === 5, '指南页有 5 个分区入口');
    check((await ev('document.querySelectorAll("#view-guide .gcard").length')) === 5, '指南 5 个分区卡片都带锚点');
    await ev('document.querySelectorAll(".guide-nav button")[3].click()');
    await waitFor('window.scrollY > 200', '点击指南分区入口滚动到避坑词典');
    await ev('window.scrollTo(0, 0)');
    check((await ev('document.querySelectorAll("#captureTable tbody tr").length')) === 7, '客流参考表 7 类商圈');
    // 点矩阵格子 → 带配置去体检
    await ev('document.querySelector("#matrixTable .cell[data-cat=hotpot][data-dist=mall]").click()');
    await waitFor('document.getElementById("view-checkup").classList.contains("active") && document.getElementById("wizard").hidden===false', '矩阵格子跳转到体检');
    check((await ev('S.category==="hotpot" && S.district==="mall"')) === true, '矩阵点击后预填 火锅 + 购物中心');
    check((await ev('document.querySelector("#wizard .step-pane[data-pane=\\"2\\"]").classList.contains("on")')) === true, '带配置直接落到第 2 步');

    /* ---------- 6. 移动端 390px 布局 ---------- */
    section('移动端 390px 布局');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(200);
    check((await ev('window.innerWidth')) === 390, '视口宽度为 390');
    await hash('#/home');
    await waitFor('document.getElementById("view-home").classList.contains("active")', '移动端回到首页');
    const mob = await ev(`(()=>{
      const cs = s => getComputedStyle(document.querySelector(s));
      const r = s => { const b = document.querySelector(s).getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
      return { side: cs('.sidebar').display, top: cs('.topbar').display, tab: cs('.tabbar').display,
        topR: r('.topbar'), mainR: r('main'), sideR: r('.sidebar'),
        sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth };
    })()`);
    check(mob.side === 'none', '移动端隐藏侧栏');
    check(mob.top === 'flex', '移动端显示顶栏');
    check(mob.tab === 'grid', '移动端显示底部导航');
    check(mob.topR.left === 0 && mob.topR.w === 390, `顶栏占满 390 宽（实际 left ${mob.topR.left} / 宽 ${mob.topR.w}）`);
    check(mob.mainR.left === 0 && mob.mainR.w === 390, `主内容从 x=0 开始且不挤压（实际 left ${mob.mainR.left} / 宽 ${mob.mainR.w}）`);
    check(mob.sw <= 391, `移动端首页无横向溢出（scrollWidth ${mob.sw}）`);

    const views = [['#/checkup', 'view-checkup'], ['#/compare', 'view-compare'], ['#/chat', 'view-chat'], ['#/guide', 'view-guide']];
    for(const [h, id] of views){
      await hash(h);
      await waitFor(`document.getElementById("${id}").classList.contains("active")`, '移动端进入 ' + id);
      await sleep(80);
      const ov = await ev('Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)');
      check(ov <= 391, `移动端 ${id} 无横向溢出（scrollWidth ${ov}）`);
    }
    // 聊天输入区必须落在首屏、不被底部导航挡住
    await hash('#/chat');
    await sleep(120);
    const chatBox = await ev(`(()=>{
      const sh = document.querySelector('.chat-shell').getBoundingClientRect();
      const inp = document.querySelector('.chat-input').getBoundingClientRect();
      const tb = document.querySelector('.tabbar').getBoundingClientRect();
      return { shellBottom: Math.round(sh.bottom), inputBottom: Math.round(inp.bottom), inputTop: Math.round(inp.top), tabTop: Math.round(tb.top), vh: window.innerHeight };
    })()`);
    check(chatBox.inputBottom <= chatBox.tabTop + 1, `移动端聊天输入框不被底部导航遮挡（输入框底 ${chatBox.inputBottom}，导航顶 ${chatBox.tabTop}）`);
    check(chatBox.shellBottom <= chatBox.tabTop + 1, `移动端聊天卡片默认整块可见（卡片底 ${chatBox.shellBottom}，导航顶 ${chatBox.tabTop}）`);
    check(chatBox.inputTop > 200, '移动端聊天记录区仍有足够高度（输入框顶 ' + chatBox.inputTop + '）');

    // 移动端向导底栏：上一步/下一步同一行，主按钮更宽
    await hash('#/checkup');
    await sleep(150);
    const wf = await ev(`(()=>{const p=document.getElementById('btnPrev').getBoundingClientRect(), n=document.getElementById('btnNext').getBoundingClientRect(); return {pw:Math.round(p.width), nw:Math.round(n.width), dy:Math.abs(Math.round(p.top-n.top)), vis:n.width>0 && n.height>0};})()`);
    check(wf.vis && wf.dy <= 2 && wf.nw > wf.pw * 1.8, `移动端向导底栏：同一行且主按钮明显更宽（${wf.nw} vs ${wf.pw}）`);

    // 移动端报告（打开示例报告）
    await ev('openShopReport("demo-1")');
    await waitFor('document.getElementById("report") && !document.getElementById("report").hidden', '移动端打开示例报告');
    const repMob = await ev('Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)');
    check(repMob <= 391, `移动端报告页无横向溢出（scrollWidth ${repMob}）`);
    const mobRep = await ev(`(()=>{const k=[...document.querySelectorAll('#report .kpis .kpi')]; const w=k.map(e=>Math.round(e.getBoundingClientRect().width)); const toc=document.getElementById('report').querySelector('.rep-toc'); return {n:k.length, minW:Math.min.apply(null,w), overflow:getComputedStyle(toc).overflowX, sw:Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)};})()`);
    check(mobRep.n === 3 && mobRep.minW >= 70, `移动端三张核心指标卡并排可读（最窄 ${mobRep.minW}px）`);
    check(mobRep.overflow === 'auto', '移动端报告目录横向可滑');
    check(mobRep.sw <= 391, `移动端报告（含 KPI 与目录）无横向溢出（scrollWidth ${mobRep.sw}）`);

    await send('Emulation.clearDeviceMetricsOverride');

    /* ---------- 汇总 ---------- */
    console.log('\n========================================');
    console.log(`UI 断言通过 ${pass} 项，失败 ${fail} 项`);
    if(fail){
      console.log('失败列表：');
      failures.forEach(f => console.log('  - ' + f));
    } else {
      console.log('全部通过 ✓');
    }
    await cleanup();
    process.exit(fail ? 1 : 0);
  } catch(err){
    console.log('\n[UI 测试中断] ' + (err && err.message ? err.message : err));
    if(err && err.stack) console.log(err.stack.split('\n').slice(0, 6).join('\n'));
    await cleanup();
    process.exit(1);
  }
})();
