<?php
/**
 * Admin handler: ip_ban_op
 * IP 黑名单的增删（新增封禁 / 解除封禁）
 *
 * 入参：
 *   op     add | remove
 *   ips    string[]  要封禁或解除的 IP
 *   reason 备注
 *   duration / unit  限时（duration<=0 = 永久），仅 add 有效
 */

AdminPermission::require($admin, AdminPermission::RT_SECURITY_EVENTS);

$op  = Util::str($requestData, 'op', '');
$ips = $requestData['ips'] ?? [];
if (!is_array($ips)) {
    $ips = preg_split('/[\s,，;；]+/u', (string) $ips) ?: [];
}
$ips = array_values(array_unique(array_filter(array_map('trim', $ips), fn($v) => $v !== '')));

// 解除操作可以只传记录 id（列表里点「解除」/ 批量解除走的就是这条路），
// 此时 ips 本来就是空的 —— 不能拿「没填 IP」把它挡在门外。
$ids = $requestData['ids'] ?? [];
if (!is_array($ids)) {
    $ids = array_filter(array_map('intval', explode(',', (string) $ids)));
}
$ids = array_values(array_unique(array_filter(array_map('intval', $ids), fn($v) => $v > 0)));

$byIds = ($op === 'remove' && $ids);

if (!$ips && !$byIds) {
    Response::error(1001, $op === 'remove' ? '请选择要解除的 IP' : '请填写 IP 地址');
}
if (count($ips) > 500 || count($ids) > 500) {
    Response::error(1001, '单次最多操作 500 个 IP');
}

$reason = mb_substr(Util::str($requestData, 'reason', '管理员封禁'), 0, 250);
$now    = time();

if ($op === 'add') {
    $duration = Util::int($requestData, 'duration', 0);
    $unit     = Util::str($requestData, 'unit', 'day');
    [$expireAt, $durDesc] = Util::durationExpire($duration, $unit, $now);

    $r = IpBan::ban($ips, $reason, $expireAt, (int) ($admin['id'] ?? 0));
    if ($r['count'] === 0) {
        Response::error(1001, '没有可封禁的公网 IP（内网 / 回环 / 非法格式已跳过）');
    }

    $msg = "已封禁 {$r['count']} 个 IP" . $durDesc;
    if ($r['skipped']) {
        $msg .= '，跳过 ' . count($r['skipped']) . ' 个：' . implode('、', array_slice($r['skipped'], 0, 5));
    }
    Audit::log($admin, 'ip_ban', 'IP黑名单(新增)',
        "封禁 {$r['count']} 个 IP{$durDesc}，原因：{$reason}",
        [], [], ['ips' => array_slice($ips, 0, 200), 'skipped' => $r['skipped']]);
    Response::ok(['count' => $r['count'], 'skipped' => $r['skipped']], $msg);
}

if ($op === 'remove') {
    // ids 优先（列表里点「解除」传记录 id），否则按 IP 字符串
    if ($byIds) {
        $n = 0;
        foreach ($ids as $id) {
            $n += IpBan::unbanById((int) $id);
        }
        Audit::log($admin, 'ip_ban', 'IP黑名单(解除)', "解除 {$n} 条 IP 封禁", [], [], ['ids' => $ids]);
        Response::ok(['count' => $n], "已解除 {$n} 条 IP 封禁");
    }

    $n = IpBan::unban($ips);
    Audit::log($admin, 'ip_ban', 'IP黑名单(解除)', "解除 {$n} 个 IP 封禁", [], [], ['ips' => array_slice($ips, 0, 200)]);
    Response::ok(['count' => $n], "已解除 {$n} 个 IP 封禁");
}

Response::error(1001, '未知操作');
