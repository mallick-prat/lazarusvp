import { createRoot } from "react-dom/client"
import Scheduler from "./Scheduler"

// The page sets the API and contact on the mount point, so they change without a rebuild.
const el = document.getElementById("booktime")
if (el) {
    createRoot(el).render(
        <Scheduler
            apiURL={el.dataset.api ?? ""}
            title="Coffee"
            hosts="Prat Mallick"
            contactEmail={el.dataset.contact ?? ""}
            accent="#e3e9ff"
        />
    )
}
