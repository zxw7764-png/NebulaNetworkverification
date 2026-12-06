import { api } from '../core/api.js';
import { register, PAGE_DESC } from '../core/router.js';
import { pageState } from '../core/state.js';
import { loading, empty, esc } from '../core/util.js';
import { avatar, dotag, codePill, relTime, summaryBar } from '../core/cells.js';
import {
    confirmBox, toast,
    pager, bindPager, createSelection, checkAllBox, rowCheckBox,
} from '../core/ui.js';

const DEFAULTS = { page: 1, size: 20, keyword: '' };

let sel = null;

register('device_ban_list', render);

/** 到期列：永久用紫色强调，限时显示剩余天数（7 天内转橙提醒「快到期了」） */
function expireCell(x) {
    if (x.permanent) return dotag('永久', 'purple');
    const left = x.expire_ts ? x.expire_ts - Math.floor(Date.now() / 1000) : 0;
    const days = Math.ceil(left / 86400);
    if (!x.active) return dotag('已过期', 'gray', x.expire_at);
    const color = days <= 7 ? 'orange' : 'blue';
    return `<span class="vip-cell" title="${esc(x.expire_at)}">
        ${dotag(days > 0 ? `剩 ${days} 天` : '即将到期', color)}
        <small>${esc(x.expire_at)}</small>
    </span>`;
}

async function render() {
    const st = pageState('device_ban_list', DEFAULTS);
    const c = document.getElementById('content');
    c.innerHTML = loading();

    const res = await api('device_ban_list', st);
    if (res.code !== 0) return;
    const d = res.data;

    const rows = d.list.map(x => `
        <tr${x.active ? '' : ' class="row-muted"'}>
            ${rowCheckBox(x.id)}
            <td class="mono" style="font-size:12.5px">${x.id}</td>
            <td>${codePill(x.machine_id)}</td>
            <td>${esc(x.reason || '-')}</td>
            <td>${x.admin_name && x.admin_name !== '-'
                ? `<span class="u-cell">${avatar(x.admin_name)}<b class="u-name">${esc(x.admin_name)}</b></span>`
                : '<span style="color:var(--text-faint)">系统</span>'}</td>
            <td style="font-size:12.5px;color:var(--text-sub)" title="${esc(x.created_at)}">${esc(relTime(x.created_ts || x.created_at))}</td>
            <td>${expireCell(x)}</td>
            <td>${x.active ? dotag('生效中', 'red') : dotag('已失效', 'gray')}</td>
            <td>${x.active
                ? `<button class="link-btn" data-act="unban" data-id="${x.id}">解除</button>`
                : '<span style="color:var(--text-disabled)">—</span>'}</td>
        </tr>`).join('');

    const ov = d.overview || {};
    const sum = summaryBar([
        { label: '黑名单总数', value: d.total, icon: 'bi-slash-circle', color: 'red' },
        { label: '生效中', value: ov.active ?? '—', icon: 'bi-shield-x', color: 'orange' },
        { label: '永久拉黑', value: ov.permanent ?? '—', icon: 'bi-infinity', color: 'purple' },
        { label: '已失效', value: ov.expired ?? '—', icon: 'bi-clock-history', color: 'gray' },
    ]);

    c.innerHTML = `
    <div class="page-head" data-manual="1">
        <div>
            <h1><i class="bi bi-slash-circle"></i>设备黑名单</h1>
            <p>${PAGE_DESC.device_ban_list || ''}</p>
        </div>
        <div class="ph-acts">
            <button class="btn danger" data-bulk="unban" id="bBulkUnban" hidden>
                <i class="bi bi-unlock"></i>批量解除拉黑
            </button>
        </div>
    </div>

    ${sum}

    <div class="card">
        <div class="card-head headless">
            <div class="toolbar">
                <label for="bKw">关键词</label>
                <input id="bKw" placeholder="搜索机器码 / 拉黑原因" value="${esc(st.keyword)}">
                <span class="tb-sp"></span>
                <button class="btn" id="bSearch">搜索</button>
                <button class="btn ghost" id="bReset">重置</button>
            </div>
        </div>

        <div class="table-wrap">
            <table>
                <thead><tr>
                    ${checkAllBox()}
                    <th>ID</th><th>机器码</th><th>拉黑原因</th><th>操作人</th>
                    <th>拉黑时间</th><th>到期</th><th>状态</th><th>操作</th>
                </tr></thead>
                <tbody>${rows || `<tr><td colspan="9">${empty('<i class="bi bi-slash-circle"></i>', '黑名单为空，没有被拉黑的设备')}</td></tr>`}</tbody>
            </table>
        </div>
        ${pager(d.total, d.page, d.size)}
    </div>`;

    bindPager(c, p => { st.page = p; render(); });
    document.getElementById('bKw').addEventListener('keydown', e => {
        if (e.key === 'Enter') doSearch();
    });
    document.getElementById('bSearch').addEventListener('click', doSearch);
    document.getElementById('bReset').addEventListener('click', () => {
        st.keyword = '';
        st.page = 1;
        render();
    });

    c.querySelectorAll('[data-act]').forEach(b => {
        b.addEventListener('click', () => {
            if (b.dataset.act === 'unban') devUnban([parseInt(b.dataset.id, 10)]);
        });
    });

    sel = createSelection({ root: c, allIds: d.list.filter(x => x.active).map(x => x.id), onChange: ids => {
        const btn = document.getElementById('bBulkUnban');
        if (btn) btn.hidden = !(ids.length > 0);
    }});
    c.querySelectorAll('[data-bulk]').forEach(b => {
        b.addEventListener('click', () => {
            const ids = sel ? sel.ids() : [];
            if (!ids.length) return toast('请先选择记录', 'warn');
            if (b.dataset.bulk === 'unban') devUnban(ids);
        });
    });
}

function doSearch() {
    const st = pageState('device_ban_list', DEFAULTS);
    st.keyword = document.getElementById('bKw').value.trim();
    st.page = 1;
    render();
}

function devUnban(ids) {
    confirmBox('解除拉黑',
        `将解除已选 ${ids.length} 条黑名单记录，对应机器码恢复登录/绑定资格。确定继续？`,
        async () => {
            const res = await api('device_unban', { ban_ids: ids });
            if (res.code === 0) { toast(res.msg); if (sel) sel.clear(); render(); }
        }, true);
}
