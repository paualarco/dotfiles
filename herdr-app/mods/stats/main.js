// stats: a throwaway spike showing Claude Code usage, agents, machine and git stats.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, spaces, agents, panes, theme, appHome, window, setBadge, props, openOverlay } from "herdr";

const MONO = "JetBrains Mono";
const SPARK = "▁▂▃▄▅▆▇█";

function spark(values, width) {
  const vs = width ? values.slice(-width) : values;
  const max = Math.max(1, ...vs);
  return vs.map((v) => (v <= 0 ? " " : SPARK[Math.min(7, Math.floor((v / max) * 7.999))])).join("");
}

// Drawn bar chart: one bar per value, scaled to the largest; empty slots show as faint stubs.
function bars(t, values, { slots = values.length, h = 28, color, bar = 6, gap = 2, labels } = {}) {
  const max = Math.max(1, ...values);
  const cols = [];
  for (let i = 0; i < slots; i++) {
    const v = values[i] ?? 0;
    const height = v > 0 ? Math.max(2, Math.round((v / max) * h)) : 1;
    cols.push(v_flex().gap(2).items_center()
      .child(v_flex().h(h).justify_end().child(div().w(bar).h(height).rounded_sm().bg(v > 0 ? color : t.border)))
      .when(Boolean(labels), (el) => el.child(div().text_size(9).text_color(t.dim).child(labels[i] ?? ""))));
  }
  return h_flex().gap(gap).items_end().children(cols);
}

function usd(n) {
  if (n == null) return "–";
  return n >= 100 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`;
}

function meter(pct, cells = 20) {
  const n = Math.round((Math.max(0, Math.min(100, pct)) / 100) * cells);
  return "█".repeat(n) + "░".repeat(cells - n);
}

function fmt(n) {
  if (n == null) return "–";
  if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
  return String(n);
}

function ago(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
  return `${Math.floor(s / 86400)}d`;
}

function uptime(s) {
  if (!s) return "–";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : `${h}h ${m}m`;
}

export default class NerdStats extends View {
  init(_props, cx) {
    this.sys = {};
    this.cpuHist = [];
    this.claude = null;
    this.git = {};
    this.script = `${appHome()}/mods/stats/collect.py`;
    this.refreshSystem(cx);
    this.refreshClaude(cx);
    this.refreshGit(cx);
    cx.timer.every(5000, (cx) => this.visible() && this.refreshSystem(cx));
    cx.timer.every(60000, (cx) => this.visible() && this.refreshClaude(cx));
    cx.timer.every(30000, (cx) => this.visible() && this.refreshGit(cx));
    // Re-render once a minute so "since" times and the clock move.
    cx.timer.every(30000, (cx) => this.visible() && cx.notify());
  }

  visible() {
    return window()?.visible !== false;
  }

  async run(what) {
    const r = await exec("python3", ["-I", this.script, what], { timeout: 20000 });
    return JSON.parse(r.stdout);
  }

  refreshSystem(cx) {
    cx.spawn(async (cx) => {
      try {
        this.sys = await this.run("system");
        if (this.sys.cpu != null) this.cpuHist = [...this.cpuHist, this.sys.cpu].slice(-40);
      } catch (e) {
        this.sys = { error: String(e) };
      }
      cx.notify();
    });
  }

  refreshClaude(cx) {
    cx.spawn(async (cx) => {
      try {
        this.claude = await this.run("claude");
      } catch (e) {
        this.claude = { error: String(e) };
      }
      cx.notify();
    });
  }

  // Repos come from where each space's terminals are now (their live folder), deduped by repo root.
  refreshGit(cx) {
    cx.spawn(async (cx) => {
      const allPanes = panes();
      const next = {};
      for (const s of spaces()) {
        const tabIds = new Set(s.tabs.map((tb) => tb.id));
        const cwds = [...new Set(allPanes.filter((p) => tabIds.has(p.tab) && p.cwd).map((p) => p.cwd))];
        const repos = [];
        for (const cwd of cwds) {
          try {
            const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on: s.machine });
            if (top.code !== 0) continue;
            const root = top.stdout.trim();
            if (repos.some((r) => r.root === root)) continue;
            const [st, log, diff, br] = await Promise.all([
              exec("git", ["status", "--porcelain"], { cwd: root, on: s.machine }),
              exec("git", ["log", "--since=midnight", "--oneline"], { cwd: root, on: s.machine }),
              exec("git", ["diff", "HEAD", "--shortstat"], { cwd: root, on: s.machine }),
              exec("git", ["branch", "--show-current"], { cwd: root, on: s.machine }),
            ]);
            repos.push({
              root, name: root.split("/").pop(), branch: br.stdout.trim(),
              dirty: st.stdout.split("\n").filter(Boolean).length,
              commits: log.stdout.split("\n").filter(Boolean).length,
              ins: +((diff.stdout.match(/(\d+) insertion/) || [0, 0])[1]),
              del: +((diff.stdout.match(/(\d+) deletion/) || [0, 0])[1]),
            });
          } catch {}
        }
        next[s.id] = repos;
      }
      this.git = next;
      cx.notify();
    });
  }

  section(t, title, right, ...rows) {
    return v_flex().gap(4).px(14).py(10).border_b(1).border_color(t.border)
      .child(h_flex().justify_between().items_center()
        .child(div().text_size(10.5).font_semibold().text_color(t.accent).child(title))
        .child(div().text_size(10.5).text_color(t.dim).child(right ?? "")))
      .children(rows);
  }

  kv(t, k, v, color) {
    return h_flex().justify_between().items_center().text_size(12)
      .child(div().text_color(t.muted).child(k))
      .child(div().font_family(MONO).text_color(color ?? t.foreground).child(v));
  }

  mono(t, text, color, size = 12) {
    return div().font_family(MONO).text_size(size).whitespace_nowrap().text_color(color ?? t.foreground).child(text);
  }

  claudeSection(t) {
    const c = this.claude;
    if (!c) return this.section(t, "CLAUDE CODE", "loading…");
    if (c.error) return this.section(t, "CLAUDE CODE", "error", this.mono(t, c.error.slice(0, 80), t.blocked, 10));
    const d = c.today, b = c.last5h;
    const hourNow = new Date().getHours();
    return this.section(t, "CLAUDE CODE", `${d.sessions} sessions today`,
      h_flex().items_end().gap(6).pt(2)
        .child(div().font_family(MONO).text_size(26).font_semibold().text_color(t.foreground).child(fmt(d.output)))
        .child(div().text_size(11).text_color(t.muted).pb(4).child("output tokens today"))
        ,
      this.kv(t, "input · cache read", `${fmt(d.input)} · ${fmt(d.cache_read)}`),
      this.kv(t, "cache write", fmt(d.cache_write)),
      this.kv(t, "messages", String(d.messages)),
      this.kv(t, "last 5h output", fmt(b.output), t.ansi3 ?? t.accent),
      this.kv(t, "last 7 days output", `${fmt(c.week.output)} · ${c.week.sessions} sessions`),
      ...c.models_today.map(([m, n]) => this.kv(t, m.replace(/^claude-/, ""), fmt(n), t.muted)));
  }

  agentsSection(t) {
    const list = agents();
    const count = (s) => list.filter((a) => a.status === s).length;
    const dot = (s) => div().size(7).rounded_full().bg(t[s] ?? t.dim);
    const chip = (s) => h_flex().gap(5).items_center().child(dot(s))
      .child(div().font_family(MONO).text_size(12).text_color(t.foreground).child(String(count(s))))
      .child(div().text_size(11).text_color(t.muted).child(s));
    return this.section(t, "AGENTS", `${list.length} total`,
      h_flex().gap(12).flex_wrap().child(chip("working")).child(chip("blocked")).child(chip("done")).child(chip("idle")),
      ...list.slice(0, 8).map((a) =>
        h_flex().gap(6).items_center().text_size(11.5)
          .child(dot(a.status))
          .child(div().flex_1().truncate().text_color(t.foreground).child(`${(a.tab_name && !/^\d+$/.test(a.tab_name) ? a.tab_name : a.title) || a.program?.name || "agent"} · ${a.space_name}`))
          .child(this.mono(t, ago(a.since), t.dim, 11))));
  }

  machineSection(t) {
    const s = this.sys;
    if (s.error) return this.section(t, "MACHINE", "error", this.mono(t, s.error.slice(0, 80), t.blocked, 10));
    const cpuColor = (s.cpu ?? 0) > 80 ? t.blocked : (s.cpu ?? 0) > 50 ? t.ansi3 ?? t.accent : t.ansi2 ?? t.accent;
    const memColor = (s.mem_pct ?? 0) > 85 ? t.blocked : t.ansi4 ?? t.accent;
    return this.section(t, "MACHINE", `up ${uptime(s.uptime_s)}`,
      this.kv(t, "cpu", s.cpu != null ? `${s.cpu.toFixed(0)}%` : "…", cpuColor),
      this.kv(t, "mem", s.mem_pct != null ? `${s.mem_used_gb} / ${s.mem_total_gb} GB` : "…", memColor),
      this.kv(t, "load", s.load ? s.load.map((x) => x.toFixed(2)).join("  ") : "…"),
      this.kv(t, "battery", s.battery != null ? `${s.battery}% ${s.on_ac ? "⚡" : ""} ${s.battery_state ?? ""}` : "…",
        (s.battery ?? 100) < 20 ? t.blocked : t.foreground));
  }

  gitSection(t) {
    const rows = [];
    for (const s of spaces()) {
      for (const g of this.git[s.id] ?? []) {
        rows.push(v_flex().gap(1)
          .child(h_flex().gap(6).items_center().text_size(12)
            .child(div().flex_1().truncate().text_color(s.active ? t.foreground : t.muted).child(g.name))
            .child(this.mono(t, g.branch, t.ansi5 ?? t.accent, 11)))
          .child(h_flex().gap(10).text_size(11)
            .child(this.mono(t, `+${g.ins}`, t.ansi2 ?? t.done, 11))
            .child(this.mono(t, `-${g.del}`, t.ansi1 ?? t.blocked, 11))
            .child(div().text_color(t.dim).child(`${g.dirty} changed · ${g.commits} commits today`))));
      }
    }
    if (!rows.length) rows.push(div().text_size(11).text_color(t.dim).child("no git repos open"));
    return this.section(t, "GIT", "", ...rows);
  }

  updateBadge() {
    const waiting = agents().filter((a) => a.status === "blocked").length;
    if (waiting !== this.badge) {
      this.badge = waiting;
      setBadge(waiting ? String(waiting) : null);
    }
  }

  async close() {
    setBadge(null);
  }

  // One line for the top strip; a click opens the full view in a popup.
  renderCompact(t) {
    const c = this.claude, s = this.sys;
    const sep = () => div().text_color(t.border).child("│");
    const item = (label, value, color) => h_flex().gap(5).items_center()
      .child(div().text_color(t.dim).child(label))
      .child(div().font_family(MONO).text_color(color ?? t.foreground).child(value));
    const repo = spaces().filter((sp) => sp.active).flatMap((sp) => this.git[sp.id] ?? [])[0];
    return h_flex().id("stats-strip").size_full().px(12).gap(12).items_center().text_size(11.5)
      .bg(t.chrome).hover((el) => el.bg(t.hover))
      .on_click(() => openOverlay({ mod: "stats", props: {}, kind: "popup", width: 340, height: 560, at: "pointer" }))
      .child(div().text_color(t.accent).font_family(MONO).child("◆"))
      .child(item("tokens", c && !c.error ? fmt(c.today.output) : "…"))
      .child(item("5h", c && !c.error ? fmt(c.last5h.output) : "…", t.ansi3 ?? t.accent))
      .child(item("msgs", c && !c.error ? String(c.today.messages) : "…"))
      .child(sep())
      .child(item("cpu", s.cpu != null ? `${s.cpu.toFixed(0)}%` : "…", (s.cpu ?? 0) > 80 ? t.blocked : t.ansi2 ?? t.accent))
      .child(item("mem", s.mem_used_gb != null ? `${s.mem_used_gb}/${s.mem_total_gb}G` : "…", t.ansi4 ?? t.accent))
      .child(item("load", s.load ? s.load[0].toFixed(1) : "…"))
      .when(Boolean(repo), (el) => el.child(sep())
        .child(div().text_color(t.muted).truncate().child(repo.name))
        .child(div().font_family(MONO).text_color(t.ansi2 ?? t.done).child(`+${repo?.ins}`))
        .child(div().font_family(MONO).text_color(t.ansi1 ?? t.blocked).child(`-${repo?.del}`))
        .child(div().text_color(t.dim).child(`${repo?.commits} commits`)))
      .child(div().flex_1())
      .child(div().text_color(t.dim).text_size(10.5).child("details ▾"));
  }

  render() {
    if (!props()?.overlay) this.updateBadge();
    const t = theme();
    if (props()?.compact) return this.renderCompact(t);
    const now = new Date();
    const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    return v_flex().id("stats").size_full().bg(t.chrome).overflow_y_scrollbar()
      .child(h_flex().px(14).pt(12).pb(6).justify_between().items_center()
        .child(h_flex().gap(6).items_center()
          .child(div().text_color(t.accent).font_family(MONO).text_size(13).child("◆"))
          .child(div().font_family(MONO).text_size(12.5).font_semibold().text_color(t.foreground).child("stats")))
        .child(this.mono(t, clock, t.muted, 12)))
      .child(this.claudeSection(t))
      .child(this.machineSection(t))
      .child(this.gitSection(t));
  }
}
