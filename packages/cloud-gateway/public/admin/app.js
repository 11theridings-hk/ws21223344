const state = {
  authenticated: false,
  projects: [],
  routing: null,
  usage: null,
  settings: null,
  metrics: null,
  editingProjectId: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

async function api(path, options = {}) {
  const { headers: optionHeaders, cache, ...rest } = options;
  const res = await fetch(path, {
    credentials: "include",
    // Admin JSON must not reuse Express ETag 304s (empty body → null parse).
    cache: cache ?? "no-store",
    headers: {
      "content-type": "application/json",
      ...(optionHeaders || {}),
    },
    ...rest,
  });
  let body = null;
  const text = await res.text();
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(body?.error || body?.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  // 304 / empty success bodies still count as ok for fetch; treat as soft miss.
  if (body == null) {
    const err = new Error(`Empty response for ${path} (HTTP ${res.status})`);
    err.status = res.status;
    err.body = null;
    throw err;
  }
  return body;
}

function showLogin(errorText = "") {
  const login = $("#login-view");
  const app = $("#app-view");
  login.hidden = false;
  app.hidden = true;
  login.classList.remove("is-hidden");
  app.classList.add("is-hidden");
  const err = $("#login-error");
  if (errorText) {
    err.hidden = false;
    err.textContent = errorText;
  } else {
    err.hidden = true;
    err.textContent = "";
  }
}

function showApp() {
  const login = $("#login-view");
  const app = $("#app-view");
  login.hidden = true;
  app.hidden = false;
  login.classList.add("is-hidden");
  app.classList.remove("is-hidden");
  const err = $("#login-error");
  err.hidden = true;
  err.textContent = "";
}

function setTab(name) {
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  $$(".panel").forEach((p) =>
    p.classList.toggle("active", p.id === `panel-${name}`),
  );
}

function fmtTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-HK", { hour12: false });
  } catch {
    return iso;
  }
}

function showSecret(lines) {
  const el = $("#secret-banner");
  el.hidden = false;
  el.innerHTML = `<strong>Copy now — shown once</strong>${lines
    .map((l) => `<div>${l.label}<code>${escapeHtml(l.value)}</code></div>`)
    .join("")}<button type="button" class="btn tiny ghost" id="dismiss-secret">Dismiss</button>`;
  $("#dismiss-secret")?.addEventListener("click", () => {
    el.hidden = true;
    el.innerHTML = "";
  });
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function refreshAll() {
  const [projects, routing, usage, settings, metrics] = await Promise.all([
    api("/v1/admin/projects"),
    api("/v1/admin/routing"),
    api(`/v1/admin/usage?days=${$("#usage-days").value || 14}`),
    api("/v1/admin/settings"),
    api("/v1/admin/metrics"),
  ]);
  state.projects = projects.projects || [];
  state.routing = routing;
  state.usage = usage.usage;
  state.settings = settings.settings;
  state.metrics = metrics.metrics;
  renderOverview();
  renderProjects();
  renderRouting();
  renderUsage();
  renderSettings();
}

function renderOverview() {
  const s = state.settings;
  const m = state.metrics;
  const depth = m?.depth || {};
  const grid = $("#overview-grid");
  const items = [
    {
      label: "Agent",
      value: s?.agent?.connected ? "Online" : "Offline",
      meta: `last ${fmtTime(s?.agent?.lastHeartbeatAt)} · ${s?.agent?.sessionStatus || "n/a"}`,
    },
    {
      label: "Database",
      value: s?.database?.ok ? "OK" : "Down",
      meta: s?.onRailway ? "Railway" : "local",
    },
    {
      label: "Queued",
      value: String(depth.queued ?? 0),
      meta: `leased ${depth.leased ?? 0}`,
    },
    {
      label: "Dead letter",
      value: String(depth.dead ?? 0),
      meta: `sent ${depth.sent ?? 0}`,
    },
    {
      label: "Avg interval",
      value:
        m?.pacing?.avgIntervalMs != null
          ? `${m.pacing.avgIntervalMs} ms`
          : "—",
      meta: `next eligible ${fmtTime(m?.pacing?.nextEligibleAt)}`,
    },
    {
      label: "Projects",
      value: String(state.projects.length),
      meta: `${state.projects.filter((p) => p.status === "active").length} active`,
    },
  ];
  grid.innerHTML = items
    .map(
      (it) => `<article class="stat">
      <p class="label">${escapeHtml(it.label)}</p>
      <p class="value">${escapeHtml(it.value)}</p>
      <p class="meta">${escapeHtml(it.meta)}</p>
    </article>`,
    )
    .join("");
}

function renderProjects() {
  const tbody = $("#projects-table tbody");
  tbody.innerHTML = state.projects
    .map((p) => {
      return `<tr data-id="${escapeHtml(p.id)}">
        <td><code>${escapeHtml(p.id)}</code></td>
        <td>${escapeHtml(p.name)}</td>
        <td><span class="status ${escapeHtml(p.status)}">${escapeHtml(p.status)}</span></td>
        <td><code>${escapeHtml(p.inboundWebhookUrl)}</code></td>
        <td>${p.rateLimitPerMinute ?? "—"}</td>
        <td class="actions">
          <button type="button" class="btn tiny ghost" data-act="edit">Edit</button>
          <button type="button" class="btn tiny ghost" data-act="route">Routing</button>
          <button type="button" class="btn tiny ghost" data-act="rotate-token">Rotate token</button>
          <button type="button" class="btn tiny ghost" data-act="rotate-secret">Rotate webhook</button>
          ${
            p.status !== "paused"
              ? `<button type="button" class="btn tiny ghost" data-act="pause">Pause</button>`
              : `<button type="button" class="btn tiny ghost" data-act="activate">Activate</button>`
          }
          ${
            p.status !== "revoked"
              ? `<button type="button" class="btn tiny danger" data-act="revoke">Revoke</button>`
              : ""
          }
        </td>
      </tr>`;
    })
    .join("");
}

function renderRouting() {
  const root = $("#routing-list");
  const snaps = state.routing?.snapshots || [];
  const merged = state.routing?.merged;
  root.innerHTML =
    snaps
      .map((s) => {
        const phones = (s.routing.allowedPhones || [])
          .map((ph) => `<span class="pill">${escapeHtml(ph)}</span>`)
          .join("");
        const groups = (s.routing.groups || [])
          .map(
            (g) =>
              `<span class="pill">${escapeHtml(g.jid)}${g.label ? " · " + escapeHtml(g.label) : ""}${g.enabled === false ? " (off)" : ""}</span>`,
          )
          .join("");
        return `<article class="route-block">
          <header>
            <h3>${escapeHtml(s.project.name)} <code>${escapeHtml(s.project.id)}</code>
              <span class="status ${escapeHtml(s.project.status)}">${escapeHtml(s.project.status)}</span>
            </h3>
            <button type="button" class="btn tiny ghost" data-route-edit="${escapeHtml(s.project.id)}">Edit</button>
          </header>
          <p class="meta">version ${s.routing.version} · updated ${fmtTime(s.routing.updatedAt)}</p>
          <p><strong>Phones</strong></p>
          <div class="pill-row">${phones || "<span class='pill'>—</span>"}</div>
          <p><strong>Groups</strong></p>
          <div class="pill-row">${groups || "<span class='pill'>—</span>"}</div>
        </article>`;
      })
      .join("") +
    (merged
      ? `<div class="merged-map">
          <h3>Merged active map</h3>
          <p>${Object.keys(merged.phones || {}).length} phones · ${Object.keys(merged.groups || {}).length} groups</p>
          <div class="pill-row">
            ${Object.entries(merged.phones || {})
              .map(
                ([ph, pid]) =>
                  `<span class="pill">${escapeHtml(ph)} → ${escapeHtml(pid)}</span>`,
              )
              .join("")}
            ${Object.entries(merged.groups || {})
              .map(
                ([jid, info]) =>
                  `<span class="pill">${escapeHtml(jid)} → ${escapeHtml(info.projectId)}</span>`,
              )
              .join("")}
          </div>
        </div>`
      : "");
}

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(2)} MB`;
}

function renderUsage() {
  const u = state.usage;
  if (!u) return;
  $("#usage-summary").innerHTML = `
    <div class="stat"><p class="label">Inbound</p><p class="value">${u.totals.inbound}</p><p class="meta">${fmtBytes(u.totals.inboundBytes)} · ${u.from} → ${u.to}</p></div>
    <div class="stat"><p class="label">Outbound</p><p class="value">${u.totals.outbound}</p><p class="meta">${fmtBytes(u.totals.outboundBytes)} · ${u.days} days</p></div>
    ${(u.byProject || [])
      .map(
        (p) =>
          `<div class="stat"><p class="label">${escapeHtml(p.projectId)}</p><p class="value">${p.inbound + p.outbound}</p><p class="meta">in ${p.inbound} (${fmtBytes(p.inboundBytes)}) · out ${p.outbound} (${fmtBytes(p.outboundBytes)})</p></div>`,
      )
      .join("")}`;

  const byDayAgg = new Map();
  for (const row of u.byDay || []) {
    const cur = byDayAgg.get(row.day) || { day: row.day, inbound: 0, outbound: 0 };
    cur.inbound += row.inbound;
    cur.outbound += row.outbound;
    byDayAgg.set(row.day, cur);
  }
  const days = [...byDayAgg.values()];
  const max = Math.max(1, ...days.map((d) => d.inbound + d.outbound));
  $("#usage-chart").innerHTML = days
    .map((d) => {
      const inH = Math.round((d.inbound / max) * 100);
      const outH = Math.round((d.outbound / max) * 100);
      return `<div class="bar-group" title="${d.day}: in ${d.inbound} / out ${d.outbound}">
        <div class="bar in" style="height:${inH}%"></div>
        <div class="bar out" style="height:${outH}%"></div>
      </div>`;
    })
    .join("");

  $("#usage-table tbody").innerHTML = (u.byDay || [])
    .map(
      (r) => `<tr>
      <td>${escapeHtml(r.day)}</td>
      <td><code>${escapeHtml(r.projectId)}</code></td>
      <td>${r.inbound}</td>
      <td>${r.outbound}</td>
      <td>${fmtBytes(r.inboundBytes)}</td>
      <td>${fmtBytes(r.outboundBytes)}</td>
    </tr>`,
    )
    .join("");
}

function renderSettings() {
  const s = state.settings;
  if (!s) return;
  const pc = s.pacingConfig || {};
  const al = s.alerts || {};
  const envRows = Object.entries(s.env || {})
    .map(
      ([k, v]) =>
        `<div>${escapeHtml(k)}</div><div>${escapeHtml(String(v))}</div>`,
    )
    .join("");
  $("#settings-body").innerHTML = `
    <section class="settings-section">
      <h3>Agent / health</h3>
      <div class="env-grid">
        <div>connected</div><div>${s.agent?.connected ? "true" : "false"}</div>
        <div>sessionStatus</div><div>${escapeHtml(s.agent?.sessionStatus || "—")}</div>
        <div>lastHeartbeatAt</div><div>${fmtTime(s.agent?.lastHeartbeatAt)}</div>
        <div>qrNeeded</div><div>${s.agent?.qrNeeded ? "true" : "false"}</div>
        <div>database.ok</div><div>${s.database?.ok ? "true" : "false"}</div>
        <div>service</div><div>${escapeHtml(s.service)} ${escapeHtml(s.version)}</div>
      </div>
    </section>
    <section class="settings-section">
      <h3>Pacing (persisted)</h3>
      <p class="meta">${escapeHtml(s.pacingNote || "")}</p>
      <form id="pacing-form" class="dialog-form" style="padding:0;box-shadow:none;border:0">
        <div class="env-grid">
          <label>jitterMinMs <input name="jitterMinMs" type="number" min="0" value="${pc.jitterMinMs ?? ""}" /></label>
          <label>jitterMaxMs <input name="jitterMaxMs" type="number" min="0" value="${pc.jitterMaxMs ?? ""}" /></label>
          <label>minReplyDelayMs <input name="minReplyDelayMs" type="number" min="0" value="${pc.minReplyDelayMs ?? ""}" /></label>
          <label>projectRatePerMinute <input name="projectRatePerMinute" type="number" min="1" value="${pc.projectRatePerMinute ?? ""}" /></label>
          <label>globalRatePerHour <input name="globalRatePerHour" type="number" min="1" value="${pc.globalRatePerHour ?? ""}" /></label>
          <label>globalRatePerDay <input name="globalRatePerDay" type="number" min="1" value="${pc.globalRatePerDay ?? ""}" /></label>
          <label>maxAttempts <input name="maxAttempts" type="number" min="1" value="${pc.maxAttempts ?? ""}" /></label>
          <label>depthSlowdownEvery <input name="depthSlowdownEvery" type="number" min="1" value="${pc.depthSlowdownEvery ?? ""}" /></label>
          <label>depthSlowdownMs <input name="depthSlowdownMs" type="number" min="0" value="${pc.depthSlowdownMs ?? ""}" /></label>
          <label>depthSlowdownCapMs <input name="depthSlowdownCapMs" type="number" min="0" value="${pc.depthSlowdownCapMs ?? ""}" /></label>
        </div>
        <p class="meta">Live: lastSent ${fmtTime(s.pacing?.lastSentAt)} · next ${fmtTime(s.pacing?.nextEligibleAt)} · avg ${s.pacing?.avgIntervalMs ?? "—"} ms · depth ${escapeHtml(JSON.stringify(s.queueDepth || {}))}</p>
        <div class="dialog-actions" style="justify-content:flex-start">
          <button type="submit" class="btn primary">Save pacing</button>
        </div>
        <p id="pacing-msg" class="form-error" hidden></p>
      </form>
    </section>
    <section class="settings-section">
      <h3>Alerts (Resend)</h3>
      <form id="alerts-form" class="dialog-form" style="padding:0;box-shadow:none;border:0">
        <label class="inline-field"><input name="enabled" type="checkbox" ${al.enabled ? "checked" : ""} /> Enable email alerts</label>
        <label>From email <input name="fromEmail" type="email" value="${escapeHtml(al.fromEmail || "")}" placeholder="alerts@yourdomain.com" /></label>
        <label>To emails (comma-separated) <input name="toEmails" value="${escapeHtml((al.toEmails || []).join(", "))}" placeholder="ops@example.com" /></label>
        <label>Resend API key ${al.resendApiKeySet ? "(set — leave blank to keep)" : "(not set)"}
          <input name="resendApiKey" type="password" autocomplete="off" placeholder="${al.resendApiKeySet ? "••••••••" : "re_..."}" />
        </label>
        <label class="inline-field"><input name="clearKey" type="checkbox" /> Clear stored API key</label>
        <label class="inline-field"><input name="notifyAgentOffline" type="checkbox" ${al.notifyAgentOffline !== false ? "checked" : ""} /> Agent offline / stale heartbeat</label>
        <label class="inline-field"><input name="notifyQrNeeded" type="checkbox" ${al.notifyQrNeeded !== false ? "checked" : ""} /> QR / re-pair needed</label>
        <label class="inline-field"><input name="notifyDeadLetter" type="checkbox" ${al.notifyDeadLetter !== false ? "checked" : ""} /> Dead-letter jobs</label>
        <label>Cooldown minutes <input name="cooldownMinutes" type="number" min="1" value="${al.cooldownMinutes ?? 15}" /></label>
        <div class="dialog-actions" style="justify-content:flex-start;gap:0.5rem">
          <button type="submit" class="btn primary">Save alerts</button>
          <button type="button" class="btn ghost" id="alerts-test-btn">Run evaluator once</button>
        </div>
        <p id="alerts-msg" class="form-error" hidden></p>
      </form>
    </section>
    <section class="settings-section">
      <h3>Env-safe config</h3>
      <div class="env-grid">${envRows}</div>
    </section>`;

  $("#pacing-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const payload = {};
    for (const name of [
      "jitterMinMs",
      "jitterMaxMs",
      "minReplyDelayMs",
      "projectRatePerMinute",
      "globalRatePerHour",
      "globalRatePerDay",
      "maxAttempts",
      "depthSlowdownEvery",
      "depthSlowdownMs",
      "depthSlowdownCapMs",
    ]) {
      const raw = form[name].value;
      if (raw !== "") payload[name] = Number(raw);
    }
    const msg = $("#pacing-msg");
    try {
      await api("/v1/admin/pacing", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      msg.hidden = false;
      msg.style.color = "var(--ok)";
      msg.textContent = "Pacing saved and applied.";
      await refreshAll();
    } catch (err) {
      msg.hidden = false;
      msg.style.color = "var(--bad)";
      msg.textContent = err.body?.message || err.message;
    }
  });

  $("#alerts-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const payload = {
      enabled: form.enabled.checked,
      fromEmail: form.fromEmail.value.trim(),
      toEmails: form.toEmails.value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      notifyAgentOffline: form.notifyAgentOffline.checked,
      notifyQrNeeded: form.notifyQrNeeded.checked,
      notifyDeadLetter: form.notifyDeadLetter.checked,
      cooldownMinutes: Number(form.cooldownMinutes.value) || 15,
    };
    if (form.clearKey.checked) payload.resendApiKey = null;
    else if (form.resendApiKey.value.trim()) {
      payload.resendApiKey = form.resendApiKey.value.trim();
    }
    const msg = $("#alerts-msg");
    try {
      await api("/v1/admin/alerts", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      msg.hidden = false;
      msg.style.color = "var(--ok)";
      msg.textContent = "Alert settings saved.";
      await refreshAll();
    } catch (err) {
      msg.hidden = false;
      msg.style.color = "var(--bad)";
      msg.textContent = err.body?.message || err.message;
    }
  });

  $("#alerts-test-btn")?.addEventListener("click", async () => {
    const msg = $("#alerts-msg");
    try {
      const out = await api("/v1/admin/alerts/test", {
        method: "POST",
        body: "{}",
      });
      msg.hidden = false;
      msg.style.color = "var(--ok)";
      msg.textContent = out.message || "Evaluator ran.";
    } catch (err) {
      msg.hidden = false;
      msg.style.color = "var(--bad)";
      msg.textContent = err.body?.message || err.message;
    }
  });
}

function openProjectDialog(project = null) {
  const dialog = $("#project-dialog");
  const form = $("#project-form");
  state.editingProjectId = project?.id || null;
  $("#project-dialog-title").textContent = project ? `Edit ${project.id}` : "New project";
  form.id.value = project?.id || "";
  form.id.disabled = Boolean(project);
  form.name.value = project?.name || "";
  form.inboundWebhookUrl.value = project?.inboundWebhookUrl || "";
  form.rateLimitPerMinute.value = project?.rateLimitPerMinute ?? "";
  dialog.showModal();
}

function openRoutingDialog(projectId) {
  const snap = (state.routing?.snapshots || []).find(
    (s) => s.project.id === projectId,
  );
  const form = $("#routing-form");
  $("#routing-project-id").textContent = projectId;
  form.dataset.projectId = projectId;
  form.phones.value = (snap?.routing?.allowedPhones || []).join("\n");
  form.groups.value = (snap?.routing?.groups || [])
    .map((g) => `${g.jid}${g.label ? `|${g.label}` : ""}`)
    .join("\n");
  $("#routing-error").hidden = true;
  $("#routing-dialog").showModal();
}

async function enterConsole() {
  state.authenticated = true;
  showApp();
  try {
    await refreshAll();
  } catch (err) {
    // Auth already succeeded — keep the console visible and surface load errors.
    console.error("[admin] refresh failed", err);
    const grid = $("#overview-grid");
    if (grid && !grid.dataset.loadError) {
      grid.dataset.loadError = "1";
      grid.insertAdjacentHTML(
        "afterbegin",
        `<article class="stat"><p class="label">Load error</p><p class="value">!</p><p class="meta">${escapeHtml(err.message || "refresh failed")}</p></article>`,
      );
    }
  }
}

async function boot() {
  try {
    const session = await api("/v1/admin/session");
    if (!session.authenticated) {
      showLogin();
      return;
    }
    await enterConsole();
  } catch (err) {
    showLogin(err.message || "Unable to check session");
  }
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const apiKey = $("#api-key").value.trim();
  const submitBtn = e.submitter || $("#login-form button[type='submit']");
  if (submitBtn) submitBtn.disabled = true;
  try {
    const session = await api("/v1/admin/session", {
      method: "POST",
      body: JSON.stringify({ apiKey }),
    });
    if (!session.authenticated) {
      showLogin("Login failed");
      return;
    }
    await enterConsole();
  } catch (err) {
    // Only revert to the login card when the session POST itself failed.
    if (!state.authenticated) {
      showLogin(err.message || "Login failed");
    }
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

$("#logout-btn").addEventListener("click", async () => {
  await api("/v1/admin/session", { method: "DELETE" });
  state.authenticated = false;
  showLogin();
});

$$(".tab").forEach((tab) => {
  tab.addEventListener("click", () => setTab(tab.dataset.tab));
});

$("#new-project-btn").addEventListener("click", () => openProjectDialog());

$("#project-form").addEventListener("submit", async (e) => {
  const submitter = e.submitter;
  if (submitter?.value === "cancel") return;
  e.preventDefault();
  const form = e.currentTarget;
  const payload = {
    id: form.id.value.trim(),
    name: form.name.value.trim(),
    inboundWebhookUrl: form.inboundWebhookUrl.value.trim(),
  };
  const rate = form.rateLimitPerMinute.value;
  if (rate) payload.rateLimitPerMinute = Number(rate);

  try {
    if (state.editingProjectId) {
      const patch = {
        name: payload.name,
        inboundWebhookUrl: payload.inboundWebhookUrl,
        rateLimitPerMinute: rate ? Number(rate) : null,
      };
      await api(`/v1/admin/projects/${encodeURIComponent(state.editingProjectId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    } else {
      const created = await api("/v1/admin/projects", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showSecret([
        { label: "Project token", value: created.token },
        { label: "Webhook secret", value: created.inboundWebhookSecret },
      ]);
      setTab("projects");
    }
    $("#project-dialog").close();
    await refreshAll();
  } catch (err) {
    alert(err.body?.message || err.message);
  }
});

$("#routing-form").addEventListener("submit", async (e) => {
  const submitter = e.submitter;
  if (submitter?.value === "cancel") return;
  e.preventDefault();
  const form = e.currentTarget;
  const projectId = form.dataset.projectId;
  const phones = form.phones.value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const groups = form.groups.value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line) => {
      const [jid, label] = line.split("|");
      return { jid: jid.trim(), label: label?.trim() || undefined, enabled: true };
    });
  try {
    await api(`/v1/admin/routing/${encodeURIComponent(projectId)}`, {
      method: "PUT",
      body: JSON.stringify({ allowedPhones: phones, groups }),
    });
    $("#routing-dialog").close();
    await refreshAll();
  } catch (err) {
    const box = $("#routing-error");
    box.hidden = false;
    const conflicts = err.body?.details?.conflicts;
    box.textContent = conflicts
      ? `Conflict: ${conflicts.map((c) => `${c.kind} ${c.value} → ${c.existingProjectId}`).join("; ")}`
      : err.body?.message || err.message;
  }
});

$("#projects-table").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const tr = btn.closest("tr");
  const id = tr?.dataset.id;
  if (!id) return;
  const project = state.projects.find((p) => p.id === id);
  const act = btn.dataset.act;
  try {
    if (act === "edit") {
      openProjectDialog(project);
      return;
    }
    if (act === "route") {
      openRoutingDialog(id);
      setTab("routing");
      return;
    }
    if (act === "rotate-token") {
      if (!confirm(`Rotate project token for ${id}?`)) return;
      const out = await api(`/v1/admin/projects/${encodeURIComponent(id)}/rotate-token`, {
        method: "POST",
        body: "{}",
      });
      showSecret([{ label: "New project token", value: out.token }]);
      return;
    }
    if (act === "rotate-secret") {
      if (!confirm(`Rotate webhook secret for ${id}?`)) return;
      const out = await api(
        `/v1/admin/projects/${encodeURIComponent(id)}/rotate-webhook-secret`,
        { method: "POST", body: "{}" },
      );
      showSecret([{ label: "New webhook secret", value: out.inboundWebhookSecret }]);
      return;
    }
    if (act === "pause") {
      await api(`/v1/admin/projects/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "paused" }),
      });
    }
    if (act === "activate") {
      await api(`/v1/admin/projects/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "active" }),
      });
    }
    if (act === "revoke") {
      if (!confirm(`Revoke project ${id}? This cannot be undone from the UI.`)) return;
      await api(`/v1/admin/projects/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "revoked" }),
      });
    }
    await refreshAll();
  } catch (err) {
    alert(err.body?.message || err.message);
  }
});

$("#routing-list").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-route-edit]");
  if (!btn) return;
  openRoutingDialog(btn.dataset.routeEdit);
});

$("#usage-days").addEventListener("change", async () => {
  try {
    const usage = await api(`/v1/admin/usage?days=${$("#usage-days").value}`);
    state.usage = usage.usage;
    renderUsage();
  } catch (err) {
    alert(err.message);
  }
});

boot();
