// 畫面與互動。資料來自 data/，規則來自 js/rules.js。
(function () {
  const SEED = window.SEED, TYPES = window.RECEIPT_TYPES, SAMPLES = window.RECEIPTS, R = window.RULES;
  const T = SEED.today, H = SEED.holidays, A = SEED.approvers, RU = SEED.rules;
  const STEPS = ['送出', '主管核', '副總核', '財務審', '已撥款'];
  const ROLES = [
    { k: 'emp', n: '員工', who: `${SEED.me.name}（${SEED.me.title}・${SEED.me.store}）` },
    { k: 'store', n: '部門主管', who: `${SEED.me.store} ${SEED.approvers[SEED.me.store].name}` },
    { k: 'dir', n: '副總', who: SEED.approvers.director.name },
    { k: 'fin', n: '財務', who: `財務部 ${SEED.approvers.finance.name}` }
  ];
  const ME = { emp: SEED.me.name, store: SEED.approvers[SEED.me.store].name, dir: SEED.approvers.director.name, fin: SEED.approvers.finance.name };
  const CENTERS = Object.keys(SEED.budgets);
  const ORIG_PROJECTS = JSON.parse(JSON.stringify(SEED.projects));
  const KEY = 'reimburse-demo-v7';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const nt = R.nt, md = R.md;
  const fmtNum = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  let S;

  // ---------- 篩選器 ----------
  const fget = key => { S.filters = S.filters || {}; return S.filters[key] || (S.filters[key] = {}); };
  const projName = c => (c.project ? (SEED.projects.find(p => p.id === c.project) || {}).name || '' : '');
  const matchQ = (c, q) => {
    const k = q.replace(/[,\s]/g, '').toLowerCase();
    return [c.who, c.cat, c.center, c.store, projName(c), c.receipt && c.receipt.no, c.amt].join(' ').replace(/,/g, '').toLowerCase().includes(k);
  };
  const DEF = {
    status: { label: '狀態', opts: [['going', '簽核中'], ['back', '被退回'], ['ready', '待撥款'], ['paid', '已撥款']],
      test: (c, v) => v === 'going' ? c.step < 4 && !c.back : v === 'back' ? !!c.back : v === 'ready' ? c.step === 4 && !c.paid : !!c.paid },
    cat: { label: '類別', opts: () => SEED.categories.map(c => [c, c]), test: (c, v) => c.cat === v },
    wait: { label: '等待', opts: [['1', '等待 1 天以上'], ['3', '等待 3 天以上'], ['5', '等待 5 天以上']], test: (c, v) => c.step < 4 && !c.back && wait(c) >= +v },
    store: { label: '部門', opts: () => Object.keys(A).filter(k => SEED.budgets[k]).map(s => [s, s]), test: (c, v) => c.store === v },
    stage: { label: '卡在', opts: [['1', '主管核'], ['2', '副總核'], ['3', '財務審']], test: (c, v) => c.step === +v },
    center: { label: '成本中心', opts: () => CENTERS.map(c => [c, c]), test: (c, v) => c.center === v }
  };
  function applyF(key, list, defs) {
    const f = fget(key);
    const out = list.filter(c => (!f.q || matchQ(c, f.q)) && defs.every(d => !f[d] || DEF[d].test(c, f[d])));
    const by = f.sort || 'new';
    return out.sort(by === 'wait' ? (a, b) => wait(b) - wait(a) || b.id - a.id : by === 'amt' ? (a, b) => b.amt - a.amt : (a, b) => R.subDate(b).localeCompare(R.subDate(a)) || b.id - a.id);
  }
  function filterBar(key, defs, total, shown) {
    const f = fget(key), on = Object.entries(f).some(([k, v]) => k !== 'sort' && v);
    return `<div class="filters" data-fkey="${key}">
      <label class="fq"><span class="sr">搜尋</span><input type="search" data-f="q" value="${esc(f.q || '')}" placeholder="搜尋姓名、單號、金額"></label>
      ${defs.map(d => { const o = typeof DEF[d].opts === 'function' ? DEF[d].opts() : DEF[d].opts; return `<label><span class="sr">${DEF[d].label}</span><select data-f="${d}">${opt('', DEF[d].label + '：全部', f[d] || '')}${o.map(x => opt(x[0], x[1], f[d] || '')).join('')}</select></label>`; }).join('')}
      <label><span class="sr">排序</span><select data-f="sort">${opt('new', '排序：日期最新', f.sort || 'new')}${opt('wait', '排序：等待時間最長', f.sort || 'new')}${opt('amt', '排序：金額最高', f.sort || 'new')}</select></label>
      <span class="meta fcount">顯示 ${shown}／${total} 筆</span>${on ? `<button type="button" class="link" data-fclear="${key}">清除篩選</button>` : ''}</div>`;
  }

  // ---------- 狀態 ----------
  const clone = o => JSON.parse(JSON.stringify(o));
  function seed() {
    const s = { role: 'emp', finTab: 'review', claims: clone(SEED.claims), batches: clone(SEED.batches), projects: clone(ORIG_PROJECTS), log: [], seq: 100, pseq: 14, drill: null };
    s.claims.filter(c => c.step < 4 && !c.back).sort((a, b) => wait(b) - wait(a)).forEach(c => {
      const w = wait(c), ap = approver(c);
      if (w >= RU.remindDays[2]) s.log.push(`系統提醒 ${ap.name}：${c.who} 的${c.cat} ${nt(c.amt)} 已等待 ${w} 個工作天，已副知 ${ap.boss}，代理人 ${ap.proxy} 現在也可以簽`);
      else if (w >= RU.remindDays[1]) s.log.push(`系統再次提醒 ${ap.name}：${c.who} 的${c.cat} ${nt(c.amt)} 已等待 ${w} 個工作天，已副知 ${ap.boss}`);
      else if (w >= RU.remindDays[0]) s.log.push(`系統提醒 ${ap.name}：${c.who} 的${c.cat} ${nt(c.amt)} 等待簽核`);
    });
    const lb = s.batches[s.batches.length - 1]; if (lb) s.log.push(`財務部 ${SEED.approvers.finance.name} 撥款 ${lb.name}，共 ${lb.ids.length} 筆 ${nt(lb.ids.reduce((a, id) => a + (s.claims.find(c => c.id === id) || {}).amt || 0, 0))}`);
    s.projects.filter(p => p.status === 'pending').forEach(p => s.log.push(`${p.by} 提出專案「${p.name}」（${p.center}，預算 ${nt(p.budget)}），等待財務審核`));
    return s;
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } };
  function load() { try { const v = JSON.parse(localStorage.getItem(KEY)); if (v && v.claims) return v; } catch (e) { } return null; }
  const toast = t => { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('on'), 2600); };
  const say = t => { S.log.unshift(t); toast(t); };

  // ---------- 簽核規則 ----------
  const needsDir = c => c.amt > RU.directorLimit;
  const path = c => [1, ...(needsDir(c) ? [2] : []), 3];
  function approver(c, step = c.step) {
    if (step === 1) return A[c.store] || A[SEED.me.store];
    return step === 2 ? A.director : A.finance;
  }
  const isNote = e => e[2].startsWith('以') && e[2].includes('通知');
  const lastAt = c => { const m = c.h.filter(e => !isNote(e)); return m[m.length - 1][0]; };
  const toldNow = c => c.told && c.told.step === c.step && !c.back && c.told.d >= lastAt(c) ? c.told : null;
  const wait = c => R.bizDays(lastAt(c), T, H);
  function remind(c) {
    const w = wait(c), ap = approver(c), [d1, d2, d3] = RU.remindDays;
    if (w >= d3) return { lv: 3, w, t: `已等待 ${ap.name} ${w} 個工作天・系統已提醒 2 次並副知 ${ap.boss}・代理人 ${ap.proxy} 現在也可以簽` };
    if (w >= d2) return { lv: 2, w, t: `已等待 ${ap.name} ${w} 個工作天・系統已提醒 2 次並副知 ${ap.boss}` };
    if (w >= d1) return { lv: 1, w, t: `已等待 ${ap.name} ${w} 個工作天・系統已提醒 1 次` };
    return { lv: 0, w, t: `已送到 ${ap.name}，今天剛送達` };
  }
  function eta(c) {
    if (c.paid) { const b = S.batches.find(x => x.id === c.paid); return b ? `已於 ${md(b.date)} 撥款（${b.name}）` : '已撥款'; }
    if (c.back) return '';
    if (c.step >= 4) return `財務已審核，預計 ${md(R.nextBatch(T, RU.batchDays, H))} 入帳`;
    const left = path(c).filter(s => s >= c.step).length;
    return `若各關準時簽核，預計 ${md(R.nextBatch(R.addBiz(T, left, H), RU.batchDays, H))} 入帳`;
  }

  // ---------- 單據卡片 ----------
  // 精簡進度點：完成的關卡實心，目前這關依等待天數變色（3 天起黃、5 天起或退回紅），下方標出卡在誰
  function stepsBar(c) {
    const lv = c.back ? 'x' : c.step < 4 ? 'c' + remind(c).lv : 'c0';
    const items = STEPS.map((s, i) => i === 2 && !needsDir(c) ? null : { s, i }).filter(Boolean);
    return '<div class="dots" role="list">' + items.map(({ s, i }, n) => {
      let k = i < c.step || (i === 4 && c.paid) ? 'd' : i === c.step ? lv : '';
      if (i === 4 && c.step === 4 && !c.paid) k = 'c0';
      const who = i === c.step && c.step < 4 ? `<small>${esc(approver(c).name)}</small>` : '';
      const line = n < items.length - 1 ? `<span class="ln${i < c.step && !(c.back && i + 1 >= c.step) ? ' d' : ''}"></span>` : '';
      return `<span class="dot ${k}" role="listitem"${i === c.step ? ' aria-current="step"' : ''}><i></i>${s}${who}</span>${line}`;
    }).join('') + '</div>';
  }
  function statusLine(c) {
    if (c.back) return { k: 'bad', t: `已退回：${c.back}・補件後直接回到「${STEPS[c.step]}」，前面已核准的關卡不用重跑` };
    if (c.paid || c.step >= 4) return { k: 'done', t: eta(c) };
    const r = remind(c), ap = approver(c), bits = [r.w ? `等待 ${ap.name} ${r.w} 個工作天` : `今天剛送到 ${ap.name}`];
    if (r.lv >= 2) bits.push(`已副知 ${ap.boss}`);
    if (r.lv >= 3) bits.push(`代理人 ${ap.proxy} 也可以簽`);
    bits.push(eta(c).replace('若各關準時簽核，', ''));
    return { k: r.lv >= 3 ? 'bad' : r.lv >= 2 ? 'warn' : '', t: bits.join('・') };
  }  function history(c) {
    const rows = c.h.map((e, i) => {
      const stay = i > 0 ? R.bizDays(c.h[i - 1][0], e[0], H) : null;
      return `<li><b>${md(e[0])}</b> ${esc(e[1])} ${esc(e[2])}${stay !== null ? `<span class="meta">（距上一步 ${stay} 個工作天）</span>` : ''}</li>`;
    });
    if (c.step < 4 && !c.back) { const r = remind(c); rows.push(`<li class="now"><b>現在</b> 等待 ${esc(approver(c).name)}・${r.w} 個工作天</li>`); }
    return `<details class="hist"><summary>歷程（${c.h.length} 筆）</summary><ol>${rows.join('')}</ol></details>`;
  }
  function receiptLine(c) {
    const r = c.receipt || {}, t = TYPES[r.type];
    let s = t ? t.name : '單據';
    if (r.currency && r.currency !== 'TWD') s += `・${r.currency} ${fmtNum(r.orig)} × ${r.rate}`;
    if (r.no) s += `・${r.no}`;
    return `<p class="meta small">${esc(s)}</p>`;
  }
  function card(c, acts, opts = {}) {
    const proj = c.project ? SEED.projects.find(p => p.id === c.project) : null;
    const where = proj ? `專案：${proj.name}` : c.center;
    const sl = statusLine(c), told = !c.back && c.step < 4 ? toldNow(c) : null;
    const status = `<p class="sline ${sl.k}">${esc(sl.t)}</p>`
      + (told ? `<p class="meta small">${opts.emp ? '你' : esc(c.who) + ' '}已於 ${md(told.d)} 用 ${esc(told.ch)} 通知 ${esc(approver(c).name)}</p>` : '')
      + (opts.emp && !c.back && c.step < 4 ? '<p class="meta small">系統依提醒機制分級通知簽核者；如需另行聯繫，可使用下方「通知」。</p>' : '');    return `<div class="claim" id="claim-${c.id}">
      <div class="row"><span><b>${esc(c.cat)}</b> <span class="meta">${esc(c.who)}・${esc(where)}・${md(c.date)}</span></span><span class="amt">${nt(c.amt)}</span></div>
      ${receiptLine(c)}${stepsBar(c)}${status}${c.reason ? `<p class="meta small">超出預算原因：${esc(c.reason)}</p>` : ''}${acts || ''}${history(c)}</div>`;
  }

  // ---------- 員工：送單 ----------
  let D = null; // 目前填寫中的單據
  const blankDraft = () => ({ type: '', region: 'TW', date: T, seller: '', sellerId: '', buyerId: '', buyerOk: false, no: '', currency: 'TWD', orig: '', rate: 1, amount: '', recognized: 0, cat: SEED.categories[0], center: SEED.me.store, project: '', proof: false, img: '', msg: '', reason: '', stub: false, period: '', need: [] });
  const needBuyer = () => D && D.region === 'TW' && !!(TYPES[D.type] || {}).vat;
  const opt = (v, label, sel) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(label)}</option>`;
  function gallery() {
    const g = r => `<button type="button" class="thumb" data-sample="${r.id}"><img src="${r.file}" alt="" loading="lazy"><span>${esc(TYPES[r.type].name)}</span></button>`;
    return `<div id="gallery" class="gallery" hidden>
      <p class="meta">國內單據</p><div class="grid">${SAMPLES.filter(r => TYPES[r.type].region === 'TW').map(g).join('')}</div>
      <p class="meta">國外出差單據</p><div class="grid">${SAMPLES.filter(r => TYPES[r.type].region === 'FX').map(g).join('')}</div></div>`;
  }
  function empForm() {
    if (!D) D = blankDraft();
    const types = `<option value="" disabled${D.type ? '' : ' selected'}>請下拉選擇</option>` + Object.entries(TYPES).filter(([k, t]) => t.region === D.region || k === 'other').map(([k, t]) => opt(k, t.name, D.type)).join('');
    const ec = D.editId ? S.claims.find(x => x.id === D.editId) : null;
    return `<section class="card"><h2>${ec ? '補件：修改後重新送出' : '送一張報銷'}</h2>
    ${ec ? `<p class="st bad">退回原因：${esc(ec.back)}<br><span class="meta">改好後送出，會直接回到「${STEPS[ec.step]}」，前面已核准的關卡不用重跑。</span></p>` : '<p class="meta">上傳單據後，系統辨識欄位並依核銷規則與預算進行驗證，申請人確認後即可送出。</p>'}
    <form id="f" novalidate>
      <div class="lbl">1. 單據</div>
      <div class="acts"><label class="sm filebtn">上傳單據照片<input id="pic" type="file" accept="image/*"></label><button type="button" class="sm" id="pick">選範例單據</button></div>
      ${gallery()}
      <div id="preview" class="preview"${D.img ? '' : ' hidden'}><img id="pimg" src="${esc(D.img)}" alt="單據預覽"><p id="pmsg" class="meta">${esc(D.msg)}</p></div>

      <div class="lbl">2. 辨識結果（可修改）</div>
      <div class="fields">
        <fieldset class="seg"><legend>先選國內或國外</legend>
          <label><input type="radio" name="region" value="TW"${D.region === 'TW' ? ' checked' : ''}> 國內</label>
          <label><input type="radio" name="region" value="FX"${D.region === 'FX' ? ' checked' : ''}> 國外</label></fieldset>
        <label class="${D.type ? '' : 'need'}">單據類型（${D.region === 'FX' ? '國外' : '國內'}）<select id="type">${types}</select></label>
        <label>單據日期<input id="date" type="date" value="${esc(D.date)}"></label>
        <label>店家或賣方<input id="seller" value="${esc(D.seller)}"></label>
        <label class="tw">賣方統編<input id="sellerId" inputmode="numeric" value="${esc(D.sellerId)}"></label>
        <label>單據號碼<input id="no" value="${esc(D.no)}"></label>
        <label class="fx">幣別<select id="currency">${Object.keys(SEED.rates).map(c => opt(c, c, D.currency)).join('')}</select></label>
        <label class="fx">原幣金額<input id="orig" type="number" step="0.01" min="0" value="${esc(D.orig)}"></label>
        <label class="fx">匯率（示意）<input id="rate" type="number" step="0.0001" min="0" value="${esc(D.rate)}"></label>
      </div>
      <label class="fx chk"><input type="checkbox" id="proof"${D.proof ? ' checked' : ''}> 已附刷卡簽單或換匯水單</label>
      <label class="chk must" id="buyerBox"><input type="checkbox" id="buyerOk"${D.buyerOk ? ' checked' : ''}> 我已確認單據上的「買方統編」有打，而且是公司統編 <b>${SEED.company.taxId}</b>（必勾）</label>

      <div class="lbl">3. 金額與類別</div>
      <div class="fields">
        <label>金額（新台幣）<input id="amt" type="number" inputmode="numeric" min="1" value="${esc(D.amount)}" placeholder="例如 450"></label>
        <label>類別<select id="cat">${SEED.categories.map(c => opt(c, c, D.cat)).join('')}</select></label>
      </div>

      <div class="lbl">4. 成本歸屬</div>
      <div class="fields">
        <label>成本中心<select id="center">${CENTERS.map(c => opt(c, c, D.center)).join('')}</select></label>
        <label>專案或任務<select id="project">${opt('', '不歸屬專案（扣個人額度）', D.project)}${SEED.projects.map(p => opt(p.id, `${p.id} ${p.name}`, D.project)).join('')}</select></label>
      </div>

      <div class="lbl">5. 送出前驗證</div>
      <div id="checks"></div>
      <label id="reasonBox" hidden>超出上限的原因（必填）<input id="reason" value="${esc(D.reason)}" placeholder="例如：客戶產線停機，需緊急寄送替換樣品"></label>
      <div class="acts" style="margin-top:16px"><button class="go" type="submit">${ec ? '補件後重新送出' : '送出'}</button><button class="sm" type="button" id="clear">${ec ? '取消補件' : '清除'}</button></div>
    </form></section>`;
  }
  function readForm() {
    const v = id => $(id).value;
    Object.assign(D, {
      type: v('type'), region: document.querySelector('input[name=region]:checked').value, date: v('date'), seller: v('seller'),
      sellerId: v('sellerId').trim(), buyerOk: $('buyerOk').checked, no: v('no').trim(), currency: v('currency'),
      orig: v('orig'), rate: v('rate'), cat: v('cat'), center: v('center'), project: v('project'), proof: $('proof').checked, reason: v('reason')
    });
    if (D.region === 'FX') { const a = Math.round((+D.orig || 0) * (+D.rate || 0)); D.amount = a || ''; $('amt').value = D.amount; }
    else D.amount = +v('amt') || '';
  }
  function editClaim(c) {
    const r = c.receipt || {}, t = TYPES[r.type] || TYPES.other;
    D = Object.assign(blankDraft(), { editId: c.id, type: r.type || 'other', region: r.region || t.region || 'TW', date: c.date, seller: r.seller || '', sellerId: r.sellerId || '', no: r.no || '', currency: r.currency || 'TWD',
      orig: r.orig || '', rate: r.rate || 1, amount: c.amt, recognized: r.region === 'FX' ? r.orig : c.amt, cat: c.cat, center: c.center, project: c.project || '', reason: c.reason || '', img: r.file || r.img || '',
      msg: r.file || r.img ? '這是原本上傳的單據。若要換一張，按「上傳單據照片」重新上傳。' : '原本的單據沒有保存圖片，請按「上傳單據照片」重新上傳。' });
    goTab('new'); window.scrollTo(0, 0);
  }
  function updateForm() {
    readForm();
    const f = $('f'); f.classList.toggle('is-fx', D.region === 'FX');
    $('amt').readOnly = D.region === 'FX';
    $('buyerBox').hidden = !needBuyer();
    $('type').closest('label').classList.toggle('need', !D.type);
    (D.need || []).forEach(id => { const el = $(id); if (el) el.closest('label').classList.toggle('need', !String(el.value).trim()); });
    const ctx = { SEED, TYPES, claims: S.claims.filter(c => c.id !== D.editId) };
    const rc = R.checkReceipt({ ...D, amount: D.region === 'FX' ? +D.orig : D.amount, recognized: D.recognized }, ctx);
    const bw = R.budgetWarnings({ ...D, amount: D.amount }, ctx);
    const li = x => `<li class="${x.lv}">${esc(x.t)}</li>`;
    $('checks').innerHTML = ((!D.type || D.type === 'other') && !D.no && !D.amount) ? '<p class="meta">上傳單據或輸入金額後，此處顯示驗證結果。</p>'
      : `<div class="chk2"><div><b>單據驗證</b><ul class="cl">${rc.map(li).join('') || '<li class="meta">輸入單據資料後進行驗證</li>'}</ul></div>
         <div><b>預算比對</b><ul class="cl">${bw.map(li).join('') || '<li class="meta">輸入金額後比對</li>'}</ul></div></div>
         <p class="meta">以上都只是提醒，不會擋住送出。必須完成的只有兩件事：勾選確認買方統編（有統一發票時），以及超過上限時填寫原因。</p>`;
    D.over = bw.some(x => x.lv === 'over'); D.warns = rc.filter(x => x.lv === 'warn').length + bw.filter(x => x.lv !== 'ok').length;
    $('reasonBox').hidden = !D.over;
  }
  function applyFields(fields, extra) {
    D = Object.assign(blankDraft(), { img: D.img, msg: D.msg, editId: D.editId }, extra);
    Object.assign(D, { stub: !!fields.stub, period: fields.period || '', date: fields.date === '' ? '' : fields.date || T, seller: fields.seller || '', sellerId: fields.sellerId || '', buyerId: fields.buyerId || '', buyerOk: false, no: fields.no || '', currency: fields.currency || 'TWD' });
    const t = TYPES[D.type]; D.region = t.region;
    if (D.region === 'FX') { D.orig = fields.amount; D.rate = SEED.rates[D.currency] || 1; D.amount = Math.round(D.orig * D.rate); D.recognized = fields.amount; }
    else { D.amount = fields.amount; D.recognized = fields.amount; }
    if (D.project) { const p = SEED.projects.find(x => x.id === D.project); if (p) D.center = p.center; }
    render();
  }
  function useSample(id) {
    const s = SAMPLES.find(x => x.id === id);
    D = D || blankDraft(); D.img = s.file;
    const base = { type: s.type, cat: s.cat, project: s.project || '' };
    if (!s.ocr) {
      D.msg = `示範：以範例資料代表 AI 辨識結果（${TYPES[s.type].name}）。正式版由後端呼叫 AI 影像辨識。`;
      return applyFields(s.fields, base);
    }
    const img = new Image();
    img.onload = () => readInvoice(img, base, s.fields);
    img.onerror = () => { D.msg = '範例圖片載入失敗，改用範例資料。'; applyFields(s.fields, base); };
    img.src = s.file;
  }
  // 統一發票（電子發票、二聯式、三聯式）：辨識紙上的文字，判斷類型並帶入發票號碼、賣方統編、開立日期與總計。
  // 沒辨識到的欄位（常見於手寫的日期與金額）留空並標黃色，請使用者看單據填寫。
  function readInvoice(img, base, fallback) {
    const token = (readInvoice.n = (readInvoice.n || 0) + 1);
    D.msg = '正在辨識單據上的文字…（第一次需要載入中文辨識程式，約 10 到 20 秒）'; render();
    R.ocr(img).then(text => {
      if (token !== readInvoice.n) return;
      const p = R.parseInvoiceText(text, SEED.company.taxId), kind = p && (p.kind || (p.no ? 'einv' : ''));
      if (kind) {
        const t = TYPES[kind], lab = { no: ['發票號碼', 'no'], date: ['開立日期', 'date'], sellerId: ['賣方統編', 'sellerId'], amount: ['總計', 'amt'] };
        const got = Object.keys(lab).filter(k => p[k]).map(k => `${lab[k][0]} ${k === 'amount' ? nt(p[k]) : p[k]}`);
        const miss = Object.keys(lab).filter(k => !p[k]);
        D.msg = `辨識為「${t.name}」。${got.length ? `已帶入：${got.join('・')}。` : ''}`
          + (miss.length ? `沒有辨識到${miss.map(k => lab[k][0]).join('、')}${kind === 'einv' ? '' : '（手寫字不一定辨識得到）'}，請看單據填入標黃色的欄位。` : '')
          + '店家名稱請自行輸入。' + (p.stub ? '注意：這張看起來是第一聯存根聯，報銷要附第二聯收執聯。' : '')
          + (t.vat ? (p.buyerId ? `單據上看得到公司統編 ${p.buyerId}，仍請勾選確認。` : '沒有辨識到公司統編，請看單據確認。') : '');
        applyFields(p, { ...base, type: kind, need: ['seller', ...miss.map(k => lab[k][1])] });
      } else if (fallback) { D.msg = '沒有辨識出發票資訊，改用範例資料。'; applyFields(fallback, base); }
      else { D.msg = '沒有辨識出統一發票的資訊。示範版會真的辨識電子發票、二聯式與三聯式統一發票，其他單據請手動輸入，或改選範例單據。'; Object.assign(D, { type: 'other' }); render(); }
    }).catch(() => {
      if (token !== readInvoice.n) return;
      if (fallback) { D.msg = '這個環境無法執行文字辨識（例如直接開啟本機檔案或離線），改用範例資料。放到網站上（例如 GitHub Pages）就會真的辨識。'; applyFields(fallback, base); }
      else { D.msg = '這個環境無法執行文字辨識，請手動輸入。'; Object.assign(D, { type: 'other' }); render(); }
    });
  }
  function useUpload(file) {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => { D = D || blankDraft(); D.img = fr.result; D.region = 'TW'; readInvoice(img, { type: 'einv', cat: D.cat }, null); };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  }  function submit() {
    readForm(); updateForm();
    if (!D.type) { toast('請選擇單據類型'); $('type').focus(); return; }
    if (!D.amount) { toast('請先輸入金額'); $('amt').focus(); return; }
    if (!D.date) { toast('請填寫單據日期'); $('date').focus(); return; }
    if (needBuyer() && !D.buyerOk) { toast('請勾選確認單據上的買方統編是公司統編'); $('buyerOk').focus(); return; }
    if (D.over && !D.reason.trim()) { toast('超過上限，請填寫原因'); $('reason').focus(); return; }
    const keepImg = D.img && (!D.img.startsWith('data:') || D.img.length < 400000) ? D.img : undefined;
    const receipt = { type: D.type, no: D.no, region: D.region, currency: D.currency, orig: D.region === 'FX' ? +D.orig : undefined, rate: D.region === 'FX' ? +D.rate : undefined, seller: D.seller, sellerId: D.sellerId, file: keepImg && !keepImg.startsWith('data:') ? keepImg : undefined, img: keepImg && keepImg.startsWith('data:') ? keepImg : undefined };
    if (D.editId) {
      const c = S.claims.find(x => x.id === D.editId), stepName = STEPS[c.step];
      Object.assign(c, { center: D.center, project: D.project || undefined, cat: D.cat, amt: D.amount, date: D.date || T, reason: D.over ? D.reason.trim() : undefined, warns: D.warns, receipt });
      delete c.back; c.h.push([T, c.who, `補件後重送，直接回到「${stepName}」`]);
      say(`${c.who} 補件重送 ${c.cat} ${nt(c.amt)}，直接回到「${stepName}」，已通知 ${approver(c).name}`);
      D = null; return goTab('list', c.id);
    }
    const c = {
      id: S.seq++, who: SEED.me.name, store: SEED.me.store, center: D.center, project: D.project || undefined, cat: D.cat, amt: D.amount, date: D.date || T, step: 1,
      reason: D.over ? D.reason.trim() : undefined, warns: D.warns,
      receipt, h: [[T, SEED.me.name, '送出']]
    };
    S.claims.push(c);
    const ap = approver(c);
    say(`${c.who} 送出 ${c.cat} ${nt(c.amt)}，已通知 ${ap.name}` + (needsDir(c) ? `（超過 ${nt(RU.directorLimit)}，之後會再送副總）` : '') + (c.warns ? `，附帶 ${c.warns} 項提醒` : ''));
    D = null; goTab('list', c.id);
  }

  // ---------- 各角色畫面 ----------
  const mine = () => S.claims.filter(c => c.who === SEED.me.name);
  function empList() {
    const all = mine(), defs = ['status', 'cat'], list = applyF('mine', all, defs);
    const acts = c => c.back ? `<div class="acts"><button class="sm yes" data-edit="${c.id}">補件：修改資料或重傳單據</button></div>`
      : c.step < 4 ? (toldNow(c) && toldNow(c).d === T ? `<div class="acts"><button class="sm" disabled>今天已通知 ${esc(approver(c).name)}</button></div>` : `<div class="acts"><button class="sm" data-notify="${c.id}">通知 ${esc(approver(c).name)}</button></div>`) : '';
    return `<section class="card"><h2>核銷資料</h2>${filterBar('mine', defs, all.length, list.length)}${list.map(c => card(c, acts(c), { emp: true })).join('') || '<p class="empty">沒有符合條件的單。</p>'}</section>`;
  }
  function empSide() {
    const mon = R.monthOf(T), q = RU.personalQuota;
    const used = mine().filter(c => !c.back && !c.project && R.monthOf(R.subDate(c)) === mon).reduce((a, c) => a + c.amt, 0), p = Math.min(100, used / q * 100);
    const going = mine().filter(c => !c.back && !c.paid);
    return `<section class="card"><h2>本月個人額度</h2><div class="big">${nt(Math.max(0, q - used))}</div><p class="meta">還可以報，額度 ${nt(q)}／月；歸屬專案的費用不佔個人額度</p><div class="bar"><i class="${p > 90 ? 'hot' : ''}" style="width:${p}%"></i></div><p class="meta">已用 ${nt(used)}</p></section>
    <section class="card"><h2>還沒入帳的錢</h2><div class="big">${nt(going.reduce((a, c) => a + c.amt, 0))}</div><p class="meta">${going.length} 張單進行中，下一個撥款日 ${md(R.nextBatch(T, RU.batchDays, H))}</p></section>`;
  }
  const pend = r => S.claims.filter(c => !c.back && (r === 'store' ? c.step === 1 && c.store === SEED.me.store : r === 'dir' ? c.step === 2 : r === 'fin' ? c.step === 3 : false)).sort((a, b) => wait(b) - wait(a));
  function queue(r, title) {
    const all = pend(r), defs = r === 'store' ? ['wait', 'cat'] : r === 'dir' ? ['store', 'wait'] : ['center', 'cat', 'wait'], q = applyF('q-' + r, all, defs);
    return `<section class="card"><h2>${title}（${all.length}）</h2><p class="meta">預設依日期排序，可改為依等待時間排序。退回只會退到你這一關，員工補件後會直接回到你這裡。</p>${all.length > 1 ? filterBar('q-' + r, defs, all.length, q.length) : ''}${all.length && !q.length ? '<p class="empty">沒有符合條件的單。</p>' : ''}${all.length ? q.map(c => card(c, `<div class="acts"><button class="sm yes" data-ok="${c.id}">${r === 'fin' ? '審核通過，排入撥款' : '核准'}</button><button class="sm" data-no="${c.id}">退回補件</button></div>`)).join('') : '<p class="empty">沒有待處理的單，全部清空了。</p>'}</section>`;
  }
  function storeSide() {
    const st = SEED.me.store, s = R.centerSpend({ SEED, claims: S.claims }, st), b = R.centerBudget(SEED, st), p = Math.min(100, s.total / b * 100);
    return `<section class="card"><h2>本部門本月花費</h2><div class="big">${nt(s.total)}</div><p class="meta">預算 ${nt(b)}・其中簽核中 ${nt(s.pending)}</p><div class="bar"><i class="${p > 90 ? 'hot' : ''}" style="width:${p}%"></i></div></section>`;
  }
  function kpis(items) { return `<div class="kpi">${items.map(([v, l, hot]) => `<div class="tile${hot ? ' hot' : ''}"><div class="big">${v}</div><p class="meta">${l}</p></div>`).join('')}</div>`; }
  function dirOverview() {
    const going = S.claims.filter(c => c.step < 4 && !c.back);
    const late = going.filter(c => wait(c) >= RU.remindDays[1]);
    const paid = S.claims.filter(c => c.paid);
    const avg = paid.length ? (paid.reduce((a, c) => a + R.bizDays(c.h[0][0], c.h[c.h.length - 1][0], H), 0) / paid.length).toFixed(1) : '—';
    const mon = R.monthOf(T), paidMon = S.batches.filter(b => R.monthOf(b.date) === mon).reduce((a, b) => a + b.ids.reduce((x, id) => x + (S.claims.find(c => c.id === id)?.amt || 0), 0), 0);
    const tdefs = ['stage', 'store', 'wait'], fl = applyF('dirtop', going, tdefs), top = fl;
    return `<section class="card"><h2>簽核追蹤</h2>${kpis([[going.length, '簽核中'], [late.length, `等待 ${RU.remindDays[1]} 天以上`, late.length > 0], [avg, '平均處理天數（送出到撥款）'], [nt(paidMon), '本月已撥款']])}
      <h3>全公司進行中的單</h3>${filterBar('dirtop', tdefs, going.length, fl.length)}${top.length ? `<table class="tbl"><thead><tr><th>單據</th><th>卡在</th><th class="n">工作天</th><th></th></tr></thead><tbody>${top.map(c => { const ap = approver(c), w = wait(c); return `<tr${w >= RU.remindDays[1] ? ' class="late"' : ''}><td>${esc(c.who)}・${esc(c.cat)} ${nt(c.amt)}</td><td>${STEPS[c.step]}：${esc(ap.name)}</td><td class="n">${w}</td><td><button class="sm" data-nudge="${c.id}">提醒</button></td></tr>`; }).join('')}</tbody></table>` : '<p class="empty">沒有進行中的單。</p>'}
      <p class="meta">系統已依提醒機制分級通知；此處供副總另行發送提醒。</p></section>`;
  }
  function dirSide() {
    const ctx = { SEED, claims: S.claims };
    const stores = CENTERS.map(s => { const v = R.centerSpend(ctx, s).total, b = R.centerBudget(SEED, s); return { s, v, b, p: v / b * 100 }; });
    return `<section class="card"><h2>各成本中心本月花費</h2>${stores.map(x => `<div class="mb"><div class="row"><span>${x.s}</span><span class="meta">${nt(x.v)}／${nt(x.b)}</span></div><div class="bar"><i class="${x.p > 90 ? 'hot' : ''}" style="width:${Math.min(100, x.p)}%"></i></div></div>`).join('')}</section>`;
  }

  // ---------- 財務 ----------
  function finPay() {
    const ready = S.claims.filter(c => c.step === 4 && !c.paid), shown = applyF('ready', ready, ['center']);
    return `<section class="card"><h2>待撥款（${ready.length}）</h2>${ready.length > 1 ? filterBar('ready', ['center'], ready.length, shown.length) + '<p class="meta">篩選只影響顯示，撥款會處理全部待撥款的單。</p>' : ''}${ready.length ? shown.map(c => card(c)).join('') + `<div class="acts"><button class="sm yes" id="pay">全部標記已撥款</button><button class="sm" id="csv">複製匯出（貼到 Excel）</button></div>` : '<p class="empty">目前沒有待撥款的單。</p>'}</section>`;
  }
  function finSide() {
    const ready = S.claims.filter(c => c.step === 4 && !c.paid), t = ready.reduce((a, c) => a + c.amt, 0);
    return `<section class="card"><h2>本批撥款總額</h2><div class="big">${nt(t)}</div><p class="meta">${ready.length} 筆待撥款・下一個撥款日 ${md(R.nextBatch(T, RU.batchDays, H))}（每月 ${RU.batchDays.join('、')} 日，遇假日提前）</p></section>`;
  }
  function finBatches() {
    const ready = S.claims.filter(c => c.step === 4 && !c.paid), t = ready.reduce((a, c) => a + c.amt, 0);
    const months = [...new Set(S.batches.map(b => R.monthOf(b.date)))].sort().reverse(), fm = fget('batch').m || '';
    const batches = S.batches.filter(b => !fm || R.monthOf(b.date) === fm).sort((a, b) => b.date.localeCompare(a.date));
    return `<section class="card"><h2>本批撥款總額</h2><div class="big">${nt(t)}</div><p class="meta">下一個撥款日 ${md(R.nextBatch(T, RU.batchDays, H))}（每月 ${RU.batchDays.join('、')} 日，遇假日提前）</p></section>
    <section class="card"><h2>撥款紀錄</h2><div class="filters" data-fkey="batch"><label><span class="sr">撥款月份</span><select data-f="m">${opt('', '月份：全部', fm)}${months.map(m => opt(m, `${m.slice(0, 4)} 年 ${+m.slice(5)} 月`, fm)).join('')}</select></label></div>${batches.map(b => { const cs = b.ids.map(id => S.claims.find(c => c.id === id)).filter(Boolean); return `<details class="hist"><summary><b>${esc(b.name)}</b>・${md(b.date)}・${cs.length} 筆・${nt(cs.reduce((a, c) => a + c.amt, 0))}</summary><ol>${cs.map(c => `<li>${esc(c.who)}・${esc(c.cat)}・${nt(c.amt)}</li>`).join('')}</ol></details>`; }).join('')}</section>`;
  }
  function analysisData() {
    const ctx = { SEED, claims: S.claims }, prog = R.monthProgress(T), F = RU.varianceFlag;
    const centers = CENTERS.map(c => { const s = R.centerSpend(ctx, c), b = R.centerBudget(SEED, c), rate = s.total / b * 100; return { k: c, b, ...s, rate, gap: rate - prog, flag: s.total > b || rate - prog > F }; });
    const cats = SEED.categories.map(k => {
      let tot = 0, ly = 0, b = 0;
      CENTERS.forEach(c => { tot += R.centerSpend(ctx, c, k).total; ly += (SEED.lastYear[c] || {})[k] || 0; b += (SEED.budgets[c] || {})[k] || 0; });
      const proj = tot / (prog / 100), diff = ly ? (proj / ly - 1) * 100 : null;
      return { k, b, tot, proj, ly, diff, flag: diff !== null && diff > F };
    }).filter(x => x.b || x.tot);
    const projects = SEED.projects.map(p => { const s = R.projectSpend(ctx, p.id); return { k: p.id, name: p.name, center: p.center, ...s, rate: s.total / p.budget * 100, flag: s.total > p.budget }; });
    return { prog, centers, cats, projects };
  }
  const pctTxt = n => (n > 0 ? '+' : '') + Math.round(n) + '%';
  function finAnalysis() {
    const d = analysisData(), tb = d.centers.reduce((a, x) => a + x.b, 0), tt = d.centers.reduce((a, x) => a + x.total, 0), tp = d.centers.reduce((a, x) => a + x.pending, 0);
    const row = (key, cells, flag) => `<tr class="${flag ? 'late ' : ''}click" data-drill="${esc(key)}" tabindex="0">${cells}</tr>`;
    let html = `<section class="card"><h2>預算分析（${+T.slice(5, 7)} 月）</h2>
      <p class="meta">示範日期 ${T}，本月已過 ${Math.round(d.prog)}%。合計含簽核中的單；專案費用另列，不計入成本中心。點任一列看明細。</p>
      ${kpis([[nt(tb), '本月預算'], [nt(tt), '已用（含簽核中）'], [nt(tp), '其中簽核中'], [Math.round(tt / tb * 100) + '%', `執行率（月進度 ${Math.round(d.prog)}%）`, tt / tb * 100 > d.prog + RU.varianceFlag]])}
      <h3>成本中心</h3><table class="tbl"><thead><tr><th>成本中心</th><th class="n">預算</th><th class="n">已核銷</th><th class="n">簽核中</th><th class="n">合計</th><th class="n">執行率</th><th class="n">比月進度</th></tr></thead><tbody>
      ${d.centers.map(x => row('c:' + x.k, `<td>${x.k}</td><td class="n">${nt(x.b)}</td><td class="n">${nt(x.booked)}</td><td class="n">${nt(x.pending)}</td><td class="n">${nt(x.total)}</td><td class="n">${Math.round(x.rate)}%</td><td class="n">${pctTxt(x.gap)}</td>`, x.flag)).join('')}</tbody></table>
      <h3>費用類別與去年同期</h3><table class="tbl"><thead><tr><th>類別</th><th class="n">本月預算</th><th class="n">本月合計</th><th class="n">推估全月</th><th class="n">去年同期</th><th class="n">差異</th></tr></thead><tbody>
      ${d.cats.map(x => row('k:' + x.k, `<td>${x.k}</td><td class="n">${nt(x.b)}</td><td class="n">${nt(x.tot)}</td><td class="n">${nt(x.proj)}</td><td class="n">${x.ly ? nt(x.ly) : '—'}</td><td class="n">${x.diff === null ? '—' : pctTxt(x.diff)}</td>`, x.flag)).join('')}</tbody></table>
      <p class="meta">推估全月 = 本月合計 ÷ 月進度。差異超過 ${RU.varianceFlag}% 標紅。</p>
      <h3>專案與任務</h3><table class="tbl"><thead><tr><th>專案</th><th>成本中心</th><th class="n">預算</th><th class="n">累計</th><th class="n">簽核中</th><th class="n">剩餘</th><th class="n">執行率</th></tr></thead><tbody>
      ${d.projects.map(x => row('p:' + x.k, `<td>${esc(x.name)}</td><td>${x.center}</td><td class="n">${nt(x.budget)}</td><td class="n">${nt(x.booked)}</td><td class="n">${nt(x.pending)}</td><td class="n">${nt(x.budget - x.total)}</td><td class="n">${Math.round(x.rate)}%</td>`, x.flag)).join('')}</tbody></table>
      <div class="acts"><button class="sm yes" id="export">下載分析表（含逐筆明細，CSV 可用 Excel 開啟）</button></div></section>`;
    if (S.drill) html += drillBox(S.drill);
    return html;
  }
  function drillBox(key) {
    const [kind, v] = [key.slice(0, 1), key.slice(2)], mon = R.monthOf(T);
    let title, list, extra = '';
    if (kind === 'p') { const p = SEED.projects.find(x => x.id === v); title = `專案：${p.name}`; list = S.claims.filter(c => c.project === v && !c.back); extra = p.booked ? `<li>先前已入帳（系統匯入）・${nt(p.booked)}</li>` : ''; }
    else {
      list = S.claims.filter(c => !c.back && !c.project && R.monthOf(R.subDate(c)) === mon && (kind === 'c' ? c.center === v : c.cat === v));
      title = kind === 'c' ? `成本中心：${v}` : `類別：${v}`;
      const led = kind === 'c' ? Object.entries(SEED.ledger[v] || {}).map(([k, n]) => `<li>本月已入帳（系統匯入）・${k}・${nt(n)}</li>`).join('')
        : CENTERS.filter(c => (SEED.ledger[c] || {})[v]).map(c => `<li>本月已入帳（系統匯入）・${c}・${nt(SEED.ledger[c][v])}</li>`).join('');
      extra = led;
    }
    return `<section class="card" id="drill"><div class="row"><h2>明細｜${esc(title)}</h2><button class="sm" id="undrill">關閉</button></div><ul class="plain">${extra}${list.map(c => `<li>${md(c.date)}・${esc(c.who)}・${esc(c.cat)}・${nt(c.amt)}・<span class="meta">${c.step >= 4 ? (c.paid ? '已撥款' : '待撥款') : '簽核中：' + STEPS[c.step]}</span></li>`).join('') || '<li class="meta">本月沒有單據</li>'}</ul></section>`;
  }
  function exportCsv() {
    const d = analysisData(), L = [];
    L.push(['成本中心', '預算', '已核銷', '簽核中', '合計', '執行率%', '比月進度%']);
    d.centers.forEach(x => L.push([x.k, x.b, x.booked, x.pending, x.total, Math.round(x.rate), Math.round(x.gap)]));
    L.push([]); L.push(['類別', '本月預算', '本月合計', '推估全月', '去年同期', '差異%']);
    d.cats.forEach(x => L.push([x.k, x.b, x.tot, Math.round(x.proj), x.ly, x.diff === null ? '' : Math.round(x.diff)]));
    L.push([]); L.push(['專案', '成本中心', '預算', '累計', '簽核中', '剩餘', '執行率%']);
    d.projects.forEach(x => L.push([x.name, x.center, x.budget, x.booked, x.pending, x.budget - x.total, Math.round(x.rate)]));
    // 逐筆明細：每一張申請單一列，加上系統匯入的已入帳金額，可在 Excel 依部門、類別、專案自行樞紐分析
    const mon = R.monthOf(T), allP = S.projects || SEED.projects, pname = id => { const p = allP.find(x => x.id === id); return p ? p.id + ' ' + p.name : id; };
    L.push([]); L.push(['逐筆明細']);
    L.push(['單號', '送出日', '單據日期', '申請人', '申請部門', '成本中心', '費用類別', '歸屬專案', '單據類型', '單據號碼', '原幣', '原幣金額', '匯率', '金額（NT$）', '狀態', '目前關卡', '目前簽核者', '撥款批次', '計入本月成本中心預算', '超支或補充說明']);
    S.claims.slice().sort((a, b) => R.subDate(a) < R.subDate(b) ? -1 : 1).forEach(c => {
      const r = c.receipt || {}, t = TYPES[r.type], open = !c.back && c.step < 4;
      const st = c.back ? '退回補件' : c.step >= 4 ? (c.paid ? '已撥款' : '待撥款') : '簽核中';
      L.push([c.id, R.subDate(c), c.date, c.who, c.store, c.project ? '（專案）' : c.center, c.cat, c.project ? pname(c.project) : '', t ? t.name : '', r.no || '',
        r.currency || 'TWD', r.orig ?? c.amt, r.rate ?? 1, c.amt, st, c.back ? '待申請人補件' : STEPS[c.step], open ? approver(c).name : '', c.paid || '',
        !c.back && !c.project && R.monthOf(R.subDate(c)) === mon ? '是' : '否', c.back ? '退回原因：' + c.back : (c.reason || '')]);
    });
    CENTERS.forEach(cn => Object.entries(SEED.ledger[cn] || {}).forEach(([k, n]) => L.push(['', mon, '', '系統匯入', cn, cn, k, '', '已入帳彙總', '', 'TWD', n, 1, n, '已入帳', '', '', '', '是', '本月 ERP 已入帳金額'])));
    allP.filter(p => p.booked).forEach(p => L.push(['', '', '', '系統匯入', p.center, '（專案）', '', pname(p.id), '已入帳彙總', '', 'TWD', p.booked, 1, p.booked, '已入帳', '', '', '', '否', '專案先前已入帳金額']));
    const csv = '﻿' + L.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `預算分析_含逐筆明細_${T}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast('已下載分析表（含逐筆明細）');
  }
  const LOG_KEY = { emp: [SEED.me.name], store: [ME.store, SEED.me.store], dir: [ME.dir], fin: [ME.fin, '撥款'] };
  function logPage(r) {
    const all = S.log, f = fget('log-' + r), mineOnly = f.all !== '1';
    const list = all.filter(t => (!mineOnly || LOG_KEY[r].some(k => t.includes(k))) && (!f.q || t.includes(f.q)));
    return `<section class="card log"><h2>通知紀錄</h2><p class="meta">提醒機制發出的通知與各項通知紀錄。正式版改用 Email 或公司內部通訊送出。</p>
      <div class="filters" data-fkey="log-${r}"><label class="fq"><span class="sr">搜尋</span><input type="search" data-f="q" value="${esc(f.q || '')}" placeholder="搜尋姓名、類別"></label>
      <label><span class="sr">範圍</span><select data-f="all">${opt('', '只看跟我有關的', f.all || '')}${opt('1', '全部', f.all || '')}</select></label><span class="meta fcount">顯示 ${list.length}／${all.length} 筆</span></div>
      ${list.map(t => `<p>${esc(t)}</p>`).join('') || '<p class="empty">沒有符合條件的紀錄。</p>'}</section>`;
  }

  // ---------- 核銷專案：部門主管提出 → 財務審核 → 員工才能選 ----------
  const PST = { approved: ['進行中', 'ok'], pending: ['待財務審核', 'warn'], back: ['已退回', 'bad'], closing: ['待財務結案', 'warn'], closed: ['已結案', 'done'] };
  const projWait = p => R.bizDays(p.h[p.h.length - 1][0], T, H);
  // 專案已用金額：結案前 = 期初已入帳 + 歸屬到專案的報銷單（不含退件）；結案後固定為結案時的金額
  const projUsed = p => p.status === 'closed' ? p.spent : p.status === 'approved' || p.status === 'closing' ? p.booked + S.claims.filter(c => c.project === p.id && !c.back).reduce((a, c) => a + c.amt, 0) : 0;
  const projOpen = p => S.claims.filter(c => c.project === p.id && !c.paid && c.step < 4);  // 還在簽核中或待補件的報銷單
  const overText = (used, p) => used <= p.budget ? `結餘 ${nt(p.budget - used)}` : `超支 ${nt(used - p.budget)}`;
  // 專案卡片：左邊是名稱、期間、用途與需要注意的事；右邊固定一欄放預算使用，視線只要看兩個地方
  function projCard(p, acts) {
    const [st, k] = PST[p.status], used = projUsed(p), pct = p.budget ? Math.round(used / p.budget * 100) : 0;
    const live = p.status === 'approved' || p.status === 'closing' || p.status === 'closed';
    const fig = live
      ? `<div class="pfig"><p class="pbig">${pct}<small>%</small></p><div class="pbar ${p.status === 'closed' ? 'done' : pct > 100 ? 'over' : pct >= 80 ? 'hi' : ''}"><i style="width:${Math.min(pct, 100)}%"></i></div><p class="small">已用 ${nt(used)}</p><p class="meta small">預算 ${nt(p.budget)}</p></div>`
      : `<div class="pfig"><p class="meta small">申請預算</p><p class="pbig">${nt(p.budget)}</p></div>`;
    let note = '';
    if (p.status === 'pending') note = `<p class="pnote warn">已等待 ${esc(SEED.approvers.finance.name)} ${projWait(p)} 個工作天</p>`;
    if (p.status === 'back') note = `<p class="pnote bad">退回原因：${esc(p.back)}</p>`;
    if (p.status === 'approved' && p.closeBack) note = `<p class="pnote bad">結案申請被退回：${esc(p.closeBack)}</p>`;
    if (p.status === 'closing') note = `<p class="pnote warn">已申請結案（${overText(used, p)}），等待 ${esc(SEED.approvers.finance.name)} ${projWait(p)} 個工作天</p>`;
    if (p.status === 'closed') note = `<p class="pnote">${md(p.closed)} 結案・${used <= p.budget ? `結餘 ${nt(p.budget - used)} 歸回部門預算` : `<em>超支 ${nt(used - p.budget)}</em>`}</p>`;
    return `<div class="proj" id="proj-${p.id}"><div class="pmain">
      <p class="ptitle"><span class="pchip ${k}">${st}</span><b>${esc(p.name)}</b></p>
      <p class="meta small">${p.id}・${esc(p.center)}・${esc(p.start)} 到 ${esc(p.end)}</p>
      ${note}<div class="acts pacts">${acts || ''}<button class="plink" data-pinfo="${p.id}">查看詳情 ›</button></div>${S.pclose === p.id ? closeForm(p, used) : ''}</div>${fig}</div>`;
  }
  // 專案詳情（彈出視窗）：說明、附件、結案或退回說明、歷程，卡片上只留需要立刻判斷的資訊
  function projDetail(p) {
    const [st, k] = PST[p.status], used = projUsed(p), live = p.status === 'approved' || p.status === 'closing' || p.status === 'closed';
    const row = (l, v) => v ? `<div class="pdrow"><dt>${l}</dt><dd>${v}</dd></div>` : '';
    return `<h2 id="pdtitle"><span class="pchip ${k}">${st}</span>${esc(p.name)}</h2>
      <p class="meta small">${p.id}・${esc(p.center)}・走期 ${esc(p.start)} 到 ${esc(p.end)}・提出人 ${esc(p.by)}</p>
      <dl class="pdl">${row('預算', nt(p.budget))}${live ? row('已用', `${nt(used)}（${Math.round(used / p.budget * 100)}%）・${overText(used, p)}`) : ''}
      ${row('專案說明', `<span class="ppurpose">${esc(p.purpose || '')}</span>`)}
      ${row('附件', p.file ? (p.file.data ? `<a href="${esc(p.file.data)}" download="${esc(p.file.name)}">${esc(p.file.name)}</a>` : `${esc(p.file.name)}<span class="meta">（示範版只保存檔名）</span>`) : '')}
      ${row('退回原因', p.status === 'back' ? esc(p.back) : p.closeBack ? '結案申請：' + esc(p.closeBack) : '')}
      ${row('結案說明', esc(p.summary || ''))}${row('超支原因', esc(p.over || ''))}</dl>
      <p class="lbl">歷程</p><ol class="pdh">${p.h.map(e => `<li><b>${md(e[0])}</b> ${esc(e[1])} ${esc(e[2])}</li>`).join('')}</ol>`;
  }
  const projEnded = p => p.end < T.slice(0, 7);  // 走期最後一個月過完才算結束
  // 申請結案的表單：結案說明必填；超支時另外要填超支原因
  function closeForm(p, used) {
    const over = used > p.budget;
    return `<form class="pclose" data-pcf="${p.id}" novalidate><p class="small"><b>申請結案</b>・目前已用 ${nt(used)}，${overText(used, p)}。結案後員工不能再把費用歸屬到這個專案。</p>
      <label class="small">結案說明：專案成果（必填）<textarea id="psum" rows="2" placeholder="例如：客戶已完成導入並下量產訂單"></textarea></label>
      ${over ? '<label class="small">超支原因（必填）<textarea id="pover" rows="2" placeholder="例如：展品遇颱風改空運，運費增加"></textarea></label>' : ''}
      <div class="acts"><button class="sm yes" type="submit">送財務結案</button><button class="sm" type="button" data-pcx="1">取消</button></div></form>`;
  }
  function submitClose(p) {
    const used = projUsed(p), sum = $('psum').value.trim(), over = $('pover') ? $('pover').value.trim() : '';
    if (!sum) { toast('請填寫結案說明'); $('psum').focus(); return; }
    if (used > p.budget && !over) { toast('超支時請填寫超支原因'); $('pover').focus(); return; }
    Object.assign(p, { status: 'closing', summary: sum, over: over || undefined }); delete p.closeBack; S.pclose = null;
    p.h.push([T, ME.store, `申請結案：${sum}${over ? `（${overText(used, p)}：${over}）` : ''}`]);
    say(`${ME.store} 申請專案「${p.name}」結案（${overText(used, p)}），已通知財務 ${SEED.approvers.finance.name}`); render();
  }
  // 專案說明的制式格式：名稱、走期、金額已有獨立欄位，這裡只放財務審核需要、又最常被退回補件的內容
  const PTPL = ['專案目標', '預估費用明細（項目與金額，例如差旅 30,000、樣品 10,000）', '預期成果與驗收方式', '其他（客戶、相關單號、補充說明）'];
  const PTPL_TEXT = PTPL.map((x, i) => `${i + 1}. ${x}：`).join('\n');
  const PREQ = [0, 1];  // 必填：專案目標、預估費用明細
  function checkPurpose(txt) {
    const val = i => { const m = new RegExp(`^\\s*${i + 1}\\.\\s*${PTPL[i].split('（')[0]}[^：:\\n]*[：:]([^\\n]*)`, 'm').exec(txt); return m ? m[1].trim() : null; };
    for (const i of PREQ) if (!val(i)) return `請填寫「${i + 1}. ${PTPL[i].split('（')[0]}」`;
    const cost = val(1); if (cost !== null && !/\d/.test(cost)) return '「預估費用明細」請寫出各項金額';
    return '';
  }
  // 存檔時拿掉格式提示（括號內的例子），並刪掉沒填的選填項目，讓財務讀起來乾淨
  const tidyPurpose = txt => txt.split('\n').map(l => { const i = PTPL.findIndex((x, k) => l.startsWith(`${k + 1}. ${x}`)); return i < 0 ? l : `${i + 1}. ${PTPL[i].split('（')[0]}` + l.slice(`${i + 1}. ${PTPL[i]}`.length); })
    .filter(l => !/^\s*\d\.\s*[^：:]+[：:]\s*$/.test(l)).join('\n').trim();
  // 修改舊專案時套回制式格式：缺的項目補回空白題目（含提示），舊的自由文字放進「專案目標」
  const toTemplate = txt => {
    if (!/^\s*1\.\s/.test(txt || '')) return PTPL_TEXT.replace('1. 專案目標：', '1. 專案目標：' + (txt || '').replace(/\n/g, ' '));
    return PTPL.map((x, i) => { const m = new RegExp(`^\\s*${i + 1}\\.\\s*${x.split('（')[0]}[^：:\\n]*[：:]([^\\n]*)`, 'm').exec(txt); return `${i + 1}. ${x}：${m ? m[1].trim() : ''}`; }).join('\n');
  };
  let pfile = null;  // 專案附件（選填）：{ name, data }，data 太大時只留檔名
  function projMgr() {
    const mine = S.projects.filter(p => p.center === SEED.me.store || p.by === ME.store).sort((a, b) => b.h[b.h.length - 1][0].localeCompare(a.h[a.h.length - 1][0]) || b.id.localeCompare(a.id));
    const P = S.pdraft || { name: '', center: SEED.me.store, budget: '', start: '2027-01', end: '2027-03', purpose: PTPL_TEXT };
    const fileNow = pfile || P.file;
    if (!S.pdraft && !S.pform) return projList(mine, true);
    return `<section class="card"><h2>${P.id ? `修改後重送：${esc(P.id)}` : '新增核銷專案'}</h2>
      <p class="meta">為部門的任務開一個專案，員工報銷時就能把費用歸屬到這裡，改扣專案預算。送出後直接交給財務審核，核准後員工才選得到。</p>
      <form id="pf" novalidate><div class="fields">
        <label>專案或任務名稱<input id="pname" value="${esc(P.name)}" placeholder="例如：C 客戶新機台導入支援"></label>
        <label>成本歸屬部門<select id="pcenter">${CENTERS.map(c => opt(c, c, P.center)).join('')}</select></label>
        <label>預算（新台幣）<input id="pbudget" type="number" min="1" inputmode="numeric" value="${esc(P.budget)}" placeholder="例如 60000"></label>
        <label>開始月份<input id="pstart" type="month" value="${esc(P.start)}"></label>
        <label>結束月份<input id="pend" type="month" value="${esc(P.end)}"></label>
      </div>
      <label>專案說明（請在每一項的冒號後面填寫；第 1、2 項必填）<textarea id="ppurpose" rows="6">${esc(P.purpose)}</textarea></label>
      <p class="meta small">專案名稱、走期與預算請填在上方欄位。費用明細寫清楚、附上報價單或估算表，財務比較不會退回補件。</p>
      <div class="acts"><label class="sm filebtn">附加檔案（選填）<input id="pfile" type="file" accept=".pdf,.xlsx,.xls,.docx,.doc,.csv,image/*"></label><span class="meta small" id="pfname">${fileNow ? '已附：' + esc(fileNow.name) : '例如報價單、費用估算表、客戶需求信'}</span></div>
      <div class="acts" style="margin-top:12px"><button class="go" type="submit">送財務審核</button><button class="sm" type="button" id="pcancel">${P.id ? '取消修改' : '取消'}</button></div></form></section>` + projList(mine);
  }
  const projList = (mine, add) => `<section class="card"><div class="pnew"><h2>本部門的專案（${mine.length}）</h2>${add ? '<button class="go" data-pform="1">＋ 新增專案</button>' : ''}</div>${add ? '<p class="meta">為部門任務開專案，員工報銷時就能把費用歸屬到這裡；送出後由財務審核，走期結束後申請結案。</p>' : ''}${projFilter(mine)}</section>`;
  // 本部門的專案：用狀態標籤切換，預設只看「需要我處理」，不一次全部排開
  const PVIEWS = [
    ['todo', '需要我處理', p => p.status === 'back' || (p.status === 'approved' && (p.closeBack || projEnded(p)))],
    ['wait', '等待財務', p => p.status === 'pending' || p.status === 'closing'],
    ['live', '進行中', p => p.status === 'approved'],
    ['closed', '已結案', p => p.status === 'closed'],
    ['all', '全部', () => true]
  ];
  function projFilter(mine) {
    const f = fget('proj-mgr');
    if (!f.pv) f.pv = mine.some(PVIEWS[0][2]) ? 'todo' : 'live';
    const view = PVIEWS.find(v => v[0] === f.pv) || PVIEWS[0], q = (f.q || '').trim().toLowerCase();
    let list = mine.filter(view[2]).filter(p => !q || [p.id, p.name, p.purpose, p.center].join(' ').toLowerCase().includes(q));
    if (f.psort === 'budget') list = [...list].sort((a, b) => b.budget - a.budget);
    if (f.psort === 'used') list = [...list].sort((a, b) => projUsed(b) / b.budget - projUsed(a) / a.budget);
    const acts = p => p.status === 'back' ? `<button class="sm yes" data-pedit="${p.id}">修改後重送</button>`
      : p.status === 'approved' && S.pclose !== p.id ? (projEnded(p) ? `<button class="sm yes" data-pclose="${p.id}">申請結案</button>` : `<button class="sm" disabled>申請結案</button><span class="meta small">走期到 ${esc(p.end)}，結束後才能申請</span>`) : '';
    return `<div class="pviews" role="tablist">${PVIEWS.map(([k, l, fn]) => `<button type="button" role="tab" aria-selected="${k === view[0]}" class="pview${k === view[0] ? ' on' : ''}" data-pv="${k}">${l}<b>${mine.filter(fn).length}</b></button>`).join('')}</div>
      <div class="filters" data-fkey="proj-mgr"><label class="fq"><span class="sr">搜尋</span><input type="search" data-f="q" value="${esc(f.q || '')}" placeholder="搜尋專案名稱、編號、說明"></label>
      <label><span class="sr">排序</span><select data-f="psort">${opt('', '排序：最近更新', f.psort || '')}${opt('budget', '排序：預算最高', f.psort || '')}${opt('used', '排序：使用率最高', f.psort || '')}</select></label>
      <span class="meta fcount">顯示 ${list.length}／${mine.length} 個</span></div>
      <div class="plist">${list.map(p => projCard(p, acts(p))).join('') || `<p class="empty">${view[0] === 'todo' ? '目前沒有需要你處理的專案。' : '沒有符合條件的專案。'}</p>`}</div>`;
  }
  function projReview() {
    const all = S.projects.filter(p => p.status === 'pending').sort((a, b) => b.h[b.h.length - 1][0].localeCompare(a.h[a.h.length - 1][0]) || b.id.localeCompare(a.id));
    const closing = S.projects.filter(p => p.status === 'closing').sort((a, b) => b.h[b.h.length - 1][0].localeCompare(a.h[a.h.length - 1][0]));
    const done = S.projects.filter(p => p.status !== 'pending' && p.status !== 'closing').sort((a, b) => b.h[b.h.length - 1][0].localeCompare(a.h[a.h.length - 1][0]));
    return `<section class="card"><h2>待審核的核銷專案（${all.length}）</h2><p class="meta">部門主管提出的專案與預算。這裡只審專案本身；專案底下的報銷單，仍在「待審核」分頁逐筆審。</p>
      ${all.map(p => projCard(p, `<button class="sm yes" data-pok="${p.id}">核准專案</button><button class="sm" data-pno="${p.id}">退回修改</button>`)).join('') || '<p class="empty">沒有待審核的專案。</p>'}</section>
      <section class="card"><h2>待結案的專案（${closing.length}）</h2><p class="meta">部門主管申請結案。核准後，專案的實際花費就此固定，員工不能再把費用歸屬到這個專案。</p>
      ${closing.map(p => projCard(p, `<button class="sm yes" data-pcok="${p.id}">核准結案</button><button class="sm" data-pcno="${p.id}">退回結案申請</button>`)).join('') || '<p class="empty">沒有待結案的專案。</p>'}</section>
      <section class="card"><h2>已處理的專案（${done.length}）</h2>${done.map(p => projCard(p)).join('')}</section>`;
  }
  function saveProject() {
    const v = id => $(id).value.trim(), name = v('pname'), budget = +v('pbudget');
    if (!name) { toast('請填寫專案或任務名稱'); $('pname').focus(); return; }
    if (!budget) { toast('請填寫預算'); $('pbudget').focus(); return; }
    if (v('pend') < v('pstart')) { toast('結束月份不能早於開始月份'); $('pend').focus(); return; }
    const bad = checkPurpose($('ppurpose').value); if (bad) { toast(bad); $('ppurpose').focus(); return; }
    const data = { name, center: v('pcenter'), budget, start: v('pstart'), end: v('pend'), purpose: tidyPurpose($('ppurpose').value) };
    if (pfile) data.file = pfile;
    let p = S.pdraft && S.pdraft.id ? S.projects.find(x => x.id === S.pdraft.id) : null;
    if (p) { Object.assign(p, data, { status: 'pending' }); delete p.back; p.h.push([T, ME.store, '修改後重送']); }
    else { p = { id: 'P' + String(S.pseq++).padStart(2, '0'), ...data, booked: 0, status: 'pending', by: ME.store, h: [[T, ME.store, '提出']] }; S.projects.push(p); }
    const again = !!(S.pdraft && S.pdraft.id); S.pdraft = null; S.pform = false; pfile = null; fget('proj-mgr').pv = 'wait';
    say(`${ME.store} ${again ? '修改後重送' : '提出'}專案「${p.name}」（${p.center}，預算 ${nt(p.budget)}），已通知財務 ${SEED.approvers.finance.name} 審核`); render();
  }

  // ---------- 總覽頁 ----------
  const DEPT = { 1: c => `${c.store}`, 2: () => '副總室', 3: () => '財務部' };
  function whereNow(c) {
    if (c.back) return { t: '已退回', s: `等${c.who === SEED.me.name ? '你' : ' ' + c.who + ' '}補件`, k: 'bad' };
    if (c.paid) { const b = S.batches.find(x => x.id === c.paid); return { t: '已撥款', s: b ? md(b.date) + ' 入帳' : '', k: '' }; }
    if (c.step >= 4) return { t: '待撥款', s: `預計 ${md(R.nextBatch(T, RU.batchDays, H))} 入帳`, k: '' };
    const ap = approver(c), w = wait(c);
    return { t: `${DEPT[c.step](c)} ${ap.name}`, s: w ? `已等待 ${w} 個工作天` : '今天剛送達', k: w >= RU.remindDays[2] ? 'bad' : w >= RU.remindDays[1] ? 'warn' : '' };
  }
  function recentTable(list, tab, emptyTxt) {
    if (!list.length) return `<p class="empty">${emptyTxt}</p>`;
    return `<table class="tbl recent"><thead><tr><th>日期</th><th>標題</th><th class="n">金額</th><th>目前在</th><th></th></tr></thead><tbody>${list.map(c => {
      const w = whereNow(c), r = c.receipt || {};
      return `<tr><td>${md(R.subDate(c))}</td><td><b>${esc(c.cat)}</b><br><span class="meta">${esc(c.who === SEED.me.name && S.role === 'emp' ? (r.seller || (TYPES[r.type] || {}).name || '') : c.who + '・' + c.store)}</span></td><td class="n">${nt(c.amt)}</td><td class="where ${w.k}">${esc(w.t)}${w.s ? `<br><span class="meta">${esc(w.s)}</span>` : ''}</td><td><button class="link" data-goto="${tab}:${c.id}">查看</button></td></tr>`;
    }).join('')}</tbody></table>`;
  }
  // 首頁最上方的「下一步」：依急迫程度列出這個角色現在該做的事，每一項都有自己的按鈕；第一項用主要按鈕
  // 項目：{ lv: 'bad'|'warn'|'', n: 數字或符號, t: 標題, d: 說明, b: [按鈕文字, 屬性] }
  function nextSteps(items) {
    const list = items.filter(Boolean);
    const body = list.length ? `<ol class="todo">${list.map((x, i) => `<li class="${x.lv || ''}"><span class="tn">${x.n}</span><div class="tt"><b>${x.t}</b>${x.d ? `<p class="meta small">${x.d}</p>` : ''}</div><button class="sm${i === 0 ? ' yes' : ''}" ${x.b[1]}>${x.b[0]}</button></li>`).join('')}</ol>`
      : '<p class="todo-done">目前沒有待辦事項，全部處理完了。</p>';
    return `<section class="card next"><h2>下一步</h2>${body}</section>`;
  }
  const lateN = q => q.filter(c => wait(c) >= RU.remindDays[1]).length;
  function empHome() {
    const all = mine(), list = all.slice().sort((a, b) => R.subDate(b).localeCompare(R.subDate(a)) || b.id - a.id).slice(0, 5);
    const back = all.filter(c => c.back), slow = all.filter(c => !c.back && c.step < 4 && wait(c) >= RU.remindDays[1] && !toldNow(c));
    return nextSteps([
      back.length && { lv: 'bad', n: back.length, t: '張單被退回，等你補件', d: esc(back[0].back), b: ['補件', back.length === 1 ? `data-edit="${back[0].id}"` : 'data-tab="list"'] },
      { n: '＋', t: '上傳一張新的報銷', d: '拍照或選範例單據，系統辨識欄位並依核銷規則與預算進行驗證', b: ['上傳核銷資料', 'data-tab="new"'] },
      slow.length && { lv: 'warn', n: slow.length, t: `張單已等待 ${RU.remindDays[1]} 天以上`, d: '系統已依提醒機制通知簽核者；如需另行聯繫，可至核銷資料使用「通知」', b: ['看核銷資料', 'data-tab="list"'] }
    ]) + `<section class="card"><h2>近五筆報銷</h2>${recentTable(list, 'list', '還沒有報銷紀錄。')}</section>`;
  }
  function approverHome(r) {
    const q = pend(r), late = lateN(q), items = [];
    items.push(q.length && { lv: late ? 'warn' : '', n: q.length, t: r === 'fin' ? '張單等你審核' : '張單等你簽核', d: late ? `其中 ${late} 張已等待 ${RU.remindDays[1]} 天以上，最久 ${wait(q[0])} 個工作天` : '都在提醒期限內', b: [r === 'fin' ? '前往審核' : '前往簽核', 'data-tab="queue"'] });
    if (r === 'store') {
      const mp = S.projects.filter(p => p.center === SEED.me.store || p.by === ME.store), back = mp.filter(p => p.status === 'back' || (p.status === 'approved' && p.closeBack)), end = mp.filter(p => p.status === 'approved' && !p.closeBack && projEnded(p));
      items.push(back.length && { lv: 'bad', n: back.length, t: '個專案被財務退回', d: esc(back[0].name), b: ['修改專案', 'data-tab="proj"'] });
      items.push(end.length && { n: end.length, t: '個專案走期已結束，可以申請結案', d: esc(end.map(p => p.name).join('、')), b: ['申請結案', 'data-tab="proj"'] });
      items.push({ n: '＋', t: '為部門任務開核銷專案', d: '員工報銷時就能把費用歸屬到專案，改扣專案預算', b: ['新增專案', 'data-tab="proj"'] });
    }
    if (r === 'dir') {
      const going = S.claims.filter(c => c.step < 4 && !c.back), gl = lateN(going);
      items.push(gl && { lv: 'warn', n: gl, t: `張全公司的單等待 ${RU.remindDays[1]} 天以上`, d: `全公司簽核中 ${going.length} 張，可以看卡在哪個部門`, b: ['看簽核追蹤', 'data-tab="track"'] });
    }
    if (r === 'fin') {
      const pp = S.projects.filter(p => p.status === 'pending'), pc = S.projects.filter(p => p.status === 'closing'), ready = S.claims.filter(c => c.step === 4 && !c.paid);
      items.push((pp.length + pc.length) && { n: pp.length + pc.length, t: '個專案等你審核', d: [pp.length && `新專案 ${pp.length} 個`, pc.length && `結案申請 ${pc.length} 個`].filter(Boolean).join('・'), b: ['審核專案', 'data-tab="proj"'] });
      items.push(ready.length && { n: ready.length, t: '筆待撥款', d: `合計 ${nt(ready.reduce((a, c) => a + c.amt, 0))}，下一個撥款日 ${md(R.nextBatch(T, RU.batchDays, H))}`, b: ['前往撥款', 'data-tab="pay"'] });
    }
    return nextSteps(items) + `<section class="card"><h2>優先處理案件</h2><p class="meta">依等待工作天數排序，列出前五筆。</p>${recentTable(q.slice(0, 5), 'queue', '沒有待處理的單，全部清空了。')}</section>`;
  }

  // ---------- 繪製 ----------
  function nav() {
    $('roles').innerHTML = ROLES.map(r => { const n = pend(r.k).length; return `<button id="r-${r.k}" aria-pressed="${S.role === r.k}">${r.n}${n ? `<b>${n}</b>` : ''}</button>`; }).join('');
    $('who').textContent = `目前身分：${ROLES.find(r => r.k === S.role).who}・示範日期 ${T.replace(/-/g, '/')}`;
  }
  // 每個角色的分頁：總覽只放摘要，其他功能各自一頁。[key, 名稱, 左欄, 右欄（null 表示整頁寬）, 徽章數]
  function pages(r) {
    const ready = () => S.claims.filter(c => c.step === 4 && !c.paid);
    if (r === 'emp') return [
      ['home', '總覽', empHome, empSide],
      ['new', D && D.editId ? '補件中' : '上傳核銷資料', empForm, null],
      ['list', '核銷資料', empList, null, mine().filter(c => c.back).length],
      ['log', '通知紀錄', () => logPage('emp'), null]];
    if (r === 'store') return [
      ['home', '總覽', () => approverHome('store'), storeSide],
      ['queue', '待我簽核', () => queue('store', '待部門主管核准'), null, pend('store').length],
      ['proj', '核銷專案', projMgr, null, S.projects.filter(p => (p.center === SEED.me.store || p.by === ME.store) && PVIEWS[0][2](p)).length],
      ['log', '通知紀錄', () => logPage('store'), null]];
    if (r === 'dir') return [
      ['home', '總覽', () => approverHome('dir'), dirSide],
      ['track', '簽核追蹤', dirOverview, null],
      ['queue', '待我簽核', () => queue('dir', `待副總核准（超過 ${nt(RU.directorLimit)} 的單）`), null, pend('dir').length],
      ['log', '通知紀錄', () => logPage('dir'), null]];
    return [
      ['home', '總覽', () => approverHome('fin'), finSide],
      ['queue', '待審核', () => queue('fin', '待財務審核'), null, pend('fin').length],
      ['proj', '專案審核', projReview, null, S.projects.filter(p => p.status === 'pending' || p.status === 'closing').length],
      ['pay', '撥款', finPay, finBatches, ready().length],
      ['analysis', '預算分析', finAnalysis, null],
      ['log', '通知紀錄', () => logPage('fin'), null]];
  }
  const tabOf = r => { S.tabs = S.tabs || {}; return S.tabs[r] || 'home'; };
  function goTab(tab, focusId) { S.tabs = S.tabs || {}; S.tabs[S.role] = tab; S.focus = focusId || null; if (focusId) S.filters = {}; S.drill = null; render(); }
  function setTheme(t) { document.documentElement.dataset.theme = t; try { localStorage.setItem('reimburse-theme', t); } catch (e) { } markTheme(); }
  function markTheme() { const t = document.documentElement.dataset.theme || 'light'; document.querySelectorAll('[data-theme-set]').forEach(x => x.setAttribute('aria-pressed', x.dataset.themeSet === t)); }
  function render() {
    markTheme();
    S.projects = S.projects || clone(ORIG_PROJECTS); SEED.projects = S.projects.filter(p => p.status === 'approved');
    nav(); const r = S.role, ps = pages(r);
    const p = ps.find(x => x[0] === tabOf(r)) || ps[0];
    $('main').classList.toggle('wide', !p[3]);
    $('tabbar').innerHTML = `<div class="tabs" role="tablist" aria-label="功能">${ps.map(x => `<button role="tab" data-tab="${x[0]}" aria-selected="${x === p}">${x[1]}${x[4] ? `<b>${x[4]}</b>` : ''}</button>`).join('')}</div>`;
    const via = S.via ? `<div class="via">從員工傳來的簽核連結開啟（單號 ${S.via}，已標示在下方）。正式版會先要求登入，確認是本人才顯示這個畫面。 <button type="button" class="link" id="unlink">知道了</button></div>` : '';
    $('left').innerHTML = via + p[2]();
    $('right').innerHTML = p[3] ? p[3]() : '';
    if (r === 'emp' && p[0] === 'new') updateForm();
    const fid = S.via || S.focus;
    if (fid) { const el = $('claim-' + fid); if (el) { el.classList.add('focus'); requestAnimationFrame(() => el.scrollIntoView({ block: 'center' })); } S.focus = null; }
    save();
  }

  // ---------- 員工通知下一位簽核者 ----------
  // 連結只開到簽核畫面，正式版要先登入才能核准；不做「信中一鍵核准」，避免信件掃描誤觸或轉寄被冒用。
  const ROLE_OF_STEP = { 1: 'store', 2: 'dir', 3: 'fin' };
  const reviewLink = c => location.origin + location.pathname + '#review-' + c.id;
  let N = null; // 目前要通知的單
  function draft(c, ch) {
    const ap = approver(c), me = SEED.me, r = c.receipt || {}, t = TYPES[r.type];
    const rec = (t ? t.name : '單據') + (r.no ? ' ' + r.no : ''), sent = md(c.h[0][0]), w = wait(c);
    const resent = c.h.some(e => e[2].startsWith('補件後重送'));
    const proj = c.project ? (SEED.projects.find(p => p.id === c.project) || {}).name : '';
    const ask = resent ? '我已依您先前的指示補上資料並重新送出，想麻煩您有空時再幫我看一下。'
      : w >= RU.remindDays[1] ? '想跟您確認這張單是否需要我補充什麼資料，若沒問題，再麻煩您有空時協助簽核。'
      : '目前在您這一關，想麻煩您有空時協助簽核。';
    if (ch === 'chat') return `${ap.name}您好，我是${me.store}的${me.name}。\n我在 ${sent} 送出一筆${c.cat}報銷 ${nt(c.amt)}（${rec}），${ask}\n簽核連結：${reviewLink(c)}\n謝謝您！`;
    const subject = `【報銷簽核】${me.name}・${c.cat} ${nt(c.amt)}（${sent} 送出）`;
    const body = `${ap.name} 您好：\n\n我是${me.store}的${me.name}。\n我於 ${sent} 送出一筆報銷，${ask}明細如下：\n\n・類別：${c.cat}\n・金額：${nt(c.amt)}\n・單據：${rec}\n・成本歸屬：${proj ? '專案「' + proj + '」' : c.center}\n・送出日期：${sent}\n\n簽核連結（需登入系統）：${reviewLink(c)}\n\n如有需要補充的資料，請直接告訴我，我會盡快處理。\n感謝您的協助！\n\n${me.name}\n${me.store} ${me.title || ''}`.trim();
    return { subject, body };
  }
  function openNotify(c) {
    N = c; const ap = approver(c), w = wait(c), ch = S.lastCh || 'chat';
    $('ntitle').textContent = `通知 ${ap.name}`;
    $('nbody').innerHTML = `<p class="meta">系統已依提醒機制分級通知；此處供您另行聯繫。範本已依商務禮儀擬妥，可直接修改。</p>
      ${w === 0 ? '<p class="hint">這張單今天才送到，主管可能還沒看到，建議明天再提醒。</p>' : ''}
      <fieldset class="chan" style="border:0;padding:0"><legend class="sr">通知管道</legend>
        <label><input type="radio" name="nch" value="chat"${ch === 'chat' ? ' checked' : ''}>公司內部通訊</label>
        <label><input type="radio" name="nch" value="mail"${ch === 'mail' ? ' checked' : ''}>Email</label></fieldset>
      <div id="nfields"></div>
      <p class="meta small">連結只會開啟簽核畫面，主管仍需登入後在系統內核准。為了資安，不提供在信件中一鍵核准。</p>`;
    fillNotify(ch); $('ndlg').returnValue = ''; $('ndlg').showModal();
  }
  function fillNotify(ch) {
    const c = N, ap = approver(c), d = draft(c, ch);
    $('nsend').textContent = ch === 'mail' ? '開啟郵件程式' : '複製訊息';
    $('nfields').innerHTML = ch === 'mail'
      ? `<label for="nto">收件人</label><input id="nto" value="${esc(ap.name)} <${esc(ap.mail || '')}>" readonly>
         <label for="nsub">主旨</label><input id="nsub" value="${esc(d.subject)}">
         <label for="ntext">內容</label><textarea id="ntext">${esc(d.body)}</textarea>`
      : `<label for="ntext">訊息（送給 ${esc(ap.name)}）</label><textarea id="ntext">${esc(d)}</textarea>`;
  }
  function sendNotify() {
    const c = N, ap = approver(c), ch = document.querySelector('input[name=nch]:checked').value, text = $('ntext').value;
    S.lastCh = ch;
    if (ch === 'mail') {
      const a = document.createElement('a');
      a.href = `mailto:${ap.mail}?subject=${encodeURIComponent($('nsub').value)}&body=${encodeURIComponent(text)}`;
      window.__lastMailto = a.href; if (!window.__noMail) a.click();
    } else navigator.clipboard?.writeText(text).catch(() => { });
    const how = ch === 'mail' ? 'Email' : '公司內部通訊';
    c.told = { d: T, ch: how, step: c.step }; c.h.push([T, c.who, `以${how}通知 ${ap.name}`]);
    say(ch === 'mail' ? `已開啟郵件程式，寄給 ${ap.name}；送出後主管畫面會顯示你已通知` : `訊息已複製，貼到公司內部通訊傳給 ${ap.name} 即可`);
    render();
  }

  // ---------- 動作 ----------
  function approve(c) {
    const by = ME[S.role], from = STEPS[c.step];
    c.step++; if (c.step === 2 && !needsDir(c)) c.step = 3;
    if (c.step === 4) { c.h.push([T, by, '審核通過']); say(`${c.who} 的${c.cat} ${nt(c.amt)} 已審核通過，排入 ${md(R.nextBatch(T, RU.batchDays, H))} 撥款`); }
    else { c.h.push([T, by, '核准']); say(`${by} 核准 ${c.who} 的${c.cat} ${nt(c.amt)}（${from}），已通知 ${approver(c).name}`); }
  }
  let backId = null, backBy = null, backKind = 'claim';
  // 常見退件原因：先從下拉選單選，不在清單裡再選「其他」自行填寫
  const BACK_REASONS = {
    claim: ['單據不清楚，請重新拍照上傳', '缺少買方統編，或統編不是公司統編', '金額與單據不符', '費用類別或成本歸屬選錯', '缺少佐證資料（例如出差申請、刷卡簽單、與會名單）', '單據超過報銷期限，請補延遲說明'],
    projclose: ['還有未入帳的費用，請確認後再結案', '超支原因說明不足，請補充', '請補上專案成果', '專案期間還沒結束，請確認是否要提前結案'],
    proj: ['請補上預估費用明細', '預算金額偏高，請說明估算依據', '專案期間不合理，請調整', '應併入既有專案，請改用既有專案', '歸屬部門不正確']
  };
  function openBack(kind, id, by, meta) {
    backKind = kind; backId = id; backBy = by;
    $('dlgmeta').textContent = meta;
    $('whySel').innerHTML = BACK_REASONS[kind].map(x => opt(x, x, '')).join('') + opt('其他', '其他原因（自行填寫）', '');
    $('why').value = ''; $('why').required = false; $('whyLbl').textContent = '補充說明（選填）';
    $('dlg').showModal();
  }
  const backText = () => { const s = $('whySel').value, w = $('why').value.trim(); return s === '其他' ? (w || '請補充說明') : s + (w ? '：' + w : ''); };
  document.addEventListener('click', e => {
    const b = e.target.closest('button,[data-drill]'); if (!b) return;
    if (b.id && b.id.startsWith('r-')) { S.role = b.id.slice(2); S.tabs = S.tabs || {}; S.tabs[S.role] = 'home'; S.focus = null; S.drill = null; S.via = null; render(); window.scrollTo(0, 0); return; }
    if (b.dataset.tab) { goTab(b.dataset.tab); window.scrollTo(0, 0); return; }
    if (b.dataset.goto) { const [tb, id] = b.dataset.goto.split(':'); goTab(tb, +id); return; }
    if (b.dataset.themeSet) { setTheme(b.dataset.themeSet); return; }
    if (b.id === 'reset') { if (confirm('要清除所有操作，回到範例資料嗎？')) { localStorage.removeItem(KEY); S = seed(); D = null; render(); toast('已重設範例資料'); } return; }
    if (b.id === 'pick') { const g = $('gallery'); g.hidden = !g.hidden; b.textContent = g.hidden ? '選範例單據' : '收起範例單據'; return; }
    if (b.dataset.sample) { $('gallery').hidden = true; useSample(b.dataset.sample); return; }
    if (b.id === 'clear') { const was = D && D.editId; D = null; if (was) goTab('list', was); else render(); return; }
    if (b.dataset.drill) { S.drill = b.dataset.drill; render(); $('drill')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (b.id === 'undrill') { S.drill = null; render(); return; }
    if (b.id === 'export') { exportCsv(); return; }
    if (b.dataset.fclear) { const k = b.dataset.fclear, so = (S.filters[k] || {}).sort; S.filters[k] = so ? { sort: so } : {}; render(); return; }
    if (b.dataset.edit) { editClaim(S.claims.find(x => x.id === +b.dataset.edit)); return; }
    if (b.dataset.notify) { openNotify(S.claims.find(x => x.id === +b.dataset.notify)); return; }
    if (b.id === 'unlink') { S.via = null; render(); return; }
    if (b.dataset.pok) { const p = S.projects.find(x => x.id === b.dataset.pok); p.status = 'approved'; p.h.push([T, ME.fin, '核准']); say(`財務 ${ME.fin} 核准專案「${p.name}」，${p.center} 的員工現在可以把費用歸屬到這個專案`); render(); return; }
    if (b.dataset.pno) { openBack('proj', b.dataset.pno, ME.fin, '部門主管修改後會直接回到財務審核。'); return; }
    if (b.dataset.pedit) { const p = S.projects.find(x => x.id === b.dataset.pedit); S.pdraft = { id: p.id, name: p.name, center: p.center, budget: p.budget, start: p.start, end: p.end, purpose: toTemplate(p.purpose), file: p.file }; pfile = null; render(); window.scrollTo(0, 0); return; }
    if (b.dataset.pclose) {
      const p = S.projects.find(x => x.id === b.dataset.pclose), open = projOpen(p);
      if (!projEnded(p)) { toast(`走期到 ${p.end}，結束後才能申請結案`); return; }
      if (open.length) { toast(`還有 ${open.length} 張歸屬這個專案的報銷單在簽核中或待補件，簽完再申請結案`); return; }
      S.pclose = p.id; render(); $('psum').focus(); return;
    }
    if (b.dataset.pinfo) { $('pdbody').innerHTML = projDetail(S.projects.find(x => x.id === b.dataset.pinfo)); $('pdlg').showModal(); return; }
    if (b.dataset.pcx) { S.pclose = null; render(); return; }
    if (b.dataset.pcok) {
      const p = S.projects.find(x => x.id === b.dataset.pcok), used = projUsed(p);
      Object.assign(p, { status: 'closed', spent: used, closed: T }); p.h.push([T, ME.fin, `結案，${overText(used, p)}${used <= p.budget ? ' 歸回部門預算' : ''}`]);
      say(`財務 ${ME.fin} 核准專案「${p.name}」結案（${overText(used, p)}），已通知 ${p.by}`); render(); return;
    }
    if (b.dataset.pcno) { openBack('projclose', b.dataset.pcno, ME.fin, '退回後專案回到「進行中」，部門主管補充後可以再申請結案。'); return; }
    if (b.id === 'pcancel') { S.pdraft = null; S.pform = false; pfile = null; render(); return; }
    if (b.dataset.pform) { S.pform = true; render(); $('pname').focus(); return; }
    if (b.dataset.pv) { fget('proj-mgr').pv = b.dataset.pv; render(); return; }
    const id = +(b.dataset.ok || b.dataset.no || b.dataset.fix || b.dataset.nudge || 0), c = S.claims.find(x => x.id === id);
    if (b.dataset.ok) { approve(c); render(); }
    else if (b.dataset.no) { openBack('claim', id, ME[S.role], '員工補件後會直接回到你這一關，不用重跑前面的流程。'); }
    else if (b.dataset.fix) {
      const stepName = STEPS[c.step]; delete c.back; c.h.push([T, c.who, `補件後重送，直接回到「${stepName}」`]);
      say(`${c.who} 補件重送 ${c.cat} ${nt(c.amt)}，直接回到「${stepName}」，已通知 ${approver(c).name}`); render();
    }
    else if (b.dataset.nudge) { const ap = approver(c); say(`${ME.dir} 提醒 ${ap.name}：請處理 ${c.who} 的${c.cat} ${nt(c.amt)}（已等待 ${wait(c)} 個工作天）`); render(); }
    else if (b.id === 'pay') {
      const r = S.claims.filter(c => c.step === 4 && !c.paid); if (!r.length) return;
      const mon = R.monthOf(T), n = S.batches.filter(x => R.monthOf(x.date) === mon).length + 1;
      const bt = { id: 'B' + T.replace(/-/g, '').slice(4) + '-' + n, name: `${+T.slice(5, 7)} 月第 ${n} 批`, date: T, ids: r.map(c => c.id) };
      S.batches.push(bt); r.forEach(c => { c.paid = bt.id; c.h.push([T, ME.fin, '撥款']); });
      say(`已撥款 ${bt.name}，共 ${r.length} 筆 ${nt(r.reduce((a, c) => a + c.amt, 0))}，已通知員工`); render();
    }
    else if (b.id === 'csv') {
      const r = S.claims.filter(c => c.step === 4 && !c.paid);
      const t = ['姓名\t部門\t成本中心\t專案\t類別\t單據日期\t金額', ...r.map(c => [c.who, c.store, c.center, c.project || '', c.cat, c.date, c.amt].join('\t'))].join('\n');
      navigator.clipboard?.writeText(t).then(() => toast('已複製，可直接貼到 Excel'), () => toast('這個瀏覽器不允許複製'));
    }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.drill) e.target.click(); });
  let qTimer = null;
  document.addEventListener('input', e => {
    if (e.target.closest && e.target.closest('#f')) updateForm();
    const fb = e.target.closest && e.target.closest('.filters');
    if (fb && e.target.dataset.f === 'q') {
      fget(fb.dataset.fkey).q = e.target.value; clearTimeout(qTimer);
      qTimer = setTimeout(() => { const k = fb.dataset.fkey, pos = e.target.selectionStart; render(); const i = document.querySelector(`.filters[data-fkey="${k}"] [data-f=q]`); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }, 250);
    }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'pic' && e.target.files[0]) { useUpload(e.target.files[0]); return; }
    if (e.target.id === 'pfile' && e.target.files[0]) {  // 不重畫頁面，避免清掉還沒送出的專案欄位
      const fl = e.target.files[0];
      if (fl.size > 300000) { pfile = { name: fl.name }; $('pfname').textContent = '已附：' + fl.name; return; }
      const fr = new FileReader(); fr.onload = () => { pfile = { name: fl.name, data: fr.result }; $('pfname').textContent = '已附：' + fl.name; }; fr.readAsDataURL(fl); return;
    }
    if (e.target.id === 'whySel') { const o = e.target.value === '其他'; $('why').required = o; $('whyLbl').textContent = o ? '請填寫退回原因（必填）' : '補充說明（選填）'; if (o) $('why').focus(); return; }
    if (e.target.name === 'nch') { fillNotify(e.target.value); return; }
    const fb = e.target.closest && e.target.closest('.filters');
    if (fb && e.target.dataset.f && e.target.dataset.f !== 'q') { fget(fb.dataset.fkey)[e.target.dataset.f] = e.target.value; render(); return; }
    if (!e.target.closest || !e.target.closest('#f')) return;
    if (e.target.id === 'currency') { $('rate').value = SEED.rates[e.target.value] || 1; }
    if (e.target.id === 'project' && e.target.value) { const p = SEED.projects.find(x => x.id === e.target.value); if (p) $('center').value = p.center; }
    if (e.target.name === 'region') { readForm(); const rg = e.target.value; if ((TYPES[D.type] || {}).region !== rg) D.type = ''; if (rg === 'FX' && D.currency === 'TWD') { D.currency = 'USD'; D.rate = SEED.rates.USD; } if (rg === 'TW') { D.currency = 'TWD'; D.rate = 1; } render(); return; }
    updateForm();
  });
  document.addEventListener('submit', e => { if (e.target.id === 'f') { e.preventDefault(); submit(); } if (e.target.id === 'pf') { e.preventDefault(); saveProject(); } if (e.target.dataset.pcf) { e.preventDefault(); submitClose(S.projects.find(x => x.id === e.target.dataset.pcf)); } });
  $('dlg').addEventListener('close', () => {
    if ($('dlg').returnValue === 'ok' && backId && backKind === 'projclose') {
      const p = S.projects.find(x => x.id === backId); p.status = 'approved'; p.closeBack = backText(); p.h.push([T, backBy, '退回結案申請：' + p.closeBack]);
      say(`財務 ${backBy} 退回專案「${p.name}」的結案申請：${p.closeBack}（已通知 ${p.by}）`); render();
    } else if ($('dlg').returnValue === 'ok' && backId && backKind === 'proj') {
      const p = S.projects.find(x => x.id === backId); p.status = 'back'; p.back = backText(); p.h.push([T, backBy, '退回：' + p.back]);
      say(`財務 ${backBy} 退回專案「${p.name}」：${p.back}（已通知 ${p.by}）`); render();
    } else if ($('dlg').returnValue === 'ok' && backId) {
      const c = S.claims.find(x => x.id === backId), by = backBy;
      c.back = backText(); c.h.push([T, by, '退回：' + c.back]);
      say(`${by} 退回 ${c.who} 的${c.cat}：${c.back}（補件後直接回到「${STEPS[c.step]}」）`); render();
    }
    backId = null;
  });

  $('ndlg').addEventListener('close', () => { if ($('ndlg').returnValue === 'ok' && N) sendNotify(); N = null; });

  // 從通知連結開啟：切到該關簽核者的畫面並捲到那張單。正式版這一步會先要求登入。
  function openFromLink() {
    const m = location.hash.match(/^#review-(\d+)$/); if (!m) return false;
    const c = S.claims.find(x => x.id === +m[1]); if (!c) return false;
    S.role = c.step < 4 && !c.back ? ROLE_OF_STEP[c.step] : c.who === SEED.me.name ? 'emp' : 'fin'; S.tabs = S.tabs || {}; S.tabs[S.role] = S.role === 'emp' ? 'list' : c.step < 4 && !c.back ? 'queue' : 'pay'; S.via = c.id; S.filters = {}; window.history.replaceState(null, '', location.pathname + location.search);
    render(); const el = $('claim-' + c.id); if (el) { el.classList.add('focus'); el.scrollIntoView({ block: 'center' }); }
    return true;
  }
  window.addEventListener('hashchange', openFromLink);

  S = load() || seed(); S.tabs = {}; // 開啟網站或切換角色時，一律先看到總覽
  if (!openFromLink()) render();
})();
