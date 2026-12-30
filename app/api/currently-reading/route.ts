import {
    GOODREADS_PROFILE_URL,
    GOODREADS_SHELF_URL,
    GOODREADS_UPDATES_URL,
    GOODREADS_WIDGET_URL,
    parseCurrentlyReading,
    parseReadingProgress,
    parseReadingShelf,
    parseReadingWidget,
    type CurrentlyReading,
} from "@/lib/goodreads"

const CACHE_MAX_AGE = 300

type GoodreadsResponse = { body: string; description: string }

function widgetUrl() {
    const configured = process.env.GOODREADS_WIDGET_URL
    if (!configured) return GOODREADS_WIDGET_URL
    const url = new URL(configured)
    if (url.protocol !== "https:" || !["www.goodreads.com", "goodreads.com"].includes(url.hostname)
        || !/^\/review\/custom_widget\/196455087(?:\.|$)/.test(url.pathname)
        || url.searchParams.get("shelf") !== "currently-reading") {
        throw new Error("GOODREADS_WIDGET_URL must be the Goodreads custom widget for your currently-reading shelf")
    }
    return url.href
}

async function readGoodreads(label: string, url: string, accept: string): Promise<GoodreadsResponse> {
    const response = await fetch(url, {
        headers: { Accept: accept, "User-Agent": "Gibson Murray currently-reading widget" },
        cache: "no-store",
        signal: AbortSignal.timeout(7_000),
    })
    const destination = response.url ? new URL(response.url).pathname : new URL(url).pathname
    const description = `${label}: HTTP ${response.status}, ${response.headers.get("content-type") ?? "unknown content type"}, ${destination}`
    if (!response.ok) throw new Error(description)
    const body = await response.text()
    // Record the response shape, not its HTML, cookies, query parameters or other private data.
    return { body, description: `${description}, ${body.length} characters` }
}

function parseResponse(response: GoodreadsResponse, parser: (body: string) => CurrentlyReading) {
    try {
        return parser(response.body)
    } catch (error) {
        throw new Error(`${response.description}: ${error instanceof Error ? error.message : "invalid response"}`)
    }
}

async function readWidget() {
    return readGoodreads("widget", widgetUrl(), "application/javascript, text/javascript, text/html, */*")
}

export async function GET() {
    const [widget, profile] = await Promise.allSettled([
        readWidget(),
        readGoodreads("profile", GOODREADS_PROFILE_URL, "text/html"),
    ])
    const profileHtml = profile.status === "fulfilled" ? profile.value.body : ""
    const errors: unknown[] = []
    let book: CurrentlyReading | undefined
    try {
        if (widget.status === "rejected") throw widget.reason
        book = parseResponse(widget.value, parseReadingWidget)
    } catch (error) {
        errors.push(error)
        try {
            if (profile.status === "rejected") throw profile.reason
            book = parseResponse(profile.value, parseCurrentlyReading)
        } catch (error) {
            errors.push(error)
            try {
                book = parseResponse(await readGoodreads("shelf", GOODREADS_SHELF_URL, "text/html"), parseReadingShelf)
            } catch (error) {
                errors.push(error)
            }
        }
    }

    if (!book) {
        console.error("Currently reading fetch failed:", errors.map((error) => error instanceof Error ? error.message : "Goodreads unavailable"))
        return Response.json(
            { error: "Currently reading is temporarily unavailable" },
            { status: 502, headers: { "Cache-Control": "no-store" } },
        )
    }

    let progress = book.progress ?? parseReadingProgress(profileHtml, book.url)
    if (progress === null) {
        try {
            const updates = await readGoodreads("updates widget", GOODREADS_UPDATES_URL, "text/html, application/javascript, */*")
            progress = parseReadingProgress(updates.body, book.url)
        } catch {
            // Progress is optional; a valid current book is still a successful response.
        }
    }

    return Response.json({ ...book, progress }, {
        headers: { "Cache-Control": `public, max-age=${CACHE_MAX_AGE}, s-maxage=${CACHE_MAX_AGE}, stale-while-revalidate=300` },
    })
}
