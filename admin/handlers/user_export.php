<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * admin action: user_export
 * 导出用户为 CSV / TXT
 *
 * 说明：
 *  - 分块读取（2000 条/批）后逐行输出，不再一次性把全部结果集读进内存；
 *  - 导出上限 200000 条，超出时通过 X-Export-Truncated 响应头告知前端；
 *  - CSV 单元格做公式注入防护（Util::csvSafe）。
 */

$format = Util::str($input, 'format', 'csv');
$limit  = min(200000, max(1, Util::int($input, 'limit', 10000)));

// 筛选条件
$where  = ['1=1'];
$params = [];
// 2026-10-06 审计：导出外带修复 —— 租户管理员仅可导出自己软件范围下的用户（此前可整库导出）
Tenant::applyPositional($where, $params);
$keyword = Util::str($input, 'keyword', '');
if ($keyword !== '') {
    $where[] = '(username LIKE ? OR nickname LIKE ? OR email LIKE ?)';
    $kw = '%' . $keyword . '%';
    $params[] = $kw; $params[] = $kw; $params[] = $kw;
}
$status = Util::str($input, 'status', '');
if ($status !== '' && in_array($status, ['0', '1', '2'], true)) {
    $where[] = 'status = ?';
    $params[] = (int) $status;
}
$groupId = Util::int($input, 'group_id', 0);
if ($groupId > 0) {
    $where[] = 'group_id = ?';
    $params[] = $groupId;
}

$whereSql = implode(' AND ', $where);

// 先算总数，用于判断是否被截断（UI 可能允许填 100000，这里不再静默砍）。
// 计数失败时退化为「按上限导出」，绝不能因为计数异常就导出 0 条。
$total = null;
try {
    $total = (int) Database::value(
        'SELECT COUNT(*) FROM ' . Database::t('users') . ' u WHERE ' . $whereSql,
        $params
    );
} catch (Throwable $e) {
    $total = null;
}
$exportN = $total === null ? $limit : min($limit, $total);

// 软件名映射（数量通常只有几十个，一次读入可接受）
$swName = [];
foreach (Software::options() as $s) {
    $swName[(int) $s['id']] = (string) $s['name'];
}

Audit::log($admin, 'user_export', '用户导出', '导出 ' . $exportN . " 条用户记录（{$format}）",
    [], [], ['format' => $format, 'count' => $exportN, 'total' => $total, 'truncated' => $total !== null && $total > $exportN]);

$filename = 'users_' . date('Ymd_His') . '.' . ($format === 'txt' ? 'txt' : 'csv');
header('Content-Type: ' . ($format === 'txt' ? 'text/plain' : 'text/csv') . '; charset=utf-8');
header('Content-Disposition: attachment; filename="' . $filename . '"');
header('Cache-Control: no-store');
header('X-Export-Total: ' . ($total === null ? 'unknown' : $total));
header('X-Export-Rows: ' . ($total === null ? 'unknown' : $exportN));
header('X-Export-Truncated: ' . ($total !== null && $total > $exportN ? '1' : '0'));

// BOM 让 Excel 正确识别 UTF-8
echo "\xEF\xBB\xBF";

if ($exportN === 0) {
    exit;
}

$sql = 'SELECT u.*, g.name AS group_name FROM ' . Database::t('users') . ' u'
     . ' LEFT JOIN ' . Database::t('groups') . ' g ON g.id = u.group_id'
     . ' WHERE ' . $whereSql
     . ' ORDER BY u.id DESC';

if ($format === 'txt') {
    // 纯用户名列表
    for ($offset = 0; $offset < $exportN; $offset += 2000) {
        $rows = Database::all($sql . ' LIMIT 2000 OFFSET ' . $offset, $params);
        foreach ($rows as $r) {
            echo $r['username'] . "\n";
        }
    }
    exit;
}

// CSV：字段与导入格式对齐（user_import 会按表头名自动映射）
$head = ['用户名', '昵称', '邮箱', '状态', '封禁到期', '会员到期', '剩余点数', '设备上限', '用户组', '归属软件', '最后登录IP', '注册时间', '备注'];
echo implode(',', $head) . "\n";

$statusMap = [0 => '封禁', 1 => '正常', 2 => '冻结'];

for ($offset = 0; $offset < $exportN; $offset += 2000) {
    $rows = Database::all($sql . ' LIMIT 2000 OFFSET ' . $offset, $params);
    foreach ($rows as $r) {
        $vip = (int) $r['vip_expire'];
        $vipText = $vip === -1 ? '永久' : ($vip > 0 ? date('Y-m-d H:i:s', $vip) : '未激活');
        $ban = (int) ($r['ban_expire'] ?? 0);
        // 封禁 / 冻结都可能是限时的：ban_expire=0 表示永久（Auth::autoUnbanIfExpired 只解 expire>0）
        $banText = in_array((int) $r['status'], [0, 2], true) ? ($ban > 0 ? date('Y-m-d H:i:s', $ban) : '永久') : '';
        $line = [
            Util::csvSafe($r['username']),
            Util::csvSafe($r['nickname'] ?? ''),
            Util::csvSafe($r['email'] ?? ''),
            $statusMap[(int) $r['status']] ?? '正常',
            $banText,
            $vipText,
            (int) $r['points'],
            (int) $r['max_devices'],
            Util::csvSafe($r['group_name'] ?? ''),
            (int) ($r['software_id'] ?? 0) > 0 ? Util::csvSafe($swName[(int) $r['software_id']] ?? ('软件#' . $r['software_id'])) : '通用',
            Util::csvSafe($r['last_login_ip'] ?? ''),
            $r['created_at'] > 0 ? date('Y-m-d H:i:s', (int) $r['created_at']) : '',
            Util::csvSafe($r['remark'] ?? ''),
        ];
        // CSV 转义
        $line = array_map(function ($v) {
            $v = (string) $v;
            if (strpbrk($v, ",\"\n\r") !== false) {
                $v = '"' . str_replace('"', '""', $v) . '"';
            }
            return $v;
        }, $line);
        echo implode(',', $line) . "\n";
    }
}
exit;
