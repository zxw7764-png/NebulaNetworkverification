<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * admin action: card_export
 * 导出卡密为 txt 或 csv
 * 参数: batch_id 或 ids(逗号分隔) 或 status 筛选，format=txt|csv
 *
 * 说明：分块读取（2000 条/批）避免大结果集占满内存；上限 200000 条，
 * 超出时通过 X-Export-Truncated 响应头告知前端，不再静默截断。
 */

$format  = Util::str($input, 'format', 'txt');
$batchId = Util::int($input, 'batch_id', 0);
$ids     = Util::str($input, 'ids', '');
$status  = Util::get($input, 'status', '0');
$agentId = Util::get($input, 'agent_id', '');
$limit   = min(200000, max(1, Util::int($input, 'limit', 10000)));

$where  = ['1=1'];
$params = [];

// 2026-10-06 审计：卡密导出按租户范围过滤（此前可跨租户导出任意卡密 = 商业凭证泄露）
Tenant::applyNamed($where, $params);

if ($batchId > 0) {
    $where[] = 'batch_id = :bid';
    $params['bid'] = $batchId;
}
if ($ids !== '') {
    $idArr = array_filter(array_map('intval', explode(',', $ids)));
    if ($idArr) {
        // 统一使用命名占位符：PDO 在真实预处理下不允许同一条语句混用 ? 与 :name
        $names = [];
        foreach (array_values($idArr) as $i => $v) {
            $key = 'id' . $i;
            $names[] = ':' . $key;
            $params[$key] = $v;
        }
        $where[] = 'id IN (' . implode(',', $names) . ')';
    }
}
if ($status !== '' && $status !== null) {
    $where[] = 'status = :st';
    $params['st'] = (int) $status;
}
// 来源筛选：'' 全部 / '0' 官方直发 / '>0' 指定代理商
if ($agentId !== '' && $agentId !== null) {
    $where[] = 'agent_id = :aid';
    $params['aid'] = (int) $agentId;
}

$whereSql = implode(' AND ', $where);

$total = null;
try {
    $total = (int) Database::value(
        'SELECT COUNT(*) FROM ' . Database::t('cards') . ' WHERE ' . $whereSql,
        $params
    );
} catch (Throwable $e) {
    $total = null;
}

// 只有明确查到 0 条才报错；计数异常时继续按上限导出，避免误报「没有卡密」
if ($total === 0) {
    Response::error(1001, '没有符合条件的卡密');
}

$exportN = $total === null ? $limit : min($limit, $total);
$filename = 'cards_' . date('YmdHis') . '.' . ($format === 'csv' ? 'csv' : 'txt');

Audit::log($admin, 'card_export', '卡密导出', '导出 ' . $exportN . ' 条卡密'
    . ($total !== null && $total > $exportN ? "（共 {$total} 条，已截断）" : ''));

// 输出文件
header('Content-Type: ' . ($format === 'csv' ? 'text/csv' : 'text/plain') . '; charset=utf-8');
header('Content-Disposition: attachment; filename="' . $filename . '"');
header('Cache-Control: no-store');
header('X-Export-Total: ' . ($total === null ? 'unknown' : $total));
header('X-Export-Rows: ' . ($total === null ? 'unknown' : $exportN));
header('X-Export-Truncated: ' . ($total !== null && $total > $exportN ? '1' : '0'));

// BOM 让 Excel 正确识别 UTF-8
echo "\xEF\xBB\xBF";

$sql = 'SELECT code, type, duration, max_devices, status, used_at, expire_at, created_at
        FROM ' . Database::t('cards') . '
        WHERE ' . $whereSql . '
        ORDER BY id ASC';

if ($format === 'csv') {
    $out = fopen('php://output', 'w');
    fputcsv($out, ['卡密', '类型', '时长/点数', '最大设备', '状态', '使用时间', '卡密有效期', '生成时间']);
    for ($offset = 0; $offset < $exportN; $offset += 2000) {
        $rows = Database::all($sql . ' LIMIT 2000 OFFSET ' . $offset, $params);
        foreach ($rows as $r) {
            fputcsv($out, [
                $r['code'],
                Card::typeName((int) $r['type']),
                (int) $r['duration'],
                (int) $r['max_devices'],
                Card::statusName((int) $r['status']),
                Util::date((int) $r['used_at']),
                (int) $r['expire_at'] > 0 ? Util::date((int) $r['expire_at']) : '永久',
                Util::date((int) $r['created_at']),
            ]);
        }
    }
    fclose($out);
} else {
    for ($offset = 0; $offset < $exportN; $offset += 2000) {
        $rows = Database::all($sql . ' LIMIT 2000 OFFSET ' . $offset, $params);
        foreach ($rows as $r) {
            echo $r['code'] . "\r\n";
        }
    }
}
exit;
