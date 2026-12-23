(() => {
  // src/client/index.ts
  window.__ModuleLoader__.load({
    id: "dsh-codenow",
    factory(require2) {
      const React = require2("react");
      const h = React.createElement;
      const { useCallback, useEffect, useRef, useState } = React;
      let cnStylesInjected = false;
      function injectCnStyles() {
        if (cnStylesInjected) return;
        if (typeof document === "undefined" || !document.head) return;
        const css = [
          "[data-cn] *, [data-cn] *::before, [data-cn] *::after { box-sizing: border-box; }",
          "[data-cn] button, [data-cn] select, [data-cn] input, [data-cn] tr {",
          "  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, box-shadow 140ms ease;",
          "}",
          '[data-cn] button:not([role="tab"]):hover:not(:disabled) {',
          "  background: var(--cn-hover) !important;",
          "  border-color: var(--cn-line-strong) !important;",
          "}",
          "[data-cn] button:active:not(:disabled) {",
          "  background: var(--cn-selected) !important;",
          "}",
          "[data-cn] button:disabled { opacity: .5; cursor: not-allowed; }",
          '[data-cn] [aria-busy="true"] { cursor: progress; }',
          '[data-cn] button:focus-visible, [data-cn] select:focus-visible, [data-cn] input:focus-visible, [data-cn] summary:focus-visible, [data-cn] [tabindex="0"]:focus-visible {',
          "  outline: 2px solid var(--cn-accent, #184bc0);",
          "  outline-offset: 3px;",
          "}",
          "[data-cn] input::placeholder { color: var(--cn-text-dim); opacity: 1; }",
          "[data-cn] tbody tr:hover { background: var(--cn-hover); }",
          "[data-cn] .cn-shell { display: grid; grid-template-columns: 192px minmax(0, 1fr); height: 100%; min-height: 0; }",
          "[data-cn] .cn-sidebar { display: flex; flex-direction: column; gap: 28px; min-width: 0; min-height: 0; padding: 26px 16px 20px; background: var(--cn-nav); border-right: 1px solid var(--cn-line); overflow-y: auto; }",
          "[data-cn] .cn-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }",
          "[data-cn] .cn-header { flex-wrap: wrap; justify-content: space-between; background: var(--cn-elevated); border-bottom: 1px solid var(--cn-line-faint); box-shadow: inset 0 1px 0 var(--cn-glass-edge); }",
          "[data-cn].cn-dialog { background: var(--cn-elevated); box-shadow: var(--cn-dialog-shadow); }",
          "@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {",
          "  [data-cn] .cn-sidebar, [data-cn] .cn-header, [data-cn].cn-dialog { background: var(--cn-glass); -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); }",
          "  [data-cn].cn-dialog { background: var(--cn-glass-dialog); }",
          "}",
          "@media (prefers-reduced-transparency: reduce) {",
          "  [data-cn] .cn-sidebar, [data-cn] .cn-header, [data-cn].cn-dialog { background: var(--cn-elevated); -webkit-backdrop-filter: none; backdrop-filter: none; }",
          "}",
          "[data-cn] .cn-identity { display: flex; align-items: center; gap: 12px; min-width: 0; }",
          "[data-cn] .cn-brand { width: 44px; height: 44px; padding: 5px; flex-shrink: 0; border: 1px solid var(--cn-line); border-radius: 12px; background: #fff; }",
          "[data-cn] .cn-wordmark { font-size: 17px; font-weight: 700; letter-spacing: -.03em; line-height: 1.4; }",
          "[data-cn] .cn-brand-caption { color: var(--cn-text-dim); font-size: 11px; margin-top: 3px; }",
          "[data-cn] .cn-sidebar-meta { margin-top: auto; padding: 16px 10px 0; border-top: 1px solid var(--cn-line); color: var(--cn-text-dim); font-size: 12px; line-height: 1.8; }",
          "[data-cn] .cn-toolbar { display: flex; align-items: flex-end; gap: 8px; min-width: 0; }",
          "[data-cn] .cn-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }",
          "[data-cn] .cn-field-label { color: var(--cn-text-dim); font-size: 12px; font-weight: 500; line-height: 1.5; }",
          "[data-cn] .cn-toolbar select { width: 228px; min-width: 0; text-overflow: ellipsis; }",
          "[data-cn] .cn-tab { text-align: left; }",
          "[data-cn] .cn-tab:hover { color: var(--cn-accent) !important; background: var(--cn-hover) !important; }",
          '[data-cn] .cn-tab[aria-selected="true"] { color: var(--cn-accent) !important; background: var(--cn-selected) !important; box-shadow: inset 3px 0 var(--cn-accent); }',
          "[data-cn] .cn-tab svg { opacity: .75; }",
          '[data-cn] .cn-tab[aria-selected="true"] svg { opacity: 1; }',
          "[data-cn] .cn-section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }",
          "[data-cn] .cn-role-card { display: flex; flex-direction: column; min-width: 0; transition: border-color 140ms ease; }",
          "[data-cn] .cn-role-card:hover { border-color: var(--cn-line-strong) !important; }",
          '[data-cn] .cn-role-card[data-cn-lead="true"] { display: grid; grid-template-columns: minmax(180px, .6fr) minmax(0, 1fr); gap: 0 28px; padding: 24px; border-color: var(--cn-line-strong) !important; background: var(--cn-lead) !important; }',
          '[data-cn] .cn-role-card[data-cn-lead="true"] .cn-role-identity { grid-row: span 2; align-self: center; }',
          '[data-cn] .cn-role-card[data-cn-lead="true"] .cn-role-desc { margin-top: 0; }',
          '[data-cn] .cn-role-card[data-cn-lead="true"] .cn-role-title { font-size: 18px; }',
          "[data-cn] .cn-role-title { margin: 0; font-size: 14px; font-weight: 600; line-height: 1.6; }",
          "[data-cn] .cn-role-desc { margin-top: 12px; font-size: 13px; line-height: 1.8; flex: 1; overflow-wrap: anywhere; }",
          "[data-cn] .cn-role-footer { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--cn-line-faint); color: var(--cn-text-dim); font-size: 11px; line-height: 1.7; }",
          "[data-cn] .cn-table-scroll { max-width: 100%; min-height: 0; flex-shrink: 0; overflow: auto; border: 1px solid var(--cn-line); border-radius: 12px; background: var(--cn-elevated); }",
          "[data-cn] .cn-table-scroll tbody tr:last-child td { border-bottom: 0 !important; }",
          "[data-cn] .cn-environment { margin: 0 28px; flex-shrink: 0; border-bottom: 1px solid var(--cn-line); font-size: 12px; color: var(--cn-text-dim); }",
          "[data-cn] .cn-environment summary { display: flex; align-items: center; gap: 8px; padding: 11px 0; cursor: pointer; list-style: none; }",
          "[data-cn] .cn-environment summary::-webkit-details-marker { display: none; }",
          '[data-cn] .cn-environment summary::before { content: "\u203A"; font-size: 18px; line-height: 16px; transition: transform 140ms ease; }',
          "[data-cn] .cn-environment[open] summary::before { transform: rotate(90deg); }",
          "[data-cn] .cn-env { gap: 10px 20px; }",
          '[data-cn] [data-cn-state]::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--cn-success); flex-shrink: 0; }',
          '[data-cn] [data-cn-state="missing"] { color: var(--cn-warning); }',
          '[data-cn] [data-cn-state="missing"]::before { background: var(--cn-warning); }',
          "[data-cn] ::-webkit-scrollbar { width: 8px; height: 8px; }",
          "[data-cn] ::-webkit-scrollbar-thumb { background: color-mix(in srgb, currentColor 18%, transparent); border-radius: 8px; border: 2px solid transparent; background-clip: padding-box; }",
          "[data-cn] ::-webkit-scrollbar-thumb:hover { background: color-mix(in srgb, currentColor 30%, transparent); background-clip: padding-box; }",
          "[data-cn] ::-webkit-scrollbar-track { background: transparent; }",
          "@container (max-width: 1000px) {",
          "  [data-cn] .cn-toolbar { width: 100%; }",
          "  [data-cn] .cn-toolbar .cn-field { flex: 1; }",
          "  [data-cn] .cn-toolbar select { width: 100%; }",
          "  [data-cn] .cn-split { flex-direction: column; }",
          "  [data-cn] .cn-session-pane { width: 100% !important; flex: 0 0 auto; }",
          "  [data-cn] .cn-session-list { max-height: 160px; flex: 0 0 auto !important; }",
          "  [data-cn] .cn-chat-pane { min-height: 360px !important; flex-shrink: 0 !important; }",
          "  [data-cn] .cn-stream { min-height: 280px; flex-shrink: 0; }",
          "}",
          "@container (max-width: 760px) {",
          "  [data-cn] .cn-shell { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }",
          "  [data-cn] .cn-sidebar { padding: 12px 16px; gap: 12px; border-right: 0; border-bottom: 1px solid var(--cn-line); overflow-y: visible; }",
          "  [data-cn] .cn-brand { width: 34px; height: 34px; padding: 4px; border-radius: 9px; }",
          "  [data-cn] .cn-wordmark { font-size: 16px; }",
          "  [data-cn] .cn-brand-caption { display: none; }",
          "  [data-cn] .cn-sidebar-meta { display: none; }",
          "  [data-cn] .cn-header { padding: 20px 20px 12px !important; gap: 16px !important; }",
          "  [data-cn] .cn-toolbar { width: 100%; margin-left: 0; }",
          "  [data-cn] .cn-tabs { flex-direction: row !important; gap: 4px !important; }",
          "  [data-cn] .cn-tab { flex: 1; justify-content: center; padding: 9px 8px !important; }",
          '  [data-cn] .cn-tab[aria-selected="true"] { box-shadow: inset 0 -2px var(--cn-accent); }',
          "  [data-cn] .cn-environment, [data-cn] .cn-project-status { margin-inline: 20px; }",
          "  [data-cn] .cn-body { padding: 20px 20px 28px !important; }",
          '  [data-cn] .cn-role-card[data-cn-lead="true"] { display: flex; gap: 0; padding: 20px; }',
          '  [data-cn] .cn-role-card[data-cn-lead="true"] .cn-role-desc { margin-top: 12px; }',
          "}",
          "@container (max-width: 520px) {",
          "  [data-cn] .cn-sidebar { padding-inline: 12px; }",
          "  [data-cn] .cn-header { padding-inline: 16px !important; }",
          "  [data-cn] .cn-environment, [data-cn] .cn-project-status { margin-inline: 16px; }",
          "  [data-cn] .cn-body { padding-inline: 16px !important; }",
          "  [data-cn] .cn-tab { padding-inline: 6px !important; }",
          "  [data-cn] .cn-tab svg { display: none; }",
          "}",
          "@media (prefers-reduced-motion: reduce) {",
          "  [data-cn] button, [data-cn] select, [data-cn] input, [data-cn] tr, [data-cn] .cn-role-card, [data-cn] summary::before { transition: none; }",
          "}"
        ].join("\n");
        const style = document.createElement("style");
        style.setAttribute("data-cn-styles", "");
        style.textContent = css;
        document.head.appendChild(style);
        cnStylesInjected = true;
      }
      const portalIntoBody = (() => {
        if (typeof document === "undefined" || document.body === null) return (node) => node;
        let createPortal = null;
        try {
          const reactDom = require2("react-dom");
          createPortal = typeof reactDom?.createPortal === "function" ? reactDom.createPortal : null;
        } catch {
          createPortal = null;
        }
        return createPortal === null ? (node) => node : (node) => createPortal(node, document.body);
      })();
      let viaConnection = null;
      function fetchRpc(endpoint, payload) {
        const rpcId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        return fetch(`/codenow/${endpoint}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload })
        }).then((response) => {
          if (!response.ok) {
            return response.text().then((text) => ({
              ok: false,
              error: { code: `http-${response.status}`, message: text || response.statusText }
            }));
          }
          return response.json().then(
            (body) => body && body.type === "server-response" && body.result ? body.result : { ok: true, value: body }
          );
        });
      }
      function callRpc(endpoint, payload) {
        return viaConnection ? Promise.resolve().then(() => viaConnection("/codenow", endpoint, payload)).catch(() => fetchRpc(endpoint, payload)) : fetchRpc(endpoint, payload);
      }
      const EDGE = "var(--cn-line, color-mix(in srgb, currentColor 16%, transparent))";
      const SOFT = "var(--cn-surface-3, color-mix(in srgb, currentColor 7%, transparent))";
      const MUTED = "var(--cn-text-dim, color-mix(in srgb, currentColor 62%, transparent))";
      const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      const BRAND_LOGO = "data:image/png;base64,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";
      const EDGE_STRONG = "var(--cn-line-strong, color-mix(in srgb, currentColor 22%, transparent))";
      const FAINT = "var(--cn-line-faint, color-mix(in srgb, currentColor 7%, transparent))";
      const CARD_BG = "var(--cn-surface-2, color-mix(in srgb, currentColor 3%, transparent))";
      const ACCENT = "var(--cn-accent, currentColor)";
      function cnTokens(scheme) {
        const dark = scheme !== "light";
        return {
          "--cn-canvas": dark ? "linear-gradient(135deg, #2b2c31, #191a1e 52%, #232429)" : "linear-gradient(135deg, #ffffff, #f0f1f4 52%, #e5e7eb)",
          "--cn-surface-2": dark ? "#242529" : "#ffffff",
          "--cn-surface-3": dark ? "#2d2e34" : "#edeef1",
          "--cn-nav": dark ? "#202125" : "#f0f1f3",
          "--cn-elevated": dark ? "#292a2f" : "#ffffff",
          "--cn-glass": dark ? "rgba(34,35,39,0.72)" : "rgba(255,255,255,0.62)",
          "--cn-glass-dialog": dark ? "rgba(34,35,39,0.90)" : "rgba(255,255,255,0.90)",
          "--cn-glass-edge": dark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.9)",
          "--cn-line": dark ? "rgba(235,236,240,0.14)" : "rgba(24,28,36,0.14)",
          "--cn-line-strong": dark ? "rgba(203,211,230,0.34)" : "rgba(24,28,36,0.28)",
          "--cn-line-faint": dark ? "rgba(235,236,240,0.08)" : "rgba(24,28,36,0.07)",
          "--cn-text": dark ? "#eeeef0" : "#202126",
          "--cn-text-dim": dark ? "#b0b1bb" : "#62646f",
          "--cn-accent": dark ? "#91b9ff" : "#184BC0",
          "--cn-hover": dark ? "#32343b" : "#e9ebef",
          "--cn-selected": dark ? "#303b52" : "#e8eef9",
          "--cn-lead": dark ? "#292a2f" : "#fafbfc",
          "--cn-success": dark ? "#78c6a3" : "#237858",
          "--cn-warning": dark ? "#e7bc75" : "#84560f",
          "--cn-error": dark ? "#f29e98" : "#b42318",
          "--cn-shadow": dark ? "inset 0 1px 0 rgba(255,255,255,0.04), 0 2px 8px rgba(0,0,0,0.10)" : "inset 0 1px 0 #ffffff, 0 2px 8px rgba(20,24,32,0.025)",
          "--cn-dialog-shadow": dark ? "inset 0 1px 0 rgba(255,255,255,0.08), 0 16px 48px rgba(0,0,0,0.32)" : "inset 0 1px 0 rgba(255,255,255,0.95), 0 16px 48px rgba(20,24,32,0.16)"
        };
      }
      const CN = "codenow";
      const S = {
        root: { height: "100%", minHeight: 0, minWidth: 0, fontFamily: '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif', fontSize: 13, lineHeight: 1.6, containerType: "inline-size" },
        header: {
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "26px 28px 18px",
          flexShrink: 0
        },
        title: { margin: 0, fontSize: 22, fontWeight: 650, lineHeight: 1.4, letterSpacing: "-0.02em" },
        subtitle: { marginTop: 6, fontSize: 12, color: MUTED, lineHeight: 1.7 },
        tabs: {
          display: "flex",
          flexDirection: "column",
          gap: 6,
          flexShrink: 0
        },
        tab: {
          display: "inline-flex",
          alignItems: "center",
          gap: 10,
          appearance: "none",
          border: "none",
          background: "transparent",
          color: MUTED,
          padding: "11px 14px",
          borderRadius: 8,
          fontSize: 13,
          cursor: "pointer",
          fontFamily: "inherit"
        },
        tabOn: { fontWeight: 600 },
        body: { flex: 1, minHeight: 0, minWidth: 0, overflowY: "auto", padding: "24px 28px 32px", display: "flex", flexDirection: "column", gap: 20 },
        btn: {
          appearance: "none",
          border: `1px solid ${EDGE}`,
          background: "var(--cn-elevated)",
          color: "inherit",
          borderRadius: 8,
          padding: "8px 12px",
          fontSize: 12,
          lineHeight: "18px",
          cursor: "pointer",
          fontFamily: "inherit"
        },
        select: {
          appearance: "auto",
          boxSizing: "border-box",
          border: `1px solid ${EDGE}`,
          background: "var(--cn-elevated)",
          color: "inherit",
          borderRadius: 8,
          padding: "7px 10px",
          minHeight: 36,
          maxWidth: "100%",
          fontSize: 12,
          fontFamily: "inherit",
          cursor: "pointer"
        },
        input: {
          appearance: "none",
          boxSizing: "border-box",
          width: "100%",
          border: `1px solid ${EDGE}`,
          background: "var(--cn-elevated)",
          color: "inherit",
          borderRadius: 8,
          padding: "9px 11px",
          fontSize: 12,
          fontFamily: "inherit"
        },
        card: {
          border: `1px solid ${EDGE}`,
          borderRadius: 12,
          padding: "18px 18px 14px",
          background: CARD_BG,
          boxShadow: "var(--cn-shadow, none)"
        },
        cardTitle: {
          margin: 0,
          fontSize: 14,
          fontWeight: 600,
          lineHeight: "18px",
          letterSpacing: "-0.005em"
        },
        meta: { marginTop: 4, fontSize: 12, color: MUTED, lineHeight: 1.65, overflowWrap: "anywhere" },
        grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 290px), 1fr))", gap: 14 },
        stat: { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))" },
        statBox: { minWidth: 0, padding: "16px 18px", border: `1px solid ${EDGE}`, borderRadius: 12, background: CARD_BG },
        statLabel: { fontSize: 11, fontWeight: 500, color: MUTED, marginBottom: 4, textTransform: "uppercase", letterSpacing: "0.04em" },
        statValue: { fontSize: 20, fontWeight: 600, fontFamily: MONO, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums" },
        table: { width: "100%", minWidth: 540, borderCollapse: "collapse", fontSize: 12, fontVariantNumeric: "tabular-nums" },
        th: { textAlign: "left", padding: "12px 14px", borderBottom: `1px solid ${EDGE}`, color: MUTED, fontWeight: 600, whiteSpace: "nowrap", fontSize: 11, letterSpacing: "0.02em", position: "sticky", top: 0, zIndex: 1, background: "var(--cn-surface-3)" },
        td: { padding: "12px 14px", borderBottom: `1px solid ${FAINT}`, verticalAlign: "top", overflowWrap: "anywhere" },
        num: { fontFamily: MONO, whiteSpace: "nowrap" },
        split: { display: "flex", gap: 12, minHeight: 0, flex: 1 },
        list: { width: 240, flexShrink: 0, overflowY: "auto", background: "var(--cn-nav)", border: `1px solid ${EDGE}`, borderRadius: 12, padding: 6, display: "flex", flexDirection: "column", gap: 4 },
        item: {
          appearance: "none",
          textAlign: "left",
          border: "1px solid transparent",
          background: "transparent",
          color: "inherit",
          borderRadius: 7,
          padding: "10px 11px",
          fontSize: 12,
          cursor: "pointer",
          fontFamily: "inherit"
        },
        itemOn: { background: "var(--cn-elevated)", border: `1px solid ${EDGE_STRONG}`, boxShadow: `inset 3px 0 ${ACCENT}` },
        stream: { flex: 1, minWidth: 0, minHeight: 0, overflowY: "auto", background: CARD_BG, border: `1px solid ${EDGE}`, borderRadius: 12, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 20 },
        msg: { display: "flex", flexDirection: "column", gap: 4, flexShrink: 0 },
        msgHead: { fontSize: 11, color: MUTED, fontFamily: MONO, overflowWrap: "anywhere" },
        bubble: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.8, fontSize: 13, borderLeft: `2px solid ${EDGE_STRONG}`, paddingLeft: 12 },
        bar: { height: 6, borderRadius: 3, background: SOFT, overflow: "hidden", marginTop: 6 },
        barFill: { height: "100%", background: ACCENT, opacity: 0.8 },
        notice: { fontSize: 12, color: MUTED, lineHeight: 1.6, background: SOFT, borderRadius: 8, padding: "8px 12px" },
        // 宿主用 --dsw-alias-label-error 表达错误文本（首方 CSS 既有用法）；缺令牌时退回原红。
        error: { fontSize: 12.5, color: "var(--dsw-alias-label-error, var(--cn-error, #b42318))", background: "color-mix(in srgb, var(--dsw-alias-label-error, var(--cn-error, #b42318)) 8%, transparent)", border: "1px solid color-mix(in srgb, var(--dsw-alias-label-error, var(--cn-error, #b42318)) 30%, transparent)", borderRadius: 8, padding: "8px 12px", lineHeight: 1.5 },
        empty: { padding: "40px 24px", fontSize: 13, color: MUTED, textAlign: "center", border: `1px dashed ${EDGE}`, borderRadius: 10, lineHeight: 1.6 },
        emptyInline: { padding: "24px 0", fontSize: 13, color: MUTED },
        pill: {
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          padding: "1px 8px",
          borderRadius: 999,
          fontSize: 11,
          fontWeight: 500,
          lineHeight: "16px",
          border: `1px solid ${EDGE}`,
          color: MUTED,
          whiteSpace: "nowrap"
        },
        tag: {
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          padding: "1px 8px",
          marginRight: 6,
          borderRadius: 999,
          fontSize: 11,
          fontWeight: 500,
          lineHeight: "16px",
          whiteSpace: "nowrap",
          border: `1px solid ${EDGE}`,
          color: MUTED
        },
        envBar: {
          display: "flex",
          minWidth: 0,
          overflowWrap: "anywhere",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          margin: "0 28px 16px",
          padding: "10px 12px",
          fontSize: 12,
          color: MUTED,
          background: "transparent",
          borderRadius: 10,
          border: `1px solid ${FAINT}`
        },
        envItem: { display: "inline-flex", alignItems: "center", gap: 6, overflowWrap: "anywhere" },
        envMissing: { color: "var(--dsw-alias-label-error, var(--cn-error, #b42318))" },
        envBtn: {
          appearance: "none",
          border: `1px solid ${EDGE}`,
          background: "transparent",
          color: "inherit",
          borderRadius: 6,
          padding: "2px 8px",
          fontSize: 11,
          cursor: "pointer",
          fontFamily: "inherit"
        }
      };
      const TABS = [
        { id: "team", title: "\u5C97\u4F4D\u4E0E\u534F\u4F5C", description: "\u9996\u5E2D\u7EDF\u7B79\uFF0C\u4E13\u5BB6\u6309\u9700\u534F\u4F5C\u3002", label: "\u534F\u540C", icon: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0" },
        { id: "chat", title: "\u7FA4\u804A\u56DE\u653E", description: "\u6309\u4F1A\u8BDD\u6D4F\u89C8\u6D88\u606F\u4E0E\u534F\u4F5C\u8BB0\u5F55\u3002", label: "\u7FA4\u804A", icon: "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6A8.4 8.4 0 0 1 12.5 3H13a8.5 8.5 0 0 1 8 8v.5Z" },
        { id: "tasks", title: "\u56E2\u961F\u4EFB\u52A1", description: "\u67E5\u770B\u5F53\u524D\u5F85\u529E\u3001\u4EFB\u52A1\u5F52\u5C5E\u4E0E\u534F\u4F5C\u8FDB\u5C55\u3002", label: "\u4EFB\u52A1", icon: "m3 6 2 2 4-4M13 6h8M3 13l2 2 4-4M13 13h8M13 20h8M5 20h.01" },
        { id: "cache", title: "\u7F13\u5B58\u660E\u7EC6", description: "\u67E5\u770B\u5404\u4F1A\u8BDD\u7684\u7F13\u5B58\u8BFB\u5199\u4E0E\u547D\u4E2D\u7387\u3002", label: "\u7F13\u5B58", icon: "M20 6c0 2.2-3.6 4-8 4S4 8.2 4 6s3.6-4 8-4 8 1.8 8 4ZM4 6v6c0 2.2 3.6 4 8 4s8-1.8 8-4V6M4 12v6c0 2.2 3.6 4 8 4s8-1.8 8-4v-6" },
        { id: "usage", title: "\u7528\u91CF\u6982\u89C8", description: "\u67E5\u770B\u8C03\u7528\u3001\u82B1\u8D39\u4E0E\u8FD1 30 \u5929\u7528\u91CF\u8D8B\u52BF\u3002", label: "\u7528\u91CF", icon: "M3 3v18h18M8 16v-4M13 16V8M18 16V5" }
      ];
      function Icon({ path, size = 16 }) {
        return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, style: { flexShrink: 0 } }, h("path", { d: path }));
      }
      function DataTable({ label, children }) {
        return h("div", { className: "cn-table-scroll", role: "region", "aria-label": label, tabIndex: 0 }, h("table", { style: S.table }, children));
      }
      const SESSIONS_PAGE = 40;
      const CHAT_PAGE = 50;
      function fmtNum(value) {
        const n = Number(value) || 0;
        if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
        if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
        if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
        return String(n);
      }
      function fmtPct(part, total) {
        if (!total) return "-";
        return `${(part / total * 100).toFixed(1)}%`;
      }
      function fmtCost(row, currency) {
        const cny = currency === "CNY" && row?.costCny != null ? Number(row.costCny) : NaN;
        if (Number.isFinite(cny)) return `${cny.toFixed(4)} CNY`;
        const usd = row?.cost == null ? NaN : Number(row.cost);
        return Number.isFinite(usd) ? `${usd.toFixed(4)} USD` : "-";
      }
      function fmtTime(ms) {
        if (!ms) return "-";
        const d = new Date(Number(ms));
        if (Number.isNaN(d.getTime())) return "-";
        const pad = (v) => String(v).padStart(2, "0");
        const year = d.getFullYear() === (/* @__PURE__ */ new Date()).getFullYear() ? "" : `${d.getFullYear()}-`;
        return `${year}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      }
      function shortSession(id) {
        const raw = String(id || "");
        return raw.length > 20 ? `${raw.slice(0, 10)}\u2026${raw.slice(-6)}` : raw;
      }
      function sessionName(session) {
        if (!session) return "\u672A\u9009\u62E9";
        return session.title || shortSession(session.id);
      }
      function statusText(status) {
        if (status === "completed") return "\u5DF2\u5B8C\u6210";
        if (status === "in_progress") return "\u8FDB\u884C\u4E2D";
        if (status === "pending") return "\u5F85\u529E";
        return status || "-";
      }
      const STAGE_TEXT = {
        review: "\u7B49\u4F60\u9A8C\u6536",
        blocked: "\u7B49\u4E0A\u6E38",
        queued: "\u672A\u5F00\u59CB",
        working: "\u8FDB\u884C\u4E2D",
        stalled: "\u7591\u4F3C\u505C\u6446",
        unknown: "\u672A\u77E5"
      };
      function stageText(task) {
        const stage = String(task?.stage ?? "");
        if (!stage) return "";
        const text = STAGE_TEXT[stage] ?? stage;
        return stage === "stalled" ? `${text}\uFF08\u63A8\u6D4B\uFF09` : text;
      }
      const STAGE_RANK = { review: 0, stalled: 1, blocked: 2, working: 3, queued: 4, unknown: 5 };
      function orderedTasks(tasks) {
        return tasks.slice().sort((a, b) => (STAGE_RANK[a?.stage] ?? 9) - (STAGE_RANK[b?.stage] ?? 9));
      }
      function tasksTitle(tasks) {
        const waiting = tasks.filter((task) => task?.stage === "review").length;
        return waiting > 0 ? `\u56E2\u961F\u4EFB\u52A1\uFF08${tasks.length}\uFF0C\u7B49\u4F60\u5904\u7406 ${waiting}\uFF09` : `\u56E2\u961F\u4EFB\u52A1\uFF08${tasks.length}\uFF09`;
      }
      const OPTION_STYLE = { background: "Canvas", color: "CanvasText" };
      function hostScheme() {
        if (typeof document === "undefined") return void 0;
        const scheme = document.documentElement.style.colorScheme;
        if (scheme === "light" || scheme === "dark") return scheme;
        if (document.body?.hasAttribute("data-ds-dark-theme")) return "dark";
        return void 0;
      }
      function useHostScheme(ref) {
        const [scheme, setScheme] = useState(hostScheme);
        useEffect(() => {
          if (typeof document === "undefined") return void 0;
          const media = window.matchMedia?.("(prefers-color-scheme: dark)");
          const measure = () => {
            const selected = hostScheme();
            if (selected) return setScheme(selected);
            const parent = ref.current?.parentElement;
            const color = parent && getComputedStyle(parent).color;
            const match = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(color || "");
            if (!match) return setScheme(media?.matches ? "dark" : "light");
            const r = Number(match[1]), g = Number(match[2]), b = Number(match[3]);
            setScheme(0.2126 * r + 0.7152 * g + 0.0722 * b > 127.5 ? "dark" : "light");
          };
          measure();
          const observer = new MutationObserver(measure);
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
          observer.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme"] });
          media?.addEventListener("change", measure);
          return () => {
            observer.disconnect();
            media?.removeEventListener("change", measure);
          };
        }, [ref]);
        return scheme;
      }
      function useSessionList({ q = "", offset = 0, limit = SESSIONS_PAGE, withUsage = false, state }) {
        const [list, setList] = useState({ rows: [], total: 0, offset, loading: true, error: "", degraded: false, reason: "" });
        const request = useCallback(
          (nextOffset) => callRpc("sessions", withUsage ? { offset: nextOffset, limit, q, withUsage: true } : { offset: nextOffset, limit, q }).then((result) => {
            const value = result?.ok ? result.value : null;
            if (!value || !Array.isArray(value.items)) {
              const reason = result?.ok || result?.error?.code === "unknown-endpoint" ? "" : result?.error?.message ?? "";
              return { ok: false, reason };
            }
            const total = Number(value.total);
            return { ok: true, items: value.items, total: Number.isFinite(total) ? total : value.items.length };
          }).catch((err) => ({ ok: false, reason: String(err?.message ?? err) || "" })),
          [q, limit, withUsage]
        );
        const snapshot = state?.sessions;
        useEffect(() => {
          let alive = true;
          setList((prev) => ({ ...prev, loading: true, error: "" }));
          request(offset).then((result) => {
            if (!alive) return;
            if (result.ok) {
              setList({ rows: result.items, total: result.total, offset, loading: false, error: "", degraded: false, reason: "" });
              return;
            }
            const needle = String(q || "").trim().toLowerCase();
            let base = (Array.isArray(snapshot) ? snapshot : []).filter((row) => row);
            if (withUsage) base = base.filter((row) => row.usage);
            const matched = needle ? base.filter(
              (row) => [row.id, row.title, row.cwd, row.preset].some((value) => String(value ?? "").toLowerCase().includes(needle))
            ) : base;
            const used = offset > 0 && offset >= matched.length && matched.length ? Math.floor((matched.length - 1) / limit) * limit : offset;
            setList({
              rows: matched.slice(used, used + limit),
              total: matched.length,
              offset: used,
              loading: false,
              error: result.reason || "",
              degraded: true,
              reason: result.reason || ""
            });
          }).catch((err) => {
            if (!alive) return;
            setList((prev) => ({ ...prev, loading: false, error: String(err?.message ?? err) || "\u4F1A\u8BDD\u5217\u8868\u8BFB\u53D6\u5931\u8D25" }));
          });
          return () => {
            alive = false;
          };
        }, [request, offset, limit, q, withUsage, snapshot]);
        return list;
      }
      function PagerNode({ offset, loaded, total, limit, loading, onJump }) {
        const small = { ...S.btn, padding: "3px 8px", fontSize: 11.5 };
        const hasPrev = offset > 0;
        const hasNext = offset + limit < total;
        return h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
          h(
            "button",
            {
              style: hasPrev ? small : { ...small, opacity: 0.5 },
              disabled: !hasPrev || loading,
              onClick: () => onJump(Math.max(0, offset - limit))
            },
            "\u4E0A\u4E00\u9875"
          ),
          h(
            "button",
            {
              style: hasNext ? small : { ...small, opacity: 0.5 },
              disabled: !hasNext || loading,
              onClick: () => onJump(offset + limit)
            },
            "\u4E0B\u4E00\u9875"
          ),
          // 加载中可能已经换了页：给读屏一个会播报的实时区域，别让它读到中间态。
          h("span", { style: S.meta, "aria-live": "polite" }, `\u5DF2\u52A0\u8F7D ${offset + loaded} / \u5171 ${total}`)
        );
      }
      function SessionsNotice({ degraded, reason }) {
        if (!degraded) return null;
        return h("div", { style: S.notice }, `\u5206\u9875\u4E0D\u53EF\u7528\uFF08Host \u672A\u66F4\u65B0\uFF09\uFF0C\u6700\u591A\u53EA\u6709\u9996\u9875 40 \u6761\u5FEB\u7167${reason ? `\uFF1A${reason}` : ""}`);
      }
      function FormatBadge({ row }) {
        if (row?.format !== "v3") return null;
        return h(
          "span",
          { style: { ...S.tag, marginRight: 0, marginLeft: 6 }, title: "\u65E9\u671F\u4F1A\u8BDD\u683C\u5F0F\uFF0C\u5185\u5BB9\u5B8C\u6574\u53EF\u8BFB", "aria-label": "\u65E9\u671F\u4F1A\u8BDD\u683C\u5F0F v3" },
          "v3"
        );
      }
      function sessionLabel(session) {
        return `${sessionName(session)}${session?.format === "v3" ? "\uFF08v3\uFF09" : ""}`;
      }
      function SidebarEntry({ size = 20 }) {
        return h(
          "svg",
          { viewBox: "0 0 24 24", width: size, height: size, fill: "none", "aria-hidden": true, style: { display: "block" } },
          h("circle", { cx: 12, cy: 6.4, r: 2.3, stroke: "currentColor", strokeWidth: 1.6 }),
          h("circle", { cx: 5.6, cy: 16.6, r: 2.3, stroke: "currentColor", strokeWidth: 1.6 }),
          h("circle", { cx: 18.4, cy: 16.6, r: 2.3, stroke: "currentColor", strokeWidth: 1.6 }),
          h("path", { d: "M10.6 8.3 6.9 14.6M13.4 8.3l3.7 6.3M7.9 16.6h8.2", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" })
        );
      }
      function CoordHeaderAction(props) {
        injectCnStyles();
        const actionRef = useRef(null);
        const dialogRef = useRef(null);
        const actionScheme = useHostScheme(actionRef);
        const sessionId = props?.sessionId ?? "";
        const [open, setOpen] = useState(false);
        const [agents, setAgents] = useState(null);
        const [error, setError] = useState("");
        useEffect(() => {
          let alive = true;
          const load = () => {
            callRpc("live", { sessionId }).then((result) => {
              if (!alive) return;
              if (result?.ok) {
                setAgents(result.value?.agents ?? []);
                setError("");
              } else {
                setError(result?.error?.message ?? "\u8BFB\u53D6 AI \u56E2\u961F\u5931\u8D25");
              }
            }).catch((err) => {
              if (alive) setError(String(err?.message ?? err) || "\u65E0\u6CD5\u8FDE\u63A5\u63D2\u4EF6");
            });
          };
          load();
          if (!open) {
            return () => {
              alive = false;
            };
          }
          const timer = setInterval(load, 4e3);
          return () => {
            alive = false;
            clearInterval(timer);
          };
        }, [sessionId, open]);
        useEffect(() => {
          if (!open) return;
          const previous = document.activeElement;
          const dialog = dialogRef.current;
          dialog?.querySelector("button")?.focus();
          const onKeyDown = (event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
            }
            if (event.key === "Tab") {
              const buttons = dialog?.querySelectorAll("button:not(:disabled)");
              if (!buttons?.length) return;
              const first = buttons[0];
              const last = buttons[buttons.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
              }
            }
          };
          window.addEventListener("keydown", onKeyDown);
          return () => {
            window.removeEventListener("keydown", onKeyDown);
            if (previous?.isConnected) previous.focus();
          };
        }, [open]);
        const all = agents ?? [];
        const lead = all.find((item) => item.role === "lead") ?? null;
        const children = all.filter((item) => item.role === "teammate");
        const labelOf = (item) => item.label || item.name || item.title || "\u672A\u547D\u540D\u4E13\u5BB6";
        const prettyModel = (value) => String(value || "").replace(/^[a-z]{2}:/i, "");
        const chips = h(
          "button",
          {
            style: { ...S.btn, height: 26, padding: "0 10px", fontSize: 12 },
            onClick: () => setOpen((value) => !value),
            title: "\u67E5\u770B\u672C\u4F1A\u8BDD\u7684 AI \u56E2\u961F",
            "aria-haspopup": "dialog",
            "aria-expanded": open
          },
          children.length === 0 ? "AI \u56E2\u961F" : `AI \u56E2\u961F ${children.length}`
        );
        return h(
          "div",
          { ref: actionRef, "data-cn": "", style: { ...cnTokens(actionScheme), color: "var(--cn-text)", position: "relative", display: "inline-flex", alignItems: "center", gap: 6, marginLeft: 4 } },
          chips,
          open ? portalIntoBody(
            h(
              "div",
              {
                style: { position: "fixed", inset: 0, zIndex: 9998, background: "var(--dsw-alias-bg-mask-1, rgba(0,0,0,0.35))" },
                onClick: () => setOpen(false)
              },
              h(
                "div",
                {
                  role: "dialog",
                  ref: dialogRef,
                  "aria-modal": true,
                  "aria-label": "AI \u56E2\u961F",
                  className: "cn-dialog",
                  style: {
                    ...cnTokens(actionScheme),
                    colorScheme: actionScheme,
                    position: "absolute",
                    right: 16,
                    top: 60,
                    width: "min(420px, calc(100vw - 32px))",
                    maxHeight: "min(560px, calc(100vh - 84px))",
                    overflow: "auto",
                    color: "var(--cn-text)",
                    border: `1px solid ${EDGE}`,
                    borderRadius: 12,
                    padding: 16,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10
                  },
                  "data-cn": "",
                  onClick: (event) => event.stopPropagation()
                },
                h(
                  "div",
                  { style: { display: "flex", alignItems: "baseline", gap: 8 } },
                  h("div", { style: { ...S.cardTitle, fontSize: 13.5 } }, "AI \u56E2\u961F"),
                  h("div", { style: S.meta }, `\u4E13\u5BB6 ${children.length}`),
                  h("div", { style: { flex: 1 } }),
                  h("button", { style: { ...S.btn, padding: "4px 8px" }, onClick: () => setOpen(false) }, "\u5173\u95ED")
                ),
                error ? h("div", { style: S.error }, error) : null,
                lead ? h(
                  "div",
                  {
                    key: "codenow-lead",
                    style: {
                      border: `1px solid ${EDGE}`,
                      borderRadius: 8,
                      padding: "8px 10px",
                      display: "flex",
                      flexDirection: "column",
                      gap: 2
                    }
                  },
                  h("div", { style: { fontSize: 12.5, fontWeight: 500 } }, "\u4E3B\u667A\u80FD\u4F53 \xB7 \u9996\u5E2D\u5DE5\u7A0B\u5E08"),
                  h("div", { style: S.meta }, prettyModel(lead.model) || "\u672A\u77E5\u6A21\u578B")
                ) : null,
                children.length === 0 ? h("div", { style: S.meta }, "\u672C\u4F1A\u8BDD\u8FD8\u6CA1\u6D3E\u51FA\u5C97\u4F4D\u3002\u4E3B\u6A21\u578B\u63A5\u5230\u4EFB\u52A1\u540E\u4F1A\u81EA\u5DF1\u62C9\u8D77\u3002") : children.map(
                  (item) => h(
                    "div",
                    {
                      key: item.id,
                      style: {
                        border: `1px solid ${EDGE}`,
                        borderRadius: 8,
                        padding: "8px 10px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 2
                      }
                    },
                    h("div", { style: { fontSize: 12.5, fontWeight: 500 } }, labelOf(item)),
                    h("div", { style: S.meta }, `${prettyModel(item.model) || "\u672A\u77E5\u6A21\u578B"} \xB7 ${item.name || "\u672A\u5206\u914D\u5C97\u4F4D"}`)
                  )
                )
              )
            )
          ) : null
        );
      }
      function TeamTab({ state, loading }) {
        if (!state) return h("div", { style: S.empty, role: "status" }, loading ? "\u6B63\u5728\u8BFB\u53D6\u5C97\u4F4D\u4E0E\u4F1A\u8BDD\u2026" : "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u5C97\u4F4D\uFF0C\u8BF7\u70B9\u51FB\u5237\u65B0\u91CD\u8BD5\u3002");
        const roles = state.roles ?? [];
        const roleNames = new Map(roles.map((role) => [role.id, role.displayName]));
        const lead = roles.find((role) => role.id === "chief-engineer");
        const specialists = roles.filter((role) => role.id !== "chief-engineer");
        if (!roles.length) return h("div", { style: S.empty }, "\u6682\u65E0\u53EF\u7528\u5C97\u4F4D\uFF0C\u8BF7\u68C0\u67E5\u5C97\u4F4D\u6A21\u677F\u540E\u5237\u65B0\u3002");
        const roleCard = (role) => h(
          "article",
          { key: role.id, style: S.card, className: "cn-role-card", "data-cn-card": "", "data-cn-lead": role.id === "chief-engineer" },
          h(
            "div",
            { className: "cn-role-identity" },
            h(
              "div",
              { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
              h(role.id === "chief-engineer" ? "h2" : "h3", { className: "cn-role-title" }, role.displayName),
              role.level ? h("span", { style: S.pill }, role.level) : null
            ),
            h("div", { style: { ...S.meta, fontFamily: MONO, fontSize: 11 } }, role.id + (role.version ? ` \xB7 v${role.version}` : ""))
          ),
          role.summary ? h("div", { className: "cn-role-desc" }, role.summary) : null,
          role.canHandoffTo?.length ? h("div", { className: "cn-role-footer", title: role.canHandoffTo.map((id) => roleNames.get(id) || id).join("\u3001") }, `\u4EA4\u63A5\u7ED9 ${role.canHandoffTo.slice(0, 3).map((id) => roleNames.get(id) || id).join("\u3001")}${role.canHandoffTo.length > 3 ? ` \u7B49 ${role.canHandoffTo.length} \u4E2A\u5C97\u4F4D` : ""}`) : null
        );
        return h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 24 } },
          lead ? roleCard(lead) : null,
          specialists.length ? h(
            "section",
            { "aria-label": "\u4E13\u5BB6\u5C97\u4F4D" },
            h(
              "div",
              { className: "cn-section-head", style: { alignItems: "center", marginBottom: 14 } },
              h("h2", { style: S.cardTitle }, "\u4E13\u5BB6\u5C97\u4F4D"),
              h("span", { style: S.pill }, `${specialists.length} \u4E2A\u5C97\u4F4D`)
            ),
            h("div", { style: S.grid }, specialists.map(roleCard))
          ) : null
        );
      }
      function ChatTab({ state, sessionId, onPick, tick }) {
        const [chat, setChat] = useState({ sessionId: "", messages: [], hasMore: null });
        const messages = chat.sessionId === sessionId ? chat.messages : [];
        const hasMore = chat.sessionId === sessionId ? chat.hasMore : null;
        const [error, setError] = useState("");
        const [loading, setLoading] = useState(false);
        const [attempt, setAttempt] = useState(0);
        const [query, setQuery] = useState("");
        const [applied, setApplied] = useState("");
        const [offset, setOffset] = useState(0);
        const list = useSessionList({ q: applied, offset, limit: SESSIONS_PAGE, withUsage: false, state });
        const rows = list.rows;
        const [loadingOlder, setLoadingOlder] = useState(false);
        const streamRef = useRef(null);
        const followLatestRef = useRef(true);
        const [atLatest, setAtLatest] = useState(true);
        const pendingScroll = useRef(null);
        const aliveRef = useRef(true);
        const genRef = useRef(0);
        useEffect(() => {
          aliveRef.current = true;
          return () => {
            aliveRef.current = false;
          };
        }, []);
        useEffect(() => {
          followLatestRef.current = true;
          setAtLatest(true);
        }, [sessionId]);
        useEffect(() => {
          genRef.current += 1;
          setLoadingOlder(false);
          pendingScroll.current = null;
          setError("");
          if (!sessionId) {
            setChat({ sessionId: "", messages: [], hasMore: null });
            setLoading(false);
            return;
          }
          let alive = true;
          setLoading(true);
          callRpc("chat", { sessionId, limit: CHAT_PAGE }).then((result) => {
            if (!alive) return;
            setLoading(false);
            if (result?.ok) {
              const latest = result.value?.messages ?? [];
              const more = result.value?.hasMore === true ? true : result.value?.hasMore === false ? false : null;
              setChat((prev) => {
                if (prev.sessionId !== sessionId || !prev.messages.length) return { sessionId, messages: latest, hasMore: more };
                const incoming = new Map(latest.map((message) => [message.seq, message]));
                if (latest.length && !prev.messages.some((message) => incoming.has(message.seq))) return { sessionId, messages: latest, hasMore: more };
                const merged = prev.messages.map((message) => {
                  const updated = incoming.get(message.seq) ?? message;
                  incoming.delete(message.seq);
                  return updated;
                });
                merged.push(...incoming.values());
                const capacity = Math.max(CHAT_PAGE, prev.messages.length);
                const kept = merged.length > capacity ? merged.slice(-capacity) : merged;
                return { sessionId, messages: kept, hasMore: kept.length < merged.length ? true : prev.hasMore ?? more };
              });
            } else {
              setError(result?.error?.message ?? "\u8BFB\u53D6\u5931\u8D25");
            }
          }).catch((err) => {
            if (!alive) return;
            setLoading(false);
            setError(String(err?.message ?? err) || "\u8BFB\u53D6\u6D88\u606F\u5931\u8D25");
          });
          return () => {
            alive = false;
          };
        }, [sessionId, attempt, tick]);
        const loadOlder = useCallback(() => {
          const seqs = messages.map((message) => Number(message.seq)).filter((value) => Number.isFinite(value));
          if (!seqs.length) return;
          const before = Math.min(...seqs);
          const sid = sessionId;
          const gen = genRef.current;
          setError("");
          setLoadingOlder(true);
          callRpc("chat", { sessionId: sid, limit: CHAT_PAGE, before }).then((result) => {
            if (!aliveRef.current || gen !== genRef.current) return;
            setLoadingOlder(false);
            if (!result?.ok) {
              setError(result?.error?.message ?? "\u8BFB\u53D6\u66F4\u65E9\u6D88\u606F\u5931\u8D25");
              return;
            }
            const older = result.value?.messages ?? [];
            const seen = new Set(messages.map((message) => message.seq));
            const fresh = older.filter((message) => !seen.has(message.seq));
            const el = streamRef.current;
            pendingScroll.current = fresh.length && el ? el.scrollHeight - el.scrollTop : null;
            setChat((prev) => ({ ...prev, messages: fresh.length ? [...fresh, ...prev.messages] : prev.messages, hasMore: result.value?.hasMore === true ? true : result.value?.hasMore === false ? false : null }));
          }).catch((err) => {
            if (!aliveRef.current || gen !== genRef.current) return;
            setLoadingOlder(false);
            setError(String(err?.message ?? err) || "\u8BFB\u53D6\u66F4\u65E9\u6D88\u606F\u5931\u8D25");
          });
        }, [messages, sessionId]);
        useEffect(() => {
          const keep = pendingScroll.current;
          pendingScroll.current = null;
          const el = streamRef.current;
          if (!el) return;
          if (keep != null) el.scrollTop = el.scrollHeight - keep;
          else if (followLatestRef.current) el.scrollTop = el.scrollHeight;
        }, [messages]);
        useEffect(() => {
          const timer = setTimeout(() => {
            setApplied(query);
            setOffset(0);
          }, 300);
          return () => clearTimeout(timer);
        }, [query]);
        const currentSession = rows.find((row) => row.id === sessionId) ?? state?.sessions?.find((row) => row.id === sessionId);
        return h(
          "div",
          { style: S.split, className: "cn-split" },
          h(
            "div",
            { className: "cn-session-pane", style: { width: 240, flexShrink: 0, display: "flex", flexDirection: "column", gap: 8, minHeight: 0, minWidth: 0 } },
            h("label", { className: "cn-field-label", htmlFor: "cn-session-search" }, "\u641C\u7D22\u4F1A\u8BDD"),
            h("input", {
              id: "cn-session-search",
              type: "search",
              "aria-label": "\u641C\u7D22\u4F1A\u8BDD",
              placeholder: "\u6309\u6807\u9898\u3001\u9879\u76EE\u6216\u4F1A\u8BDD ID \u641C\u7D22",
              value: query,
              onChange: (event) => setQuery(event.target.value),
              style: S.input
            }),
            h(SessionsNotice, { degraded: list.degraded, reason: list.reason }),
            h(
              "div",
              { className: "cn-session-list", style: { ...S.list, width: "auto", flex: 1, minHeight: 0 } },
              // 首屏还没回来时显示加载中，避免把「还没回来」说成「没有会话」。
              list.loading && rows.length === 0 ? h("div", { style: S.empty }, "\u52A0\u8F7D\u4E2D\u2026") : rows.length === 0 ? h("div", { style: S.empty }, applied ? "\u6CA1\u6709\u5339\u914D\u7684\u4F1A\u8BDD" : "\u6CA1\u6709\u4F1A\u8BDD") : rows.map(
                (session) => h(
                  "button",
                  {
                    key: session.id,
                    style: session.id === sessionId ? { ...S.item, ...S.itemOn } : S.item,
                    onClick: () => onPick(session.id),
                    title: session.id,
                    "aria-pressed": session.id === sessionId
                  },
                  h(
                    "div",
                    { style: { fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } },
                    sessionName(session),
                    h(FormatBadge, { row: session })
                  ),
                  h("div", { style: { ...S.meta, fontFamily: MONO } }, fmtTime(session.updatedAt) + (session.preset ? ` \xB7 ${session.preset}` : ""))
                )
              )
            ),
            h(PagerNode, {
              offset: list.offset,
              loaded: rows.length,
              total: list.total,
              limit: SESSIONS_PAGE,
              loading: list.loading,
              onJump: setOffset
            })
          ),
          h(
            "div",
            { className: "cn-chat-pane", style: { display: "flex", flexDirection: "column", gap: 10, flex: 1, minWidth: 0, minHeight: 0 } },
            h(
              "div",
              { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" } },
              h(
                "div",
                { style: { minWidth: 0, overflowWrap: "anywhere" } },
                h("div", { style: S.cardTitle, title: sessionId }, sessionId ? sessionName(currentSession ?? { id: sessionId }) : "\u7FA4\u804A\u56DE\u653E"),
                h("div", { style: S.meta, role: "status" }, `${messages.length ? `\u5DF2\u52A0\u8F7D ${messages.length} \u6761\u6D88\u606F \xB7 ` : ""}${loading ? "\u66F4\u65B0\u4E2D\u2026" : "\u6BCF 8 \u79D2\u81EA\u52A8\u66F4\u65B0"}`)
              ),
              messages.length && !atLatest ? h("button", { style: S.btn, onClick: () => {
                followLatestRef.current = true;
                setAtLatest(true);
                const el = streamRef.current;
                if (el) el.scrollTop = el.scrollHeight;
              } }, "\u56DE\u5230\u6700\u65B0") : null
            ),
            h(
              "div",
              { style: S.stream, className: "cn-stream", ref: streamRef, role: "region", "aria-label": "\u4F1A\u8BDD\u6D88\u606F", tabIndex: 0, onScroll: (event) => {
                const el = event.currentTarget;
                const latest = el.scrollHeight - el.clientHeight - el.scrollTop <= 48;
                followLatestRef.current = latest;
                setAtLatest(latest);
              } },
              // 只在 Host 明确给过 hasMore 时才出现：旧版 Host 没这个字段，硬显示会是个永远点不动的按钮。
              messages.length && hasMore !== null ? hasMore ? h(
                "button",
                { style: { ...S.btn, alignSelf: "center", flexShrink: 0 }, disabled: loadingOlder || loading, onClick: loadOlder, "aria-label": "\u52A0\u8F7D\u66F4\u65E9\u7684\u6D88\u606F" },
                loadingOlder ? "\u52A0\u8F7D\u4E2D\u2026" : "\u52A0\u8F7D\u66F4\u65E9"
              ) : h("div", { style: S.meta, "aria-live": "polite" }, "\u5DF2\u5230\u6700\u65E9") : null,
              error ? h(
                "div",
                { style: S.error, role: "alert" },
                error,
                messages.length ? "\uFF08\u4FDD\u7559\u4E0A\u6B21\u8BFB\u53D6\u7684\u6D88\u606F\uFF09" : "",
                " ",
                h("button", { style: { ...S.btn, padding: "4px 8px", marginLeft: 4 }, onClick: () => setAttempt((value) => value + 1) }, "\u91CD\u8BD5")
              ) : null,
              loading && !messages.length ? h("div", { style: S.emptyInline, role: "status" }, "\u8BFB\u53D6\u4F1A\u8BDD\u65E5\u5FD7\u2026") : null,
              !loading && !error && messages.length === 0 ? h("div", { style: S.emptyInline }, sessionId ? "\u8FD9\u4E2A\u4F1A\u8BDD\u8FD8\u6CA1\u6709\u53EF\u56DE\u653E\u7684\u5BF9\u8BDD" : "\u8BF7\u5148\u9009\u62E9\u4F1A\u8BDD\uFF0C\u67E5\u770B\u5BF9\u8BDD\u8BB0\u5F55\u3002") : null,
              messages.map(
                (message) => h(
                  "div",
                  { key: message.seq, style: S.msg },
                  h(
                    "div",
                    { style: S.msgHead },
                    message.role === "user" ? "\u7528\u6237" : `${message.provider || ""}${message.provider && message.model ? "/" : ""}${message.model || "assistant"}`,
                    " \xB7 ",
                    fmtTime(message.time)
                  ),
                  h("div", { style: S.bubble }, message.text)
                )
              )
            )
          )
        );
      }
      function TasksTab({ state, sessionId, onPick, tick }) {
        const [snapshot, setSnapshot] = useState(null);
        const data = snapshot?.sessionId === sessionId ? snapshot.value : null;
        const [error, setError] = useState("");
        const [loading, setLoading] = useState(false);
        const [attempt, setAttempt] = useState(0);
        useEffect(() => {
          if (!sessionId) {
            setSnapshot(null);
            setLoading(false);
            setError("");
            return;
          }
          let alive = true;
          setLoading(true);
          setError("");
          callRpc("tasks", { sessionId }).then((result) => {
            if (!alive) return;
            setLoading(false);
            if (result?.ok) setSnapshot({ sessionId, value: result.value });
            else {
              setError(result?.error?.message ?? "\u8BFB\u53D6\u5931\u8D25");
            }
          }).catch((err) => {
            if (!alive) return;
            setLoading(false);
            setError(String(err?.message ?? err) || "\u8BFB\u53D6\u4EFB\u52A1\u5931\u8D25");
          });
          return () => {
            alive = false;
          };
        }, [sessionId, attempt, tick]);
        const [offset, setOffset] = useState(0);
        const list = useSessionList({ offset, limit: SESSIONS_PAGE, withUsage: true, state });
        const sessions = list.rows;
        const teammates = data?.teammates ?? [];
        const activeMembers = teammates.filter((member) => member.phase === "active").length;
        return h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 12, minHeight: 0, flex: 1 } },
          h(
            "div",
            { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
            h("label", { style: S.meta, htmlFor: "cn-task-session" }, "\u4F1A\u8BDD"),
            h(
              "select",
              {
                style: { ...S.select, padding: "5px 10px" },
                id: "cn-task-session",
                "aria-label": "\u9009\u62E9\u4F1A\u8BDD",
                value: sessionId || "",
                onChange: (event) => onPick(event.target.value)
              },
              h("option", { value: "", style: OPTION_STYLE }, "\u9009\u62E9\u4F1A\u8BDD"),
              // 选中的会话可能不在当前页（或没有用量记录）：补一条占位 option，否则下拉会显示空白。
              sessionId && !sessions.some((session) => session.id === sessionId) ? h("option", { value: sessionId, style: OPTION_STYLE }, shortSession(sessionId)) : null,
              sessions.map(
                (session) => h("option", { key: session.id, value: session.id, style: OPTION_STYLE }, sessionLabel(session))
              )
            ),
            teammates.length ? h("span", { style: S.tag }, `\u56E2\u961F\u6210\u5458 ${teammates.length}${activeMembers ? `\uFF08\u6D3B\u8DC3 ${activeMembers}\uFF09` : ""}`) : null
          ),
          h(SessionsNotice, { degraded: list.degraded, reason: list.reason }),
          h(PagerNode, {
            offset: list.offset,
            loaded: sessions.length,
            total: list.total,
            limit: SESSIONS_PAGE,
            loading: list.loading,
            onJump: setOffset
          }),
          h("div", { style: S.notice }, "\u5168\u90E8\u53D6\u81EA\u8BE5\u4F1A\u8BDD\u65E5\u5FD7\uFF1A\u5F85\u529E\u6765\u81EA todo/write \u5FEB\u7167\uFF0C\u56E2\u961F\u4EFB\u52A1\u6765\u81EA team/task \u6743\u5A01\u5FEB\u7167\uFF08\u542B\u72B6\u6001\uFF09\uFF0C\u6210\u5458\u5B58\u6D3B\u72B6\u6001\u6765\u81EA team/member\u3002\u65E9\u671F\u6CA1\u6709\u8FD9\u4E9B\u4E8B\u4EF6\u7684\u4F1A\u8BDD\uFF0C\u624D\u9000\u56DE\u6309\u5DE5\u5177\u8C03\u7528\u63A8\u65AD\u2014\u2014\u90A3\u79CD\u91CD\u5EFA\u6CA1\u6709\u72B6\u6001\u3002"),
          error ? h(
            "div",
            { style: S.error, role: "alert" },
            error,
            data ? "\uFF08\u4FDD\u7559\u4E0A\u6B21\u8BFB\u53D6\u7684\u4EFB\u52A1\uFF09" : "",
            " ",
            h("button", { style: { ...S.btn, padding: "4px 8px", marginLeft: 4 }, onClick: () => setAttempt((value) => value + 1) }, "\u91CD\u8BD5")
          ) : null,
          loading ? h("div", { style: S.emptyInline, role: "status" }, data ? "\u66F4\u65B0\u4EFB\u52A1\u4E2D\u2026" : "\u8BFB\u53D6\u4E2D\u2026") : null,
          !sessionId ? h("div", { style: S.emptyInline }, "\u8BF7\u5148\u9009\u62E9\u4F1A\u8BDD\uFF0C\u67E5\u770B\u5F85\u529E\u4E0E\u56E2\u961F\u4EFB\u52A1\u3002") : null,
          data && data.todos.length ? h(
            "div",
            null,
            h("div", { style: { ...S.cardTitle, marginBottom: 6 } }, `\u5F53\u524D\u5F85\u529E\uFF08${data.todos.length}\uFF09`),
            h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 4 } },
              data.todos.map(
                (todo, index) => h(
                  "div",
                  { key: index, style: { display: "flex", gap: 10, fontSize: 12.5, lineHeight: 1.6 } },
                  h(
                    "span",
                    { style: { ...S.num, minWidth: 52, color: MUTED, flexShrink: 0 } },
                    statusText(todo.status)
                  ),
                  h(
                    "span",
                    {
                      style: {
                        opacity: todo.status === "completed" ? 0.55 : 1,
                        textDecoration: todo.status === "completed" ? "line-through" : "none"
                      }
                    },
                    todo.content
                  )
                )
              )
            )
          ) : null,
          data && data.tasks.length ? h(
            "div",
            null,
            h("div", { style: { ...S.cardTitle, marginBottom: 6 } }, tasksTitle(data.tasks)),
            h(
              DataTable,
              { label: "\u56E2\u961F\u4EFB\u52A1" },
              h("thead", null, h("tr", null, ["\u4EFB\u52A1", "\u72B6\u6001", "\u5F52\u5C5E", "\u4E0A\u6E38", "\u521B\u5EFA\u65F6\u95F4"].map((t) => h("th", { key: t, style: S.th }, t)))),
              h(
                "tbody",
                null,
                orderedTasks(data.tasks).map(
                  (task, index) => h(
                    "tr",
                    { key: `${task.seq}-${index}` },
                    h(
                      "td",
                      { style: S.td },
                      h("div", { style: { fontWeight: 600 } }, task.subject),
                      task.description ? h("div", { style: S.meta }, task.description.slice(0, 160)) : null
                    ),
                    h(
                      "td",
                      { style: { ...S.td, ...S.num, opacity: task.status === "completed" ? 0.55 : 1 } },
                      statusText(task.status)
                    ),
                    h(
                      "td",
                      { style: { ...S.td, ...S.num, fontWeight: task.stage === "review" ? 600 : 400 } },
                      stageText(task) || "-"
                    ),
                    h("td", { style: { ...S.td, ...S.num } }, Array.isArray(task.blockedBy) && task.blockedBy.length ? task.blockedBy.join(", ") : "-"),
                    h("td", { style: { ...S.td, ...S.num } }, fmtTime(task.at))
                  )
                )
              )
            )
          ) : data && !data.todos.length ? h("div", { style: S.emptyInline }, "\u8BE5\u4F1A\u8BDD\u6CA1\u6709\u5F85\u529E\u6216\u56E2\u961F\u4EFB\u52A1\u8BB0\u5F55") : null,
          data && data.actions.length ? h(
            "div",
            null,
            h("div", { style: { ...S.cardTitle, marginBottom: 6 } }, "\u534F\u540C\u52A8\u4F5C\u6D41\u6C34"),
            h(
              DataTable,
              { label: "\u534F\u540C\u52A8\u4F5C\u6D41\u6C34" },
              h("thead", null, h("tr", null, ["\u65F6\u95F4", "\u52A8\u4F5C", "\u76EE\u6807", "\u6458\u8981"].map((t) => h("th", { key: t, style: S.th }, t)))),
              h(
                "tbody",
                null,
                data.actions.slice().reverse().map(
                  (action, index) => h(
                    "tr",
                    { key: `${action.seq}-${index}` },
                    h("td", { style: { ...S.td, ...S.num } }, fmtTime(action.time)),
                    h("td", { style: { ...S.td, ...S.num } }, action.name),
                    h("td", { style: { ...S.td, ...S.num } }, action.target || "-"),
                    h("td", { style: S.td }, action.summary || "-")
                  )
                )
              )
            )
          ) : null
        );
      }
      function CacheTab({ state }) {
        const [offset, setOffset] = useState(0);
        const list = useSessionList({ offset, limit: SESSIONS_PAGE, withUsage: true, state });
        const sessions = list.rows.filter((session) => session && session.usage);
        return h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 12 } },
          h("div", { style: S.notice }, "\u6570\u636E\u6765\u81EA dsh-cost-meter \u8D26\u672C\uFF08cacheRead / cacheWrite \u4E3A provider \u4E0A\u62A5\u7684\u7F13\u5B58\u8BFB\u5199 token\uFF09\u3002"),
          state && !state.ledgerFound ? h("div", { style: S.notice }, "\u672A\u627E\u5230 cost-meter \u8D26\u672C\uFF0C\u7F13\u5B58\u6570\u636E\u4E3A\u7A7A\u3002") : null,
          h(SessionsNotice, { degraded: list.degraded, reason: list.reason }),
          list.loading && sessions.length === 0 ? h("div", { style: S.empty }, "\u52A0\u8F7D\u4E2D\u2026") : sessions.length === 0 ? h("div", { style: S.empty }, "\u8FD8\u6CA1\u6709\u7F13\u5B58\u8BB0\u5F55") : h(
            DataTable,
            { label: "\u4F1A\u8BDD\u7F13\u5B58\u660E\u7EC6" },
            h("thead", null, h("tr", null, ["\u4F1A\u8BDD", "\u7F13\u5B58\u8BFB", "\u7F13\u5B58\u5199", "\u547D\u4E2D\u7387", "\u8C03\u7528"].map((t) => h("th", { key: t, style: S.th }, t)))),
            h(
              "tbody",
              null,
              sessions.map((session) => {
                const u = session.usage;
                const hit = fmtPct(u.cacheRead, u.cacheRead + u.input);
                return h(
                  "tr",
                  { key: session.id },
                  h(
                    "td",
                    { style: S.td },
                    h("div", { style: { fontWeight: 600 } }, sessionName(session)),
                    h("div", { style: { ...S.meta, fontFamily: MONO } }, shortSession(session.id))
                  ),
                  h("td", { style: { ...S.td, ...S.num }, title: String(u.cacheRead) }, fmtNum(u.cacheRead)),
                  h("td", { style: { ...S.td, ...S.num }, title: String(u.cacheWrite) }, fmtNum(u.cacheWrite)),
                  h(
                    "td",
                    { style: S.td },
                    h("div", { style: S.num }, hit),
                    h("div", { style: S.bar }, h("div", { style: { ...S.barFill, width: `${Math.min(100, u.cacheRead + u.input ? u.cacheRead / (u.cacheRead + u.input) * 100 : 0)}%` } }))
                  ),
                  h("td", { style: { ...S.td, ...S.num } }, fmtNum(u.calls))
                );
              })
            )
          ),
          h(PagerNode, {
            offset: list.offset,
            loaded: sessions.length,
            total: list.total,
            limit: SESSIONS_PAGE,
            loading: list.loading,
            onJump: setOffset
          })
        );
      }
      function UsageTab({ state }) {
        const [offset, setOffset] = useState(0);
        const list = useSessionList({ offset, limit: SESSIONS_PAGE, withUsage: true, state });
        const sessions = list.rows.filter((session) => session && session.usage);
        const trend = state?.trend ?? [];
        const byModel = Array.isArray(state?.byProviderModel) ? state.byProviderModel : [];
        const peak = Math.max(1, ...trend.map((day) => (Number(day.input) || 0) + (Number(day.output) || 0)));
        const missingDays = trend.filter((day) => day.missing === true).length;
        return h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 14 } },
          h(
            "div",
            { style: S.stat },
            [
              ["\u8F93\u5165 token", fmtNum(state?.totals?.input)],
              ["\u8F93\u51FA token", fmtNum(state?.totals?.output)],
              ["\u7F13\u5B58\u8BFB", fmtNum(state?.totals?.cacheRead)],
              ["\u8C03\u7528\u6B21\u6570", fmtNum(state?.totals?.calls)],
              // 总计花费是账本原币种（USD）；账本只给这一列，没有逐币种换算值，所以走 fmtCost 统一带单位。
              ["\u82B1\u8D39", fmtCost(state?.totals, state?.currency)]
            ].map(
              ([label, text]) => h("div", { key: label, style: S.statBox }, h("div", { style: S.statLabel }, label), h("div", { style: S.statValue }, text))
            )
          ),
          h("div", { style: S.notice }, "\u6570\u636E\u6765\u81EA dsh-cost-meter \u8D26\u672C\uFF0C\u6309\u4F1A\u8BDD\u805A\u5408\uFF1B\u53EA\u5C55\u793A\u5DF2\u6709\u8BB0\u5F55\uFF0C\u4E0D\u4F30\u7B97\u3002"),
          h(SessionsNotice, { degraded: list.degraded, reason: list.reason }),
          trend.length ? h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 6 } },
            h("div", { style: S.cardTitle }, "\u8FD1 30 \u5929\u8F93\u5165+\u8F93\u51FA"),
            h(
              "div",
              {
                role: "img",
                "aria-label": `\u8FD1 30 \u5929\u8F93\u5165\u4E0E\u8F93\u51FA\u67F1\u72B6\u56FE\uFF0C\u5171 ${trend.length} \u5929\uFF0C\u5355\u65E5\u5CF0\u503C ${fmtNum(peak)}${missingDays ? `\uFF0C\u5176\u4E2D ${missingDays} \u5929\u65E0\u8BB0\u5F55` : ""}`,
                style: { display: "flex", alignItems: "flex-end", gap: 3, height: 90, borderBottom: `1px solid ${EDGE}`, paddingBottom: 2 }
              },
              trend.map((day) => {
                if (day.missing === true) {
                  return h("div", {
                    key: day.date,
                    title: "\u65E0\u8BB0\u5F55",
                    "aria-label": `${day.date} \u65E0\u8BB0\u5F55`,
                    style: { flex: 1, minWidth: 3, height: 0, borderTop: `1px dashed ${MUTED}` }
                  });
                }
                return h("div", {
                  key: day.date,
                  title: `${day.date}\uFF1A${fmtNum(day.input)} \u5165 / ${fmtNum(day.output)} \u51FA / ${day.calls} \u6B21`,
                  style: {
                    flex: 1,
                    minWidth: 3,
                    height: `${Math.max(2, ((Number(day.input) || 0) + (Number(day.output) || 0)) / peak * 100)}%`,
                    background: ACCENT,
                    opacity: 0.72,
                    borderRadius: "2px 2px 0 0"
                  }
                });
              })
            )
          ) : null,
          list.loading && sessions.length === 0 ? h("div", { style: S.empty }, "\u52A0\u8F7D\u4E2D\u2026") : sessions.length === 0 ? h("div", { style: S.empty }, "\u8FD8\u6CA1\u6709\u7528\u91CF\u8BB0\u5F55") : h(
            DataTable,
            { label: "\u4F1A\u8BDD\u7528\u91CF\u660E\u7EC6" },
            h("thead", null, h("tr", null, ["\u4F1A\u8BDD", "\u8F93\u5165", "\u8F93\u51FA", "\u63A8\u7406", "\u7F13\u5B58\u8BFB", "\u8C03\u7528", "\u82B1\u8D39"].map((t) => h("th", { key: t, style: S.th }, t)))),
            h(
              "tbody",
              null,
              sessions.map(
                (session) => h(
                  "tr",
                  { key: session.id },
                  h(
                    "td",
                    { style: S.td },
                    h("div", { style: { fontWeight: 600 } }, sessionName(session)),
                    h("div", { style: { ...S.meta, fontFamily: MONO } }, `${shortSession(session.id)} \xB7 ${session.preset || "default"}`)
                  ),
                  h("td", { style: { ...S.td, ...S.num }, title: String(session.usage.input) }, fmtNum(session.usage.input)),
                  h("td", { style: { ...S.td, ...S.num }, title: String(session.usage.output) }, fmtNum(session.usage.output)),
                  h("td", { style: { ...S.td, ...S.num } }, fmtNum(session.usage.reasoning)),
                  h("td", { style: { ...S.td, ...S.num } }, fmtNum(session.usage.cacheRead)),
                  h("td", { style: { ...S.td, ...S.num } }, fmtNum(session.usage.calls)),
                  h("td", { style: { ...S.td, ...S.num } }, fmtCost(session.usage, state?.currency))
                )
              )
            )
          ),
          h(PagerNode, {
            offset: list.offset,
            loaded: sessions.length,
            total: list.total,
            limit: SESSIONS_PAGE,
            loading: list.loading,
            onJump: setOffset
          }),
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 6 } },
            h("div", { style: S.cardTitle }, `\u6309\u6A21\u578B\u82B1\u8D39\uFF08${byModel.length}\uFF09`),
            byModel.length === 0 ? h("div", { style: S.empty }, "\u8FD8\u6CA1\u6709\u6309\u6A21\u578B\u7684\u7528\u91CF\u8BB0\u5F55") : h(
              DataTable,
              { label: "\u6A21\u578B\u7528\u91CF\u660E\u7EC6" },
              h(
                "thead",
                null,
                h(
                  "tr",
                  null,
                  ["\u6A21\u578B", "calls", "input", "output", "cacheRead", state?.currency === "CNY" ? "\u82B1\u8D39\uFF08CNY\uFF09" : "\u82B1\u8D39\uFF08USD\uFF09"].map(
                    (t) => h("th", { key: t, style: S.th }, t)
                  )
                )
              ),
              h(
                "tbody",
                null,
                byModel.map(
                  (row, index) => h(
                    "tr",
                    { key: row?.key || `${row?.provider || ""}/${row?.model || ""}/${index}` },
                    h(
                      "td",
                      { style: S.td },
                      h("div", { style: { fontWeight: 600 } }, row?.model || row?.key || "\u672A\u77E5\u6A21\u578B"),
                      row?.provider ? h("div", { style: { ...S.meta, fontFamily: MONO } }, row.provider) : null
                    ),
                    h("td", { style: { ...S.td, ...S.num } }, fmtNum(row?.calls)),
                    h("td", { style: { ...S.td, ...S.num } }, fmtNum(row?.input)),
                    h("td", { style: { ...S.td, ...S.num } }, fmtNum(row?.output)),
                    h("td", { style: { ...S.td, ...S.num } }, fmtNum(row?.cacheRead)),
                    h("td", { style: { ...S.td, ...S.num } }, fmtCost(row, state?.currency))
                  )
                )
              )
            ),
            h("div", { style: S.meta }, "\u8D26\u672C\u57FA\u51C6 USD\uFF1BHost \u7ED9\u51FA costCny \u65F6\u6309\u4EBA\u6C11\u5E01\u663E\u793A\u3002")
          )
        );
      }
      function Panel() {
        const panelRef = useRef(null);
        const navigationRef = useRef(null);
        const scheme = useHostScheme(panelRef);
        injectCnStyles();
        const [tab, setTab] = useState("team");
        const [state, setState] = useState(null);
        const [sessionId, setSessionId] = useState("");
        const [error, setError] = useState("");
        const [loading, setLoading] = useState(true);
        const [tick, setTick] = useState(0);
        const requestRef = useRef(0);
        const pendingRef = useRef(null);
        const pickSession = useCallback((id) => {
          if (id === sessionId) return;
          requestRef.current += 1;
          setSessionId(id);
          setState((current) => current ? { ...current, autonomy: null } : current);
        }, [sessionId]);
        const refresh = useCallback(() => {
          if (pendingRef.current?.request === requestRef.current) return pendingRef.current.promise;
          const request = ++requestRef.current;
          setLoading(true);
          setError("");
          const promise = callRpc("state", { sessionId }).then((result) => {
            if (request !== requestRef.current) return;
            setLoading(false);
            if (result?.ok) {
              const value = result.value ?? {};
              setState(value);
              if (!sessionId && value.sessions?.[0]?.id) pickSession(value.sessions[0].id);
              setTick((current) => current + 1);
            } else {
              setError(result?.error?.message ?? "\u8BFB\u53D6\u5931\u8D25");
            }
          }).catch((err) => {
            if (request !== requestRef.current) return;
            setLoading(false);
            setError(String(err?.message ?? err) || "\u65E0\u6CD5\u8FDE\u63A5\u63D2\u4EF6");
          }).finally(() => {
            if (pendingRef.current?.request === request) pendingRef.current = null;
          });
          pendingRef.current = { request, promise };
          return promise;
        }, [sessionId, pickSession]);
        const [env, setEnv] = useState(null);
        const [envBusy, setEnvBusy] = useState("");
        const [envNote, setEnvNote] = useState("");
        const loadEnv = useCallback(() => {
          return callRpc("setup", {}).then((result) => {
            if (result?.ok) setEnv(result.value ?? null);
            else setEnvNote(result?.error?.message ?? "\u73AF\u5883\u68C0\u6D4B\u5931\u8D25");
          }).catch((err) => {
            setEnvNote(String(err?.message ?? err) || "\u73AF\u5883\u68C0\u6D4B\u5931\u8D25");
          });
        }, []);
        const install = useCallback(
          (target) => {
            setEnvBusy(target);
            setEnvNote("");
            callRpc("install", { target }).then((result) => {
              setEnvBusy("");
              if (result?.ok) {
                setEnvNote(target === "mcp" ? "\u5DF2\u6CE8\u518C MCP\uFF0C\u91CD\u542F DSH \u540E\u751F\u6548" : "\u5DF2\u88C5 Blender addon");
                loadEnv();
              } else {
                setEnvNote(result?.error?.message ?? "\u5B89\u88C5\u5931\u8D25");
              }
            }).catch((err) => {
              setEnvBusy("");
              setEnvNote(String(err?.message ?? err) || "\u5B89\u88C5\u5931\u8D25");
            });
          },
          [loadEnv]
        );
        useEffect(() => {
          refresh();
          const timer = setInterval(() => {
            if (document.visibilityState !== "hidden") refresh();
          }, 8e3);
          return () => {
            requestRef.current += 1;
            clearInterval(timer);
          };
        }, [refresh]);
        useEffect(() => {
          loadEnv();
        }, [loadEnv]);
        useEffect(() => {
          const panel = panelRef.current;
          const navigation = navigationRef.current;
          if (!panel || !navigation) return;
          const measure = () => navigation.setAttribute("aria-orientation", panel.clientWidth <= 760 ? "horizontal" : "vertical");
          measure();
          if (typeof ResizeObserver !== "function") return;
          const observer = new ResizeObserver(measure);
          observer.observe(panel);
          return () => observer.disconnect();
        }, []);
        let content = h(TeamTab, { state, loading });
        if (tab === "chat") content = h(ChatTab, { state, sessionId, onPick: pickSession, tick });
        else if (tab === "tasks") content = h(TasksTab, { state, sessionId, onPick: pickSession, tick });
        else if (tab === "cache") content = h(CacheTab, { state });
        else if (tab === "usage") content = h(UsageTab, { state });
        const sessionTotal = state?.sessionsTotal ?? (state?.sessions ?? []).length;
        const environmentReady = env && env.skills?.items?.length > 0 && env.skills.items.every((row) => row.installed) && env.mcp?.registered && env.blender?.addons?.length > 0;
        const summary = state ? `${state.roles?.length ?? 0} \u5C97\u4F4D \xB7 ${sessionTotal} \u4F1A\u8BDD` : "\u591A\u89D2\u8272\u534F\u540C\u3001\u7FA4\u804A\u3001\u4EFB\u52A1\u4E0E\u5404 agent \u7528\u91CF";
        const activeTab = TABS.find((item) => item.id === tab);
        return h(
          "div",
          { style: { ...S.root, ...cnTokens(scheme), color: "var(--cn-text)", colorScheme: scheme, background: "var(--cn-canvas)" }, ref: panelRef, "data-cn": "" },
          h(
            "div",
            { className: "cn-shell" },
            h(
              "aside",
              { className: "cn-sidebar", "aria-label": "CodeNow \u5DE5\u4F5C\u53F0" },
              h(
                "div",
                { className: "cn-identity" },
                h("img", { className: "cn-brand", src: BRAND_LOGO, alt: "\u6781\u6E90\u79D1\u6280", width: 44, height: 44 }),
                h("div", null, h("div", { className: "cn-wordmark" }, "CodeNow"), h("div", { className: "cn-brand-caption" }, "\u534F\u540C\u5DE5\u4F5C\u53F0"))
              ),
              h(
                "nav",
                { style: S.tabs, className: "cn-tabs", ref: navigationRef, role: "tablist", "aria-label": "\u534F\u540C\u5DE5\u4F5C\u53F0\u5BFC\u822A" },
                TABS.map(
                  (item) => h(
                    "button",
                    {
                      key: item.id,
                      id: `cn-tab-${item.id}`,
                      className: "cn-tab",
                      role: "tab",
                      "aria-selected": item.id === tab,
                      "aria-controls": `cn-panel-${item.id}`,
                      tabIndex: item.id === tab ? 0 : -1,
                      style: item.id === tab ? { ...S.tab, ...S.tabOn } : S.tab,
                      onClick: () => setTab(item.id),
                      onKeyDown: (event) => {
                        const index = TABS.findIndex((entry) => entry.id === tab);
                        const next = { ArrowRight: (index + 1) % TABS.length, ArrowDown: (index + 1) % TABS.length, ArrowUp: (index + TABS.length - 1) % TABS.length, ArrowLeft: (index + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }[event.key];
                        if (next === void 0) return;
                        event.preventDefault();
                        setTab(TABS[next].id);
                        event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next]?.focus();
                      }
                    },
                    h(Icon, { path: item.icon }),
                    item.label
                  )
                )
              ),
              h("div", { className: "cn-sidebar-meta" }, summary, h("div", null, "\u9875\u9762\u53EF\u89C1\u65F6\u81EA\u52A8\u66F4\u65B0"))
            ),
            h(
              "main",
              { className: "cn-main" },
              h(
                "header",
                { style: S.header, className: "cn-header" },
                h("div", { style: { minWidth: 0 } }, h("h1", { style: S.title }, activeTab.title), h("div", { style: S.subtitle }, activeTab.description)),
                h(
                  "div",
                  { className: "cn-toolbar" },
                  h(
                    "div",
                    { className: "cn-field" },
                    h("label", { className: "cn-field-label", htmlFor: "cn-project-session" }, "\u9879\u76EE\u6240\u5C5E\u4F1A\u8BDD"),
                    h(
                      "select",
                      {
                        id: "cn-project-session",
                        value: sessionId,
                        onChange: (event) => pickSession(event.target.value),
                        style: S.select
                      },
                      !sessionId ? h("option", { value: "", style: OPTION_STYLE }, "\u9009\u62E9\u4F1A\u8BDD") : null,
                      sessionId && !(state?.sessions ?? []).some((row) => row.id === sessionId) ? h("option", { value: sessionId, style: OPTION_STYLE }, shortSession(sessionId)) : null,
                      (state?.sessions ?? []).map((row) => h("option", { key: row.id, value: row.id, style: OPTION_STYLE }, sessionLabel(row)))
                    )
                  ),
                  h("button", { style: { ...S.btn, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, minWidth: 92, flexShrink: 0 }, onClick: refresh, disabled: loading, "aria-busy": loading }, h(Icon, { path: "M20 7v5h-5M4 17v-5h5M6.1 7a7 7 0 0 1 11.6-2L20 8M4 16l2.3 3a7 7 0 0 0 11.6-2" }), loading ? "\u5237\u65B0\u4E2D\u2026" : "\u5237\u65B0")
                )
              ),
              h(
                "details",
                { className: "cn-environment" },
                h("summary", null, "\u8FD0\u884C\u73AF\u5883", h("span", { style: { marginLeft: "auto", color: env && !environmentReady ? "var(--cn-warning)" : void 0 }, role: "status" }, env ? environmentReady ? "\u73AF\u5883\u5DF2\u914D\u7F6E" : "\u6709\u5F85\u914D\u7F6E\u9879" : envNote || "\u68C0\u6D4B\u4E2D\u2026")),
                h(
                  "div",
                  { style: { ...S.envBar, margin: 0, padding: "0 0 14px", border: 0 }, className: "cn-env" },
                  ...env ? [
                    (() => {
                      const rows = env.skills?.items ?? [];
                      const skillsOk = rows.length > 0 && rows.every((row) => row.installed);
                      return h("span", { key: "skills", style: S.envItem, "data-cn-state": skillsOk ? "ready" : "missing" }, `\u6280\u80FD ${skillsOk ? "\u5DF2\u5185\u7F6E" : "\u7F3A\u5931"}`);
                    })(),
                    h("span", { key: "mcp", style: S.envItem, "data-cn-state": env.mcp?.registered ? "ready" : "missing" }, `MCP ${env.mcp?.registered ? "\u5DF2\u6CE8\u518C" : "\u672A\u6CE8\u518C"}`),
                    (() => {
                      const addons = env.blender?.addons ?? [];
                      return h("span", { key: "addon", style: S.envItem, "data-cn-state": addons.length > 0 ? "ready" : "missing" }, `Blender addon ${addons.length > 0 ? addons.join(" / ") : "\u672A\u88C5"}`);
                    })()
                  ] : [h("span", { key: "loading", style: S.envItem }, envNote || "\u68C0\u6D4B\u4E2D\u2026")],
                  env && envNote ? h("span", { style: S.envMissing }, envNote) : null,
                  env && !env.mcp?.registered ? h(
                    "button",
                    {
                      style: S.envBtn,
                      onClick: () => install("mcp"),
                      disabled: envBusy !== ""
                    },
                    envBusy === "mcp" ? "\u6CE8\u518C\u4E2D\u2026" : "\u88C5 MCP"
                  ) : null,
                  env && !(env.blender?.addons?.length > 0) ? h(
                    "button",
                    {
                      style: S.envBtn,
                      onClick: () => install("addon"),
                      disabled: envBusy !== ""
                    },
                    envBusy === "addon" ? "\u5B89\u88C5\u4E2D\u2026" : "\u88C5 Blender addon"
                  ) : null
                )
              ),
              (() => {
                const auto = state?.autonomy;
                if (!auto) return null;
                if (auto.problem || auto.reconciliationProblem) return h("div", { className: "cn-project-status", style: { ...S.envBar, ...S.envMissing } }, `\u9879\u76EE\u72B6\u6001\u6682\u4E0D\u53EF\u7528\uFF1A${auto.problem || auto.reconciliationProblem}`);
                if (!auto.project && !auto.stopped) return null;
                const project = auto.project;
                const tasks = project?.tasks ?? [];
                const open = (project?.questions ?? []).filter((row) => !row.answeredAt);
                const verified = tasks.filter((row) => row.status === "verified" && row.verification?.verdict === "pass" && row.verification.artifactStamp === row.artifactStamp);
                const working = tasks.filter((row) => row.status === "in_progress");
                const head = auto.stopped ? `\u81EA\u52A8\u63A5\u7EED\u5DF2\u505C\u6B62\uFF08${auto.stopped.reason || "\u65E0\u539F\u56E0"}\uFF09\xB7 \u9700\u8981\u7528\u6237\u660E\u786E\u8BF4\u6062\u590D` : `${project.deliveredAt ? "\u5DF2\u4EA4\u4ED8" : "\u76EE\u6807"}\uFF1A${project.objective}`;
                const tail = project ? [
                  `\u4EFB\u52A1 ${tasks.length}\uFF08\u8FDB\u884C\u4E2D ${working.length} / \u5DF2\u590D\u6838 ${verified.length}\uFF09`,
                  open.length > 0 ? `\u9700\u8981\u4F60\u5904\u7406 ${open.length} \u9879\uFF1A${open[0].question}` : "",
                  !project.deliveredAt && project.nextAction ? `\u4E0B\u4E00\u6B65\uFF1A${project.nextAction}` : "",
                  auto.deliveries?.unresolved?.length ? `\u63A5\u7EED\u5F85\u6838\u5BF9 ${auto.deliveries.unresolved.length} \u6761` : ""
                ].filter(Boolean).join(" \xB7 ") : "";
                return h("div", { className: "cn-project-status", style: open.length > 0 || auto.stopped ? { ...S.envBar, ...S.envMissing } : S.envBar }, head, tail ? h("span", null, tail) : null);
              })(),
              h("div", { style: S.body, className: "cn-body", role: "tabpanel", id: `cn-panel-${tab}`, "aria-labelledby": `cn-tab-${tab}`, tabIndex: 0 }, error ? h("div", { style: S.error, role: "alert" }, error) : null, content)
            )
          )
        );
      }
      return {
        inject: ["slots"],
        apply(ctx) {
          ctx.inject(["connection"], (inner) => {
            const connection = inner.get("connection");
            if (connection && connection.rpc && typeof connection.rpc.call === "function") {
              viaConnection = (channel, endpoint, payload) => connection.rpc.call(channel, endpoint, payload);
            }
          });
          ctx.slots.inject("main", () => ctx.slots.register({ name: "main", key: "codenow" }, Panel));
          ctx.slots.inject(
            "conversation.session.header.actions",
            () => ctx.slots.register(
              {
                name: "conversation.session.header.actions",
                id: "codenow-coord",
                order: 21,
                label: () => "AI \u56E2\u961F"
              },
              CoordHeaderAction
            )
          );
          ctx.slots.inject(
            "sidebar.panellist",
            () => ctx.slots.register(
              { name: "sidebar.panellist", id: "codenow", order: 6, label: () => "\u534F\u540C\u5DE5\u4F5C\u53F0" },
              SidebarEntry
            )
          );
        }
      };
    }
  });
})();
