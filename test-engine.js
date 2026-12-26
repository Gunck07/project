// 回归测试：把 index.html 的内联脚本放进 Node 的 vm 里跑纯函数断言（不依赖浏览器）
// 运行：node test-engine.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const m = html.match(/<script>([\s\S]*)<\/script>/);
if(!m) throw new Error('没有找到 <script> 内联脚本');

const sandbox = {
  console, setTimeout, clearTimeout, Math, Date, JSON, Object, Array, String, Number, Boolean,
  isNaN, isFinite, parseFloat, parseInt, Promise, URLSearchParams, TextDecoder, RegExp, Error
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(m[1], sandbox, { filename:'index.html#script' });

let pass = 0, fail = 0;
const failures = [];
function check(cond, msg){
  if(cond){ pass++; }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg); }
}
function eq(actual, expected, msg){
  check(Math.abs(actual - expected) < 0.011, msg + `（期望 ${expected}，实际 ${actual}）`);
}
function has(text, sub, msg){
  check(String(text).indexOf(sub) > -1, msg || ('应包含：' + sub));
}
function section(title){ console.log('\n=== ' + title + ' ==='); }

const CY = sandbox.__CY;
const computeAssessment = sandbox.computeAssessment;
const parseChat = sandbox.parseChat;
const answerChat = sandbox.answerChat;
const quickBreakeven = sandbox.quickBreakeven;
const cn2num = sandbox.cn2num;
const escapeHtml = sandbox.escapeHtml;
const buildAdvice = sandbox.buildAdvice;
const buildRoast = sandbox.buildRoast;

check(!!CY, '数据快照 __CY 可读取');
check(typeof computeAssessment === 'function', 'computeAssessment 已暴露到上下文');
check(typeof answerChat === 'function', 'answerChat 已暴露到上下文');

const ALL_CHECKS = CY.CHECKLIST.map(c => c.id);
function baseHealthy(over){
  return Object.assign({
    category:'milktea', city:'tier2', district:'school', position:'street', name:'测试铺',
    area:22, width:3.6, rent:6800, property:300, transfer:50000, competitors:4, weekdayFlow:2600, weekendFlow:4200,
    price:18, margin:60, labor:6800, utility:2600, other:500, fitout:120000, cushion:60000, ownerSalary:6000, includeOwner:false,
    checks: ALL_CHECKS.slice()
  }, over || {});
}

/* ---------- 1. 结构完整性 ---------- */
section('数据完整性');
check(Object.keys(CY.CATEGORIES).length === 8, '8 大业态');
check(Object.keys(CY.DISTRICTS).length === 7, '7 类商圈');
check(Object.keys(CY.POSITIONS).length === 5, '5 种铺位位置');
check(CY.CHECKLIST.length === 13, '13 项避坑核实');
check(CY.CHECKLIST.filter(c => c.level === 'fatal').length === 6, '致命项 6 条');
check(CY.CHECKLIST.filter(c => c.level === 'important').length === 4, '重要项 4 条');
check(CY.CHECKLIST.filter(c => c.level === 'minor').length === 3, '提醒项 3 条');
check(Object.keys(CY.CATEGORIES).every(k => Object.keys(CY.DISTRICTS).every(d => {
  const v = CY.CATEGORIES[k].fit[d];
  return typeof v === 'number' && v >= 0 && v <= 100;
})), '适配矩阵 8×7 全部有 0–100 的有效分数');
check(CY.CATEGORIES.milktea.fit.school >= 90, '奶茶 × 学校 高适配（≥90）');
check(CY.CATEGORIES.hotpot.fit.night >= 90, '火锅 × 夜市 高适配（≥90）');
check(CY.CATEGORIES.breakfast.fit.mall <= 40, '早餐 × 商场 低适配（≤40）');
check(CY.CATEGORIES.coffee.fit.office >= 90, '咖啡 × 写字楼 高适配（≥90）');
check(CY.RULES.length === 10, '10 条选址铁律');
check(CY.GLOSSARY.length === 14, '14 个避坑词典词条');
check(CY.DEMO_SHOPS.length === 2, '2 组示例铺子');

/* ---------- 2. 算账内核 ---------- */
section('算账内核（可手算复核）');
const lossInput = {
  category:'milktea', city:'tier2', district:'school', position:'street',
  rent:6000, property:0, labor:6000, utility:2000, other:0, ownerSalary:0, includeOwner:false,
  price:20, margin:50, transfer:0, fitout:0, cushion:0, weekdayFlow:1000, weekendFlow:2000, competitors:2,
  area:20, checks: ALL_CHECKS.slice()
};
const rl = computeAssessment(lossInput, true);
eq(rl.monthlyFixed, 14000, '月固定成本 = 房租+人工+水电 = 14000');
eq(rl.dailyFixed, 14000 / 30, '日固定成本 = 466.67');
eq(rl.breakevenDay, 14000 / 0.5 / 30, '保本日营业额 = 933.33');
eq(rl.breakevenOrders, 47, '保本日单量（客单 20）= 47 单，向上取整');
eq(rl.weightedFlow, (1000 * 5 + 2000 * 2) / 7, '工作日/周末加权客流');
eq(rl.estDailyOrders, ((1000 * 5 + 2000 * 2) / 7) * 0.03, '预估日进店单量 = 加权客流 × 3%（学校）');
eq(rl.estDailyRev, ((1000 * 5 + 2000 * 2) / 7) * 0.03 * 20, '预估日营业额 = 客流 × 进店率 × 客单价 ≈ 771.43');
eq(rl.estMonthProfit, (((1000 * 5 + 2000 * 2) / 7) * 0.03 * 20 * 30 * 0.5) - 14000, '预估月净利 ≈ -2428.57');
check(rl.estMonthProfit < 0, '亏损案例月净利为负');
check(rl.gradeKey === 'red', '亏损案例直接红灯');
check(rl.scores.total <= 45, '亏损案例总分被封顶在 45 以内（实际 ' + rl.scores.total + '）');
const rlLossAdvice = buildAdvice(rl);
check(rlLossAdvice.some(a => a.tag === '止损'), '亏损案例给出「止损」建议');

// 含老板工资口径
const rl2 = computeAssessment(Object.assign({}, lossInput, { includeOwner:true, ownerSalary:6000 }), true);
eq(rl2.monthlyFixed, 20000, '勾选老板工资后月固定成本 = 20000');
eq(rl2.breakevenDay, 20000 / 0.5 / 30, '含老板工资的保本日营业额 = 1333.33');

/* ---------- 3. 健康案例 + 等级/封顶规则 ---------- */
section('评分与封顶规则');
const h = computeAssessment(baseHealthy(), false);
console.log(`  健康案例：总分 ${h.scores.total} · ${h.gradeKey} · 客流${h.scores.flow}/租金${h.scores.rent}/竞争${h.scores.comp}/适配${h.scores.fit}/成本${h.scores.cost}`);
eq(h.weightedFlow, (2600 * 5 + 4200 * 2) / 7, '健康案例加权客流 = 3057.14');
eq(h.estDailyRev, ((2600 * 5 + 4200 * 2) / 7) * 0.03 * 18, '健康案例预估日营业额 ≈ 1650.86');
eq(h.monthlyFixed, 17000, '健康案例月固定成本 = 17000');
eq(h.estMonthProfit, ((2600 * 5 + 4200 * 2) / 7) * 0.03 * 18 * 30 * 0.6 - 17000, '健康案例预估月净利 ≈ 12715.43');
eq(h.paybackMonths, 170000 / h.estMonthProfit, '回本月数 = (转让费5万+装修12万) ÷ 月净利 ≈ 13.37');
eq(h.rentRatio * 100, 6800 / h.estMonthRev * 100, '租金占比 ≈ 13.73%');
eq(h.penalty.points, 0, '全部核实 → 风险扣分 0');
check(h.gradeKey === 'green', '健康案例为绿灯（实际 ' + h.gradeKey + '，' + h.scores.total + ' 分）');
check(h.scores.total >= 80, '健康案例总分 ≥ 80（实际 ' + h.scores.total + '）');
check(h.scores.flow >= 85 && h.scores.fit === 95, '健康案例客流分 ≥85 且适配分 = 95');
check(h.whatIf && !h.whatIf.rent, '租金 6800 已低于健康线目标，不给出降租 what-if');
check(h.whatIf && h.whatIf.flow && h.whatIf.flow.score >= h.scores.total, '给出「进店率 +30%」的翻盘点且分数不降');

// 只漏 1 条致命 + 2 条重要 → 88 - 5 - 6 = 77 → 黄灯
const hYellow = computeAssessment(baseHealthy({ checks: ALL_CHECKS.filter(id => ['demolish', 'flow', 'stakeout'].indexOf(id) < 0) }), true);
eq(hYellow.penalty.points, 11, '漏 1 致命 + 2 重要 → 风险扣分 11');
check(hYellow.gradeKey === 'yellow' && hYellow.scores.total >= 65 && hYellow.scores.total <= 79, '77 分档位为黄灯（实际 ' + hYellow.scores.total + ' / ' + hYellow.gradeKey + '）');
check(buildAdvice(hYellow).some(a => a.tag === '红线'), '漏致命项时给出「红线」建议');
check(buildAdvice(hYellow).some(a => a.tag === '红线' && /核实/.test(a.text)), '「红线」建议内容点明先核实');

// 漏 2 条致命 → 总分封顶 64 → 橙灯
const twoFatal = CY.CHECKLIST.filter(c => c.level === 'fatal').slice(0, 2).map(c => c.id);
const hCap64 = computeAssessment(baseHealthy({ checks: ALL_CHECKS.filter(id => twoFatal.indexOf(id) < 0) }), true);
eq(hCap64.penalty.points, 10, '漏 2 条致命 → 扣 10');
check(hCap64.scores.total === 64, '漏 2 条致命 → 总分封顶 64（实际 ' + hCap64.scores.total + '）');
check(hCap64.gradeKey === 'orange', '64 分档位为橙灯（实际 ' + hCap64.gradeKey + '）');

// 全部未核实 → 扣分封顶 30；致命 6 条 → 总分封顶 45 → 红灯
const noneChecked = computeAssessment(baseHealthy({ checks: [] }), true);
eq(noneChecked.penalty.points, 30, '全部未核实 → 风险扣分封顶 30（原始 45）');
eq(noneChecked.penalty.fatalMiss, 6, '记录 6 条致命项未核实');
check(noneChecked.scores.total <= 45, '致命项 ≥4 条 → 总分封顶 45（实际 ' + noneChecked.scores.total + '）');
check(noneChecked.gradeKey === 'red', '致命项 ≥4 条 → 红灯（实际 ' + noneChecked.gradeKey + '）');

// 声明：所有维度分与总分都在 0–100 且有限
[h, hYellow, hCap64, noneChecked, rl].forEach((r, i) => {
  ['flow', 'rent', 'comp', 'fit', 'cost', 'total'].forEach(k => {
    check(typeof r.scores[k] === 'number' && isFinite(r.scores[k]) && r.scores[k] >= 0 && r.scores[k] <= 100, `第 ${i} 组 ${k} 分在 0–100 且有限`);
  });
});

// 剽悍输入也不崩
const junk = computeAssessment({ category:'not_exist', district:'?', position:'?', city:'?', rent:'abc', margin:-5, price:0, weekdayFlow:NaN, checks:['dept'] }, false);
check(isFinite(junk.scores.total) && junk.scores.total >= 0 && junk.scores.total <= 100, '非法/缺失输入也能给出有限的 0–100 分');
check(junk.gradeKey === 'red', '非法输入不会误判为绿灯');

/* ---------- 4. 示例铺子 ---------- */
section('示例铺子（演示对比）');
const demoInputs = CY.DEMO_SHOPS.map(d => computeAssessment(d.input, false));
const demoA = demoInputs[0], demoB = demoInputs[1];
console.log(`  示例 A：${demoA.scores.total} 分 · ${demoA.gradeKey} · 月净利 ${Math.round(demoA.estMonthProfit)} · 回本 ${demoA.paybackMonths.toFixed(1)} 月`);
console.log(`  示例 B：${demoB.scores.total} 分 · ${demoB.gradeKey} · 月净利 ${Math.round(demoB.estMonthProfit)} · 月固定 ${demoB.monthlyFixed}`);
check(demoA.gradeKey === 'green' && demoA.scores.total >= 80, '示例 A 为绿灯（实际 ' + demoA.gradeKey + ' / ' + demoA.scores.total + '）');
check(demoB.gradeKey === 'red' && demoB.scores.total <= 45, '示例 B 为红灯（实际 ' + demoB.gradeKey + ' / ' + demoB.scores.total + '）');
check(demoA.scores.total - demoB.scores.total >= 30, '示例 A 与 B 分差明显（≥30 分）');
check(demoA.estMonthProfit > 0 && demoB.estMonthProfit < 0, '示例 A 盈利、示例 B 亏损');
check(demoB.rentRatio > 0.15, '示例 B 租金占比超过健康线');
check(demoB.penalty.fatalMiss >= 4, '示例 B 有 ≥4 条致命项未核实');
check(demoB.whatIf && demoB.whatIf.rent && demoB.whatIf.rent.target === 19600, '示例 B 的降租目标 = 预估月营业额 15% = 19600');
check(demoA.whatIf && demoA.whatIf.flow && demoA.whatIf.flow.delta > 0, '示例 A 有正的进店率翻盘点 delta');
check(demoA.whatIf.flow.score > demoA.scores.total, '示例 A 进店率 +30% 后指数上升');
const roastA = buildRoast(demoA).join('');
has(roastA, '开铺指数', '点评包含开铺指数');
has(roastA, '保本线', '点评包含保本线');
has(roastA, '回本约 <b>13.', '点评包含回本月数（约 13.x 个月）');
has(roastA, ' 个月</b>', '点评回本月数带「个月」单位');
check(buildRoast(demoB).join('').indexOf('回不了本') > -1 || buildRoast(demoB).join('').indexOf('倒贴') > -1, '示例 B 的点评点出「回不了本 / 倒贴」');

/* ---------- 5. 30 秒快算 ---------- */
section('30 秒快算');
const q = quickBreakeven({ rent:8000, labor:9000, utility:2500, margin:55, price:22 });
eq(q.fixed, 19500, '快算固定成本 19500');
eq(q.dayBE, 19500 / 0.55 / 30, '快算保本日营业额 ≈ 1181.82');
eq(q.orders, Math.ceil((19500 / 0.55 / 30) / 22), '快算保本日单量 = 54');
check(quickBreakeven({ rent:8000, labor:0, utility:0, margin:0, price:22 }) === null, '毛利率为 0 时快算返回 null');
check(quickBreakeven({ rent:8000, labor:0, utility:0, margin:50, price:0 }) === null, '客单价为 0 时快算返回 null');

/* ---------- 6. 中文数字与口语解析 ---------- */
section('中文数字');
eq(cn2num('一万二'), 12000, '一万二 = 12000');
eq(cn2num('两千五'), 2500, '两千五 = 2500');
eq(cn2num('一百五'), 150, '一百五 = 150');
eq(cn2num('一百零五'), 105, '一百零五 = 105');
eq(cn2num('三十五'), 35, '三十五 = 35');
eq(cn2num('十二'), 12, '十二 = 12');
eq(cn2num('两万'), 20000, '两万 = 20000');

section('算账问答口语解析 parseChat');
const parseCases = [
  ['一天卖1500，房租8000一个月，毛利55%，人工9000，水电2000，能赚钱吗？', { revenue:1500, rent:8000, margin:55, labor:9000, utility:2000 }],
  ['月租一万二，毛利率六成，客单价18', { rent:12000, margin:60, price:18 }],
  ['转让费8万，面积40平，预算15万', { transfer:80000, area:40, budget:150000 }],
  ['我一天流水1500，毛利四成，房租一个月4500，两个店员一天一共400，水电物业150', { revenue:1500, margin:40, rent:4500, labor:12000, utility:150 }],
  ['营业额三千，房租两千，毛利率一半', { revenue:3000, rent:2000, margin:50 }],
  ['一天流水800，房租一个月3000，人工一天200，水电80，毛利率六成五', { revenue:800, rent:3000, labor:6000, utility:80, margin:65 }],
  ['月流水45000，房租1.2万，毛利五成五，人工15000，水电3000', { revenue:1500, rent:12000, margin:55, labor:15000, utility:3000 }],
  ['面积40平米的店，房租8000，毛利0.55', { area:40, rent:8000, margin:55 }],
  ['房租一个月3000，人工一天200', { rent:3000, labor:6000 }],
  ['人工一天200，房租3000', { rent:3000, labor:6000 }],
  ['一天卖1500房租8000人工一天200水电50', { revenue:1500, rent:8000, labor:6000, utility:50 }],
  ['月流水45000，房租8000，毛利五成，人工12000，水电3000', { revenue:1500, rent:8000, margin:50, labor:12000, utility:3000 }]
];
parseCases.forEach(([text, expect], i) => {
  const r = parseChat(text);
  const keys = Object.keys(expect);
  const bad = keys.filter(k => Math.abs((r.fields[k] === undefined ? -999 : r.fields[k]) - expect[k]) > 0.01);
  check(bad.length === 0, `用例 ${i + 1} 字段抽取（${bad.join(',') || 'ok'}）：${text} → ${JSON.stringify(r.fields)}`);
});

/* ---------- 7. 算账问答本地回答 ---------- */
section('算账问答回答（answerChat）');
const aCalc = answerChat('一天卖1500，房租8000一个月，毛利55%，人工9000，水电2000，能赚钱吗？');
console.log('  [算账-盈利] kind=' + aCalc.kind);
check(aCalc.kind === 'calc', '盈利算账 kind=calc（实际 ' + aCalc.kind + '）');
has(aCalc.html, '月固定成本', '算账回复包含月固定成本');
has(aCalc.html, '¥19,000', '算账回复给出月固定成本 ¥19,000');
has(aCalc.html, '¥1,152', '算账回复给出保本日营业额 ¥1,152');
has(aCalc.html, '¥5,750', '算账回复给出月净利 +¥5,750');
has(aCalc.html, '一天净赚', '盈利案例给出「一天净赚」结论');

const aLoss = answerChat('房租8000，毛利50%，一天卖1000，人工6000，水电2000');
console.log('  [算账-亏损] kind=' + aLoss.kind);
has(aLoss.html, '一天亏', '亏损案例给出「一天亏」');
has(aLoss.html, '-¥1,000', '亏损案例给出月亏 -¥1,000');
has(aLoss.html, '付费上班', '亏损案例带勇哥吐槽');

const aBE = answerChat('月租8000，毛利率55%，客单价20');
console.log('  [保本反算] kind=' + aBE.kind);
has(aBE.html, '保本日营业额', '只报租金+毛利反算保本日营业额');
has(aBE.html, '¥485', '保本日营业额 = 8000/0.55/30 = ¥485');
has(aBE.html, '保本日单量', '给了客单价时输出保本日单量');
has(aBE.html, '25 单', '保本日单量 = ceil(484.85/20) = 25 单');

const aMatrix = answerChat('学校门口开奶茶店怎么样？');
console.log('  [业态×商圈] kind=' + aMatrix.kind);
check(aMatrix.kind === 'matrix', '奶茶+学校 → kind=matrix（实际 ' + aMatrix.kind + '）');
has(aMatrix.html, '奶茶饮品', '矩阵回复包含业态名');
has(aMatrix.html, '学校周边', '矩阵回复包含商圈名');
has(aMatrix.html, '95', '矩阵回复包含适配分 95');
has(aMatrix.html, 'prefillCheckup(\'milktea\',\'school\')', '矩阵回复带「带配置去体检」入口');

const aMatrix2 = answerChat('小区底商开面馆行不行');
has(aMatrix2.html, '社区底商', '小区→社区底商');
has(aMatrix2.html, '面馆粉面', '面馆→面馆粉面');
has(aMatrix2.html, '90', '社区底商×面馆适配 90');

const aTransfer = answerChat('转让费8万的旺铺能接吗？');
console.log('  [转让费] kind=' + aTransfer.kind);
check(aTransfer.kind === 'calc', '转让费问题 kind=calc（实际 ' + aTransfer.kind + '）');
has(aTransfer.html, '8 万', '回复引用转让费金额 8 万');
has(aTransfer.html, '原始合同还剩几年', '回复给出转让费三问');

const aBudget = answerChat('预算15万，能开什么店？');
console.log('  [预算] kind=' + aBudget.kind);
check(aBudget.kind === 'calc', '预算问题 kind=calc（实际 ' + aBudget.kind + '）');
has(aBudget.html, '15 万', '回复引用预算 15 万');
has(aBudget.html, '面馆粉面', '15 万可碰面馆粉面');
has(aBudget.html, '卤味熟食', '15 万可碰卤味熟食');
has(aBudget.html, '别碰', '回复区分「别碰」的业态');

const aTopicRent = answerChat('房租占营业额多少才合理？');
console.log('  [话题-租售比] kind=' + aTopicRent.kind);
check(aTopicRent.kind === 'topic', '租售比话题 kind=topic（实际 ' + aTopicRent.kind + '）');
has(aTopicRent.html, '15%', '话题回复提到 15% 健康线');
has(aTopicRent.html, '20%', '话题回复提到 20% 红线');

const aTopicContract = answerChat('第一次开店，合同要注意什么？');
check(aTopicContract.kind === 'topic', '合同话题 kind=topic（实际 ' + aTopicContract.kind + '）');
has(aTopicContract.html, '2 年', '合同话题提到至少签 2 年');
has(aTopicContract.html, '优先续租权', '合同话题提到优先续租权');

const aTopicSublet = answerChat('遇到二房东怎么办');
check(aTopicSublet.kind === 'topic', '二房东话题 kind=topic');
has(aTopicSublet.html, '书面同意转租', '二房东话题提到书面同意转租');

const aCat = answerChat('想开个咖啡店');
console.log('  [只问业态] kind=' + aCat.kind);
check(aCat.kind === 'category', '只问业态 kind=category（实际 ' + aCat.kind + '）');
has(aCat.html, '咖啡烘焙', '业态回复包含咖啡烘焙');
has(aCat.html, '最搭的商圈', '业态回复给出最搭商圈');

const aDist = answerChat('地铁口开店怎么样');
check(aDist.kind === 'district', '只问商圈 kind=district（实际 ' + aDist.kind + '）');
has(aDist.html, '交通枢纽', '地铁→交通枢纽');
has(aDist.html, '2%', '交通枢纽进店率 2%');

const aMix = answerChat('想在学校旁边开奶茶店，一天卖1500，房租8000，毛利55%，人工9000，水电2000');
check(aMix.kind === 'mixed', '业态+算账组合 kind=mixed（实际 ' + aMix.kind + '）');
has(aMix.html, '学校周边', '组合回复先答适配');
has(aMix.html, '月固定成本', '组合回复同时给出算账');

const aFallback = answerChat('今天天气怎么样');
console.log('  [兜底] kind=' + aFallback.kind);
check(aFallback.kind === 'fallback' && aFallback.needsLlm === true, '无关问题走兜底并标记可交给大模型');
has(aFallback.html, '本地词库', '兜底回复说明能力范围');

const aXss = answerChat('<img src=x onerror=alert(1)> 开奶茶店');
check(aXss.html.indexOf('<img') === -1 && aXss.html.indexOf('onerror=') === -1, '对话回复不回显危险 HTML');
check(escapeHtml('<script>alert("x")</script>&\'') === '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;', 'escapeHtml 转义 & < > " \'');
check(escapeHtml('a&b<c>d"e\'f') === 'a&amp;b&lt;c&gt;d&quot;e&#39;f', 'escapeHtml 逐字符转义');
check(escapeHtml(null) === '' && escapeHtml(undefined) === '', 'escapeHtml 对 null/undefined 返回空串');

/* ---------- 7.5 报告摘要（复制给微信/合伙人） ---------- */
section('报告摘要 reportSummary');
const sumA = sandbox.reportSummary(demoA);
has(sumA, '【开铺参谋】选址诊断', '摘要带产品名');
has(sumA, '示例 · 学府路 12 号（奶茶）', '摘要带铺子名');
has(sumA, '开铺指数 85 分', '摘要带开铺指数');
has(sumA, '绿灯', '摘要带等级');
has(sumA, '保本日营业额 ¥944', '摘要带保本日营业额');
has(sumA, '+¥12,715', '摘要带预估月净利');
has(sumA, '13.4 个月', '摘要带回本月数');
has(sumA, '先做这几件事', '摘要带行动清单');
check(sumA.indexOf('<') === -1 && sumA.indexOf('>') === -1, '摘要为纯文本，不含 HTML 标签');
check(sumA.split('\n').length >= 6, '摘要为多行文本');
const sumB = sandbox.reportSummary(demoB);
has(sumB, '红灯', '亏损示例摘要标红灯');
has(sumB, '回不了本', '亏损示例摘要写回不了本');
has(sumB, '-¥6,560', '亏损示例摘要带月亏金额');
check(sandbox.stripTags('<b>甲</b> &amp; <i>乙</i>') === '甲 &amp; 乙', 'stripTags 去掉标签并压空白');
check(CY.GRADES.green.label.indexOf('绿灯') === 0 && CY.GRADES.red.label.indexOf('红灯') === 0, '等级标签用词为红灯/绿灯');

/* ---------- 8. 存储与离线降级 ---------- */
section('本地存储降级');
check(Array.isArray(sandbox.readShops()) && sandbox.readShops().length === 0, '无 localStorage 时 readShops 安全返回空数组');
check(sandbox.writeShops([]) === false, '无 localStorage 时 writeShops 返回 false 而不抛错');

/* ---------- 汇总 ---------- */
console.log('\n========================================');
console.log(`断言通过 ${pass} 项，失败 ${fail} 项`);
if(fail){
  console.log('失败列表：');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log('全部通过 ✓');
