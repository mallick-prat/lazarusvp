import { createRoot } from "react-dom/client"
import Scheduler from "./Scheduler"

// Each page sets its event on the mount point, so one bundle serves every booking page:
// data-api, data-title, data-contact, and data-center ("lat,lon", where place searches lean).
const el = document.getElementById("booktime")
const [lat, lon] = (el?.dataset.center ?? "").split(",").map(Number)
const center = Number.isFinite(lat) && Number.isFinite(lon) && el?.dataset.center ? { lat, lon } : undefined
if (el) {
    createRoot(el).render(
        <Scheduler
            apiURL={el.dataset.api ?? ""}
            title={el.dataset.title ?? ""}
            hosts="Prat Mallick"
            contactEmail={el.dataset.contact ?? ""}
            center={center}
            accent="#e3e9ff"
        />
    )
}
