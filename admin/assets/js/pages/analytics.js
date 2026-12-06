import { api } from '../core/api.js';
import { register } from '../core/router.js';
import { loading, empty, esc } from '../core/util.js';
import { areaChart, multiLineChart, fmtNum } from '../core/chart.js';

register('analytics', render);

let timer = null;

// 留存队列的当前页（1 起）。放在模块级：定时刷新（60s）时保持用户所在页，
// 换统计天数时由 change 事件重置回第 1 页。
let retPage = 1;

/** 两列自适应网格（窄屏自动单列）；默认 stretch 让同行卡片等高 */
const COLS = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:16px';

function kpis(items) {
    return `<div class="stats" style="margin-bottom:0">${items.map((it, i) => `
        <div class="stat c${(i % 4) + 1}">
            <div class="label">${esc(it.label)}</div>
            <div class="value">${esc(String(it.value))}${it.unit ? `<span style="font-size:13px;font-weight:600;color:var(--text-sub);margin-left:2px">${esc(it.unit)}</span>` : ''}</div>
            ${it.extra ? `<div class="extra">${esc(it.extra)}</div>` : ''}
            ${it.icon ? `<div class="s-ico ${it.iconCls || ''}"><i class="bi ${it.icon}"></i></div>` : ''}
        </div>`).join('')}</div>`;
}

function panel(title, body, acts = '') {
    return `<section class="card" style="margin-bottom:0">
        <div class="card-head"><h3>${esc(title)}</h3>${acts ? `<div class="acts">${acts}</div>` : ''}</div>
        <div class="card-body" style="min-height:236px">${body}</div>
    </section>`;
}

function chartEmpty(icon, text, hint) {
    return `<div class="empty" style="padding:44px 16px">
        <div class="icon"><i class="bi ${icon}"></i></div>
        <div style="font-size:13px">${esc(text)}</div>
        ${hint ? `<div style="font-size:12px;color:var(--text-hint,#9aa1af);margin-top:6px">${esc(hint)}</div>` : ''}
    </div>`;
}

function pctCell(v, pct) {
    if (v === null || v === undefined) return '<span style="color:var(--text-hint,#9aa1af)">—</span>';
    const p = pct != null ? ` <span class="text-hint">${pct}%</span>` : '';
    return `${fmtNum(v)}${p}`;
}

async function load(el) {
    if (!el.isConnected) {
        if (timer) { clearInterval(timer); timer = null; }
        return;
    }
    const days = parseInt(el.querySelector('#anDays')?.value || '30', 10);
    const res = await api('analytics', { days }).catch(() => null);
    const body = el.querySelector('#anBody');
    if (!body) return;
    if (!res || res.code !== 0) {
        body.innerHTML = empty('<i class="bi bi-graph-up-arrow"></i>', res?.msg || '统计加载失败，请稍后重试');
        return;
    }
    const d = res.data || {};
    const ret = d.retention || {}, sum = ret.summary || {}, tier = d.tier || {}, rp = d.repurchase || {};

    // ---- 核心 KPI ----
    const kpi = kpis([
        { label: '队列用户', value: sum.cohorts ?? 0, unit: '', extra: `满 7 天队列均值`, icon: 'bi-people', iconCls: 'c-blue' },
        { label: 'D1 留存', value: sum.d1 ?? 0, unit: '%', icon: 'bi-calendar-check', iconCls: 'c-green' },
        { label: 'D3 留存', value: sum.d3 ?? 0, unit: '%', icon: 'bi-calendar3', iconCls: 'c-orange' },
        { label: 'D7 留存', value: sum.d7 ?? 0, unit: '%', icon: 'bi-calendar-week', iconCls: 'c-red' },
        { label: '今日活跃', value: tier.today ?? 0, icon: 'bi-lightning-charge', iconCls: 'c-blue' },
        { label: '7 天活跃', value: tier.d7 ?? 0, icon: 'bi-activity', iconCls: 'c-green' },
        { label: '30 天活跃', value: tier.d30 ?? 0, icon: 'bi-graph-up', iconCls: 'c-orange' },
        { label: '30 天沉默', value: tier.silent ?? 0, extra: `总用户 ${fmtNum(tier.total ?? 0)}`, icon: 'bi-moon-stars', iconCls: 'c-red' },
    ]);

    // ---- 留存队列表 ----
    // 队列按注册日逐天一行，近 90 天就是 90 行 —— 一次性铺开会把页面拉到几屏长，
    // 右侧的「复购率」卡片也被带着拉高。这里前端分页，默认 10 行/页。
    const cohorts = ret.list || [];
    const PAGE_SIZE = 10;
    const totalPages = Math.max(1, Math.ceil(cohorts.length / PAGE_SIZE));
    // 换天数后页码可能越界，收敛回有效范围
    if (retPage > totalPages) retPage = totalPages;

    const slice = cohorts.slice((retPage - 1) * PAGE_SIZE, retPage * PAGE_SIZE);
    const rows = slice.map(c => `
        <tr>
            <td class="mono" style="font-size:12.5px">${esc(c.date)}</td>
            <td>${fmtNum(c.total)}</td>
            <td>${pctCell(c.d1, c.d1_pct)}</td>
            <td>${pctCell(c.d3, c.d3_pct)}</td>
            <td>${pctCell(c.d7, c.d7_pct)}</td>
        </tr>`).join('');

    // 分页器：与列表页同款，但作用域在「留存队列」这一张卡内
    const pagerHtml = totalPages > 1 ? `
        <div class="pager" style="padding:10px 0 0;border-top:0">
            <span>共 <b>${cohorts.length}</b> 天，第 ${retPage}/${totalPages} 页</span>
            <div class="pages">
                ${retPage > 1 ? `<button data-ret-go="${retPage - 1}">‹</button>` : ''}
                ${(() => {
                    let out = '';
                    const start = Math.max(1, retPage - 2);
                    const end = Math.min(totalPages, start + 4);
                    for (let i = start; i <= end; i++) {
                        out += `<button class="${i === retPage ? 'on' : ''}" data-ret-go="${i}">${i}</button>`;
                    }
                    return out;
                })()}
                ${retPage < totalPages ? `<button data-ret-go="${retPage + 1}">›</button>` : ''}
            </div>
        </div>` : '';

    const retPanel = panel('留存队列', rows ? `
        <div class="table-wrap ret-table"><table>
            <thead><tr><th>注册日</th><th>新增</th><th>D1</th><th>D3</th><th>D7</th></tr></thead>
            <tbody>${rows}</tbody></table>
        </div>
        ${pagerHtml}` : chartEmpty('bi-table', '暂无数据', '注册用户后次日开始形成留存队列（未满周期显示 —）'),
        `<span class="text-hint">共 ${cohorts.length} 天</span>`);

    // ---- 逐日活跃 ----
    const dauData = (d.dau || []).map(p => ({ label: p.label, users: p.users, logins: p.logins }));
    const dauPanel = panel('逐日活跃', dauData.length
        ? multiLineChart(dauData, [
            { key: 'users', name: '活跃用户', color: 'var(--primary-strong)' },
            { key: 'logins', name: '登录次数', color: '#f59e0b' },
        ], { h: 230 })
        : chartEmpty('bi-people', '暂无活跃数据', '近 N 天内有登录行为的去重用户',),
        `<span class="text-hint">近 ${days} 天</span>`);

    // ---- 复购 ----
    const u = rp.user || {}, a = rp.agent || {};
    const repPanel = panel('复购率', `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px">
            <div>
                <div style="font-size:13px;color:var(--text-sub);margin-bottom:10px">用户 · 激活 ≥ 2 张卡</div>
                <div class="stats auto" style="margin-bottom:0">
                    <div class="stat c1"><div class="label">购买用户</div><div class="value">${fmtNum(u.buyers ?? 0)}</div></div>
                    <div class="stat c2"><div class="label">复购率</div><div class="value">${u.rate ?? 0}<span style="font-size:13px">%</span></div></div>
                    <div class="stat c3"><div class="label">仅 1 张</div><div class="value">${fmtNum(u.once ?? 0)}</div></div>
                    <div class="stat c4"><div class="label">≥ 6 张</div><div class="value">${fmtNum(u.six_plus ?? 0)}</div></div>
                </div>
            </div>
            <div>
                <div style="font-size:13px;color:var(--text-sub);margin-bottom:10px">代理商 · 充值 ≥ 2 次</div>
                <div class="stats auto" style="margin-bottom:0">
                    <div class="stat c1"><div class="label">代理数</div><div class="value">${fmtNum(a.agents ?? 0)}</div></div>
                    <div class="stat c2"><div class="label">复充率</div><div class="value">${a.rate ?? 0}<span style="font-size:13px">%</span></div></div>
                    <div class="stat c3"><div class="label">仅 1 次</div><div class="value">${fmtNum(a.once ?? 0)}</div></div>
                    <div class="stat c4"><div class="label">≥ 5 次</div><div class="value">${fmtNum(a.five_plus ?? 0)}</div></div>
                </div>
            </div>
        </div>`);

    // ---- 代理充值走势 ----
    const rc = (d.recharge_trend || []).map(p => ({ label: p.label, value: p.count }));
    const rcPanel = panel('代理充值走势', rc.length
        ? areaChart(rc, { color: '#10b981', fill: 'rgba(16,185,129,.14)', h: 230 })
        : chartEmpty('bi-cash-stack', '暂无充值数据', '近 ' + days + ' 天代理充值次数'),
        `<span class="text-hint">近 ${days} 天</span>`);

    // 布局：图类在上（逐日活跃 / 代理充值走势），表与指标在下（留存队列 / 复购率）
    body.innerHTML = `
        ${kpi}
        <div style="${COLS};margin-top:16px">${dauPanel}${rcPanel}</div>
        <div style="${COLS};margin-top:16px">${repPanel}${retPanel}</div>`;

    // 留存队列翻页：只重绘这一张卡，不重跑接口
    body.querySelectorAll('[data-ret-go]').forEach(btn => {
        btn.addEventListener('click', () => {
            retPage = parseInt(btn.dataset.retGo, 10) || 1;
            load(el);
        });
    });
}

async function render() {
    const el = document.getElementById('content');
    if (!el) return;
    el.innerHTML = `
    <div class="toolbar" style="justify-content:space-between;margin-bottom:16px">
        <div class="toolbar" style="gap:10px;align-items:center">
            <select id="anDays" title="统计天数">
                ${[30, 14, 7, 60, 90].map(n => `<option value="${n}" ${n === 30 ? 'selected' : ''}>近 ${n} 天</option>`).join('')}
            </select>
        </div>
    </div>
    <div id="anBody">${loading('正在加载留存复购统计…')}</div>`;

    el.querySelector('#anDays').addEventListener('change', () => {
        retPage = 1;          // 换统计范围后回到第一页
        load(el);
    });
    await load(el);
    if (timer) clearInterval(timer);
    timer = setInterval(() => load(el), 60000);
}