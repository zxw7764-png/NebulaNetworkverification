<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * 数据库结构版本迁移（共享库）
 * ------------------------------------------------------------------
 * 迁移注册表唯一定义在此，两个入口共用：
 *   - CLI：php install/migrate.php status|run|baseline <版本>
 *   - 自动：admin/handlers/system_update_do.php 升级解压完成后自动补跑
 *
 * 体系约定：
 *   - 当前数据库版本存于 settings 表 skey='schema_version'；
 *   - 全新安装（schema.sql 建库）写入 BASELINE 版本，无需补跑迁移；
 *   - 升级时按登记表顺序补跑所有「大于当前版本」的迁移，每个迁移
 *     文件内部自保证幂等（存在列/表则跳过）；
 *   - 登记表中声明的文件缺失时终止 —— 宁可不动库，不能半升级。
 *
 * 新增迁移的登记方式：在 MIGRATIONS 里追加一行
 *   '2.66.x.y' => ['migrate_yyy.php'],
 * 文件放在 install/ 目录，**必须随更新包分发**（deploy/make_release.php
 * 的 diff 模式已放行 install/migrate_*）。
 */
class SchemaMigrate
{
    /** 全新安装 schema.sql 已包含的基线版本（等于打此包时的 NB_VERSION） */
    const BASELINE = '2.65.11';

    /**
     * 版本 => 迁移文件列表（按版本升序执行）
     * 注意：老版本的迁移文件只服务「从更老版本升级」的客户，
     * 新装客户不会执行它们（schema.sql 已内置）。
     */
    const MIGRATIONS = [
        '2.65.8'    => ['migrate_admin_totp.php', 'migrate_admin_session_bind.php'],
        '2.65.11'   => ['migrate_key_rotation.php', 'migrate_tenant.php'],
        '2.65.12'   => ['migrate_online_stats.php'],
        '2.65.13'   => ['migrate_feature_key.php'],
        '2.66.4.16' => ['migrate_install_lock.php'],
        '2.66.4.33' => ['migrate_ip_bans.php'],
    ];

    /** 数据库中登记的结构版本；未登记返回 ''（未知状态，需人工 baseline） */
    public static function current(): string
    {
        try {
            $v = Setting::get('schema_version', '');
        } catch (Throwable $e) {
            // settings 表还不存在（连库/装表都未完成）——同样视为未知
            return '';
        }
        return (string) $v;
    }

    /** 待执行清单：[[版本, 文件名], ...]（升序） */
    public static function pending(?string $cur = null): array
    {
        $cur = $cur ?? self::current();
        $out = [];
        if ($cur === '' || $cur === '0') {
            return $out;    // 未知状态不自动猜，交人工 baseline
        }
        foreach (self::MIGRATIONS as $ver => $files) {
            if (version_compare($ver, $cur) > 0) {
                foreach ($files as $f) {
                    $out[] = [$ver, $f];
                }
            }
        }
        return $out;
    }

    /**
     * 执行待迁移（幂等，可重复调用）。
     * 返回 ['ran' => [...], 'skipped' => 原因|string|null, 'missing' => [...],
     *       'errors' => [...], 'log' => string]
     * 注意：不做任何 exit/die，全部状态经返回值交给调用方处置。
     */
    public static function run(?string $cur = null): array
    {
        $res = ['ran' => [], 'skipped' => null, 'missing' => [], 'errors' => [], 'log' => ''];
        $cur = $cur ?? self::current();
        if ($cur === '' || $cur === '0') {
            $res['skipped'] = '数据库未登记 schema_version，需人工执行 php install/migrate.php baseline <老版本号> 后再升级';
            return $res;
        }
        $pending = self::pending($cur);
        if (!$pending) {
            return $res;    // 已是最新
        }
        // 先确认所有迁移文件都在，缺任何一个都不动手
        $installDir = defined('NB_ROOT') ? NB_ROOT . '/install/' : __DIR__ . '/../install/';
        foreach ($pending as [$ver, $f]) {
            if (!is_file($installDir . $f)) {
                $res['missing'][] = "[{$ver}] {$f}";
            }
        }
        if ($res['missing']) {
            $res['skipped'] = '缺少迁移文件';
            return $res;
        }
        $buf = '';
        foreach ($pending as [$ver, $f]) {
            ob_start();
            try {
                require $installDir . $f;
                ob_end_clean();
                Setting::set('schema_version', $ver, '数据库结构版本');
                $res['ran'][] = "[{$ver}] {$f}";
            } catch (Throwable $e) {
                ob_end_clean();
                $res['errors'][] = "[{$ver}] {$f}: " . $e->getMessage();
                $buf .= "!! [{$ver}] {$f} 失败：" . $e->getMessage() . "（已终止，迁移幂等可重跑）\n";
                break;
            }
        }
        $res['log'] = $buf;
        return $res;
    }
}
