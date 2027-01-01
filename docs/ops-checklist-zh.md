# 本機堆疊操作清單（ELTON / Windows）

完整英文說明見 [ops-local.md](./ops-local.md)。雲端 Gateway 在 Railway；本機跑 local-agent、demo-a、demo-b、path proxy、ngrok。

## 開機後啟動

1. 打開 PowerShell，進入倉庫：`cd C:\Users\Janice\ws21223344`
2. 確認有本機密鑰檔（不要提交 Git）：
   - 根目錄 `.env`（從 `.env.example` 複製）— `WA_GATEWAY_BASE_URL`、`WA_AGENT_TOKEN`
   - `packages\demo-project\env\demo-a.env`、`demo-b.env`（專案 token / webhook secret / 白名單電話）
3. 啟動：

```powershell
.\scripts\start-local-stack.ps1 -StartNgrok
.\scripts\health-local-stack.ps1
```

4. 預期：
   - 本機 `http://127.0.0.1:8787/health` → `ready=true`
   - Railway `/v1/health` → `agent.connected=true`
5. 若 ngrok 網域變了，更新雲端兩個專案的 webhook：
   - demo-a：`https://<ngrok>/inbound`
   - demo-b：`https://<ngrok>/b/inbound`

## 雲端控制台（Phase 5）

- 網址：`https://wa-bot-2424242.up.railway.app/admin/`（或你的 Railway 網域 `/admin/`）
- 登入：貼上 Railway 變數 **`ADMIN_API_KEY`**（會寫入 7 天 HttpOnly cookie）
- 可做：專案建立／暫停／撤銷、旋轉 token／webhook secret（只顯示一次）、改白名單／群 JID、用量（條數＋位元組）、**調整 pacing／jitter**（寫入 DB 即生效）、**Resend 告警**
- **找群組 JID（不必上 Mac）：**路由分頁上方 **偵測到的群組** — local-agent 心跳會回報 bot **已加入**的群；對比路由後 **未綁定** 列置頂（名稱 + `@g.us` JID，可複製／加入專案）。邀請連結本身不是 JID；bot 必須先在群內。本機亦可：`curl -H "authorization: Bearer $WA_PAIR_TOKEN" http://127.0.0.1:8787/groups`
- **路由規則：**群組 JID 仍互斥（重疊 → **409** `routing_conflict`）。電話可掛多個啟用中專案；多資格號碼用 WhatsApp `轉#代碼`／`轉#列表` 黏著切換（詳見 [project-switch.md](./project-switch.md)）
- 介面預設繁中（zh-HK），右上可切換 **中文／English**（偏好存瀏覽器）
- 詳見 [phase-5-admin.md](./phase-5-admin.md)

## 日常檢查

| 項目 | 做法 |
|------|------|
| Agent 是否在線 | `.\scripts\health-local-stack.ps1`、Railway health，或控制台 Overview |
| 掃碼配對（僅失聯時） | `http://127.0.0.1:8787/pair?token=<token>` |
| 日誌 | `logs\local-agent.out.log`、`demo-a.out.log` 等 |
| 佇列 / 死信 | 控制台 Overview，或 `GET /v1/admin/metrics` 看 `depth.dead`、`queued` |
| 用量 | 控制台 Usage，或 `GET /v1/admin/usage?days=14` |
| 計費／月結 PDF | 控制台 Usage → 計費區塊（設月費／額度／超額；下載本月或所選月份 PDF），或 `GET /v1/admin/billing` / `…/statement.pdf` |

## 停止

```powershell
.\scripts\stop-local-stack.ps1
```

WhatsApp 登入狀態會保留在 `packages\local-agent\.wwebjs_auth`（不要隨便刪）。

## 建議常駐（對齊 SK11）

- 接電源時關閉自動睡眠。
- 用「工作排程器」登入時跑 `start-local-stack.ps1`，失敗自動重啟（或只對 local-agent 用 NSSM）。
- 停止請用 `stop-local-stack.ps1`，勿直接殺 chrome（易 EBUSY）。

## Agent 掉線時

1. 跑 `health-local-stack.ps1`，看本機 process 是否還在。
2. 日誌若出現 **EBUSY** / SingletonLock：

```powershell
.\scripts\stop-local-stack.ps1
.\scripts\recover-wa-session.ps1
.\scripts\start-local-stack.ps1
```

仍不行再加 `-KillChrome`。**不要**刪整個 `.wwebjs_auth`，除非你願意重新掃 QR。

3. 本機 `ready=true` 但雲端 `connected=false`：核對 `.env` 的 Gateway URL 與 `WA_AGENT_TOKEN` 是否與 Railway `AGENT_TOKEN` 一致。
4. Agent 恢復後，雲端佇列會自動 lease，不必重送 demo。
5. 可選：`.env` 設 `WA_CATCHUP_ENABLED=0` 關閉 ready 暖機（減少 Puppeteer 壓力）；`WA_RECONNECT_LOCK_WAIT_MS` 控制重連前等鎖時間。

## 出站圖片（第一期）

先升級本機 local-agent，再在雲端設 `OUTBOUND_IMAGE_ENABLED=1`。保留 `.wwebjs_auth`，session 仍有效就不必重掃 QR。專案先 `POST /v1/outbound-media` 上傳 JPEG／PNG（≤5MB），再 `POST /v1/messages` 帶 `type:"image"` 與 `mediaId`。文字發送不變。

## 出站失敗 / 死信（雲端已實作）

- 每次 lease 算一次 attempt；ack `failed` 後指數退避重試。
- 達到 `MAX_SEND_ATTEMPTS`（預設 5）→ 狀態 `dead`，不再發送。
- 詳見英文 [phase-4-pacing.md](./phase-4-pacing.md)。

## 埠口一覽

| 服務 | 埠 |
|------|-----|
| demo-a | 3089 |
| path proxy（ngrok 指這裡） | 3090 |
| demo-b | 3091 |
| local-agent 狀態頁 | 8787 |
