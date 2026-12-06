import { api } from '../core/api.js';
import { register, PAGE_DESC } from '../core/router.js';
import { loading, empty, esc } from '../core/util.js';
import { dotag, miniBar, summaryBar } from '../core/cells.js';
import { openModal, closeModal, confirmBox, toast, createSelection, checkAllBox, rowCheckBox } from '../core/ui.js';

register('group_list', render);

let sel = null;

/** 设备上限 → 宽松度标签：让「1 台 / 5 台 / 99 台」这种纯数字有个语义 */
function deviceQuotaCell(g) {
    const n = g.max_devices || 1;
    const [text, color] = n <= 1 ? ['单设备', 'gray']
        : (n <= 3 ? ['少量', 'blue'] : (n <= 10 ? ['多设备', 'cyan'] : ['不限量', 'purple']));
    return `<span class="dev-cell"><b>${n}</b><span class="dev-max">台</span>${dotag(text, color)}</span>`;
}

/**
 * 今日用量：原先只有「x / y」纯数字，看不出离配额还有多远。
 * 现在带迷你进度条，超 85% 转橙、满额转红。
 */
function usageCell(g) {
    if (!g.daily_quota) return '<span style="color:var(--text-faint)">不限</span>';
    const cap = g.daily_quota * Math.max(1, g.user_count);
    const used = g.today_calls || 0;
    const pct = cap > 0 ? used * 100 / cap : 0;
    return `<span class="dev-cell" title="今日 ${used} / 上限 ${cap}">
        <b>${used}</b><span class="dev-sep">/</span><span class="dev-max">${cap}</span>
        ${miniBar(pct, `${used}/${cap}`)}
    </span>`;
}

async function render() {
    const c = document.getElementById('content');
    c.innerHTML = loading();
    const res = await api('group_list');
    if (res.code !== 0) return;
    const list = res.data.list;

    const rows = list.map(g => `
        <tr>
            ${g.id > 1 ? rowCheckBox(g.id) : '<td class="col-check"></td>'}
            <td class="mono" style="font-size:12.5px">${g.id}</td>
            <td>
                <span class="u-cell">
                    <span class="uav" style="background:${g.id === 1 ? 'var(--tg-gray-fg)' : 'var(--primary)'}">
                        ${esc((g.name || '?').slice(0, 1))}
                    </span>
                    <span class="u-main">
                        <b class="u-name">${esc(g.name)}</b>
                        ${g.id === 1 ? '<small class="u-sub">系统内置 · 不可删除</small>' : ''}
                    </span>
                </span>
            </td>
            <td>${deviceQuotaCell(g)}</td>
            <td>${g.daily_quota > 0
                ? `<span style="font-variant-numeric:tabular-nums">${g.daily_quota}</span>
                   <small class="row-sub" style="display:inline;margin-left:3px">次/人/天</small>`
                : dotag('不限', 'green')}</td>
            <td>${usageCell(g)}</td>
            <td><b style="font-variant-numeric:tabular-nums">${g.user_count}</b></td>
            <td>${g.remark ? esc(g.remark) : '<span style="color:var(--text-faint)">-</span>'}</td>
            <td class="act-links">
                <button class="link-btn" data-act="edit" data-id="${g.id}">编辑</button>
                ${g.id > 1 ? `<button class="link-btn danger" data-act="del" data-id="${g.id}">删除</button>` : ''}
            </td>
        </tr>`).join('');

    // 概览：用户组数量 / 覆盖用户 / 不限配额组数
    const totalUsers = list.reduce((s, g) => s + (g.user_count || 0), 0);
    const unlimited = list.filter(g => !g.daily_quota).length;
    const sum = summaryBar([
        { label: '用户组', value: list.length, icon: 'bi-collection', color: 'blue' },
        { label: '覆盖用户', value: totalUsers, icon: 'bi-people', color: 'green' },
        { label: '不限配额', value: unlimited, icon: 'bi-infinity', color: 'cyan' },
        { label: '限配额组', value: list.length - unlimited, icon: 'bi-speedometer2', color: 'orange' },
    ]);

    c.innerHTML = `
    <div class="page-head" data-manual="1">
        <div>
            <h1><i class="bi bi-collection"></i>用户组</h1>
            <p>${PAGE_DESC.group_list || ''}</p>
        </div>
        <div class="ph-acts">
            <span id="gBulkBox" hidden class="bulk-inline" data-count="0">
                <select id="gBulkOp">
                    <option value="delete">批量删除</option>
                </select>
                <button class="btn" id="gBulkRun">执行</button>
            </span>
            <button class="btn bulk-hide" id="gNew"><i class="bi bi-plus-lg"></i>新增用户组</button>
        </div>
    </div>

    ${sum}

    <div class="card">
        <div class="table-wrap">
            <table>
                <thead><tr>
                    ${checkAllBox()}
                    <th>ID</th><th>组名</th><th>设备上限</th><th>每日配额</th><th>今日用量</th><th>用户数</th><th>备注</th><th>操作</th>
                </tr></thead>
                <tbody>${rows || `<tr><td colspan="9">${empty('<i class="bi bi-collection"></i>', '暂无用户组')}</td></tr>`}</tbody>
            </table>
        </div>
    </div>`;

    document.getElementById('gNew').addEventListener('click', () => groupEdit(null));

    sel = createSelection({
        root: c,
        allIds: list.filter(g => g.id > 1).map(g => g.id),
        onChange: ids => {
            const box = document.getElementById('gBulkBox');
            if (box) { box.hidden = ids.length === 0; box.dataset.count = String(ids.length); }
            c.querySelectorAll('.bulk-hide').forEach(b => { b.hidden = ids.length > 0; });
        },
    });
    document.getElementById('gBulkRun').addEventListener('click', () => {
        const ids = sel ? sel.ids() : [];
        if (!ids.length) return toast('请先选择用户组', 'warn');
        confirmBox('批量删除用户组',
            `将删除已选的 ${ids.length} 个用户组；组内还有用户的组会自动跳过。确定继续？`,
            async () => {
                const res = await api('group_batch', { op: 'delete', ids });
                if (res.code === 0) { toast(res.msg); if (sel) sel.clear(); render(); }
            }, true);
    });

    c.querySelectorAll('[data-act]').forEach(b => {
        const id = parseInt(b.dataset.id, 10);
        const item = list.find(x => x.id === id);
        b.addEventListener('click', () => {
            if (b.dataset.act === 'edit') groupEdit(item);
            else if (b.dataset.act === 'del') groupDel(id);
        });
    });
}

function groupEdit(g) {
    g = g || {};
    const body = `
    <div class="field"><label>组名 *</label><input id="grName" value="${esc(g.name || '')}"></div>
    <div class="row2">
        <div class="field">
            <label>设备上限</label>
            <input id="grDev" type="number" value="${g.max_devices || 1}" min="1" max="99">
            <small class="muted">保底额度，实际取 max(用户自身, 本组)</small>
        </div>
        <div class="field">
            <label>每日配额</label>
            <input id="grQuota" type="number" value="${g.daily_quota || 0}" min="0" placeholder="0=不限">
            <small class="muted">每用户每天可调用接口次数，0=不限<br>心跳约 60 秒一次（约 1440 次/天）</small>
        </div>
    </div>
    <div class="field"><label>备注</label><input id="grRemark" value="${esc(g.remark || '')}"></div>`;

    openModal(g.id ? '编辑用户组' : '新增用户组', body, [
        { text: '取消', cls: 'ghost', act: closeModal },
        { text: '保存', cls: 'success', act: async () => {
            const payload = {
                id: g.id || 0,
                name: document.getElementById('grName').value.trim(),
                max_devices: parseInt(document.getElementById('grDev').value, 10) || 1,
                daily_quota: parseInt(document.getElementById('grQuota').value, 10) || 0,
                remark: document.getElementById('grRemark').value.trim(),
            };
            const res = await api('group_save', payload);
            if (res.code === 0) { toast('保存成功'); closeModal(); render(); }
        }},
    ]);
}

function groupDel(id) {
    confirmBox('删除用户组', '确定删除该用户组？组内用户会回落到默认组。', async () => {
        const res = await api('group_save', { op: 'delete', id });
        if (res.code === 0) { toast('已删除'); render(); }
    }, true);
}
