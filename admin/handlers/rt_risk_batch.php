<?php
/**
 * Admin handler: rt_risk_batch
 * ------------------------------------------------------------------
 * 风险会话 / 风险设备的批量处置。
 *
 * 这两页此前每条只有一个操作（解除阻断 / 重置风险），遇到刷号或模拟器集群
 * 只能一条条点。本接口把「常见处置动作」收敛成一次调用：
 *
 *   op = ban_ip        封禁选中行涉及的 IP（可限时）
 *   op = ban_device    拉黑选中行涉及的机器码（复用 device_ban 的语义）
 *   op = kick          踢下线（会话置 status=3）
 *   op = freeze_user   冻结涉及的用户（status=2）
 *   op = ban_user      封禁涉及的用户（status=0，可限时）
 *   op = unblock       解除运行时风险（会话置 CLEAN / 设备分数清零）
 *
 * 入参：
 *   scope  session | device   —— 选中行来自哪个 tab（决定 id 的解释方式）
 *   ids    int[]              —— 会话 id 或设备 id
 *   op     动作名
 *   duration / unit           —— 限时类动作的时长（duration<=0 = 永久）
 *   reason                    —— 备注
 *
 * 权限：沿用 RT_SECURITY_EVENTS（与事件批量一致），
 * 涉及设备黑名单的额外校验 DEVICE_BAN，涉及用户状态的额外校验 USER_EDIT。
 */
AdminPermission::require($admin, AdminPermission::RT_SECURITY_EVENTS);

$scope = Util::str($requestData, 'scope', 'session');
$op    = Util::str($requestData, 'op', '');
$ids   = $requestData['ids'] ?? [];
$reason = mb_substr(Util::str($requestData, 'reason', '管理员批量处置'), 0, 250);

if (!is_array($ids)) {
    $ids = array_filter(array_map('intval', explode(',', (string) $ids)));
}
$ids = array_values(array_unique(array_filter(array_map('intval', $ids), fn($v) => $v > 0)));

if (!$ids) {
    Response::error(1001, '请先勾选记录');
}
if (count($ids) > 500) {
    Response::error(1001, '单次最多操作 500 条');
}
if (!in_array($scope, ['session', 'device'], true)) {
    Response::error(1001, '无效的操作范围');
}

// 限时参数：duration<=0 表示永久
$duration = Util::int($requestData, 'duration', 0);
$unit     = Util::str($requestData, 'unit', 'day');
$now      = time();
[$expireAt, $durDesc] = Util::durationExpire($duration, $unit, $now);

$in = implode(',', $ids);

// ------------------------------------------------------------------
// 取出选中行涉及的用户 / IP / 机器码（按 scope 分两条查询）
// 租户隔离：只允许操作本租户范围内的数据
// ------------------------------------------------------------------
if ($scope === 'session') {
    $rows = Database::all(
        'SELECT s.id, s.user_id, s.ip, s.machine_id, s.token, u.username, u.software_id'
        . ' FROM ' . Database::t('sessions') . ' s'
        . ' LEFT JOIN ' . Database::t('users') . ' u ON u.id = s.user_id'
        . " WHERE s.id IN ($in)"
    );
} else {
    $rows = Database::all(
        'SELECT d.id, d.user_id, d.ip, d.machine_id, d.device_name, u.username, u.software_id'
        . ' FROM ' . Database::t('devices') . ' d'
        . ' LEFT JOIN ' . Database::t('users') . ' u ON u.id = d.user_id'
        . " WHERE d.id IN ($in)"
    );
}

if (!$rows) {
    Response::error(1001, '未找到对应记录');
}

// 租户校验：任一记录越权即整单拒绝（与 device_ban 的口径一致）
foreach ($rows as $r) {
    $sid = (int) ($r['software_id'] ?? 0);
    if ($sid > 0) {
        Tenant::requireTouch($admin, $sid);
    }
}

$userIds = array_values(array_unique(array_filter(array_map(fn($r) => (int) $r['user_id'], $rows))));
$ips     = array_values(array_unique(array_filter(array_map(fn($r) => trim((string) ($r['ip'] ?? '')), $rows))));
$machines = array_values(array_unique(array_filter(array_map(fn($r) => trim((string) ($r['machine_id'] ?? '')), $rows))));
$userIn  = $userIds ? implode(',', $userIds) : '0';
$rowCount = count($rows);

// ------------------------------------------------------------------
// 分派
// ------------------------------------------------------------------
switch ($op) {

    // ---------------- 封 IP ----------------
    case 'ban_ip':
        if (!$ips) {
            Response::error(1001, '选中的记录没有可用 IP');
        }
        $r = IpBan::ban($ips, $reason, $expireAt, (int) ($admin['id'] ?? 0));
        if ($r['count'] === 0) {
            Response::error(1001, '没有可封禁的公网 IP（内网/回环地址已跳过）');
        }
        // 封 IP 后顺手把这些 IP 上的在线会话踢掉，否则对方还能靠旧 token 继续跑
        Database::exec(
            'UPDATE ' . Database::t('sessions') . " SET status = 3 WHERE status = 1 AND ip IN ('"
            . implode("','", array_map(fn($v) => addslashes($v), $ips)) . "')"
        );
        $msg = "已封禁 {$r['count']} 个 IP" . $durDesc;
        if ($r['skipped']) {
            $msg .= '（跳过 ' . count($r['skipped']) . ' 个内网/非法地址）';
        }
        Audit::log($admin, 'rt_risk_batch', '风险处置(封IP)',
            "封禁 {$r['count']} 个 IP{$durDesc}，原因：{$reason}",
            [], [], ['ips' => array_slice($ips, 0, 200), 'skipped' => $r['skipped']]);
        Response::ok(['count' => $r['count'], 'skipped' => $r['skipped']], $msg);
        break;

    // ---------------- 拉黑设备 ----------------
    case 'ban_device':
        AdminPermission::require($admin, AdminPermission::DEVICE_BAN);
        if (!$machines) {
            Response::error(1001, '选中的记录没有机器码');
        }
        $n = 0;
        foreach ($machines as $mid) {
            Database::exec(
                'INSERT INTO ' . Database::t('device_bans')
                . ' (machine_id, reason, admin_id, expire_at, created_at) VALUES (?, ?, ?, ?, ?)'
                . ' ON DUPLICATE KEY UPDATE reason = VALUES(reason), expire_at = VALUES(expire_at),'
                . ' admin_id = VALUES(admin_id)',
                [$mid, $reason, (int) ($admin['id'] ?? 0), $expireAt, $now]
            );
            // 解绑 + 踢下线，与 device_ban 行为一致
            Database::exec(
                'UPDATE ' . Database::t('devices')
                . ' SET status = 0, unbind_at = ?, unbind_reason = ? WHERE machine_id = ?',
                [$now, '拉黑：' . $reason, $mid]
            );
            Database::exec(
                'UPDATE ' . Database::t('sessions') . ' SET status = 3 WHERE machine_id = ?',
                [$mid]
            );
            $n++;
        }
        Audit::log($admin, 'rt_risk_batch', '风险处置(拉黑设备)',
            "拉黑 {$n} 台设备{$durDesc}，原因：{$reason}",
            [], [], ['machine_ids' => array_slice($machines, 0, 200)]);
        Response::ok(['count' => $n], "已拉黑 {$n} 台设备" . $durDesc);
        break;

    // ---------------- 踢下线 ----------------
    case 'kick':
        if ($scope === 'session') {
            $n = Database::exec(
                'UPDATE ' . Database::t('sessions') . " SET status = 3 WHERE id IN ($in) AND status = 1"
            );
        } else {
            // 按设备踢：该机器码上的所有在线会话
            if (!$machines) {
                Response::error(1001, '选中的记录没有机器码');
            }
            $n = Database::exec(
                'UPDATE ' . Database::t('sessions') . " SET status = 3 WHERE status = 1 AND machine_id IN ('"
                . implode("','", array_map(fn($v) => addslashes($v), $machines)) . "')"
            );
        }
        Audit::log($admin, 'rt_risk_batch', '风险处置(踢下线)', "踢下线 {$n} 个会话", [], [], ['ids' => $ids]);
        Response::ok(['count' => $n], "已踢下线 {$n} 个会话");
        break;

    // ---------------- 冻结用户 ----------------
    case 'freeze_user':
        AdminPermission::require($admin, AdminPermission::USER_EDIT);
        if (!$userIds) {
            Response::error(1001, '选中的记录没有关联用户');
        }
        // 冻结同样支持限时：duration<=0 = 永久冻结（ban_expire=0）
        $n = Database::exec(
            'UPDATE ' . Database::t('users') . " SET status = 2, ban_expire = ?, updated_at = ? WHERE id IN ($userIn)",
            [$expireAt, $now]
        );
        Database::exec('UPDATE ' . Database::t('sessions') . " SET status = 3 WHERE user_id IN ($userIn)");
        foreach ($userIds as $uid) {
            Event::emit('user.ban', [
                'user_id' => $uid, 'status' => 2, 'status_text' => '冻结',
                'ban_expire' => $expireAt,
                'admin_id' => (int) ($admin['id'] ?? 0), 'batch' => true, 'time' => $now,
            ]);
        }
        Audit::log($admin, 'rt_risk_batch', '风险处置(冻结用户)',
            "冻结 {$n} 个用户{$durDesc}，原因：{$reason}",
            [], [], ['user_ids' => array_slice($userIds, 0, 200), 'expire_at' => $expireAt]);
        Response::ok(['count' => $n], "已冻结 {$n} 个用户" . $durDesc);
        break;

    // ---------------- 封禁用户 ----------------
    case 'ban_user':
        AdminPermission::require($admin, AdminPermission::USER_EDIT);
        if (!$userIds) {
            Response::error(1001, '选中的记录没有关联用户');
        }
        $n = Database::exec(
            'UPDATE ' . Database::t('users') . " SET status = 0, ban_expire = ?, updated_at = ? WHERE id IN ($userIn)",
            [$expireAt, $now]
        );
        Database::exec('UPDATE ' . Database::t('sessions') . " SET status = 3 WHERE user_id IN ($userIn)");
        foreach ($userIds as $uid) {
            Event::emit('user.ban', [
                'user_id' => $uid, 'status' => 0, 'status_text' => '封禁',
                'ban_expire' => $expireAt,
                'admin_id' => (int) ($admin['id'] ?? 0), 'batch' => true, 'time' => $now,
            ]);
        }
        Audit::log($admin, 'rt_risk_batch', '风险处置(封禁用户)',
            "封禁 {$n} 个用户{$durDesc}，原因：{$reason}",
            [], [], ['user_ids' => array_slice($userIds, 0, 200), 'expire_at' => $expireAt]);
        Response::ok(['count' => $n], "已封禁 {$n} 个用户" . $durDesc);
        break;

    // ---------------- 解除运行时风险 ----------------
    case 'unblock':
        if ($scope === 'session') {
            $n = Database::exec(
                'UPDATE ' . Database::t('sessions')
                . " SET rt_status = 'CLEAN', rt_risk_score = 0, rt_risk_level = 'LOW' WHERE id IN ($in)"
            );
        } else {
            $n = Database::exec(
                'UPDATE ' . Database::t('devices')
                . " SET rt_status = 'CLEAN', rt_risk_score = 0, rt_risk_level = 'LOW', rt_flags = 0"
                . " WHERE id IN ($in)"
            );
        }
        Audit::log($admin, 'rt_risk_batch', '风险处置(解除)', "解除 {$n} 条运行时风险", [], [], ['ids' => $ids]);
        Response::ok(['count' => $n], "已解除 {$n} 条风险");
        break;

    default:
        Response::error(1001, '未知的处置动作');
}
