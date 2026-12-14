#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

root=$(git -C "$(dirname "${BASH_SOURCE[0]}")/.." rev-parse --show-toplevel)
cd "$root"

for command in node npm pm2 curl tar flock; do
  command -v "$command" >/dev/null || { printf 'Thiếu lệnh %s trên VPS.\n' "$command" >&2; exit 1; }
done
[[ -r .env ]] || { printf 'Tạo và cấu hình .env ở thư mục gốc trước khi deploy.\n' >&2; exit 1; }

state="$root/.deploy"
current="$state/current"
mkdir -p "$state/releases"
exec 9>"$state/deploy.lock"
flock -n 9 || { printf 'Một lần deploy khác đang chạy.\n' >&2; exit 1; }

if [[ -e "$current" && ! -L "$current" ]]; then
  printf '%s phải là liên kết do lệnh deploy quản lý.\n' "$current" >&2
  exit 1
fi
previous=$(readlink "$current" || true)
commit=$(git rev-parse HEAD)
release=$(mktemp -d "$state/releases/${commit:0:12}-XXXXXXXX")

git archive "$commit" | tar -x -C "$release"
[[ -f "$release/deploy/ecosystem.config.cjs" ]] || {
  printf 'Commit cấu hình deploy và kéo về VPS trước khi chạy lệnh.\n' >&2
  exit 1
}
ln -s "$root/.env" "$release/.env"

export NODE_ENV=production
export QS_PM2_CURRENT="$current"
cd "$release"
npm ci --include=dev

ports=$(node --input-type=module <<'JS'
import { loadConfig } from './shared/config/env.js';
const client=loadConfig('client');
const admin=loadConfig('admin');
if (client.HOST!=='127.0.0.1'||admin.HOST!=='127.0.0.1') throw new Error('Cấu hình PM2 cho aaPanel cần HOST=127.0.0.1.');
if (client.PORT===admin.PORT) throw new Error('Client và Admin cần hai cổng riêng. Kiểm tra PORT, CLIENT_PORT và ADMIN_PORT.');
console.log(client.PORT,admin.PORT,client.APP_ORIGIN.origin);
JS
)
read -r QS_PM2_CLIENT_PORT QS_PM2_ADMIN_PORT seo_origin <<< "$ports"
export QS_PM2_CLIENT_PORT QS_PM2_ADMIN_PORT

npm run db:generate
if [[ -z "$previous" ]]; then
  node --input-type=module <<'JS'
import { createServer } from 'node:net';
for(const port of [process.env.QS_PM2_CLIENT_PORT,process.env.QS_PM2_ADMIN_PORT]) {
  await new Promise((resolve,reject)=>{
    const server=createServer();
    server.once('error',()=>reject(new Error('Cổng '+port+' đang được sử dụng. Kiểm tra tiến trình trước khi deploy.')));
    server.listen(Number(port),'127.0.0.1',()=>server.close(resolve));
  });
}
JS
fi
npm run db:migrate

pending="$state/current-next-$$"
activate() {
  ln -s "$1" "$pending"
  mv -Tf "$pending" "$current"
}

load_pm2() {
  pm2 startOrReload "$current/deploy/ecosystem.config.cjs" --update-env 9>&-
}

health_check() {
  local attempt
  for ((attempt=1; attempt<=30; attempt++)); do
    if [[ $(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:${QS_PM2_CLIENT_PORT}/") == 200 &&
          $(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:${QS_PM2_ADMIN_PORT}/quan-tri/dang-nhap") == 200 ]]; then
      return 0
    fi
    sleep 1
  done
  return 1
}

activate "$release"
if ! load_pm2 || ! health_check; then
  printf 'Bản mới không qua kiểm tra HTTP.\n' >&2
  if [[ -n "$previous" && -d "$previous" ]]; then
    activate "$previous"
    load_pm2 && health_check || printf 'Cần kiểm tra lại hai tiến trình PM2 của bản trước.\n' >&2
  else
    pm2 delete taphoacrm-client taphoacrm-admin 9>&- || true
    unlink "$current"
  fi
  exit 1
fi

pm2 save 9>&-
printf 'Đã deploy %s. Website cổng %s, Admin cổng %s.\n' "${commit:0:12}" "$QS_PM2_CLIENT_PORT" "$QS_PM2_ADMIN_PORT"

run_seo_check() {
  local report result=0
  command -v timeout >/dev/null || return 1
  report=$(mktemp "$state/seo-XXXXXXXX") || return 1
  timeout 60s node scripts/check-seo.js "$seo_origin" --json > "$report" || result=$?
  if [[ "$result" -le 1 && -s "$report" ]] && mv -f "$report" "$state/seo-latest.json"; then
    printf 'Báo cáo SEO tại %s.\n' "$state/seo-latest.json"
    return "$result"
  fi
  rm -f "$report"
  return 1
}
run_seo_check || printf 'Kiểm tra SEO chưa hoàn tất hoặc sitemap cần xử lý. Website đã triển khai.\n' >&2
