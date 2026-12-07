<?php
/**
 * IP 黑名单
 * ------------------------------------------------------------------
 * 与设备黑名单（nb_device_bans，按 machine_id）互补：
 *   · 机器码可以被伪造 / 重装系统后变化，IP 封禁是最后一道物理隔离；
 *   · 两者互不依赖，任一命中即拒绝。
 *
 * 生效点：api/index.php 的限流之前（连限流都不让它消耗）。
 * 缓存：每个 IP 一条 `ipban:<ip>`，TTL 60 秒。改库后必须清缓存，
 *      本类的 ban()/unban() 内部会自行清理，外部直改数据库需手动清。
 *
 * 安全约束：回环与内网地址**不允许**封禁 —— 管理员在本地调试时
 * 封掉 127.0.0.1 会把自己锁在门外，且这类地址本来就不是攻击来源。
 */
class IpBan
{
    /** 不允许封禁的地址（回环 / 未指定 / 内网） */
    public static function isProtected(string $ip): bool
    {
        if ($ip === '' || $ip === '0.0.0.0' || $ip === '::1' || $ip === '::') {
            return true;
        }
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
            return true;   // 内网 / 保留地址
        }
        return false;
    }

    /**
     * 查询某个 IP 是否在封禁中
     * @return array|null 命中时返回黑名单记录（含 expire_at / reason），否则 null
     */
    public static function hit(string $ip): ?array
    {
        if ($ip === '' || self::isProtected($ip)) {
            return null;
        }

        $key = 'ipban:' . $ip;
        $cached = Cache::get($key);
        if (is_array($cached)) {
            // 负缓存：上次查过、库里没有（或已过期）。必须在这里直接判空返回，
            // 否则会把这个标记当成"一条永久封禁记录"（expire_at 缺失 = 0）放行不下去，
            // 表现为「没封任何 IP 却一直报 IP 黑名单拦截」。
            if (!empty($cached['none'])) {
                return null;
            }
            // 缓存里也存了过期判断，避免缓存比库还「长寿」
            if ((int) ($cached['expire_at'] ?? 0) === 0 || (int) $cached['expire_at'] > time()) {
                return $cached;
            }
            return null;
        }

        $row = Database::one(
            'SELECT id, ip, reason, expire_at, created_at FROM ' . Database::t('ip_bans') . ' WHERE ip = ?',
            [$ip]
        );
        if (!$row) {
            Cache::set($key, ['none' => true], 60);
            return null;
        }
        if ((int) $row['expire_at'] > 0 && (int) $row['expire_at'] <= time()) {
            // 已过期：顺手清掉，别让它一直占着唯一键（下次封禁会走 REPLACE）
            Cache::set($key, ['none' => true], 60);
            return null;
        }

        Cache::set($key, $row, 60);
        return $row;
    }

    /**
     * 批量封禁
     * @param string[] $ips       IP 列表
     * @param string   $reason    原因（≤250 字）
     * @param int      $expireAt  到期时间戳，0 = 永久
     * @return array{count:int, skipped:string[]}  skipped = 因是内网/回环被跳过的
     */
    public static function ban(array $ips, string $reason, int $expireAt, int $adminId = 0): array
    {
        $now = time();
        $count = 0;
        $skipped = [];

        foreach ($ips as $ip) {
            $ip = trim((string) $ip);
            if ($ip === '') {
                continue;
            }
            if (!filter_var($ip, FILTER_VALIDATE_IP)) {
                $skipped[] = $ip;
                continue;
            }
            if (self::isProtected($ip)) {
                $skipped[] = $ip;
                continue;
            }

            Database::exec(
                'INSERT INTO ' . Database::t('ip_bans')
                . ' (ip, reason, admin_id, expire_at, created_at) VALUES (?, ?, ?, ?, ?)'
                . ' ON DUPLICATE KEY UPDATE reason = VALUES(reason), expire_at = VALUES(expire_at),'
                . ' admin_id = VALUES(admin_id), created_at = VALUES(created_at)',
                [$ip, $reason, $adminId, $expireAt, $now]
            );
            Cache::del('ipban:' . $ip);
            $count++;
        }

        return ['count' => $count, 'skipped' => array_values(array_unique($skipped))];
    }

    /** 批量解除 */
    public static function unban(array $ips): int
    {
        $n = 0;
        foreach ($ips as $ip) {
            $ip = trim((string) $ip);
            if ($ip === '') {
                continue;
            }
            $n += Database::exec('DELETE FROM ' . Database::t('ip_bans') . ' WHERE ip = ?', [$ip]);
            Cache::del('ipban:' . $ip);
        }
        return $n;
    }

    /** 解除某条记录（按主键） */
    public static function unbanById(int $id): int
    {
        $row = Database::one('SELECT ip FROM ' . Database::t('ip_bans') . ' WHERE id = ?', [$id]);
        if (!$row) {
            return 0;
        }
        $n = Database::exec('DELETE FROM ' . Database::t('ip_bans') . ' WHERE id = ?', [$id]);
        Cache::del('ipban:' . $row['ip']);
        return $n;
    }
}
