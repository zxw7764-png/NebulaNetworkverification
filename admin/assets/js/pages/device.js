import { api } from '../core/api.js';
import { register, PAGE_DESC } from '../core/router.js';
import { pageState } from '../core/state.js';
import { loading, empty, esc, tag, copyText } from '../core/util.js';
import { userCell, dotag, codePill, relTime } from '../core/cells.js';
import {
    openModal, closeModal, confirmBox, toast,
    pager, bindPager, createSelection, checkAllBox, rowCheckBox,
} from '../core/ui.js';

const DEFAULTS = { page: 1, size: 20, keyword: '', status: '', online: false, risk: '', fp: '' };

const rowCache = new Map();

let sel = null;

register('device_list', render);

/* ------------------------------------------------------------------
   风险标记 → 展示文案 / 颜色
   与 lib/DeviceFp.php::flagLabels() 保持一致；颜色只决定标签色调，
   「疑似虚拟机 / 机器码伪造」这类强判定用红，「多账号共用 / 组件雷同」用橙。
   ------------------------------------------------------------------ */
const RISK_META = {
    vm:             ['疑似虚拟机', 'red'],
    fp_changed:     ['机器码伪造', 'red'],
    shared_machine: ['同机多账号', 'orange'],
    multi_fp:       ['同账号多指纹', 'orange'],
    same_value:     ['组件值雷同', 'yellow'],
    low_entropy:    ['硬件信息过少', 'gray'],
};
function riskMeta(k) { return RISK_META[k] || [k, 'gray']; }

function stateCell(x) {
    if (!x.online && x.status !== 1) return dotag('已解绑', 'red');
    return x.online ? dotag('在线', 'green') : dotag('离线', 'gray');
}

/** 硬件指纹列：已上报 / 部分组件 / 未上报 三态，点开看明细 */
function fpCell(x) {
    if (!x.fp_count) {
        return `<span data-fp="${x.id}" class="fp-cell" title="客户端未上报 device_fp（老客户端或未采集硬件信息）"
            style="cursor:pointer">${dotag('未上报', 'gray')}</span>`;
    }
    const view = x.fp_components_view || [];
    const names = view.map(c => c.label).join(' · ');
    const pct = x.fp_max_score > 0 ? Math.round((x.fp_score || 0) * 100 / x.fp_max_score) : 0;
    const full = pct >= 85;
    return `<span data-fp="${x.id}" class="fp-cell" title="点击查看硬件明细：${esc(names)}（权重完整度 ${pct}%）"
        style="cursor:pointer">${dotag(full ? '已上报' : '部分组件', full ? 'green' : 'orange')}</span>`;
}

/** 风险列：无风险显示灰色「无」；多条风险只展开第一条，其余折叠成 +N */
function riskCell(x) {
    if (!x.risk || !x.risk.length) return dotag('无', 'gray');
    const [first, ...rest] = x.risk;
    const [text, color] = riskMeta(first);
    const full = x.risk_text || x.risk.map(k => riskMeta(k)[0]).join('、');
    const more = rest.length
        ? `<span class="risk-more" title="${esc(full)}">+${rest.length}</span>`
        : '';
    return `<span class="risk-cell" title="${esc(full)}">${dotag(text, color)}${more}</span>`;
}

/**
 * 告警条：一条风险汇总 + 一条未上报汇总，右侧「立即处理」直接切到对应筛选。
 * 已经处在对应筛选视图时不再显示该条 —— 否则用户点了「立即处理」，
 * 告警条还杵在上面，看起来像没生效。
 */
function alerts(d, st) {
    const out = [];
    const viewingRisk = st.risk !== '';
    const viewingNofp = st.fp === 'none';

    if (d.risk_total && !viewingRisk) {
        const chips = (d.risk_types || []).slice(0, 4).map(t =>
            `<span class="alert-chip">${esc(t.label)} <b>${t.count}</b></span>`).join('');
        out.push(`
        <div class="dev-alert warn">
            <i class="bi bi-exclamation-triangle-fill ico"></i>
            <div class="body">
                <div class="txt">检测到 <b>${d.risk_total}</b> 台设备存在指纹风险（疑似虚拟机、机器码伪造或多账号共用），
                    建议先查看指纹详情再决定是否拉黑。</div>
                ${chips ? `<div class="chips">${chips}</div>` : ''}
            </div>
            <button class="btn ghost sm alert-act" data-alert="risk">立即处理</button>
        </div>`);
    }

    if (d.nofp_total && !viewingNofp) {
        out.push(`
        <div class="dev-alert warn">
            <i class="bi bi-shield-slash-fill ico"></i>
            <div class="body">
                <div class="txt">有 <b>${d.nofp_total}</b> 台设备未上报硬件指纹（客户端未接入 device_fp），风险评分会偏低。</div>
                <div class="chips"><span class="alert-chip plain">这些设备无法使用漂移容忍与虚拟机识别，建议引导用户升级客户端</span></div>
            </div>
            <button class="btn ghost sm alert-act" data-alert="nofp">立即处理</button>
        </div>`);
    }

    return out.length ? `<div class="dev-alerts">${out.join('')}</div>` : '';
}

async function render() {
    const st = pageState('device_list', DEFAULTS);
    const c = document.getElementById('content');
    c.innerHTML = loading();

    const res = await api('device_list', st);
    if (res.code !== 0) return;
    const d = res.data;

    rowCache.clear();
    d.list.forEach(x => rowCache.set(x.id, x));

    const rows = d.list.map(x => `
        <tr>
            ${rowCheckBox(x.id)}
            <td class="mono" style="font-size:12.5px">${x.id}</td>
            <td class="mono" style="font-size:12.5px">${x.user_id}</td>
            <td>${userCell(x.username, x.nickname && x.nickname !== x.username ? x.nickname : '')}</td>
            <td>${codePill(x.machine_id)}</td>
            <td>${esc(x.device_name || '-')}</td>
            <td>${codePill(x.ip || '-')}</td>
            <td>${stateCell(x)}</td>
            <td>${fpCell(x)}</td>
            <td>${riskCell(x)}</td>
            <td style="font-size:12.5px;color:var(--text-sub)">${esc(relTime(x.last_seen_ts))}</td>
            <td class="act-links">
                <button class="link-btn" data-act="fp" data-id="${x.id}">指纹</button>
                ${x.status === 1 ? `<button class="link-btn" data-act="unbind" data-id="${x.id}">解绑</button>` : ''}
                <button class="link-btn danger" data-act="ban" data-id="${x.id}">拉黑</button>
            </td>
        </tr>`).join('');

    const riskOpts = [
        ['vm', '仅虚拟环境'],
        ['any', '仅有风险标记'],
        ['shared_machine', '同一机器多账号'],
        ['multi_fp', '同账号多指纹'],
        ['fp_changed', '机器码疑似伪造'],
        ['same_value', '组件值雷同'],
    ].map(([v, t]) => `<option value="${v}" ${st.risk === v ? 'selected' : ''}>${t}</option>`).join('');

    c.innerHTML = `
    <div class="page-head" data-manual="1">
        <div>
            <h1><i class="bi bi-pc-display"></i>设备列表</h1>
            <p>${PAGE_DESC.device_list || ''}</p>
        </div>
        <div class="ph-acts">
            <span id="dBulkBox" hidden class="bulk-inline" data-count="0">
                <select id="dBulkOp">
                    <option value="unbind">批量解绑</option>
                    <option value="ban">批量拉黑机器码</option>
                    <option value="delete">批量删除记录</option>
                </select>
                <button class="btn" id="dBulkRun">执行</button>
            </span>
            <button class="btn ghost" id="dGc"><i class="bi bi-eraser"></i>清理离线设备</button>
        </div>
    </div>

    ${alerts(d, st)}

    <div class="card">
        <div class="card-head headless">
            <div class="toolbar">
                <label for="dKw">关键词</label>
                <input id="dKw" placeholder="搜索机器码 / 用户名 / IP" value="${esc(st.keyword)}">
                <label for="dStatus">状态</label>
                <select id="dStatus">
                    <option value="">全部状态</option>
                    <option value="1" ${st.status === '1' ? 'selected' : ''}>正常</option>
                    <option value="0" ${st.status === '0' ? 'selected' : ''}>已解绑</option>
                </select>
                <label for="dRisk">风险</label>
                <select id="dRisk">
                    <option value="">全部风险</option>
                    ${riskOpts}
                </select>
                <label for="dFp">指纹</label>
                <select id="dFp">
                    <option value="">全部指纹</option>
                    <option value="full" ${st.fp === 'full' ? 'selected' : ''}>已完整上报</option>
                    <option value="partial" ${st.fp === 'partial' ? 'selected' : ''}>仅部分组件</option>
                    <option value="none" ${st.fp === 'none' ? 'selected' : ''}>未上报指纹</option>
                </select>
                <label class="chk" for="dOnline">
                    <input type="checkbox" id="dOnline" ${st.online ? 'checked' : ''}>仅在线
                </label>
                <span class="tb-sp"></span>
                <button class="btn" id="dSearch">搜索</button>
                <button class="btn ghost" id="dReset">重置</button>
            </div>
        </div>

        <div class="table-wrap">
            <table>
                <thead><tr>
                    ${checkAllBox()}
                    <th>ID</th><th>用户ID</th><th>用户名</th><th>机器码</th><th>设备名</th>
                    <th>IP</th><th>状态</th><th>硬件指纹</th><th>风险</th><th>最后活跃</th><th>操作</th>
                </tr></thead>
                <tbody>${rows || `<tr><td colspan="12">${empty('<i class="bi bi-phone"></i>', '暂无设备')}</td></tr>`}</tbody>
            </table>
        </div>
        ${pager(d.total, d.page, d.size)}
    </div>`;

    bindPager(c, p => { st.page = p; render(); });
    document.getElementById('dKw').addEventListener('keydown', e => {
        if (e.key === 'Enter') doSearch();
    });
    document.getElementById('dSearch').addEventListener('click', doSearch);
    document.getElementById('dReset').addEventListener('click', doReset);
    document.getElementById('dGc').addEventListener('click', devGc);

    // 告警条「立即处理」：直接把列表切到对应筛选，比让用户自己找下拉快得多
    c.querySelectorAll('[data-alert]').forEach(b => {
        b.addEventListener('click', () => {
            const s = pageState('device_list', DEFAULTS);
            if (b.dataset.alert === 'risk') { s.risk = 'any'; s.fp = ''; }
            else { s.fp = 'none'; s.risk = ''; }
            s.page = 1;
            render();
        });
    });

    c.querySelectorAll('[data-act]').forEach(b => {
        b.addEventListener('click', () => {
            const id = parseInt(b.dataset.id, 10);
            if (b.dataset.act === 'unbind') devUnbind(id);
            else if (b.dataset.act === 'ban') devBan([id]);
            else if (b.dataset.act === 'fp') devFp(id);
        });
    });

    c.querySelectorAll('[data-fp]').forEach(a => {
        a.addEventListener('click', () => devFp(parseInt(a.dataset.fp, 10)));
    });

    sel = createSelection({ root: c, allIds: d.list.map(x => x.id), onChange: ids => {
        const box = document.getElementById('dBulkBox');
        if (box) { box.hidden = ids.length === 0; box.dataset.count = String(ids.length); }
    }});
    document.getElementById('dBulkRun').addEventListener('click', () => {
        const ids = sel ? sel.ids() : [];
        if (!ids.length) return toast('请先选择设备', 'warn');
        const op = document.getElementById('dBulkOp').value;
        if (op === 'unbind') {
            confirmBox('批量解绑', `将解绑已选的 ${ids.length} 台设备，对应用户会被强制下线。确定继续？`,
                async () => {
                    const res = await api('device_unbind', { op: 'batch', device_ids: ids });
                    if (res.code === 0) { toast(res.msg); if (sel) sel.clear(); render(); }
                }, true);
        } else if (op === 'ban') {
            devBan(ids);
        } else if (op === 'delete') {
            devDelete(ids);
        }
    });
}

function doSearch() {
    const st = pageState('device_list', DEFAULTS);
    st.keyword = document.getElementById('dKw').value.trim();
    st.status = document.getElementById('dStatus').value;
    st.risk = document.getElementById('dRisk').value;
    st.fp = document.getElementById('dFp').value;
    st.online = document.getElementById('dOnline').checked;
    st.page = 1;
    render();
}

function doReset() {
    const st = pageState('device_list', DEFAULTS);
    Object.assign(st, DEFAULTS);
    render();
}

function devFp(id) {
    const x = rowCache.get(id);
    if (!x) return;

    const comps = x.fp_components_view || [];
    const maxScore = x.fp_max_score || 110;
    const pct = maxScore > 0 ? Math.round((x.fp_score || 0) * 100 / maxScore) : 0;
    const barColor = pct >= 85 ? 'var(--success)' : (pct >= 55 ? 'var(--warning)' : 'var(--danger)');

    const rows = comps.length ? comps.map(c => `
        <tr>
            <td><b>${esc(c.label)}</b>
                <span style="color:var(--text-faint);font-size:12px">权重 ${c.weight}</span></td>
            <td class="mono" style="font-size:12px;word-break:break-all">
                ${esc(c.value)}
                ${c.vm_oui ? ' ' + tag('虚拟机网卡', 'red') : ''}
            </td>
        </tr>`).join('')
        : `<tr><td colspan="2" style="color:var(--text-faint)">该设备未上报硬件组件明细</td></tr>`;

    openModal('设备指纹详情', `
        <div style="margin-bottom:14px">
            <div style="font-size:13px;color:var(--text-sub);margin-bottom:8px">
                用户 <b>${esc(x.username || '-')}</b>（ID ${x.user_id}） ·
                ${x.online ? tag('在线', 'green') : tag('离线', 'gray')}
            </div>
            <table style="width:100%">
                <tr><td style="width:110px;color:var(--text-faint)">机器码</td>
                    <td class="mono" style="font-size:12px;word-break:break-all">${esc(x.machine_id)}</td></tr>
                <tr><td style="color:var(--text-faint)">设备名</td><td>${esc(x.device_name || '-')}</td></tr>
                <tr><td style="color:var(--text-faint)">系统信息</td><td>${esc(x.os_info || '-')}</td></tr>
                <tr><td style="color:var(--text-faint)">绑定时间</td><td>${esc(x.bind_at || '-')}</td></tr>
                <tr><td style="color:var(--text-faint)">最后活跃</td><td>${esc(x.last_seen || '-')} · ${esc(x.ip || '-')}</td></tr>
            </table>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
            <b style="font-size:13px">风险标记</b>
            ${x.risk && x.risk.length
                ? x.risk.map(r => { const [t, col] = riskMeta(r); return tag(t, col); }).join(' ')
                : '<span style="color:var(--text-faint);font-size:13px">无</span>'}
        </div>

        <div style="margin-bottom:6px;font-size:13px">
            <b>硬件组件</b>
            <span style="color:var(--text-faint)">完整度 ${pct}%（权重 ${x.fp_score || 0}/${maxScore}）</span>
        </div>
        <div style="height:6px;background:var(--border-soft);border-radius:3px;overflow:hidden;margin-bottom:12px">
            <div style="height:100%;width:${pct}%;background:${barColor}"></div>
        </div>
        <div class="table-wrap fp-table">
            <table>
                <thead><tr><th style="width:130px">组件</th><th>客户端上报值</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>

        <div class="field" style="margin-top:14px;margin-bottom:0">
            <label>加权指纹 fp_hash</label>
            <input id="fpH" class="mono" readonly value="${esc(x.fp_hash || '')}"
                   style="font-size:12px" placeholder="未上报">
        </div>

        <div class="hint" style="margin-top:12px">
            指纹由客户端主动上报。同一台机器正常升级（换硬盘/网卡/显卡/刷 BIOS）不会被判为换机，
            只有核心组件（主板 / CPU）变化才标记「机器码疑似伪造」。
        </div>`,
        [{ text: '复制指纹', cls: 'ghost', act: () => {
             if (!x.fp_hash) return toast('该设备未上报指纹', 'warn');
             copyText(x.fp_hash).then(() => toast('已复制'));
         }},
         { text: '关闭', cls: 'ghost', act: closeModal }]);
}

function devUnbind(id) {
    confirmBox('解绑设备', '确定解绑该设备？用户会被强制下线。', async () => {
        const res = await api('device_unbind', { op: 'single', device_id: id });
        if (res.code === 0) { toast('已解绑'); render(); }
    }, true);
}

function devBan(ids) {
    openModal('拉黑机器码', `
        <p style="color:var(--text-sub);margin-bottom:14px">
            拉黑后该机器码将无法再绑定任何账号（登录时会被拒绝）。
        </p>
        <div class="field">
            <label>拉黑原因</label>
            <input id="banReason" placeholder="如：异常刷接口 / 多开" value="管理员拉黑">
        </div>
        <div class="row2">
            <div class="field">
                <label>拉黑时长</label>
                <input id="banDur" type="number" min="0" value="0" placeholder="0=永久">
            </div>
            <div class="field">
                <label>单位</label>
                <select id="banUnit">
                    <option value="day" selected>天</option>
                    <option value="week">星期</option>
                    <option value="month">月</option>
                    <option value="year">年</option>
                    <option value="hour">小时</option>
                    <option value="minute">分钟</option>
                    <option value="second">秒</option>
                </select>
            </div>
        </div>
        <div class="hint">0 = 永久拉黑；将对已选的 ${ids.length} 台设备生效</div>`,
        [{ text: '取消', cls: 'ghost', act: closeModal },
         { text: '确认拉黑', cls: 'danger', act: async () => {
             const res = await api('device_ban', {
                 device_ids: ids,
                 reason: document.getElementById('banReason').value.trim(),
                 duration: parseInt(document.getElementById('banDur').value, 10) || 0,
                 unit: document.getElementById('banUnit').value,
             });
             if (res.code === 0) { toast(res.msg); closeModal(); if (sel) sel.clear(); render(); }
         }}]);
}

function devGc() {
    confirmBox('清理离线设备', '将解绑所有心跳超时的设备，确定继续？', async () => {
        const res = await api('device_unbind', { op: 'gc' });
        if (res.code === 0) { toast(res.msg); render(); }
    });
}

function devDelete(ids) {
    openModal('批量删除设备记录', `
        <p style="color:var(--danger);margin-bottom:14px">
            <b>此操作不可恢复！</b>设备绑定记录将被永久删除，对应用户会被强制下线。
        </p>
        <p style="color:var(--text-sub);margin-bottom:14px;font-size:13px">
            提示：若只想让用户重新绑定设备，请使用「批量解绑」——那会保留历史记录。
            删除后用户可立即重新绑定同一台设备（受最大设备数限制）。
        </p>
        <div class="field">
            <label>管理密码 *</label>
            <input id="ddPass" type="password" autocomplete="off" placeholder="请输入管理密码">
        </div>
        <div class="hint">将对已选的 ${ids.length} 台设备生效</div>`,
        [{ text: '取消', cls: 'ghost', act: closeModal },
         { text: '确认删除', cls: 'danger', act: async () => {
             const pass = document.getElementById('ddPass').value;
             if (!pass) return toast('请输入管理密码', 'warn');
             const res = await api('device_unbind', { op: 'delete', device_ids: ids, password: pass });
             if (res.code === 0) { toast(res.msg); closeModal(); if (sel) sel.clear(); render(); }
         }}]);
    setTimeout(() => { const i = document.getElementById('ddPass'); if (i) i.focus(); }, 50);
}
