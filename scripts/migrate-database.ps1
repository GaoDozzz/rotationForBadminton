$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot 'infrastructure\.env.local'
$previousMigrationUrl = [Environment]::GetEnvironmentVariable('MIGRATION_DATABASE_URL', 'Process')
$locationPushed = $false
$migrationUrl = $null
try {
  if (-not (Test-Path -LiteralPath $configPath)) { throw '缺少 infrastructure/.env.local，请先配置迁移账号连接信息。' }
  # 只向子进程提供迁移连接，不输出密码，不使用数据库管理员或应用运行账号执行 DDL。
  $entry = Get-Content -LiteralPath $configPath | Where-Object { $_ -match '^\s*MIGRATION_DATABASE_URL\s*=' } | Select-Object -Last 1
  if (-not $entry) { throw '未配置 MIGRATION_DATABASE_URL。' }
  $migrationUrl = $entry.Split('=', 2)[1].Trim().Trim('"').Trim("'")
  $migrationUser = ([Uri]$migrationUrl).UserInfo.Split(':', 2)[0]
  if ($migrationUser -ne 'zzjl_migrator') { throw '迁移必须使用 zzjl_migrator 专用账号，请检查本地配置。' }
  $env:MIGRATION_DATABASE_URL = $migrationUrl
  Push-Location -LiteralPath $projectRoot
  $locationPushed = $true
  & pnpm --filter @zzjl/server prisma:migrate
  if ($LASTEXITCODE -ne 0) { throw "数据库迁移失败（退出码 $LASTEXITCODE），请确认 PostgreSQL 已启动并查看上方诊断。" }
  Write-Host '数据库迁移成功；请重启后台服务后进行在线测试。' -ForegroundColor Green
} catch {
  $message = $_.Exception.Message
  if ($migrationUrl) { $message = $message.Replace($migrationUrl, '[连接信息已隐藏]') }
  Write-Host ('执行失败：' + $message) -ForegroundColor Red
  exit 1
} finally {
  [Environment]::SetEnvironmentVariable('MIGRATION_DATABASE_URL', $previousMigrationUrl, 'Process')
  if ($locationPushed) { Pop-Location }
}
