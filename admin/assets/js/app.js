import { S, setToken, setSessionKey, useCookieSession, API_ENTRY } from './core/state.js';
import { api, login } from './core/api.js';
import { toast, confirmBox } from './core/ui.js';
import { go, currentFromHash, filterMenu, setMiniMode, showSkeleton } from './core/router.js';
import { initTheme, toggleTheme, appliedTheme } from './core/theme.js';
import { esc } from './core/util.js';

const PAGES = [
    "dashboard", "bigscreen", "analytics", "stat", "software", "user", "agent", "agent_code",
    "card", "batch", "device", "device_ban", "session", "notice", "version", "client_notice",
    "group", "message", "feedback", "plan", "shop", "shop_setting", "shop_goods",
    "seller", "screenshot", "log", "files", "audit", "sec_report", "setting", "profile", "portal_web", "templates", "games",
    "system_update", "admins",
    "rt_security", "ip_ban",
];
const pagesReady = Promise.all(
    PAGES.map(p => import(`./pages/${p}.js?v=${window.NB_V || ''}`).catch(() => {
 }))
);

/* ---------------- 登录页（账号密码 → 两步验证 → 成功态） ---------------- */
const LG_USER_KEY = 'nb_lg_user';
// 密码只留在这两个模块变量里（内存），绝不落盘
let lgCred = null;
let lgOkTimer = null;

function lgStep(sel) {
    document.querySelectorAll('#loginPage .step').forEach(s => {
        s.classList.toggle('on', '#' + s.id === sel);
    });
}

function refreshLoginCaptcha() {
    const img = document.getElementById('lgCaptchaImg');
    if (!img) return;
    img.onerror = () => {
        img.onerror = null;
        setTimeout(refreshLoginCaptcha, 1200);
    };
    // 验证码图跟主题走：深色再出深色底图，避免浅色卡片里嵌一块黑
    const th = appliedTheme() === 'dark' ? 'dark' : 'light';
    img.src = `${API_ENTRY}?action=captcha&theme=${th}&t=${Date.now()}`;
    const inp = document.getElementById('lgCaptcha');
    if (inp) inp.value = '';
}

/* 行内错误：失败原因直接停在按钮上方，比只弹 toast 更容易被看到 */
function lgError(msg, boxId = 'lgErr') {
    const box = document.getElementById(boxId);
    if (!box) { toast(msg, 'err'); return; }
    const span = box.querySelector('span');
    if (span) span.textContent = msg;
    box.classList.add('show');
    const wrap = document.getElementById('loginWrap');
    if (wrap && wrap.animate) {
        // Web Animations 抖动：不占 CSS 的 animation 名，避免和入场的 rise 动画互顶
        wrap.animate([
            { transform: 'translateX(0)' },
            { transform: 'translateX(-5px)' },
            { transform: 'translateX(4px)' },
            { transform: 'translateX(-3px)' },
            { transform: 'translateX(2px)' },
            { transform: 'translateX(0)' }
        ], { duration: 300, easing: 'ease-in-out' });
    }
}

function lgClearError(boxId) {
    const ids = boxId ? [boxId] : ['lgErr', 'lgErr2'];
    ids.forEach(id => {
        const box = document.getElementById(id);
        if (box) box.classList.remove('show');
    });
}

function lgMarkErr(ctlId, on) {
    const el = document.getElementById(ctlId);
    if (el) el.classList.toggle('err', !!on);
}

function lgSetLoading(btn, on, text) {
    if (!btn) return;
    btn.disabled = !!on;
    btn.innerHTML = on ? '<span class="spin"></span>' + esc(text) : esc(text);
}

function lgFocusOtp() {
    const first = document.querySelector('#otpBoxes input');
    if (first) first.focus();
}

function lgResetOtp() {
    document.querySelectorAll('#otpBoxes input').forEach(i => {
        i.value = '';
        i.classList.remove('filled');
    });
    const rec = document.getElementById('lgRecovery');
    if (rec) rec.value = '';
    lgClearError('lgErr2');
}

/* ---------------- 登录页提示框（帮助 / 联系技术支持） ----------------
 * 不复用后台 openModal：它的遮罩 z-index 低于登录页（4000），点了只会「没反应」。
 */
const LG_REPOS = [
    { name: 'GitHub', url: 'https://github.com/zxw7764-png/NebulaNetworkverification' },
    { name: 'Gitee', url: 'https://gitee.com/xinia/online-verification' },
];
let lgDlgFocus = null;

function lgRepoHtml(issue) {
    const items = LG_REPOS.map(r => `
        <a class="repo-item" href="${r.url}${issue ? '/issues' : ''}" target="_blank" rel="noopener noreferrer">
            <svg class="ic"><use href="#l-globe"/></svg>
            <span class="rt">
                <b>${r.name}${issue ? ' · Issues' : ' · 代码仓库'}</b>
                <span>${r.url.replace(/^https:\/\//, '')}${issue ? '/issues' : ''}</span>
            </span>
        </a>`).join('');
    return `<div class="repo-list">${items}</div>`;
}

function lgOpenDlg(title, body, opts = {}) {
    const dlg = document.getElementById('lgDlg');
    if (!dlg) return;
    lgDlgFocus = document.activeElement;
    document.getElementById('lgDlgTitle').textContent = title;
    document.getElementById('lgDlgBody').innerHTML = body;
    document.getElementById('lgDlgFoot').innerHTML =
        '<button class="lg-dlg-btn" type="button" data-dlg="close">' + (opts.closeText || '知道了') + '</button>';
    dlg.querySelector('.lg-dlg-card')?.classList.toggle('long', !!opts.long);
    dlg.hidden = false;
    document.getElementById('loginPage')?.classList.add('dlg-open');
    // 焦点落到卡片本身而不是关闭按钮：自动聚焦 X 会让右上角一进弹窗就挂个焦点环，
    // 看着像出错。卡片 tabindex=-1 同样能把焦点圈进对话框，键盘 Tab 仍能到按钮。
    const card = dlg.querySelector('.lg-dlg-card');
    if (card) {
        card.setAttribute('tabindex', '-1');
        card.focus({ preventScroll: true });
    }
    // 长正文从顶部开始读，不要停在上一份内容滚到的位置
    const bodyEl = document.getElementById('lgDlgBody');
    if (bodyEl) bodyEl.scrollTop = 0;
    // 长正文才挂底部渐隐，滚动时自动判断是否到底
    let fade = card?.querySelector('.dlg-fade');
    if (opts.long && card) {
        if (!fade) {
            fade = document.createElement('div');
            fade.className = 'dlg-fade';
            card.appendChild(fade);
            bodyEl?.addEventListener('scroll', () => {
                const atEnd = bodyEl.scrollTop + bodyEl.clientHeight >= bodyEl.scrollHeight - 4;
                fade.classList.toggle('off', atEnd);
            });
        }
        // 内容不够长时不显示渐隐（新内容换进来后要重新量一次）
        requestAnimationFrame(() => {
            const scrollable = bodyEl && bodyEl.scrollHeight > bodyEl.clientHeight + 4;
            fade.classList.toggle('off', !scrollable);
        });
    } else if (fade) {
        fade.remove();
    }
    if (typeof opts.onOpen === 'function') opts.onOpen();
}

function lgCloseDlg() {
    const dlg = document.getElementById('lgDlg');
    if (!dlg || dlg.hidden) return;
    dlg.hidden = true;
    document.getElementById('loginPage')?.classList.remove('dlg-open');
    if (lgDlgFocus && typeof lgDlgFocus.focus === 'function') lgDlgFocus.focus();
    lgDlgFocus = null;
}

function lgInitDlg() {
    const dlg = document.getElementById('lgDlg');
    if (!dlg) return;

    dlg.addEventListener('click', e => {
        const hit = e.target.closest('[data-dlg="close"]');
        if (hit) { e.preventDefault(); lgCloseDlg(); }
    });
    // ESC 关闭 + Tab 焦点圈在对话框内，避免键盘 Tab 跑到被遮住的表单上
    dlg.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); lgCloseDlg(); return; }
        if (e.key !== 'Tab') return;
        const f = [...dlg.querySelectorAll('button, a[href]')].filter(el => el.offsetParent !== null);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
}


/* 恢复码模式：TOTP 框换成单个输入，用于验证器丢失时的兜底 */
function lgSetRecoveryMode(on) {
    const boxes = document.getElementById('otpBoxes');
    const rec = document.getElementById('otpRec');
    const link = document.getElementById('otpUseRec');
    if (!boxes || !rec) return;
    boxes.classList.toggle('off', on);
    rec.classList.toggle('on', on);
    if (link) link.textContent = on ? '使用动态码' : '使用恢复码';
    const target = on ? document.getElementById('lgRecovery') : document.querySelector('#otpBoxes input');
    if (target) target.focus();
}

async function doLogin() {
    const u = (document.getElementById('lgUser')?.value || '').trim();
    const p = document.getElementById('lgPass')?.value || '';
    const c = (document.getElementById('lgCaptcha')?.value || '').trim();

    lgClearError();
    ['userCtl', 'passCtl', 'capCtl'].forEach(id => lgMarkErr(id, false));

    if (!u) { lgMarkErr('userCtl', true); lgError('请输入管理员账号'); document.getElementById('lgUser')?.focus(); return; }
    if (!p) { lgMarkErr('passCtl', true); lgError('请输入登录密码'); document.getElementById('lgPass')?.focus(); return; }
    if (!c) { lgMarkErr('capCtl', true); lgError('请输入图形验证码'); document.getElementById('lgCaptcha')?.focus(); return; }

    const btn = document.getElementById('lgBtn');
    lgSetLoading(btn, true, '正在验证…');
    try {
        const res = await login(u, p, c, '');

        // 2006：密码已通过但账号绑定了 TOTP，需要补动态码
        // 2007：动态码输错（后端仍要求补码，直接停在这一步重试）
        if (res.code === 2006 || res.code === 2007) {
            lgCred = { u, p };
            const acc = document.getElementById('otpAcc');
            if (acc) acc.textContent = u;
            lgResetOtp();
            lgSetRecoveryMode(false);
            lgStep('#step2');
            setTimeout(lgFocusOtp, 120);
            return;
        }
        if (res.code !== 0) {
            lgMarkErr('capCtl', true);
            lgError(res.msg || '登录失败');
            refreshLoginCaptcha();
            return;
        }
        lgCred = null;
        lgLoginOk(u);
    } catch (e) {
        lgError('登录请求失败：' + ((e && e.message) || '网络异常'));
        refreshLoginCaptcha();
    } finally {
        lgSetLoading(btn, false, '登录');
    }
}

function lgLoginOk(u) {
    // 只记住账号名，绝不落盘密码
    try {
        const rm = document.getElementById('lgRemember');
        if (rm && rm.checked) localStorage.setItem(LG_USER_KEY, u);
        else localStorage.removeItem(LG_USER_KEY);
    } catch (e) {
 }
    lgStep('#step3');
    clearTimeout(lgOkTimer);
    lgOkTimer = setTimeout(() => { enterApp(); }, 1200);
}

async function submitTotp() {
    if (!lgCred) { lgStep('#step1'); return; }
    lgClearError('lgErr2');

    const recOn = document.getElementById('otpRec')?.classList.contains('on');
    const code = recOn
        ? (document.getElementById('lgRecovery')?.value || '').trim()
        : Array.from(document.querySelectorAll('#otpBoxes input')).map(i => i.value).join('');

    if (!code) {
        lgError(recOn ? '请输入一次性恢复码' : '请输入动态验证码', 'lgErr2');
        if (!recOn) lgFocusOtp();
        return;
    }
    if (!recOn && code.length < 6) {
        lgError('请输入完整的 6 位动态码', 'lgErr2');
        const empty = Array.from(document.querySelectorAll('#otpBoxes input')).find(i => !i.value);
        if (empty) empty.focus();
        return;
    }

    const btn = document.getElementById('btnVerify');
    lgSetLoading(btn, true, '正在校验…');
    try {
        // 补码请求不再带图形验证码：上一步已验证过，服务端按会话放行
        const res = await login(lgCred.u, lgCred.p, '', code);
        if (res.code === 2007) {
            lgError(res.msg || '动态验证码错误', 'lgErr2');
            lgResetOtp();
            if (!recOn) lgFocusOtp();
            return;
        }
        if (res.code === 2006) {
            lgError(res.msg || '请重新输入动态验证码', 'lgErr2');
            return;
        }
        if (res.code !== 0) {
            lgError(res.msg || '验证失败', 'lgErr2');
            return;
        }
        const u = lgCred.u;
        lgCred = null;
        lgLoginOk(u);
    } catch (e) {
        lgError('验证请求失败：' + ((e && e.message) || '网络异常'), 'lgErr2');
    } finally {
        lgSetLoading(btn, false, '验证并登录');
    }
}

/* 第二步返回第一步：验证码是一次性消费的，必须换一张 */
function lgBackToPassword() {
    lgCred = null;
    lgResetOtp();
    lgSetRecoveryMode(false);
    lgStep('#step1');
    refreshLoginCaptcha();
    document.getElementById('lgPass')?.focus();
}

/* 登录页交互：记住账号、密码显隐、动态码输入框、主题与占位入口 */
function initLoginPage() {
    const user = document.getElementById('lgUser');
    const pass = document.getElementById('lgPass');
    const remember = document.getElementById('lgRemember');
    const eye = document.getElementById('lgEye');
    if (!pass) return;

    try {
        const saved = localStorage.getItem(LG_USER_KEY);
        if (saved) {
            if (user) user.value = saved;
            if (remember) remember.checked = true;
        }
    } catch (e) {
 }

    if (eye) {
        eye.addEventListener('click', () => {
            const show = pass.type === 'password';
            pass.type = show ? 'text' : 'password';
            eye.innerHTML = `<svg class="ic"><use href="#${show ? 'l-eye-off' : 'l-eye'}"/></svg>`;
            eye.title = show ? '隐藏密码' : '显示密码';
            eye.setAttribute('aria-label', eye.title);
            pass.focus();
        });
    }

    // 用户一改输入就撤掉上一次的报错，别让红字一直挂着
    ['lgUser', 'lgPass', 'lgCaptcha'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => {
            lgClearError('lgErr');
            lgMarkErr(id === 'lgUser' ? 'userCtl' : id === 'lgPass' ? 'passCtl' : 'capCtl', false);
        });
    });

    // ---- 动态码 6 格输入 ----
    const boxes = Array.from(document.querySelectorAll('#otpBoxes input'));
    boxes.forEach((b, i) => {
        b.addEventListener('input', () => {
            b.value = b.value.replace(/\D/g, '').slice(0, 1);
            b.classList.toggle('filled', !!b.value);
            if (b.value && i < boxes.length - 1) boxes[i + 1].focus();
            if (boxes.every(x => x.value)) lgClearError('lgErr2');
        });
        b.addEventListener('keydown', e => {
            if (e.key === 'Backspace' && !b.value && i > 0) {
                boxes[i - 1].focus();
                boxes[i - 1].value = '';
                boxes[i - 1].classList.remove('filled');
                e.preventDefault();
            } else if (e.key === 'ArrowLeft' && i > 0) {
                boxes[i - 1].focus();
            } else if (e.key === 'ArrowRight' && i < boxes.length - 1) {
                boxes[i + 1].focus();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                submitTotp();
            }
        });
        b.addEventListener('paste', e => {
            const t = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\D/g, '');
            if (!t) return;
            e.preventDefault();
            // 粘进来的是恢复码（长串）：直接切到恢复码模式，别截断丢字符
            if (t.length > 6) {
                lgSetRecoveryMode(true);
                const rec = document.getElementById('lgRecovery');
                if (rec) rec.value = t;
                return;
            }
            t.split('').forEach((ch, k) => {
                if (boxes[k]) { boxes[k].value = ch; boxes[k].classList.add('filled'); }
            });
            boxes[Math.min(t.length, boxes.length - 1)].focus();
            lgClearError('lgErr2');
        });
    });

    document.getElementById('otpUseRec')?.addEventListener('click', () => {
        const rec = document.getElementById('otpRec');
        lgSetRecoveryMode(!rec?.classList.contains('on'));
    });
    document.getElementById('lgRecovery')?.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); submitTotp(); }
    });
    document.getElementById('btnVerify')?.addEventListener('click', submitTotp);
    document.getElementById('otpBack')?.addEventListener('click', lgBackToPassword);
    document.getElementById('otpBack2')?.addEventListener('click', lgBackToPassword);

    document.getElementById('okEnter')?.addEventListener('click', () => {
        clearTimeout(lgOkTimer);
        enterApp();
    });
    document.getElementById('lgRelogin')?.addEventListener('click', () => {
        clearTimeout(lgOkTimer);
        lgBackToPassword();
    });

    // ---- 主题 / 帮助 / 未开放入口 ----
    const themeBtn = document.getElementById('lgTheme');
    if (themeBtn) {
        const paint = () => {
            const dark = appliedTheme() === 'dark';
            themeBtn.innerHTML = `<svg class="ic"><use href="#${dark ? 'l-sun' : 'l-moon'}"/></svg>`;
            themeBtn.title = dark ? '切换浅色模式' : '切换深色模式';
        };
        paint();
        themeBtn.addEventListener('click', () => {
            toggleTheme();
            paint();
            // 验证码有明暗两套底图，换主题要跟着换一张
            refreshLoginCaptcha();
        });
    }
    lgInitDlg();
    document.getElementById('lgHelp')?.addEventListener('click', () => {
        lgOpenDlg('帮助与支持', `
            <p>登录相关说明见部署包 <code>docs/</code> 目录中的使用手册；也可以在开源仓库提交反馈，附上版本号与复现步骤会更快处理。</p>
            ${lgRepoHtml(false)}`);
    });
    document.getElementById('lgSupport')?.addEventListener('click', e => {
        e.preventDefault();
        lgOpenDlg('联系技术支持', `
            <p>本项目在 <b>GitHub</b> / <b>Gitee</b> 开源托管。遇到问题可以前往仓库发起 <b>Issue</b>，写清现象与复现步骤即可。</p>
            ${lgRepoHtml(true)}`);
    });
    // 自助改密需要邮箱/短信通道，这里只能引导联系超级管理员，不能假装有流程
    document.getElementById('lgForgot')?.addEventListener('click', e => {
        e.preventDefault();
        lgOpenDlg('找回密码', `
            <p>后台账号的密码由<b>超级管理员</b>在「管理员」页面重置，系统不提供邮件 / 短信自助找回，因此这里没有「发送验证码」流程。</p>
            <h4>如果你还能登录其他超管账号</h4>
            <ul>
                <li>进入「管理员」页 → 选中忘记密码的账号 → 重置密码，改完立即生效。</li>
                <li>重置会一并清掉该账号的登录会话，被重置的账号需要重新登录。</li>
            </ul>
            <h4>如果超管账号也进不去</h4>
            <p>用服务器命令行直接改库（把哈希换成新密码的 bcrypt 值）：</p>
            <p class="dlg-note"><code>php -r "echo password_hash('新密码', PASSWORD_BCRYPT), PHP_EOL;"</code><br>
            再执行 <code>UPDATE nb_admins SET password='&lt;哈希&gt;' WHERE username='admin';</code></p>
            <p>数据库访问方式见部署包 <code>docs/GUIDE.md</code>；如无法自行处理，可到仓库提 Issue 并附版本号。</p>
            ${lgRepoHtml(true)}`, { long: true, closeText: '关闭' });
    });
    // ---- 页脚三项：隐私政策 / 服务条款 / 系统状态 ----
    // 登录页处在未认证状态，这三项不能跳外链（没有官网可跳），统一用站内对话框，
    // 内容按「本部署实例」的实际行为写，不写通用的空话。
    document.getElementById('lgPrivacy')?.addEventListener('click', e => {
        e.preventDefault();
        lgOpenDlg('隐私政策', `
            <p class="dlg-meta">适用于本管理后台的运维人员与授权管理员。本系统为私有部署，数据保存在你自己的服务器上。</p>

            <h4>一、我们收集哪些信息</h4>
            <ul>
                <li><b>账号信息</b>：管理员用户名、昵称、角色与权限、密码的 bcrypt 哈希（不保存明文）。</li>
                <li><b>登录与操作记录</b>：登录时间、IP、User-Agent、操作动作与结果、字段级修改前后值，用于审计与追责。</li>
                <li><b>业务数据</b>：你在系统内创建的软件、用户、卡密、订单、公告等内容。</li>
                <li><b>运行日志</b>：接口调用量、耗时、失败原因、异常堆栈，用于排查故障。</li>
            </ul>

            <h4>二、Cookie 与本地存储</h4>
            <ul>
                <li><code>nb_admin_sid</code>：登录会话标识，HttpOnly，供浏览器自动携带。</li>
                <li><code>nb_entry</code>：后台入口凭证，用于隐藏后台地址，30 天有效。</li>
                <li><code>nb_theme</code>、<code>nb_admin_mini</code>、<code>nb_lg_user</code>：仅保存在浏览器本地，记录主题、侧栏折叠与「记住账号」，不含密码。</li>
            </ul>

            <h4>三、信息如何使用</h4>
            <p>仅用于身份认证、权限校验、风控（异常登录 / 暴力破解识别）、故障排查与审计。系统不含任何统计 SDK、广告 SDK，也不会把数据上传到第三方。</p>

            <h4>四、保存与删除</h4>
            <p>数据保存在本实例的数据库与 <code>logs/</code> 目录，保留时长由站点管理员在「系统设置」与备份策略中决定。删除对应账号或清理日志即完成删除；备份文件中的历史副本需自行按备份周期淘汰。</p>

            <h4>五、你的权利</h4>
            <p>可联系本实例的管理员查询、更正或删除你的账号信息。由于是私有部署，数据控制者即本实例的运营方，而非软件作者。</p>

            <p class="dlg-note">提示：本页是系统内置的通用说明，不构成法律意见。对外提供服务前，请按你所在地区的法规补充运营主体、联系方式与投诉渠道。</p>`,
            { long: true, closeText: '关闭' });
    });

    document.getElementById('lgTerms')?.addEventListener('click', e => {
        e.preventDefault();
        lgOpenDlg('服务条款', `
            <p class="dlg-meta">本条款约束对本管理后台的访问与使用。软件本身的授权范围以部署包内的 <code>LICENSE</code> 为准。</p>

            <h4>一、账号与凭证</h4>
            <ul>
                <li>账号仅限本人使用，不得共用、出租或转借；因共用导致的越权操作由账号持有人承担。</li>
                <li>请使用足够强度的密码并开启二次验证（2FA）；发现异常登录应立即改密并检查审计日志。</li>
            </ul>

            <h4>二、允许的使用</h4>
            <p>在自有或自主控制的服务器上部署、配置、运营本系统，用于自身的授权与发卡业务。后台内的配置修改属于正常使用。</p>

            <h4>三、禁止的行为</h4>
            <ul>
                <li>破解、绕过或伪造授权校验与加密通信；</li>
                <li>移除或篡改版权声明、许可标识；</li>
                <li>将本系统转售、分发或为他人提供「代验证 / 代发卡」服务；</li>
                <li>用于违反法律法规的业务，或存储、处理非法内容。</li>
            </ul>

            <h4>四、数据与备份</h4>
            <p>数据的完整性由运营方自行负责。系统提供备份与完整性校验功能，但<b>不承诺</b>在硬件故障、误删或攻击下一定可恢复；请自行建立异地备份。</p>

            <h4>五、服务可用性</h4>
            <p>本系统为自托管软件，不提供 SLA。升级前请阅读更新说明并先备份；强制更新会在低于最低支持版本时锁定后台。</p>

            <h4>六、责任限制</h4>
            <p>在法律允许的最大范围内，软件作者不对因使用或无法使用本系统造成的间接损失、数据丢失、业务中断承担责任。</p>

            <h4>七、条款变更</h4>
            <p>条款随版本更新调整，以部署包内最新 <code>LICENSE</code> 与本文为准。继续使用即视为接受变更。</p>`,
            { long: true, closeText: '关闭' });
    });

    document.getElementById('lgStatus')?.addEventListener('click', e => {
        e.preventDefault();
        // 先渲染骨架再探活：接口慢时用户能看到「检测中」而不是空白弹窗
        const row = (name, cls, val) =>
            `<div class="st-row ${cls}"><span class="dot"></span><span class="nm">${esc(name)}</span><span class="vl">${esc(val)}</span></div>`;
        lgOpenDlg('系统状态', `
            <p class="dlg-meta">实时探测本实例的接口连通性。</p>
            <div class="st-list" id="lgStList">
                ${row('管理接口', 'busy', '检测中…')}
                ${row('静态资源', 'busy', '检测中…')}
                ${row('服务端时间', 'busy', '—')}
                ${row('系统版本', 'busy', '—')}
            </div>
            <p class="dlg-note" id="lgStNote">正在向服务端发起探活请求…</p>`, {
            long: true,
            closeText: '关闭',
            onOpen: lgProbeStatus,
        });
    });

    document.getElementById('loginPage')?.addEventListener('click', e => {
        const a = e.target.closest('[data-soon]');
        if (!a) return;
        e.preventDefault();
        toast('「' + a.dataset.soon + '」暂未开放，请使用账号密码登录');
    });
}

/** 系统状态探活：ping 接口 + 一张静态资源，两者都通才算正常 */
async function lgProbeStatus() {
    const list = document.getElementById('lgStList');
    const note = document.getElementById('lgStNote');
    if (!list) return;

    const setRow = (i, cls, val) => {
        const el = list.children[i];
        if (!el) return;
        el.className = 'st-row ' + cls;
        const v = el.querySelector('.vl');
        if (v) v.textContent = val;
    };

    const t0 = performance.now();
    let apiOk = false, ver = '';
    try {
        const res = await api('ping', {}, true);
        if (res && res.code === 0) {
            apiOk = true;
            ver = (res.data && res.data.version) || '';
            const t = (res.data && res.data.time_text) || '';
            setRow(2, 'ok', t || '正常');
            setRow(3, 'ok', ver || '未知');
        }
    } catch (err) { /* 失败在下面统一反馈 */ }
    const ms = Math.round(performance.now() - t0);
    setRow(0, apiOk ? 'ok' : 'err', apiOk ? '正常 · ' + ms + ' ms' : '不可达');

    // 静态资源：拿当前页样式表再请求一次，能读到字节数说明 Web 服务正常
    let assetOk = false;
    try {
        const link = document.querySelector('link[rel="stylesheet"]');
        if (link) {
            const r = await fetch(link.href, { cache: 'no-store' });
            assetOk = r.ok;
        }
    } catch (err) { }
    setRow(1, assetOk ? 'ok' : 'err', assetOk ? '正常' : '加载失败');

    if (note) {
        note.textContent = apiOk
            ? '服务运行正常。若后台操作报错，请查看 logs/ 目录下的运行日志。'
            : '管理接口不可达。请确认 PHP 服务、数据库连接与 index.php 是否正常，再看 logs/ 下的错误记录。';
    }
}

function doLogout() {
    confirmBox('退出登录', '确定要退出管理后台吗？', async () => {
        try { await api('logout', {}, true); } catch (e) {
 }
        setToken('');
        setSessionKey('');
        location.reload();
    });
}

/* ---------------- 首屏遮罩 ----------------
 * 遮罩不能一开始就撤：此时 #app 的侧栏 / 菜单 / 内容区都还是空的，
 * 撤早了用户看到的就是一整块空白（深色下尤其像坏了）。
 * 统一在「登录页已渲染」或「首个页面已渲染」之后调用本函数。
 */
function hideBoot() {
    const mask = document.getElementById('bootMask');
    if (!mask || mask.classList.contains('hide')) return;
    mask.classList.add('out');
    setTimeout(() => mask.classList.add('hide'), 180);
}

async function enterApp() {

    await pagesReady;

    document.getElementById('loginPage').style.display = 'none';
    document.getElementById('app').style.display = 'block';

    // 内容区先铺骨架：go() 之前以及页面内部首个请求返回前，这里原本是空白
    showSkeleton();

    const a = S.admin || {};
    const nick = a.nickname || a.username || 'A';
    const nameEl = document.getElementById('topName');
    const roleEl = document.getElementById('topRole');
    const avaEl = document.getElementById('topAvatar');
    const popEl = document.getElementById('popServer');
    if (nameEl) nameEl.textContent = nick;
    if (roleEl) roleEl.textContent = a.role_text || '-';
    if (avaEl) avaEl.textContent = (String(nick).charAt(0) || 'A').toUpperCase();
    if (popEl) popEl.textContent = `${a.username || '-'} · ${a.role_text || '管理员'}`;
    const sfMeta = document.querySelector('.sf-meta');
    if (sfMeta) sfMeta.textContent = `v${window.NB_V || ''} · 授权与发卡管理`;

    // 先把首个页面画出来再撤遮罩，然后才去发版本检查请求。
    // 顺序不能反过来：system_update_check 是一次真实网络往返，等它回来才 go()
    // 就是刷新时那几百毫秒到几秒的空白期。
    go(currentFromHash());
    hideBoot();

    checkUpdate();
}

/** 版本检查：纯提示性质，不阻塞首屏 */
async function checkUpdate() {
    try {
        const res = await api('system_update_check', { force: 1 }, true);
        if (res.code === 0 && res.data && res.data.latest) {
            const cur = res.data.current_version || '';
            const latest = res.data.latest.latest_version || '';
            if (cur && latest && compareVersion(cur, latest) < 0) {
                if (res.data.latest.force_update) {
                    // 低于最低版本线（min_version）：强制封锁弹窗，后台不可用直至更新
                    showForceUpdateModal(cur, latest, res.data.latest);
                    return;
                }
                // 常规新版本：普通提示框（可关闭，不阻断后台使用；点击可跳转系统更新页）
                showUpdateNoticeModal(cur, latest, res.data.latest);
            }
        }
    } catch (e) {
    }
}

/** 常规更新提示框：检测到新版本但未低于最低版本线时弹出，可关闭/可跳转系统更新页 */
function showUpdateNoticeModal(cur, latest, info) {
    if (document.getElementById('updateNoticeModal')) return;
    const notes = (info && info.release_notes) || [];
    const overlay = document.createElement('div');
    overlay.id = 'updateNoticeModal';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9500;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center';
    overlay.innerHTML = `
    <div style="max-width:440px;width:92%;border:1px solid rgba(96,165,250,.35);border-radius:14px;background:var(--card-bg,#1a1a2e);overflow:hidden;box-shadow:0 12px 48px rgba(0,0,0,.6)">
        <div style="padding:24px 24px 12px;text-align:center">
            <div style="width:52px;height:52px;margin:0 auto 12px;border-radius:50%;background:rgba(96,165,250,.15);display:flex;align-items:center;justify-content:center">
                <i class="bi bi-cloud-arrow-up" style="font-size:26px;color:#60a5fa"></i>
            </div>
            <h3 style="font-size:17px;margin-bottom:6px;color:var(--text,#e2e8f0)">发现系统新版本</h3>
            <p style="font-size:13px;color:var(--text-sub,#94a3b8);line-height:1.7;margin-bottom:0">
                当前 <b>v${esc(cur)}</b> → 新版本 <b style="color:#60a5fa">v${esc(latest)}</b><br>
                可在「系统更新」页一键在线升级（自动备份 + 完整性校验）。
            </p>
        </div>
        ${notes.length ? `<div style="margin:0 24px 12px;max-height:150px;overflow-y:auto;background:var(--bg-alt,#0f0f1a);border-radius:8px;padding:10px 14px">
            <div style="font-size:12px;color:var(--text-sub,#64748b);margin-bottom:4px">v${esc(latest)} 更新内容</div>
            <ul style="list-style:none;padding:0;margin:0">
                ${notes.map(n => `<li style="padding:2px 0 2px 12px;position:relative;font-size:12.5px;color:var(--text-sub,#94a3b8);line-height:1.5">
                    <span style="position:absolute;left:0;top:10px;width:4px;height:4px;border-radius:50%;background:var(--text-faint,#475569)"></span>${esc(n)}</li>`).join('')}
            </ul>
        </div>` : ''}
        <div style="padding:0 24px 20px;display:flex;gap:10px">
            <button class="btn ghost" id="noticeLaterBtn" style="flex:1;text-align:center;padding:10px;border-radius:8px;font-size:14px;cursor:pointer">稍后再说</button>
            <button class="btn success" id="noticeGoUpdateBtn" style="flex:1.2;text-align:center;padding:10px;border-radius:8px;font-size:14px;cursor:pointer">前往系统更新</button>
        </div>
    </div>`;
    document.body.appendChild(overlay);

    const close = () => { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); };
    const laterBtn = overlay.querySelector('#noticeLaterBtn');
    if (laterBtn) laterBtn.addEventListener('click', close);
    const goBtn = overlay.querySelector('#noticeGoUpdateBtn');
    if (goBtn) goBtn.addEventListener('click', () => { close(); go('system_update'); });
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
}

function showSystemCheckError(msg) {
    if (document.getElementById('sysCheckErrorModal')) return;
    const overlay = document.createElement('div');
    overlay.id = 'sysCheckErrorModal';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center';
    overlay.innerHTML = `
    <div style="max-width:420px;width:92%;border:1px solid rgba(239,68,68,.4);border-radius:14px;background:var(--card-bg,#1a1a2e);overflow:hidden;box-shadow:0 12px 48px rgba(0,0,0,.6)">
        <div style="padding:28px 24px 16px;text-align:center">
            <div style="width:56px;height:56px;margin:0 auto 14px;border-radius:50%;background:rgba(239,68,68,.18);display:flex;align-items:center;justify-content:center">
                <i class="bi bi-shield-exclamation" style="font-size:28px;color:#f87171"></i>
            </div>
            <h3 style="font-size:18px;margin-bottom:8px;color:var(--text,#e2e8f0)">后台启动失败</h3>
            <p style="font-size:13px;color:var(--text-sub,#94a3b8);line-height:1.7;margin-bottom:0">
                ${esc(msg)}<br><br>
                系统更新组件缺失或损坏，后台无法启动。请联系管理员修复。
            </p>
        </div>
        <div style="padding:0 24px 20px">
            <button class="btn block ghost" id="sysCheckReload" style="display:block;width:100%;text-align:center;padding:12px;border:none;border-radius:8px;font-size:14px;cursor:pointer">重新加载</button>
        </div>
    </div>`;
    document.body.appendChild(overlay);
    const reloadBtn = overlay.querySelector('#sysCheckReload');
    if (reloadBtn) reloadBtn.addEventListener('click', () => location.reload());
}

function compareVersion(a, b) {
    const pa = (a || '0').replace(/^v/i, '').split('.').map(Number);
    const pb = (b || '0').replace(/^v/i, '').split('.').map(Number);
    // 必须比完整段数：只比前三段会把 2.66.4.35 与 2.66.4.36 判成相等，
    // 首页更新弹窗（checkUpdate）永远不触发（2.66.4.36 修复）。
    const n = Math.max(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
        const va = pa[i] || 0, vb = pb[i] || 0;
        if (va < vb) return -1;
        if (va > vb) return 1;
    }
    return 0;
}

function showForceUpdateModal(cur, latest, info) {
    if (document.getElementById('forceUpdateModal')) return;

    const downloadUrl = info.download_url || '';
    const sha256 = info.sha256 || '';
    const notes = info.release_notes || [];
    const overlay = document.createElement('div');
    overlay.id = 'forceUpdateModal';

    overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center';
    overlay.innerHTML = `
    <div style="max-width:460px;width:92%;border:1px solid rgba(239,68,68,.4);border-radius:14px;background:var(--card-bg,#1a1a2e);overflow:hidden;box-shadow:0 12px 48px rgba(0,0,0,.6)">
        <div style="padding:28px 24px 16px;text-align:center">
            <div style="width:56px;height:56px;margin:0 auto 14px;border-radius:50%;background:rgba(239,68,68,.18);display:flex;align-items:center;justify-content:center">
                <i class="bi bi-exclamation-triangle-fill" style="font-size:28px;color:#f87171"></i>
            </div>
            <h3 style="font-size:18px;margin-bottom:8px;color:var(--text,#e2e8f0)">系统需要强制更新</h3>
            <p style="font-size:13px;color:var(--text-sub,#94a3b8);line-height:1.7;margin-bottom:0">
                当前版本 <b style="color:#f87171">v${esc(cur)}</b> 已停止支持，后台功能已被锁定。<br>
                请更新到 <b style="color:#4ade80">v${esc(latest)}</b> 后刷新页面恢复使用。
            </p>
        </div>
        ${notes.length ? `<div style="margin:0 24px 14px;max-height:160px;overflow-y:auto;background:var(--bg-alt,#0f0f1a);border-radius:8px;padding:12px 14px">
            <div style="font-size:12px;color:var(--text-sub,#64748b);margin-bottom:6px">v${esc(latest)} 更新内容</div>
            <ul style="list-style:none;padding:0;margin:0">
                ${notes.map(n => `<li style="padding:2px 0 2px 14px;position:relative;font-size:13px;color:var(--text-sub,#94a3b8);line-height:1.5">
                    <span style="position:absolute;left:2px;top:10px;width:4px;height:4px;border-radius:50%;background:var(--text-faint,#475569)"></span>${esc(n)}</li>`).join('')}
            </ul>
        </div>` : ''}
        <div style="padding:0 24px 20px" id="forceActionArea">
            ${downloadUrl ? `<button class="btn block success" id="forceUpdateBtn" style="display:block;width:100%;text-align:center;padding:12px;margin-bottom:10px;border:none;border-radius:8px;font-size:14px;cursor:pointer">一键更新到 v${esc(latest)}</button>` : '<div style="padding:10px;background:var(--bg-alt,#0f0f1a);border-radius:8px;font-size:13px;color:var(--text-sub,#94a3b8);margin-bottom:10px;text-align:center">请联系管理员获取更新包</div>'}
            <button class="btn ghost block" id="forceRecheckBtn" style="display:block;width:100%;text-align:center">重新检查版本</button>
        </div>
        <div style="padding:10px 24px 16px;border-top:1px solid var(--border,rgba(255,255,255,.08));font-size:12px;color:var(--text-faint,#475569);text-align:center">
            一键更新会自动下载、校验并安装更新包，完成后自动刷新
        </div>
    </div>`;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', e => {

        const tag = e.target.tagName;
        if (tag !== 'BUTTON' && tag !== 'A' && tag !== 'I') {
            e.stopPropagation();
            e.preventDefault();
        }
    });

    const blockKey = e => {

        if (e.key === 'F5' || (e.ctrlKey && e.key === 'r')) return;
        e.preventDefault();
        e.stopPropagation();
    };
    document.addEventListener('keydown', blockKey, { capture: true });

    const blockHash = e => { e.preventDefault(); e.stopPropagation(); };
    window.addEventListener('hashchange', blockHash, { capture: true });

    const recheckBtn = overlay.querySelector('#forceRecheckBtn');
    if (recheckBtn) {
        recheckBtn.addEventListener('click', () => location.reload());
    }

    const updateBtn = overlay.querySelector('#forceUpdateBtn');
    if (updateBtn) {
        updateBtn.addEventListener('click', () => {
            doForceUpdate(info, overlay, updateBtn);
        });
    }
}

async function doForceUpdate(info, overlay, btn) {
    const actionArea = overlay.querySelector('#forceActionArea');
    if (!actionArea) return;

    btn.disabled = true;
    btn.textContent = '正在下载并安装更新...';
    btn.style.opacity = '0.7';

    try {
        const res = await api('system_update_do', {
            download_url: info.download_url,
            sha256: info.sha256,
            version: info.latest_version,
            build: info.latest_build || 0,
        }, true);

        if (res.code === 0) {
            const d = res.data || {};
            actionArea.innerHTML = `
                <div style="text-align:center;padding:20px 0">
                    <div style="width:52px;height:52px;margin:0 auto 12px;border-radius:50%;background:rgba(34,197,94,.15);display:flex;align-items:center;justify-content:center">
                        <i class="bi bi-check-lg" style="font-size:26px;color:#4ade80"></i>
                    </div>
                    <h4 style="font-size:16px;margin-bottom:6px;color:var(--text,#e2e8f0)">更新完成</h4>
                    <p style="font-size:13px;color:var(--text-sub,#94a3b8);line-height:1.6;margin-bottom:16px">
                        已更新 ${d.updated_files || 0} 个文件<br>
                        备份目录：${esc(d.backup_path || '-')}
                    </p>
                    <button class="btn block success" id="forceReloadBtn" style="display:block;width:100%;text-align:center;padding:12px;border:none;border-radius:8px;font-size:14px;cursor:pointer">刷新后台</button>
                </div>`;
            const reloadBtn = actionArea.querySelector('#forceReloadBtn');
            if (reloadBtn) {
                reloadBtn.addEventListener('click', () => location.reload());
            }
        } else {
            btn.disabled = false;
            btn.textContent = `一键更新到 v${info.latest_version}`;
            btn.style.opacity = '1';

            const errTip = overlay.querySelector('#forceErrTip');
            if (errTip) errTip.remove();
            const tip = document.createElement('div');
            tip.id = 'forceErrTip';
            tip.style.cssText = 'padding:8px 12px;border-radius:6px;background:rgba(239,68,68,.12);color:#f87171;font-size:12px;margin-bottom:10px;text-align:center';
            tip.textContent = res.msg || '更新失败';
            actionArea.insertBefore(tip, btn);
        }
    } catch (e) {
        btn.disabled = false;
        btn.textContent = `一键更新到 v${info.latest_version}`;
        btn.style.opacity = '1';
        const errTip = overlay.querySelector('#forceErrTip');
        if (errTip) errTip.remove();
        const tip = document.createElement('div');
        tip.id = 'forceErrTip';
        tip.style.cssText = 'padding:8px 12px;border-radius:6px;background:rgba(239,68,68,.12);color:#f87171;font-size:12px;margin-bottom:10px;text-align:center';
        tip.textContent = '网络错误：' + (e.message || '请求失败');
        actionArea.insertBefore(tip, btn);
    }
}

(async function boot() {

    const lgForm = document.getElementById('lgForm');
    if (lgForm) {
        // 三步都在同一个 form 里：回车提交走 step1，step2 的回车由输入框自己接
        lgForm.addEventListener('submit', e => {
            e.preventDefault();
            if (document.getElementById('step2')?.classList.contains('on')) submitTotp();
            else doLogin();
        });
        initLoginPage();
    }

    // 验证码整块都可点（点击热区覆盖右上角刷新图标）
    const capFrame = document.getElementById('capFrame');
    if (capFrame) {
        const lp = document.getElementById('loginPage');
        if (lp && lp.style.display !== 'none') refreshLoginCaptcha();
        capFrame.addEventListener('click', refreshLoginCaptcha);
    }

    const outBtn = document.querySelector('[data-logout]');
    if (outBtn) outBtn.addEventListener('click', e => { e.preventDefault(); doLogout(); });

    // 头像下拉：点开 / 点外面关闭 / Esc 关闭
    const profBtn = document.getElementById('profBtn');
    const profPop = document.getElementById('profPop');
    if (profBtn && profPop) {
        const setPop = on => {
            profPop.classList.toggle('show', on);
            profBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
        };
        profBtn.addEventListener('click', e => {
            if (e.target.closest('a')) return;
            setPop(!profPop.classList.contains('show'));
        });
        document.addEventListener('click', e => {
            if (!profBtn.contains(e.target)) setPop(false);
        });
        document.addEventListener('keydown', e => { if (e.key === 'Escape') setPop(false); });
    }

    // 侧边栏折叠（记忆到 localStorage）：宽度与菜单展开状态一起过渡
    const shell = document.getElementById('appShell');
    const miniBtn = document.getElementById('btnMini');
    if (shell && miniBtn) {
        const applyMini = on => {
            shell.classList.toggle('mini', on);
            try { localStorage.setItem('nb_admin_mini', on ? '1' : '0'); } catch (e) {}
            setMiniMode(on);
        };
        if (localStorage.getItem('nb_admin_mini') === '1') applyMini(true);
        miniBtn.addEventListener('click', () => applyMini(!shell.classList.contains('mini')));
    }

    // 顶栏菜单搜索：实时过滤侧边栏，回车跳到第一个命中项
    const searchInput = document.getElementById('menuSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', () => filterMenu(searchInput.value.trim()));
        searchInput.addEventListener('keydown', e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const first = document.querySelector('#menu [data-page]:not(.is-hide)');
            if (first) { go(first.dataset.page); searchInput.blur(); }
        });
    }

    initTheme();
    const themeBtn = document.getElementById('btnTheme');
    if (themeBtn) {
        const paintThemeBtn = () => {
            const dark = appliedTheme() === 'dark';
            themeBtn.innerHTML = dark ? '<i class="bi bi-sun"></i>' : '<i class="bi bi-moon-stars"></i>';
            themeBtn.title = dark ? '切换到浅色模式' : '切换到深色模式';
        };
        paintThemeBtn();
        themeBtn.addEventListener('click', () => { toggleTheme(); paintThemeBtn(); });
    }

    window.addEventListener('hashchange', () => {
        if (S.admin) go(currentFromHash());
    });

    const maybeLoggedIn = useCookieSession() || !!S.token;
    if (maybeLoggedIn) {
        try {
            const res = await api('profile', { op: 'get' }, true);
            if (res.code === 0) {
                S.admin = res.data;
                enterApp();
                return;
            }
        } catch (e) {
 }

        setToken('');
        setSessionKey('');
    }

    const lp = document.getElementById('loginPage');
    if (lp) lp.style.display = 'flex';
    hideBoot();
    refreshLoginCaptcha();

    const userInput = document.getElementById('lgUser');
    if (userInput) userInput.focus();
})();
