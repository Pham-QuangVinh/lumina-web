# Hướng dẫn chạy Security Monitoring với database thật

Ngày soạn: **02/12/2026**. Cơ sở: [báo cáo Giai đoạn4](03-test-report.md), kết quả **PASS trong phạm vi database ảo/cục bộ**.

**Chưa có bước nào trong file này được thực hiện trên Supabase hoặc database thật.** Các lệnh ghi ở đây dành cho người vận hành sau khi đã xác nhận đích và quyền thao tác. Không xem kết quả PGlite là bằng chứng rằng Supabase/Production đã tương thích.

## 1. Điều kiện trước khi chạy

1. Xác định đúng Supabase project, database, schema đang dùng; không chỉ dựa vào tên môi trường. Ưu tiên một database staging riêng trước Production.
2. Có bản backup phù hợp, xác nhận có thể restore sang đích riêng. Giữ backup ngoài repository; không mặc định gói Supabase hiện tại có PITR/backup theo yêu cầu.
3. Đối với ứng dụng đang hoạt động, xác nhận migrations001–004 khớp repository, Users/Roles/Permissions và Admin hiện có. Hướng dẫn này cập nhật hệ thống đang có dữ liệu; nếu database trống hoặc thiếu baseline thì dừng để lập bước khởi tạo riêng.
4. Có kết nối owner đủ quyền ALTER/CREATE/GRANT và tài khoản runtime `lumina_app`. Không dùng owner cho HTTP runtime và không thay mật khẩu runtime đang hoạt động một cách tùy tiện.
5. Giữ `SECURITY_MONITORING_ENABLED=false` và `SECURITY_MONITORING_CAPTURE_ENABLED=false` trong ứng dụng đang chạy trong lúc chuẩn bị database.
6. Giữ nguyên Cloudflare Access, Worker, SSO, MFA, Device Posture và RBAC. Không tắt gate hoặc mở quyền Employee/Guest để làm dashboard truy cập được.

Các bài `test:security-monitoring:*` vẫn dùng DB ảo. **Không sửa harness, TEST_DATABASE_URL hoặc fixture/performance scripts để trỏ vào DB thật.** Không chạy seed demo, truncate, drop hoặc load test vào Production.

## 2. Lấy kết nối và cấu hình TLS

Lấy host, port, database và username từ **Connect** của đúng project. Direct connection và pooler là các đích khác nhau; chọn thông số theo môi trường mạng và giới hạn connection thực tế. Session pooler là một lựa chọn khi cần kết nối IPv4; không suy host/port từ ví dụ trên Internet. Xem [Supabase: Connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres).

Dùng `DATABASE_SSL=true`. Backend đặt `rejectUnauthorized:true`; tải CA phù hợp từ Database Settings nếu cần và cấu hình `DATABASE_CA_FILE` khi chạy local hoặc `DATABASE_CA_PEM` trên môi trường không có file CA. Không sửa sang `rejectUnauthorized:false`, không đặt `NODE_TLS_REJECT_UNAUTHORIZED=0` để bỏ qua lỗi chứng chỉ. Xem [Supabase: SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement).

Connection URL dùng mật khẩu PostgreSQL của role tương ứng; ký tự đặc biệt trong mật khẩu phải được percent-encode khi đặt trong URI. Runtime không dùng anon/service-role API key làm mật khẩu PostgreSQL. Quyền custom role cần được kiểm tra thực tế, kể cả quyền kế thừa. Xem [Supabase: Postgres roles](https://supabase.com/docs/guides/database/postgres/roles).

## 3. Chuẩn bị file cấu hình riêng

Mọi lệnh chạy từ root repository, trên branch/code đã được review. Không đưa secret vào tin nhắn, log hoặc dòng lệnh có giá trị thật.

Tự tạo hai file local:

- `.env.monitoring.owner.local`: chỉ dùng migration/bảo trì, không dùng chạy HTTP server.
- `.env.monitoring.runtime.local`: dùng kiểm tra runtime, không chứa connection owner hoặc mật khẩu INIT_*.

`.gitignore` hiện bỏ qua `.env.*` và `.certs/`. Trước khi điền secret, kiểm tra:

```powershell
git check-ignore .env.monitoring.owner.local .env.monitoring.runtime.local
```

Ví dụ nội dung owner file — thay toàn bộ placeholder bằng thông tin đã xác minh, không dùng nguyên ví dụ:

```dotenv
# Chỉ là process CLI migration, không phải cấu hình chạy web Production.
NODE_ENV=development
APP_ORIGIN=https://YOUR_CURRENT_UPSTREAM_HOST
DATABASE_URL=postgresql://OWNER_USER:URL_ENCODED_OWNER_PASSWORD@OWNER_HOST:OWNER_PORT/DATABASE_NAME
DATABASE_SCHEMA=lumina
DATABASE_SSL=true
DATABASE_POOL_MAX=2
DATABASE_CA_FILE=.certs/supabase-root.crt
DEMO_MODE=false
SECURITY_MONITORING_ENABLED=false
SECURITY_MONITORING_CAPTURE_ENABLED=false

# Các giá trị xác nhận độc lập, lấy từ đích đã chọn.
EXPECTED_DB_HOST=OWNER_HOST
EXPECTED_DB_NAME=DATABASE_NAME
EXPECTED_DB_SCHEMA=lumina

# Chỉ cần nếu role lumina_app chưa có; ít nhất16 ký tự mạnh.
INIT_RUNTIME_PASSWORD=REPLACE_WITH_NEW_RUNTIME_PASSWORD_ONLY_IF_CREATING_ROLE
```

`lumina` là mặc định repository; thay bằng schema thực tế và giữ EXPECTED_DB_SCHEMA khớp. CA path phải là file bạn đã tải, không mặc định nó tồn tại. Nếu chain đã được trust store của Node tin cậy thì có thể bỏ CA_FILE, nhưng vẫn giữ SSL và xác minh certificate. Không thay `NODE_ENV` hay IAP của ứng dụng đang chạy theo owner file: đây chỉ là CLI không listen HTTP.

Để tránh vô tình kế thừa DATABASE_URL hoặc môi trường Vercel từ shell khác, dùng một terminal quản trị riêng. Khai báo helper chỉ thay biến trong terminal đó; không sửa environment toàn máy hay file `.env` hiện tại:

```powershell
function Select-LuminaEnvironment([string]$File) {
    $names = @(
        'DATABASE_URL','DATABASE_SCHEMA','DATABASE_SSL','DATABASE_POOL_MAX',
        'DATABASE_CA_FILE','DATABASE_CA_PEM','NODE_ENV','VERCEL_ENV','APP_ORIGIN',
        'ZERO_TRUST_ENABLED','CF_ACCESS_TEAM_DOMAIN','CF_ACCESS_AUD',
        'WORKER_ORIGIN','WORKER_PROXY_SECRET','SUPABASE_URL','SUPABASE_STORAGE_KEY',
        'DEMO_MODE','INIT_ADMIN_EMAIL','INIT_ADMIN_PASSWORD','INIT_RUNTIME_PASSWORD',
        'SECURITY_MONITORING_ENABLED','SECURITY_MONITORING_CAPTURE_ENABLED',
        'SECURITY_MONITORING_HMAC_KEY','EXPECTED_DB_HOST','EXPECTED_DB_NAME','EXPECTED_DB_SCHEMA'
    )
    foreach ($name in $names) {
        Remove-Item -LiteralPath ('Env:' + $name) -ErrorAction SilentlyContinue
    }
    $env:DOTENV_CONFIG_PATH = (Resolve-Path -LiteralPath $File).Path
}

Select-LuminaEnvironment '.env.monitoring.owner.local'
```

Luôn truyền `--env-file` đúng file cùng với DOTENV_CONFIG_PATH ở trên. Các npm scripts `db:migrate`/`db:role` hiện cố định `.env`, nên hướng dẫn dùng entry point Node trực tiếp để không nhầm file.

## 4. Preflight chỉ đọc trước migration

Đoạn dưới kiểm tra host/database/schema được xác nhận, PostgreSQL>=15, baseline checksum và dữ liệu khởi tạo. Nó không tạo schema/table/user, không in password/connection URL.

```powershell
@'
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { config } from './backend/src/config/runtime.ts';
import { pool, transaction, requestDatabase } from './backend/src/models/database.ts';
try {
  const target = new URL(config.databaseUrl);
  assert.equal(target.hostname, process.env.EXPECTED_DB_HOST, 'Host confirmation mismatch');
  assert.equal(decodeURIComponent(target.pathname.slice(1)), process.env.EXPECTED_DB_NAME, 'Database confirmation mismatch');
  assert.equal(config.schema, process.env.EXPECTED_DB_SCHEMA, 'Schema confirmation mismatch');
  assert.equal(process.env.DATABASE_SSL, 'true', 'TLS required');
  await transaction(async () => {
    const db = requestDatabase();
    await db.query('SET TRANSACTION READ ONLY');
    const identity = (await db.query("SELECT current_database() db,current_user db_role,current_schema() schema,current_setting('server_version_num')::integer version")).rows[0];
    assert.equal(identity.db, process.env.EXPECTED_DB_NAME);
    assert.equal(identity.schema, config.schema);
    assert.notEqual(identity.db_role, 'lumina_app', 'Migration requires owner connection');
    assert.ok(identity.version >= 150000, 'PostgreSQL15+ required for this migration');
    const applied = (await db.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows;
    for (const name of ['001_initial.sql','002_customer_checkout.sql','003_media_ownership.sql','004_user_soft_delete.sql']) {
      const expected = createHash('sha256').update(await readFile('database/migrations/'+name)).digest('hex');
      assert.equal(applied.find(row => row.name===name)?.checksum, expected, 'Baseline mismatch: '+name);
    }
    const existing = applied.find(row => row.name==='005_security_monitoring.sql');
    if (existing) assert.equal(existing.checksum,createHash('sha256').update(await readFile('database/migrations/005_security_monitoring.sql')).digest('hex'),'Migration005 checksum mismatch');
    const users = (await db.query('SELECT count(*)::integer n FROM users')).rows[0].n;
    assert.ok(users>0, 'Empty DB: initialization is a separate operation');
    const roles=(await db.query('SELECT id,name FROM roles WHERE id IN (1,2,3) ORDER BY id')).rows;
    assert.deepEqual(roles,[{id:1,name:'Admin'},{id:2,name:'Employee'},{id:3,name:'Guest'}]);
    const permissions=(await db.query("SELECT count(*)::integer n FROM permissions WHERE name IN ('activity.view','role.manage')")).rows[0].n;
    assert.equal(permissions,2);
    console.log({preflight:'READ_ONLY_OK',...identity,users,migration005:existing?'ALREADY_APPLIED':'PENDING'});
  });
} catch(error) {
  console.error('Preflight failed; stop and inspect target/baseline.',{name:error.name,code:error.code});
  process.exitCode=1;
} finally { await pool.end(); }
'@ | node --env-file=.env.monitoring.owner.local --import tsx --input-type=module

if ($LASTEXITCODE -ne 0) { throw 'Dừng: preflight chưa đạt.' }
```

Nếu lỗi version/schema/checksum/role hoặc không phải đích đã chọn: **dừng**. Không sửa checksum cũ, tự seed lại, đổi schema thử nhiều lần hoặc chạy drop để làm preflight đạt. Nếu sửa thông tin kết nối, chạy lại preflight trước mọi thao tác ghi.

## 5. Chạy migration và cập nhật grants

**Đây là các bước ghi database thật. Chỉ người vận hành thực hiện sau khi backup và preflight đã được xác nhận.** Không chạy trực tiếp một đoạn SQL005 trong SQL Editor rồi bỏ qua migration ledger.

```powershell
Select-LuminaEnvironment '.env.monitoring.owner.local'

node --env-file=.env.monitoring.owner.local --import tsx backend/scripts/migrate.ts
if ($LASTEXITCODE -ne 0) { throw 'Migration thất bại; chưa bật Monitoring.' }

node --env-file=.env.monitoring.owner.local --import tsx backend/scripts/runtime-role.ts
if ($LASTEXITCODE -ne 0) { throw 'Runtime grants thất bại; chưa bật Monitoring.' }
```

Runner migration kiểm tra checksum các file đã apply và chỉ apply file mới trong transaction. Migration005 thêm hai cột nullable vào Activity Logs, ba bảng, indexes, view, grants/RLS; không cần seed lại dữ liệu nghiệp vụ.

Script runtime-role có blanket grant rồi thu hẹp quyền cho bảng bảo mật. Kiểm tra lại bằng runtime ở bước6 là bắt buộc; không chỉ dựa vào dòng “Runtime role ready”. Nếu role đã tồn tại, script hiện không đổi password của role; dùng credential đang được quản lý. Không truyền INIT_* sang môi trường Vercel runtime.

Sau đó chạy lại preflight chỉ đọc để kiểm tra migration005 là ALREADY_APPLIED và checksum khớp. Không chạy `db:seed`, `db:seed:fashion`, `db:import` hoặc các test fixtures cho mục đích cập nhật tính năng này.

## 6. Kiểm tra bằng tài khoản runtime

Tạo `.env.monitoring.runtime.local` từ cấu hình runtime phù hợp hiện tại, thay DATABASE_URL bằng tài khoản `lumina_app`, giữ đúng project/database/schema và TLS. Với shared pooler, username thường có hậu tố project ref; direct connection dùng tên role. Lấy định dạng đúng từ thông số kết nối của project và tài liệu custom role, không đoán.

Trong file runtime dùng các giá trị xác nhận EXPECTED_DB_HOST/NAME/SCHEMA của **runtime endpoint**. Owner endpoint có thể khác runtime endpoint; không copy host một cách máy móc. Giữ DATABASE_POOL_MAX=2 trước khi có connection budget được phê duyệt. Chưa bật capture.

Giữ nguyên các biến IAP/Worker/Storage/SMTP/origin hiện có của ứng dụng. Nếu file dùng `NODE_ENV=production`, runtime sẽ yêu cầu đầy đủ HTTPS, Zero Trust và private Storage theo [runtime.ts](../../backend/src/config/runtime.ts). Không tắt kiểm tra Production để vượt qua lỗi cấu hình.

```powershell
Select-LuminaEnvironment '.env.monitoring.runtime.local'

@'
import assert from 'node:assert/strict';
import { config } from './backend/src/config/runtime.ts';
import { pool, transaction, requestDatabase } from './backend/src/models/database.ts';
try {
  const target=new URL(config.databaseUrl);
  assert.equal(target.hostname,process.env.EXPECTED_DB_HOST);
  assert.equal(decodeURIComponent(target.pathname.slice(1)),process.env.EXPECTED_DB_NAME);
  assert.equal(config.schema,process.env.EXPECTED_DB_SCHEMA);
  assert.equal(process.env.DATABASE_SSL,'true');
  await transaction(async()=>{
    const db=requestDatabase();await db.query('SET TRANSACTION READ ONLY');
    const identity=(await db.query('SELECT current_user db_role,current_database() db,current_schema() schema')).rows[0];
    assert.equal(identity.db_role,'lumina_app');
    assert.equal(identity.db,process.env.EXPECTED_DB_NAME);
    const flags=(await db.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.equal(flags.rolsuper,false);assert.equal(flags.rolbypassrls,false);
    for(const table of ['security_events','security_alert_history']){
      const name=config.schema+'.'+table;
      for(const privilege of ['SELECT','INSERT'])assert.equal((await db.query('SELECT has_table_privilege(current_user,$1,$2) allowed',[name,privilege])).rows[0].allowed,true);
      for(const privilege of ['UPDATE','DELETE','TRUNCATE'])assert.equal((await db.query('SELECT has_table_privilege(current_user,$1,$2) allowed',[name,privilege])).rows[0].allowed,false);
    }
    const alerts=config.schema+'.security_alerts';
    assert.equal((await db.query("SELECT has_column_privilege(current_user,$1,'status','UPDATE') allowed",[alerts])).rows[0].allowed,true);
    for(const column of ['severity','subject_key','threshold_snapshot'])assert.equal((await db.query("SELECT has_column_privilege(current_user,$1,$2,'UPDATE') allowed",[alerts,column])).rows[0].allowed,false);
    const tables=(await db.query("SELECT tablename,rowsecurity FROM pg_tables WHERE schemaname=$1 AND tablename IN ('security_events','security_alerts','security_alert_history')",[config.schema])).rows;
    assert.equal(tables.length,3);assert.ok(tables.every(row=>row.rowsecurity));
    await db.query('SELECT event_key FROM security_event_feed LIMIT 1');
    console.log({runtimeChecks:'READ_ONLY_OK',...identity,rlsTables:tables.length});
  });
} catch(error) {
  console.error('Runtime verification failed; keep Monitoring disabled.',{name:error.name,code:error.code});process.exitCode=1;
} finally {await pool.end();}
'@ | node --env-file=.env.monitoring.runtime.local --import tsx --input-type=module

if ($LASTEXITCODE -ne 0) { throw 'Runtime chưa đạt; chưa bật Monitoring.' }
```

Đây là kiểm tra chỉ đọc trên quyền hiệu lực, không thử UPDATE/DELETE thật để xem có bị chặn không. Nếu quyền immutable vẫn true, kiểm tra role membership/ownership/grants từ owner; không cấp thêm ALL hoặc tắt RLS.

## 7. Tạo khóa và bật theo thứ tự

Sau khi database/grants đã đạt, chuẩn bị khóa HMAC riêng trong backend. Không dùng lại WORKER_PROXY_SECRET hoặc khóa test Buffer.alloc trong repository; không đưa HMAC key vào VITE_, Git hoặc log.

Nếu môi trường đã có khóa đang dùng thì giữ khóa đó. Đổi khóa là thao tác rotation riêng: subject R01B của khóa mới không liên kết với kỳ trước; alert và dữ liệu lịch sử cũ không tự bị xóa.

Nếu runtime local file có đúng một dòng `SECURITY_MONITORING_HMAC_KEY=`, có thể thay dòng đó mà không in giá trị ra terminal:

```powershell
$runtimeFile = (Resolve-Path -LiteralPath '.env.monitoring.runtime.local').Path
$runtimeText = Get-Content -LiteralPath $runtimeFile -Raw
if ([regex]::Matches($runtimeText, '(?m)^SECURITY_MONITORING_HMAC_KEY=.*$').Count -ne 1) {
    throw 'Cần đúng một dòng SECURITY_MONITORING_HMAC_KEY= trong file runtime.'
}
$monitoringKey = node --input-type=module -e "import { randomBytes } from 'node:crypto'; process.stdout.write(randomBytes(32).toString('base64url'))"
if ($LASTEXITCODE -ne 0) { throw 'Chưa tạo được khóa.' }
$runtimeText = [regex]::Replace($runtimeText, '(?m)^SECURITY_MONITORING_HMAC_KEY=.*$', ('SECURITY_MONITORING_HMAC_KEY=' + $monitoringKey))
Set-Content -LiteralPath $runtimeFile -Value $runtimeText -Encoding utf8
Remove-Variable monitoringKey,runtimeText
```

Khóa được tạo vẫn là secret trong file: quản lý quyền đọc và chuyển vào secret/environment manager của môi trường đích khi được phép. Không gửi file hoặc nội dung khóa cho người khác.

Thứ tự bật:

1. `SECURITY_MONITORING_ENABLED=true`, `SECURITY_MONITORING_CAPTURE_ENABLED=false`: xác nhận Admin đọc được dữ liệu/legacy/empty states; Employee/Guest bị403. Chưa có collection mới.
2. Khi đọc và quyền đã đúng, đặt `SECURITY_MONITORING_CAPTURE_ENABLED=true`, giữ khóa hợp lệ; khởi động lại runtime hoặc thực hiện deployment được phê duyệt để process nhận biến mới.
3. Đăng nhập Admin qua đường truy cập nội bộ hợp lệ hiện tại. Kiểm tra meta: collectionStatus=ENABLED, coverage=BACKEND_ONLY, completeness=NOT_GUARANTEED. Cloudflare/Vercel CDN vẫn NOT_CONNECTED là đúng phạm vi v1.

Nếu sau này cần chạy Node server trên máy với database thật và cấu hình IAP tương ứng đã được chuẩn bị, entry point là:

```powershell
Select-LuminaEnvironment '.env.monitoring.runtime.local'
node --env-file=.env.monitoring.runtime.local --import tsx backend/src/server.ts
```

Lệnh này dùng runtime connection, không tự migrate/seed. Không dùng owner file. Gate vẫn phải được cấu hình đúng cho các đường nội bộ; không bỏ IAP vì local URL chưa được Cloudflare bảo vệ. Nếu topology thực tế chỉ chạy qua Vercel/Worker, tiếp tục dùng topology đó và triển khai bản build theo quy trình được phê duyệt riêng; việc viết file này không phải quyền push/deploy/chuyển Worker upstream.

## 8. Smoke test với sự kiện thật, không seed giả

Chỉ thực hiện sau khi có quyền kiểm thử môi trường đích. Không chạy một loạt request hoặc cố gây account lockout trên Production.

| Kiểm tra thủ công | Kỳ vọng |
| --- | --- |
| Admin đăng nhập/đăng xuất bình thường | Activity Logs còn hoạt động; feed chiếu canonical event, không tạo bản sao login trong security_events |
| Admin mở Monitoring | Overview/events/alerts hoặc empty state; lỗi truy vấn hiển thị lỗi, không số0 giả |
| Employee gọi một API quản trị không có quyền qua Access hợp lệ | HTTP403, có Request ID; nếu telemetry được lưu thì có AUTHORIZATION_DENIED, không suy Device Trust failure |
| Employee/Guest mở Monitoring trực tiếp hoặc gọi API | Backend403; menu không xuất hiện |
| Admin xuất phạm vi nhỏ | CSV chỉ có các cột cho phép; không token/cookie/raw metadata |
| Có alert thật cần xử lý | Transition hợp lệ và history cùng được ghi; không tạo alert giả chỉ để thử trên Production |

Không cần tạo đủ5 denial hoặc khóa một tài khoản thật để chứng minh threshold: logic đã được thử bằng DB ảo. Nếu cần bài abuse/flood/full JWT matrix với dữ liệu thật, lập kế hoạch riêng trên staging.

Theo dõi diagnostic BUFFER_FULL, FLUSH_FAILED, DETECTION_PARTIAL và AUDIT_CONTEXT_UNAVAILABLE. Bộ thử burst đã chứng minh có thể mất event; không dùng dashboard này như kho chứng cứ đầy đủ hoặc chỉ báo duy nhất của hệ thống.

## 9. Rollback và xử lý lỗi

| Hiện tượng | Hành động |
| --- | --- |
| TLS/certificate failure | Kiểm tra đúng host, CA/trust chain và certificate; giữ SSL verification |
| Baseline checksum khác | Dừng migration, so sánh với lịch sử triển khai; không sửa ledger hoặc migration cũ |
| Missing table/view/column | Giữ module off, kiểm tra schema và migration005 bằng owner đã xác nhận |
| Permission denied | Kiểm tra runtime role/grants/RLS/role membership; không chạy app bằng owner |
| CONFIG_ERROR | Kiểm tra giá trị true/false và HMAC key; không in key để debug |
|429 | Chờ cửa sổ quota; không tăng ngưỡng hoặc chạy loop request trên Production |
| Lỗi/tăng latency sau bật capture | Tắt capture trước; nếu cần tắt module, giữ dữ liệu và kiểm tra pool/diagnostic |

Rollback ứng dụng: đặt capture=false, module=false, quay về build đã hoạt động theo quy trình triển khai được cho phép. Giữ migration cộng thêm và lịch sử. **Không drop bảng, xóa log, sửa checksum hoặc chạy seed để rollback.**

Retention không chạy tự động. Khi có quyết định bảo trì riêng, có thể xem dry-run bằng owner/maintenance connection đúng đích:

```powershell
Select-LuminaEnvironment '.env.monitoring.owner.local'
node --env-file=.env.monitoring.owner.local --import tsx backend/scripts/security-monitoring-retention.ts --dry-run
```

Không có lệnh retention `--apply` trong quy trình kích hoạt này. Apply xóa dữ liệu là bước bảo trì riêng, cần xác nhận schema/host/database và quyền tương ứng.

## 10. Ghi nhận sau khi người vận hành thực hiện

Lưu project/host đã che thông tin nhạy cảm, database/schema, code commit, checksum005, người thực hiện, thời điểm, preflight/runtime results, smoke Request IDs và kết quả rollback nếu có. Không ghi password, URL có credentials, JWT, cookie hoặc khóa HMAC vào báo cáo.

Chỉ sau khi các bước thực tế đã chạy và có bằng chứng mới cập nhật NOT TESTED ở báo cáo03. Hiện tại các mục liên quan database/cloud thật vẫn **NOT TESTED / NOT EXECUTED**.
