import { createRoot } from "react-dom/client"
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"

// lazarusvp.com/admin: edit the Lazarus booking pages (Coffee, Zoom, In person NYC), connect
// Google, and set the Zoom link. Talks to the Lazarus booking API at data-api
// (lazarus-booktime.vercel.app/api/admin), which shares nothing with Xfund.
// The sign-in token lives in sessionStorage, so closing the tab signs out.

type Range = [number, number]
type Weekly = Partial<Record<number, Range[]>>

interface AdminEvent {
    slug: string
    title: string
    url: string
    path: string
    active: boolean
    location: "zoom" | "in_person" | "phone"
    lengths: number[]
    defaultLength: number
    step: number
    places: string[]
    allowCustomPlace: boolean
    followPins: boolean
    askPhone: boolean
    hours: Weekly | null
    minNoticeHours: number
    horizonDays: number
    rangeStart: string | null
    rangeEnd: string | null
    bufferBefore: number
    bufferAfter: number
    nearby?: boolean
}

interface Booking {
    id: string
    slug: string
    eventTitle: string
    start: string
    end: string
    name: string
    email: string
    firm: string
    location: string
    phone: string
}

interface GoogleAccount {
    key?: string
    account: string
    connectedAt: string
}

interface GoogleState {
    configured: boolean
    primary: GoogleAccount | null
    checks: GoogleAccount[]
    connectPrimary: string
    connectCheck: string
}

interface AdminState {
    user: string
    events: AdminEvent[]
    google: GoogleState
    zoomLink: string | null
    bookings: Booking[]
}

const TOKEN_KEY = "lazarus-admin-token"
const DAYS = [
    [1, "Monday"],
    [2, "Tuesday"],
    [3, "Wednesday"],
    [4, "Thursday"],
    [5, "Friday"],
    [6, "Saturday"],
    [7, "Sunday"],
] as const
const LENGTHS = [15, 20, 30, 45, 60, 90, 120]
const STEPS = [10, 15, 20, 30, 60]
const BUFFERS = [0, 5, 10, 15, 30, 45, 60]
const NOTICE = [0, 1, 2, 4, 8, 12, 24, 48, 72, 168]
const HORIZON = [7, 14, 21, 30, 42, 60, 90]

/* ── Formatting ───────────────────────────────────────────────────────────── */

function clock(min: number): string {
    if (min === 1440) return "midnight"
    const h = Math.floor(min / 60)
    const m = min % 60
    const ap = h < 12 ? "am" : "pm"
    const h12 = h % 12 === 0 ? 12 : h % 12
    return `${h12}:${String(m).padStart(2, "0")} ${ap}`
}

const minutes = (n: number) => (n === 0 ? "None" : n < 60 ? `${n} min` : n % 60 === 0 ? `${n / 60} hr` : `${n} min`)
const noticeLabel = (h: number) => (h === 0 ? "None" : h === 168 ? "1 week" : h >= 24 && h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`)
const horizonLabel = (d: number) => (d % 7 === 0 ? `${d / 7} week${d === 7 ? "" : "s"}` : `${d} days`)

function withCurrent(choices: number[], current: number): number[] {
    return choices.includes(current) ? choices : [...choices, current].sort((a, b) => a - b)
}

function meetingWhen(b: Booking): { day: string; time: string } {
    const s = new Date(b.start)
    const e = new Date(b.end)
    const day = s.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
    const t = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase()
    const samePart = s.getHours() < 12 === e.getHours() < 12
    return { day, time: `${t(s).replace(/\s(am|pm)$/, samePart ? "" : " $1")} to ${t(e)}` }
}

/* ── API ──────────────────────────────────────────────────────────────────── */

class Unauthorized extends Error {}

function useApi(base: string, token: string | null, onSignedOut: (why: string) => void) {
    return useCallback(
        async <T,>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: T }> => {
            let res: Response
            try {
                res = await fetch(base + path, {
                    method: init.method ?? "GET",
                    headers: {
                        ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
                    },
                    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
                    cache: "no-store",
                })
            } catch {
                throw new Error("Couldn't reach the server. Try again in a moment.")
            }
            const data = (await res.json().catch(() => ({}))) as T
            if (res.status === 401 && token) {
                onSignedOut("You were signed out. Sign in again.")
                throw new Unauthorized()
            }
            return { status: res.status, data }
        },
        [base, token, onSignedOut],
    )
}

/* ── Small controls ───────────────────────────────────────────────────────── */

function Switch({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
    return (
        <div className="lz-row">
            <span className="lz-row-text">
                <span>{label}</span>
                {hint ? <span className="lz-hint">{hint}</span> : null}
            </span>
            <button type="button" role="switch" aria-checked={on} aria-label={label} className={`lz-switch${on ? " on" : ""}`} onClick={() => onChange(!on)}>
                <span />
            </button>
        </div>
    )
}

function Field({ label, children, error, htmlFor }: { label: string; children: ReactNode; error?: string; htmlFor?: string }) {
    return (
        <div className="lz-field">
            <label className="lz-label" htmlFor={htmlFor}>
                {label}
            </label>
            {children}
            {error ? <p className="lz-err">{error}</p> : null}
        </div>
    )
}

function Select({ id, value, options, onChange, label }: { id: string; value: number; options: number[]; onChange: (n: number) => void; label: (n: number) => string }) {
    return (
        <select id={id} className="lz-input lz-select" value={value} onChange={(e) => onChange(Number(e.target.value))}>
            {options.map((n) => (
                <option key={n} value={n}>
                    {label(n)}
                </option>
            ))}
        </select>
    )
}

/* ── Hours ────────────────────────────────────────────────────────────────── */

const QUARTERS = Array.from({ length: 97 }, (_, i) => i * 15)

function TimeSelect({ value, onChange, label, min, max }: { value: number; onChange: (n: number) => void; label: string; min: number; max: number }) {
    const opts = withCurrent(
        QUARTERS.filter((q) => q >= min && q <= max),
        value,
    )
    return (
        <select aria-label={label} className="lz-input lz-select lz-time" value={value} onChange={(e) => onChange(Number(e.target.value))}>
            {opts.map((n) => (
                <option key={n} value={n}>
                    {clock(n)}
                </option>
            ))}
        </select>
    )
}

function HoursEditor({ value, onChange }: { value: Weekly; onChange: (w: Weekly) => void }) {
    const setDay = (day: number, ranges: Range[] | null) => {
        const next: Weekly = { ...value }
        if (ranges && ranges.length) next[day] = ranges
        else delete next[day]
        onChange(next)
    }
    return (
        <div className="lz-hours">
            {DAYS.map(([day, name]) => {
                const ranges = value[day] ?? []
                const on = ranges.length > 0
                return (
                    <div className={`lz-day${on ? " on" : ""}`} key={day}>
                        <div className="lz-day-head">
                            <button type="button" role="switch" aria-checked={on} aria-label={`${name} open`} className={`lz-switch sm${on ? " on" : ""}`} onClick={() => setDay(day, on ? null : [[9 * 60, 17 * 60]])}>
                                <span />
                            </button>
                            <span className="lz-day-name">{name}</span>
                        </div>
                        {on ? (
                            <div className="lz-ranges">
                                {ranges.map(([a, b], i) => (
                                    <div className="lz-range" key={i}>
                                        <TimeSelect label={`${name} from`} value={a} min={0} max={1425} onChange={(n) => setDay(day, ranges.map((r, j) => (j === i ? [n, Math.max(r[1], n + 15)] : r)))} />
                                        <span className="lz-to">to</span>
                                        <TimeSelect label={`${name} to`} value={b} min={a + 15} max={1440} onChange={(n) => setDay(day, ranges.map((r, j) => (j === i ? [r[0], n] : r)))} />
                                        <button type="button" className="lz-x" aria-label={`Remove ${clock(a)} to ${clock(b)} on ${name}`} onClick={() => setDay(day, ranges.filter((_, j) => j !== i))}>
                                            ×
                                        </button>
                                    </div>
                                ))}
                                {ranges[ranges.length - 1][1] <= 1380 ? (
                                    <button
                                        type="button"
                                        className="lz-link"
                                        onClick={() => {
                                            const end = ranges[ranges.length - 1][1]
                                            const start = Math.min(end + 60, 1380)
                                            setDay(day, [...ranges, [start, Math.min(start + 120, 1440)]])
                                        }}
                                    >
                                        Add hours
                                    </button>
                                ) : null}
                            </div>
                        ) : (
                            <span className="lz-closed">Closed</span>
                        )}
                    </div>
                )
            })}
        </div>
    )
}

/* ── One booking page ─────────────────────────────────────────────────────── */

interface Draft {
    active: boolean
    title: string
    lengths: number[]
    defaultLength: number
    step: number
    hours: Weekly | null
    useRange: boolean
    rangeStart: string
    rangeEnd: string
    minNoticeHours: number
    horizonDays: number
    bufferBefore: number
    bufferAfter: number
    placesText: string
    allowCustomPlace: boolean
    followPins: boolean
    askPhone: boolean
    nearby?: boolean
}

function draftFrom(e: AdminEvent): Draft {
    return {
        active: e.active,
        title: e.title,
        lengths: [...e.lengths],
        defaultLength: e.defaultLength,
        step: e.step,
        hours: e.hours ? JSON.parse(JSON.stringify(e.hours)) : null,
        useRange: !!(e.rangeStart && e.rangeEnd),
        rangeStart: e.rangeStart ?? "",
        rangeEnd: e.rangeEnd ?? "",
        minNoticeHours: e.minNoticeHours,
        horizonDays: e.horizonDays,
        bufferBefore: e.bufferBefore,
        bufferAfter: e.bufferAfter,
        placesText: e.places.join("\n"),
        allowCustomPlace: e.allowCustomPlace,
        followPins: e.followPins,
        askPhone: e.askPhone,
        ...("nearby" in e ? { nearby: !!e.nearby } : {}),
    }
}

/** What the API's PUT takes: only the fields this page edits. */
function payload(d: Draft): Record<string, unknown> {
    const lengths = [...d.lengths].sort((a, b) => a - b)
    return {
        active: d.active,
        title: d.title.trim(),
        lengths,
        defaultLength: lengths.includes(d.defaultLength) ? d.defaultLength : lengths[0],
        step: d.step,
        ...(d.hours ? { hours: d.hours } : {}),
        rangeStart: d.useRange ? d.rangeStart || null : null,
        rangeEnd: d.useRange ? d.rangeEnd || null : null,
        minNoticeHours: d.minNoticeHours,
        horizonDays: d.horizonDays,
        bufferBefore: d.bufferBefore,
        bufferAfter: d.bufferAfter,
        places: d.placesText
            .split("\n")
            .map((p) => p.trim())
            .filter(Boolean),
        allowCustomPlace: d.allowCustomPlace,
        followPins: d.followPins,
        askPhone: d.askPhone,
        ...(d.nearby !== undefined ? { nearby: d.nearby } : {}),
    }
}

type Api = ReturnType<typeof useApi>

function EventCard({ event, api, onSaved }: { event: AdminEvent; api: Api; onSaved: (e: AdminEvent) => void }) {
    const [draft, setDraft] = useState(() => draftFrom(event))
    const [errors, setErrors] = useState<Record<string, string>>({})
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState(false)
    const savedTimer = useRef<number>(0)
    const base = useMemo(() => JSON.stringify(payload(draftFrom(event))), [event])
    const dirty = JSON.stringify(payload(draft)) !== base
    const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
        setDraft((d) => ({ ...d, [k]: v }))
        setSaved(false)
    }
    const inPerson = event.location === "in_person"
    const id = (k: string) => `${event.slug}-${k}`

    useEffect(() => () => window.clearTimeout(savedTimer.current), [])

    const save = async (e: FormEvent) => {
        e.preventDefault()
        const local: Record<string, string> = {}
        if (!draft.title.trim()) local.title = "Give the page a name."
        if (!draft.lengths.length) local.lengths = "Offer at least one length."
        if (draft.useRange && (!draft.rangeStart || !draft.rangeEnd)) local.range = "Pick both a start and an end date."
        else if (draft.useRange && draft.rangeStart > draft.rangeEnd) local.range = "The end date is before the start date."
        setErrors(local)
        if (Object.keys(local).length) return
        setSaving(true)
        try {
            const { status, data } = await api<{ ok: boolean; event?: AdminEvent; errors?: Record<string, string>; error?: string }>(`/events/${encodeURIComponent(event.slug)}`, { method: "PUT", body: payload(draft) })
            if (status === 200 && data.ok && data.event) {
                onSaved(data.event)
                setDraft(draftFrom(data.event))
                setSaved(true)
                window.clearTimeout(savedTimer.current)
                savedTimer.current = window.setTimeout(() => setSaved(false), 2600)
            } else {
                setErrors(data.errors ?? { form: data.error ?? "That didn't save. Try again." })
            }
        } catch (err) {
            if (!(err instanceof Unauthorized)) setErrors({ form: (err as Error).message })
        } finally {
            setSaving(false)
        }
    }

    const lengthChoices = [...new Set([...LENGTHS, ...event.lengths])].sort((a, b) => a - b)
    const shownLengths = [...draft.lengths].sort((a, b) => a - b)
    const otherErrors = Object.entries(errors).filter(([k]) => !["title", "lengths", "hours", "range", "places", "form"].includes(k))

    return (
        <form className="lz-card lz-event" onSubmit={save} aria-labelledby={id("h")} noValidate>
            <header className="lz-event-head">
                <div>
                    <h2 id={id("h")}>{event.title}</h2>
                    <a className="lz-url" href={event.url} target="_blank" rel="noopener">
                        {event.path}
                    </a>
                </div>
                <button type="button" role="switch" aria-checked={draft.active} aria-label="Taking bookings" className={`lz-onoff${draft.active ? " on" : ""}`} onClick={() => set("active", !draft.active)}>
                    <span className={`lz-switch${draft.active ? " on" : ""}`} aria-hidden="true">
                        <span />
                    </span>
                    {draft.active ? "On" : "Off"}
                </button>
            </header>

            <div className="lz-grid">
                <Field label="Title" htmlFor={id("title")} error={errors.title}>
                    <input id={id("title")} className="lz-input" value={draft.title} maxLength={80} onChange={(e) => set("title", e.target.value)} />
                </Field>

                <Field label="Lengths" error={errors.lengths}>
                    <div className="lz-chips" role="group" aria-label="Lengths">
                        {lengthChoices.map((n) => {
                            const on = draft.lengths.includes(n)
                            return (
                                <button key={n} type="button" aria-pressed={on} className={`lz-chip${on ? " on" : ""}`} onClick={() => set("lengths", on ? draft.lengths.filter((x) => x !== n) : [...draft.lengths, n])}>
                                    {minutes(n)}
                                </button>
                            )
                        })}
                    </div>
                    {shownLengths.length > 1 ? (
                        <div className="lz-inline">
                            <label htmlFor={id("default")} className="lz-hint">
                                Default
                            </label>
                            <Select id={id("default")} value={shownLengths.includes(draft.defaultLength) ? draft.defaultLength : shownLengths[0]} options={shownLengths} label={minutes} onChange={(n) => set("defaultLength", n)} />
                        </div>
                    ) : null}
                </Field>
            </div>

            <section className="lz-sub" aria-labelledby={id("hours")}>
                <h3 id={id("hours")}>Hours</h3>
                {draft.hours ? (
                    <HoursEditor value={draft.hours} onChange={(w) => set("hours", w)} />
                ) : (
                    <p className="lz-note">
                        Weekdays, 9 am to 6 pm.{" "}
                        <button type="button" className="lz-link" onClick={() => set("hours", { 1: [[540, 1020]], 2: [[540, 1020]], 3: [[540, 1020]], 4: [[540, 1020]], 5: [[540, 1020]] })}>
                            Set hours here
                        </button>
                    </p>
                )}
                {errors.hours ? <p className="lz-err">{errors.hours}</p> : null}
            </section>

            <section className="lz-sub" aria-labelledby={id("when")}>
                <h3 id={id("when")}>When people can book</h3>
                <Switch on={draft.useRange} onChange={(v) => set("useRange", v)} label="Only between dates" />
                {draft.useRange ? (
                    <div className="lz-inline lz-dates">
                        <label className="lz-hint" htmlFor={id("from")}>
                            From
                        </label>
                        <input id={id("from")} type="date" className="lz-input lz-date" value={draft.rangeStart} onChange={(e) => set("rangeStart", e.target.value)} />
                        <label className="lz-hint" htmlFor={id("to")}>
                            to
                        </label>
                        <input id={id("to")} type="date" className="lz-input lz-date" value={draft.rangeEnd} min={draft.rangeStart || undefined} onChange={(e) => set("rangeEnd", e.target.value)} />
                    </div>
                ) : null}
                {errors.range ? <p className="lz-err">{errors.range}</p> : null}
                <div className="lz-grid four">
                    {!draft.useRange ? (
                        <Field label="How far ahead" htmlFor={id("horizon")}>
                            <Select id={id("horizon")} value={draft.horizonDays} options={withCurrent(HORIZON, draft.horizonDays)} label={horizonLabel} onChange={(n) => set("horizonDays", n)} />
                        </Field>
                    ) : null}
                    <Field label="Notice" htmlFor={id("notice")}>
                        <Select id={id("notice")} value={draft.minNoticeHours} options={withCurrent(NOTICE, draft.minNoticeHours)} label={noticeLabel} onChange={(n) => set("minNoticeHours", n)} />
                    </Field>
                    <Field label="Start times every" htmlFor={id("step")}>
                        <Select id={id("step")} value={draft.step} options={withCurrent(STEPS, draft.step)} label={(n) => `${n} min`} onChange={(n) => set("step", n)} />
                    </Field>
                    <Field label="Buffer before" htmlFor={id("before")}>
                        <Select id={id("before")} value={draft.bufferBefore} options={withCurrent(BUFFERS, draft.bufferBefore)} label={minutes} onChange={(n) => set("bufferBefore", n)} />
                    </Field>
                    <Field label="Buffer after" htmlFor={id("after")}>
                        <Select id={id("after")} value={draft.bufferAfter} options={withCurrent(BUFFERS, draft.bufferAfter)} label={minutes} onChange={(n) => set("bufferAfter", n)} />
                    </Field>
                </div>
            </section>

            <section className="lz-sub" aria-labelledby={id("where")}>
                <h3 id={id("where")}>Where</h3>
                {inPerson ? (
                    <Field label="Default places, one per line" htmlFor={id("places")} error={errors.places}>
                        <textarea id={id("places")} className="lz-input lz-area" rows={Math.max(3, draft.placesText.split("\n").length + 1)} value={draft.placesText} onChange={(e) => set("placesText", e.target.value)} />
                    </Field>
                ) : null}
                <div className="lz-rows">
                    {inPerson ? <Switch on={draft.allowCustomPlace} onChange={(v) => set("allowCustomPlace", v)} label="Guests can suggest a place" /> : null}
                    {inPerson ? <Switch on={draft.followPins} onChange={(v) => set("followPins", v)} label="Places follow 📍 events" hint="A 📍 event on your calendar sets the area and places for that time." /> : null}
                    {inPerson && draft.nearby !== undefined ? <Switch on={draft.nearby} onChange={(v) => set("nearby", v)} label="Stay within 15 minutes of your next thing" hint="Reads the addresses on your meetings before and after each time. Guests see the neighborhood, never the address, and can only pick a spot within about 15 minutes of both. Times you couldn't make in 15 minutes each way are hidden." /> : null}
                    {event.location !== "phone" ? <Switch on={draft.askPhone} onChange={(v) => set("askPhone", v)} label="Ask for phone" /> : null}
                </div>
            </section>

            {otherErrors.length || errors.form ? (
                <div className="lz-err lz-form-err" role="alert">
                    {errors.form ? <p>{errors.form}</p> : null}
                    {otherErrors.map(([k, v]) => (
                        <p key={k}>{v}</p>
                    ))}
                </div>
            ) : null}

            <div className="lz-save">
                <span className={`lz-saved${saved ? " on" : ""}`} role="status" aria-live="polite">
                    {saved ? "Saved" : ""}
                </span>
                {dirty ? (
                    <button type="button" className="lz-link quiet" onClick={() => {
                            setDraft(draftFrom(event))
                            setErrors({})
                        }}>
                        Undo changes
                    </button>
                ) : null}
                <button type="submit" className="lz-pill" disabled={!dirty || saving}>
                    {saving ? "Saving" : "Save"}
                </button>
            </div>
        </form>
    )
}

/* ── Google, Zoom, and meetings ───────────────────────────────────────────── */

function GoogleCard({ google, api, onChanged }: { google: GoogleState; api: Api; onChanged: () => void }) {
    const [confirming, setConfirming] = useState<string | null>(null)
    const [busy, setBusy] = useState<string | null>(null)
    const [error, setError] = useState("")

    const disconnect = async (key: string) => {
        setBusy(key)
        setError("")
        try {
            const { status, data } = await api<{ ok: boolean; error?: string }>(`/google/${encodeURIComponent(key)}`, { method: "DELETE" })
            if (status === 200 && data.ok) {
                setConfirming(null)
                onChanged()
            } else setError(data.error ? `${data.error[0].toUpperCase()}${data.error.slice(1)}.` : "That didn't disconnect. Try again.")
        } catch (err) {
            if (!(err instanceof Unauthorized)) setError((err as Error).message)
        } finally {
            setBusy(null)
        }
    }

    const disconnectButton = (key: string, label: string, warning: string) =>
        confirming === key ? (
            <span className="lz-confirm">
                <span className="lz-hint">{warning}</span>
                <button type="button" className="lz-link quiet" onClick={() => setConfirming(null)} disabled={busy === key}>
                    Keep
                </button>
                <button type="button" className="lz-pill ghost danger" onClick={() => disconnect(key)} disabled={busy === key}>
                    {busy === key ? "Disconnecting" : "Disconnect"}
                </button>
            </span>
        ) : (
            <button type="button" className="lz-link quiet" aria-label={label} onClick={() => setConfirming(key)}>
                Disconnect
            </button>
        )

    if (!google.configured) {
        return (
            <section className="lz-card lz-cal" aria-labelledby="cal-h">
                <h2 id="cal-h">Google Calendar</h2>
                <p className="lz-note">Google isn't set up on the server yet, so the pages show no times.</p>
            </section>
        )
    }

    return (
        <section className="lz-card lz-cal" aria-labelledby="cal-h">
            <h2 id="cal-h">Google Calendar</h2>
            {google.primary ? (
                <div className="lz-cal-row">
                    <p>
                        Invites come from <b>{google.primary.account}</b>, and its busy times block the pages.
                    </p>
                    <span className="lz-cal-actions">
                        {confirming !== "primary" ? (
                            <a className="lz-link quiet" href={google.connectPrimary} target="_blank" rel="noopener">
                                Reconnect
                            </a>
                        ) : null}
                        {disconnectButton("primary", `Disconnect ${google.primary.account}`, "The pages will show no times.")}
                    </span>
                </div>
            ) : (
                <div className="lz-cal-row">
                    <p>No calendar is connected, so the pages show no times. Connect the account the invites should come from.</p>
                    <a className="lz-pill" href={google.connectPrimary} target="_blank" rel="noopener">
                        Connect Google
                    </a>
                </div>
            )}
            {google.checks.map((c) => (
                <div className="lz-cal-row" key={c.key}>
                    <p>
                        Busy times on <b>{c.account}</b> also block the pages.
                    </p>
                    {disconnectButton(c.key ?? "", `Stop checking ${c.account}`, "Its busy times will stop blocking the pages.")}
                </div>
            ))}
            {google.primary ? (
                <div className="lz-cal-row">
                    <p className="lz-hint">Another calendar, like a work account, can block times too.</p>
                    <a className="lz-pill ghost" href={google.connectCheck} target="_blank" rel="noopener">
                        Also check a calendar
                    </a>
                </div>
            ) : null}
            {error ? (
                <p className="lz-err" role="alert">
                    {error}
                </p>
            ) : null}
        </section>
    )
}

function ZoomCard({ link, api, onSaved }: { link: string | null; api: Api; onSaved: (link: string | null) => void }) {
    const [value, setValue] = useState(link ?? "")
    const [error, setError] = useState("")
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState(false)
    useEffect(() => setValue(link ?? ""), [link])
    const dirty = value.trim() !== (link ?? "")

    const save = async (e: FormEvent) => {
        e.preventDefault()
        setSaving(true)
        setError("")
        try {
            const { status, data } = await api<{ ok: boolean; zoomLink?: string | null; error?: string }>("/zoom", { method: "PUT", body: { link: value.trim() } })
            if (status === 200 && data.ok) {
                onSaved(data.zoomLink ?? null)
                setSaved(true)
                setTimeout(() => setSaved(false), 2500)
            } else setError(data.error ?? "That didn't save. Try again.")
        } catch (err) {
            if (!(err instanceof Unauthorized)) setError((err as Error).message)
        } finally {
            setSaving(false)
        }
    }

    return (
        <form className="lz-card" aria-labelledby="zoom-h" onSubmit={save} noValidate>
            <h2 id="zoom-h">Zoom</h2>
            <Field label="Personal meeting link" htmlFor="lz-zoom" error={error}>
                <input id="lz-zoom" className="lz-input" type="url" inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://us02web.zoom.us/j/…" value={value} onChange={(e) => setValue(e.target.value)} />
            </Field>
            <p className="lz-note">{link ? "Every Zoom invite carries this link." : "Until a link is saved, Zoom bookings arrive as requests by email."}</p>
            <div className="lz-save">
                <span className={`lz-saved${saved ? " on" : ""}`} role="status" aria-live="polite">
                    {saved ? "Saved" : ""}
                </span>
                <button type="submit" className="lz-pill" disabled={!dirty || saving}>
                    {saving ? "Saving" : "Save"}
                </button>
            </div>
        </form>
    )
}

function Meetings({ bookings, api, onCancelled }: { bookings: Booking[]; api: Api; onCancelled: (id: string) => void }) {
    const [confirming, setConfirming] = useState<string | null>(null)
    const [busy, setBusy] = useState<string | null>(null)
    const [error, setError] = useState<{ id: string; text: string } | null>(null)
    const list = [...bookings].sort((a, b) => a.start.localeCompare(b.start))

    const cancel = async (b: Booking) => {
        setBusy(b.id)
        setError(null)
        try {
            const { status, data } = await api<{ ok: boolean; error?: string }>(`/bookings/${encodeURIComponent(b.id)}`, { method: "DELETE" })
            if (status === 200 && data.ok) {
                setConfirming(null)
                onCancelled(b.id)
            } else setError({ id: b.id, text: data.error ? `${data.error[0].toUpperCase()}${data.error.slice(1)}.` : "That didn't cancel. Try again." })
        } catch (err) {
            if (!(err instanceof Unauthorized)) setError({ id: b.id, text: (err as Error).message })
        } finally {
            setBusy(null)
        }
    }

    return (
        <section className="lz-card" aria-labelledby="mt-h">
            <h2 id="mt-h">Upcoming meetings</h2>
            {list.length ? (
                <ul className="lz-meetings">
                    {list.map((b) => {
                        const w = meetingWhen(b)
                        const asking = confirming === b.id
                        return (
                            <li key={b.id} className={asking ? "asking" : ""}>
                                <div className="lz-when">
                                    <span>{w.day}</span>
                                    <span className="lz-hint">{w.time}</span>
                                </div>
                                <div className="lz-who">
                                    <span>
                                        {b.name}
                                        {b.firm ? <span className="lz-hint"> · {b.firm}</span> : null}
                                    </span>
                                    <span className="lz-hint">
                                        {b.eventTitle}
                                        {b.location ? ` · ${b.location}` : ""}
                                    </span>
                                    <span className="lz-hint lz-contact">
                                        <a href={`mailto:${b.email}`}>{b.email}</a>
                                        {b.phone ? (
                                            <>
                                                {" · "}
                                                <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`}>{b.phone}</a>
                                            </>
                                        ) : null}
                                    </span>
                                </div>
                                <div className="lz-cancel">
                                    {asking ? (
                                        <>
                                            <span className="lz-hint">Google emails everyone.</span>
                                            <button type="button" className="lz-link quiet" onClick={() => setConfirming(null)} disabled={busy === b.id}>
                                                Keep
                                            </button>
                                            <button type="button" className="lz-pill ghost danger" onClick={() => cancel(b)} disabled={busy === b.id}>
                                                {busy === b.id ? "Cancelling" : "Cancel meeting"}
                                            </button>
                                        </>
                                    ) : (
                                        <button type="button" className="lz-pill ghost" aria-label={`Cancel ${b.name}, ${w.day}`} onClick={() => {
                                                setConfirming(b.id)
                                                setError(null)
                                            }}>
                                            Cancel
                                        </button>
                                    )}
                                </div>
                                {error?.id === b.id ? (
                                    <p className="lz-err lz-row-err" role="alert">
                                        {error.text}
                                    </p>
                                ) : null}
                            </li>
                        )
                    })}
                </ul>
            ) : (
                <p className="lz-note">No upcoming meetings.</p>
            )}
        </section>
    )
}

/* ── Sign in ──────────────────────────────────────────────────────────────── */

function SignIn({ base, notice, onToken }: { base: string; notice: string; onToken: (t: string) => void }) {
    const [username, setUsername] = useState("")
    const [password, setPassword] = useState("")
    const [error, setError] = useState(notice)
    const [busy, setBusy] = useState(false)

    const submit = async (e: FormEvent) => {
        e.preventDefault()
        if (!username.trim() || !password) {
            setError("Enter your username and password.")
            return
        }
        setBusy(true)
        setError("")
        try {
            const res = await fetch(`${base}/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: username.trim(), password }), cache: "no-store" })
            const data = (await res.json().catch(() => ({}))) as { ok?: boolean; token?: string; error?: string }
            if (res.ok && data.ok && data.token) {
                setPassword("")
                onToken(data.token)
            } else setError(data.error ?? "That didn't work. Try again.")
        } catch {
            setError("Couldn't reach the server. Try again in a moment.")
        } finally {
            setBusy(false)
        }
    }

    return (
        <form className="lz-card lz-signin" onSubmit={submit} noValidate>
            <h1>Sign in</h1>
            <Field label="Username" htmlFor="lz-user">
                <input id="lz-user" className="lz-input" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="lz-pass">
                <input id="lz-pass" className="lz-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <p className="lz-err" role="alert">
                {error}
            </p>
            <button type="submit" className="lz-pill wide" disabled={busy}>
                {busy ? "Signing in" : "Sign in"}
            </button>
        </form>
    )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

function readToken(): string | null {
    try {
        return sessionStorage.getItem(TOKEN_KEY)
    } catch {
        return null
    }
}

function writeToken(t: string | null) {
    try {
        if (t) sessionStorage.setItem(TOKEN_KEY, t)
        else sessionStorage.removeItem(TOKEN_KEY)
    } catch {
        /* private mode: the token lives in memory only */
    }
}

function Admin({ base }: { base: string }) {
    const [token, setToken] = useState<string | null>(readToken)
    const [notice, setNotice] = useState("")
    const [state, setState] = useState<AdminState | null>(null)
    const [loadError, setLoadError] = useState("")

    const signOut = useCallback((why = "") => {
        writeToken(null)
        setToken(null)
        setState(null)
        setNotice(why)
    }, [])
    const api = useApi(base, token, signOut)

    const load = useCallback(async () => {
        try {
            const { status, data } = await api<{ ok: boolean; error?: string } & AdminState>("")
            if (status === 200 && data.ok) {
                setState({ user: data.user, events: data.events, google: data.google, zoomLink: data.zoomLink, bookings: data.bookings })
                setLoadError("")
            } else setLoadError(data.error ?? "Couldn't load the pages. Try again.")
        } catch (err) {
            if (!(err instanceof Unauthorized)) setLoadError((err as Error).message)
        }
    }, [api])

    useEffect(() => {
        if (!token) return
        void load()
        // Coming back from connecting Google in another tab shows the new status. The connect
        // links carry a 10-minute ticket, so they are refreshed every 5 minutes too.
        const onFocus = () => document.visibilityState === "visible" && void load()
        document.addEventListener("visibilitychange", onFocus)
        const timer = setInterval(() => document.visibilityState === "visible" && void load(), 5 * 60_000)
        return () => {
            document.removeEventListener("visibilitychange", onFocus)
            clearInterval(timer)
        }
    }, [token, load])

    if (!token) {
        return (
            <SignIn
                base={base}
                notice={notice}
                onToken={(t) => {
                    writeToken(t)
                    setNotice("")
                    setToken(t)
                }}
            />
        )
    }

    return (
        <div className="lz-wrap">
            <header className="lz-top">
                <h1>Booking pages</h1>
                <button type="button" className="lz-link quiet" onClick={() => signOut()}>
                    Sign out
                </button>
            </header>
            {!state ? (
                <div className="lz-card lz-loading" role="status">
                    {loadError ? (
                        <>
                            <p className="lz-err">{loadError}</p>
                            <button type="button" className="lz-link" onClick={() => void load()}>
                                Try again
                            </button>
                        </>
                    ) : (
                        <span className="lz-hint">Loading</span>
                    )}
                </div>
            ) : (
                <>
                    {state.events.length ? (
                        state.events.map((e) => (
                            <EventCard
                                key={e.slug}
                                event={e}
                                api={api}
                                onSaved={(next) => setState((s) => (s ? { ...s, events: s.events.map((x) => (x.slug === next.slug ? next : x)) } : s))}
                            />
                        ))
                    ) : (
                        <div className="lz-card">
                            <p className="lz-note">No Lazarus booking pages yet.</p>
                        </div>
                    )}
                    <GoogleCard google={state.google} api={api} onChanged={() => void load()} />
                    <ZoomCard link={state.zoomLink} api={api} onSaved={(link) => setState((s) => (s ? { ...s, zoomLink: link } : s))} />
                    <Meetings bookings={state.bookings} api={api} onCancelled={(id) => setState((s) => (s ? { ...s, bookings: s.bookings.filter((b) => b.id !== id) } : s))} />
                </>
            )}
        </div>
    )
}

const el = document.getElementById("admin")
if (el) createRoot(el).render(<Admin base={(el.dataset.api ?? "").replace(/\/$/, "")} />)
