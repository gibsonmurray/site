import { afterEach, describe, expect, spyOn, test } from "bun:test"
import {
    parseCurrentlyReading,
    parseReadingProgress,
    parseReadingWidget,
    parseReadingShelf,
} from "../lib/goodreads.ts"
import { GET } from "../app/api/currently-reading/route.ts"

const shelf = `<div id="currentlyReadingReviews">
<a href="/book/show/55077714-ender-s-game"><img src="https://example.com/cover.jpg" /></a>
<a class="bookTitle" href="/book/show/55077714-ender-s-game">Ender&#39;s Game (The Ender Saga # 1)</a>
<a class="authorName" href="/author/show/589">Orson Scott Card</a>
<div class="rating"></div></div>`

const activity = 'is on page 100 of 497 of <a href="https://www.goodreads.com/book/show/55077714.Enders_Game">Ender’s Game</a>'
const widgetHtml = `<div class="gr_custom_container_123"><div class="gr_custom_each_container_123">
<div class="gr_custom_book_container_123"><a href="/book/show/55077714"><img src="https://example.com/cover.jpg?one=1&amp;two=2" alt="Ender's Game"></a></div>
<div class="gr_custom_title_123"><a href="/review/show/777">Ender's Game</a></div>
<div class="gr_custom_author_123">by <a href="/author/show/589">Orson Scott Card</a></div></div>
<div class="gr_custom_each_container_123"><div class="gr_custom_title_123"><a href="/book/show/1">Other Book</a></div></div></div>`
const widgetScript = html => `var widget_code = '${JSON.stringify(html).slice(1, -1).replaceAll("'", "\\'")}'\nvar widget_div = document.getElementById('gr_custom_widget_123');`
const widget = widgetScript(widgetHtml)
const shelfTable = `<table><tbody id="booksBody"><tr class="bookalike review">
<td class="field cover"><a href="/book/show/55077714.Enders_Game"><img data-src="https://example.com/cover.jpg"></a></td>
<td class="field title"><a href="/book/show/55077714.Enders_Game">Ender's Game</a></td>
<td class="field author"><a href="/author/show/589">Card, Orson Scott</a></td></tr></tbody></table>`

describe("Goodreads profile parsing", () => {
    test("reads the current shelf and decodes HTML entities", () => {
        expect(parseCurrentlyReading(shelf)).toEqual({
            title: "Ender's Game (The Ender Saga # 1)", author: "Orson Scott Card",
            cover: "https://example.com/cover.jpg", progress: null,
            url: "https://www.goodreads.com/book/show/55077714-ender-s-game",
        })
    })
    test("ignores progress for other books and accepts dotted Goodreads URLs", () => {
        expect(parseCurrentlyReading(shelf + activity.replace("55077714.Enders_Game", "11588.The_Shining")).progress).toBeNull()
        expect(parseCurrentlyReading(shelf + activity).progress).toBe(20)
        expect(parseCurrentlyReading(shelf + activity.replace("55077714.Enders_Game", "550777140.Enders_Game")).progress).toBeNull()
    })
    test("supports reordered attributes, lazy-loaded covers, nested markup and multiple books", () => {
        const html = `<div id='currentlyReadingReviews'><div class='book'>
          <a href='/book/show/55077714'><img data-src='https://example.com/cover.jpg' src='placeholder.jpg'></a>
          <div><a href='/book/show/55077714' class='extra bookTitle'><span>Ender&rsquo;s Game</span></a>
          <a href='/author/show/589' class='extra authorName'>Orson Scott Card</a></div></div>
          <div><a class='bookTitle' href='/book/show/123'>Other book</a><a class='authorName'>Other Author</a></div></div>`
        expect(parseCurrentlyReading(html)).toEqual({
            title: "Ender’s Game", author: "Orson Scott Card", cover: "https://example.com/cover.jpg",
            progress: null, url: "https://www.goodreads.com/book/show/55077714",
        })
    })
    test("rejects a missing current shelf instead of using historical books", () => {
        expect(() => parseCurrentlyReading(shelf.replace('id="currentlyReadingReviews"', 'id="activity"'))).toThrow()
    })
    test("does not require a cover to display the live title", () => {
        expect(parseCurrentlyReading(shelf.replace(/<img[^>]+>/, "")).cover).toBeNull()
    })
    test("parses percentage and comma-separated progress without matching another edition", () => {
        const url = "https://www.goodreads.com/book/show/55077714"
        expect(parseReadingProgress(activity.replace("is on page 100 of 497 of", "is 45% done with"), url)).toBe(45)
        expect(parseReadingProgress(activity.replace("100 of 497", "1,000 of 2,000"), url)).toBe(50)
        expect(parseReadingProgress(activity.replace("100 of 497", "100 of 0"), url)).toBeNull()
    })
})

describe("Goodreads shelf sources", () => {
    test("decodes the widget HTML string without executing JavaScript and selects the first book", () => {
        expect(parseReadingWidget(widget)).toEqual({
            title: "Ender's Game", author: "Orson Scott Card",
            cover: "https://example.com/cover.jpg?one=1&two=2", progress: null,
            url: "https://www.goodreads.com/book/show/55077714",
        })
    })
    test("reads a dedicated Goodreads shelf table", () => {
        expect(parseReadingShelf(shelfTable)).toEqual({
            title: "Ender's Game", author: "Orson Scott Card", cover: "https://example.com/cover.jpg",
            progress: null, url: "https://www.goodreads.com/book/show/55077714.Enders_Game",
        })
    })
    test("uses a review link when the widget does not supply a book link", () => {
        expect(parseReadingWidget(widgetScript(widgetHtml.replace("/book/show/55077714", "/review/show/777"))).url).toBe("https://www.goodreads.com/review/show/777")
    })
    test("can read the raw widget HTML and double-quoted script literals", () => {
        expect(parseReadingWidget(widgetHtml).title).toBe("Ender's Game")
        expect(parseReadingWidget(`var widget_code = ${JSON.stringify(widgetHtml)};`).title).toBe("Ender's Game")
    })
    test("does not treat a challenge page or empty widget as a book", () => {
        expect(() => parseReadingWidget("<html><title>Just a moment</title></html>")).toThrow()
        expect(() => parseReadingWidget(widgetScript('<div class="gr_custom_container_123"></div>'))).toThrow()
        expect(() => parseReadingShelf("<html><title>Sign in</title></html>")).toThrow()
    })
})

describe("Currently reading API", () => {
    let fetchMock
    afterEach(() => fetchMock?.mockRestore())
    function mockSources({ bookshelf = "", profile = "", table = "", updates = "" }) {
        fetchMock = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            const url = String(input)
            const body = url.includes("custom_widget") ? bookshelf : url.includes("user_update_widget") ? updates : url.includes("user/show") ? profile : table
            return new Response(body, { status: body ? 200 : 503 })
        })
    }
    test("uses the bookshelf widget for the current book and the profile for its progress", async () => {
        mockSources({ bookshelf: widget, profile: shelf + activity })
        const response = await GET()
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ title: "Ender's Game", progress: 20 })
        expect(response.headers.get("cache-control")).toContain("s-maxage=300")
    })
    test("falls back to the profile when the bookshelf widget fails", async () => {
        mockSources({ profile: shelf + activity })
        const response = await GET()
        expect(await response.json()).toMatchObject({ title: "Ender's Game (The Ender Saga # 1)", progress: 20 })
    })
    test("falls back to the shelf when both bookshelf widget and profile are unusable", async () => {
        mockSources({ bookshelf: "<html>Access denied</html>", table: shelfTable })
        const response = await GET()
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ title: "Ender's Game", progress: null })
    })
    test("still returns live widget data when the public profile is unavailable", async () => {
        mockSources({ bookshelf: widget, updates: activity })
        const response = await GET()
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ title: "Ender's Game", progress: 20 })
        expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("list_rss"))).toBe(true)
    })
    test("does not attach historical progress to a different book", async () => {
        mockSources({ bookshelf: widget, updates: activity.replace("55077714.Enders_Game", "123.Other_Book") })
        const response = await GET()
        expect(await response.json()).toMatchObject({ title: "Ender's Game", progress: null })
    })
    test("does not cache errors or return a fabricated fallback book", async () => {
        mockSources({})
        const response = await GET()
        expect(response.status).toBe(502)
        expect(response.headers.get("cache-control")).toBe("no-store")
        expect(await response.json()).toEqual({ error: "Currently reading is temporarily unavailable" })
    })
})
