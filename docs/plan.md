# WhatsApp 多專案閘道 — 開發計劃（倉庫準據）

完整原文見同目錄 [whatsapp-multi-project-gateway-plan.pdf](/cursor/stores/self/docs/whatsapp-multi-project-gateway-plan.pdf)。本檔為開工事摘要；細節以 PDF 為準，重大決策後再改版。

## 目標

獨立雲端閘道 + 本機 agent（仿現網 WS-BOT），一號碼服務多業務專案；業務只經標準 API。開發期零依賴 SK11。

## 成功標準（S1–S8）

雙 demo 不串線、白名單／群 JID 路由、≤30s 生效、雲端佇列＋jitter、session 恢復＋冪等、運維對齊、文件齊後可只改 env 切 SK11。

## Monorepo

`packages/contracts` · `cloud-gateway` · `local-agent` · `demo-project` · `docs/` · `docker-compose.yml`

## Phase 順序

0 骨架 → 1 Cloud MVP → 2 Local Agent → 3 Demo → 4 節奏／韌性 → 5 控制台 → 6 SK11 切換（另任務）

## 第一週里程碑

D1 骨架+health+DB · D2 Routing · D3 Messages/lease · D4–5 Local · D6 雙租戶 · D7 文件／回顧

## Phase 0 決策（已落地）

- 佇列：**Postgres MVP**（後續可換 Redis / BullMQ）
- 交付：monorepo 骨架、`GET /v1/health`、契約套件、docker-compose（Postgres）、CI、`.env.example`、文件目錄
- 邊界：本倉零 SK11 業務碼

## Phase 1（Cloud MVP）

- Admin project CRUD（`/v1/admin/projects` + seed CLI）
- `PUT/GET /v1/routing` + **群組**衝突檢測（群 JID 互斥 → **409** `routing_conflict`）；電話可多掛（多資格 + 黏著 `轉#`，見 [project-switch.md](./project-switch.md)）
- `POST/GET /v1/messages` → Postgres `outbound_jobs`
- Agent：heartbeat、inbound（含 `轉#` 攔截）、outbound/lease、ack、merged routing
- Auth：project token ≠ agent token ≠ admin key
- Curl 流程：[phase-1-curl.md](./phase-1-curl.md)

## Phase 2（Local Agent）

- `packages/local-agent`：wwebjs + LocalAuth、QR/status、heartbeat
- 入站文字＋媒體白名單 stub → cloud inbound；出站僅 lease→send→ack（無旁路）
- 運維：[ops-local.md](./ops-local.md)（對齊 WS-BOT 習慣，零 SK11）

## Phase 3（Demo 業務專案）

- `packages/demo-project`：HMAC inbound、PUT routing、POST messages（A/B env）
- 接入說明：[onboarding-project.md](./onboarding-project.md)
- 雙租戶煙測：`scripts/smoke-dual-tenant.sh`

## Phase 4（節奏／韌性）

- 雲端全域串行 lease、jitter 2–8s、最小回覆延遲、專案／全域限速、優先級、指數退避死信
- Metrics：`GET /v1/admin/metrics`；說明：[phase-4-pacing.md](./phase-4-pacing.md)
- 本機仍僅 lease→send→ack（無旁路）

## Phase 5（控制台）

- 同 Railway `cloud-gateway` 服務提供 `/admin/` UI（`ADMIN_API_KEY` 登入／session cookie）
- 專案 CRUD／rotate、路由來源、用量（條數＋位元組）、佇列／心跳
- 仿人節奏：**Phase 4 雲端佇列執行**；Admin **可寫入**並持久化到 Postgres（覆蓋 env 初值）
- Resend 告警設定（掉線／QR／死信）；群列表改由 local-agent 心跳回報成員群，Admin 可複製 JID 再貼入路由（邀請連結仍非 JID）
- 說明：[phase-5-admin.md](./phase-5-admin.md)

## Deploy note

- Cloud gateway → Railway（僅 `cloud-gateway` + Postgres；見 [ops-cloud.md](./ops-cloud.md)）
- Local agent → 家用電腦；`contracts` / `demo-project` 不部署為 Railway service
