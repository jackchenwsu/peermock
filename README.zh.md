# PeerMock

[English](README.md) | 中文

PeerMock 是仅向现有求职社区开放的双向模拟面试网站。成员通过邮箱验证码（或已开启的 Google 登录）和社区邀请码提交 LinkedIn 职业资料。管理员核对工作经历后，成员可以发布和认领 Coding、System Design 和 Behavioral 时段。

查看[开发路线图](ROADMAP.md)，在[讨论区](https://github.com/jackchenwsu/peermock/discussions)提问，或[报告问题和提交功能建议](https://github.com/jackchenwsu/peermock/issues/new/choose)。

成员指南：[将 PeerMock 面试时段加入日历](docs/calendar-invites.md)（英文）。

## 本地启动

使用 Node.js 24 和 npm。先启动兼容 Docker 的容器引擎，或在受支持的 Linux 和 Apple 芯片 Mac 上使用 Supabase CLI 的实验性原生运行模式。无需云端账号或生产密钥。

```sh
npm ci
npm run setup:local
npm run dev:local
```

打开[本地网站](http://127.0.0.1:3000)，用 `alex@example.test` 登录，在初始化输出的 Mailpit 地址查看验证码。体验注册时，使用新的 `@example.test` 邮箱和本地初始邀请码 `peermock-local`。用完后执行 `npm run stop:local`。

模拟账号、审核、预约及 PR 流程见[贡献指南](CONTRIBUTING.md)。涉及隐私或安全的问题请按[安全报告指南](SECURITY.md)私下反馈。项目采用 [MIT 许可证](LICENSE)。

如只需预览首页和注册界面，在新克隆的仓库执行 `npm run dev` 即可。自行部署时请参考[环境变量示例](.env.example)和下方说明。

## 配置与部署

1. 在独立 Supabase 项目的 SQL Editor 或迁移流程按文件名顺序执行 [数据库迁移](supabase/migrations)。为迁移创建的 `peermock_app` 角色设置随机密码后启用登录。应用通过专用角色访问私有 schema。保持该 schema 在 Supabase Data API 的 exposed schemas 列表之外。
2. 在项目 Connect 面板选择 Transaction pooler。用 `peermock_app.<项目 ID>` 和该角色密码构造 `DATABASE_URL`，密码中的 URI 特殊字符需要百分号编码。从 Database → Settings 下载 Supabase CA 证书，把证书 PEM 内容做 Base64 编码后设为 `DATABASE_CA_CERT`。生产数据库连接会验证 TLS 证书链和 pooler 主机名。把公开项目 URL 和 publishable key 填入对应环境变量。[Supabase 连接指南](https://supabase.com/docs/guides/database/connecting-to-postgres) · [SSL 证书说明](https://supabase.com/docs/guides/platform/ssl-enforcement)
3. 在 Supabase 开启 Email provider 和注册。将 **Confirm signup** 和 **Magic Link** 两种邮件模板都改成仓库中的验证码模板，设置 OTP 有效期为 600 秒，发送间隔为 60 秒。配置 Resend Custom SMTP，发件地址用 `hello@notify.peermock.com`。预约邮件使用同一发件地址，通过 `RESEND_API_KEY` 和 `MAIL_FROM` 配置。验证码和预约通知是两条独立链路。[验证码模板](supabase/templates/otp.html) · [邮箱验证码](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [自定义 SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
4. 在 Supabase Authentication → Users 创建并确认首位审核员的邮箱。核对审核员自己的职业资料后，通过 SQL Editor 创建其应用记录，替换以下占位值。此步骤只用于首位受信任的管理员。

   ```sql
   insert into peermock.members
     (id, admin, nickname, approved_at, linkedin, company, title)
   select id, true, '社区管理员', now(), 'https://www.linkedin.com/in/your-profile', 'Your Company', 'Your Title'
   from auth.users
   where email = 'admin@example.com' and email_confirmed_at is not null;
   ```

5. 使用 Vercel 部署 Next.js 项目并绑定 `peermock.com`。将 `APP_URL` 设为 `https://peermock.com`，设置随机的 `CRON_SECRET` 与其他环境变量。
6. 网站可访问后，在 Supabase Vault 添加 `peermock_app_url` 和 `peermock_cron_secret`，分别填写正式网站地址和与 Vercel 一致的密钥。在 SQL Editor 执行通知调度脚本，再通过 Cron 历史和 HTTP 响应确认任务每五分钟调用一次 `/api/cron` 并返回 200。[通知调度脚本](supabase/ops/schedule-notifications.sql) · [Supabase Cron](https://supabase.com/docs/guides/cron)
7. 管理员用邮箱验证码登录，通过「管理」生成首个邀请码。复制邀请码后在社区内分享。先邀请 30–50 人试点，准备 10–15 个时段，在管理页观察审核耗时、时段认领率和双方确认完成率。

### 可选：Google 登录

`GOOGLE_SIGN_IN_ENABLED` 设为 `true` 之前，网站只使用邮箱验证码。请按顺序操作。Google 客户端密钥只填写在 Supabase 控制台。

1. 在 Supabase **Authentication → Sign In / Providers** 确认 **Confirm email** 已开启。Supabase 只按已验证的邮箱把 Google 账号关联到现有成员，此设置保证该判断可靠。
2. 在 [Google Auth Platform](https://console.cloud.google.com/auth/overview) 填写品牌信息，受众选择 **External**，只添加 `openid`、`userinfo.email` 和 `userinfo.profile` 权限。创建 **Web application** 客户端，授权重定向 URI 填 `https://<project-ref>.supabase.co/auth/v1/callback`，然后发布应用。Google 要求已发布的应用提供首页和隐私政策页面。先替换 [`lib/legal.ts`](lib/legal.ts) 中的占位内容，再填写 `https://peermock.com/privacy` 和 `https://peermock.com/terms`。
3. 在 Supabase 的 **Google** provider 填写客户端 ID 和密钥，保持 **Skip nonce check** 和 **Allow users without an email** 关闭。在 **Authentication → URL Configuration** 将 Site URL 设为 `https://peermock.com`，并添加重定向 URL `https://peermock.com/auth/callback` 和 `https://peermock.com/auth/callback?mode=join`。
4. 在 Vercel 为 Production 设置 `GOOGLE_SIGN_IN_ENABLED=true`，然后重新部署。

登录后会返回 `APP_URL` 中的地址。停用时，清空该变量并重新部署，再关闭 Supabase 的 Google provider。成员账号保持不变，可用账号上的邮箱接收验证码登录。

Google 可能返回未验证的邮箱。此时 Supabase 会拒绝登录；如果该邮箱已属于某位成员，Supabase 会把这个 Google 账号存为一个没有邮箱的独立用户。即使之后 Google 验证了该邮箱，网站也不会登录到这个用户，成员应改用邮箱验证码。要让该 Google 账号正常关联，请在 Supabase **Authentication → Users** 删除这个没有邮箱的用户，再让成员重新使用 Google 登录。

应用自己的数据表和 cookie 不保留 Google 姓名、头像、账号 ID 或令牌。Supabase Auth 会在其 `auth` schema 中保存 Google 账号 ID、邮箱、姓名和头像地址。[Supabase Google 指南](https://supabase.com/docs/guides/auth/social-login/auth-google) · [身份关联](https://supabase.com/docs/guides/auth/auth-identity-linking)

开发阶段可手动触发通知任务。请求必须携带与部署配置相同的密钥。

```sh
curl --fail -H "Authorization: Bearer ${PEERMOCK_LOCAL_CRON_SECRET}" http://localhost:3000/api/cron
```

## 验证

```sh
npm run typecheck
npm test
npm run build
```

数据库集成测试需要一个可丢弃的 PostgreSQL 测试库。准备 Supabase 测试库，或在空 PostgreSQL 测试库创建 `anon`、`authenticated` 角色及 `auth.users(id uuid primary key, email text)`，然后执行所有数据库迁移后，设置应用角色密码并启用登录。运行测试时将 `PEERMOCK_TEST_ADMIN_URL` 指向该测试库的管理连接，将 `DATABASE_URL` 指向同库的 `peermock_app` 连接。测试会插入测试数据。没有设置测试管理连接时仅运行纯函数测试。

如需在真实浏览器中检查本地注册流程，执行 `npm_config_update_notifier=false npm run smoke:local`。首次使用前需安装测试浏览器，步骤见[贡献指南](CONTRIBUTING.md#check-joining-in-a-browser)。
