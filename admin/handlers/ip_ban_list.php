<?php
/**
 * Admin handler: ip_ban_list
 * IP 黑名单列表（与设备黑名单并列，见 lib/IpBan.php）
 */

AdminPermission::require($admin, AdminPermission::RT_SECURITY_VIEW);

$page = max(1, (int) ($requestData['page'] ?? 1));
$size = min(100, max(1, (int) ($requestData['size'] ?? 20)));
$kw   = trim((string) ($requestData['keyword'] ?? ''));
$state = (string) ($requestData['state'] ?? '');   // active | expired | ''

$where  = [];
$params = [];
$now    = time();

if ($kw !== '') {
    $where[] = '(b.ip LIKE ? OR b.reason LIKE ?)';
    $params[] = '%' . $kw . '%';
    $params[] = '%' . $kw . '%';
}
if ($state === 'active') {
    $where[] = '(b.expire_at = 0 OR b.expire_at > ?)';
    $params[] = $now;
} elseif ($state === 'expired') {
    $where[] = 'b.expire_at > 0 AND b.expire_at <= ?';
    $params[] = $now;
}

$whereSql = $where ? ' WHERE ' . implode(' AND ', $where) : '';

$base = 'SELECT b.id, b.ip, b.reason, b.admin_id, b.expire_at, b.created_at, a.username AS admin_name'
    . ' FROM ' . Database::t('ip_bans') . ' b'
    . ' LEFT JOIN ' . Database::t('admins') . ' a ON a.id = b.admin_id'
    . $whereSql;

[$total, $rows] = Database::paginate($base, $params, $page, $size, 'b.id DESC');

$list = array_map(function ($b) use ($now) {
    $expire = (int) $b['expire_at'];
    return [
        'id'         => (int) $b['id'],
        'ip'         => $b['ip'],
        'reason'     => $b['reason'],
        'admin_name' => $b['admin_name'] ?? '-',
        'permanent'  => $expire === 0,
        'expire_at'  => $expire === 0 ? '' : Util::date($expire),
        'expire_ts'  => $expire,
        'active'     => $expire === 0 || $expire > $now,
        'created_at' => Util::date((int) $b['created_at']),
        'created_ts' => (int) $b['created_at'],
    ];
}, $rows);

// 概览：生效中 / 永久 / 已过期（不受筛选影响，方便对比）
$all = Database::one(
    'SELECT COUNT(*) AS total,'
    . ' SUM(CASE WHEN expire_at = 0 THEN 1 ELSE 0 END) AS permanent,'
    . ' SUM(CASE WHEN expire_at > 0 AND expire_at > ? THEN 1 ELSE 0 END) AS timed,'
    . ' SUM(CASE WHEN expire_at > 0 AND expire_at <= ? THEN 1 ELSE 0 END) AS expired'
    . ' FROM ' . Database::t('ip_bans'),
    [$now, $now]
) ?: [];

Response::ok([
    'total' => $total,
    'page'  => $page,
    'size'  => $size,
    'pages' => (int) ceil($total / $size),
    'overview' => [
        'total'     => (int) ($all['total'] ?? 0),
        'permanent' => (int) ($all['permanent'] ?? 0),
        'active'    => (int) (($all['permanent'] ?? 0) + ($all['timed'] ?? 0)),
        'expired'   => (int) ($all['expired'] ?? 0),
    ],
    'list'  => $list,
]);
