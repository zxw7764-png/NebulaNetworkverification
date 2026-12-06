import { api } from '../core/api.js';
import { register } from '../core/router.js';
import { loading, empty, esc, tag } from '../core/util.js';
import { areaChart } from '../core/chart.js';

register('dashboard', render);

/** 安全自检卡片（有权限时返回 HTML，接口失败返回空串） */
async function renderSecurityCard() {
    const res = await api('security_check').catch(() => null);
    if (!res || res.code !== 0) return '';
    const { checks, summary } = res.data;
    const lv = {
        ok:     ['var(--success)', '#00B42A'],
        info:   ['var(--primary)', '#165DFF'],
        warn:   ['var(--warning)', '#FF7D00'],
        danger: ['var(--danger)', '#F53F3F'],
    };
    const rows = checks.map(c => {
        const color = (lv[c.level] || lv.ok)[0];
        return `<div class="health-row">
            <span class="dot" style="background:${color}"></span>
            <div class="nm">${esc(c.title)}<div class="ds">${c.detail}</div></div>
        </div>`;
    }).join('');

    const badge = summary.danger > 0
        ? tag(`${summary.danger} 项高危`, 'red')
        : summary.warn > 0
            ? tag(`${summary.warn} 项注意`, 'yellow')
            : tag('状态良好', 'green');

    return `<div class="card">
        <div class="card-head">
            <h3>安全自检</h3>
            <div class="acts">${badge}</div>
        </div>
        <div class="card-body" style="padding-top:6px">${rows || empty('<i class="bi bi-shield-check"></i>', '暂无自检项')}</div>
    </div>`;
}

async function render() {
    const c = document.getElementById('content');
    c.innerHTML = loading();

    const [res, secHtml] = await Promise.all([api('dashboard'), renderSecurityCard()]);
    if (res.code !== 0) return;
    const d = res.data;
    const s = d.stat;

    // 近 7 日调用量：原型用面积折线，数据取真实 trend
    const trend = d.trend || [];
    const peak = trend.reduce((m, t) => Math.max(m, Number(t.api) || 0), 0);
    const chart = trend.length
        ? areaChart(trend.map(t => ({ label: String(t.date).slice(5), value: Number(t.api) || 0 })), {
            h: 300,
            seriesName: '调用量',
            unit: ' 次',
            color: 'var(--primary)',
            fill: 'rgba(var(--primary-rgb),.12)',
        })
        : empty('<i class="bi bi-bar-chart-line"></i>', '暂无数据');

    const logHtml = (d.recent_logs || []).map(l => `
        <tr>
            <td class="mono">${esc(l.time_text)}</td>
            <td>${esc(l.username || '-')}</td>
            <td>${esc(l.action)}</td>
            <td>${l.result == 1 ? tag('成功', 'green') : tag('失败', 'red')}</td>
            <td style="color:var(--text-faint)">${esc(l.message || '')}</td>
            <td class="mono">${esc(l.ip || '')}</td>
        </tr>`).join('');

    // 环比趋势：把 handler 返回的 [今日, 昨日, 百分比] 渲染成「▲3.2%」小标签。
    // 昨日为 0 时百分比是 null —— 此时整段不显示（除零无意义）。
    // 文案刻意不加「较昨日」四个字：卡片副标题本来就有两三段内容，
    // 加上之后窄卡里必然换行，反而把最重要的涨跌数字挤到看不见。
    // 用 title 属性承载「较昨日」的语义，鼠标悬停可看。
    const cmp = s.compare || {};
    const trendOf = (key, goodWhenUp = true) => {
        const row = cmp[key];
        if (!row) return '';
        const [, prev, pct] = row;
        if (pct === null || pct === undefined) return '';
        if (pct === 0) return '<span class="cmp-flat" title="与昨日持平">持平</span>';

        const up = pct > 0;
        // goodWhenUp=false 的指标（失败次数）涨了是坏事，颜色要反过来
        const good = goodWhenUp ? up : !up;
        const cls = good ? 'cmp-up' : 'cmp-down';
        const arrow = up ? '▲' : '▼';
        const word = up ? '较昨日上升' : '较昨日下降';
        return `<span class="${cls}" title="${word} ${Math.abs(pct).toFixed(1)}%">`
             + `${arrow}${Math.abs(pct).toFixed(1)}%</span>`;
    };

    const failRate = Number(s.api_fail_rate || 0);
    // 失败率配色：<1% 正常、1~5% 注意、>5% 警示
    const failCls = failRate > 5 ? 'cmp-down' : (failRate >= 1 ? 'cmp-warn' : 'cmp-flat');

    c.innerHTML = `
    <div class="page-head" data-manual="1">
        <div>
            <h1><i class="bi bi-speedometer2"></i>数据概览</h1>
            <p>系统运行快照：用户、在线、卡密与当日调用量，附安全自检与最近动作。</p>
        </div>
        <div class="ph-acts">
            <button class="btn ghost" id="dbBigscreen"><i class="bi bi-tv"></i>数据大屏</button>
            <button class="btn" id="dbRefresh"><i class="bi bi-arrow-clockwise"></i>刷新</button>
        </div>
    </div>

    <div class="stats">
        <div class="stat">
            <div>
                <div class="label">用户总数</div>
                <div class="value">${Number(s.user_total).toLocaleString()}</div>
                <div class="extra">
                    今日新增 <b>${Number(s.user_today).toLocaleString()}</b>
                    ${trendOf('user_today')}
                </div>
            </div>
            <div class="s-ico c-blue"><i class="bi bi-people"></i></div>
        </div>
        <div class="stat">
            <div>
                <div class="label">在线会话</div>
                <div class="value">${Number(s.online_count).toLocaleString()}</div>
                <div class="extra">
                    已绑定设备 <b>${Number(s.device_total).toLocaleString()}</b> 台
                    ${Number(s.user_banned) > 0 ? `<span class="cmp-dim">封禁用户 ${Number(s.user_banned).toLocaleString()}</span>` : ''}
                </div>
            </div>
            <div class="s-ico c-cyan"><i class="bi bi-activity"></i></div>
        </div>
        <div class="stat">
            <div>
                <div class="label">未使用卡密</div>
                <div class="value">${Number(s.card_unused).toLocaleString()}</div>
                <div class="extra">
                    已用 <b>${Number(s.card_used).toLocaleString()}</b>
                    <span class="cmp-dim">总 ${Number(s.card_total).toLocaleString()}</span>
                    ${trendOf('card_used_today')}
                </div>
            </div>
            <div class="s-ico c-purple"><i class="bi bi-key"></i></div>
        </div>
        <div class="stat">
            <div>
                <div class="label">今日接口调用</div>
                <div class="value">${Number(s.api_today).toLocaleString()}</div>
                <div class="extra">
                    失败 <b>${Number(s.api_fail_today).toLocaleString()}</b> 次
                    <span class="${failCls}">失败率 ${failRate.toFixed(2)}%</span>
                    ${trendOf('api_today')}
                </div>
            </div>
            <div class="s-ico c-orange"><i class="bi bi-bar-chart-line"></i></div>
        </div>
    </div>

    <div class="grid g21" style="margin-bottom:14px">
        <div class="card">
            <div class="card-head">
                <h3>近 7 日调用量</h3>
                <div class="acts"><span class="hint">峰值 ${peak.toLocaleString()} 次</span></div>
            </div>
            <div class="card-body">${chart}</div>
        </div>
        ${secHtml}
    </div>

    <div class="card">
        <div class="card-head">
            <h3>最近日志</h3>
            <div class="acts"><button class="btn ghost sm" data-go="log_list">查看全部</button></div>
        </div>
        <div class="table-wrap">
            <table>
                <thead><tr><th>时间</th><th>用户</th><th>动作</th><th>结果</th><th>说明</th><th>IP</th></tr></thead>
                <tbody>${logHtml || `<tr><td colspan="6">${empty('<i class="bi bi-journal-text"></i>', '暂无日志')}</td></tr>`}</tbody>
            </table>
        </div>
    </div>`;

    document.getElementById('dbRefresh')?.addEventListener('click', render);
    document.getElementById('dbBigscreen')?.addEventListener('click', () => {
        import('../core/router.js').then(m => m.go('bigscreen'));
    });
}
