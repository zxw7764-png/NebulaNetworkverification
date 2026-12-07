/**
 * 防护配置后台页面（§37-§45）
 * ------------------------------------------------------------------
 * 2026-12-06 整合：安全事件 / 风险会话 / 风险设备 原本是三个独立子页，
 * 内容高度相关（都围绕「谁在作弊」），拆开看要来回切菜单。现在合并成
 * 「防护总览」页内的三个 tab，顶部共用一条概览数字；「防护策略」保持独立
 * （它是配置而不是监控）。
 *
 * 旧页面 id（rt_event_list / rt_risk_sessions / rt_risk_devices）仍然注册，
 * 直接跳转时会自动落到对应 tab —— 外部收藏的旧链接不会失效。
 */
import { api } from '../core/api.js';
import { register, PAGE_DESC } from '../core/router.js';
import { loading, esc, tag, empty, ts2str } from '../core/util.js';
import { pageState } from '../core/state.js';
import { avatar, dotag, codePill, relTime, summaryBar } from '../core/cells.js';
import { toast, confirmBox, openModal, closeModal, pager, bindPager, createSelection, checkAllBox, rowCheckBox } from '../core/ui.js';

// 统一入口：rt_security（菜单）/ rt_overview（默认 tab）
register('rt_security', () => renderShell('overview'));
register('rt_overview', () => renderShell('overview'));
register('rt_event_list', () => renderShell('events'));
register('rt_risk_sessions', () => renderShell('sessions'));
register('rt_risk_devices', () => renderShell('devices'));
register('rt_policy_list', renderPolicyList);

/** 当前 tab（overview / events / sessions / devices），切 tab 时保留 */
let rtTab = 'overview';

const EVENT_TYPES = [
    'CODE_INTEGRITY_FAIL', 'CODE_PATCH', 'GUARDED_CODE_FAIL',
    'MANUAL_MAP', 'MODULE_INJECTION', 'MODULE_TAMPER', 'ABNORMAL_MODULE',
    'INLINE_HOOK', 'ABNORMAL_EXECUTABLE_MEMORY', 'MEMORY_REGION_TAMPER', 'CRITICAL_DATA_TAMPER',
    'DEBUGGER_DETECTED', 'HARDWARE_BREAKPOINT', 'DEBUG_TOOL_RISK',
    'PROCESS_ACCESS_RISK',
    'WATCHDOG_FAILURE', 'PROTECTION_DISABLED', 'PROTECTION_DEGRADED', 'RUNTIME_POLICY_INVALID',
];

// 事件类型中文映射
const EVENT_TYPE_LABELS = {
    CODE_INTEGRITY_FAIL: '代码完整性校验失败',
    CODE_PATCH: '代码补丁',
    GUARDED_CODE_FAIL: '守护代码失败',
    MANUAL_MAP: '手动映射',
    MODULE_INJECTION: '模块注入',
    MODULE_TAMPER: '模块篡改',
    ABNORMAL_MODULE: '异常模块',
    INLINE_HOOK: '内联钩子',
    ABNORMAL_EXECUTABLE_MEMORY: '异常可执行内存',
    MEMORY_REGION_TAMPER: '内存区域篡改',
    CRITICAL_DATA_TAMPER: '关键数据篡改',
    DEBUGGER_DETECTED: '检测到调试器',
    HARDWARE_BREAKPOINT: '硬件断点',
    DEBUG_TOOL_RISK: '调试工具风险',
    PROCESS_ACCESS_RISK: '进程访问风险',
    WATCHDOG_FAILURE: '看门狗失效',
    PROTECTION_DISABLED: '防护已禁用',
    PROTECTION_DEGRADED: '防护降级',
    RUNTIME_POLICY_INVALID: '运行时策略无效',
};

function eventLabel(type) {
    return EVENT_TYPE_LABELS[type] || type;
}

// 处理动作中文映射
const ACTION_LABELS = {
    REPORT: '仅上报',
    TERMINATE: '终止进程',
    REVOKE_SESSION: '吊销会话',
};

function actionLabel(action) {
    return ACTION_LABELS[action] || action || '';
}

// ============================================================
// 0. 统一外壳：页头 + 概览条 + 页内 tab
// ============================================================
const RT_TABS = [
    { id: 'overview', name: '防护概览', icon: 'bi-speedometer2' },
    { id: 'events',   name: '安全事件', icon: 'bi-list-check' },
    { id: 'sessions', name: '风险会话', icon: 'bi-exclamation-octagon' },
    { id: 'devices',  name: '风险设备', icon: 'bi-pc-display' },
];

/**
 * 渲染外壳并把某个 tab 的内容塞进 #rtBody。
 * 各 tab 的渲染函数（renderOverview / renderEventList / ...）只负责写 #rtBody，
 * 不再自己画卡片头和页头 —— 三层嵌套标题是上一版最难读的地方。
 */
async function renderShell(tab) {
    if (tab) rtTab = tab;
    const c = document.getElementById('content');
    c.innerHTML = loading();

    // 概览数字：一次拉取，四个 tab 共用（避免切 tab 时数字跳变）
    const ov = await api('rt_overview', {}, true).catch(() => null);
    const st = (ov && ov.code === 0) ? (ov.data.stats || {}) : {};

    const sum = summaryBar([
        { label: '今日事件', value: st.events_today || 0, icon: 'bi-shield-exclamation', color: 'blue' },
        { label: '严重', value: st.critical_today || 0, icon: 'bi-x-octagon', color: 'red' },
        { label: '高危', value: st.high_today || 0, icon: 'bi-exclamation-triangle', color: 'orange' },
        { label: '中危', value: st.medium_today || 0, icon: 'bi-info-circle', color: 'yellow' },
        { label: '阻断会话', value: st.blocked_sessions || 0, icon: 'bi-slash-circle', color: 'purple' },
    ]);

    c.innerHTML = `
    <div class="page-head" data-manual="1">
        <div>
            <h1><i class="bi bi-shield-check"></i>防护中心</h1>
            <p>${PAGE_DESC.rt_security || ''}</p>
        </div>
        <div class="ph-acts">
            <button class="btn ghost" id="rtRefresh"><i class="bi bi-arrow-clockwise"></i>刷新</button>
        </div>
    </div>

    ${sum}

    <div class="tabs" id="rtTabs">
        ${RT_TABS.map(t => `<button data-rt-tab="${t.id}"${t.id === rtTab ? ' class="on"' : ''}>
            <i class="bi ${t.icon}" style="margin-right:5px;font-size:12px"></i>${t.name}
        </button>`).join('')}
    </div>

    <div id="rtBody">${loading()}</div>`;

    c.querySelectorAll('[data-rt-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const id = btn.dataset.rtTab;
            if (id === rtTab) return;
            rtTab = id;
            c.querySelectorAll('[data-rt-tab]').forEach(b => b.classList.toggle('on', b.dataset.rtTab === id));
            renderTab();
        });
    });
    document.getElementById('rtRefresh').addEventListener('click', () => renderShell(rtTab));

    await renderTab();
}

/** 把当前 tab 渲染进 #rtBody */
async function renderTab() {
    const body = document.getElementById('rtBody');
    if (!body) return;
    if (rtTab === 'events') return renderEventList(body);
    if (rtTab === 'sessions') return renderRiskSessions(body);
    if (rtTab === 'devices') return renderRiskDevices(body);
    return renderOverview(body);
}

// ============================================================
// 1. 概览（§38）
// ============================================================
async function renderOverview(body) {
    const c = body || document.getElementById('rtBody');
    c.innerHTML = loading();

    const res = await api('rt_overview', {}, true);
    if (res.code !== 0) {
        c.innerHTML = `<div class="card"><div class="card-body" style="padding:24px;color:#ef4444">加载失败：${esc(res.msg || '未知错误')}</div></div>`;
        return;
    }

    const s = res.data.stats || {};
    const dist = res.data.type_distribution || [];
    const recent = res.data.recent_events || [];

    const distRows = dist.map(d => `<tr><td><b>${esc(eventLabel(d.event_type))}</b></td><td>${d.cnt}</td></tr>`).join('');

    const recentRows = recent.map(e => `
        <tr style="cursor:pointer" data-event-id="${e.id}">
            <td>${e.id}</td>
            <td>${riskTag(e.risk_level)}</td>
            <td><b>${esc(eventLabel(e.event_type))}</b></td>
            <td>${e.risk_score}</td>
            <td style="font-family:monospace;font-size:12px">${esc(e.session_id ? String(e.session_id).substr(0, 16) + '...' : '-')}</td>
            <td>${ts2str(e.created_at)}</td>
        </tr>`).join('');

    // 顶部概览条已经显示同一批数字（今日/严重/高危/中危/阻断），
    // 这里不再重复画统计卡，直接进分布 + 最近事件，避免一屏两组一样的数。
    // 两张卡等高：网格子项拉伸 + 卡片内部纵向 flex，让空态在剩余空间里居中。
    // 此前两张卡各自按内容高度撑开，右侧「最近事件」列多一行表头就比左边高，
    // 底部对不齐（截图反馈的问题）。
    c.innerHTML = `
    <div class="rt-pair">
        <div class="card">
            <div class="card-head"><h3><i class="bi bi-pie-chart"></i> 事件类型分布</h3></div>
            <div class="table-wrap">
                ${distRows ? `<table><thead><tr><th>事件类型</th><th>数量</th></tr></thead><tbody>${distRows}</tbody></table>` : empty('<i class="bi bi-inbox"></i>', '今日暂无安全事件')}
            </div>
        </div>
        <div class="card">
            <div class="card-head"><h3><i class="bi bi-clock-history"></i> 最近事件</h3></div>
            <div class="table-wrap">
                ${recentRows ? `<table><thead><tr><th>ID</th><th>等级</th><th>类型</th><th>分数</th><th>会话</th><th>时间</th></tr></thead><tbody>${recentRows}</tbody></table>` : empty('<i class="bi bi-inbox"></i>', '今日暂无安全事件')}
            </div>
        </div>
    </div>`;

    c.querySelectorAll('tr[data-event-id]').forEach(tr => {
        tr.addEventListener('click', () => showEventDetail(parseInt(tr.dataset.eventId)));
    });
}

// ============================================================
// 2. 安全事件（§39 §40）
// ============================================================
let evSel = null;   // createSelection 实例（每次渲染重建）
let rsSel = null;   // 风险会话
let rdSel = null;   // 风险设备

/**
 * 风险会话 / 风险设备共用的批量处置。
 * 后端按 scope 决定 ids 是会话 id 还是设备 id，再从中取出 IP / 机器码 / 用户。
 */
const RISK_OP_META = {
    ban_ip:      ['封禁 IP',   true],
    ban_device:  ['拉黑设备', true],
    kick:        ['踢下线',   false],
    freeze_user: ['冻结用户', true],   // 冻结同样可限时（到期自动解冻）
    ban_user:    ['封禁用户', true],
    unblock:     ['解除风险', false],
};

async function runRiskBatch(scope, ids, op, duration) {
    const meta = RISK_OP_META[op] || [op, false];
    const [label, timed] = meta;
    const dur = parseInt(duration || '0', 10);

    let tip = `确定对选中的 ${ids.length} 条记录执行「${label}」？`;
    if (timed) {
        tip += dur > 0 ? `\n时长：${dur} 天` : '\n时长：永久';
    }
    if (op === 'ban_ip') {
        tip += '\n\n注意：封禁 IP 会同时踢掉该 IP 上的所有在线会话，内网 / 回环地址会被跳过。';
    }

    confirmBox(label, tip, async () => {
        const res = await api('rt_risk_batch', {
            scope, ids, op,
            duration: timed ? dur : 0,
            unit: 'day',
        });
        if (res.code === 0) {
            toast(res.msg || '已执行', 'ok');
            if (scope === 'session' && rsSel) rsSel.clear();
            if (scope === 'device' && rdSel) rdSel.clear();
            renderTab();
        }
    });
}

async function renderEventList(body) {
    const c = body || document.getElementById('rtBody') || document.getElementById('content');
    const ps = pageState('rt_event_list', { page: 1, size: 20, event_type: '', risk_level: '', handled: '', kw: '' });
    c.innerHTML = loading();

    const res = await api('rt_event_list', {
        page: ps.page, size: ps.size,
        event_type: ps.event_type, risk_level: ps.risk_level, handled: ps.handled,
    }, true);

    if (res.code !== 0) {
        c.innerHTML = `<div class="card"><div class="card-body" style="padding:24px;color:#ef4444">加载失败：${esc(res.msg || '未知错误')}</div></div>`;
        return;
    }

    const rows = res.data.list || [];

    const rowsHtml = rows.map(e => {
        const handledTag = e.handled == 1 ? dotag('已处理', 'green')
            : (e.handled == 2 ? dotag('误报', 'purple') : dotag('未处理', 'orange'));
        const flagsHex = e.violation_flags !== null && e.violation_flags !== undefined
            ? '0x' + parseInt(e.violation_flags).toString(16).toUpperCase()
            : '-';
        return `<tr style="cursor:pointer" data-event-id="${e.id}">
            ${rowCheckBox(e.id)}
            <td class="mono" style="font-size:12.5px">${e.id}</td>
            <td>${riskTag(e.risk_level)}</td>
            <td><b>${esc(eventLabel(e.event_type))}</b></td>
            <td><b style="font-variant-numeric:tabular-nums">${e.risk_score}</b></td>
            <td><span class="code-pill">${esc(flagsHex)}</span></td>
            <td>${esc(e.module_name || '-')}</td>
            <td>${codePill(e.client_ip || '-')}</td>
            <td>${handledTag}</td>
            <td style="font-size:12.5px;color:var(--text-sub)" title="${esc(ts2str(e.created_at))}">${esc(relTime(e.created_at))}</td>
        </tr>`;
    }).join('');

    c.innerHTML = `
    <div class="card">
        <div class="card-head headless">
            <div class="toolbar">
                <label for="evFilterType">类型</label>
                <select id="evFilterType">
                    <option value="">全部类型</option>
                    ${EVENT_TYPES.map(t => `<option value="${t}" ${ps.event_type === t ? 'selected' : ''}>${eventLabel(t)}</option>`).join('')}
                </select>
                <label for="evFilterLevel">等级</label>
                <select id="evFilterLevel">
                    <option value="">全部等级</option>
                    <option value="LOW" ${ps.risk_level === 'LOW' ? 'selected' : ''}>低危</option>
                    <option value="MEDIUM" ${ps.risk_level === 'MEDIUM' ? 'selected' : ''}>中危</option>
                    <option value="HIGH" ${ps.risk_level === 'HIGH' ? 'selected' : ''}>高危</option>
                    <option value="CRITICAL" ${ps.risk_level === 'CRITICAL' ? 'selected' : ''}>严重</option>
                </select>
                <label for="evFilterHandled">处理状态</label>
                <select id="evFilterHandled">
                    <option value="">全部状态</option>
                    <option value="0" ${ps.handled === '0' ? 'selected' : ''}>未处理</option>
                    <option value="1" ${ps.handled === '1' ? 'selected' : ''}>已处理</option>
                    <option value="2" ${ps.handled === '2' ? 'selected' : ''}>误报</option>
                </select>
                <span class="tb-sp"></span>
                <span id="evBulkBox" hidden class="bulk-inline" data-count="0">
                    <select id="evBulkOp">
                        <option value="handled">标记已处理</option>
                        <option value="false_positive">标记误报</option>
                    </select>
                    <button class="btn" id="evBulkRun">执行</button>
                </span>
                <button class="btn" id="evSearch"><i class="bi bi-search"></i>筛选</button>
                <button class="btn ghost" id="evReset">重置</button>
            </div>
        </div>
        <div class="table-wrap">
            ${rowsHtml ? `<table>
                <thead><tr>
                    ${checkAllBox()}
                    <th>ID</th><th>等级</th><th>事件类型</th><th>分数</th><th>标记位</th><th>模块</th><th>IP</th><th>状态</th><th>时间</th>
                </tr></thead>
                <tbody>${rowsHtml}</tbody>
            </table>` : empty('<i class="bi bi-inbox"></i>', '没有匹配的安全事件')}
        </div>
        ${pager(res.data.total, res.data.page, res.data.size)}
    </div>`;

    document.getElementById('evSearch')?.addEventListener('click', () => {
        ps.event_type = document.getElementById('evFilterType').value;
        ps.risk_level = document.getElementById('evFilterLevel').value;
        ps.handled = document.getElementById('evFilterHandled').value;
        ps.page = 1;
        renderTab();
    });
    document.getElementById('evReset')?.addEventListener('click', () => {
        ps.event_type = '';
        ps.risk_level = '';
        ps.handled = '';
        ps.page = 1;
        renderTab();
    });

    bindPager(c, p => { ps.page = p; renderTab(); });

    c.querySelectorAll('tr[data-event-id]').forEach(tr => {
        tr.addEventListener('click', () => showEventDetail(parseInt(tr.dataset.eventId)));
    });
    // 勾选框点击不要冒泡到行（否则会弹出事件详情）
    c.querySelectorAll('.col-check input').forEach(cb => {
        cb.addEventListener('click', e => e.stopPropagation());
    });

    // ---- 批量操作（与其他页面同款：选中后在工具栏出现批量框） ----
    evSel = createSelection({ root: c, allIds: rows.map(e => e.id), onChange: ids => {
        const box = document.getElementById('evBulkBox');
        if (box) { box.hidden = ids.length === 0; box.dataset.count = String(ids.length); }
    }});
    document.getElementById('evBulkRun')?.addEventListener('click', () => {
        const ids = evSel ? evSel.ids() : [];
        if (!ids.length) return toast('请先勾选事件', 'warn');
        const op = document.getElementById('evBulkOp').value;
        batchMarkEvents(ids, op === 'handled' ? 1 : 2);
    });
}

async function showEventDetail(eventId) {
    const res = await api('rt_event_detail', { id: eventId }, true);
    if (res.code !== 0) { toast(res.msg || '加载失败', 'err'); return; }

    const e = res.data.event;
    const handledTag = e.handled == 1 ? tag('已处理', 'ok') : (e.handled == 2 ? tag('误报', 'purple') : tag('未处理', 'warn'));

    let detailHtml = '';
    if (e.event_detail) {
        try {
            const d = typeof e.event_detail === 'string' ? JSON.parse(e.event_detail) : e.event_detail;
            detailHtml = Object.entries(d).map(([k, v]) =>
                `<div style="display:flex;padding:4px 0;border-bottom:1px solid var(--border)"><b style="width:140px;color:var(--text-faint)">${esc(k)}</b><span style="flex:1">${esc(String(v))}</span></div>`
            ).join('');
        } catch (err) {
            detailHtml = '<pre style="white-space:pre-wrap">' + esc(String(e.event_detail)) + '</pre>';
        }
    }

    const rows = [
        ['事件ID', e.id],
        ['事件类型', '<b>' + esc(eventLabel(e.event_type)) + '</b>'],
        ['风险等级', riskTag(e.risk_level)],
        ['风险分数', e.risk_score],
        ['SDK版本', esc(e.sdk_version || '-')],
        ['处理状态', handledTag],
        ['会话', esc(e.session_id ? String(e.session_id).substr(0, 24) + '...' : '-')],
        ['设备ID', e.device_id || '-'],
        ['客户端IP', esc(e.client_ip || '-')],
        ['处理动作', tag(actionLabel(e.action_taken) || '-', 'gray')],
        ['客户端时间', ts2str(e.client_time)],
        ['服务器时间', ts2str(e.server_time)],
        ['持续标记', e.sticky ? tag('是', 'danger') : tag('否', 'ok')],
        ['模块名', esc(e.module_name || '-')],
    ];

    const detailGrid = rows.map(([label, val]) =>
        `<div style="display:flex;align-items:center;padding:5px 0;border-bottom:1px solid var(--border)"><b style="width:120px;color:var(--text-faint);font-size:13px">${esc(label)}</b><span style="flex:1;font-size:13px">${val}</span></div>`
    ).join('');

    const body = `
        <div style="max-width:560px">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 20px">${detailGrid}</div>
            ${detailHtml ? `<div style="margin-top:12px"><div style="font-size:13px;font-weight:600;margin-bottom:8px;color:var(--text-faint)"><i class="bi bi-info-circle"></i> 诊断详情</div>${detailHtml}</div>` : ''}
        </div>`;

    const buttons = [];
    if (e.handled != 1) buttons.push({ text: '标记已处理', cls: '', act: () => markEvent(e.id, 1) });
    if (e.handled != 2) buttons.push({ text: '标记误报', cls: 'ghost', act: () => markEvent(e.id, 2) });
    buttons.push({ text: '关闭', cls: 'ghost', act: closeModal });

    openModal('安全事件详情 #' + e.id, body, buttons, 'wide');
}

async function markEvent(id, status) {
    const res = await api('rt_event_handle', { id, status });
    if (res.code === 0) {
        toast(status === 1 ? '已标记为已处理' : '已标记为误报', 'ok');
        closeModal();
        renderTab();
    }
}

async function batchMarkEvents(ids, status) {
    if (!ids.length) { toast('请先勾选事件', 'warn'); return; }
    const label = status === 1 ? '标记为已处理' : '标记为误报';
    confirmBox('批量' + label, '确定将选中的 ' + ids.length + ' 条事件' + label + '？', async () => {
        const res = await api('rt_event_batch', { ids, status });
        if (res.code === 0) {
            toast('已' + label + ' ' + (res.data.affected || 0) + ' 条', 'ok');
            if (evSel) evSel.clear();
            renderTab();
        }
    });
}

// ============================================================
// 3. 风险会话
// ============================================================
async function renderRiskSessions(body) {
    const c = body || document.getElementById('rtBody') || document.getElementById('content');
    const ps = pageState('rt_risk_sessions', { page: 1, size: 20, level: '', status: '' });
    c.innerHTML = loading();

    const res = await api('rt_risk_sessions', {
        page: ps.page, size: ps.size, level: ps.level, status: ps.status,
    }, true);
    if (res.code !== 0) {
        c.innerHTML = `<div class="card"><div class="card-body" style="padding:24px;color:#ef4444">加载失败：${esc(res.msg || '未知错误')}</div></div>`;
        return;
    }

    const total = res.data.total || 0;
    const rows = res.data.list || [];

    const rowsHtml = rows.map(s => {
        const stTag = s.rt_status === 'BLOCKED' ? dotag('已阻断', 'red') : dotag('风险', 'orange');
        return `<tr>
            ${rowCheckBox(s.id)}
            <td class="mono" style="font-size:12.5px">${s.id}</td>
            <td>${stTag}</td>
            <td>${riskTag(s.rt_risk_level)}</td>
            <td><b style="font-variant-numeric:tabular-nums">${s.rt_risk_score}</b></td>
            <td>
                <span class="u-cell">${avatar(s.username)}
                    <b class="u-name">${esc(s.username || '-')}</b>
                </span>
            </td>
            <td>${codePill(s.token ? String(s.token).substr(0, 20) + '…' : '-', s.token || '')}</td>
            <td>${codePill(s.machine_id ? String(s.machine_id).substr(0, 20) + '…' : '-', s.machine_id || '')}</td>
            <td>${codePill(s.ip || '-')}</td>
            <td style="font-size:12.5px;color:var(--text-sub)" title="${esc(ts2str(s.last_active))}">${esc(relTime(s.last_active))}</td>
            <td class="act-links">${s.rt_status === 'BLOCKED'
                ? `<button class="link-btn" data-unblock-session="${esc(s.token)}">解除阻断</button>`
                : '<span style="color:var(--text-disabled)">—</span>'}</td>
        </tr>`;
    }).join('');

    c.innerHTML = `
    <div class="card">
        <div class="card-head headless">
            <div class="toolbar">
                <label for="rsLevel">风险等级</label>
                <select id="rsLevel">
                    <option value="">全部等级</option>
                    <option value="CRITICAL" ${ps.level === 'CRITICAL' ? 'selected' : ''}>严重</option>
                    <option value="HIGH" ${ps.level === 'HIGH' ? 'selected' : ''}>高危</option>
                    <option value="MEDIUM" ${ps.level === 'MEDIUM' ? 'selected' : ''}>中危</option>
                    <option value="LOW" ${ps.level === 'LOW' ? 'selected' : ''}>低危</option>
                </select>
                <label for="rsStatus">状态</label>
                <select id="rsStatus">
                    <option value="">全部</option>
                    <option value="BLOCKED" ${ps.status === 'BLOCKED' ? 'selected' : ''}>已阻断</option>
                    <option value="RISK" ${ps.status === 'RISK' ? 'selected' : ''}>风险（未阻断）</option>
                </select>
                <span class="tb-sp"></span>
                <span style="font-size:12.5px;color:var(--text-faint)">共 <b>${total}</b> 条</span>
                <span id="rsBulkBox" hidden class="bulk-inline" data-count="0">
                    <select id="rsBulkOp">
                        <option value="ban_ip">封禁 IP</option>
                        <option value="ban_device">拉黑设备</option>
                        <option value="kick">踢下线</option>
                        <option value="freeze_user">冻结用户</option>
                        <option value="ban_user">封禁用户</option>
                        <option value="unblock">解除风险</option>
                    </select>
                    <select id="rsBulkDur" class="dur-sel">
                        <option value="0">永久</option>
                        <option value="1">1 天</option>
                        <option value="3">3 天</option>
                        <option value="7" selected>7 天</option>
                        <option value="30">30 天</option>
                    </select>
                    <button class="btn" id="rsBulkRun">执行</button>
                </span>
                <button class="btn" id="rsSearch">筛选</button>
                <button class="btn ghost" id="rsReset">重置</button>
            </div>
        </div>
        <div class="table-wrap">
            ${rowsHtml ? `<table>
                <thead><tr>${checkAllBox()}<th>ID</th><th>状态</th><th>等级</th><th>分数</th><th>用户</th><th>令牌</th><th>设备</th><th>IP</th><th>最后活跃</th><th>操作</th></tr></thead>
                <tbody>${rowsHtml}</tbody>
            </table>` : empty('<i class="bi bi-check-circle"></i>', '当前没有风险会话')}
        </div>
        ${pager(total, res.data.page, ps.size)}
    </div>`;

    document.getElementById('rsSearch')?.addEventListener('click', () => {
        ps.level = document.getElementById('rsLevel').value;
        ps.status = document.getElementById('rsStatus').value;
        ps.page = 1;
        renderTab();
    });
    document.getElementById('rsReset')?.addEventListener('click', () => {
        ps.level = '';
        ps.status = '';
        ps.page = 1;
        renderTab();
    });

    bindPager(c, p => { ps.page = p; renderTab(); });

    // ---- 批量处置：勾选后在工具栏出现动作框（与设备页同款交互） ----
    rsSel = createSelection({ root: c, allIds: rows.map(x => x.id), onChange: ids => {
        const box = document.getElementById('rsBulkBox');
        if (box) { box.hidden = ids.length === 0; box.dataset.count = String(ids.length); }
    }});
    document.getElementById('rsBulkRun')?.addEventListener('click', () => {
        const ids = rsSel ? rsSel.ids() : [];
        if (!ids.length) return toast('请先勾选会话', 'warn');
        runRiskBatch('session', ids, document.getElementById('rsBulkOp').value,
            document.getElementById('rsBulkDur').value);
    });

    c.querySelectorAll('[data-unblock-session]').forEach(btn => {
        btn.addEventListener('click', () => {
            const token = btn.dataset.unblockSession;
            confirmBox('解除会话阻断', '确定将该会话恢复为正常状态？', async () => {
                // 参数名用 session_token：body 里叫 token 会被入口当成管理员令牌（导致登出）
                const res = await api('rt_session_unblock', { session_token: token });
                if (res.code === 0) { toast('已解除阻断', 'ok'); renderTab(); }
            });
        });
    });
}

// ============================================================
// 4. 风险设备
// ============================================================
async function renderRiskDevices(body) {
    const c = body || document.getElementById('rtBody') || document.getElementById('content');
    const ps = pageState('rt_risk_devices', { page: 1, size: 20, level: '' });
    c.innerHTML = loading();

    const res = await api('rt_risk_devices', { page: ps.page, size: ps.size, level: ps.level }, true);
    if (res.code !== 0) {
        c.innerHTML = `<div class="card"><div class="card-body" style="padding:24px;color:#ef4444">加载失败：${esc(res.msg || '未知错误')}</div></div>`;
        return;
    }

    const total = res.data.total || 0;
    const rows = res.data.list || [];

    const rowsHtml = rows.map(d => `<tr>
        ${rowCheckBox(d.device_id)}
        <td class="mono" style="font-size:12.5px">${d.device_id}</td>
        <td>${riskTag(d.rt_risk_level)}</td>
        <td><b style="font-variant-numeric:tabular-nums">${d.rt_risk_score}</b></td>
        <td><b style="font-variant-numeric:tabular-nums">${d.total_events || 0}</b></td>
        <td>${d.critical_events > 0 ? dotag(String(d.critical_events), 'red') : '<span style="color:var(--text-faint)">0</span>'}</td>
        <td>${d.high_events > 0 ? dotag(String(d.high_events), 'orange') : '<span style="color:var(--text-faint)">0</span>'}</td>
        <td>
            <span class="u-cell">${avatar(d.username)}
                <b class="u-name">${esc(d.username || '-')}</b>
            </span>
        </td>
        <td>${codePill(d.machine_id ? String(d.machine_id).substr(0, 24) + '…' : '-', d.machine_id || '')}</td>
        <td>${esc(d.device_name || '-')}</td>
        <td style="font-size:12.5px;color:var(--text-sub)" title="${esc(ts2str(d.last_event_at))}">${esc(relTime(d.last_event_at))}</td>
        <td class="act-links">
            <button class="link-btn" data-unblock-device="${d.device_id}">重置风险</button>
        </td>
    </tr>`).join('');

    c.innerHTML = `
    <div class="card">
        <div class="card-head headless">
            <div class="toolbar">
                <label for="rdLevel">风险等级</label>
                <select id="rdLevel">
                    <option value="">全部等级</option>
                    <option value="CRITICAL" ${ps.level === 'CRITICAL' ? 'selected' : ''}>严重</option>
                    <option value="HIGH" ${ps.level === 'HIGH' ? 'selected' : ''}>高危</option>
                    <option value="MEDIUM" ${ps.level === 'MEDIUM' ? 'selected' : ''}>中危</option>
                    <option value="LOW" ${ps.level === 'LOW' ? 'selected' : ''}>低危</option>
                </select>
                <span class="tb-sp"></span>
                <span style="font-size:12.5px;color:var(--text-faint)">共 <b>${total}</b> 条</span>
                <span id="rdBulkBox" hidden class="bulk-inline" data-count="0">
                    <select id="rdBulkOp">
                        <option value="ban_ip">封禁 IP</option>
                        <option value="ban_device">拉黑设备</option>
                        <option value="kick">踢下线</option>
                        <option value="freeze_user">冻结用户</option>
                        <option value="ban_user">封禁用户</option>
                        <option value="unblock">重置风险</option>
                    </select>
                    <select id="rdBulkDur" class="dur-sel">
                        <option value="0">永久</option>
                        <option value="1">1 天</option>
                        <option value="3">3 天</option>
                        <option value="7" selected>7 天</option>
                        <option value="30">30 天</option>
                    </select>
                    <button class="btn" id="rdBulkRun">执行</button>
                </span>
                <button class="btn" id="rdSearch">筛选</button>
                <button class="btn ghost" id="rdReset">重置</button>
            </div>
        </div>
        <div style="padding:10px 22px;color:var(--text-faint);font-size:12.5px;line-height:1.8;border-bottom:1px solid var(--border-soft)">
            <i class="bi bi-info-circle"></i>
            按设备聚合统计运行时防护违规事件，同一设备反复出现违规说明长期信誉存在问题。
            <b>不建议</b>因为单次低可信事件（如进程访问风险）就封禁设备。
        </div>
        <div class="table-wrap">
            ${rowsHtml ? `<table>
                <thead><tr>${checkAllBox()}<th>ID</th><th>等级</th><th>分数</th><th>总事件</th><th>严重</th><th>高危</th><th>用户</th><th>机器码</th><th>设备名</th><th>最后事件</th><th>操作</th></tr></thead>
                <tbody>${rowsHtml}</tbody>
            </table>` : empty('<i class="bi bi-check-circle"></i>', '当前没有风险设备')}
        </div>
        ${pager(total, res.data.page, ps.size)}
    </div>`;

    document.getElementById('rdSearch')?.addEventListener('click', () => {
        ps.level = document.getElementById('rdLevel').value;
        ps.page = 1;
        renderTab();
    });
    document.getElementById('rdReset')?.addEventListener('click', () => {
        ps.level = '';
        ps.page = 1;
        renderTab();
    });

    bindPager(c, p => { ps.page = p; renderTab(); });

    rdSel = createSelection({ root: c, allIds: rows.map(x => x.device_id), onChange: ids => {
        const box = document.getElementById('rdBulkBox');
        if (box) { box.hidden = ids.length === 0; box.dataset.count = String(ids.length); }
    }});
    document.getElementById('rdBulkRun')?.addEventListener('click', () => {
        const ids = rdSel ? rdSel.ids() : [];
        if (!ids.length) return toast('请先勾选设备', 'warn');
        runRiskBatch('device', ids, document.getElementById('rdBulkOp').value,
            document.getElementById('rdBulkDur').value);
    });

    c.querySelectorAll('[data-unblock-device]').forEach(btn => {
        btn.addEventListener('click', () => {
            const deviceId = parseInt(btn.dataset.unblockDevice);
            confirmBox('重置设备风险', '确定将该设备的运行时风险分数清零？', async () => {
                const res = await api('rt_device_unblock', { device_id: deviceId });
                if (res.code === 0) { toast('已重置设备风险', 'ok'); renderTab(); }
            });
        });
    });
}

// ============================================================
// 5. 防护策略
// ============================================================
async function renderPolicyList() {
    const c = document.getElementById('content');
    const ps = pageState('rt_policy_list', { page: 1, size: 20 });
    c.innerHTML = loading();

    const res = await api('rt_policy_list', { page: ps.page, size: ps.size }, true);
    if (res.code !== 0) {
        c.innerHTML = `<div class="card"><div class="card-body" style="padding:24px;color:#ef4444">加载失败：${esc(res.msg || '未知错误')}</div></div>`;
        return;
    }

    const total = res.data.total || 0;
    const rows = res.data.list || [];

    const lvMap = { 0: tag('关闭', 'danger'), 1: tag('基础', 'gray'), 2: tag('标准', 'ok'), 3: tag('严格', 'warn') };

    const rowsHtml = rows.map(p => `<tr style="cursor:pointer" data-policy-id="${p.id}">
        <td>${p.id}</td>
        <td><b>${esc(p.policy_name)}</b></td>
        <td>${p.software_id == 0 ? tag('全局', 'purple') : '软件#' + p.software_id}</td>
        <td>${lvMap[p.protection_level] || '-'}</td>
        <td>${p.enabled ? tag('启用', 'ok') : tag('禁用', 'danger')}</td>
        <td>v${p.policy_version}</td>
        <td>${ts2str(p.updated_at)}</td>
        <td>
            <button class="btn sm" data-edit-policy="${p.id}"><i class="bi bi-pencil"></i> 编辑</button>
            ${p.software_id != 0 ? `<button class="btn sm ghost" data-del-policy="${p.id}" style="color:#ef4444"><i class="bi bi-trash"></i></button>` : ''}
        </td>
    </tr>`).join('');

    c.innerHTML = `
    <div class="card">
        <div class="card-head">
            <h3><i class="bi bi-shield-check"></i> 防护策略</h3>
            <div class="toolbar">
                <button class="btn sm" id="rtPolicyNew"><i class="bi bi-plus-lg"></i> 新建策略</button>
            </div>
        </div>
        <div style="padding:10px 16px;font-size:12px;color:var(--text-faint);border-bottom:1px solid var(--border)">
            <i class="bi bi-info-circle"></i>
            策略按「软件专属 &gt; 全局」匹配：软件没有专属策略时回落全局策略，两者都没有时使用<b>内置默认策略（标准级全开）</b>。要关闭所有软件防护，建一条全局（作用范围=全局）等级 0 策略即可。
        </div>
        <div class="table-wrap">
            ${rowsHtml ? `<table>
                <thead><tr><th>ID</th><th>策略名</th><th>范围</th><th>防护等级</th><th>状态</th><th>版本</th><th>更新时间</th><th>操作</th></tr></thead>
                <tbody>${rowsHtml}</tbody>
            </table>` : empty('<i class="bi bi-inbox"></i>', '暂无策略，点击「新建策略」创建')}
        </div>
        ${pager(total, res.data.page, ps.size)}
    </div>`;

    bindPager(c, p => { ps.page = p; renderPolicyList(); });

    document.getElementById('rtPolicyNew')?.addEventListener('click', () => showPolicyEditor(null));
    c.querySelectorAll('[data-edit-policy]').forEach(btn => {
        btn.addEventListener('click', e => { e.stopPropagation(); showPolicyEditor(parseInt(btn.dataset.editPolicy)); });
    });
    c.querySelectorAll('[data-del-policy]').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            const id = parseInt(btn.dataset.delPolicy);
            confirmBox('删除策略', '确定删除此策略？此操作不可恢复。', async () => {
                const res = await api('rt_policy_delete', { id });
                if (res.code === 0) { toast('策略已删除', 'ok'); renderPolicyList(); }
            });
        });
    });
}

// ============================================================
// 防护等级 → 检测模块（等级即策略）
// 位定义与 lib/RuntimePolicy.php levelModuleMask() 及
// sdk nebula/protect/runtime_policy.hpp ModBit* 严格一致；
// 检测模块随防护等级整档下发，不再单独勾选。
// ============================================================
const RT_MODULES = [
    [1,   '反调试'],
    [2,   '反虚拟机/沙箱'],
    [4,   'API钩子检测'],
    [8,   '代码补丁检测'],
    [16,  '代码完整性校验'],
    [32,  '模块守卫'],
    [64,  '内存守卫'],
    [128, '进程守卫'],
    [256, '时序检测'],
    [512, '环境痕迹'],
];

const RT_LEVEL_MASK = {
    0: 0,                                       // 关闭：全不启用
    1: 1 | 2 | 16,                              // 基础
    2: 1 | 2 | 16 | 4 | 8 | 32 | 64,            // 标准
    3: 1 | 2 | 16 | 4 | 8 | 32 | 64 | 128 | 256 | 512, // 严格
};

const RT_LEVEL_HINT = {
    0: '关闭防护：不检测、不下发，客户端将真正停止全部检测与看门狗。',
    1: '基础：反调试 + 反虚拟机/沙箱 + 代码完整性校验。',
    2: '标准：基础之上增加 API钩子、代码补丁、模块守卫、内存守卫。',
    3: '严格：标准之上增加进程守卫、时序检测、环境痕迹检测。',
};

function renderLevelModules(level) {
    const mask = RT_LEVEL_MASK[level] ?? 0;
    return RT_MODULES.map(([bit, label]) => {
        const on = (mask & bit) !== 0;
        const style = on
            ? 'display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border-radius:6px;font-size:12px;background:rgba(16,185,129,.12);color:#10b981;border:1px solid rgba(16,185,129,.35)'
            : 'display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border-radius:6px;font-size:12px;background:var(--input-bg,rgba(127,127,127,.08));color:var(--text-faint);border:1px solid var(--border);opacity:.55;text-decoration:line-through';
        return `<span style="${style}"><i class="bi ${on ? 'bi-check-circle-fill' : 'bi-x-circle'}"></i>${esc(label)}</span>`;
    }).join('');
}

async function showPolicyEditor(policyId) {
    let p = null;
    if (policyId) {
        const res = await api('rt_policy_detail', { id: policyId }, true);
        if (res.code !== 0) { toast(res.msg || '加载失败', 'err'); return; }
        p = res.data.policy;
    }

    const inputStyle = 'width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:6px;background:var(--input-bg);color:var(--text);margin-top:4px;box-sizing:border-box';

    // 软件下拉选项（0=全局）
    const swRes = await api('software_list', { page: 1, size: 100 });
    const swOpts = (swRes.code === 0 ? (swRes.data.options || []) : []);
    const swSelect = `<select id="ptSwId" style="${inputStyle}">
        <option value="0" ${p?.software_id == 0 ? 'selected' : ''}>全局（所有软件）</option>
        ${swOpts.map(s => `<option value="${s.id}" ${p?.software_id == s.id ? 'selected' : ''}>${esc(s.name)} (#${s.id})</option>`).join('')}
    </select>`;

    const body = `
        <div style="max-width:620px">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 20px;margin-bottom:16px">
                <div>
                    <label style="font-size:12px;color:var(--text-faint)">策略名称</label>
                    <input id="ptName" value="${esc(p?.policy_name || '')}" style="${inputStyle}">
                </div>
                <div>
                    <label style="font-size:12px;color:var(--text-faint)">作用范围</label>
                    ${swSelect}
                    <div class="hint" style="font-size:11px;color:var(--text-faint);margin-top:4px">软件没有专属策略且无全局策略时，将使用内置默认（标准级全开）。想关闭某软件防护：给它建等级 0 策略，或建全局等级 0 策略。</div>
                </div>
                <div>
                    <label style="font-size:12px;color:var(--text-faint)">防护等级</label>
                    <select id="ptLevel" style="${inputStyle}">
                        <option value="0" ${p?.protection_level == 0 ? 'selected' : ''}>0 - 关闭</option>
                        <option value="1" ${p?.protection_level == 1 ? 'selected' : ''}>1 - 基础</option>
                        <option value="2" ${p?.protection_level == 2 ? 'selected' : ''}>2 - 标准</option>
                        <option value="3" ${p?.protection_level == 3 ? 'selected' : ''}>3 - 严格</option>
                    </select>
                </div>
                <div>
                    <label style="font-size:12px;color:var(--text-faint)">看门狗间隔(ms)</label>
                    <input id="ptWd" type="number" value="${p?.watchdog_interval_ms ?? 3000}" style="${inputStyle}">
                </div>
            </div>
            <div style="margin-bottom:16px;padding:12px 14px;border:1px solid var(--border);border-radius:8px">
                <div style="font-size:13px;font-weight:600;margin-bottom:4px"><i class="bi bi-shield-lock"></i> 本等级检测模块（随策略真实下发）</div>
                <div id="ptLevelHint" style="font-size:12px;color:var(--text-faint);margin-bottom:10px"></div>
                <div id="ptLevelModules" style="display:flex;flex-wrap:wrap;gap:6px"></div>
                <div style="font-size:12px;color:var(--text-faint);margin-top:10px;line-height:1.6">
                    检测模块由防护等级决定并随策略整档下发，不再单独勾选。
                    违规处置（弹窗/终止/上报）已并入下方中危/高危/严重三档动作；
                    看门狗开关随防护等级生效（关闭等级时客户端自动停止看门狗）。
                </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:20px">
                <div>
                    <label style="font-size:12px;color:var(--text-faint)">中危动作</label>
                    <select id="ptMedAct" style="${inputStyle}">
                        <option value="REPORT" ${p?.medium_action === 'REPORT' ? 'selected' : ''}>仅上报</option>
                        <option value="TERMINATE" ${p?.medium_action === 'TERMINATE' ? 'selected' : ''}>终止进程</option>
                        <option value="REVOKE_SESSION" ${p?.medium_action === 'REVOKE_SESSION' ? 'selected' : ''}>吊销会话</option>
                    </select>
                </div>
                <div>
                    <label style="font-size:12px;color:var(--text-faint)">高危动作</label>
                    <select id="ptHighAct" style="${inputStyle}">
                        <option value="REPORT" ${p?.high_action === 'REPORT' ? 'selected' : ''}>仅上报</option>
                        <option value="TERMINATE" ${p?.high_action === 'TERMINATE' ? 'selected' : ''}>终止进程</option>
                        <option value="REVOKE_SESSION" ${p?.high_action === 'REVOKE_SESSION' ? 'selected' : ''}>吊销会话</option>
                    </select>
                </div>
                <div>
                    <label style="font-size:12px;color:var(--text-faint)">严重动作</label>
                    <select id="ptCritAct" style="${inputStyle}">
                        <option value="REPORT" ${p?.critical_action === 'REPORT' ? 'selected' : ''}>仅上报</option>
                        <option value="TERMINATE" ${p?.critical_action === 'TERMINATE' ? 'selected' : ''}>终止进程</option>
                        <option value="REVOKE_SESSION" ${p?.critical_action === 'REVOKE_SESSION' ? 'selected' : ''}>吊销会话</option>
                    </select>
                </div>
            </div>
        </div>`;

    const mask = openModal(policyId ? '编辑策略 #' + policyId : '新建策略', body, [
        { text: '取消', cls: 'ghost', act: closeModal },
        { text: '保存', cls: '', act: async () => {
            const data = {
                id: policyId || undefined,
                policy_name: document.getElementById('ptName').value.trim() || 'default',
                software_id: parseInt(document.getElementById('ptSwId').value) || 0,
                protection_level: parseInt(document.getElementById('ptLevel').value),
                watchdog_interval_ms: parseInt(document.getElementById('ptWd').value) || 3000,
                medium_action: document.getElementById('ptMedAct').value,
                high_action: document.getElementById('ptHighAct').value,
                critical_action: document.getElementById('ptCritAct').value,
                enabled: 1,
                status: 1,
            };
            const res = await api('rt_policy_save', data);
            if (res.code === 0) {
                toast('策略已保存', 'ok');
                closeModal();
                renderPolicyList();
            }
        }},
    ], 'wide');

    // 防护等级联动：更新说明 + 检测模块只读展示
    const syncLevelModules = () => {
        const lv = parseInt(document.getElementById('ptLevel').value) || 0;
        document.getElementById('ptLevelHint').textContent = RT_LEVEL_HINT[lv] || '';
        document.getElementById('ptLevelModules').innerHTML = renderLevelModules(lv);
    };
    document.getElementById('ptLevel').addEventListener('change', syncLevelModules);
    syncLevelModules();

    return mask;
}

// ============================================================
// 辅助
// ============================================================
function riskTag(level) {
    // 用圆点标签统一风险等级观感：严重=红、高危=橙、中危=黄、低危=灰
    const m = {
        CRITICAL: ['严重', 'red'],
        HIGH: ['高危', 'orange'],
        MEDIUM: ['中危', 'yellow'],
        LOW: ['低危', 'gray'],
    };
    const v = m[(level || '').toUpperCase()] || [level || '-', 'gray'];
    return dotag(v[0], v[1]);
}
