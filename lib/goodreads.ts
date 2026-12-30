import { parse, type DefaultTreeAdapterTypes as Tree } from "parse5"

const GOODREADS_ORIGIN = "https://www.goodreads.com"
export const GOODREADS_PROFILE_URL = `${GOODREADS_ORIGIN}/user/show/196455087`
export const GOODREADS_SHELF_URL = `${GOODREADS_ORIGIN}/review/list/196455087?shelf=currently-reading`
// The official embeddable bookshelf widget remains available after the RSS retirement.
export const GOODREADS_WIDGET_URL = `${GOODREADS_ORIGIN}/review/custom_widget/196455087.Gibson%27s%20bookshelf:%20currently-reading?${new URLSearchParams({
    shelf: "currently-reading", num_books: "1", sort: "date_added", order: "d",
    show_title: "1", show_author: "1", show_cover: "1", cover_size: "medium", cover_position: "left",
    show_rating: "0", show_review: "0", show_tags: "0", widget_id: "196455087",
    widget_bg_color: "FFFFFF", widget_text_color: "333333", widget_border_width: "none",
    widget_title_size: "medium", widget_width: "medium",
})}`
export const GOODREADS_UPDATES_URL = `${GOODREADS_ORIGIN}/widgets/user_update_widget?user=196455087&num_updates=10&height=400&width=250`

export type CurrentlyReading = {
    title: string
    author: string
    cover: string | null
    progress: number | null
    url: string
}

type Node = Tree.Node
type Element = Tree.Element

function attr(node: Element, name: string) {
    return node.attrs.find((attribute) => attribute.name === name)?.value
}

function hasClass(node: Element, name: string) {
    return attr(node, "class")?.split(/\s+/).includes(name) ?? false
}

function* elements(node: Node): Generator<Element> {
    if ("tagName" in node) yield node
    if ("childNodes" in node) {
        for (const child of node.childNodes) yield* elements(child)
    }
}

function find(node: Node, predicate: (element: Element) => boolean) {
    for (const element of elements(node)) {
        if (predicate(element)) return element
    }
}

function text(node: Node): string {
    if ("value" in node) return node.value
    return "childNodes" in node ? node.childNodes.map(text).join("") : ""
}

const clean = (value: string) => value.replace(/\s+/g, " ").trim()

function httpUrl(value?: string) {
    if (!value) return null
    try {
        const url = new URL(value, GOODREADS_ORIGIN)
        return url.protocol === "https:" || url.protocol === "http:" ? url.href : null
    } catch {
        return null
    }
}

function goodreadsReference(value?: string | null) {
    const url = httpUrl(value ?? undefined)
    if (!url) return null
    const { hostname, pathname } = new URL(url)
    if (hostname !== "www.goodreads.com" && hostname !== "goodreads.com") return null
    const match = pathname.match(/^\/(book|review)\/show\/(\d+)(?=$|[.\-/])/)
    return match ? `${match[1]}:${match[2]}` : null
}

function bookId(value?: string | null) {
    const reference = goodreadsReference(value)
    return reference?.startsWith("book:") ? reference.slice(5) : null
}

function coverFrom(scope: Node, id: string) {
    const link = find(scope, (node) => node.tagName === "a" && bookId(attr(node, "href")) === id && !!find(node, (child) => child.tagName === "img"))
    const image = link && find(link, (node) => node.tagName === "img")
    return image ? httpUrl(attr(image, "data-src") || attr(image, "src")) : null
}

function toProgress(current: number, total: number) {
    return Number.isFinite(current) && total > 0 ? Math.min(100, Math.max(0, Math.round(current / total * 100))) : null
}

// Match the activity text immediately preceding a link to this exact edition, never a previous book.
export function parseReadingProgress(html: string, url: string): number | null {
    const reference = goodreadsReference(url)
    if (!reference) return null
    let preceding = ""
    let result: number | null = null
    function visit(node: Node) {
        if (result !== null) return
        if ("tagName" in node) {
            if (["script", "style", "template"].includes(node.tagName)) return
            if (node.tagName === "a" && goodreadsReference(attr(node, "href")) === reference) {
                const prefix = clean(preceding)
                const pages = prefix.match(/(?:is on page|is at page)\s+([\d,]+)\s+of\s+([\d,]+)\s+of$/i)
                const percent = prefix.match(/(?:is\s+)?(\d{1,3})%\s+(?:done with|through|of)$/i)
                if (pages) result = toProgress(Number(pages[1].replaceAll(",", "")), Number(pages[2].replaceAll(",", "")))
                else if (percent) result = toProgress(Number(percent[1]), 100)
            }
        }
        if ("value" in node) preceding = (preceding + node.value).slice(-300)
        if ("childNodes" in node) for (const child of node.childNodes) visit(child)
    }
    visit(parse(widgetMarkup(html)))
    return result
}

function readBook(scope: Element, titleLink: Element, authorNode: Element): CurrentlyReading {
    const url = httpUrl(attr(titleLink, "href"))
    const id = bookId(url)
    const title = clean(text(titleLink)) || clean(attr(titleLink, "title") ?? "")
    const author = clean(text(authorNode))
    if (!url || !id || !title || !author) throw new Error("Goodreads current shelf was incomplete")
    return { title, author, cover: coverFrom(scope, id), progress: null, url }
}

export function parseCurrentlyReading(html: string): CurrentlyReading {
    const shelf = find(parse(html), (node) => attr(node, "id") === "currentlyReadingReviews")
    if (!shelf) throw new Error("Goodreads current shelf was missing")
    const isTitle = (node: Element) => node.tagName === "a" && hasClass(node, "bookTitle") && !!bookId(attr(node, "href"))
    const titleLink = find(shelf, isTitle)
    if (titleLink) {
        // Use the smallest container holding the title and its author, and never mix different books.
        let scope = titleLink.parentNode
        let book: CurrentlyReading | undefined
        while (scope && "tagName" in scope) {
            if ([...elements(scope)].filter(isTitle).length > 1) break
            const author = find(scope, (node) => hasClass(node, "authorName"))
            if (author) {
                book ??= readBook(scope, titleLink, author)
                const cover = coverFrom(scope, bookId(book.url)!)
                if (cover) {
                    book.cover = cover
                    break
                }
            }
            if (scope === shelf) break
            scope = scope.parentNode
        }
        if (book) return { ...book, progress: parseReadingProgress(html, book.url) }
    }
    throw new Error("Goodreads current shelf was incomplete")
}

// Goodreads' dedicated shelf uses table rows rather than the profile's bookTitle markup.
export function parseReadingShelf(html: string): CurrentlyReading {
    const table = find(parse(html), (node) => attr(node, "id") === "booksBody")
    const row = table && find(table, (node) => node.tagName === "tr" && hasClass(node, "bookalike"))
    const titleCell = row && find(row, (node) => node.tagName === "td" && hasClass(node, "title"))
    const authorCell = row && find(row, (node) => node.tagName === "td" && hasClass(node, "author"))
    const title = titleCell && find(titleCell, (node) => node.tagName === "a" && !!bookId(attr(node, "href")))
    const author = authorCell && find(authorCell, (node) => node.tagName === "a")
    if (!row || !title || !author) throw new Error("Goodreads shelf did not contain a current book")
    const book = readBook(row, title, author)
    // Shelf lists display authors surname-first; normalize to match the profile and widget.
    const parts = book.author.split(", ")
    if (parts.length === 2) book.author = `${parts[1]} ${parts[0]}`
    return book
}

// The custom widget is JavaScript containing an escaped HTML string. Decode only
// the literal, never execute the remote script on the server or in the browser.
function widgetMarkup(source: string) {
    const literal = source.match(/\b(?:var|let|const)\s+widget_code\s*=\s*('(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*")/)?.[1]
    if (!literal) return source
    return literal.slice(1, -1).replace(/\\(?:u([0-9a-f]{4})|x([0-9a-f]{2})|([\s\S]))/gi, (_, unicode, hex, escape: string) => {
        if (unicode || hex) return String.fromCharCode(parseInt(unicode || hex, 16))
        return ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v" })[escape] ?? escape
    })
}

function classStartsWith(node: Element, prefix: string) {
    return attr(node, "class")?.split(/\s+/).some((name) => name.startsWith(prefix)) ?? false
}

export function parseReadingWidget(source: string): CurrentlyReading {
    const entry = find(parse(widgetMarkup(source)), (node) => classStartsWith(node, "gr_custom_each_container_"))
    if (!entry) throw new Error("Goodreads widget did not contain a current book")
    const titleSection = find(entry, (node) => classStartsWith(node, "gr_custom_title_"))
    const authorSection = find(entry, (node) => classStartsWith(node, "gr_custom_author_"))
    const coverSection = find(entry, (node) => classStartsWith(node, "gr_custom_book_container_"))
    const titleLink = titleSection && find(titleSection, (node) => node.tagName === "a")
    const image = coverSection && find(coverSection, (node) => node.tagName === "img")
    const authorLink = authorSection && find(authorSection, (node) => node.tagName === "a")
    const title = clean(titleLink ? text(titleLink) : image ? attr(image, "alt") ?? "" : "")
    const author = clean(authorLink ? text(authorLink) : authorSection ? text(authorSection) : "").replace(/^by\s+/i, "")
    // Some Goodreads widgets link to the review rather than the book. Prefer
    // the actual book link from the same entry when available.
    const bookLink = find(entry, (node) => node.tagName === "a" && !!bookId(attr(node, "href")))
    const reviewLink = find(entry, (node) => node.tagName === "a" && goodreadsReference(attr(node, "href"))?.startsWith("review:") === true)
    const link = bookLink ?? reviewLink
    const url = link && httpUrl(attr(link, "href"))
    const cover = image && httpUrl(attr(image, "data-src") || attr(image, "src"))
    if (!title || !author || !url) throw new Error("Goodreads widget book was incomplete")
    return { title, author, cover: cover ?? null, progress: null, url }
}
