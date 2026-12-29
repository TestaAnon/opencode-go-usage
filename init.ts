import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type Meter = { percent: number; limited: boolean; resetsAt: number }
type Usage = { monthly?: Meter; weekly?: Meter; rolling?: Meter; usageURL?: string }
type GrokUsage = { percent: number; plan?: string; period?: string; resetsAt?: number }

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server") as any
  const Process = ctx.GetService("Process") as any
  const System = ctx.GetService("System") as any
  const changed = ctx.CreateSignal()

  let usage: Usage = {}
  let loaded = false
  let lastError = ""
  let lastUpdated = 0

  let grokUsage: GrokUsage | null = null
  let grokError = ""
  let grokUpdated = 0
  let grokRefreshing = false

  function localDate(ms: number): Date {
    let offsetSec = NaN
    try {
      if (typeof System?.UtcOffset === "function") offsetSec = Number(System.UtcOffset(ms))
    } catch {}
    if (!Number.isFinite(offsetSec)) offsetSec = -new Date(ms).getTimezoneOffset() * 60
    return new Date(ms + offsetSec * 1000)
  }

  function fmtClock(ms: number): string {
    const d = localDate(ms)
    const hh = String(d.getUTCHours()).padStart(2, "0")
    const mm = String(d.getUTCMinutes()).padStart(2, "0")
    const ss = String(d.getUTCSeconds()).padStart(2, "0")
    return `${hh}:${mm}:${ss}`
  }

  function fmtReset(ms?: number): string {
    if (!ms) return ""
    try {
      const d = localDate(ms)
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
      const hh = String(d.getUTCHours()).padStart(2, "0")
      const mm = String(d.getUTCMinutes()).padStart(2, "0")
      return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${hh}:${mm}`
    } catch {
      return new Date(ms).toISOString()
    }
  }

  function meterLine(label: string, meter?: Meter): string {
    if (!meter) return `${label}: --`
    const limited = meter.limited ? " limited" : ""
    const reset = meter.resetsAt ? ` (resets ${fmtReset(meter.resetsAt)})` : ""
    return `${label}: ${Math.round(meter.percent)}%${limited}${reset}`
  }

  function errorText(err: any): string {
    const raw = String(err?.message ?? err ?? "").trim()
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    return lines.length ? lines[lines.length - 1] : "unknown error"
  }

  async function refreshGo() {
    try {
      if (!Server.IsLive()) {
        lastError = "server offline"
        changed.Fire()
        return
      }
      const res = await Server.RequestAsync("GET", "/api/experimental/usage/limits")
      const data = res?.ok ? res.json?.data : null
      const go = data?.go
      if (!go?.monthly) {
        lastError = res?.error || (res?.ok ? "usage unavailable" : `request failed (${res?.status ?? 0})`)
        changed.Fire()
        return
      }
      usage = {
        monthly: go.monthly,
        weekly: go.weekly,
        rolling: go.rolling,
        usageURL: data.workspace?.usageURL,
      }
      loaded = true
      lastError = ""
      lastUpdated = Date.now()
      changed.Fire()
    } catch (err: any) {
      lastError = errorText(err)
      changed.Fire()
    }
  }

  async function refreshGrok() {
    if (grokRefreshing) return
    grokRefreshing = true
    try {
      if (!Process?.RunAsync) {
        throw new Error("process service unavailable")
      }
      // Grok Build CLI reads the plan usage for the account signed in to the CLI.
      const out = await Process.RunAsync({
        program: "grok",
        args: ["usage", "--json"],
        timeout: 20,
      })
      if (!out?.ok) {
        const detail = errorText(out?.error || out?.stderr || `grok usage exited ${out?.code ?? "?"}`)
        throw new Error(detail)
      }
      let text = String(out.stdout ?? "").trim()
      if (!text.startsWith("{")) {
        const start = text.indexOf("{")
        const end = text.lastIndexOf("}")
        if (start >= 0 && end > start) text = text.slice(start, end + 1)
      }
      const data = JSON.parse(text)
      if (data?.status && data.status !== "ok") throw new Error(`usage status ${data.status}`)
      const percent = Number(data?.usedPercent)
      if (!Number.isFinite(percent)) throw new Error("weekly usage missing from grok usage output")
      const resetsAt = data?.resetsAt ? Date.parse(String(data.resetsAt)) : NaN
      grokUsage = {
        percent,
        ...(data?.plan ? { plan: String(data.plan) } : {}),
        ...(data?.period ? { period: String(data.period) } : {}),
        ...(Number.isFinite(resetsAt) ? { resetsAt } : {}),
      }
      grokError = ""
      grokUpdated = Date.now()
      changed.Fire()
    } catch (err: any) {
      grokError = errorText(err)
      changed.Fire()
    } finally {
      grokRefreshing = false
    }
  }

  function refresh() {
    void refreshGo()
    void refreshGrok()
  }

  // A titlebar item only shows its label while hovered, so the always-visible
  // percentages live in the titlebar.end slot instead.
  ctx.AddSlot({
    id: "go-usage",
    at: "titlebar.end",
    render: (view) => {
      const version = changed.Version()
      return view.Memo("go-usage-pill", version, () => {
        const monthly = usage.monthly
        const goLabel = loaded && monthly ? `Go ${Math.round(monthly.percent)}%` : "Go --%"
        const grokLabel = grokUsage ? `xSI ${Math.round(grokUsage.percent)}%` : "xSI --%"
        const label = `${goLabel}  ·  ${grokLabel}`
        const lines = [
          "OpenCode Go",
          meterLine("Monthly", usage.monthly),
          meterLine("Weekly", usage.weekly),
          meterLine("5-hour", usage.rolling),
        ]
        if (!monthly) {
          lines.push(lastError ? `Unavailable: ${lastError}` : "Loading...")
        } else if (lastError) {
          lines.push(`Refresh error: ${lastError}`)
        }
        lines.push("", "Grok CLI")
        if (grokUsage) {
          const reset = grokUsage.resetsAt ? ` (resets ${fmtReset(grokUsage.resetsAt)})` : ""
          lines.push(`Weekly: ${Math.round(grokUsage.percent)}%${reset}`)
        } else {
          lines.push(grokError ? `Unavailable: ${grokError}` : "Loading...")
        }
        if (grokUsage && grokError) lines.push(`Refresh error: ${grokError}`)
        const updatedAt = Math.max(lastUpdated, grokUpdated)
        if (updatedAt) lines.push("", `Updated ${fmtClock(updatedAt)}`)
        return ui.frame(
          {
            key: "go-usage-pill",
            direction: "row",
            h: 24,
            px: 8,
            align: "center",
            justify: "center",
            radius: 6,
            hover: "surface-hover",
            focusable: true,
            role: "button",
            label: `OpenCode Go usage: ${goLabel}; Grok CLI weekly usage: ${grokLabel} — click to refresh`,
            help: lines.join("\n"),
            onPress: () => {
              refresh()
            },
          },
          [
            ui.text(label, {
              size: 12,
              weight: "medium",
              color: "text-muted",
              tabular: true,
              noWrap: true,
            }),
          ],
        )
      })
    },
  })

  refresh()
  setInterval(() => {
    void refreshGo()
  }, 30_000)
  setInterval(() => {
    void refreshGrok()
  }, 60_000)
})
