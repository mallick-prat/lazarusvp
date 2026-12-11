import {
    useEffect,
    useMemo,
    useRef,
    useState,
    startTransition,
    type CSSProperties,
    type FormEvent,
    type KeyboardEvent,
    type ReactNode,
} from "react"
import { createPortal } from "react-dom"

interface JointSchedulerProps {
    apiURL: string
    title: string
    hosts: string
    contactEmail: string
    accent: string
    /** Where place searches lean, and where area names are looked up. Defaults to Cambridge. */
    center?: LatLon
    /** Sister pages to switch between, like Coffee and Zoom. The one this page is on is current. */
    switchTo?: { label: string; href: string; current: boolean }[]
    style?: CSSProperties
}

interface Slot {
    start: string
    end: string
    /** Where Prat is then, from a 📍 event on his calendar. */
    area?: string
    /** Places to meet at this time. Overrides the event's list when present. */
    places?: string[]
    /** Neighborhood of Prat's meeting just before this time. */
    from?: string
    /** Neighborhood of his next meeting after it. */
    to?: string
    /** Which timetable the commute areas use then: peak, midday, evening, or weekend. */
    when?: string
}

/** How far a meeting spot may be from where Prat comes from and goes next, and where those are. */
interface Halo {
    minutes: number
    /** Radius of the plain circle for a neighborhood without a commute area. */
    km: number
    hoods: Record<string, [number, number]>
    /** Neighborhoods with commute areas (walking and the subway), loaded from /commute/<name>. */
    shaped?: string[]
    /** Version of the commute data, so a new build is fetched fresh. */
    v?: string
    /** The fairest spot between two neighborhoods at a time of day, keyed "when|A|B" with the names sorted. */
    meets?: Record<string, [number, number]>
}
/** Rings of [lon, lat]; the first ring of each polygon is its outline, the rest are holes. */
type MultiPolygon = [number, number][][][]
/** Where a spot may be for one neighborhood: its commute area when there is one, else a circle of halo.km. */
type Area = { name: string; lat: number; lon: number; shape?: MultiPolygon; /** Which shape: name, timetable, data version. */ id?: string }

const shortHood = (n: string) => n.replace(/, (Somerville|Boston)$/, "")

/** "near Chelsea", or "between Chelsea and Flatiron" when he comes from one and heads to the other. */
function nearText(s: Slot | null | undefined): string {
    if (!s) return ""
    if (s.from && s.to && s.from !== s.to) return `between ${shortHood(s.from)} and ${shortHood(s.to)}`
    const one = s.from || s.to
    return one ? `near ${shortHood(one)}` : ""
}

/** The neighborhoods a time sits between, and whether each has a commute area to load. */
function hoodsFor(s: Slot | null | undefined, halo: Halo | null): { name: string; lat: number; lon: number; shaped: boolean }[] {
    if (!s || !halo) return []
    const names = [...new Set([s.from, s.to].filter((n): n is string => !!n))]
    return names.flatMap((name) => {
        const c = halo.hoods[name]
        return c ? [{ name, lat: c[0], lon: c[1], shaped: !!(s.when && halo.v && halo.shaped?.includes(name)) }] : []
    })
}

const shapeKey = (name: string, when?: string, v?: string) => `${name}|${when ?? ""}|${v ?? ""}`
const SHAPES = new Map<string, Promise<MultiPolygon | null>>()

/** One neighborhood's 15-minute commute area at a time of day, fetched once per page. Null when it can't load. */
function loadShape(base: string, name: string, when: string, v: string): Promise<MultiPolygon | null> {
    const key = shapeKey(name, when, v)
    let hit = SHAPES.get(key)
    if (!hit) {
        hit = fetch(`${base}/commute/${encodeURIComponent(name)}?when=${encodeURIComponent(when)}&v=${encodeURIComponent(v)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { shape?: MultiPolygon } | null) => (d?.shape?.length ? d.shape : null))
            .catch(() => null)
        SHAPES.set(key, hit)
    }
    return hit
}

/** Where suggestions start: the fairest spot between two neighborhoods, or the one neighborhood itself. */
function meetFor(s: Slot | null | undefined, halo: Halo | null, areas: Area[]): LatLon | null {
    if (!s || !areas.length) return null
    if (areas.length === 1) return { lat: areas[0].lat, lon: areas[0].lon }
    const m = halo?.meets?.[[s.when ?? "", ...areas.map((a) => a.name).sort()].join("|")]
    return m ? { lat: m[0], lon: m[1] } : centroid(areas)
}

type LocationKind = "zoom" | "in_person" | "phone"

interface EventSetup {
    lengths: number[]
    places: string[] | null
    askPhone: boolean
    details: string
    askFirm: boolean
    location: LocationKind
    allowCustomPlace: boolean
    phoneRequired: boolean
    off: boolean
    /** Places change by day: each slot carries its own. */
    dailyPlaces: boolean
}

interface ProfileEvent {
    slug: string
    segment: string
    title: string
    details: string
    lengths: number[]
    location: LocationKind
}

interface Profile {
    host: string
    name: string
    contact: string
    events: ProfileEvent[]
}

const LOCATION_LABEL: Record<LocationKind, [string, string]> = {
    zoom: ["video", "Zoom"],
    in_person: ["location", "In person"],
    phone: ["phone", "Phone call"],
}

// Lazarus: a grotesk on night-blue glass over the marble.
const SANS = '"Hanken Grotesk", "Helvetica Neue", Arial, sans-serif'
const SERIF = SANS
const INK = "#eef2ff"
const BODY = "rgba(238, 242, 255, .84)"
const MUTE = "rgba(238, 242, 255, .62)"
const FAINT = "rgba(238, 242, 255, .3)"
const LINE = "rgba(238, 242, 255, .14)"
const FIELD = "rgba(238, 242, 255, .26)"
const ERRC = "#ffb4b4"
/** Text on the accent (ice) fill. */
const ON = "#0b1033"
const GLASS = "rgba(12, 17, 52, .94)"
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_GUESTS = 10
const DEFAULT_ZONE = "America/New_York"
interface Zone {
    id: string
    name: string
    cities: string
    keys?: string
}

// US first in a fixed order (Eastern is the fallback). Every other group sorts west to east by its live offset.
const ZONE_GROUPS: { title: string; fixed?: boolean; zones: Zone[] }[] = [
    {
        title: "United States",
        fixed: true,
        zones: [
            { id: "America/New_York", name: "Eastern Time", cities: "New York, Boston, Washington DC", keys: "EST EDT ET Miami Atlanta Philadelphia Toronto Montreal Ottawa Detroit Canada US USA" },
            { id: "America/Chicago", name: "Central Time", cities: "Chicago, Dallas, Houston, Austin", keys: "CST CDT CT Minneapolis Nashville St. Louis Kansas City New Orleans Winnipeg Canada US USA" },
            { id: "America/Denver", name: "Mountain Time", cities: "Denver, Salt Lake City, Boise", keys: "MST MDT MT Albuquerque Boulder Calgary Edmonton Canada US USA" },
            { id: "America/Phoenix", name: "Arizona", cities: "Phoenix, Tucson, no daylight saving", keys: "MST Mountain Scottsdale US USA" },
            { id: "America/Los_Angeles", name: "Pacific Time", cities: "San Francisco, Los Angeles, Seattle", keys: "PST PDT PT Bay Area Silicon Valley Palo Alto San Jose San Diego Portland Las Vegas Vancouver Canada US USA" },
            { id: "America/Anchorage", name: "Alaska", cities: "Anchorage, Juneau", keys: "AKST AKDT US USA" },
            { id: "Pacific/Honolulu", name: "Hawaii", cities: "Honolulu", keys: "HST Maui US USA" },
        ],
    },
    {
        title: "Americas",
        zones: [
            { id: "America/Halifax", name: "Atlantic Time", cities: "Halifax, Bermuda", keys: "AST ADT Nova Scotia New Brunswick Canada" },
            { id: "America/Puerto_Rico", name: "Puerto Rico", cities: "San Juan, Santo Domingo", keys: "AST Atlantic Caribbean Dominican Republic" },
            { id: "America/Mexico_City", name: "Mexico City", cities: "Mexico City, Guadalajara, Monterrey", keys: "Mexico CST" },
            { id: "America/Bogota", name: "Bogotá", cities: "Bogotá, Lima, Quito, Panama", keys: "Colombia Peru Ecuador" },
            { id: "America/Santiago", name: "Santiago", cities: "Santiago, Valparaíso", keys: "Chile" },
            { id: "America/Sao_Paulo", name: "São Paulo", cities: "São Paulo, Rio de Janeiro, Brasília", keys: "Brazil BRT" },
            { id: "America/Argentina/Buenos_Aires", name: "Buenos Aires", cities: "Buenos Aires, Montevideo", keys: "Argentina Uruguay ART" },
        ],
    },
    {
        title: "Europe and Africa",
        zones: [
            { id: "Europe/London", name: "London", cities: "London, Dublin, Lisbon", keys: "UK GMT BST Britain England Scotland Edinburgh Manchester Ireland Portugal" },
            { id: "Africa/Lagos", name: "West Africa", cities: "Lagos, Kinshasa", keys: "WAT Nigeria Congo" },
            { id: "Europe/Paris", name: "Central Europe", cities: "Paris, Berlin, Zurich, Amsterdam", keys: "CET CEST France Germany Switzerland Netherlands Spain Madrid Barcelona Italy Rome Milan Brussels Belgium Vienna Austria Stockholm Sweden Copenhagen Denmark Oslo Norway Warsaw Poland Prague Munich Frankfurt Geneva Luxembourg Budapest" },
            { id: "Africa/Johannesburg", name: "South Africa", cities: "Johannesburg, Cape Town", keys: "SAST" },
            { id: "Africa/Cairo", name: "Cairo", cities: "Cairo, Alexandria", keys: "Egypt EET" },
            { id: "Europe/Athens", name: "Eastern Europe", cities: "Athens, Helsinki, Kyiv", keys: "EET EEST Greece Finland Ukraine Romania Bucharest Sofia Bulgaria Tallinn Riga Vilnius Cyprus" },
            { id: "Europe/Istanbul", name: "Istanbul", cities: "Istanbul, Ankara", keys: "Turkey Türkiye TRT" },
            { id: "Africa/Nairobi", name: "East Africa", cities: "Nairobi, Addis Ababa", keys: "EAT Kenya Ethiopia" },
        ],
    },
    {
        title: "Middle East and Asia",
        zones: [
            { id: "Asia/Jerusalem", name: "Israel", cities: "Tel Aviv, Jerusalem", keys: "IST IDT" },
            { id: "Asia/Riyadh", name: "Riyadh", cities: "Riyadh, Doha, Kuwait City", keys: "AST Saudi Arabia Qatar Kuwait Bahrain" },
            { id: "Asia/Dubai", name: "Dubai", cities: "Dubai, Abu Dhabi, Muscat", keys: "UAE GST Gulf Emirates Oman" },
            { id: "Asia/Karachi", name: "Pakistan", cities: "Karachi, Lahore, Islamabad", keys: "PKT" },
            { id: "Asia/Kolkata", name: "India", cities: "Mumbai, Bengaluru, New Delhi", keys: "IST Bangalore Delhi Hyderabad Chennai Pune Kolkata" },
            { id: "Asia/Bangkok", name: "Bangkok", cities: "Bangkok, Jakarta, Ho Chi Minh City", keys: "ICT WIB Thailand Indonesia Vietnam Hanoi Saigon" },
            { id: "Asia/Singapore", name: "Singapore", cities: "Singapore, Kuala Lumpur, Manila", keys: "SGT Malaysia Philippines" },
            { id: "Asia/Hong_Kong", name: "Hong Kong", cities: "Hong Kong, Macau", keys: "HKT" },
            { id: "Asia/Shanghai", name: "China", cities: "Beijing, Shanghai, Shenzhen", keys: "CST PRC Guangzhou Hangzhou" },
            { id: "Asia/Taipei", name: "Taipei", cities: "Taipei, Hsinchu", keys: "Taiwan" },
            { id: "Asia/Seoul", name: "Seoul", cities: "Seoul, Busan", keys: "Korea KST" },
            { id: "Asia/Tokyo", name: "Tokyo", cities: "Tokyo, Osaka", keys: "Japan JST" },
        ],
    },
    {
        title: "Australia and New Zealand",
        zones: [
            { id: "Australia/Perth", name: "Perth", cities: "Perth, Western Australia", keys: "AWST Western Australia" },
            { id: "Australia/Brisbane", name: "Brisbane", cities: "Brisbane, no daylight saving", keys: "AEST Queensland Australia" },
            { id: "Australia/Sydney", name: "Sydney", cities: "Sydney, Melbourne, Canberra", keys: "AEST AEDT Australia" },
            { id: "Pacific/Auckland", name: "Auckland", cities: "Auckland, Wellington", keys: "NZ New Zealand NZST NZDT" },
        ],
    },
    { title: "Other", zones: [{ id: "UTC", name: "UTC", cities: "Coordinated Universal Time", keys: "GMT Zulu" }] },
]
const ALL_ZONES = ZONE_GROUPS.flatMap((g) => g.zones)
const zoneById = (id: string) => ALL_ZONES.find((z) => z.id === id)

// Carbon icons (IBM, Apache-2.0), the same set the deal room uses.
const ICONS: Record<string, string> = {
    back: "M14 26 15.41 24.59 7.83 17 28 17 28 15 7.83 15 15.41 7.41 14 6 4 16 14 26z",
    prev: "M10 16 20 6 21.4 7.4 12.8 16 21.4 24.6 20 26z",
    next: "M22 16 12 26 10.6 24.6 19.2 16 10.6 7.4 12 6z",
    time: "M16,30A14,14,0,1,1,30,16,14,14,0,0,1,16,30ZM16,4A12,12,0,1,0,28,16,12,12,0,0,0,16,4Z M20.59 22 15 16.41 15 7 17 7 17 15.58 22 20.59 20.59 22z",
    calendar:
        "M26,4h-4V2h-2v2h-8V2h-2v2H6C4.9,4,4,4.9,4,6v20c0,1.1,0.9,2,2,2h20c1.1,0,2-0.9,2-2V6C28,4.9,27.1,4,26,4z M26,26H6V12h20 V26z M26,10H6V6h4v2h2V6h8v2h2V6h4V10z",
    video: "M21,26H4a2,2,0,0,1-2-2V8A2,2,0,0,1,4,6H21a2,2,0,0,1,2,2v4.06l5.42-3.87A1,1,0,0,1,30,9V23a1,1,0,0,1-1.58.81L23,19.94V24A2,2,0,0,1,21,26ZM4,8V24H21V18a1,1,0,0,1,1.58-.81L28,21.06V10.94l-5.42,3.87A1,1,0,0,1,21,14V8Z",
    earth: "M16,2A14,14,0,1,0,30,16,14.0158,14.0158,0,0,0,16,2Zm5,3.1055a12.0136,12.0136,0,0,1,2.9158,1.8994L23.5034,8H21ZM13.3784,27.7026A11.9761,11.9761,0,0,1,8.1157,6.9761L9.4648,9h3.3423l-1.5,4H7.2793L5.8967,17.1475,8.4648,21h5l1.4319,2.1475ZM16,28c-.2034,0-.4016-.02-.6025-.03l1.3967-4.19a1.9876,1.9876,0,0,0-.2334-1.7412l-1.4319-2.1475A1.9962,1.9962,0,0,0,13.4648,19h-3.93L8.1033,16.8525,8.7207,15H11v2h2V14.1812l2.9363-7.83-1.8726-.7022L13.5571,7H10.5352L9.728,5.7891A11.7941,11.7941,0,0,1,19,4.395V8a2.0025,2.0025,0,0,0,2,2h2.5857A1.9865,1.9865,0,0,0,25,9.4141l.1406-.1407.2818-.68A11.9813,11.9813,0,0,1,27.3,12H22.5986a1.9927,1.9927,0,0,0-1.9719,1.665L20.03,17.1064a1.99,1.99,0,0,0,.991,2.086l2.1647,1.4638,1.4585,3.646A11.9577,11.9577,0,0,1,16,28Zm8.8145-8.6563L22.1,17.5088l-.1-.06L22.5986,14h5.2207a11.743,11.743,0,0,1-1.7441,8.4951Z",
    chevron: "M16 22 6 12 7.4 10.6 16 19.2 24.6 10.6 26 12 16 22z",
    search: "M29,27.5859l-7.5521-7.5521a11.0177,11.0177,0,1,0-1.4141,1.4141L27.5859,29ZM4,13a9,9,0,1,1,9,9A9.01,9.01,0,0,1,4,13Z",
    location: "M16,18a5,5,0,1,1,5-5A5.0057,5.0057,0,0,1,16,18Zm0-8a3,3,0,1,0,3,3A3.0033,3.0033,0,0,0,16,10Z M16,30,7.5645,20.0513c-.0479-.0571-.3482-.4515-.3482-.4515A10.8888,10.8888,0,0,1,5,13a11,11,0,0,1,22,0,10.8844,10.8844,0,0,1-2.2148,6.5973l-.0015.0025s-.3.3944-.3447.4474ZM8.8125,18.395c.001.0007.2334.3082.2866.3744L16,26.9079l6.91-8.15c.0439-.0552.2783-.3649.2788-.3657A8.901,8.901,0,0,0,25,13,9,9,0,1,0,7,13a8.9054,8.9054,0,0,0,1.8125,5.395Z",
    phone: "M26,29h-.17C6.18,27.87,3.39,11.29,3,6.23A3,3,0,0,1,5.76,3h5.51a2,2,0,0,1,1.86,1.26L14.65,8a2,2,0,0,1-.44,2.16l-2.13,2.15a9.37,9.37,0,0,0,7.58,7.6l2.17-2.15A2,2,0,0,1,24,17.35l3.77,1.51A2,2,0,0,1,29,20.72V26A3,3,0,0,1,26,29ZM6,5a1,1,0,0,0-1,1v.08C5.46,12,8.41,26,25.94,27A1,1,0,0,0,27,26.06V20.72l-3.77-1.51-2.87,2.85L19.88,22C11.18,20.91,10,12.21,10,12.12l-.06-.48,2.84-2.87L11.28,5Z",
    arrow: "M18 6 16.57 7.393 24.15 15 4 15 4 17 24.15 17 16.57 24.573 18 26 28 16 18 6z",
    pin: "M16,2A11.0134,11.0134,0,0,0,5,13a10.8885,10.8885,0,0,0,2.2163,6.6s.3.3945.3482.4517L16,30l8.439-9.9526c.0444-.0533.3447-.4478.3447-.4478l.0015-.0024A10.8846,10.8846,0,0,0,27,13,11.0134,11.0134,0,0,0,16,2Zm0,15a4,4,0,1,1,4-4A4.0045,4.0045,0,0,1,16,17Z",
    check: "M16,2A14,14,0,1,0,30,16,14,14,0,0,0,16,2ZM14,21.5908l-5-5L10.5906,15,14,18.4092,21.41,11l1.5957,1.5859Z",
}

function Icon({ name, size = 20, color = MUTE }: { name: string; size?: number; color?: string }) {
    return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill={color} aria-hidden="true" style={{ flexShrink: 0 }}>
            <path d={ICONS[name]} />
        </svg>
    )
}

function safeZone(tz: string | undefined): string {
    try {
        if (!tz) return DEFAULT_ZONE
        new Intl.DateTimeFormat("en-US", { timeZone: tz })
        return tz
    } catch {
        return DEFAULT_ZONE
    }
}

/** The browser's own zone, or "" when it won't say. */
function browserZone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""
    } catch {
        return ""
    }
}

/** UTC-like zones are what privacy modes report in place of the real one. */
const isMaskedZone = (tz: string) => !tz || /^(UTC|GMT|Etc\/|Universal|Zulu)/i.test(tz)

const city = (tz: string) => (tz.split("/").pop() ?? tz).replace(/_/g, " ")

const OFFSET_FMT = new Map<string, Intl.DateTimeFormat>()

/** Minutes east of UTC for a zone at a moment, so daylight saving is always current. */
function offsetMin(tz: string, at: Date): number {
    try {
        let f = OFFSET_FMT.get(tz)
        if (!f) {
            f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
            OFFSET_FMT.set(tz, f)
        }
        const p = f.formatToParts(at)
        const g = (t: string) => Number(p.find((x) => x.type === t)?.value)
        const asUTC = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"))
        return Math.round((asUTC - Math.floor(at.getTime() / 60000) * 60000) / 60000)
    } catch {
        return 0
    }
}

function gmtLabel(min: number): string {
    const a = Math.abs(min)
    return `GMT${min < 0 ? "-" : "+"}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, "0")}` : ""}`
}

/**
 * The list entry that keeps the same clock as any IANA zone (Europe/Berlin to Central
 * Europe, America/Toronto to Eastern), matched on its January and July offsets.
 */
function matchZone(tz: string): string | null {
    if (zoneById(tz)) return tz
    const y = new Date().getUTCFullYear()
    const jan = new Date(Date.UTC(y, 0, 15))
    const jul = new Date(Date.UTC(y, 6, 15))
    const a = offsetMin(tz, jan)
    const b = offsetMin(tz, jul)
    const same = ALL_ZONES.filter((z) => offsetMin(z.id, jan) === a && offsetMin(z.id, jul) === b)
    const region = tz.split("/")[0]
    return (same.find((z) => z.id.split("/")[0] === region) ?? same[0])?.id ?? null
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

function zoneLong(tz: string): string {
    const listed = zoneById(tz)
    if (listed) return listed.name
    try {
        const n = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "long" })
            .formatToParts(new Date())
            .find((p) => p.type === "timeZoneName")?.value
        return n && !/^GMT/.test(n) ? n.replace(/ (Standard|Daylight) Time$/, " Time") : city(tz)
    } catch {
        return city(tz)
    }
}

// Display locale: the visitor's English variant (en-GB, en-IN, en-AU...) so dates read the
// way they expect, while the interface copy stays in English.
let LOCALE = "en-US"
const dayKey = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso))
const fmt = (iso: string, tz: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(LOCALE, { timeZone: tz, ...o }).format(new Date(iso))
const clock = (iso: string, tz: string, h24: boolean) =>
    h24
        ? fmt(iso, tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        : fmt(iso, tz, { hour: "numeric", minute: "2-digit", hourCycle: "h12" }).replace(/\s/g, "").toLowerCase()

const lengthLabel = (m: number) => (m === 60 ? "1 hour" : m % 60 === 0 ? `${m / 60} hours` : `${m} min`)

function pickLocale(): string {
    try {
        const langs = typeof navigator !== "undefined" ? [...(navigator.languages ?? []), navigator.language] : []
        const en = langs.find((l) => /^en(-|$)/i.test(l ?? ""))
        if (en) return new Intl.Locale(en).toString()
        const region = langs.map((l) => { try { return new Intl.Locale(l).region } catch { return undefined } }).find(Boolean)
        // Non-English browsers: English text with that country's date order and clock where one exists.
        return region && ["GB", "IE", "IN", "AU", "NZ", "SG", "ZA", "CA", "HK"].includes(region) ? `en-${region}` : region ? "en-GB" : "en-US"
    } catch {
        return "en-US"
    }
}

function prefers24h(locale: string): boolean {
    try {
        const hc = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle
        return hc === "h23" || hc === "h24"
    } catch {
        return false
    }
}

/** 0 = Sunday ... 6 = Saturday, from the locale's week data where the browser has it. */
function firstWeekday(locale: string): number {
    try {
        const loc = new Intl.Locale(locale) as Intl.Locale & { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } }
        const fd = loc.getWeekInfo?.().firstDay ?? loc.weekInfo?.firstDay
        if (fd) return fd % 7
    } catch {
        // fall through
    }
    return /-(US|CA|JP|IL|BR|PH|MX|KR|TW|HK|IN|ZA|SA)$/i.test(locale) || locale === "en" ? 0 : 1
}

// Remembered choices: a first-party cookie plus localStorage, both best effort. Only a zone the
// visitor picked by hand is saved, so a traveler who never touched the picker follows their device.
const PREF_KEY = "xfs_prefs"
type Prefs = { tz?: string; h24?: boolean }
function readPrefs(): Prefs {
    try {
        const ls = window.localStorage?.getItem(PREF_KEY)
        if (ls) return JSON.parse(ls)
    } catch {
        // blocked storage
    }
    try {
        const m = document.cookie.match(new RegExp(`(?:^|; )${PREF_KEY}=([^;]*)`))
        if (m) return JSON.parse(decodeURIComponent(m[1]))
    } catch {
        // malformed cookie
    }
    return {}
}
function savePrefs(p: Prefs) {
    const v = JSON.stringify({ ...readPrefs(), ...p })
    try {
        window.localStorage?.setItem(PREF_KEY, v)
    } catch {
        // blocked storage
    }
    try {
        document.cookie = `${PREF_KEY}=${encodeURIComponent(v)}; max-age=31536000; path=/; SameSite=Lax; Secure`
    } catch {
        // cookies disabled
    }
}

/**
 * Keeps the month or day being viewed in the address bar, so a copied link opens there.
 * A day implies its month, so only one of ?date= and ?month= is kept.
 */
function calendarUrl(p: { month?: string; date?: string }) {
    try {
        const u = new URL(window.location.href)
        u.searchParams.delete("month")
        u.searchParams.delete("date")
        if (p.date) u.searchParams.set("date", p.date)
        else if (p.month) u.searchParams.set("month", p.month)
        window.history.replaceState(window.history.state, "", u)
    } catch {
        // sandboxed frame: the link just won't carry the month
    }
}

/* ── "You pick": address search with a map ─────────────────────────────── */

interface Place {
    label: string
    line1: string
    line2: string
    lat: number
    lon: number
}

// Photon (komoot, OpenStreetMap data): free geocoding with CORS, biased toward Cambridge MA,
// or toward the day's area when Prat is somewhere else.
const GEOCODER = "https://photon.komoot.io/api/"
const BIAS = { lat: 42.3736, lon: -71.1097 }
const AREA_BIAS = new Map<string, Promise<{ lat: number; lon: number }>>()
type LatLon = { lat: number; lon: number }

function kmBetween(a: LatLon, b: LatLon): number {
    const rad = Math.PI / 180
    const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2
    return 2 * 6371 * Math.asin(Math.sqrt(h))
}
/** Point in polygon by ray casting; holes count by the even-odd rule. */
function inRings(p: LatLon, rings: [number, number][][]): boolean {
    let inside = false
    for (const r of rings) {
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
            const [xi, yi] = r[i]
            const [xj, yj] = r[j]
            if (yi > p.lat !== yj > p.lat && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside
        }
    }
    return inside
}
/** A spot this close to a neighborhood's center is always in reach, as the booking API counts it. */
const NEAR_KM = 0.3
const fitsArea = (p: LatLon, a: Area, km: number) =>
    a.shape ? kmBetween(p, a) <= NEAR_KM || a.shape.some((poly) => inRings(p, poly)) : kmBetween(p, a) <= km
/** Inside every area: a short trip from where he comes from and where he goes next. */
const fitsHalo = (p: LatLon, areas: Area[], km: number) => areas.every((a) => fitsArea(p, a, km))
/** An area's main piece (the one around its center) as [lon, lat] points, for framing the map. */
const mainOutline = (a: Area, km: number): [number, number][] =>
    a.shape ? ((a.shape.find((poly) => inRings(a, poly)) ?? a.shape[0])[0] ?? []) : ring(a, km, 8)
const areaGeometry = (a: Area, km: number) =>
    a.shape ? { type: "MultiPolygon", coordinates: a.shape } : { type: "Polygon", coordinates: [ring(a, km)] }
const centroid = (pts: LatLon[]): LatLon => ({ lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lon: pts.reduce((a, p) => a + p.lon, 0) / pts.length })

/** A circle of `km` around a point, as a closed lon/lat ring for the map. */
function ring(c: LatLon, km: number, n = 72): [number, number][] {
    const dLat = km / 110.574
    const dLon = km / (111.32 * Math.cos((c.lat * Math.PI) / 180))
    return Array.from({ length: n + 1 }, (_, i) => {
        const a = (i / n) * 2 * Math.PI
        return [c.lon + dLon * Math.cos(a), c.lat + dLat * Math.sin(a)] as [number, number]
    })
}

/** Where searches lean: the area's own spot, found near the page's center, so "Chelsea" on a New York page is Manhattan, not Massachusetts. */
function areaBias(area: string | undefined, center: LatLon = BIAS): Promise<LatLon> {
    if (!area) return Promise.resolve(center)
    const key = `${area}@${center.lat},${center.lon}`
    let hit = AREA_BIAS.get(key)
    if (!hit) {
        hit = fetch(`${GEOCODER}?q=${encodeURIComponent(area)}&limit=1&lang=en&lat=${center.lat}&lon=${center.lon}`)
            .then((r) => r.json())
            .then((d: { features?: { geometry?: { coordinates?: number[] } }[] }) => {
                const [lon, lat] = d.features?.[0]?.geometry?.coordinates ?? []
                return typeof lat === "number" && typeof lon === "number" ? { lat, lon } : center
            })
            .catch(() => center)
        AREA_BIAS.set(key, hit)
    }
    return hit
}
const MAPLIBRE_JS = "https://esm.sh/maplibre-gl@4.7.1"
const MAPLIBRE_CSS = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css"
// OpenFreeMap Fiord: a quiet night-blue basemap that sits with the marble.
const MAP_STYLE = "https://tiles.openfreemap.org/styles/fiord"

function toPlace(f: { geometry?: { coordinates?: number[] }; properties?: Record<string, string> }): Place | null {
    const p = f.properties ?? {}
    const [lon, lat] = f.geometry?.coordinates ?? []
    if (typeof lat !== "number" || typeof lon !== "number") return null
    const street = [p.housenumber, p.street].filter(Boolean).join(" ")
    const line1 = p.name || street || p.city || ""
    const town = p.city || p.town || p.village || p.district || p.county || ""
    const line2 = [p.name && street ? street : "", town, p.state, p.country && p.country !== "United States" ? p.country : ""].filter(Boolean).join(", ")
    if (!line1) return null
    return { line1, line2, label: [line1, line2].filter(Boolean).join(", "), lat, lon }
}

let maplibrePromise: Promise<any> | null = null
function loadMapLibre(): Promise<any> {
    if (!maplibrePromise) {
        if (!document.querySelector(`link[href="${MAPLIBRE_CSS}"]`)) {
            const l = document.createElement("link")
            l.rel = "stylesheet"
            l.href = MAPLIBRE_CSS
            document.head.appendChild(l)
        }
        const url: string = MAPLIBRE_JS
        maplibrePromise = import(/* @vite-ignore */ url).then((m: any) => m.default ?? m)
    }
    return maplibrePromise
}

/**
 * The meeting map: the picked spot's pin, and around where Prat comes from and goes next the area
 * he can reach in 15 minutes by walking and the subway (a plain circle where there's no timetable).
 * Where the areas overlap the fill doubles, so the good area glows.
 */
function MapView({ place, areas, km, accent }: { place: Place | null; areas: Area[]; km: number; accent: string }) {
    const ref = useRef<HTMLDivElement>(null)
    const map = useRef<any>(null)
    const lib = useRef<any>(null)
    const marker = useRef<any>(null)
    const tags = useRef<any[]>([])
    const [ready, setReady] = useState(false)
    const [failed, setFailed] = useState(false)
    const ringKey = areas.map((a) => `${a.name}:${a.lat},${a.lon}:${a.id ?? "circle"}`).join("|") + `@${km}`

    useEffect(() => {
        let gone = false
        const start = place ?? (areas.length ? centroid(areas) : BIAS)
        loadMapLibre()
            .then((ml) => {
                if (gone || !ref.current || map.current) return
                lib.current = ml
                map.current = new ml.Map({
                    container: ref.current,
                    style: MAP_STYLE,
                    center: [start.lon, start.lat],
                    zoom: areas.length ? 13 : 15,
                    attributionControl: false,
                    cooperativeGestures: true,
                })
                map.current.scrollZoom.disable()
                // Credits collapse to the small (i) button, and phones pinch to zoom instead of buttons.
                map.current.addControl(new ml.AttributionControl({ compact: true }), "bottom-right")
                if (!window.matchMedia?.("(pointer: coarse)").matches) map.current.addControl(new ml.NavigationControl({ showCompass: false }), "bottom-left")
                map.current.once("load", () => {
                    ref.current?.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show")
                    map.current.addSource("xfs-halo", { type: "geojson", data: { type: "FeatureCollection", features: [] } })
                    map.current.addLayer({ id: "xfs-halo-fill", type: "fill", source: "xfs-halo", paint: { "fill-color": accent, "fill-opacity": 0, "fill-opacity-transition": { duration: 700 } } })
                    map.current.addLayer({ id: "xfs-halo-line", type: "line", source: "xfs-halo", paint: { "line-color": accent, "line-width": 1.2, "line-dasharray": [2, 2.5], "line-opacity": 0, "line-opacity-transition": { duration: 700 } } })
                    if (!gone) setReady(true)
                })
            })
            .catch(() => !gone && setFailed(true))
        return () => {
            gone = true
        }
        // The map is made once; the effects below move it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Areas and their neighborhood tags.
    useEffect(() => {
        const m = map.current
        const ml = lib.current
        if (!ready || !m || !ml) return
        m.getSource("xfs-halo")?.setData({
            type: "FeatureCollection",
            features: areas.map((a) => ({ type: "Feature", properties: { name: a.name }, geometry: areaGeometry(a, km) })),
        })
        const on = areas.length > 0
        m.setPaintProperty("xfs-halo-fill", "fill-opacity", on ? 0.09 : 0)
        m.setPaintProperty("xfs-halo-line", "line-opacity", on ? 0.5 : 0)
        tags.current.forEach((t) => t.remove())
        tags.current = areas.map((a) => {
            const el = document.createElement("span")
            el.className = "xfs-halo-tag"
            el.textContent = shortHood(a.name)
            return new ml.Marker({ element: el, anchor: "center" }).setLngLat([a.lon, a.lat]).addTo(m)
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready, ringKey])

    // The picked spot's pin, and a frame that holds the areas and the pin.
    useEffect(() => {
        const m = map.current
        const ml = lib.current
        if (!ready || !m || !ml) return
        if (place) {
            if (!marker.current) {
                const el = document.createElement("div")
                el.className = "xfs-pin"
                el.innerHTML = `<span class="xfs-pin-pulse" style="background:${accent}"></span><svg width="30" height="38" viewBox="0 0 30 38" aria-hidden="true"><path d="M15 37s12-12.6 12-22A12 12 0 0 0 3 15c0 9.4 12 22 12 22z" fill="${accent}"/><circle cx="15" cy="15" r="4.6" fill="${ON}"/></svg>`
                marker.current = new ml.Marker({ element: el, anchor: "bottom" }).setLngLat([place.lon, place.lat]).addTo(m)
            } else marker.current.setLngLat([place.lon, place.lat])
        } else {
            marker.current?.remove()
            marker.current = null
        }
        if (areas.length) {
            const pts = [...areas.flatMap((a) => mainOutline(a, km)), ...(place ? [[place.lon, place.lat] as [number, number]] : [])]
            const lons = pts.map((p) => p[0])
            const lats = pts.map((p) => p[1])
            m.fitBounds(
                [
                    [Math.min(...lons), Math.min(...lats)],
                    [Math.max(...lons), Math.max(...lats)],
                ],
                { padding: { top: place ? 78 : 24, bottom: 24, left: 24, right: 24 }, duration: 900, maxZoom: 15 },
            )
        } else if (place) m.flyTo({ center: [place.lon, place.lat], zoom: 15, speed: 1.4 })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready, place?.lat, place?.lon, ringKey])

    useEffect(() => () => map.current?.remove(), [])

    const gmaps = place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.label)}` : ""
    const where = areas.map((a) => shortHood(a.name)).join(" and ")
    return (
        <div className="xfs-map">
            {failed ? (
                <div className="xfs-map-fallback">
                    <Icon name="pin" size={28} color={accent} />
                </div>
            ) : (
                <div ref={ref} className="xfs-map-canvas" role="img" aria-label={place ? `Map of ${place.label}` : `Map around ${where}`} />
            )}
            {place ? (
                <div className="xfs-map-chip">
                    <Icon name="pin" size={16} color={accent} />
                    <span>
                        <b>{place.line1}</b>
                        {place.line2 ? <span>{place.line2}</span> : null}
                    </span>
                    <a href={gmaps} target="_blank" rel="noreferrer">
                        Directions
                    </a>
                </div>
            ) : null}
        </div>
    )
}

/**
 * Cafes inside every area, nearest the fairest spot first: Photon matches names, so it asks for
 * both "coffee" and "cafe" within about a kilometer. Free, and only the map point leaves the page.
 */
async function suggestSpots(meet: LatLon, areas: Area[], km: number, signal: AbortSignal): Promise<Place[]> {
    const dLat = 0.9 / 110.574
    const dLon = 0.9 / (111.32 * Math.cos((meet.lat * Math.PI) / 180))
    const bbox = [meet.lon - dLon, meet.lat - dLat, meet.lon + dLon, meet.lat + dLat].map((x) => x.toFixed(5)).join(",")
    const lists = await Promise.all(
        ["coffee", "cafe"].map((q) =>
            fetch(`${GEOCODER}?q=${q}&osm_tag=amenity:cafe&limit=20&lang=en&lat=${meet.lat}&lon=${meet.lon}&bbox=${bbox}`, { signal })
                .then((r) => r.json())
                .then((d: { features?: any[] }) => (d.features ?? []).map(toPlace))
                .catch(() => [] as (Place | null)[]),
        ),
    )
    // One branch per chain: "Joe Coffee" and "Joe Coffee Company" count once.
    const chain = (name: string) =>
        name.toLowerCase().replace(/\b(the|company|co|coffee|cafe|café|roasters?|bar|shop|bakery)\b|[^a-z\u00c0-\u024f]/g, "") || name
    const seen = new Set<string>()
    return lists
        .flat()
        .filter((p): p is Place => !!p && fitsHalo(p, areas, km))
        .sort((a, b) => kmBetween(a, meet) - kmBetween(b, meet))
        .filter((p) => !seen.has(chain(p.line1)) && !!seen.add(chain(p.line1)))
        .slice(0, 3)
}

/**
 * Free-text place with live suggestions; picking one drops a map down. Near a meeting of
 * Prat's, the map shows the 15-minute areas first with a few cafes that work for both, and
 * spots outside the areas are dimmed and can't be picked.
 */
function AddressPicker({
    value,
    initial,
    onChange,
    accent,
    invalid,
    near,
    center,
    areas,
    meet,
    halo,
    onSearchDown,
}: {
    value: string
    initial: Place | null
    onChange: (v: string, place: Place | null) => void
    /** The search service failed or timed out, so a typed address has to do. */
    onSearchDown: (down: boolean) => void
    accent: string
    invalid: boolean
    near?: string
    center?: LatLon
    areas: Area[]
    /** Where suggestions and searches lean: the fairest spot between the areas. */
    meet: LatLon | null
    halo: Halo | null
}) {
    const [q, setQ] = useState(value)
    const [results, setResults] = useState<Place[]>([])
    const [open, setOpen] = useState(false)
    const [active, setActive] = useState(-1)
    const [place, setPlace] = useState<Place | null>(initial && initial.label === value ? initial : null)
    const [searching, setSearching] = useState(false)
    const [down, setDown] = useState(false)
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const ctrl = useRef<AbortController | null>(null)
    const km = halo?.km ?? 0
    const markDown = (v: boolean) => {
        setDown(v)
        onSearchDown(v)
    }
    const fits = (p: LatLon) => !areas.length || fitsHalo(p, areas, km)
    const bias = useRef(meet ?? (areas.length ? centroid(areas) : (center ?? BIAS)))
    const [suggested, setSuggested] = useState<Place[]>([])
    const areaKey = areas.map((a) => `${a.name}:${a.id ?? "circle"}`).join("|")
    useEffect(() => {
        if (!meet || !areas.length) {
            setSuggested([])
            return
        }
        const c = new AbortController()
        suggestSpots(meet, areas, km, c.signal).then((list) => !c.signal.aborted && setSuggested(list))
        return () => c.abort()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [areaKey, meet?.lat, meet?.lon])
    useEffect(() => {
        if (areas.length) {
            bias.current = meet ?? centroid(areas)
            return
        }
        let gone = false
        areaBias(near, center).then((b) => {
            if (!gone) bias.current = b
        })
        return () => {
            gone = true
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [near, areaKey, meet?.lat, meet?.lon])

    const search = (text: string) => {
        if (timer.current) clearTimeout(timer.current)
        ctrl.current?.abort()
        if (text.trim().length < 3) {
            setResults([])
            setSearching(false)
            return
        }
        setSearching(true)
        timer.current = setTimeout(() => {
            const c = new AbortController()
            ctrl.current = c
            // A search that hangs counts as down after 6 seconds.
            let slow = false
            const limit = setTimeout(() => {
                slow = true
                c.abort()
            }, 6000)
            const url = `${GEOCODER}?q=${encodeURIComponent(text.trim())}&limit=8&lang=en&lat=${bias.current.lat}&lon=${bias.current.lon}`
            fetch(url, { signal: c.signal })
                .then((r) => r.json())
                .then((d: { features?: any[] }) => {
                    const seen = new Set<string>()
                    const list = (d.features ?? []).map(toPlace).filter((p): p is Place => !!p && !seen.has(p.label) && !!seen.add(p.label))
                    // Spots inside the halo first; the rest stay visible, dimmed.
                    const sorted = [...list.filter(fits), ...list.filter((p) => !fits(p))]
                    setResults(sorted.slice(0, 5))
                    setActive(-1)
                    setOpen(true)
                    markDown(false)
                })
                .catch(() => {
                    if (slow || !c.signal.aborted) markDown(true)
                })
                .finally(() => {
                    clearTimeout(limit)
                    if (ctrl.current === c) setSearching(false)
                })
        }, 260)
    }

    const choose = (p: Place) => {
        if (!fits(p)) return
        setQ(p.label)
        setPlace(p)
        setOpen(false)
        setResults([])
        onChange(p.label, p)
    }

    // Phones keep the short prompt; the map's tags already say where.
    const where = areas.length && window.innerWidth >= 560 ? ` near ${areas.map((a) => shortHood(a.name)).join(" or ")}` : ""
    const showMap = !!place || areas.length > 0
    const fromWhere = `${halo?.minutes ?? 15} minutes from ${areas.map((a) => shortHood(a.name)).join(" and ")}`
    return (
        <div className="xfs-addr">
            <div style={{ position: "relative" }}>
                <span className="xfs-addr-icon" aria-hidden="true">
                    <Icon name="search" size={16} color={MUTE} />
                </span>
                <input
                    className={`xfs-input${invalid ? " err" : ""}`}
                    style={{ paddingLeft: 40 }}
                    placeholder={`Search a cafe or address${where}`}
                    role="combobox"
                    aria-label="Your place"
                    aria-expanded={open && results.length > 0}
                    aria-controls="xfs-addr-list"
                    aria-activedescendant={active >= 0 ? `xfs-addr-${active}` : undefined}
                    autoComplete="off"
                    value={q}
                    onChange={(e) => {
                        setQ(e.target.value)
                        setPlace(null)
                        onChange(e.target.value, null)
                        search(e.target.value)
                    }}
                    onFocus={() => results.length && setOpen(true)}
                    onBlur={() => setTimeout(() => setOpen(false), 150)}
                    onKeyDown={(e) => {
                        if (!open || !results.length) return
                        if (e.key === "ArrowDown") {
                            e.preventDefault()
                            setActive((a) => Math.min(results.length - 1, a + 1))
                        } else if (e.key === "ArrowUp") {
                            e.preventDefault()
                            setActive((a) => Math.max(0, a - 1))
                        } else if (e.key === "Enter" && active >= 0) {
                            e.preventDefault()
                            choose(results[active])
                        } else if (e.key === "Escape") setOpen(false)
                    }}
                />
                {searching ? <span className="xfs-addr-spin" aria-hidden="true" /> : null}
                {open && results.length ? (
                    <ul id="xfs-addr-list" role="listbox" className="xfs-addr-list">
                        {results.map((p, i) => {
                            const far = !fits(p)
                            return (
                                <li
                                    key={p.label}
                                    id={`xfs-addr-${i}`}
                                    role="option"
                                    aria-selected={i === active}
                                    aria-disabled={far || undefined}
                                    title={far ? `More than ${halo?.minutes ?? 15} minutes from where Prat will be` : undefined}
                                    className={`${i === active ? "act" : ""}${far ? " far" : ""}`}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onMouseEnter={() => setActive(i)}
                                    onClick={() => choose(p)}
                                >
                                    <Icon name="pin" size={16} color={i === active && !far ? accent : MUTE} />
                                    <span>
                                        <b>{p.line1}</b>
                                        {p.line2 ? <span>{p.line2}</span> : null}
                                    </span>
                                    {far ? <em>too far</em> : null}
                                </li>
                            )
                        })}
                    </ul>
                ) : null}
            </div>
            {down ? <p className="xfs-addr-down">Place search isn’t answering right now. Type the full address and it will go through.</p> : null}
            {!place && suggested.length ? (
                <div className="xfs-suggest" role="group" aria-label={`Cafes ${fromWhere}`}>
                    <span>{fromWhere}:</span>
                    {suggested.map((p) => (
                        <button key={p.label} type="button" title={p.label} onClick={() => choose(p)}>
                            <Icon name="pin" size={13} color={accent} />
                            {p.line1}
                        </button>
                    ))}
                </div>
            ) : null}
            <div className={`xfs-map-wrap${showMap ? " on" : ""}`}>{showMap ? <MapView place={place} areas={areas} km={km} accent={accent} /> : null}</div>
        </div>
    )
}

interface ZoneRow {
    id: string
    name: string
    cities: string
    gmt: string
    time: string
    key: string
}

/**
 * Searchable time zone picker. Rows show the zone, its main cities, the time there now
 * and the GMT offset, so a visitor can match their own clock at a glance. The list opens
 * in a portal so the card's clipping and Framer's transforms never cut it off.
 */
function ZonePicker({ value, onChange, h24, device }: { value: string; onChange: (tz: string) => void; h24: boolean; device: string | null }) {
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState("")
    const [active, setActive] = useState(0)
    const [now, setNow] = useState(() => new Date())
    const [pos, setPos] = useState<{ left: number; width: number; maxH: number; top?: number; bottom?: number } | null>(null)
    // Phones get a sheet pinned to the screen: no anchoring math for Safari's moving
    // toolbars and keyboard to break, and the page behind it can't scroll.
    const [sheet, setSheet] = useState(false)
    const btnRef = useRef<HTMLButtonElement>(null)
    const popRef = useRef<HTMLDivElement>(null)
    const listRef = useRef<HTMLDivElement>(null)
    const inputRef = useRef<HTMLInputElement>(null)

    const sections = useMemo(() => {
        if (!open) return []
        const toRow = (z: Zone, key: string): ZoneRow => ({
            id: z.id,
            name: z.name,
            cities: z.cities,
            gmt: gmtLabel(offsetMin(z.id, now)),
            time: clock(now.toISOString(), z.id, h24),
            key: `${key}:${z.id}`,
        })
        const terms = fold(query.trim()).split(/\s+/).filter(Boolean)
        const hit = (z: Zone) => {
            if (!terms.length) return true
            const hay = fold(`${z.name} ${z.cities} ${z.keys ?? ""} ${gmtLabel(offsetMin(z.id, now))} ${z.id.replace(/_/g, " ")}`)
            return terms.every((t) => hay.includes(t))
        }
        const out: { title: string; rows: ZoneRow[] }[] = []
        if (!terms.length) {
            if (!zoneById(value)) out.push({ title: "Selected", rows: [toRow({ id: value, name: zoneLong(value), cities: city(value) }, "sel")] })
            const mine = device ? zoneById(device) : undefined
            if (mine && mine.id !== value) out.push({ title: "Your device", rows: [toRow(mine, "dev")] })
        }
        for (const g of ZONE_GROUPS) {
            const zs = g.zones.filter(hit)
            if (!g.fixed) zs.sort((a, b) => offsetMin(a.id, now) - offsetMin(b.id, now))
            if (zs.length) out.push({ title: g.title, rows: zs.map((z) => toRow(z, g.title)) })
        }
        return out
    }, [open, query, now, h24, value, device])
    const flat = useMemo(() => sections.flatMap((x) => x.rows), [sections])

    const place = () => {
        const r = btnRef.current?.getBoundingClientRect()
        if (!r) return
        const vw = window.innerWidth
        const vh = window.innerHeight
        const width = vw < 520 ? r.width : Math.min(Math.max(r.width, 360), vw - 16)
        const left = Math.max(8, Math.min(r.left, vw - width - 8))
        const below = vh - r.bottom - 14
        const above = r.top - 14
        const up = below < 300 && above > below
        const maxH = Math.min(460, up ? above : below)
        setPos(up ? { left, width, maxH, bottom: vh - r.top + 6 } : { left, width, maxH, top: r.bottom + 6 })
    }

    const show = () => {
        setNow(new Date())
        setQuery("")
        const phone = window.matchMedia?.("(max-width: 640px)").matches ?? false
        setSheet(phone)
        if (!phone) place()
        setOpen(true)
    }

    const choose = (id: string) => {
        onChange(id)
        setOpen(false)
        btnRef.current?.focus()
    }

    const move = (d: number) => {
        const n = Math.max(0, Math.min(flat.length - 1, active + d))
        setActive(n)
        document.getElementById(`xfs-tzo-${n}`)?.scrollIntoView({ block: "nearest" })
    }

    const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === "ArrowDown") {
            e.preventDefault()
            move(1)
        } else if (e.key === "ArrowUp") {
            e.preventDefault()
            move(-1)
        } else if (e.key === "Enter") {
            e.preventDefault()
            if (flat[active]) choose(flat[active].id)
        } else if (e.key === "Escape") {
            e.preventDefault()
            setOpen(false)
            btnRef.current?.focus()
        } else if (e.key === "Tab") {
            setOpen(false)
        }
    }

    useEffect(() => {
        if (!open) return
        setActive(Math.max(0, flat.findIndex((r) => r.id === value)))
        // Phones get the list first, not a keyboard covering it.
        if (!window.matchMedia?.("(pointer: coarse)").matches) inputRef.current?.focus({ preventScroll: true })
        requestAnimationFrame(() => {
            const list = listRef.current
            const el = list?.querySelector<HTMLElement>('[aria-selected="true"]')
            if (list && el) list.scrollTop = el.offsetTop - list.clientHeight / 2 + el.offsetHeight / 2
        })
        if (sheet) {
            // The backdrop closes the sheet. Lock the page so a drag scrolls the list, not the site.
            const html = document.documentElement
            const prev = [html.style.overflow, document.body.style.overflow]
            html.style.overflow = "hidden"
            document.body.style.overflow = "hidden"
            const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setOpen(false)
            window.addEventListener("keydown", esc)
            return () => {
                html.style.overflow = prev[0]
                document.body.style.overflow = prev[1]
                window.removeEventListener("keydown", esc)
            }
        }
        const outside = (e: Event) => {
            const t = e.target as Node
            if (!popRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false)
        }
        const reflow = (e: Event) => {
            if (!popRef.current?.contains(e.target as Node)) place()
        }
        document.addEventListener("mousedown", outside)
        window.addEventListener("resize", reflow)
        window.addEventListener("scroll", reflow, true)
        return () => {
            document.removeEventListener("mousedown", outside)
            window.removeEventListener("resize", reflow)
            window.removeEventListener("scroll", reflow, true)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open])

    const current = zoneById(value)
    let index = -1
    return (
        <>
            <button
                ref={btnRef}
                id="xfs-tz"
                type="button"
                className="xfs-input xfs-tzbtn"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={`Time zone: ${current?.name ?? zoneLong(value)}, ${gmtLabel(offsetMin(value, new Date()))}`}
                onClick={() => (open ? setOpen(false) : show())}
                onKeyDown={(e) => {
                    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                        e.preventDefault()
                        show()
                    }
                }}
            >
                <span className="xfs-tzval">
                    <span className="n">{current?.name ?? zoneLong(value)}</span>
                    <span className="g">{gmtLabel(offsetMin(value, new Date()))}</span>
                </span>
                <Icon name="chevron" size={16} color={MUTE} />
            </button>
            {open && (sheet || pos)
                ? createPortal(
                      <>
                      {sheet ? <div className="xfs-sheet-backdrop" onClick={() => setOpen(false)} aria-hidden="true" /> : null}
                      <div
                          ref={popRef}
                          className={`xfs-tzpop${sheet ? " sheet" : ""}`}
                          role={sheet ? "dialog" : undefined}
                          aria-modal={sheet ? true : undefined}
                          aria-label={sheet ? "Choose a time zone" : undefined}
                          style={sheet || !pos ? undefined : { left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}
                          onKeyDown={onKey}
                      >
                          {sheet ? (
                              <div className="xfs-sheet-head">
                                  <span>Time zone</span>
                                  <button type="button" aria-label="Close" onClick={() => setOpen(false)}>
                                      Done
                                  </button>
                              </div>
                          ) : null}
                          <div className="xfs-tzsearch">
                              <Icon name="search" size={16} color={MUTE} />
                              <input
                                  ref={inputRef}
                                  type="text"
                                  role="combobox"
                                  aria-label="Search time zones"
                                  aria-expanded="true"
                                  aria-controls="xfs-tzlist"
                                  aria-activedescendant={flat[active] ? `xfs-tzo-${active}` : undefined}
                                  autoComplete="off"
                                  spellCheck={false}
                                  placeholder="Search city or country"
                                  value={query}
                                  onChange={(e) => {
                                      setQuery(e.target.value)
                                      setActive(0)
                                      if (listRef.current) listRef.current.scrollTop = 0
                                  }}
                              />
                          </div>
                          <div ref={listRef} id="xfs-tzlist" role="listbox" aria-label="Time zones" className="xfs-tzlist">
                              {sections.map((sec) => (
                                  <div key={sec.title} role="group" aria-label={sec.title}>
                                      <div className="xfs-tzhead" aria-hidden="true">
                                          {sec.title}
                                      </div>
                                      {sec.rows.map((r) => {
                                          index += 1
                                          const i = index
                                          return (
                                              <div
                                                  key={r.key}
                                                  id={`xfs-tzo-${i}`}
                                                  role="option"
                                                  aria-selected={r.id === value}
                                                  className={`xfs-tzopt${i === active ? " act" : ""}`}
                                                  onMouseDown={(e) => e.preventDefault()}
                                                  onMouseMove={() => i !== active && setActive(i)}
                                                  onClick={() => choose(r.id)}
                                              >
                                                  <div style={{ minWidth: 0, flex: 1 }}>
                                                      <div className="n">{r.name}</div>
                                                      <div className="c">{r.cities}</div>
                                                  </div>
                                                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                                                      <div className="t">{r.time}</div>
                                                      <div className="c">{r.gmt}</div>
                                                  </div>
                                              </div>
                                          )
                                      })}
                                  </div>
                              ))}
                              {flat.length === 0 ? <div className="xfs-tzempty">No matches</div> : null}
                          </div>
                      </div>
                      </>,
                      document.body
                  )
                : null}
        </>
    )
}

type Moving = {
    name: string
    email: string
    start: string
    end: string
    location: string
    phone: string
    status: "open" | "cancelled" | "past"
}
const RESCHEDULE_RE = /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{22}$/i
/**
 * Coffee with Prat at lazarusvp.com/booktime. A copy of the xfund.com/booktime
 * component (xfund-pipeline), restyled for Lazarus: night-blue glass, a grotesk,
 * and places that follow where Prat is each day (each slot's area and places,
 * from 📍 events on his calendar). The Lazarus booking API checks his calendars.
 * Add ?xfs_test=1 to the page URL to run the whole flow without booking.
 *
 * @framerIntrinsicWidth 1040
 * @framerSupportedLayoutWidth fixed
 * @framerSupportedLayoutHeight auto
 */
export default function JointScheduler(props: JointSchedulerProps) {
    const { apiURL, title, hosts, contactEmail, accent, center, switchTo } = props
    // /booktime/<name> pages book that person; /booktime books the endpoint in apiURL.
    const [endpoint, setEndpoint] = useState(apiURL)
    const apiBase = apiURL.replace(/\/[^/?]+(\?.*)?$/, "")
    // The commute areas live beside the schedule: .../api/booktime/commute/<neighborhood>.
    const commuteBase = apiBase.replace(/\/schedule$/, "")
    const [meta, setMeta] = useState({ title, byline: hosts, contact: contactEmail, organizer: "" })
    // Event setup from the API: lengths offered, in-person places, phone question, description line.
    const [event, setEvent] = useState<EventSetup>({
        lengths: [30, 60],
        places: null,
        askPhone: false,
        details: "",
        askFirm: true,
        location: "zoom",
        allowCustomPlace: false,
        phoneRequired: false,
        off: false,
        dailyPlaces: false,
    })
    // /booktime/<host> with several events shows a menu first (like a Calendly profile).
    const [profile, setProfile] = useState<Profile | null>(null)
    const [mode, setMode] = useState<"event" | "profile">("event")
    const [ownPlace, setOwnPlace] = useState(false)
    // The guest's own spot as picked from the search list, with its coordinates for the halo check.
    const [spotPlace, setSpotPlace] = useState<Place | null>(null)
    const [halo, setHalo] = useState<Halo | null>(null)
    const [shapes, setShapes] = useState<Record<string, MultiPolygon | null>>({})
    const [searchDown, setSearchDown] = useState(false)
    const [tz, setTz] = useState(DEFAULT_ZONE)
    const [h24, setH24] = useState(false)
    const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading")
    const [step, setStep] = useState<"pick" | "details" | "done">("pick")
    const [slots, setSlots] = useState<Slot[]>([])
    const [month, setMonth] = useState("")
    const [day, setDay] = useState("")
    const [pick, setPick] = useState<Slot | null>(null)
    const [form, setForm] = useState({ name: "", email: "", firm: "", note: "", phone: "", location: "", _hp: "" })
    const [guests, setGuests] = useState<string[]>([])
    const [guestDraft, setGuestDraft] = useState("")
    const [showGuests, setShowGuests] = useState(false)
    const [errors, setErrors] = useState<Record<string, string>>({})
    const [notice, setNotice] = useState("")
    const [busy, setBusy] = useState(false)
    const [result, setResult] = useState<{ pending: boolean; dryRun: boolean } | null>(null)
    const [testMode, setTestMode] = useState(false)
    const [video, setVideo] = useState("Zoom")
    const [weekStart, setWeekStart] = useState(0)
    const [, setLocaleTick] = useState(0)
    const [deviceTz, setDeviceTz] = useState<string | null>(null)
    const [minutes, setMinutes] = useState(30)
    // ?reschedule=<token> from an invite: the meeting being moved, and whether the link worked.
    const [moving, setMoving] = useState<Moving | null>(null)
    const [badLink, setBadLink] = useState(false)
    const timesRef = useRef<HTMLDivElement>(null)
    const cardRef = useRef<HTMLDivElement>(null)
    const firstStep = useRef(true)
    const listRef = useRef<HTMLDivElement>(null)
    const loadSeq = useRef(0)
    // Motion direction: steps move forward or back, months next or previous.
    const viewDir = useRef<"fwd" | "back" | "">("")
    const monthDir = useRef<"next" | "prev" | "">("")
    // True while the zone is a guess (device or network), so the API's network zone may replace it.
    const autoZone = useRef(true)

    // Only the latest request lands, so quick length switches never show stale times.
    const load = (keepDay = false, length: number = minutes, url = endpoint) => {
        const seq = ++loadSeq.current
        setPhase((p) => (p === "ready" && keepDay ? p : "loading"))
        fetch(`${url}${url.includes("?") ? "&" : "?"}minutes=${length}`, { cache: "no-store" })
            .then((r) => {
                if (r.status === 404 && url.includes("/booking/")) setBadLink(true)
                return r.ok ? r.json() : Promise.reject(r.status)
            })
            .then((d: {
                slots?: Slot[]
                video?: string
                title?: string
                byline?: string
                contact?: string
                organizer?: string
                minutes?: number
                lengths?: number[]
                places?: string[] | null
                askPhone?: boolean
                details?: string
                askFirm?: boolean
                location?: "zoom" | "in_person" | "phone"
                allowCustomPlace?: boolean
                phoneRequired?: boolean
                off?: boolean
                dailyPlaces?: boolean
                halo?: Halo | null
                visitor?: { timeZone?: string | null }
                booking?: Moving
            }) => {
                if (seq !== loadSeq.current) return
                // Privacy browsers (Tor, Brave, Firefox's fingerprinting protection) report UTC. Use the
                // zone of the visitor's network instead, unless they chose a zone themselves.
                const net = d.visitor?.timeZone
                if (autoZone.current && net && safeZone(net) === net && isMaskedZone(browserZone())) {
                    autoZone.current = false
                    setTz(matchZone(net) ?? net)
                }
                startTransition(() => {
                    if (d.booking) setMoving(d.booking)
                    setSlots(d.slots ?? [])
                    setHalo(d.halo ?? null)
                    if (d.video) setVideo(d.video)
                    if (d.minutes) setMinutes(d.minutes)
                    if (d.lengths?.length)
                        setEvent({
                            lengths: d.lengths,
                            places: d.places ?? null,
                            askPhone: !!d.askPhone,
                            details: d.details ?? "",
                            askFirm: d.askFirm !== false,
                            location: d.location ?? (d.places ? "in_person" : "zoom"),
                            allowCustomPlace: !!d.allowCustomPlace,
                            phoneRequired: !!d.phoneRequired,
                            off: !!d.off,
                            dailyPlaces: !!d.dailyPlaces,
                        })
                    setMeta((m) => ({
                        title: d.title || m.title,
                        byline: d.byline || m.byline,
                        contact: m.contact || d.contact || "",
                        organizer: d.organizer || m.organizer,
                    }))
                    setPhase("ready")
                })
            })
            .catch(() => {
                if (seq === loadSeq.current) startTransition(() => setPhase("error"))
            })
    }

    // From the menu into one event; the URL gets ?e= so the link can be shared and Back returns to the menu.
    const openEvent = (ev: ProfileEvent, push = true) => {
        const url = `${apiBase}/${ev.slug}`
        if (push && profile) {
            const u = new URL(window.location.href)
            u.searchParams.set("e", ev.segment || "main")
            u.searchParams.delete("month")
            u.searchParams.delete("date")
            window.history.pushState({ xfsEvent: ev.slug }, "", u)
        }
        setEndpoint(url)
        setMode("event")
        setPick(null)
        setStep("pick")
        setDay("")
        setMonth("")
        setNotice("")
        setOwnPlace(false)
        setSpotPlace(null)
        setForm((f) => ({ ...f, location: "" }))
        setMeta((x) => ({ ...x, title: ev.title }))
        load(false, 0, url)
    }
    const backToMenu = () => {
        if (!profile) return
        const u = new URL(window.location.href)
        if (u.searchParams.has("e")) window.history.back()
        else showMenu()
    }
    const showMenu = () => {
        if (!profile) return
        setMode("profile")
        setMeta((x) => ({ ...x, title: profile.name, byline: "Lazarus Fund", contact: profile.contact }))
        setPhase("ready")
    }
    useEffect(() => {
        if (!profile) return
        const onPop = () => {
            const seg = new URLSearchParams(window.location.search).get("e")
            const ev = seg ? profile.events.find((x) => (x.segment || "main") === seg) : undefined
            if (ev) openEvent(ev, false)
            else showMenu()
        }
        window.addEventListener("popstate", onPop)
        return () => window.removeEventListener("popstate", onPop)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [profile])

    const changeLength = (m: number) => {
        if (m === minutes) return
        setMinutes(m)
        setPick(null)
        setNotice("")
        load(true, m)
    }

    useEffect(() => {
        if (typeof window !== "undefined") {
            LOCALE = pickLocale()
            // Framer's /booktime/<host>/* redirect appends the original query with a second "?"
            // (?e=flex?xfs_test=1). Read both halves, then tidy the address bar.
            const q = new URLSearchParams(window.location.search.replace(/\?/g, "&"))
            if (window.location.search.indexOf("?", 1) > 0) {
                window.history.replaceState(window.history.state, "", `${window.location.pathname}?${q.toString()}${window.location.hash}`)
            }
            const saved = readPrefs()
            const fromLink = q.get("tz")
            // A link's ?tz= beats a zone the visitor picked before, which beats their device's zone.
            // A device that hides its zone (reports UTC) waits for the network zone from the API,
            // then falls back to Eastern. Any IANA zone maps to the list entry with the same clock,
            // so the picker always shows a named row.
            const device = browserZone()
            const link = fromLink && safeZone(fromLink) === fromLink ? fromLink : ""
            autoZone.current = !link && !saved.tz
            const start = safeZone(link || saved.tz || (isMaskedZone(device) ? DEFAULT_ZONE : device))
            setTz(matchZone(start) ?? start)
            setDeviceTz(isMaskedZone(device) ? null : matchZone(device))
            setH24(typeof saved.h24 === "boolean" ? saved.h24 : prefers24h(LOCALE))
            setWeekStart(firstWeekday(LOCALE))
            setTestMode(q.get("xfs_test") === "1")
            setLocaleTick((n) => n + 1)
            // ?minutes=60 asks for that length; the API falls back to the event's default if it isn't offered.
            const length = Number(q.get("minutes")) || 0
            if (length) setMinutes(length)
            // ?date=2026-12-03 opens that day; ?month=2026-12 opens that month on its first open day.
            // Either falls forward to the next open day when the one asked for has no times.
            const linkDate = q.get("date") ?? ""
            const linkMonth = q.get("month") ?? ""
            // The calendar shows the month of whichever day lands, so a blocked day never splits them.
            if (/^\d{4}-\d{2}-\d{2}$/.test(linkDate)) setDay(linkDate)
            else if (/^\d{4}-\d{2}$/.test(linkMonth)) setDay(`${linkMonth}-01`)
            // An invite's reschedule link: the page shows that meeting's event and moves it.
            const token = q.get("reschedule") ?? ""
            if (token) {
                if (!RESCHEDULE_RE.test(token)) {
                    setBadLink(true)
                    setPhase("error")
                    return
                }
                const url = `${apiBase}/booking/${encodeURIComponent(token)}`
                setEndpoint(url)
                load(false, 0, url)
                return
            }
            // This page books one event: the one in apiURL.
            setEndpoint(apiURL)
            load(false, length, apiURL)
            return
        }
        load()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [apiURL])

    const byDay = useMemo(() => {
        const m = new Map<string, Slot[]>()
        for (const s of slots) {
            const k = dayKey(s.start, tz)
            m.set(k, [...(m.get(k) ?? []), s])
        }
        return m
    }, [slots, tz])
    const dayKeys = useMemo(() => [...byDay.keys()].sort(), [byDay])
    const months = useMemo(() => [...new Set(dayKeys.map((k) => k.slice(0, 7)))], [dayKeys])
    // A requested day with no times (or a month opened from a link) lands on the next open day.
    const activeDay = byDay.has(day) ? day : (day && dayKeys.find((k) => k >= day)) || dayKeys[0] || ""
    const activeMonth = months.includes(month) ? month : activeDay.slice(0, 7)
    const times = byDay.get(activeDay) ?? []
    const monthIndex = months.indexOf(activeMonth)
    // Where Prat is on the picked time (or the day being viewed), and the places to meet then.
    const dayPlaces = (event.dailyPlaces ? pick?.places : undefined) ?? event.places ?? []
    const dayAreas = [...new Set(times.map((s) => s.area ?? ""))]
    const dayArea = dayAreas.length === 1 ? dayAreas[0] : ""
    const dayIndex = dayKeys.indexOf(activeDay)
    // Where Prat comes from and goes next around the picked time: the guest's spot must sit inside both
    // areas. A neighborhood's commute area loads when a time near it is picked; until then it isn't drawn.
    const pickHoods = hoodsFor(pick, halo)
    const shapeKeys = pickHoods.filter((h) => h.shaped).map((h) => shapeKey(h.name, pick?.when, halo?.v))
    useEffect(() => {
        if (!pick?.when || !halo?.v) return
        let gone = false
        for (const h of pickHoods) {
            if (!h.shaped) continue
            loadShape(commuteBase, h.name, pick.when, halo.v).then((shape) => {
                if (!gone) setShapes((m) => (shapeKey(h.name, pick.when, halo.v) in m ? m : { ...m, [shapeKey(h.name, pick.when, halo.v)]: shape }))
            })
        }
        return () => {
            gone = true
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shapeKeys.join("~"), commuteBase])
    const areasLoading = shapeKeys.some((k) => !(k in shapes))
    const areas: Area[] = areasLoading
        ? []
        : pickHoods.map(({ name, lat, lon, shaped }) => {
              const id = shapeKey(name, pick?.when, halo?.v)
              const shape = shaped ? shapes[id] : null
              return shape ? { name, lat, lon, shape, id } : { name, lat, lon }
          })
    const meet = meetFor(pick, halo, areas)
    // No listed places at this time: the guest names one, so the search box shows on its own.
    const searchOnly = event.location === "in_person" && !!event.allowCustomPlace && !dayPlaces.length
    // A new time can mean a new neighborhood: drop a listed place that isn't offered then.
    useEffect(() => {
        if (searchOnly) {
            if (!ownPlace) {
                setOwnPlace(true)
                setForm((f) => ({ ...f, location: "" }))
            }
            return
        }
        if (!event.dailyPlaces || ownPlace) return
        setForm((f) => (f.location && !dayPlaces.includes(f.location) ? { ...f, location: "" } : f))
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pick?.start, searchOnly])

    const grid = useMemo(() => {
        if (!activeMonth) return []
        const [y, m] = activeMonth.split("-").map(Number)
        const first = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() - weekStart + 7) % 7
        const count = new Date(Date.UTC(y, m, 0)).getUTCDate()
        const cells: (string | null)[] = Array(first).fill(null)
        for (let d = 1; d <= count; d++) cells.push(`${activeMonth}-${String(d).padStart(2, "0")}`)
        return cells
    }, [activeMonth, weekStart])

    const chooseDay = (k: string) => {
        setDay(k)
        calendarUrl({ date: k })
        setPick(null)
        setNotice("")
        if (typeof window !== "undefined" && window.innerWidth < 760) {
            setTimeout(() => timesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50)
        }
    }

    // Day by day through open days, without going back to the calendar. The calendar follows.
    const stepDay = (dir: number) => {
        const k = dayKeys[dayIndex + dir]
        if (!k) return
        if (k.slice(0, 7) !== activeMonth) monthDir.current = dir > 0 ? "next" : "prev"
        setMonth(k.slice(0, 7))
        chooseDay(k)
    }

    // Paging to a month shows its first open day, which is also where a copied link opens.
    const goMonth = (k: string) => {
        monthDir.current = k > activeMonth ? "next" : "prev"
        setMonth(k)
        setDay(`${k}-01`)
        setPick(null)
        calendarUrl({ month: k })
    }

    const addGuests = (raw: string) => {
        const parts = raw.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
        if (parts.length === 0) return true
        const bad = parts.find((p) => !EMAIL_RE.test(p))
        if (bad) {
            setErrors((e) => ({ ...e, guests: `"${bad}" is not an email address.` }))
            return false
        }
        const next = [...guests]
        for (const p of parts) if (!next.includes(p) && p !== form.email.trim().toLowerCase()) next.push(p)
        if (next.length > MAX_GUESTS) {
            setErrors((e) => ({ ...e, guests: `Up to ${MAX_GUESTS} guests.` }))
            return false
        }
        setGuests(next)
        setGuestDraft("")
        setErrors((e) => ({ ...e, guests: "" }))
        return true
    }

    const onGuestKey = (e: KeyboardEvent<HTMLInputElement>) => {
        if (["Enter", ",", " ", "Tab", ";"].includes(e.key) && guestDraft.trim()) {
            if (e.key !== "Tab") e.preventDefault()
            addGuests(guestDraft)
        } else if (e.key === "Backspace" && !guestDraft && guests.length) {
            setGuests(guests.slice(0, -1))
        }
    }

    // The times column scrolls past about six slots; a fade shows there is more below.
    const markMore = (el: HTMLDivElement) => {
        el.dataset.more = String(el.scrollHeight - el.scrollTop - el.clientHeight > 4)
        el.dataset.top = String(el.scrollTop > 4)
    }
    useEffect(() => {
        const el = listRef.current
        if (!el) return
        el.scrollTop = 0
        markMore(el)
        // The cascade plays once per list. Rows that change later (picking a time) appear at once.
        const t = setTimeout(() => el.removeAttribute("data-enter"), 450)
        return () => clearTimeout(t)
    }, [activeDay, minutes, slots])
    // Phones stack the card, so a new step can start far below the screen. Bring its top into view.
    useEffect(() => {
        if (firstStep.current) {
            firstStep.current = false
            return
        }
        if (typeof window !== "undefined" && window.innerWidth < 760) {
            cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
        }
    }, [step, mode])
    useEffect(() => {
        const el = listRef.current?.querySelector<HTMLElement>("[data-picked]")
        el?.scrollIntoView({ block: "nearest" })
    }, [pick])

    const submit = (e: FormEvent) => {
        e.preventDefault()
        if (!pick || busy) return
        if (moving) return moveMeeting()
        const errs: Record<string, string> = {}
        if (!form.name.trim()) errs.name = "Enter your name."
        if (!EMAIL_RE.test(form.email.trim())) errs.email = "Enter a valid email."
        if (event.location === "in_person") {
            if (ownPlace) {
                const listed = spotPlace && spotPlace.label === form.location ? spotPlace : null
                if (form.location.trim().length < 4) errs.location = "Enter the address or place."
                else if (pickHoods.length && !listed && !searchDown) errs.location = "Pick the spot from the list."
                else if (areas.length && listed && halo && !fitsHalo(listed, areas, halo.km))
                    errs.location = `Pick somewhere within ${halo.minutes} minutes of ${areas.map((a) => shortHood(a.name)).join(" and ")}.`
            } else if (!dayPlaces.includes(form.location)) errs.location = "Pick a place."
        }
        if (event.phoneRequired && form.phone.replace(/\D/g, "").length < 7) errs.phone = "Enter a phone number."
        if (guestDraft.trim() && !addGuests(guestDraft)) errs.guests = errors.guests || "Check the guest emails."
        setErrors(errs)
        if (Object.values(errs).some(Boolean)) return
        const draftGuests = guestDraft.trim() ? guestDraft.split(/[\s,;]+/).filter((g) => EMAIL_RE.test(g)) : []
        setBusy(true)
        setNotice("")
        fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                ...form,
                guests: [...new Set([...guests, ...draftGuests.map((g) => g.toLowerCase())])],
                start: pick.start,
                minutes,
                ...(ownPlace && spotPlace && spotPlace.label === form.location ? { placeLat: spotPlace.lat, placeLon: spotPlace.lon } : {}),
                ...(testMode ? { _test: true } : {}),
            }),
        })
            .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }))
            .then(({ status, body }) => {
                setBusy(false)
                if (body && body.ok === true) {
                    setResult({ pending: !!body.pending, dryRun: !!body.dryRun })
                    setStep("done")
                    return
                }
                if (status === 409) {
                    setPick(null)
                    setStep("pick")
                    setNotice("That time was just taken. Here are the open times now.")
                    load(true, minutes)
                } else if (status === 429) {
                    setNotice(`You already have meetings booked. Email ${meta.contact} to add another.`)
                } else if (status === 400) {
                    const why = typeof body?.error === "string" && /spot|place/.test(body.error) ? body.error : ""
                    setNotice(why ? `${why[0].toUpperCase()}${why.slice(1)}.` : "Check your name and email.")
                } else {
                    setNotice(`Booking failed. Try again or email ${meta.contact}.`)
                }
            })
            .catch(() => {
                setBusy(false)
                setNotice(`Booking failed. Check your connection, or email ${meta.contact}.`)
            })
    }

    const moveMeeting = () => {
        if (!pick || !moving) return
        setBusy(true)
        setNotice("")
        fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ start: pick.start, ...(testMode ? { _test: true } : {}) }),
        })
            .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }))
            .then(({ status, body }) => {
                setBusy(false)
                if (body && body.ok === true) {
                    setResult({ pending: !!body.pending, dryRun: !!body.dryRun })
                    setStep("done")
                    return
                }
                if (status === 409) {
                    setPick(null)
                    setStep("pick")
                    setNotice("That time was just taken. Here are the open times now.")
                    load(true, minutes)
                } else if (status === 410) {
                    setNotice(`This meeting can no longer move. Email ${meta.contact}.`)
                } else {
                    setNotice(`Rescheduling failed. Try again or email ${meta.contact}.`)
                }
            })
            .catch(() => {
                setBusy(false)
                setNotice(`Rescheduling failed. Check your connection, or email ${meta.contact}.`)
            })
    }

    const css = `
.xfs-root{container-type:inline-size;font-family:${SANS};color:${INK};color-scheme:dark}
.xfs-card{scroll-margin-top:24px;display:grid;grid-template-columns:310px 1fr;border:1px solid ${LINE};border-radius:18px;background:rgba(9,13,44,.42);-webkit-backdrop-filter:blur(24px) saturate(140%);backdrop-filter:blur(24px) saturate(140%);box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 30px 90px rgba(2,4,18,.5)}
.xfs-left{padding:32px 28px;border-right:1px solid ${LINE}}
.xfs-right{padding:32px 32px 36px;min-width:0}
.xfs-pickgrid{display:grid;grid-template-columns:minmax(0,1fr) 236px;gap:28px;align-items:start}
.xfs-days{display:grid;grid-template-columns:repeat(7,1fr);row-gap:6px}
.xfs-day{width:44px;height:44px;border-radius:50%;border:none;font:500 15px ${SANS};display:flex;align-items:center;justify-content:center;margin:0 auto;background:transparent;color:${FAINT};padding:0}
.xfs-day.on{background:rgba(214,224,255,0.13);color:${accent};font-weight:500;cursor:pointer}
.xfs-day.on:hover{background:rgba(214,224,255,0.24)}
.xfs-day.sel,.xfs-day.sel:hover{background:${accent};color:${ON}}
.xfs-back{display:inline-flex;align-items:center;gap:6px;height:32px;margin:0 0 14px;padding:0;border:none;background:none;font:500 14px ${SANS};color:${accent};cursor:pointer}
.xfs-events{display:flex;flex-direction:column;gap:12px;max-width:560px}
.xfs-event{display:flex;align-items:center;gap:16px;width:100%;padding:18px 20px;border:1px solid ${LINE};border-radius:10px;background:rgba(255,255,255,.035);text-align:left;cursor:pointer;font-family:${SANS};transition:border-color .15s,box-shadow .15s,transform .15s}
.xfs-event:hover{border-color:${accent};box-shadow:0 6px 18px rgba(2,4,18,0.21)}
.xfs-event:active{transform:translateY(1px)}
.xfs-event-main{display:flex;flex-direction:column;gap:6px;flex:1;min-width:0}
.xfs-event .t{font:500 17px ${SANS};color:${INK}}
.xfs-event .m{display:flex;flex-wrap:wrap;gap:6px 16px;font:14px ${SANS};color:${MUTE}}
.xfs-event .m>span{display:inline-flex;align-items:center;gap:6px}
.xfs-event .d{font:14px ${SANS};color:${BODY}}
.xfs-event-go{display:flex;width:36px;height:36px;border-radius:50%;align-items:center;justify-content:center;background:rgba(214,224,255,0.1);flex-shrink:0;transition:background .15s}
.xfs-event:hover .xfs-event-go{background:rgba(214,224,255,0.19)}
.xfs-addr{display:flex;flex-direction:column}
.xfs-addr-icon{position:absolute;left:14px;top:16px;display:flex;pointer-events:none}
.xfs-addr-spin{position:absolute;right:14px;top:16px;width:16px;height:16px;border:2px solid ${LINE};border-top-color:${accent};border-radius:50%;animation:xfs-spin .7s linear infinite}
@keyframes xfs-spin{to{transform:rotate(360deg)}}
.xfs-addr-list{position:absolute;z-index:5;left:0;right:0;top:calc(100% + 6px);margin:0;padding:6px 0;list-style:none;background:${GLASS};-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);border:1px solid ${LINE};border-radius:10px;box-shadow:0 2px 6px rgba(2,4,18,0.18),0 16px 40px rgba(2,4,18,0.42)}
.xfs-addr-list li{display:flex;align-items:flex-start;gap:10px;padding:10px 14px;cursor:pointer}
.xfs-addr-list li.act{background:rgba(238,242,255,.08)}
.xfs-addr-list li>span{display:flex;flex-direction:column;min-width:0}
.xfs-addr-list b{font:500 15px ${SANS};color:${INK}}
.xfs-addr-list li>span>span{font:13px ${SANS};color:${MUTE};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xfs-map-wrap{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .32s cubic-bezier(.2,.8,.3,1),opacity .25s,margin .32s;margin-top:0}
.xfs-map-wrap.on{grid-template-rows:1fr;opacity:1;margin-top:12px}
.xfs-map-wrap>*{min-height:0;overflow:hidden}
.xfs-map{position:relative;height:260px;border:1px solid ${LINE};border-radius:12px;overflow:hidden;background:#0d1236}
.xfs-map-canvas{position:absolute;inset:0}
.xfs-map-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:repeating-linear-gradient(0deg,#0d1236 0 23px,rgba(238,242,255,.06) 23px 24px),repeating-linear-gradient(90deg,transparent 0 23px,rgba(238,242,255,.06) 23px 24px)}
.xfs-map-chip{position:absolute;left:10px;right:10px;top:10px;display:flex;align-items:center;gap:10px;padding:10px 12px;background:rgba(12,17,52,.86);border:1px solid ${LINE};border-radius:10px;box-shadow:0 4px 14px rgba(2,4,18,0.3);backdrop-filter:blur(6px)}
.xfs-map-chip>span{display:flex;flex-direction:column;flex:1;min-width:0}
.xfs-map-chip b{font:500 14px ${SANS};color:${INK};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xfs-map-chip>span>span{font:13px ${SANS};color:${MUTE};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xfs-map-chip a{font:500 13px ${SANS};color:${accent};text-decoration:none;white-space:nowrap}
.xfs-pin{position:relative;width:30px;height:38px;filter:drop-shadow(0 3px 4px rgba(0,0,0,.25))}
.xfs-pin svg{position:relative;display:block}
.xfs-pin-pulse{position:absolute;left:50%;bottom:-6px;width:14px;height:14px;margin-left:-7px;border-radius:50%;opacity:.35;animation:xfs-pulse 1.8s ease-out infinite}
@keyframes xfs-pulse{0%{transform:scale(.6);opacity:.45}100%{transform:scale(2.6);opacity:0}}
.xfs-root .maplibregl-ctrl-group{border-radius:8px;box-shadow:0 2px 8px rgba(2,4,18,0.36)}
.xfs-root .maplibregl-ctrl-attrib{font-size:10px}
.xfs-halo-tag{font:500 11px/1 ${SANS};color:${INK};padding:4px 8px;border-radius:999px;background:rgba(9,13,44,.58);border:1px solid rgba(214,224,255,.22);backdrop-filter:blur(6px);white-space:nowrap;pointer-events:none;animation:xfs-fade .7s ease-out both}
.xfs-addr-list li.far{cursor:default;opacity:.42}
.xfs-suggest{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin-top:10px;animation:xfs-fade .3s ease-out}
.xfs-suggest>span{font:400 13px ${SANS};color:${MUTE};margin-right:2px}
.xfs-suggest button{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:6px 11px;border:1px solid ${LINE};border-radius:999px;background:rgba(238,242,255,.05);font:500 13px ${SANS};color:${INK};cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background .15s,border-color .15s}
.xfs-suggest button:hover,.xfs-suggest button:focus-visible{background:rgba(238,242,255,.1);border-color:${FIELD};outline:none}
.xfs-addr-down{margin:8px 0 0;font:400 13px/1.45 ${SANS};color:${MUTE};animation:xfs-fade .3s ease-out}
.xfs-addr-list li.far.act{background:transparent}
.xfs-addr-list li>em{margin-left:auto;align-self:center;font:400 12px ${SANS};font-style:normal;color:${MUTE};white-space:nowrap}
@media (prefers-reduced-motion:reduce){.xfs-map-wrap,.xfs-pin-pulse,.xfs-event,.xfs-halo-tag{transition:none;animation:none}}
.xfs-places{display:flex;flex-direction:column;gap:8px}
.xfs-places[hidden]{display:none}
.xfs-place{display:flex;align-items:center;gap:10px;min-height:46px;padding:0 14px;border:1px solid ${FIELD};border-radius:8px;font:16px ${SANS};color:${INK};cursor:pointer;transition:border-color .15s,background .15s}
.xfs-place:hover{border-color:${INK}}
.xfs-place.on{border-color:${accent};background:rgba(214,224,255,0.08)}
.xfs-place input{accent-color:${accent};width:16px;height:16px;margin:0}
.xfs-times{display:flex;flex-direction:column;gap:10px;max-height:372px;overflow-y:auto;overscroll-behavior:contain;padding:4px;margin:-4px;scrollbar-width:thin;scrollbar-color:rgba(238,242,255,.22) transparent}
.xfs-times[data-more="true"]{-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 44px),transparent);mask-image:linear-gradient(to bottom,#000 calc(100% - 44px),transparent)}
.xfs-times[data-top="true"]{-webkit-mask-image:linear-gradient(to bottom,transparent,#000 28px);mask-image:linear-gradient(to bottom,transparent,#000 28px)}
.xfs-times[data-top="true"][data-more="true"]{-webkit-mask-image:linear-gradient(to bottom,transparent,#000 28px,#000 calc(100% - 44px),transparent);mask-image:linear-gradient(to bottom,transparent,#000 28px,#000 calc(100% - 44px),transparent)}
.xfs-time{flex-shrink:0;width:100%;height:48px;display:flex;align-items:center;justify-content:center;gap:10px;border-radius:8px;border:1px solid rgba(214,224,255,0.64);background:rgba(255,255,255,.035);color:${accent};font:500 15px ${SANS};cursor:pointer;transition:border-color .15s,box-shadow .15s}
.xfs-time:hover{border-color:${accent};box-shadow:inset 0 0 0 1px ${accent}}
.xfs-time.has-near{position:relative;overflow:hidden}
.xfs-time-t{display:block;transition:transform .24s cubic-bezier(.2,.8,.3,1)}
.xfs-near{position:absolute;left:10px;right:10px;bottom:7px;font:400 11.5px/1 ${SANS};letter-spacing:0;color:${MUTE};text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:0;transform:translate3d(0,6px,0);transition:opacity .22s ease-out,transform .26s cubic-bezier(.2,.8,.3,1);pointer-events:none}
.xfs-time.has-near:hover .xfs-time-t,.xfs-time.has-near:focus-visible .xfs-time-t{transform:translate3d(0,-7px,0)}
.xfs-time.has-near:hover .xfs-near,.xfs-time.has-near:focus-visible .xfs-near{opacity:1;transform:none;transition-delay:.04s}
.xfs-picked-near{flex-basis:100%;display:flex;align-items:center;justify-content:center;gap:5px;padding:2px 0 4px;font:400 12.5px/1.2 ${SANS};color:${MUTE};animation:xfs-rise .32s cubic-bezier(.2,.8,.3,1) .06s backwards}
@media (hover:none){.xfs-near{display:none}.xfs-time.has-near:hover .xfs-time-t{transform:none}}
.xfs-input{width:100%;min-height:48px;padding:12px 14px;border:1px solid ${FIELD};border-radius:8px;font:16px ${SANS};color:${INK};background:rgba(255,255,255,.035);box-sizing:border-box;outline:none;transition:border-color .15s,box-shadow .15s}
.xfs-input:focus,.xfs-chips:focus-within{border-color:${accent};box-shadow:0 0 0 3px rgba(214,224,255,0.19)}
.xfs-input.err{border-color:${ERRC}}
.xfs-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;border:1px solid ${FIELD};border-radius:8px;min-height:48px;box-sizing:border-box;cursor:text;transition:border-color .15s,box-shadow .15s}
.xfs-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 6px 0 10px;border-radius:999px;background:rgba(238,242,255,.1);font:500 14px ${SANS};color:${INK}}
.xfs-chip button{border:none;background:transparent;font:16px ${SANS};color:${MUTE};cursor:pointer;width:20px;height:20px;line-height:1;border-radius:50%}
.xfs-chip button:hover{background:rgba(238,242,255,.18);color:${INK}}
.xfs-pill{height:46px;padding:0 24px;border-radius:999px;font:500 15px ${SANS};cursor:pointer;transition:background .15s,border-color .15s,opacity .15s}
.xfs-icon-btn{width:40px;height:40px;border-radius:50%;border:1px solid ${LINE};background:rgba(255,255,255,.035);display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.xfs-icon-btn:hover:not(:disabled){border-color:${INK}}
.xfs-icon-btn:disabled{opacity:.3;cursor:default}
.xfs-seg{display:inline-flex;border:1px solid ${FIELD};border-radius:999px;overflow:hidden}
.xfs-seg button{height:30px;padding:0 12px;border:none;background:rgba(255,255,255,.035);font:500 13px ${SANS};color:${MUTE};cursor:pointer}
.xfs-seg button[aria-pressed="true"]{background:${INK};color:${ON}}
.xfs-seg a{display:inline-flex;align-items:center;height:30px;padding:0 13px;background:rgba(255,255,255,.035);font:500 13px ${SANS};color:${MUTE};text-decoration:none}
.xfs-seg a:hover{color:${INK};background:rgba(255,255,255,.07)}
.xfs-seg a[aria-current="page"]{background:${INK};color:${ON};cursor:default}
.xfs-seg a:focus-visible{outline:2px solid ${accent};outline-offset:-2px}
.xfs-tzbtn{display:flex;align-items:center;gap:10px;height:48px;padding:0 12px 0 14px;text-align:left;cursor:pointer}
.xfs-tzbtn[aria-expanded="true"]{border-color:${accent};box-shadow:0 0 0 3px rgba(214,224,255,0.19)}
.xfs-tzval{flex:1;min-width:0;display:flex;align-items:baseline;gap:8px;white-space:nowrap;overflow:hidden}
.xfs-tzval .n{font:500 16px ${SANS};color:${INK};overflow:hidden;text-overflow:ellipsis}
.xfs-tzval .g{font:14px ${SANS};color:${MUTE};flex-shrink:0}
.xfs-tzpop{position:fixed;z-index:2147483000;display:flex;flex-direction:column;background:${GLASS};-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);border:1px solid ${LINE};border-radius:12px;box-shadow:0 2px 6px rgba(2,4,18,0.18),0 20px 48px rgba(2,4,18,0.48);overflow:hidden;font-family:${SANS};color:${INK};animation:xfs-pop .12s ease-out}
@keyframes xfs-pop{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
.xfs-sheet-backdrop{position:fixed;inset:0;z-index:2147482999;background:rgba(2,4,18,.55);animation:xfs-fade .16s ease-out}
.xfs-tzpop.sheet{left:0;right:0;bottom:0;top:max(64px,12vh);width:auto;max-height:none;border-radius:16px 16px 0 0;border-bottom:0;padding-bottom:env(safe-area-inset-bottom);animation:xfs-up .24s cubic-bezier(.2,.8,.3,1)}
.xfs-tzpop.sheet .xfs-tzlist{flex:1;-webkit-overflow-scrolling:touch}
.xfs-tzpop.sheet .xfs-tzopt{padding:11px 20px}
.xfs-tzpop.sheet .xfs-tzsearch{padding:0 20px}
.xfs-tzpop.sheet .xfs-tzhead{padding:16px 20px 6px}
.xfs-sheet-head{display:flex;align-items:center;justify-content:space-between;height:56px;padding:0 8px 0 20px;flex-shrink:0;font:500 17px ${SANS};color:${INK}}
.xfs-sheet-head button{height:44px;padding:0 14px;border:none;background:none;font:500 16px ${SANS};color:${accent};cursor:pointer}
@keyframes xfs-up{from{transform:translateY(32px);opacity:.5}to{transform:none;opacity:1}}
@keyframes xfs-fade{from{opacity:0}to{opacity:1}}
.xfs-tzsearch{display:flex;align-items:center;gap:10px;height:52px;padding:0 16px;border-bottom:1px solid ${LINE};flex-shrink:0}
.xfs-tzsearch input{flex:1;min-width:0;height:100%;border:none;outline:none;background:transparent;font:16px ${SANS};color:${INK}}
.xfs-tzsearch input::placeholder{color:${FAINT}}
.xfs-tzlist{position:relative;overflow-y:auto;overscroll-behavior:contain;padding:4px 0 8px}
.xfs-tzhead{padding:14px 16px 6px;font:500 11px ${SANS};letter-spacing:.08em;text-transform:uppercase;color:${MUTE}}
.xfs-tzopt{display:flex;align-items:center;gap:16px;padding:9px 16px;cursor:pointer}
.xfs-tzopt.act{background:rgba(238,242,255,.08)}
.xfs-tzopt .n{font:500 15px ${SANS};line-height:1.3;color:${INK}}
.xfs-tzopt .c{font:13px ${SANS};line-height:1.35;color:${MUTE};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xfs-tzopt .t{font:500 14px ${SANS};line-height:1.3;color:${INK};font-variant-numeric:tabular-nums}
.xfs-tzopt[aria-selected="true"]{background:rgba(214,224,255,0.1)}
.xfs-tzopt[aria-selected="true"] .n{color:${accent};font-weight:500}
.xfs-tzopt[aria-selected="true"].act{background:rgba(214,224,255,0.16)}
.xfs-tzempty{padding:20px 16px;font:14px ${SANS};color:${MUTE}}
@media (prefers-reduced-motion:reduce){.xfs-tzpop,.xfs-sheet-backdrop{animation:none}}
/* Motion: short ease-out moves (120-260ms) so every change reads as a response, never a wait. */
.xfs-view{animation:xfs-view .26s cubic-bezier(.2,.8,.2,1) backwards}
.xfs-view[data-dir="fwd"]{--xfs-dx:14px}.xfs-view[data-dir="back"]{--xfs-dx:-14px}
@keyframes xfs-view{from{opacity:0;transform:translate3d(var(--xfs-dx,0),var(--xfs-dy,6px),0)}to{opacity:1;transform:none}}
.xfs-view[data-dir]{--xfs-dy:0}
.xfs-month{animation:xfs-month .22s cubic-bezier(.2,.8,.2,1) backwards}
.xfs-month[data-dir="next"]{--xfs-mx:18px}.xfs-month[data-dir="prev"]{--xfs-mx:-18px}
@keyframes xfs-month{from{opacity:0;transform:translate3d(var(--xfs-mx,0),0,0)}to{opacity:1;transform:none}}
.xfs-dayhead{animation:xfs-fade .2s ease-out backwards}
.xfs-times[data-enter] > *{animation:xfs-rise .24s cubic-bezier(.2,.8,.2,1) backwards;animation-delay:calc(min(var(--i,0),10) * 16ms)}
@keyframes xfs-rise{from{opacity:0;transform:translate3d(0,6px,0)}to{opacity:1;transform:none}}
.xfs-day{transition:background-color .14s ease-out,color .14s ease-out,transform .12s ease-out}
.xfs-day.on:active{transform:scale(.92)}
.xfs-day.sel{animation:xfs-sel .22s cubic-bezier(.3,1.4,.5,1)}
@keyframes xfs-sel{from{transform:scale(.86)}to{transform:none}}
.xfs-time,.xfs-pill,.xfs-icon-btn,.xfs-seg button,.xfs-seg a{transition-property:background-color,border-color,box-shadow,color,opacity,transform;transition-duration:.14s;transition-timing-function:ease-out}
.xfs-time:active,.xfs-pill:active:not(:disabled),.xfs-icon-btn:active:not(:disabled){transform:scale(.97)}
.xfs-picked-time{animation:xfs-fade .16s ease-out backwards}
.xfs-next{animation:xfs-next .22s cubic-bezier(.2,.8,.2,1) backwards;transition:filter .14s,transform .12s}
.xfs-next:hover{filter:brightness(1.08)}.xfs-next:active{transform:scale(.97)}
@keyframes xfs-next{from{opacity:0;transform:translate3d(-10px,0,0)}to{opacity:1;transform:none}}
.xfs-check{display:inline-flex;animation:xfs-check .42s cubic-bezier(.3,1.5,.5,1) backwards}
@keyframes xfs-check{from{opacity:0;transform:scale(.5)}to{opacity:1;transform:none}}
.xfs-note{animation:xfs-rise .2s ease-out backwards}
.xfs-skel{position:relative;overflow:hidden;animation:xfs-fade .2s ease-out .15s backwards}
.xfs-skel::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);animation:xfs-shimmer 1.3s ease-in-out .3s infinite}
@keyframes xfs-shimmer{to{transform:translateX(100%)}}
@media (prefers-reduced-motion:reduce){.xfs-root *,.xfs-root *::after{animation-duration:.01ms!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}
.xfs-root button:focus-visible,.xfs-root select:focus-visible,.xfs-root a:focus-visible{outline:2px solid ${accent};outline-offset:2px}
.xfs-skel{background:rgba(238,242,255,.1);border-radius:8px}
@container (max-width:900px){.xfs-pickgrid{grid-template-columns:1fr}.xfs-times{max-height:none;overflow:visible;-webkit-mask-image:none;mask-image:none}}
@container (max-width:700px){.xfs-card{grid-template-columns:1fr}.xfs-left{border-right:none;border-bottom:1px solid ${LINE};padding:24px 20px}.xfs-right{padding:24px 20px 28px}.xfs-day{width:40px;height:40px}}
.xfs-root{letter-spacing:-0.006em}
.xfs-icon-sm{width:32px;height:32px}
.xfs-root .xfs-place input{appearance:none;-webkit-appearance:none;margin:0;flex-shrink:0;width:16px;height:16px;border-radius:50%;border:1.5px solid rgba(226,232,255,.45);background:transparent;display:grid;place-items:center;cursor:pointer}
.xfs-root .xfs-place input:checked{border-color:${INK}}
.xfs-root .xfs-place input:checked::after{content:"";width:8px;height:8px;border-radius:50%;background:${INK}}
.xfs-root .xfs-place input:focus-visible{outline:2px solid ${INK};outline-offset:2px}
@container (max-width:900px){.xfs-times{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}.xfs-times>[data-picked]{grid-column:1/-1}.xfs-time{height:44px}}
@container (max-width:900px){.xfs-near{display:none}.xfs-time.has-near:hover .xfs-time-t,.xfs-time.has-near:focus-visible .xfs-time-t{transform:none}}
.xfs-time,.xfs-day,.xfs-tzopt .t{font-variant-numeric:tabular-nums}
.xfs-area{display:flex;align-items:center;gap:6px;margin-top:4px;font-size:14px;font-weight:400;color:${MUTE}}
.xfs-input::placeholder{color:${FAINT}}
.xfs-root .maplibregl-ctrl-group{background:${GLASS}}
.xfs-root .maplibregl-ctrl-group button .maplibregl-ctrl-icon{filter:invert(1)}
.xfs-root .maplibregl-ctrl-attrib{background:rgba(12,17,52,.7)!important;color:${MUTE}}
.xfs-root .maplibregl-ctrl-attrib a{color:${BODY}}
.xfs-root .maplibregl-ctrl-attrib-button{filter:invert(1)}
`

    const row = (icon: string, children: ReactNode) => (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start", marginTop: 14 }}>
            <Icon name={icon} />
            <div style={{ fontSize: 15, color: BODY, lineHeight: 1.45 }}>{children}</div>
        </div>
    )
    // Coffee or Zoom: links to the sister page, styled like the length switch. Test mode carries over.
    const switcher = (pages: { label: string; href: string; current: boolean }[]) => (
        <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 14 }}>
            <Icon name={event.location === "in_person" ? "location" : event.location === "phone" ? "phone" : "video"} />
            <nav className="xfs-seg" aria-label="Meeting type">
                {pages.map((p) => (
                    <a key={p.href} href={p.current ? undefined : p.href + (testMode ? "?xfs_test=1" : "")} aria-current={p.current ? "page" : undefined}>
                        {p.label}
                    </a>
                ))}
            </nav>
        </div>
    )
    const picked = pick
        ? `${clock(pick.start, tz, h24)} - ${clock(pick.end, tz, h24)}, ${fmt(pick.start, tz, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}`
        : ""
    const when = (a: string, b: string) => `${clock(a, tz, h24)} - ${clock(b, tz, h24)}, ${fmt(a, tz, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}`
    const formerTime = moving ? when(moving.start, moving.end) : ""
    const heading: CSSProperties = { fontSize: 24, fontWeight: 500, margin: "0 0 24px", letterSpacing: "-0.02em" }
    const label: CSSProperties = { display: "block", fontSize: 14, fontWeight: 500, margin: "20px 0 8px", color: BODY }
    const fieldErr = (k: string) =>
        errors[k] ? (
            <p id={`xfs-${k}-err`} style={{ fontSize: 13, color: ERRC, margin: "6px 0 0" }}>
                {errors[k]}
            </p>
        ) : null
    const mail = (
        <a href={`mailto:${meta.contact}`} style={{ color: accent, fontWeight: 500, textDecoration: "none" }}>
            {meta.contact}
        </a>
    )

    let right: ReactNode
    if (mode === "profile" && profile) {
        right = (
            <div>
                <h2 style={heading}>Pick a meeting</h2>
                <div className="xfs-events">
                    {profile.events.map((ev) => {
                        const [icon, where] = LOCATION_LABEL[ev.location] ?? LOCATION_LABEL.zoom
                        return (
                            <button key={ev.slug} type="button" className="xfs-event" onClick={() => openEvent(ev)}>
                                <span className="xfs-event-main">
                                    <span className="t">{ev.title}</span>
                                    <span className="m">
                                        <span>
                                            <Icon name="time" size={16} /> {ev.lengths.map(lengthLabel).join(" or ")}
                                        </span>
                                        <span>
                                            <Icon name={icon} size={16} /> {where}
                                        </span>
                                    </span>
                                    {ev.details ? <span className="d">{ev.details}</span> : null}
                                </span>
                                <span className="xfs-event-go" aria-hidden="true">
                                    <Icon name="arrow" size={20} color={accent} />
                                </span>
                            </button>
                        )
                    })}
                </div>
            </div>
        )
    } else if (step === "done" && pick && result) {
        right = (
            <div style={{ padding: "24px 0", maxWidth: 520 }}>
                <span className="xfs-check">
                    <Icon name="check" size={36} color={result.pending ? MUTE : "#a8e6c1"} />
                </span>
                <h2 style={{ ...heading, margin: "14px 0 10px" }}>{moving ? "Moved" : result.pending ? "Request received" : "See you there"}</h2>
                <p style={{ fontSize: 16, color: BODY, lineHeight: 1.5, margin: 0 }}>
                    {moving
                        ? result.pending
                            ? `${meta.organizer || "We"} will send the invite for the new time to ${moving.email}.`
                            : `An updated invitation for the new time is on its way to ${moving.email} and everyone else on the invite.`
                        : result.pending
                        ? `${meta.organizer || "We"} will send the calendar invite to ${form.email.trim()}.`
                        : `A calendar invitation ${event.location === "in_person" ? `for ${form.location}` : event.location === "phone" ? `for a call to ${form.phone.trim()}` : `with a ${video} link`} is on its way to ${form.email.trim()}${guests.length ? ` and ${guests.length} guest${guests.length > 1 ? "s" : ""}` : ""}.`}
                </p>
                {result.dryRun ? <p style={{ fontSize: 14, color: ERRC, margin: "12px 0 0" }}>Test mode. Nothing was booked.</p> : null}
            </div>
        )
    } else if (badLink) {
        right = (
            <div>
                <h2 style={heading}>This link does not work</h2>
                <p style={{ fontSize: 15, color: BODY, margin: 0 }}>Email {mail} to change your meeting.</p>
            </div>
        )
    } else if (moving && moving.status !== "open" && phase === "ready") {
        right = (
            <div>
                <h2 style={heading}>{moving.status === "cancelled" ? "This meeting was cancelled" : "This meeting has already started"}</h2>
                <p style={{ fontSize: 15, color: BODY, margin: 0 }}>
                    {moving.status === "cancelled" ? "It can't be moved. " : ""}Email {mail} to find a time.
                </p>
            </div>
        )
    } else if (phase === "loading") {
        right = (
            <div aria-busy="true" aria-label="Loading open times">
                <div className="xfs-skel" style={{ width: 220, height: 22, marginBottom: 28 }} />
                <div className="xfs-skel" style={{ width: "100%", maxWidth: 380, height: 280 }} />
            </div>
        )
    } else if (phase === "error") {
        right = (
            <div>
                <h2 style={heading}>Times did not load</h2>
                <button type="button" className="xfs-pill" onClick={() => load()} style={{ background: INK, color: ON, border: "none" }}>
                    Try again
                </button>
                <p style={{ fontSize: 15, color: BODY, margin: "18px 0 0" }}>Or email {mail}.</p>
            </div>
        )
    } else if (event.off) {
        right = (
            <div>
                <h2 style={heading}>Not taking bookings</h2>
                <p style={{ fontSize: 15, color: BODY, margin: 0 }}>This meeting is paused. Email {mail} to find a time.</p>
            </div>
        )
    } else if (dayKeys.length === 0) {
        right = (
            <div>
                <h2 style={heading}>No open times</h2>
                <p style={{ fontSize: 15, color: BODY, margin: 0 }}>{moving ? "There are no other open times for now." : "Every time is taken for now."} Email {mail} to find a time.</p>
            </div>
        )
    } else if (step === "pick") {
        right = (
            <div>
                <h2 style={heading}>{moving ? "Pick a new time" : "Pick a time"}</h2>
                <div className="xfs-pickgrid">
                    <div>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16, maxWidth: 380 }}>
                            <div style={{ fontSize: 16, fontWeight: 500 }}>
                                {new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${activeMonth}-15T12:00:00Z`))}
                            </div>
                            <div style={{ display: "flex", gap: 8 }}>
                                <button type="button" className="xfs-icon-btn" aria-label="Previous month" disabled={monthIndex <= 0} onClick={() => goMonth(months[monthIndex - 1])}>
                                    <Icon name="prev" size={16} color={INK} />
                                </button>
                                <button type="button" className="xfs-icon-btn" aria-label="Next month" disabled={monthIndex >= months.length - 1} onClick={() => goMonth(months[monthIndex + 1])}>
                                    <Icon name="next" size={16} color={INK} />
                                </button>
                            </div>
                        </div>
                        <div className="xfs-days" style={{ maxWidth: 380 }} aria-hidden="true">
                            {Array.from({ length: 7 }, (_, i) =>
                                new Intl.DateTimeFormat(LOCALE, { weekday: "short", timeZone: "UTC" })
                                    .format(new Date(Date.UTC(2023, 0, 1 + ((i + weekStart) % 7))))
                                    .toUpperCase()
                                    .replace(".", "")
                            ).map((w) => (
                                <div key={w} style={{ textAlign: "center", fontSize: 12, fontWeight: 500, color: MUTE, padding: "4px 0 10px", letterSpacing: "0.04em" }}>
                                    {w}
                                </div>
                            ))}
                        </div>
                        <div key={activeMonth} className="xfs-days xfs-month" data-dir={monthDir.current || undefined} style={{ maxWidth: 380 }} role="grid" aria-label="Available days">
                            {grid.map((k, i) => {
                                if (!k) return <div key={"e" + i} />
                                const on = byDay.has(k)
                                const label = new Intl.DateTimeFormat(LOCALE, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${k}T12:00:00Z`))
                                return (
                                    <button
                                        key={k}
                                        type="button"
                                        disabled={!on}
                                        aria-pressed={k === activeDay}
                                        aria-label={on ? `${label}, ${byDay.get(k)!.length} times open` : `${label}, no times`}
                                        className={`xfs-day${on ? " on" : ""}${k === activeDay ? " sel" : ""}`}
                                        onClick={() => chooseDay(k)}
                                    >
                                        {Number(k.slice(8))}
                                    </button>
                                )
                            })}
                        </div>
                    </div>
                    <div ref={timesRef}>
                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, margin: "4px 0 16px" }}>
                            <div key={activeDay} className="xfs-dayhead" style={{ fontSize: 16, fontWeight: 500, minHeight: 32, paddingTop: 5 }}>
                                {times[0] ? fmt(times[0].start, tz, { weekday: "long", month: "short", day: "numeric" }) : ""}
                                {dayArea ? (
                                    <span className="xfs-area">
                                        <Icon name="pin" size={14} color={MUTE} /> {dayArea}
                                    </span>
                                ) : null}
                            </div>
                            <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                                <button type="button" className="xfs-icon-btn xfs-icon-sm" aria-label="Previous open day" disabled={dayIndex <= 0} onClick={() => stepDay(-1)}>
                                    <Icon name="prev" size={14} color={INK} />
                                </button>
                                <button type="button" className="xfs-icon-btn xfs-icon-sm" aria-label="Next open day" disabled={dayIndex >= dayKeys.length - 1} onClick={() => stepDay(1)}>
                                    <Icon name="next" size={14} color={INK} />
                                </button>
                            </div>
                        </div>
                        <div key={`${activeDay}-${minutes}`} ref={listRef} className="xfs-times" data-enter="" onScroll={(e) => markMore(e.currentTarget)}>
                            {times.map((s, i) =>
                                pick?.start === s.start ? (
                                    <div key={s.start} data-picked="" style={{ display: "flex", flexWrap: "wrap", gap: "6px 8px", flexShrink: 0, ["--i" as string]: i } as CSSProperties}>
                                        <div className="xfs-picked-time" style={{ flex: 1, height: 48, borderRadius: 8, background: "rgba(238, 242, 255, .14)", color: INK, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 500, fontSize: 15 }}>
                                            {clock(s.start, tz, h24)}
                                        </div>
                                        <button
                                            type="button"
                                            className="xfs-next"
                                            autoFocus
                                            onClick={() => {
                                                setStep("details")
                                                setNotice("")
                                            }}
                                            style={{ flex: 1, height: 48, borderRadius: 8, border: "none", background: accent, color: ON, font: `500 15px ${SANS}`, cursor: "pointer" }}
                                        >
                                            Next
                                        </button>
                                        {nearText(s) ? (
                                            <div className="xfs-picked-near">
                                                <Icon name="pin" size={12} color={MUTE} />
                                                Prat is {nearText(s)}
                                            </div>
                                        ) : null}
                                    </div>
                                ) : (
                                    <button
                                        key={s.start}
                                        type="button"
                                        className={`xfs-time${nearText(s) ? " has-near" : ""}`}
                                        style={{ ["--i" as string]: i } as CSSProperties}
                                        aria-label={`${clock(s.start, tz, h24)}, ${fmt(s.start, tz, { weekday: "long", month: "long", day: "numeric" })}${nearText(s) ? `, ${nearText(s)}` : ""}`}
                                        onClick={() => setPick(s)}
                                    >
                                        <span className="xfs-time-t">{clock(s.start, tz, h24)}</span>
                                        {nearText(s) ? (
                                            <span className="xfs-near" aria-hidden="true">
                                                {nearText(s)}
                                            </span>
                                        ) : null}
                                    </button>
                                )
                            )}
                        </div>
                        <p style={{ fontSize: 14, color: MUTE, lineHeight: 1.5, margin: "20px 0 0" }}>None of these work? Email {mail}.</p>
                    </div>
                </div>
            </div>
        )
    } else if (moving) {
        right = (
            <form onSubmit={submit} noValidate style={{ maxWidth: 520 }}>
                <h2 style={heading}>Confirm the new time</h2>
                <p style={{ fontSize: 16, color: BODY, lineHeight: 1.5, margin: 0 }}>
                    {moving.name}'s meeting moves to <b style={{ color: INK, fontWeight: 500 }}>{picked}</b>.
                </p>
                <button
                    type="submit"
                    className="xfs-pill"
                    disabled={busy}
                    style={{ marginTop: 28, background: accent, color: ON, border: "none", opacity: busy ? 0.6 : 1, cursor: busy ? "default" : "pointer" }}
                >
                    {busy ? "Moving" : "Move booktime"}
                </button>
            </form>
        )
    } else {
        right = (
            <form onSubmit={submit} noValidate style={{ maxWidth: 560 }}>
                <h2 style={heading}>Your details</h2>
                <label htmlFor="xfs-name" style={{ ...label, marginTop: 0 }}>
                    Name <span style={{ color: accent }}>*</span>
                </label>
                <input
                    id="xfs-name"
                    className={`xfs-input${errors.name ? " err" : ""}`}
                    autoComplete="name"
                    maxLength={120}
                    aria-invalid={!!errors.name}
                    aria-describedby={errors.name ? "xfs-name-err" : undefined}
                    value={form.name}
                    onChange={(e) => {
                        setForm({ ...form, name: e.target.value })
                        if (errors.name) setErrors({ ...errors, name: "" })
                    }}
                />
                {fieldErr("name")}
                <label htmlFor="xfs-email" style={label}>
                    Email <span style={{ color: accent }}>*</span>
                </label>
                <input
                    id="xfs-email"
                    type="email"
                    className={`xfs-input${errors.email ? " err" : ""}`}
                    autoComplete="email"
                    maxLength={200}
                    aria-invalid={!!errors.email}
                    aria-describedby={errors.email ? "xfs-email-err" : undefined}
                    value={form.email}
                    onChange={(e) => {
                        setForm({ ...form, email: e.target.value })
                        if (errors.email) setErrors({ ...errors, email: "" })
                    }}
                />
                {fieldErr("email")}
                {showGuests ? (
                    <>
                        <label htmlFor="xfs-guests" style={label}>
                            Guest emails
                        </label>
                        <div className="xfs-chips" onClick={() => document.getElementById("xfs-guests")?.focus()} style={errors.guests ? { borderColor: ERRC } : undefined}>
                            {guests.map((g) => (
                                <span key={g} className="xfs-chip">
                                    {g}
                                    <button type="button" aria-label={`Remove ${g}`} onClick={() => setGuests(guests.filter((x) => x !== g))}>
                                        ×
                                    </button>
                                </span>
                            ))}
                            <input
                                id="xfs-guests"
                                type="email"
                                value={guestDraft}
                                onChange={(e) => {
                                    setGuestDraft(e.target.value)
                                    if (errors.guests) setErrors({ ...errors, guests: "" })
                                }}
                                onKeyDown={onGuestKey}
                                onBlur={() => guestDraft.trim() && addGuests(guestDraft)}
                                onPaste={(e) => {
                                    const t = e.clipboardData.getData("text")
                                    if (/[\s,;]/.test(t.trim())) {
                                        e.preventDefault()
                                        addGuests(t)
                                    }
                                }}
                                placeholder={guests.length ? "" : "name@example.com"}
                                style={{ flex: "1 1 160px", minWidth: 120, border: "none", outline: "none", font: `16px ${SANS}`, color: INK, height: 30, background: "transparent" }}
                            />
                        </div>
                        {errors.guests ? fieldErr("guests") : <p style={{ fontSize: 13, color: MUTE, margin: "6px 0 0" }}>Separate multiple emails with commas.</p>}
                    </>
                ) : (
                    <button
                        type="button"
                        className="xfs-pill"
                        onClick={() => {
                            setShowGuests(true)
                            setTimeout(() => document.getElementById("xfs-guests")?.focus(), 0)
                        }}
                        style={{ marginTop: 18, background: "transparent", color: INK, border: `1px solid ${FIELD}`, height: 40, padding: "0 18px" }}
                    >
                        Add guests
                    </button>
                )}
                {event.location === "in_person" ? (
                    <fieldset style={{ border: "none", padding: 0, margin: "20px 0 0" }} aria-describedby={errors.location ? "xfs-location-err" : undefined}>
                        <legend style={{ ...label, padding: 0 }}>
                            Where <span style={{ color: accent }}>*</span>
                        </legend>
                        <div className="xfs-places" hidden={searchOnly}>
                            {dayPlaces.map((p) => (
                                <label key={p} className={`xfs-place${!ownPlace && form.location === p ? " on" : ""}`}>
                                    <input
                                        type="radio"
                                        name="xfs-location"
                                        value={p}
                                        checked={!ownPlace && form.location === p}
                                        onChange={() => {
                                            setOwnPlace(false)
                                            setForm({ ...form, location: p })
                                            if (errors.location) setErrors({ ...errors, location: "" })
                                        }}
                                    />
                                    {p}
                                </label>
                            ))}
                            {event.allowCustomPlace ? (
                                <label className={`xfs-place${ownPlace ? " on" : ""}`}>
                                    <input
                                        type="radio"
                                        name="xfs-location"
                                        value="__own"
                                        checked={ownPlace}
                                        onChange={() => {
                                            setOwnPlace(true)
                                            setForm({ ...form, location: "" })
                                            if (errors.location) setErrors({ ...errors, location: "" })
                                        }}
                                    />
                                    <span style={{ display: "flex", flexDirection: "column" }}>
                                        {dayPlaces.length ? "Somewhere else" : "Suggest a place"}
                                    </span>
                                </label>
                            ) : null}
                        </div>
                        {ownPlace ? (
                            <div style={{ marginTop: 10 }}>
                                <AddressPicker
                                    key={`${pick?.area ?? ""}|${pickHoods.map((h) => h.name).join("|")}`}
                                    near={pick?.area}
                                    center={center}
                                    areas={areas}
                                    meet={meet}
                                    halo={halo}
                                    initial={spotPlace}
                                    onSearchDown={setSearchDown}
                                    value={form.location}
                                    accent={accent}
                                    invalid={!!errors.location}
                                    onChange={(v, p) => {
                                        setForm((f) => ({ ...f, location: v }))
                                        setSpotPlace(p)
                                        if (errors.location) setErrors((x) => ({ ...x, location: "" }))
                                    }}
                                />
                            </div>
                        ) : null}
                        {fieldErr("location")}
                    </fieldset>
                ) : null}
                {event.askPhone ? (
                    <>
                        <label htmlFor="xfs-phone" style={label}>
                            Phone number {event.phoneRequired ? <span style={{ color: accent }}>*</span> : null}
                        </label>
                        <input
                            id="xfs-phone"
                            className={`xfs-input${errors.phone ? " err" : ""}`}
                            type="tel"
                            autoComplete="tel"
                            maxLength={40}
                            value={form.phone}
                            onChange={(e) => {
                                setForm({ ...form, phone: e.target.value })
                                if (errors.phone) setErrors({ ...errors, phone: "" })
                            }}
                        />
                        {fieldErr("phone")}
                    </>
                ) : null}
                {event.askFirm ? (
                    <>
                <label htmlFor="xfs-firm" style={label}>
                    Firm
                </label>
                <input id="xfs-firm" className="xfs-input" autoComplete="organization" maxLength={160} value={form.firm} onChange={(e) => setForm({ ...form, firm: e.target.value })} />
                    </>
                ) : null}
                <label htmlFor="xfs-note" style={label}>
                    Anything I should know?
                </label>
                <textarea id="xfs-note" className="xfs-input" maxLength={2000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} style={{ height: 104, resize: "vertical" }} />
                <div aria-hidden="true" style={{ position: "absolute", left: -9999, width: 1, height: 1, overflow: "hidden" }}>
                    <input tabIndex={-1} autoComplete="off" value={form._hp} onChange={(e) => setForm({ ...form, _hp: e.target.value })} />
                </div>
                <button
                    type="submit"
                    className="xfs-pill"
                    disabled={busy}
                    style={{ marginTop: 28, background: accent, color: ON, border: "none", opacity: busy ? 0.6 : 1, cursor: busy ? "default" : "pointer" }}
                >
                    {busy ? "Booking" : "Booktime"}
                </button>
            </form>
        )
    }

    // A new key replays the entrance. Steps slide by direction; loading to times just fades up.
    const viewKey = mode === "profile" ? "profile" : phase !== "ready" ? phase : step === "pick" ? `pick-${endpoint}` : step
    const STEP_ORDER: Record<string, number> = { profile: 0, loading: 1, error: 1, pick: 1, details: 2, done: 3 }
    const lastView = useRef(viewKey)
    if (lastView.current !== viewKey) {
        const a = STEP_ORDER[lastView.current.split("-")[0]] ?? 1
        const b = STEP_ORDER[viewKey.split("-")[0]] ?? 1
        viewDir.current = b > a ? "fwd" : b < a ? "back" : ""
        lastView.current = viewKey
    }

    return (
        <div className="xfs-root" style={{ ...props.style, position: "relative" }}>
            <style>{css}</style>
            <div className="xfs-card" ref={cardRef}>
                <aside className="xfs-left">
                    {step === "details" ? (
                        <button
                            type="button"
                            className="xfs-icon-btn"
                            aria-label="Back to times"
                            onClick={() => {
                                setStep("pick")
                                setNotice("")
                            }}
                            style={{ marginBottom: 20 }}
                        >
                            <Icon name="back" color={accent} />
                        </button>
                    ) : null}
                    {profile && mode === "event" && step === "pick" ? (
                        <button type="button" className="xfs-back" onClick={backToMenu}>
                            <Icon name="back" size={16} color={accent} /> All meetings
                        </button>
                    ) : null}
                    <div style={{ fontSize: 15, color: MUTE }}>{meta.byline}</div>
                    <h1 style={{ fontFamily: SERIF, fontWeight: 500, fontSize: 34, lineHeight: 1.1, letterSpacing: "-0.03em", margin: "6px 0 12px" }}>{meta.title}</h1>
                    {mode === "profile" ? null : event.details ? <p style={{ fontSize: 15, color: BODY, lineHeight: 1.5, margin: "0 0 4px" }}>{event.details}</p> : null}
                    {mode === "profile" ? null : step === "pick" && event.lengths.length > 1 ? (
                        <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 14 }}>
                            <Icon name="time" />
                            <div className="xfs-seg" role="group" aria-label="Meeting length">
                                {event.lengths.map((l) => (
                                    <button key={l} type="button" aria-pressed={minutes === l} onClick={() => changeLength(l)}>
                                        {lengthLabel(l)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    ) : (
                        row("time", lengthLabel(minutes))
                    )}
                    {mode === "profile"
                        ? null
                        : switchTo && switchTo.length > 1 && step === "pick" && !moving
                          ? switcher(switchTo)
                          : event.location === "in_person"
                          ? row("location", moving?.location || (step !== "pick" && form.location ? form.location : "In person"))
                          : event.location === "phone"
                            ? row("phone", "Phone call")
                            : row("video", video)}
                    {moving && moving.status === "open" ? (
                        <div style={{ marginTop: 18 }}>
                            <div style={{ fontSize: 13, fontWeight: 500, color: MUTE, letterSpacing: ".02em" }}>Former time</div>
                            <div style={{ fontSize: 15, color: MUTE, lineHeight: 1.4, marginTop: 4, textDecoration: "line-through" }}>{formerTime}</div>
                        </div>
                    ) : null}
                    {pick && step !== "pick" ? row("calendar", picked) : null}
                    {mode === "profile" ? null : step !== "done" ? (
                    <div style={{ marginTop: 26 }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                            <label htmlFor="xfs-tz" style={{ fontSize: 14, fontWeight: 500, color: BODY }}>
                                Time zone
                            </label>
                            <div className="xfs-seg" role="group" aria-label="Clock format">
                                <button type="button" aria-pressed={!h24} onClick={() => { setH24(false); savePrefs({ h24: false }) }}>
                                    am/pm
                                </button>
                                <button type="button" aria-pressed={h24} onClick={() => { setH24(true); savePrefs({ h24: true }) }}>
                                    24h
                                </button>
                            </div>
                        </div>
                        <ZonePicker value={tz} h24={h24} device={deviceTz} onChange={(z) => { autoZone.current = false; setTz(z); savePrefs({ tz: z }) }} />
                    </div>
                    ) : (
                        row("earth", zoneLong(tz))
                    )}
                    {testMode ? <p style={{ fontSize: 13, color: ERRC, margin: "18px 0 0" }}>Test mode</p> : null}
                </aside>
                <section className="xfs-right" aria-live="polite">
                    <div key={viewKey} className="xfs-view" data-dir={viewDir.current || undefined}>
                        {right}
                    </div>
                    {notice ? (
                        <p role="alert" className="xfs-note" style={{ fontSize: 14, color: ERRC, margin: "18px 0 0" }}>
                            {notice}
                        </p>
                    ) : null}
                </section>
            </div>
        </div>
    )
}
