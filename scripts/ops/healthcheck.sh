#!/usr/bin/env bash
# 校园搭子服务器健康检查与告警（控制面 / 管理台 / nginx / 磁盘 / 备份新鲜度 / 证书有效期）。
# 由 /etc/cron.d/campus-buddy-healthcheck 每 5 分钟执行；异常时通过 alert-mail.py 发送邮件，
# 同一故障首次告警后每小时最多提醒一次，恢复时发送恢复通知。
# 用法：healthcheck.sh            正常检查
#       healthcheck.sh --test-alert  仅发送一封测试告警邮件（验证 SMTP 告警通道）
set -uo pipefail

ENV_FILE=${ENV_FILE:-/etc/campus-control-plane.env}
ALERT_MAIL=${ALERT_MAIL:-/usr/local/sbin/campus-cp-alert-mail.py}
STATE_DIR=${STATE_DIR:-/var/lib/campus-buddy-healthcheck}
CONTROL_PLANE_URL=${CONTROL_PLANE_URL:-http://127.0.0.1:8000}
CONSOLE_URL=${CONSOLE_URL:-http://127.0.0.1:3100/campus-buddy-admin/login}
ORIGIN=${ORIGIN:-https://open.hhlai.xyz}
ORIGIN_RESOLVE=${ORIGIN_RESOLVE:-open.hhlai.xyz:443:127.0.0.1}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/campus-buddy}
CERT_FILE=${CERT_FILE:-/etc/letsencrypt/live/open.hhlai.xyz/fullchain.pem}
DISK_LIMIT=${DISK_LIMIT:-90}
BACKUP_MAX_AGE_SECONDS=${BACKUP_MAX_AGE_SECONDS:-93600}
CERT_MIN_SECONDS=${CERT_MIN_SECONDS:-604800}

log() { echo "$(date -u +%FT%TZ) $*"; }

if [ "${1:-}" = "--test-alert" ]; then
  python3 "$ALERT_MAIL" \
    --subject "[校园搭子] 健康检查告警通道测试" \
    --body "这是一封测试告警邮件（UTC $(date -u +%FT%TZ)，主机 $(hostname)）。收到说明服务器健康检查告警通道正常，无需处理。"
  exit $?
fi

# 读取控制面环境变量（SMTP 配置、METRICS_TOKEN）
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

FAILURES=()

http_check() { # 名称 URL [期望包含的子串]
  local name="$1" url="$2" expect="${3:-}" raw code body
  raw=$(curl -sS --max-time 8 -w $'\n%{http_code}' "$url" 2>/dev/null) || {
    FAILURES+=("$name 无法访问（$url）")
    return
  }
  code="${raw##*$'\n'}"
  body="${raw%$'\n'*}"
  if [ "$code" != "200" ]; then
    FAILURES+=("$name 返回 HTTP $code（$url）")
    return
  fi
  if [ -n "$expect" ] && ! grep -q "$expect" <<<"$body"; then
    FAILURES+=("$name 响应缺少 $expect（$url）")
  fi
}

http_check "控制面 /healthz" "$CONTROL_PLANE_URL/healthz" '"status":"ok"'
http_check "控制面 /readyz" "$CONTROL_PLANE_URL/readyz" '"status":"ok"'

if [ -n "${CAMPUS_CP_METRICS_TOKEN:-}" ]; then
  metrics_code=$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' \
    -H "Authorization: Bearer $CAMPUS_CP_METRICS_TOKEN" "$CONTROL_PLANE_URL/metrics" 2>/dev/null || echo 000)
  if [ "$metrics_code" != "200" ]; then
    FAILURES+=("控制面 /metrics 返回 HTTP $metrics_code（令牌鉴权失败或指标未启用）")
  fi
else
  FAILURES+=("未配置 CAMPUS_CP_METRICS_TOKEN，无法检查 /metrics")
fi

http_check "管理台登录页" "$CONSOLE_URL" "校园搭子"
http_check "控制面公网入口" "$ORIGIN/campus-buddy-api/healthz" '"status":"ok"'
origin_raw=$(curl -sS --max-time 8 --resolve "$ORIGIN_RESOLVE" -o /dev/null -w '%{http_code}' "$ORIGIN/" 2>/dev/null || echo 000)
if [ "$origin_raw" != "200" ]; then
  FAILURES+=("主站首页返回 HTTP $origin_raw（$ORIGIN/）")
fi
console_origin_code=$(curl -sS --max-time 8 --resolve "$ORIGIN_RESOLVE" -o /dev/null -w '%{http_code}' "$ORIGIN/campus-buddy-admin/login" 2>/dev/null || echo 000)
if [ "$console_origin_code" != "200" ]; then
  FAILURES+=("管理台公网入口返回 HTTP $console_origin_code（$ORIGIN/campus-buddy-admin/login）")
fi

disk_percent=$(df -P / | awk 'NR==2 { gsub("%", "", $5); print $5 }')
if [ -z "$disk_percent" ] || [ "$disk_percent" -gt "$DISK_LIMIT" ]; then
  FAILURES+=("根分区磁盘使用率 ${disk_percent:-未知}% 超过阈值 ${DISK_LIMIT}%")
fi

latest_backup=$(ls -t "$BACKUP_DIR"/campus_buddy_cp-*.sql.gz 2>/dev/null | head -1 || true)
if [ -z "$latest_backup" ]; then
  FAILURES+=("未找到数据库备份文件（$BACKUP_DIR）")
else
  backup_age=$(( $(date +%s) - $(stat -c %Y "$latest_backup") ))
  if [ "$backup_age" -gt "$BACKUP_MAX_AGE_SECONDS" ]; then
    FAILURES+=("最新数据库备份已超过 $((BACKUP_MAX_AGE_SECONDS / 3600)) 小时未更新（$latest_backup）")
  fi
fi

if [ ! -f "$CERT_FILE" ]; then
  FAILURES+=("未找到 TLS 证书文件（$CERT_FILE）")
elif ! openssl x509 -checkend "$CERT_MIN_SECONDS" -noout -in "$CERT_FILE" >/dev/null 2>&1; then
  FAILURES+=("TLS 证书将在 $((CERT_MIN_SECONDS / 86400)) 天内过期（$CERT_FILE）")
fi

mkdir -p "$STATE_DIR"
state_file="$STATE_DIR/state"
last_alert_file="$STATE_DIR/last_alert"
prev_state="ok"
[ -f "$state_file" ] && prev_state=$(cat "$state_file")
now=$(date +%s)

if [ "${#FAILURES[@]}" -gt 0 ]; then
  message=$(printf '%s\n' "${FAILURES[@]}")
  log "FAIL: $(printf '%s; ' "${FAILURES[@]}")"
  last_alert=0
  [ -f "$last_alert_file" ] && last_alert=$(cat "$last_alert_file")
  if [ "$prev_state" != "fail" ] || [ $((now - last_alert)) -ge 3600 ]; then
    python3 "$ALERT_MAIL" \
      --subject "[校园搭子] 服务健康检查告警" \
      --body "$(printf '时间(UTC): %s\n主机: %s\n\n%s\n' "$(date -u +%FT%TZ)" "$(hostname)" "$message")" \
      || log "告警邮件发送失败"
    echo "$now" > "$last_alert_file"
  fi
  echo "fail" > "$state_file"
  exit 1
fi

log "OK"
if [ "$prev_state" = "fail" ]; then
  python3 "$ALERT_MAIL" \
    --subject "[校园搭子] 服务健康检查已恢复" \
    --body "时间(UTC): $(date -u +%FT%TZ) 主机: $(hostname) 所有健康检查项已恢复正常。" \
    || log "恢复邮件发送失败"
fi
echo "ok" > "$state_file"
exit 0
