const STORAGE_KEY = "wa_admin_locale";
const DEFAULT_LOCALE = "zh-HK";
const SUPPORTED = new Set(["zh-HK", "en"]);

const dict = {
  "zh-HK": {
    "doc.title": "WA Gateway · 管理控制台",
    "login.title": "雲端管理",
    "login.lede":
      "管理多專案 WhatsApp Gateway 的專案、路由來源、用量與節奏參數。",
    "login.placeholder": "貼上 Railway 管理金鑰",
    "login.submit": "進入控制台",
    "login.hint":
      "工作階段 cookie 有效期 7 日。亦可直接以 <code>Authorization: Bearer &lt;ADMIN_API_KEY&gt;</code> 呼叫 API。",
    "brand.sub": "雲端管理控制台",
    "nav.aria": "管理分頁",
    "nav.overview": "總覽",
    "nav.projects": "專案",
    "nav.routing": "路由",
    "nav.usage": "用量",
    "nav.settings": "設定",
    "nav.logout": "登出",
    "lang.aria": "介面語言",
    "lang.zh": "中文",
    "lang.en": "English",
    "overview.title": "總覽",
    "overview.lede": "Agent 狀態、佇列深度與近期節奏——與頁面一併重新整理。",
    "projects.title": "專案",
    "projects.lede": "建立、暫停、撤銷、刪除與旋轉密鑰。Token 只會顯示一次。",
    "projects.new": "新增專案",
    "projects.th.id": "ID",
    "projects.th.name": "名稱",
    "projects.th.status": "狀態",
    "projects.th.webhook": "Webhook",
    "projects.th.rate": "每分鐘上限",
    "projects.th.actions": "操作",
    "projects.empty": "尚未有專案。按「新增專案」開始。",
    "routing.title": "路由來源",
    "routing.lede":
      "各專案允許的電話與群組 JID。<strong>群組</strong>仍互斥（重疊儲存 → <code>409 routing_conflict</code>）。<strong>電話</strong>可掛多個啟用中專案（多資格）；單一專案號碼行為不變。多資格號碼用 WhatsApp 傳 <code>轉#代碼</code>（例 <code>轉#SK11</code>）黏著切換，<code>轉#列表</code>查看可用代碼；切換成功後維持至下次 <code>轉#…</code>。",
    "routing.detectedTitle": "偵測到的群組",
    "routing.detectedLede":
      "對比 agent 回報的群組與路由綁定；未綁定列置頂並標示「未綁定」，方便複製 JID 或加入專案。邀請連結本身不是 JID；bot 必須已在群內。",
    "routing.detectedEmpty":
      "尚無群組清單。確認 agent 在線且 bot 已加入目標群組；清單約每分鐘隨心跳更新。",
    "routing.detectedMeta":
      "{count} 個群組 · {unbound} 個未綁定 · 更新於 {updated}",
    "routing.detectedOffline": "Agent 離線 — 顯示最後一次回報（可能過期）。",
    "routing.refreshGroups": "重新整理",
    "routing.th.name": "群組名稱",
    "routing.th.jid": "JID",
    "routing.th.bound": "綁定專案",
    "routing.th.actions": "操作",
    "routing.unbound": "未綁定",
    "routing.addToProject": "加入專案…",
    "routing.noProjects": "尚無可編輯專案",
    "routing.copyJid": "複製 JID",
    "routing.copied": "已複製",
    "routing.copyFailed": "無法複製，請手動選取",
    "routing.sticky": "黏著綁定（多資格電話）",
    "routing.stickyEmpty": "尚無黏著綁定。",
    "routing.stickyMeta": "{count} 個黏著號碼",
    "routing.multi": "多資格",
    "routing.empty": "尚未有路由資料。請先建立專案。",
    "routing.phones": "電話",
    "routing.groups": "群組",
    "routing.version": "版本 {version} · 更新於 {updated}",
    "routing.merged": "合併後啟用地圖",
    "routing.mergedMeta": "{phones} 個電話 · {groups} 個群組",
    "routing.off": "（關閉）",
    "routing.editTitle": "編輯路由 · ",
    "routing.phonesLabel": "允許電話（每行一個）",
    "routing.groupsLabel": "群組（每行 jid|標籤）",
    "routing.save": "儲存路由",
    "routing.conflict": "衝突：{detail}",
    "usage.title": "用量計量",
    "usage.lede":
      "訊息則數加上媒體／流量位元組（入站媒體 sizeBytes；出站文字計 UTF-8 長度，出站圖片計檔案大小）。",
    "usage.days": "日數",
    "usage.chartAria": "用量圖表",
    "usage.th.day": "日期",
    "usage.th.project": "專案",
    "usage.th.in": "入站",
    "usage.th.out": "出站",
    "usage.th.inBytes": "入站位元組",
    "usage.th.outBytes": "出站位元組",
    "usage.empty": "暫無用量資料。",
    "usage.emptyDays": "所選期間沒有每日用量。",
    "usage.inbound": "入站",
    "usage.outbound": "出站",
    "usage.daysMeta": "{bytes} · {days} 日",
    "usage.projectMeta":
      "入 {inbound}（{inBytes}）· 出 {outbound}（{outBytes}）",
    "usage.barTitle": "{day}：入 {inbound} / 出 {outbound}",
    "billing.title": "計費（本月）",
    "billing.lede":
      "每專案可設月費、額度與超額單價。期間為 Asia/Hong_Kong 日曆月；僅預覽金額，不含付款。",
    "billing.month": "月份",
    "billing.refresh": "重新整理",
    "billing.pdfAll": "下載全部 PDF",
    "billing.pdf": "下載 PDF",
    "billing.edit": "計費設定",
    "billing.editTitle": "計費設定 · ",
    "billing.enabled": "啟用計費",
    "billing.currency": "貨幣",
    "billing.monthlyFee": "月費",
    "billing.meterMessages": "計量訊息",
    "billing.includedMessages": "包含訊息額度",
    "billing.overagePerMessage": "超額單價／則",
    "billing.meterBytes": "計量流量",
    "billing.includedBytes": "包含流量額度（位元組）",
    "billing.overagePerMb": "超額單價／MB",
    "billing.mbHint":
      "1 MB = 1 048 576 bytes（MiB）。未啟用前估計應付為 0。",
    "billing.empty": "尚無專案可計費。",
    "billing.period": "期間 {from} → {to}（{tz}）",
    "billing.statusOn": "已啟用",
    "billing.statusOff": "未計費",
    "billing.usageMsgs": "訊息 {n}",
    "billing.usageBytes": "流量 {bytes}",
    "billing.overage": "超額：訊息 {msgs} · 流量 {mb} MB",
    "billing.due": "估計應付 {amount}",
    "billing.saved": "計費設定已儲存。",
    "act.billing": "計費",
    "settings.title": "設定",
    "settings.lede":
      "編輯節奏參數（寫入 Postgres）與 Resend 告警。密鑰不會完整顯示。",
    "settings.empty": "無法載入設定。",
    "settings.agent": "Agent／健康狀態",
    "settings.connected": "已連線",
    "settings.sessionStatus": "工作階段狀態",
    "settings.lastHeartbeat": "最近心跳",
    "settings.qrNeeded": "需要 QR",
    "settings.dbOk": "資料庫正常",
    "settings.service": "服務",
    "settings.yes": "是",
    "settings.no": "否",
    "settings.pacing": "節奏參數（已持久化）",
    "settings.pacingLive":
      "即時：上次送出 {last} · 下次 {next} · 平均 {avg} ms · 深度 {depth}",
    "settings.savePacing": "儲存節奏",
    "settings.pacingSaved": "節奏已儲存並套用。",
    "settings.jitterMin": "jitterMinMs（抖動下限）",
    "settings.jitterMax": "jitterMaxMs（抖動上限）",
    "settings.minReply": "minReplyDelayMs（最短回覆延遲）",
    "settings.projectRate": "projectRatePerMinute（專案每分鐘）",
    "settings.globalHour": "globalRatePerHour（全域每小時）",
    "settings.globalDay": "globalRatePerDay（全域每日）",
    "settings.maxAttempts": "maxAttempts（最大重試）",
    "settings.depthEvery": "depthSlowdownEvery（深度減速每 N 筆）",
    "settings.depthMs": "depthSlowdownMs（深度減速毫秒）",
    "settings.depthCap": "depthSlowdownCapMs（深度減速上限）",
    "settings.alerts": "告警（Resend）",
    "settings.enableAlerts": "啟用電郵告警",
    "settings.fromEmail": "寄件電郵",
    "settings.toEmails": "收件電郵（逗號分隔）",
    "settings.resendKeySet": "Resend API 金鑰（已設定——留空則保留）",
    "settings.resendKeyUnset": "Resend API 金鑰（未設定）",
    "settings.clearKey": "清除已存 API 金鑰",
    "settings.notifyOffline": "Agent 離線／心跳過期",
    "settings.notifyQr": "需要 QR／重新配對",
    "settings.notifyDead": "死信工作",
    "settings.cooldown": "冷卻分鐘",
    "settings.saveAlerts": "儲存告警",
    "settings.testAlerts": "立即跑一次評估",
    "settings.alertsSaved": "告警設定已儲存。",
    "settings.evaluatorRan": "評估已執行。",
    "settings.env": "環境安全設定（唯讀）",
    "settings.envEmpty": "無",
    "dialog.newProject": "新增專案",
    "dialog.editProject": "編輯 {id}",
    "dialog.id": "ID",
    "dialog.name": "名稱",
    "dialog.webhook": "入站 webhook URL",
    "dialog.rate": "每分鐘速率上限",
    "dialog.ratePlaceholder": "選填",
    "dialog.cancel": "取消",
    "dialog.save": "儲存",
    "secret.copy": "請立即複製——只顯示一次",
    "secret.dismiss": "關閉",
    "secret.token": "專案 token",
    "secret.webhook": "Webhook 密鑰",
    "secret.newToken": "新專案 token",
    "secret.newWebhook": "新 webhook 密鑰",
    "act.edit": "編輯",
    "act.route": "路由",
    "act.rotateToken": "旋轉 token",
    "act.rotateSecret": "旋轉 webhook",
    "act.pause": "暫停",
    "act.activate": "啟用",
    "act.revoke": "撤銷",
    "act.delete": "刪除",
    "status.active": "啟用中",
    "status.paused": "已暫停",
    "status.revoked": "已撤銷",
    "overview.agent": "Agent",
    "overview.online": "在線",
    "overview.offline": "離線",
    "overview.agentMeta": "最近 {time} · {session}",
    "overview.na": "不適用",
    "overview.database": "資料庫",
    "overview.dbOk": "正常",
    "overview.dbDown": "異常",
    "overview.local": "本機",
    "overview.queued": "佇列中",
    "overview.leased": "已租約 {n}",
    "overview.dead": "死信",
    "overview.sent": "已送出 {n}",
    "overview.avg": "平均間隔",
    "overview.nextEligible": "下次可送 {time}",
    "overview.projects": "專案",
    "overview.activeCount": "{n} 個啟用中",
    "overview.loadError": "載入錯誤",
    "overview.refreshFailed": "重新整理失敗",
    "err.emptyResponse": "空白回應：{path}（HTTP {status}）",
    "err.session": "無法檢查工作階段",
    "err.login": "登入失敗",
    "confirm.rotateToken": "確定要為 {id} 旋轉專案 token？",
    "confirm.rotateSecret": "確定要為 {id} 旋轉 webhook 密鑰？",
    "confirm.revoke": "確定撤銷專案 {id}？介面無法復原此操作。",
    "confirm.delete":
      "確定永久刪除已撤銷專案 {id}？路由、黏性綁定、佇列與用量紀錄會一併清除，無法復原。",
  },
  en: {
    "doc.title": "WA Gateway · Admin",
    "login.title": "Cloud admin",
    "login.lede":
      "Manage projects, routing sources, usage, and pacing for the multi-project WhatsApp gateway.",
    "login.placeholder": "Paste Railway admin key",
    "login.submit": "Enter console",
    "login.hint":
      "Session cookie lasts 7 days. You can also call APIs with <code>Authorization: Bearer &lt;ADMIN_API_KEY&gt;</code>.",
    "brand.sub": "Cloud admin console",
    "nav.aria": "Admin sections",
    "nav.overview": "Overview",
    "nav.projects": "Projects",
    "nav.routing": "Routing",
    "nav.usage": "Usage",
    "nav.settings": "Settings",
    "nav.logout": "Sign out",
    "lang.aria": "Interface language",
    "lang.zh": "中文",
    "lang.en": "English",
    "overview.title": "Overview",
    "overview.lede":
      "Agent health, queue depth, and recent pacing — refreshed with the page.",
    "projects.title": "Projects",
    "projects.lede":
      "Create, pause, revoke, delete, and rotate secrets. Tokens show once.",
    "projects.new": "New project",
    "projects.th.id": "ID",
    "projects.th.name": "Name",
    "projects.th.status": "Status",
    "projects.th.webhook": "Webhook",
    "projects.th.rate": "Rate/min",
    "projects.th.actions": "Actions",
    "projects.empty": 'No projects yet. Click "New project" to start.',
    "routing.title": "Routing sources",
    "routing.lede":
      "Allowed phones and group JIDs per project. <strong>Groups</strong> stay exclusive (overlap save → <code>409 routing_conflict</code>). <strong>Phones</strong> may sit on multiple active whitelists (multi-eligible); single-project phones behave as before. Multi-eligible numbers sticky-switch via WhatsApp <code>轉#CODE</code> (e.g. <code>轉#SK11</code>); <code>轉#列表</code> lists codes; binding lasts until the next <code>轉#…</code>.",
    "routing.detectedTitle": "Detected groups",
    "routing.detectedLede":
      "Contrast agent-reported groups with routing bindings; unbound rows sort first and show 「未綁定」/Unbound for easy copy or Add to project. Invite links are not JIDs; the bot must already be a member.",
    "routing.detectedEmpty":
      "No group list yet. Ensure the agent is online and the bot has joined the target group; the list refreshes with heartbeats (~every minute).",
    "routing.detectedMeta":
      "{count} group(s) · {unbound} unbound · updated {updated}",
    "routing.detectedOffline": "Agent offline — showing last report (may be stale).",
    "routing.refreshGroups": "Refresh",
    "routing.th.name": "Group name",
    "routing.th.jid": "JID",
    "routing.th.bound": "Bound project",
    "routing.th.actions": "Actions",
    "routing.unbound": "Unbound",
    "routing.addToProject": "Add to project…",
    "routing.noProjects": "No editable projects",
    "routing.copyJid": "Copy JID",
    "routing.copied": "Copied",
    "routing.copyFailed": "Copy failed — select manually",
    "routing.sticky": "Sticky bindings (multi-eligible phones)",
    "routing.stickyEmpty": "No sticky bindings yet.",
    "routing.stickyMeta": "{count} sticky phone(s)",
    "routing.multi": "multi",
    "routing.empty": "No routing data yet. Create a project first.",
    "routing.phones": "Phones",
    "routing.groups": "Groups",
    "routing.version": "version {version} · updated {updated}",
    "routing.merged": "Merged active map",
    "routing.mergedMeta": "{phones} phones · {groups} groups",
    "routing.off": " (off)",
    "routing.editTitle": "Edit routing · ",
    "routing.phonesLabel": "Allowed phones (one per line)",
    "routing.groupsLabel": "Groups (jid|label per line)",
    "routing.save": "Save routing",
    "routing.conflict": "Conflict: {detail}",
    "usage.title": "Usage metering",
    "usage.lede":
      "Message counts plus media/traffic bytes (inbound media sizeBytes; outbound UTF-8 text length or image file size).",
    "usage.days": "Days",
    "usage.chartAria": "Usage chart",
    "usage.th.day": "Day",
    "usage.th.project": "Project",
    "usage.th.in": "Inbound",
    "usage.th.out": "Outbound",
    "usage.th.inBytes": "In bytes",
    "usage.th.outBytes": "Out bytes",
    "usage.empty": "No usage data yet.",
    "usage.emptyDays": "No daily usage for the selected range.",
    "usage.inbound": "Inbound",
    "usage.outbound": "Outbound",
    "usage.daysMeta": "{bytes} · {days} days",
    "usage.projectMeta":
      "in {inbound} ({inBytes}) · out {outbound} ({outBytes})",
    "usage.barTitle": "{day}: in {inbound} / out {outbound}",
    "billing.title": "Billing (this month)",
    "billing.lede":
      "Per-project monthly fee, quotas, and overage rates. Period is an Asia/Hong_Kong calendar month. Preview only — no payments.",
    "billing.month": "Month",
    "billing.refresh": "Refresh",
    "billing.pdfAll": "Download all PDF",
    "billing.pdf": "Download PDF",
    "billing.edit": "Billing settings",
    "billing.editTitle": "Billing · ",
    "billing.enabled": "Enable billing",
    "billing.currency": "Currency",
    "billing.monthlyFee": "Monthly fee",
    "billing.meterMessages": "Meter messages",
    "billing.includedMessages": "Included message quota",
    "billing.overagePerMessage": "Overage price / message",
    "billing.meterBytes": "Meter traffic",
    "billing.includedBytes": "Included traffic quota (bytes)",
    "billing.overagePerMb": "Overage price / MB",
    "billing.mbHint":
      "1 MB = 1,048,576 bytes (MiB). Estimated due is 0 until billing is enabled.",
    "billing.empty": "No projects to bill yet.",
    "billing.period": "Period {from} → {to} ({tz})",
    "billing.statusOn": "Enabled",
    "billing.statusOff": "Not billed",
    "billing.usageMsgs": "Messages {n}",
    "billing.usageBytes": "Traffic {bytes}",
    "billing.overage": "Overage: msgs {msgs} · traffic {mb} MB",
    "billing.due": "Estimated due {amount}",
    "billing.saved": "Billing settings saved.",
    "act.billing": "Billing",
    "settings.title": "Settings",
    "settings.lede":
      "Edit pacing (persisted in Postgres) and Resend alerts. Secret values are never shown in full.",
    "settings.empty": "Unable to load settings.",
    "settings.agent": "Agent / health",
    "settings.connected": "connected",
    "settings.sessionStatus": "sessionStatus",
    "settings.lastHeartbeat": "lastHeartbeatAt",
    "settings.qrNeeded": "qrNeeded",
    "settings.dbOk": "database.ok",
    "settings.service": "service",
    "settings.yes": "true",
    "settings.no": "false",
    "settings.pacing": "Pacing (persisted)",
    "settings.pacingLive":
      "Live: lastSent {last} · next {next} · avg {avg} ms · depth {depth}",
    "settings.savePacing": "Save pacing",
    "settings.pacingSaved": "Pacing saved and applied.",
    "settings.jitterMin": "jitterMinMs",
    "settings.jitterMax": "jitterMaxMs",
    "settings.minReply": "minReplyDelayMs",
    "settings.projectRate": "projectRatePerMinute",
    "settings.globalHour": "globalRatePerHour",
    "settings.globalDay": "globalRatePerDay",
    "settings.maxAttempts": "maxAttempts",
    "settings.depthEvery": "depthSlowdownEvery",
    "settings.depthMs": "depthSlowdownMs",
    "settings.depthCap": "depthSlowdownCapMs",
    "settings.alerts": "Alerts (Resend)",
    "settings.enableAlerts": "Enable email alerts",
    "settings.fromEmail": "From email",
    "settings.toEmails": "To emails (comma-separated)",
    "settings.resendKeySet": "Resend API key (set — leave blank to keep)",
    "settings.resendKeyUnset": "Resend API key (not set)",
    "settings.clearKey": "Clear stored API key",
    "settings.notifyOffline": "Agent offline / stale heartbeat",
    "settings.notifyQr": "QR / re-pair needed",
    "settings.notifyDead": "Dead-letter jobs",
    "settings.cooldown": "Cooldown minutes",
    "settings.saveAlerts": "Save alerts",
    "settings.testAlerts": "Run evaluator once",
    "settings.alertsSaved": "Alert settings saved.",
    "settings.evaluatorRan": "Evaluator ran.",
    "settings.env": "Env-safe config",
    "settings.envEmpty": "none",
    "dialog.newProject": "New project",
    "dialog.editProject": "Edit {id}",
    "dialog.id": "ID",
    "dialog.name": "Name",
    "dialog.webhook": "Inbound webhook URL",
    "dialog.rate": "Rate limit / min",
    "dialog.ratePlaceholder": "optional",
    "dialog.cancel": "Cancel",
    "dialog.save": "Save",
    "secret.copy": "Copy now — shown once",
    "secret.dismiss": "Dismiss",
    "secret.token": "Project token",
    "secret.webhook": "Webhook secret",
    "secret.newToken": "New project token",
    "secret.newWebhook": "New webhook secret",
    "act.edit": "Edit",
    "act.route": "Routing",
    "act.rotateToken": "Rotate token",
    "act.rotateSecret": "Rotate webhook",
    "act.pause": "Pause",
    "act.activate": "Activate",
    "act.revoke": "Revoke",
    "act.delete": "Delete",
    "status.active": "active",
    "status.paused": "paused",
    "status.revoked": "revoked",
    "overview.agent": "Agent",
    "overview.online": "Online",
    "overview.offline": "Offline",
    "overview.agentMeta": "last {time} · {session}",
    "overview.na": "n/a",
    "overview.database": "Database",
    "overview.dbOk": "OK",
    "overview.dbDown": "Down",
    "overview.local": "local",
    "overview.queued": "Queued",
    "overview.leased": "leased {n}",
    "overview.dead": "Dead letter",
    "overview.sent": "sent {n}",
    "overview.avg": "Avg interval",
    "overview.nextEligible": "next eligible {time}",
    "overview.projects": "Projects",
    "overview.activeCount": "{n} active",
    "overview.loadError": "Load error",
    "overview.refreshFailed": "refresh failed",
    "err.emptyResponse": "Empty response for {path} (HTTP {status})",
    "err.session": "Unable to check session",
    "err.login": "Login failed",
    "confirm.rotateToken": "Rotate project token for {id}?",
    "confirm.rotateSecret": "Rotate webhook secret for {id}?",
    "confirm.revoke":
      "Revoke project {id}? This cannot be undone from the UI.",
    "confirm.delete":
      "Permanently delete revoked project {id}? Routing, sticky bindings, queue jobs, and usage rows are removed and cannot be recovered.",
  },
};

let locale = DEFAULT_LOCALE;

export function getLocale() {
  return locale;
}

export function loadStoredLocale() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && SUPPORTED.has(raw)) {
      locale = raw;
      return locale;
    }
  } catch {
    /* ignore */
  }
  locale = DEFAULT_LOCALE;
  return locale;
}

export function setLocale(next) {
  if (!SUPPORTED.has(next)) return locale;
  locale = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
  return locale;
}

export function t(key, vars = {}) {
  const table = dict[locale] || dict[DEFAULT_LOCALE];
  let str = table[key] ?? dict.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{${k}}`, String(v));
  }
  return str;
}

export function applyStaticI18n(root = document) {
  document.documentElement.lang = locale === "zh-HK" ? "zh-HK" : "en";
  document.title = t("doc.title");

  root.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const key = el.getAttribute("data-i18n-html");
    if (key) el.innerHTML = t(key);
  });
  root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key) el.setAttribute("placeholder", t(key));
  });
  root.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    const key = el.getAttribute("data-i18n-aria");
    if (key) el.setAttribute("aria-label", t(key));
  });

  root.querySelectorAll("[data-locale]").forEach((btn) => {
    const active = btn.getAttribute("data-locale") === locale;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}
