import { api } from '../core/api.js';
import { register, PAGE_DESC } from '../core/router.js';
import { pageState } from '../core/state.js';
import { loading, empty, esc } from '../core/util.js';
import { avatar, dotag, codePill, relTime, summaryBar } from '../core/cells.js';
import {
    confirmBox, toast, openModal, closeModal,
    pager, bindPager, createSelection, checkAllBox, rowCheckBox,
} from '../core/ui.js';

const DEFAULTS = { page: 1, size: 20, keyword: '', state: '' };

let sel = null;

register('ip_ban_list', render);

/** 到期列：永久紫色，限时显示剩余天数（7 天内转橙） */
function expireCell(x) {
    if (x.permanent) return dotag('永久', 'purple');
    const left = x.expire_ts ? x.expire_ts - Math.floor(Date.now() / 1000) : 0;
    const days = Math.ceil(left / 86400);
    if (!x.active) return dotag('已过期', 'gray', x.expire_at);
    return `<span class="vip-cell" title="${esc(x.expire_at)}">
        ${dotag(days > 0 ? `剩 ${days} 天` : '即将到期', days <= 7 ? 'orange' : 'blue')}
        <small>${esc(x.expire_at)}</small>
    </span>`;
}

async function render() {
    const st = pageState('ip_ban_list', DEFAULTS);
    const c = document.getElementById('content');
    c.innerHTML = loading();

    const res = await api('ip_ban_list', st);
    if (res.code !== 0) return;
    const d = res.data;

    const rows = d.list.map(x => `
        <tr${x.active ? '' : ' class="row-muted"'}>
            ${rowCheckBox(x.id)}
            <td class="mono" style="font-size:12.5px">${x.id}</td>
            <td>${codePill(x.ip)}</td>
            <td>${esc(x.reason || '-')}</td>
            <td>${x.admin_name && x.admin_name !== '-'
                ? `<span class="u-cell">${avatar(x.admin_name)}<b class="u-name">${esc(x.admin_name)}</b></span>`
                : '<span style="color:var(--text-faint)">系统</span>'}</td>
            <td style="font-size:12.5px;color:var(--text-sub)" title="${esc(x.created_at)}">${esc(relTime(x.created_ts || x.created_at))}</td>
            <td>${expireCell(x)}</td>
            <td>${x.active ? dotag('生效中', 'red') : dotag('已失效', 'gray')}</td>
            <td class="act-links">${x.active
                ? `<button class="link-btn danger" data-act="unban" data-id="${x.id}">解除</button>`
                : '<span style="color:var(--text-disabled)">—</span>'}</td>
        </tr>`).join('');

    const ov = d.overview || {};
    const sum = summaryBar([
        { label: '黑名单总数', value: ov.total ?? d.total, icon: 'bi-slash-circle', color: 'red' },
        { label: '生效中', value: ov.active ?? '—', icon: 'bi-shield-x', color: 'orange' },
        { label: '永久封禁', value: ov.permanent ?? '—', icon: 'bi-infinity', color: 'purple' },
        { label: '已失效', value: ov.expired ?? '—', icon: 'bi-clock-history', color: 'gray' },
    ]);

    c.innerHTML = `
    <div class="page-head" data-manual="1">
        <div>
            <h1><i class="bi bi-ban"></i>IP 黑名单</h1>
            <p>${PAGE_DESC.ip_ban_list || ''}</p>
        </div>
        <div class="ph-acts">
            <span id="ipBulkBox" hidden class="bulk-inline" data-count="0">
                <button class="btn danger" id="ipBulkUnban"><i class="bi bi-unlock"></i>批量解除</button>
            </span>
            <button class="btn" id="ipNew"><i class="bi bi-plus-lg"></i>封禁 IP</button>
        </div>
    </div>

    ${sum}

    <div class="card">
        <div class="card-head headless">
            <div class="toolbar">
                <label for="ipKw">关键词</label>
                <input id="ipKw" placeholder="搜索 IP 或原因" value="${esc(st.keyword)}">
                <label for="ipState">状态</label>
                <select id="ipState">
                    <option value="">全部状态</option>
                    <option value="active" ${st.state === 'active' ? 'selected' : ''}>生效中</option>
                    <option value="expired" ${st.state === 'expired' ? 'selected' : ''}>已过期</option>
                </select>
                <span class="tb-sp"></span>
                <button class="btn" id="ipSearch">搜索</button>
                <button class="btn ghost" id="ipReset">重置</button>
            </div>
        </div>

        <div class="table-wrap">
            <table>
                <thead><tr>
                    ${checkAllBox()}
                    <th>ID</th><th>IP 地址</th><th>封禁原因</th><th>操作人</th>
                    <th>封禁时间</th><th>到期</th><th>状态</th><th>操作</th>
                </tr></thead>
                <tbody>${rows || `<tr><td colspan="8">${empty('<i class="bi bi-shield-check"></i>', '黑名单为空，当前没有 IP 被封禁')}</td></tr>`}</tbody>
            </table>
        </div>
        ${pager(d.total, d.page, d.size)}
    </div>`;

    bindPager(c, p => { st.page = p; render(); });

    document.getElementById('ipKw').addEventListener('keydown', e => {
        if (e.key === 'Enter') doSearch();
    });
    document.getElementById('ipSearch').addEventListener('click', doSearch);
    document.getElementById('ipState').addEventListener('change', doSearch);
    document.getElementById('ipReset').addEventListener('click', () => {
        st.keyword = '';
        st.state = '';
        st.page = 1;
        render();
    });
    document.getElementById('ipNew').addEventListener('click', () => showBanModal());

    sel = createSelection({ root: c, allIds: d.list.map(x => x.id), onChange: ids => {
        const box = document.getElementById('ipBulkBox');
        if (box) { box.hidden = ids.length === 0; box.dataset.count = String(ids.length); }
    }});

    document.getElementById('ipBulkUnban').addEventListener('click', () => {
        const ids = sel ? sel.ids() : [];
        if (!ids.length) return toast('请先勾选记录', 'warn');
        confirmBox('批量解除', `确定解除选中的 ${ids.length} 条 IP 封禁？`, async () => {
            const r = await api('ip_ban_op', { op: 'remove', ids });
            if (r.code === 0) {
                toast(r.msg || '已解除', 'ok');
                if (sel) sel.clear();
                render();
            }
        });
    });

    c.querySelectorAll('[data-act="unban"]').forEach(btn => {
        btn.addEventListener('click', () => {
            confirmBox('解除封禁', '确定解除该 IP 的封禁？解除后该来源可立即恢复访问。', async () => {
                const r = await api('ip_ban_op', { op: 'remove', ids: [parseInt(btn.dataset.id, 10)] });
                if (r.code === 0) { toast('已解除', 'ok'); render(); }
            });
        });
    });

    function doSearch() {
        st.keyword = document.getElementById('ipKw').value.trim();
        st.state = document.getElementById('ipState').value;
        st.page = 1;
        render();
    }
}

/** 封禁弹窗：支持一行一个 / 逗号分隔批量粘贴 */
function showBanModal() {
    const body = `
        <div class="field">
            <label>IP 地址</label>
            <textarea id="ipInput" rows="4" placeholder="支持批量，一行一个或用逗号分隔&#10;例如：&#10;203.0.113.8&#10;198.51.100.24, 192.0.2.77"></textarea>
            <div class="hint">内网与回环地址（10.x / 192.168.x / 127.0.0.1）不允许封禁，会被自动跳过</div>
        </div>
        <div class="field">
            <label>封禁时长</label>
            <select id="ipDur">
                <option value="0">永久</option>
                <option value="1">1 天</option>
                <option value="3">3 天</option>
                <option value="7" selected>7 天</option>
                <option value="30">30 天</option>
                <option value="90">90 天</option>
            </select>
        </div>
        <div class="field">
            <label>原因</label>
            <input id="ipReason" placeholder="例如：批量注册 / 撞库 / 模拟器集群" value="管理员封禁">
        </div>`;

    openModal('封禁 IP', body, [
        {
            text: '确认封禁', cls: '', act: async () => {
                const raw = document.getElementById('ipInput').value || '';
                const ips = raw.split(/[\s,，;；]+/u).map(v => v.trim()).filter(Boolean);
                if (!ips.length) { toast('请填写至少一个 IP', 'warn'); return; }

                const res = await api('ip_ban_op', {
                    op: 'add',
                    ips,
                    duration: parseInt(document.getElementById('ipDur').value, 10),
                    unit: 'day',
                    reason: document.getElementById('ipReason').value.trim() || '管理员封禁',
                });
                if (res.code === 0) {
                    toast(res.msg || '已封禁', 'ok');
                    closeModal();
                    render();
                }
            },
        },
        { text: '取消', cls: 'ghost', act: closeModal },
    ]);
}
