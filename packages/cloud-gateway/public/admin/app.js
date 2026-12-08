import {
  applyStaticI18n,
  getLocale,
  loadStoredLocale,
  setLocale,
  t,
} from "./i18n.js";

const state = {
  authenticated: false,
  projects: [],
  routing: null,
  usage: null,
  billing: null,
  settings: null,
  metrics: null,
  /** Latest GET /v1/admin/agent/groups payload (Routing contrast table). */
  agentGroups: null,
  editingProjectId: null,
  editingBillingProjectId: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function statusLabel(status) {
  const key = `status.${status}`;
  const translated = t(key);
  return translated === key ? status || "—" : translated;
}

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
    const err = new Error(
      t("err.emptyResponse", { path, status: res.status }),
    );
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
  $$(".tab").forEach((tEl) =>
    tEl.classList.toggle("active", tEl.dataset.tab === name),
  );
  $$(".panel").forEach((p) =>
    p.classList.toggle("active", p.id === `panel-${name}`),
  );
}

function fmtTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(getLocale(), { hour12: false });
  } catch {
    return iso;
  }
}

function showSecret(lines) {
  const el = $("#secret-banner");
  el.hidden = false;
  el.innerHTML = `<strong>${escapeHtml(t("secret.copy"))}</strong>${lines
    .map((l) => `<div>${escapeHtml(l.label)}<code>${escapeHtml(l.value)}</code></div>`)
    .join("")}<button type="button" class="btn tiny ghost" id="dismiss-secret">${escapeHtml(t("secret.dismiss"))}</button>`;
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

function emptyRow(colspan, message) {
  return `<tr><td colspan="${colspan}" class="meta">${escapeHtml(message)}</td></tr>`;
}

function currentBillingMonthValue() {
  const input = $("#billing-month");
  if (input?.value) return input.value;
  // Approximate Asia/Hong_Kong YYYY-MM for the month picker default.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return `${y}-${m}`;
}

function ensureBillingMonthDefault() {
  const input = $("#billing-month");
  if (input && !input.value) {
    input.value = currentBillingMonthValue();
  }
}

function money(amount, currency = "HKD") {
  const n = Number(amount) || 0;
  return `${currency} ${n.toFixed(2)}`;
}

async function downloadPdf(path, fallbackName) {
  const res = await fetch(path, {
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      message = body?.message || body?.error || message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const cd = res.headers.get("content-disposition") || "";
  const match = /filename="([^"]+)"/i.exec(cd);
  const name = match?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function rerenderDynamic() {
  if (!state.authenticated) return;
  if (state.settings || state.metrics) renderOverview();
  renderProjects();
  renderRouting();
  renderUsage();
  renderBilling();
  renderSettings();
}

function switchLocale(next) {
  if (next === getLocale()) return;
  setLocale(next);
  applyStaticI18n();
  const projectDialog = $("#project-dialog");
  if (projectDialog?.open) {
    $("#project-dialog-title").textContent = state.editingProjectId
      ? t("dialog.editProject", { id: state.editingProjectId })
      : t("dialog.newProject");
  }
  rerenderDynamic();
}

async function refreshBilling() {
  ensureBillingMonthDefault();
  const ym = currentBillingMonthValue();
  const billing = await api(
    `/v1/admin/billing?yearMonth=${encodeURIComponent(ym)}`,
  );
  state.billing = billing;
  renderBilling();
}

async function refreshAll() {
  ensureBillingMonthDefault();
  const ym = currentBillingMonthValue();
  const [projects, routing, usage, billing, settings, metrics, agentGroups] =
    await Promise.all([
      api("/v1/admin/projects"),
      api("/v1/admin/routing"),
      api(`/v1/admin/usage?days=${$("#usage-days").value || 14}`),
      api(`/v1/admin/billing?yearMonth=${encodeURIComponent(ym)}`),
      api("/v1/admin/settings"),
      api("/v1/admin/metrics"),
      api("/v1/admin/agent/groups"),
    ]);
  state.projects = projects.projects || [];
  state.routing = routing;
  state.usage = usage.usage;
  state.billing = billing;
  state.settings = settings.settings;
  state.metrics = metrics.metrics;
  state.agentGroups = agentGroups;
  syncAgentGroupsIntoSettings(agentGroups);
  renderOverview();
  renderProjects();
  renderRouting();
  renderUsage();
  renderBilling();
  renderSettings();
}

function syncAgentGroupsIntoSettings(agentGroups) {
  if (!agentGroups || !state.settings?.agent) return;
  state.settings.agent.connected = agentGroups.connected;
  state.settings.agent.lastHeartbeatAt =
    agentGroups.lastHeartbeatAt ?? state.settings.agent.lastHeartbeatAt;
  state.settings.agent.sessionStatus =
    agentGroups.sessionStatus ?? state.settings.agent.sessionStatus;
  state.settings.agent.knownGroups = Array.isArray(agentGroups.groups)
    ? agentGroups.groups
    : [];
  state.settings.agent.groupsUpdatedAt = agentGroups.groupsUpdatedAt;
}

async function refreshDetectedGroupsOnly() {
  const [agentGroups, routing] = await Promise.all([
    api("/v1/admin/agent/groups"),
    api("/v1/admin/routing"),
  ]);
  state.agentGroups = agentGroups;
  state.routing = routing;
  syncAgentGroupsIntoSettings(agentGroups);
  renderDetectedGroups();
}

/** Map group JID → { projectId, projectName, label?, enabled } from routing snapshots. */
function buildGroupBindingIndex() {
  const byJid = new Map();
  const snaps = state.routing?.snapshots || [];
  for (const s of snaps) {
    const projectId = s.project?.id;
    const projectName = s.project?.name || projectId || "—";
    for (const g of s.routing?.groups || []) {
      if (!g?.jid) continue;
      const prev = byJid.get(g.jid);
      // Prefer an enabled binding when duplicates somehow exist.
      if (prev && prev.enabled && g.enabled === false) continue;
      byJid.set(g.jid, {
        projectId,
        projectName,
        label: g.label,
        enabled: g.enabled !== false,
      });
    }
  }
  return byJid;
}

function routableProjects() {
  return (state.projects || []).filter(
    (p) => p.status === "active" || p.status === "paused",
  );
}

function renderOverview() {
  const s = state.settings;
  const m = state.metrics;
  const depth = m?.depth || {};
  const grid = $("#overview-grid");
  const items = [
    {
      label: t("overview.agent"),
      value: s?.agent?.connected ? t("overview.online") : t("overview.offline"),
      meta: t("overview.agentMeta", {
        time: fmtTime(s?.agent?.lastHeartbeatAt),
        session: s?.agent?.sessionStatus || t("overview.na"),
      }),
    },
    {
      label: t("overview.database"),
      value: s?.database?.ok ? t("overview.dbOk") : t("overview.dbDown"),
      meta: s?.onRailway ? "Railway" : t("overview.local"),
    },
    {
      label: t("overview.queued"),
      value: String(depth.queued ?? 0),
      meta: t("overview.leased", { n: depth.leased ?? 0 }),
    },
    {
      label: t("overview.dead"),
      value: String(depth.dead ?? 0),
      meta: t("overview.sent", { n: depth.sent ?? 0 }),
    },
    {
      label: t("overview.avg"),
      value:
        m?.pacing?.avgIntervalMs != null
          ? `${m.pacing.avgIntervalMs} ms`
          : "—",
      meta: t("overview.nextEligible", {
        time: fmtTime(m?.pacing?.nextEligibleAt),
      }),
    },
    {
      label: t("overview.projects"),
      value: String(state.projects.length),
      meta: t("overview.activeCount", {
        n: state.projects.filter((p) => p.status === "active").length,
      }),
    },
  ];
  const loadError = grid.dataset.loadError;
  grid.innerHTML = items
    .map(
      (it) => `<article class="stat">
      <p class="label">${escapeHtml(it.label)}</p>
      <p class="value">${escapeHtml(it.value)}</p>
      <p class="meta">${escapeHtml(it.meta)}</p>
    </article>`,
    )
    .join("");
  if (loadError) {
    grid.dataset.loadError = loadError;
  }
}

function renderProjects() {
  const tbody = $("#projects-table tbody");
  if (!state.projects.length) {
    tbody.innerHTML = emptyRow(6, t("projects.empty"));
    return;
  }
  tbody.innerHTML = state.projects
    .map((p) => {
      return `<tr data-id="${escapeHtml(p.id)}">
        <td><code>${escapeHtml(p.id)}</code></td>
        <td>${escapeHtml(p.name)}</td>
        <td><span class="status ${escapeHtml(p.status)}">${escapeHtml(statusLabel(p.status))}</span></td>
        <td><code>${escapeHtml(p.inboundWebhookUrl)}</code></td>
        <td>${p.rateLimitPerMinute ?? "—"}</td>
        <td class="actions">
          <button type="button" class="btn tiny ghost" data-act="edit">${escapeHtml(t("act.edit"))}</button>
          <button type="button" class="btn tiny ghost" data-act="billing">${escapeHtml(t("act.billing"))}</button>
          <button type="button" class="btn tiny ghost" data-act="route">${escapeHtml(t("act.route"))}</button>
          <button type="button" class="btn tiny ghost" data-act="rotate-token">${escapeHtml(t("act.rotateToken"))}</button>
          <button type="button" class="btn tiny ghost" data-act="rotate-secret">${escapeHtml(t("act.rotateSecret"))}</button>
          ${
            p.status !== "paused"
              ? `<button type="button" class="btn tiny ghost" data-act="pause">${escapeHtml(t("act.pause"))}</button>`
              : `<button type="button" class="btn tiny ghost" data-act="activate">${escapeHtml(t("act.activate"))}</button>`
          }
          ${
            p.status !== "revoked"
              ? `<button type="button" class="btn tiny danger" data-act="revoke">${escapeHtml(t("act.revoke"))}</button>`
              : `<button type="button" class="btn tiny danger" data-act="delete">${escapeHtml(t("act.delete"))}</button>`
          }
        </td>
      </tr>`;
    })
    .join("");
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function renderDetectedGroups() {
  const root = $("#detected-groups");
  if (!root) return;
  const payload = state.agentGroups;
  const agent = state.settings?.agent || {};
  const connected =
    typeof payload?.connected === "boolean"
      ? payload.connected
      : Boolean(agent.connected);
  const groups = Array.isArray(payload?.groups)
    ? payload.groups
    : Array.isArray(agent.knownGroups)
      ? agent.knownGroups
      : [];
  const groupsUpdatedAt =
    payload?.groupsUpdatedAt ?? agent.groupsUpdatedAt ?? null;
  const bindings = buildGroupBindingIndex();
  const projects = routableProjects();

  const rows = groups
    .map((g) => {
      const bind = bindings.get(g.jid) || null;
      return {
        jid: g.jid,
        name: g.name || "",
        bound: Boolean(bind),
        projectId: bind?.projectId || null,
        projectName: bind?.projectName || null,
        enabled: bind?.enabled !== false,
      };
    })
    .sort((a, b) => {
      if (a.bound !== b.bound) return a.bound ? 1 : -1;
      const an = (a.name || a.jid).localeCompare(b.name || b.jid, "zh-HK");
      return an;
    });

  const unboundCount = rows.filter((r) => !r.bound).length;
  const offlineNote = connected
    ? ""
    : `<p class="meta warn-text">${escapeHtml(t("routing.detectedOffline"))}</p>`;

  const projectOptions = projects
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(p.id)})</option>`,
    )
    .join("");

  const body = rows.length
    ? `<p class="meta">${escapeHtml(
        t("routing.detectedMeta", {
          count: rows.length,
          unbound: unboundCount,
          updated: fmtTime(groupsUpdatedAt),
        }),
      )}</p>
      <div class="table-wrap detected-groups-table-wrap">
        <table class="detected-groups-table">
          <thead>
            <tr>
              <th>${escapeHtml(t("routing.th.name"))}</th>
              <th>${escapeHtml(t("routing.th.jid"))}</th>
              <th>${escapeHtml(t("routing.th.bound"))}</th>
              <th>${escapeHtml(t("routing.th.actions"))}</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((r) => {
                const boundCell = r.bound
                  ? `<span class="bound-pill">${escapeHtml(r.projectName || r.projectId)}${
                      r.enabled
                        ? ""
                        : escapeHtml(t("routing.off"))
                    }</span>`
                  : `<span class="unbound-pill">${escapeHtml(t("routing.unbound"))}</span>`;
                const addControl = r.bound
                  ? ""
                  : projects.length
                    ? `<select class="add-to-project" aria-label="${escapeHtml(t("routing.addToProject"))}" data-add-jid="${escapeHtml(r.jid)}" data-add-name="${escapeHtml(r.name || "")}">
                         <option value="">${escapeHtml(t("routing.addToProject"))}</option>
                         ${projectOptions}
                       </select>`
                    : `<span class="meta">${escapeHtml(t("routing.noProjects"))}</span>`;
                return `<tr class="${r.bound ? "is-bound" : "is-unbound"}">
                  <td><strong>${escapeHtml(r.name || t("overview.na"))}</strong></td>
                  <td><code class="detected-jid">${escapeHtml(r.jid)}</code></td>
                  <td>${boundCell}</td>
                  <td class="detected-actions">
                    <button type="button" class="btn tiny ghost" data-copy-jid="${escapeHtml(r.jid)}">${escapeHtml(t("routing.copyJid"))}</button>
                    ${addControl}
                  </td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>`
    : `<p class="meta">${escapeHtml(t("routing.detectedEmpty"))}</p>`;

  root.innerHTML = `<article class="detected-groups-card">
    <header class="detected-groups-head">
      <h3>${escapeHtml(t("routing.detectedTitle"))}</h3>
      <button type="button" class="btn tiny ghost" id="refresh-detected-groups" data-i18n-skip>
        ${escapeHtml(t("routing.refreshGroups"))}
      </button>
    </header>
    <p class="meta">${escapeHtml(t("routing.detectedLede"))}</p>
    ${offlineNote}
    ${body}
  </article>`;
}

function renderRouting() {
  renderDetectedGroups();
  const root = $("#routing-list");
  const snaps = state.routing?.snapshots || [];
  const merged = state.routing?.merged;
  const sticky = state.routing?.stickyBindings || [];
  const eligibility = merged?.phoneEligibility || {};
  if (!snaps.length) {
    root.innerHTML = `<p class="meta">${escapeHtml(t("routing.empty"))}</p>`;
    return;
  }
  root.innerHTML =
    snaps
      .map((s) => {
        const phones = (s.routing.allowedPhones || [])
          .map((ph) => {
            const multi =
              Array.isArray(eligibility[ph]) && eligibility[ph].length > 1;
            return `<span class="pill">${escapeHtml(ph)}${
              multi ? ` · ${escapeHtml(t("routing.multi"))}` : ""
            }</span>`;
          })
          .join("");
        const groups = (s.routing.groups || [])
          .map(
            (g) =>
              `<span class="pill">${escapeHtml(g.jid)}${g.label ? " · " + escapeHtml(g.label) : ""}${g.enabled === false ? escapeHtml(t("routing.off")) : ""}</span>`,
          )
          .join("");
        return `<article class="route-block">
          <header>
            <h3>${escapeHtml(s.project.name)} <code>${escapeHtml(s.project.id)}</code>
              <span class="status ${escapeHtml(s.project.status)}">${escapeHtml(statusLabel(s.project.status))}</span>
            </h3>
            <button type="button" class="btn tiny ghost" data-route-edit="${escapeHtml(s.project.id)}">${escapeHtml(t("act.edit"))}</button>
          </header>
          <p class="meta">${escapeHtml(
            t("routing.version", {
              version: s.routing.version,
              updated: fmtTime(s.routing.updatedAt),
            }),
          )}</p>
          <p><strong>${escapeHtml(t("routing.phones"))}</strong></p>
          <div class="pill-row">${phones || "<span class='pill'>—</span>"}</div>
          <p><strong>${escapeHtml(t("routing.groups"))}</strong></p>
          <div class="pill-row">${groups || "<span class='pill'>—</span>"}</div>
        </article>`;
      })
      .join("") +
    `<div class="merged-map">
      <h3>${escapeHtml(t("routing.sticky"))}</h3>
      <p>${escapeHtml(
        sticky.length
          ? t("routing.stickyMeta", { count: sticky.length })
          : t("routing.stickyEmpty"),
      )}</p>
      <div class="pill-row">
        ${
          sticky.length
            ? sticky
                .map(
                  (b) =>
                    `<span class="pill">${escapeHtml(b.phone)} → ${escapeHtml(b.projectId)}</span>`,
                )
                .join("")
            : "<span class='pill'>—</span>"
        }
      </div>
    </div>` +
    (merged
      ? `<div class="merged-map">
          <h3>${escapeHtml(t("routing.merged"))}</h3>
          <p>${escapeHtml(
            t("routing.mergedMeta", {
              phones: Object.keys(merged.phones || {}).length,
              groups: Object.keys(merged.groups || {}).length,
            }),
          )}</p>
          <div class="pill-row">
            ${Object.entries(merged.phones || {})
              .map(([ph, pid]) => {
                const all = eligibility[ph] || [pid];
                const multi = all.length > 1;
                return `<span class="pill">${escapeHtml(ph)} → ${escapeHtml(pid)}${
                  multi ? ` [${escapeHtml(all.join(", "))}]` : ""
                }</span>`;
              })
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
  if (!u) {
    $("#usage-summary").innerHTML = `<p class="meta">${escapeHtml(t("usage.empty"))}</p>`;
    $("#usage-chart").innerHTML = "";
    $("#usage-table tbody").innerHTML = emptyRow(6, t("usage.empty"));
    return;
  }
  $("#usage-summary").innerHTML = `
    <div class="stat"><p class="label">${escapeHtml(t("usage.inbound"))}</p><p class="value">${u.totals.inbound}</p><p class="meta">${escapeHtml(fmtBytes(u.totals.inboundBytes))} · ${escapeHtml(u.from)} → ${escapeHtml(u.to)}</p></div>
    <div class="stat"><p class="label">${escapeHtml(t("usage.outbound"))}</p><p class="value">${u.totals.outbound}</p><p class="meta">${escapeHtml(
      t("usage.daysMeta", {
        bytes: fmtBytes(u.totals.outboundBytes),
        days: u.days,
      }),
    )}</p></div>
    ${(u.byProject || [])
      .map(
        (p) =>
          `<div class="stat"><p class="label">${escapeHtml(p.projectId)}</p><p class="value">${p.inbound + p.outbound}</p><p class="meta">${escapeHtml(
            t("usage.projectMeta", {
              inbound: p.inbound,
              inBytes: fmtBytes(p.inboundBytes),
              outbound: p.outbound,
              outBytes: fmtBytes(p.outboundBytes),
            }),
          )}</p></div>`,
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
  $("#usage-chart").innerHTML = days.length
    ? days
        .map((d) => {
          const inH = Math.round((d.inbound / max) * 100);
          const outH = Math.round((d.outbound / max) * 100);
          return `<div class="bar-group" title="${escapeHtml(
            t("usage.barTitle", {
              day: d.day,
              inbound: d.inbound,
              outbound: d.outbound,
            }),
          )}">
        <div class="bar in" style="height:${inH}%"></div>
        <div class="bar out" style="height:${outH}%"></div>
      </div>`;
        })
        .join("")
    : `<p class="meta">${escapeHtml(t("usage.emptyDays"))}</p>`;

  const rows = u.byDay || [];
  $("#usage-table tbody").innerHTML = rows.length
    ? rows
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
        .join("")
    : emptyRow(6, t("usage.emptyDays"));
}

function renderBilling() {
  const root = $("#billing-summary");
  if (!root) return;
  const statements = state.billing?.statements || [];
  const period = state.billing?.period;
  if (!statements.length) {
    root.innerHTML = `<p class="meta">${escapeHtml(t("billing.empty"))}</p>`;
    return;
  }
  const periodLine = period
    ? `<p class="meta">${escapeHtml(
        t("billing.period", {
          from: period.from,
          to: period.to,
          tz: period.timezone,
        }),
      )}</p>`
    : "";
  root.innerHTML =
    periodLine +
    statements
      .map((s) => {
        const cfg = s.config || {};
        const usage = s.usage || {};
        const cost = s.cost || {};
        const status = cost.billed
          ? t("billing.statusOn")
          : t("billing.statusOff");
        return `<article class="billing-card" data-project-id="${escapeHtml(s.projectId)}">
          <header>
            <h4>${escapeHtml(s.projectName)} <code>${escapeHtml(s.projectId)}</code>
              <span class="status ${cost.billed ? "active" : "paused"}">${escapeHtml(status)}</span>
            </h4>
            <div class="actions">
              <button type="button" class="btn tiny ghost" data-billing-act="edit">${escapeHtml(t("billing.edit"))}</button>
              <button type="button" class="btn tiny ghost" data-billing-act="pdf">${escapeHtml(t("billing.pdf"))}</button>
            </div>
          </header>
          <div class="billing-meta">
            <div><strong>${escapeHtml(t("billing.monthlyFee"))}</strong> ${escapeHtml(money(cfg.monthlyFee, cfg.currency))}</div>
            <div>${escapeHtml(t("billing.usageMsgs", { n: usage.messages ?? 0 }))}</div>
            <div>${escapeHtml(t("billing.usageBytes", { bytes: fmtBytes(usage.bytes ?? 0) }))}</div>
            <div>${escapeHtml(
              t("billing.overage", {
                msgs: cost.messageOverageUnits ?? 0,
                mb: Number(cost.byteOverageMb || 0).toFixed(3),
              }),
            )}</div>
            <div><strong>${escapeHtml(
              t("billing.due", {
                amount: money(cost.estimatedTotal, cost.currency || cfg.currency),
              }),
            )}</strong></div>
          </div>
        </article>`;
      })
      .join("");
}

function openBillingDialog(projectId) {
  const statement = (state.billing?.statements || []).find(
    (s) => s.projectId === projectId,
  );
  const cfg = statement?.config || {
    enabled: false,
    currency: "HKD",
    monthlyFee: 0,
    includedMessages: 0,
    includedBytes: 0,
    overagePerMessage: 0,
    overagePerMb: 0,
    meterMessages: false,
    meterBytes: false,
  };
  state.editingBillingProjectId = projectId;
  const form = $("#billing-form");
  $("#billing-project-id").textContent = projectId;
  form.enabled.checked = Boolean(cfg.enabled);
  form.currency.value = cfg.currency || "HKD";
  form.monthlyFee.value = cfg.monthlyFee ?? 0;
  form.meterMessages.checked = Boolean(cfg.meterMessages);
  form.includedMessages.value = cfg.includedMessages ?? 0;
  form.overagePerMessage.value = cfg.overagePerMessage ?? 0;
  form.meterBytes.checked = Boolean(cfg.meterBytes);
  form.includedBytes.value = cfg.includedBytes ?? 0;
  form.overagePerMb.value = cfg.overagePerMb ?? 0;
  const err = $("#billing-error");
  err.hidden = true;
  err.textContent = "";
  applyStaticI18n($("#billing-dialog"));
  $("#billing-dialog").showModal();
}

function renderSettings() {
  const s = state.settings;
  if (!s) {
    $("#settings-body").innerHTML = `<p class="meta">${escapeHtml(t("settings.empty"))}</p>`;
    return;
  }
  const pc = s.pacingConfig || {};
  const al = s.alerts || {};
  const envRows = Object.entries(s.env || {})
    .map(
      ([k, v]) =>
        `<div>${escapeHtml(k)}</div><div>${escapeHtml(String(v))}</div>`,
    )
    .join("");
  const yes = t("settings.yes");
  const no = t("settings.no");
  $("#settings-body").innerHTML = `
    <section class="settings-section">
      <h3>${escapeHtml(t("settings.agent"))}</h3>
      <div class="env-grid">
        <div>${escapeHtml(t("settings.connected"))}</div><div>${s.agent?.connected ? yes : no}</div>
        <div>${escapeHtml(t("settings.sessionStatus"))}</div><div>${escapeHtml(s.agent?.sessionStatus || "—")}</div>
        <div>${escapeHtml(t("settings.lastHeartbeat"))}</div><div>${fmtTime(s.agent?.lastHeartbeatAt)}</div>
        <div>${escapeHtml(t("settings.qrNeeded"))}</div><div>${s.agent?.qrNeeded ? yes : no}</div>
        <div>${escapeHtml(t("settings.dbOk"))}</div><div>${s.database?.ok ? yes : no}</div>
        <div>${escapeHtml(t("settings.service"))}</div><div>${escapeHtml(s.service)} ${escapeHtml(s.version)}</div>
      </div>
    </section>
    <section class="settings-section">
      <h3>${escapeHtml(t("settings.pacing"))}</h3>
      <p class="meta">${escapeHtml(s.pacingNote || "")}</p>
      <form id="pacing-form" class="dialog-form" style="padding:0;box-shadow:none;border:0">
        <div class="env-grid">
          <label>${escapeHtml(t("settings.jitterMin"))} <input name="jitterMinMs" type="number" min="0" value="${pc.jitterMinMs ?? ""}" /></label>
          <label>${escapeHtml(t("settings.jitterMax"))} <input name="jitterMaxMs" type="number" min="0" value="${pc.jitterMaxMs ?? ""}" /></label>
          <label>${escapeHtml(t("settings.minReply"))} <input name="minReplyDelayMs" type="number" min="0" value="${pc.minReplyDelayMs ?? ""}" /></label>
          <label>${escapeHtml(t("settings.projectRate"))} <input name="projectRatePerMinute" type="number" min="1" value="${pc.projectRatePerMinute ?? ""}" /></label>
          <label>${escapeHtml(t("settings.globalHour"))} <input name="globalRatePerHour" type="number" min="1" value="${pc.globalRatePerHour ?? ""}" /></label>
          <label>${escapeHtml(t("settings.globalDay"))} <input name="globalRatePerDay" type="number" min="1" value="${pc.globalRatePerDay ?? ""}" /></label>
          <label>${escapeHtml(t("settings.maxAttempts"))} <input name="maxAttempts" type="number" min="1" value="${pc.maxAttempts ?? ""}" /></label>
          <label>${escapeHtml(t("settings.depthEvery"))} <input name="depthSlowdownEvery" type="number" min="1" value="${pc.depthSlowdownEvery ?? ""}" /></label>
          <label>${escapeHtml(t("settings.depthMs"))} <input name="depthSlowdownMs" type="number" min="0" value="${pc.depthSlowdownMs ?? ""}" /></label>
          <label>${escapeHtml(t("settings.depthCap"))} <input name="depthSlowdownCapMs" type="number" min="0" value="${pc.depthSlowdownCapMs ?? ""}" /></label>
        </div>
        <p class="meta">${escapeHtml(
          t("settings.pacingLive", {
            last: fmtTime(s.pacing?.lastSentAt),
            next: fmtTime(s.pacing?.nextEligibleAt),
            avg: s.pacing?.avgIntervalMs ?? "—",
            depth: JSON.stringify(s.queueDepth || {}),
          }),
        )}</p>
        <div class="dialog-actions" style="justify-content:flex-start">
          <button type="submit" class="btn primary">${escapeHtml(t("settings.savePacing"))}</button>
        </div>
        <p id="pacing-msg" class="form-error" hidden></p>
      </form>
    </section>
    <section class="settings-section">
      <h3>${escapeHtml(t("settings.alerts"))}</h3>
      <form id="alerts-form" class="dialog-form" style="padding:0;box-shadow:none;border:0">
        <label class="inline-field"><input name="enabled" type="checkbox" ${al.enabled ? "checked" : ""} /> ${escapeHtml(t("settings.enableAlerts"))}</label>
        <label>${escapeHtml(t("settings.fromEmail"))} <input name="fromEmail" type="email" value="${escapeHtml(al.fromEmail || "")}" placeholder="alerts@yourdomain.com" /></label>
        <label>${escapeHtml(t("settings.toEmails"))} <input name="toEmails" value="${escapeHtml((al.toEmails || []).join(", "))}" placeholder="ops@example.com" /></label>
        <label>${escapeHtml(al.resendApiKeySet ? t("settings.resendKeySet") : t("settings.resendKeyUnset"))}
          <input name="resendApiKey" type="password" autocomplete="off" placeholder="${al.resendApiKeySet ? "••••••••" : "re_..."}" />
        </label>
        <label class="inline-field"><input name="clearKey" type="checkbox" /> ${escapeHtml(t("settings.clearKey"))}</label>
        <label class="inline-field"><input name="notifyAgentOffline" type="checkbox" ${al.notifyAgentOffline !== false ? "checked" : ""} /> ${escapeHtml(t("settings.notifyOffline"))}</label>
        <label class="inline-field"><input name="notifyQrNeeded" type="checkbox" ${al.notifyQrNeeded !== false ? "checked" : ""} /> ${escapeHtml(t("settings.notifyQr"))}</label>
        <label class="inline-field"><input name="notifyDeadLetter" type="checkbox" ${al.notifyDeadLetter !== false ? "checked" : ""} /> ${escapeHtml(t("settings.notifyDead"))}</label>
        <label>${escapeHtml(t("settings.cooldown"))} <input name="cooldownMinutes" type="number" min="1" value="${al.cooldownMinutes ?? 15}" /></label>
        <div class="dialog-actions" style="justify-content:flex-start;gap:0.5rem">
          <button type="submit" class="btn primary">${escapeHtml(t("settings.saveAlerts"))}</button>
          <button type="button" class="btn ghost" id="alerts-test-btn">${escapeHtml(t("settings.testAlerts"))}</button>
        </div>
        <p id="alerts-msg" class="form-error" hidden></p>
      </form>
    </section>
    <section class="settings-section">
      <h3>${escapeHtml(t("settings.env"))}</h3>
      <div class="env-grid">${envRows || `<div>—</div><div>${escapeHtml(t("settings.envEmpty"))}</div>`}</div>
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
      msg.textContent = t("settings.pacingSaved");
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
      msg.textContent = t("settings.alertsSaved");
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
      msg.textContent = out.message || t("settings.evaluatorRan");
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
  $("#project-dialog-title").textContent = project
    ? t("dialog.editProject", { id: project.id })
    : t("dialog.newProject");
  form.id.value = project?.id || "";
  form.id.disabled = Boolean(project);
  form.name.value = project?.name || "";
  form.inboundWebhookUrl.value = project?.inboundWebhookUrl || "";
  form.rateLimitPerMinute.value = project?.rateLimitPerMinute ?? "";
  dialog.showModal();
}

function openRoutingDialog(projectId, options = {}) {
  const snap = (state.routing?.snapshots || []).find(
    (s) => s.project.id === projectId,
  );
  const form = $("#routing-form");
  $("#routing-project-id").textContent = projectId;
  form.dataset.projectId = projectId;
  form.phones.value = (snap?.routing?.allowedPhones || []).join("\n");
  let groupLines = (snap?.routing?.groups || []).map(
    (g) => `${g.jid}${g.label ? `|${g.label}` : ""}`,
  );
  const prependJid = options.prependJid?.trim();
  if (prependJid) {
    const already = groupLines.some(
      (line) => line.split("|")[0].trim() === prependJid,
    );
    if (!already) {
      const label = options.prependLabel?.trim();
      groupLines = [
        `${prependJid}${label ? `|${label}` : ""}`,
        ...groupLines,
      ];
    }
  }
  form.groups.value = groupLines.join("\n");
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
        `<article class="stat"><p class="label">${escapeHtml(t("overview.loadError"))}</p><p class="value">!</p><p class="meta">${escapeHtml(err.message || t("overview.refreshFailed"))}</p></article>`,
      );
    }
  }
}

async function boot() {
  loadStoredLocale();
  applyStaticI18n();
  try {
    const session = await api("/v1/admin/session");
    if (!session.authenticated) {
      showLogin();
      return;
    }
    await enterConsole();
  } catch (err) {
    showLogin(err.message || t("err.session"));
  }
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-locale]");
  if (!btn) return;
  switchLocale(btn.getAttribute("data-locale"));
});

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
      showLogin(t("err.login"));
      return;
    }
    await enterConsole();
  } catch (err) {
    // Only revert to the login card when the session POST itself failed.
    if (!state.authenticated) {
      showLogin(err.message || t("err.login"));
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
        { label: t("secret.token"), value: created.token },
        { label: t("secret.webhook"), value: created.inboundWebhookSecret },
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
      ? t("routing.conflict", {
          detail: conflicts
            .map((c) => `${c.kind} ${c.value} → ${c.existingProjectId}`)
            .join("; "),
        })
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
    if (act === "billing") {
      setTab("usage");
      openBillingDialog(id);
      return;
    }
    if (act === "route") {
      openRoutingDialog(id);
      setTab("routing");
      return;
    }
    if (act === "rotate-token") {
      if (!confirm(t("confirm.rotateToken", { id }))) return;
      const out = await api(`/v1/admin/projects/${encodeURIComponent(id)}/rotate-token`, {
        method: "POST",
        body: "{}",
      });
      showSecret([{ label: t("secret.newToken"), value: out.token }]);
      return;
    }
    if (act === "rotate-secret") {
      if (!confirm(t("confirm.rotateSecret", { id }))) return;
      const out = await api(
        `/v1/admin/projects/${encodeURIComponent(id)}/rotate-webhook-secret`,
        { method: "POST", body: "{}" },
      );
      showSecret([{ label: t("secret.newWebhook"), value: out.inboundWebhookSecret }]);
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
      if (!confirm(t("confirm.revoke", { id }))) return;
      await api(`/v1/admin/projects/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "revoked" }),
      });
    }
    if (act === "delete") {
      if (!confirm(t("confirm.delete", { id }))) return;
      await api(`/v1/admin/projects/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
    }
    await refreshAll();
  } catch (err) {
    alert(err.body?.message || err.message);
  }
});

$("#detected-groups").addEventListener("click", async (e) => {
  const refreshBtn = e.target.closest("#refresh-detected-groups");
  if (refreshBtn) {
    refreshBtn.disabled = true;
    try {
      await refreshDetectedGroupsOnly();
    } catch (err) {
      alert(err.message);
    } finally {
      refreshBtn.disabled = false;
    }
    return;
  }
  const btn = e.target.closest("button[data-copy-jid]");
  if (!btn) return;
  const jid = btn.getAttribute("data-copy-jid") || "";
  if (!jid) return;
  const ok = await copyText(jid);
  const prev = btn.textContent;
  btn.textContent = ok ? t("routing.copied") : t("routing.copyFailed");
  setTimeout(() => {
    btn.textContent = prev;
  }, 1500);
});

$("#detected-groups").addEventListener("change", (e) => {
  const sel = e.target.closest("select[data-add-jid]");
  if (!sel) return;
  const projectId = sel.value;
  const jid = sel.getAttribute("data-add-jid") || "";
  const name = sel.getAttribute("data-add-name") || "";
  if (!projectId || !jid) return;
  openRoutingDialog(projectId, {
    prependJid: jid,
    prependLabel: name || undefined,
  });
  sel.value = "";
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

$("#billing-refresh-btn")?.addEventListener("click", async () => {
  try {
    await refreshBilling();
  } catch (err) {
    alert(err.message);
  }
});

$("#billing-month")?.addEventListener("change", async () => {
  try {
    await refreshBilling();
  } catch (err) {
    alert(err.message);
  }
});

$("#billing-pdf-all-btn")?.addEventListener("click", async () => {
  try {
    const ym = currentBillingMonthValue();
    const locale = getLocale() === "en" ? "en" : "zh-HK";
    await downloadPdf(
      `/v1/admin/billing/statement.pdf?yearMonth=${encodeURIComponent(ym)}&locale=${encodeURIComponent(locale)}`,
      `wa-billing-all-${ym}-${locale}.pdf`,
    );
  } catch (err) {
    alert(err.message);
  }
});

$("#billing-summary")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-billing-act]");
  if (!btn) return;
  const card = btn.closest("[data-project-id]");
  const id = card?.dataset.projectId;
  if (!id) return;
  const act = btn.dataset.billingAct;
  try {
    if (act === "edit") {
      openBillingDialog(id);
      return;
    }
    if (act === "pdf") {
      const ym = currentBillingMonthValue();
      const locale = getLocale() === "en" ? "en" : "zh-HK";
      await downloadPdf(
        `/v1/admin/projects/${encodeURIComponent(id)}/billing/statement.pdf?yearMonth=${encodeURIComponent(ym)}&locale=${encodeURIComponent(locale)}`,
        `wa-billing-${id}-${ym}-${locale}.pdf`,
      );
    }
  } catch (err) {
    alert(err.message);
  }
});

$("#billing-form")?.addEventListener("submit", async (e) => {
  const submitter = e.submitter;
  if (submitter?.value === "cancel") return;
  e.preventDefault();
  const form = e.currentTarget;
  const projectId = state.editingBillingProjectId;
  if (!projectId) return;
  const payload = {
    enabled: form.enabled.checked,
    currency: form.currency.value.trim() || "HKD",
    monthlyFee: Number(form.monthlyFee.value || 0),
    meterMessages: form.meterMessages.checked,
    includedMessages: Number(form.includedMessages.value || 0),
    overagePerMessage: Number(form.overagePerMessage.value || 0),
    meterBytes: form.meterBytes.checked,
    includedBytes: Number(form.includedBytes.value || 0),
    overagePerMb: Number(form.overagePerMb.value || 0),
  };
  try {
    await api(`/v1/admin/projects/${encodeURIComponent(projectId)}/billing`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    $("#billing-dialog").close();
    await refreshBilling();
  } catch (err) {
    const box = $("#billing-error");
    box.hidden = false;
    box.textContent = err.body?.message || err.message;
  }
});

boot();
