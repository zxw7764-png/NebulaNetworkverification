import { api } from '../core/api.js';
import { register, PAGE_DESC } from '../core/router.js';
import { pageState } from '../core/state.js';
import { loading, empty, esc, tag } from '../core/util.js';
import { avatar, userCell, dotag, codePill, relTime, summaryBar } from '../core/cells.js';
import {
    confirmBox, toast, pager, bindPager,
    createSelection, checkAllBox, rowCheckBox,
} from '../core/ui.js';

const DEFAULTS = { page: 1, size: 30, online: '1' };

let sel = null;

register('session_list', render);

/**
 * 客户端版本：做成小胶囊；落后于当前后台版本的标橙。
 * 老版本客户端往往是「未上报指纹 / 协议不兼容」的根源，标出来便于判断。
 */
function verCell(v) {
    if (!v) return '<span style="color:var(--text-faint)">未知</span>';

    // 与当前后台版本完整比较：只要落后就标橙。
    // 2.66.4.14 → 2.66.4.29 中间隔了十几个版本，不能因为前三段相同就当成"一样新"。
    const cur = (window.__NB__ && window.__NB__.version) || '';
    const outdated = !!cur && cmpVer(v, cur) < 0;

    const cls = outdated ? 'ver-pill old' : 'ver-pill';
    const title = outdated ? `低于当前后台版本 ${cur}，建议引导升级` : '';
    return `<span class="${cls}"${title ? ` title="${esc(title)}"` : ''}>${esc(v)}</span>`;
}

/** 简单版本号比较：返回 -1 / 0 / 1 */
function cmpVer(a, b) {
    const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const x = pa[i] || 0, y = pb[i] || 0;
        if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
}

async function render() {
    const st = pageState('session_list', DEFAULTS);
    const c = document.getElementById('content');
    c.innerHTML = loading();

    const res = await api('session_list', st);
    if (res.code !== 0) return;
    const d = res.data;

    const rows = d.list.map(s => `
        <tr>
            ${rowCheckBox(s.id)}
            <td class="mono" style="font-size:12.5px">${s.id}</td>
            <td>${userCell(s.username, s.nickname && s.nickname !== s.username ? s.nickname : '')}</td>
            <td>${codePill((s.machine_id || '-').slice(0, 24), s.machine_id || '')}</td>
            <td>${codePill(s.ip || '-')}</td>
            <td>${verCell(s.client_ver)}</td>
            <td>${s.online ? dotag('在线', 'green') : dotag('已下线', 'gray')}</td>
            <td style="font-size:12.5px;color:var(--text-sub)" title="${esc(s.login_at)}">${esc(relTime(s.login_ts || s.login_at))}</td>
            <td style="font-size:12.5px;color:var(--text-sub)" title="${esc(s.last_active)}">${esc(relTime(s.last_active_ts || s.last_active))}</td>
            <td>${s.online
                ? `<button class="link-btn danger" data-act="kick" data-id="${s.id}">踢出</button>`
                : '<span style="color:var(--text-disabled)">—</span>'}</td>
        </tr>`).join('');

    const sum = summaryBar([
        { label: '当前在线', value: d.online_count ?? 0, icon: 'bi-broadcast', color: 'green' },
        { label: '本次列表', value: d.total, icon: 'bi-list-ul', color: 'blue' },
        { label: '会话总数', value: d.total_all ?? d.total, icon: 'bi-collection', color: 'purple' },
    ]);

    c.innerHTML = `
    <div class="page-head" data-manual="1">
        <div>
            <h1><i class="bi bi-broadcast"></i>在线会话</h1>
            <p>${PAGE_DESC.session_list || ''}</p>
        </div>
        <div class="ph-acts">
            <button class="btn danger" data-bulk="kick" id="sBulkKick" hidden>
                <i class="bi bi-box-arrow-right"></i>批量踢出
            </button>
        </div>
    </div>

    ${sum}

    <div class="card">
        <div class="card-head headless">
            <div class="toolbar">
                <label for="sOnline">范围</label>
                <select id="sOnline">
                    <option value="1" ${st.online === '1' ? 'selected' : ''}>仅在线</option>
                    <option value="0" ${st.online === '0' ? 'selected' : ''}>全部会话</option>
                </select>
                <span class="tb-sp"></span>
                <button class="btn ghost" id="sRefresh"><i class="bi bi-arrow-clockwise"></i>刷新</button>
            </div>
        </div>

        <div class="table-wrap">
            <table>
                <thead><tr>
                    ${checkAllBox()}
                    <th>ID</th><th>用户</th><th>机器码</th><th>IP</th><th>版本</th>
                    <th>状态</th><th>登录时间</th><th>最后活跃</th><th>操作</th>
                </tr></thead>
                <tbody>${rows || `<tr><td colspan="10">${empty('<i class="bi bi-activity"></i>', st.online === '1' ? '当前没有在线会话' : '暂无会话记录')}</td></tr>`}</tbody>
            </table>
        </div>
        ${pager(d.total, d.page, d.size)}
    </div>`;

    bindPager(c, p => { st.page = p; render(); });
    document.getElementById('sOnline').addEventListener('change', e => {
        st.online = e.target.value;
        st.page = 1;
        render();
    });
    document.getElementById('sRefresh').addEventListener('click', render);

    c.querySelectorAll('[data-act]').forEach(b => {
        b.addEventListener('click', () => sessKick([parseInt(b.dataset.id, 10)]));
    });

    sel = createSelection({
        root: c,
        allIds: d.list.filter(s => s.online).map(s => s.id),
        onChange: ids => {
            document.getElementById('sBulkKick').hidden = !(ids.length > 0);
        },
    });

    c.querySelectorAll('tbody tr').forEach(tr => {
        const cb = tr.querySelector('[data-row-check]');
        if (!cb) return;
        const online = !!tr.querySelector('[data-act="kick"]');
        if (!online) {
            cb.disabled = true;
            cb.title = '离线会话无需踢出';
        }
    });
    c.querySelectorAll('[data-bulk]').forEach(b => {
        b.addEventListener('click', () => {
            const ids = sel ? sel.ids() : [];
            if (!ids.length) return toast('请先选择会话', 'warn');
            sessKick(ids);
        });
    });
}

function sessKick(ids) {
    confirmBox('踢出会话', `确定踢出已选的 ${ids.length} 个会话？用户将被强制下线。`, async () => {
        const res = await api('session_kick', { op: ids.length > 1 ? 'batch' : 'single', session_id: ids[0], session_ids: ids });
        if (res.code === 0) { toast(res.msg || '已踢出'); if (sel) sel.clear(); render(); }
    }, true);
}
