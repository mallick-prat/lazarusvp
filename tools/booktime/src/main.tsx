import { createRoot } from "react-dom/client"
import Scheduler from "./Scheduler"

// Each page sets its event on the mount point, so one bundle serves every booking page:
// data-api, data-title, data-contact, data-center ("lat,lon", where place searches lean), and data-switch.
const el = document.getElementById("booktime")
const [lat, lon] = (el?.dataset.center ?? "").split(",").map(Number)
const center = Number.isFinite(lat) && Number.isFinite(lon) && el?.dataset.center ? { lat, lon } : undefined
// data-switch="Coffee=/booktime/,Zoom=/booktime/zoom/": sister pages, shown as a switch.
const here = (path: string) => path.replace(/\/+$/, "") || "/"
const switchTo = (el?.dataset.switch ?? "")
    .split(",")
    .map((pair) => pair.split("=").map((x) => x.trim()))
    .filter(([label, href]) => label && href)
    .map(([label, href]) => ({ label, href, current: here(href) === here(window.location.pathname) }))
if (el) {
    createRoot(el).render(
        <Scheduler
            apiURL={el.dataset.api ?? ""}
            title={el.dataset.title ?? ""}
            hosts="Prat Mallick"
            contactEmail={el.dataset.contact ?? ""}
            center={center}
            switchTo={switchTo.length > 1 ? switchTo : undefined}
            accent="#e3e9ff"
        />
    )
}
